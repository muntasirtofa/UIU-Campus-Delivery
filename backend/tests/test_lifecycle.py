import asyncio
import json

from app import db
from app.events import CHANNEL


async def test_complete_workflow(world):
    c, p = await world.person("Tanvir Ahmed", 100000), await world.partner("Rafiul Islam")
    body = await world.body(c)
    did = (await c.post("/deliveries", body, 201))["id"]
    charge = body["expected_charge"]
    w = await c.get("/wallet")
    assert (w["balance"], w["in_escrow"]) == (100000 - charge, charge)

    job = next(j for j in (await p.get("/partner/jobs"))["jobs"] if j["id"] == did)
    assert "room" not in job["dropoff"] and "recipient_phone" not in job and job["customer"]["name"] == "Tanvir"

    await world.carry(c, p, did, until="in_transit")
    seen = await p.get(f"/deliveries/{did}")
    assert seen["viewer"] == "partner" and "codes" not in seen and "charge" not in seen and seen["recipient_phone"] == "01812345678" and seen["dropoff"]["room"] == "304"
    codes = (await c.get(f"/deliveries/{did}"))["codes"]
    assert codes["pickup"] is None and len(codes["dropoff"]) == 6

    await p.post(f"/partner/deliveries/{did}/arrived/dropoff", expect=204)
    await p.post(f"/partner/deliveries/{did}/verify/dropoff", {"code": codes["dropoff"]}, 200)
    await c.post(f"/deliveries/{did}/confirm", expect=204)
    await c.post(f"/deliveries/{did}/confirm", expect=204)  # a double tap pays once
    e = await p.get("/wallet/earnings")
    assert e["pending"] == e["today"] == job["reward"] and e["available"] == 0

    await c.post(f"/deliveries/{did}/rating", {"stars": 5, "comment": "Quick"}, 204)
    await c.post(f"/deliveries/{did}/rating", {"stars": 1}, 409)
    me = await p.get("/partner/me")
    assert me["rating"] == 5 and me["completed_count"] == 1 and [a["code"] for a in me["achievements"] if a["earned_at"]] == ["first-run"]
    d = await c.get(f"/deliveries/{did}")
    assert [x["status"] for x in d["events"]] == ["open", "assigned", "at_pickup", "in_transit", "at_dropoff", "delivered", "completed"]
    assert (await p.get(f"/deliveries/{did}"))["recipient_phone"] is None  # contact details end with the job
    await world.books()


async def test_signup_and_validation(http, world):
    async def up(**o):
        return await http.post("/api/v1/auth/signup", json={"email": "x@bscse.uiu.ac.bd", "password": "long enough", "full_name": "Xi", "phone": "01712345678"} | o)
    assert (await up(email="x@gmail.com")).json()["error"]["code"] == "email_domain"
    assert (await up(email="x@notuiu.ac.bd")).json()["error"]["code"] == "email_domain"
    assert (await up(password="short")).status_code == 422
    assert (await up()).status_code == 201 and (await up()).json()["error"]["code"] == "email_taken"
    login = lambda **o: http.post("/api/v1/auth/login", json={"email": "x@bscse.uiu.ac.bd", "password": "long enough"} | o)
    assert (await login(password="wrong")).status_code == 401 and (await login(email="ghost@uiu.ac.bd")).status_code == 401
    s = (await login()).json()
    fresh = await http.post("/api/v1/auth/refresh", json={"refresh_token": s["refresh_token"]})
    assert fresh.status_code == 200
    assert (await http.post("/api/v1/auth/refresh", json={"refresh_token": s["refresh_token"]})).status_code == 401  # rotated


async def test_create_rejects_bad_input(world):
    c = await world.person(funds=100000)
    good = await world.body(c)
    assert (await c.post("/deliveries", good | {"expected_charge": 100}, 409))["error"]["code"] == "price_changed"
    assert (await c.post("/deliveries", good | {"dropoff_floor": 60}, 422))["error"]["code"] == "bad_floor"
    await c.post("/deliveries", good | {"recipient_phone": "call me"}, 422)
    await c.post("/deliveries", good | {"surprise": 1}, 422)
    assert (await c.post("/deliveries", good | {"declared_value": 99999999}, 422))["error"]["code"] == "value_too_high"
    poor = await world.person()
    assert (await poor.post("/deliveries", await world.body(poor), 402))["error"]["code"] == "insufficient_balance"
    a = await c.post("/deliveries", good, 201)
    b = await c.post("/deliveries", good, 201)  # same client_request_id
    assert a["id"] == b["id"] and b["duplicate"] and (await c.get("/wallet"))["in_escrow"] == good["expected_charge"]


async def test_events_only_after_commit(world):
    got = []
    async with db.pool.acquire() as conn:
        await conn.add_listener(CHANNEL, lambda *a: got.append(json.loads(a[3])))
        c = await world.person(funds=100000)
        got.clear()
        await c.post("/deliveries", (await world.body(c)) | {"expected_charge": 1}, 409)
        await asyncio.sleep(.1)
        assert got == []
        did = await world.delivery(c)
        await asyncio.sleep(.1)
        assert any(m["type"] == "delivery.updated" and m["data"]["id"] == did and f"user:{c.id}" in m["to"] for m in got)
        assert any(m["type"] == "market.changed" and "partners" in m["to"] for m in got)
        await conn.reset_listeners() if hasattr(conn, "reset_listeners") else None


async def test_chat_and_support(world):
    c, p, x = await world.person(funds=100000), await world.partner(), await world.person()
    did = await world.delivery(c)
    await c.post(f"/deliveries/{did}/messages", {"body": "hi"}, 409)
    await world.carry(c, p, did, until="assigned")
    await c.post(f"/deliveries/{did}/messages", {"body": "Blue folder"}, 201)
    assert (await p.get(f"/deliveries/{did}/messages"))[0]["mine"] is False
    await x.call("GET", f"/deliveries/{did}/messages", 404)
    t = await c.post("/support/tickets", {"kind": "question", "subject": "Hours?", "body": "When?"}, 201)
    await x.call("GET", f"/support/tickets/{t['id']}", 404)
    await world.admin.post(f"/support/tickets/{t['id']}/messages", {"body": "All day"}, 201)
    assert (await c.get(f"/support/tickets/{t['id']}"))["status"] == "answered"
    await world.admin.post(f"/admin/cases/{t['id']}/close", {"reason": "Answered"}, 204)
    await c.post(f"/support/tickets/{t['id']}/messages", {"body": "again"}, 409)


async def test_community(world):
    a, b, outsider = await world.partner("Ayesha Khan"), await world.partner("Babul Mia"), await world.person()
    await outsider.call("GET", "/community/feed", 403)
    pid = (await a.post("/community/posts", {"body": "Lift 2 is slow"}, 201))["id"]
    assert (await b.post(f"/community/posts/{pid}/like"))["likes"] == 1 and (await b.post(f"/community/posts/{pid}/like"))["likes"] == 0
    await b.post(f"/community/posts/{pid}/comments", {"body": "Thanks"}, 201)
    await b.call("DELETE", f"/community/posts/{pid}", 404)
    await world.admin.call("DELETE", f"/community/posts/{pid}", 204)
    assert pid not in [x["id"] for x in await a.get("/community/feed")]
    await world.admin.post("/admin/announcements", {"body": "Exam week hours", "is_pinned": True}, 201)
    assert (await a.get("/community/feed"))[0]["is_pinned"]
    for path in ("/community/leaderboard", "/community/competitions", "/community/referrals"):
        await a.get(path)
