"""Emailed codes, against a real SMTP conversation."""
import asyncio
import email
import re
import uuid
from email import policy

import pytest
import pytest_asyncio

from app import accounts, db
from app.config import get_config
from app.routers import auth as auth_router


@pytest_asyncio.fixture
async def inbox(monkeypatch, world):
    """A small mail server on this computer. Returns the messages it received."""
    got, busy = [], set()

    async def serve(r, w):
        async def talk():
            w.write(b"220 test\r\n")
            data = None
            while line := await r.readline():
                if data is not None:
                    if line == b".\r\n":
                        got.append(email.message_from_bytes(b"".join(data), policy=policy.default))
                        data = None
                        w.write(b"250 ok\r\n")
                    else:
                        data.append(line)
                elif line.upper().startswith(b"DATA"):
                    data = []
                    w.write(b"354 go\r\n")
                elif line.upper().startswith(b"RCPT") and b"bounce" in line:
                    w.write(b"550 no such mailbox\r\n")
                elif line.upper().startswith(b"QUIT"):
                    w.write(b"221 bye\r\n")
                    break
                else:
                    w.write(b"250 ok\r\n")
            w.close()
        busy.add(t := asyncio.current_task())
        try:
            await talk()
        finally:
            busy.discard(t)
    server = await asyncio.start_server(serve, "127.0.0.1", 0)
    c = get_config()
    monkeypatch.setattr(c, "smtp_host", "127.0.0.1")
    monkeypatch.setattr(c, "smtp_port", server.sockets[0].getsockname()[1])
    monkeypatch.setattr(c, "mail_from", "Campus Delivery <no-reply@example.com>")
    yield got
    server.close()


def code(msg):
    return re.search(r"Your code is (\d{6})", msg.get_content())[1]


wrong = lambda c: f"{(int(c) + 1) % 1_000_000:06d}"
fresh = lambda: f"m{uuid.uuid4().hex[:8]}@bscse.uiu.ac.bd"
details = lambda mail, password="first-pass-88": {"email": mail, "password": password, "full_name": "Nadia Islam", "phone": "01712345678"}


async def test_sign_up_by_code(http, inbox):
    async def post(path, status, **body):
        r = await http.post(f"/api/v1/auth/{path}", json=body)
        assert r.status_code == status, (path, r.status_code, r.text)
        return r.json() if r.content else None
    assert (await http.get("/api/v1/config")).json()["email_codes"] is True
    who = fresh()
    ticket = (await post("signup", 202, **details(who.upper())))["ticket"]
    assert inbox[0]["To"] == who and code(inbox[0]) in inbox[0]["Subject"]
    await post("login", 401, email=who, password="first-pass-88")  # nothing exists yet
    async with db.tx() as c:
        assert not await c.fetchval("select 1 from accounts.logins where email=$1", who)
        assert code(inbox[0]) not in str(dict(await c.fetchrow("select * from accounts.email_codes where id=$1", uuid.UUID(ticket))))

    # Somebody else registers the same address. Their password must never win, whichever code is used where.
    other = (await post("signup", 202, **details(who, "attacker-pass")))["ticket"]
    if code(inbox[0]) != code(inbox[1]):
        await post("confirm", 422, ticket=other, code=code(inbox[0]))
    s = await post("confirm", 200, ticket=ticket, code=code(inbox[0]))
    me = (await http.get("/api/v1/me", headers={"Authorization": f"Bearer {s['access_token']}"})).json()
    assert (me["email"], me["phone"], me["role"], me["full_name"]) == (who, "01712345678", "member", "Nadia Islam")
    await post("confirm", 409, ticket=other, code=code(inbox[1]))
    await post("confirm", 410, ticket=ticket, code=code(inbox[0]))  # works once
    await post("login", 401, email=who, password="attacker-pass")
    await post("login", 200, email=who, password="first-pass-88")
    await post("signup", 409, **details(who))
    await post("signup", 422, **details("x@gmail.com"))
    await post("signup", 502, **details("bounce" + fresh()))


