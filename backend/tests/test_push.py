"""Phone notifications: the encryption standard, who hears what, and what happens when a push service misbehaves."""
import json

import httpx
import jwt
import pytest
import pytest_asyncio
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app import db, push, worker
from app.push import b64, unb64


async def sql(q, *a):
    async with db.tx() as c:
        return await c.fetchval(q, *a)


class Phone:
    """A browser that can read what is sent to it."""
    n = 0

    def __init__(self):
        Phone.n += 1
        self.key, self.auth = ec.generate_private_key(push.CURVE), bytes([Phone.n % 250]) * 16
        self.endpoint, self.got = f"https://fcm.googleapis.com/fcm/send/device-{Phone.n}", []

    @property
    def keys(self):
        return {"endpoint": self.endpoint, "p256dh": b64(push._point(self.key)), "auth": b64(self.auth)}

    def read(self, body: bytes) -> dict:
        salt, size, ours = body[:16], body[20], body[21:86]
        assert size == 65
        shared = self.key.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(push.CURVE, ours))
        secret = push._hkdf(self.auth, shared, b"WebPush: info\0" + push._point(self.key) + ours, 32)
        text = AESGCM(push._hkdf(salt, secret, b"Content-Encoding: aes128gcm\0", 16)).decrypt(push._hkdf(salt, secret, b"Content-Encoding: nonce\0", 12), body[86:], None)
        assert text[-1:] == b"\x02"
        return json.loads(text[:-1])


@pytest_asyncio.fixture
async def service(monkeypatch):
    """A push service that delivers to our phones, or answers with whatever status a test sets."""
    phones, status = {}, {}

    def handle(request: httpx.Request):
        url = str(request.url)
        if url in status:
            return httpx.Response(status[url])
        scheme, rest = request.headers["authorization"].split(" ", 1)
        t, k = (x.split("=", 1)[1] for x in rest.split(", "))
        claims = jwt.decode(t, ec.EllipticCurvePublicKey.from_encoded_point(push.CURVE, unb64(k)), ["ES256"], audience="https://fcm.googleapis.com")
        assert scheme == "vapid" and claims["sub"].startswith("mailto:") and request.headers["content-encoding"] == "aes128gcm"
        phones[url].got.append(phones[url].read(request.content) | {"ttl": int(request.headers["ttl"]), "urgency": request.headers["urgency"]})
        return httpx.Response(201)
    monkeypatch.setattr(push, "transport", httpx.MockTransport(handle))
    async with db.tx() as c:
        await c.execute("delete from private.push_devices")
        await c.execute("update delivery_partners set is_online=false, online_since=null")

    class Service:
        async def phone(self, person, **extra):
            p = Phone()
            phones[p.endpoint] = p
            assert (await person.call("PUT", "/me/push", 200, json=p.keys | extra)).json() == {"new_jobs": extra.get("new_jobs", True)}
            return p
    s = Service()
    s.status = status
    return s


def test_encryption_matches_the_standard():
    """The worked example in RFC 8291, section 5."""
    sender = ec.derive_private_key(int.from_bytes(unb64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), "big"), push.CURVE)
    out = push.encrypt(b"When I grow up, I want to be a watermelon", "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", "BTBZMqHH6r4Tts7J_aSIgg", sender, unb64("DGv6ra1nlYgDCS1FRnbzlw"))
    assert b64(out) == "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"


async def test_a_delivery_reaches_the_right_phones(world, service, monkeypatch):
    async def mode(m):
        await sql("insert into platform_settings(key,value) values('dispatch',$1) on conflict (key) do update set value=excluded.value returning 1", {"mode": m})
    c, p, q, off = await world.person(funds=100000), await world.partner(), await world.partner(), await world.partner(online=False)
    theirs, his, quiet, away = await service.phone(c), await service.phone(p), await service.phone(q, new_jobs=False), await service.phone(off)
    did = await world.delivery(c)
    await push.flush()
    assert [m["title"][:7] for m in his.got] == ["New job"] and his.got[0]["link"] == f"/partner/jobs?job={did}" and his.got[0]["ttl"] <= 600
    assert not quiet.got and not away.got and not theirs.got  # opted out, off duty, and the sender

    await world.carry(c, p, did, until="at_pickup")
    await c.post(f"/deliveries/{did}/messages", {"body": "I am by the fountain"}, 201)
    await push.flush()
    assert [m["title"] for m in theirs.got] == ["Partner assigned", "Partner at pickup"] and theirs.got[0]["tag"] == theirs.got[1]["tag"]
    assert his.got[-1]["body"] == "I am by the fountain" and his.got[-1]["link"] == f"/partner/job/{did}"
    code = (await c.get(f"/deliveries/{did}"))["codes"]["pickup"]
    assert code not in json.dumps(theirs.got)  # codes never go to a lock screen

    await p.post(f"/partner/deliveries/{did}/release", {"reason": "I have a class now"})
    await push.flush()
    assert his.got[-1]["body"] == "I am by the fountain" and not quiet.got  # not offered again to the one who gave it back

    try:
        await mode("hybrid")
        await world.delivery(c)
        await push.flush()
        got = [m for x in (his, quiet) for m in x.got if m["title"].startswith("Job offer")]
        assert len(got) == 1 and got[0]["ttl"] <= 45 and got[0]["urgency"] == "high"  # a direct offer always reaches the one who got it
    finally:
        await mode("marketplace")