async def test_codes_cannot_be_guessed_or_flooded(http, inbox):
    post = lambda path, **body: http.post(f"/api/v1/auth/{path}", json=body)
    who = fresh()
    ticket = (await post("signup", **details(who))).json()["ticket"]
    good = code(inbox[0])
    assert (await post("resend", ticket=ticket)).status_code == 429  # too soon
    tries = await asyncio.gather(*(post("confirm", ticket=ticket, code=wrong(good)) for _ in range(9)))
    assert sorted(r.status_code for r in tries) == [410] * 4 + [422] * 5  # at once does not help
    assert (await post("confirm", ticket=ticket, code=good)).status_code == 410
    async with db.tx() as c:
        await c.execute("update accounts.email_codes set sent_at=now()-interval '1 minute' where id=$1", uuid.UUID(ticket))
    assert (await post("resend", ticket=ticket)).status_code == 204
    assert len(inbox) == 2 and (code(inbox[1]) == good or (await post("confirm", ticket=ticket, code=good)).status_code == 422)
    async with db.tx() as c:
        await c.execute("update accounts.email_codes set expires_at=now() where id=$1", uuid.UUID(ticket))
    assert (await post("confirm", ticket=ticket, code=code(inbox[1]))).status_code == 410
    more = await asyncio.gather(*(post("signup", **details(who)) for _ in range(8)))
    assert sorted(r.status_code for r in more) == [202] * 5 + [429] * 3


async def test_password_reset(world, http, inbox, monkeypatch):
    post = lambda path, **body: http.post(f"/api/v1/auth/{path}", json=body)
    who = fresh()
    first = (await post("confirm", ticket=(await post("signup", **details(who))).json()["ticket"], code=code(inbox[0]))).json()
    known, unknown = await post("forgot", email=who), await post("forgot", email=fresh())
    assert known.status_code == unknown.status_code == 202 and known.json().keys() == unknown.json().keys()
    await asyncio.sleep(0.2)
    assert len(inbox) == 2 and inbox[1]["To"] == who  # nothing is sent to an address without an account
    ticket, c = known.json()["ticket"], code(inbox[1])
    assert (await post("confirm", ticket=ticket, code=c)).status_code == 410  # a reset code is not a sign-up code
    assert (await post("reset", ticket=ticket, code=wrong(c), password="second-pass-99")).status_code == 422
    assert (await post("reset", ticket=ticket, code=c, password="short")).status_code == 422
    assert (await post("reset", ticket=ticket, code=c, password="second-pass-99")).status_code == 204
    assert (await post("refresh", refresh_token=first["refresh_token"])).status_code == 401  # signed out everywhere
    assert (await post("login", email=who, password="first-pass-88")).status_code == 401
    assert (await post("login", email=who, password="second-pass-99")).status_code == 200
    monkeypatch.setattr(get_config(), "smtp_host", "")
    assert (await post("forgot", email=who)).status_code == 404


async def test_photos_stay_private(world):
    p = await world.person()
    await world.apply(p)
    url = f"/admin/partners/{p.id}/id-card"
    assert (await p.call("GET", url)).status_code == 403
    assert (await world.admin.call("GET", url, 200)).content[:2] == b"\xff\xd8"
    await world.admin.post(f"/admin/partners/{p.id}/review", {"status": "rejected", "note": "Too blurry"}, 204)
    await world.apply(p)
    async with db.tx() as c:
        assert await c.fetchval("select count(*) from private.files where owner_id=$1", uuid.UUID(p.id)) == 1  # the old photo is gone
        for role in ("anon", "authenticated"):
            for table in ("private.files", "accounts.logins", "accounts.sessions", "accounts.email_codes"):
                assert not await c.fetchval("select has_table_privilege($1,$2,'select')", role, table)
        assert not await c.fetchval("select has_schema_privilege('authenticated','accounts','usage')")