async def test_announced_once_and_only_after_commit(world, service):
    c, p = await world.person(funds=100000), await world.partner()
    his = await service.phone(p)
    did = await world.delivery(c)
    for _ in range(3):
        async with db.tx() as conn:
            from app.services import dispatch
            await dispatch.advance(conn, await conn.fetchrow("select * from delivery_requests where id=$1", did))
    with pytest.raises(RuntimeError):
        async with db.tx() as conn:
            await push.enqueue(conn, [p.id], "Never", "happened", "/app", tag="x")
            raise RuntimeError
    assert await push.flush() is None
    assert len(his.got) == 1


async def test_failures_retry_then_stop(world, service):
    p = await world.person()
    phone = await service.phone(p)
    service.status[phone.endpoint] = 503
    await p.post("/me/push/test", {"endpoint": phone.endpoint}, 202)
    assert 15 < await push.flush() <= 20
    del service.status[phone.endpoint]
    await sql("update private.push_outbox set next_at=now() returning 1")
    assert await push.flush() is None and phone.got[0]["title"] == "Notifications are working"

    service.status[phone.endpoint] = 503
    await p.post("/me/push/test", {"endpoint": phone.endpoint}, 202)
    for _ in range(push.MAX_ATTEMPTS):
        await push.flush()
        await sql("update private.push_outbox set next_at=now() returning 1")
    assert await push.flush() is None and await sql("select count(*) from private.push_outbox") == 0

    service.status[phone.endpoint] = 410  # the browser unsubscribed: stop asking
    await p.post("/me/push/test", {"endpoint": phone.endpoint}, 202)
    await push.flush()
    assert await sql("select count(*) from private.push_devices") == 0
    await p.post("/me/push/test", {"endpoint": phone.endpoint}, 404)


async def test_devices_belong_to_whoever_is_signed_in(world, service):
    a, b = await world.person(), await world.person()
    phone = await service.phone(a)
    await a.post("/me/push/test", {"endpoint": phone.endpoint}, 202)
    await b.call("PUT", "/me/push", 200, json=phone.keys)  # a shared phone: b signs in before a's message went out
    assert await push.flush() is None and not phone.got
    await a.post("/me/push/test", {"endpoint": phone.endpoint}, 404)
    await a.post("/me/push/off", {"endpoint": phone.endpoint}, 204)  # not a's to turn off any more
    await b.post("/me/push/test", {"endpoint": phone.endpoint}, 202)
    await push.flush()
    assert len(phone.got) == 1
    await b.post("/me/push/off", {"endpoint": phone.endpoint}, 204)
    assert await sql("select count(*) from private.push_devices") == 0

    first = await service.phone(b)
    for _ in range(push.MAX_DEVICES):
        await service.phone(b)
    assert await sql("select count(*) from private.push_devices") == push.MAX_DEVICES
    assert not await sql("select 1 from private.push_devices where endpoint=$1", first.endpoint)


async def test_only_real_push_services(world, service):
    """The server posts to this address, so it must not become a way to reach other machines."""
    p, good = await world.person(), Phone().keys
    for bad in ("http://fcm.googleapis.com/fcm/send/abcdef", "https://127.0.0.1/abcdefghijkl", "https://evil.example/fcm.googleapis.com", "https://fcm.googleapis.com.evil.example/x", "https://evilfcm.googleapis.com.example/x",
                "https://notfcm.googleapis.com/aaaa", "https://fcm.googleapis.com:8443/aaaa", "https://user@fcm.googleapis.com/aaaa", "https://fcm.googleapis.com@evil.example/a", "https://[broken/aaaaaaaaaaaaaa"):
        r = await p.call("PUT", "/me/push", 422, json=good | {"endpoint": bad})
        assert r.json()["error"]["code"] == "push_unsupported", bad
    for change in ({"p256dh": b64(b"\x04" + b"\x01" * 64)}, {"auth": b64(b"short" * 4)}, {"p256dh": "*" * 87}):
        await p.call("PUT", "/me/push", 422, json=good | change)
    for ok in ("https://web.push.apple.com/abcdefg", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x"):
        await p.call("PUT", "/me/push", 200, json=good | {"endpoint": ok})


async def test_quiet_phone_goes_offline_and_is_told(world, service):
    p = await world.partner()
    phone = await service.phone(p)
    await sql("update delivery_partners set last_seen_at=now()-interval '3 hours' where user_id=$1 returning 1", p.id)
    await worker.tick()
    await worker.tick()
    await push.flush()
    assert not (await p.get("/me"))["partner"]["is_online"]
    assert [m["title"] for m in phone.got] == ["You are offline"]
