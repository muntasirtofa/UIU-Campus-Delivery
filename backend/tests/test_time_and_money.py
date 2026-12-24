import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app import db, worker


@pytest.fixture
async def dispatch_mode(world):
    async def use(**kw):
        await world.admin.call("PUT", "/admin/settings/dispatch", 200, json={"mode": "marketplace"} | kw)
    yield use
    await use()


async def sql(q, *a):
    async with db.tx() as c:
        return await c.fetchval(q, *a)


async def everyone_offline():
    await sql("update delivery_partners set is_online=false returning 1")


async def test_expiry_refunds(world):
    c = await world.person(funds=100000)
    did = await world.delivery(c)
    await sql("update delivery_requests set expires_at=now()-interval '1 minute' where id=$1", did)
    await worker.tick()
    assert (await c.get(f"/deliveries/{did}"))["status"] == "expired" and (await c.get("/wallet"))["balance"] == 100000
    await world.books()


async def test_offers_rotate_then_open(world, dispatch_mode):
    await everyone_offline()
    await dispatch_mode(mode="hybrid", offer_rounds=2)
    c, near, far, third = await world.person(funds=100000), await world.partner("Near"), await world.partner("Far"), await world.partner("Third")
    await near.post("/partner/position", {"node": "main-gate"}, 200)
    await far.post("/partner/position", {"node": "field-c"}, 200)
    await third.post("/partner/position", {"node": "madani-rd"}, 200)
    did = await world.delivery(c)
    held = lambda p: p.get("/partner/jobs")
    assert (await held(near))["jobs"][0]["hold"]["kind"] == "offered"  # closest first
    assert did not in [j["id"] for j in (await held(far))["jobs"]]
    assert (await far.post(f"/partner/jobs/{did}/accept", expect=409))["error"]["code"] == "job_held"
    await near.post(f"/partner/jobs/{did}/decline", expect=204)  # moves on immediately
    assert any(j["id"] == did and j["hold"] for j in (await held(far))["jobs"])
    await sql("update delivery_assignments set expires_at=now()-interval '1 second' where delivery_id=$1 and status='offered'", did)
    await worker.tick()  # missed offer, rounds used up: open to all
    assert any(j["id"] == did and not j["hold"] for j in (await held(third))["jobs"])
    await third.post(f"/partner/jobs/{did}/accept", expect=200)


async def test_hold_and_auto_mode(world, dispatch_mode):
    await everyone_offline()
    c, a, b = await world.person(funds=200000), await world.partner(), await world.partner()
    did = await world.delivery(c)
    await a.post(f"/partner/jobs/{did}/hold", expect=200)
    assert (await b.post(f"/partner/jobs/{did}/accept", expect=409))["error"]["code"] == "job_held"
    await a.post(f"/partner/jobs/{did}/decline", expect=204)
    assert (await a.post(f"/partner/jobs/{did}/hold", expect=409))["error"]["code"] == "held_before"
    await b.post(f"/partner/jobs/{did}/accept", expect=200)
    await everyone_offline()
    await sql("update delivery_requests set expires_at=now() where status='open'")  # jobs left by other tests would be offered first
    await worker.tick()
    await dispatch_mode(mode="auto")
    did = await world.delivery(c)
    await a.post("/partner/availability", {"online": True}, 200)
    await worker.tick()
    assert [j["id"] for j in (await a.get("/partner/jobs"))["jobs"] if j["hold"]] == [did]
    await a.post(f"/partner/jobs/{did}/accept", expect=200)


async def test_no_show_is_reassigned(world):
    c, p = await world.person(funds=100000), await world.partner()
    did = await world.delivery(c)
    await world.carry(c, p, did, until="assigned")
    await sql("update delivery_requests set assigned_at=now()-interval '2 hours' where id=$1", did)
    await worker.tick()
    d = await c.get(f"/deliveries/{did}")
    assert d["status"] == "open" and "partner" not in d
    assert (await p.get("/partner/me"))["performance"]["let_down"] == 1


async def test_scheduled_publish(world):
    c = await world.person(funds=100000)
    at = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()
    did = await world.delivery(c, scheduled_for=at)
    await worker.tick()
    assert (await c.get(f"/deliveries/{did}"))["status"] == "scheduled"
    await sql("update delivery_requests set scheduled_for=now()+interval '5 minutes' where id=$1", did)
    await worker.tick()
    assert (await c.get(f"/deliveries/{did}"))["status"] == "open"
    await c.post("/quote", (await world.body(c)) | {}, 422)  # extra fields are refused


async def test_auto_confirm_clear_and_withdraw(world):
    c, p = await world.person(funds=100000), await world.partner()
    did = await world.delivery(c)
    await world.carry(c, p, did, until="delivered")
    await sql("update delivery_requests set delivered_at=now()-interval '3 hours', assigned_at=now()-interval '4 hours' where id=$1", did)
    await worker.tick()
    assert (await c.get(f"/deliveries/{did}"))["status"] == "completed"
    reward = (await p.get("/wallet/earnings"))["pending"]
    await sql("update delivery_earnings set clears_at=now()-interval '1 minute' where delivery_id=$1", did)
    await worker.tick()
    e = await p.get("/wallet/earnings")
    assert (e["pending"], e["available"], e["today"]) == (0, reward, reward)
    assert (await c.post(f"/deliveries/{did}/dispute", {"reason": "too late now"}, 409))["error"]["code"] == "dispute_window_closed"

    await world.admin.call("PUT", "/admin/settings/wallet", 200, json={"min_withdrawal": 1000})
    w = {"amount": reward, "method": "bkash", "account_number": "01712345678"}
    assert (await p.post("/wallet/withdrawals", w | {"amount": reward + 1000}, 402))["error"]["code"] == "insufficient_balance"
    wid = (await p.post("/wallet/withdrawals", w, 201))["id"]
    await p.post("/wallet/withdrawals", w | {"amount": 1000}, 409)
    await world.admin.post(f"/admin/withdrawals/{wid}/review", {"approve": True}, 422)
    await world.admin.post(f"/admin/withdrawals/{wid}/review", {"approve": False, "note": "Wrong number"}, 204)
    assert (await p.get("/wallet/earnings"))["available"] == reward
    wid = (await p.post("/wallet/withdrawals", w, 201))["id"]
    await world.books()
    await world.admin.post(f"/admin/withdrawals/{wid}/review", {"approve": True, "payout_reference": "BKX123"}, 204)
    assert (await p.get("/wallet/earnings"))["available"] == 0
    month = datetime.now(timezone.utc) + timedelta(hours=6)
    pdf = await p.call("GET", f"/wallet/statement?side=partner&month={month:%Y-%m}", 200)
    assert pdf.content[:5] == b"%PDF-"
    assert "BKX" not in (await p.call("GET", f"/wallet/statement?side=customer&format=csv&month={month:%Y-%m}", 200)).text
    await world.books()


async def test_dispute_after_completion(world):
    c, p = await world.person(funds=100000), await world.partner()
    did = await world.delivery(c)
    await world.carry(c, p, did)
    charge = 100000 - (await c.get("/wallet"))["balance"]
    await c.post(f"/deliveries/{did}/dispute", {"reason": "Box was open"}, 201)
    assert (await p.get("/wallet/earnings"))["pending"] == 0
    await world.books()
    split = {"partner_amount": 1000, "refund_amount": charge - 1000, "note": "Partial refund agreed"}
    await world.admin.post(f"/admin/deliveries/{did}/resolve", split | {"refund_amount": charge}, 422)
    await world.admin.post(f"/admin/deliveries/{did}/resolve", split, 204)
    await world.admin.post(f"/admin/deliveries/{did}/resolve", split, 409)
    assert (await c.get("/wallet"))["balance"] == 99000 and (await p.get("/wallet/earnings"))["available"] == 1000
    await world.books()


async def test_failed_delivery_and_cancel_fee(world):
    c, p = await world.person(funds=100000), await world.partner()
    did = await world.delivery(c)
    await world.carry(c, p, did, until="in_transit")
    assert (await c.post(f"/deliveries/{did}/cancel", {"reason": "stop please"}, 409))["error"]["code"] == "too_late"
    await p.post(f"/partner/deliveries/{did}/fail", {"reason": "Recipient left campus"}, 204)
    case = next(x for x in await world.admin.get("/admin/cases") if x["delivery_id"] == did)
    await world.admin.post(f"/admin/cases/{case['id']}/close", {"reason": "nope nope"}, 409)
    charge = (await c.get("/wallet"))["in_escrow"]
    await world.admin.post(f"/admin/deliveries/{did}/resolve", {"partner_amount": 0, "refund_amount": charge, "note": "Full refund"}, 204)
    assert (await c.get(f"/deliveries/{did}"))["status"] == "refunded" and (await c.get("/wallet"))["balance"] == 100000
    did = await world.delivery(c)
    await world.carry(c, p, did, until="assigned")
    fee = (await c.post(f"/deliveries/{did}/cancel", {"reason": "not needed"}, 200))["fee"]
    assert fee > 0 and (await p.get("/wallet/earnings"))["available"] == fee and (await c.get("/wallet"))["balance"] == 100000 - fee
    await world.books()


async def test_risk_hold_and_confirm(world):
    c, p = await world.person(funds=500000), await world.partner()
    await world.admin.call("PUT", "/admin/settings/trust", 200, json={"pair_daily_limit": 1})
    ids = []
    for _ in range(2):
        ids.append(await world.delivery(c))
        await world.carry(c, p, ids[-1])
    f = next(x for x in await world.admin.get("/admin/risk") if x["kind"] == "repeat_pair" and x["delivery_id"] == ids[1])
    assert f["earning"] == "held"
    await world.admin.post(f"/admin/risk/{f['id']}/review", {"status": "confirmed"}, 204)
    assert (await c.get(f"/deliveries/{ids[1]}"))["status"] == "disputed"
    await world.books()
    await world.admin.call("PUT", "/admin/settings/trust", 200, json={})


async def test_referral_and_competition(world):
    await world.admin.call("PUT", "/admin/settings/incentives", 200, json={"referral_deliveries": 1})
    c, boss = await world.person(funds=500000), await world.partner("Referrer")
    code = (await boss.get("/partner/me"))["referral_code"]
    friend = await world.partner("Friend", referral=code)
    now = datetime.now(timezone.utc)
    await sql("update competitions set status='cancelled' where status='active' returning 1")
    cid = (await world.admin.post("/admin/competitions", {"title": "December dash", "metric": "deliveries", "starts_at": now.isoformat(), "ends_at": (now + timedelta(days=1)).isoformat(), "prizes": [7000]}, 201))["id"]
    await world.carry(c, friend, await world.delivery(c))
    assert (await boss.get("/wallet/earnings"))["available"] == 5000 and (await friend.get("/wallet/earnings"))["available"] == 3000
    await sql("update competitions set ends_at=now() where id=$1 returning 1", cid)
    await worker.tick()
    await worker.tick()
    assert (await friend.get("/wallet/earnings"))["available"] == 10000
    await world.books()


async def test_pricing_and_campus_rules(world):
    c = await world.person(funds=100000)
    near = await world.body(c, dropoff_floor=0)
    high = await world.body(c, dropoff_floor=6)
    big = await world.body(c, dropoff_floor=6, size="large", priority="urgent")
    assert near["expected_charge"] < high["expected_charge"] < big["expected_charge"]
    await world.admin.call("PUT", "/admin/settings/pricing", 200, json={"demand_enabled": False, "peak_windows": [{"label": "All day", "days": list(range(7)), "start": "00:00", "end": "23:59", "multiplier": 2}]})
    assert (await world.body(c, dropoff_floor=0))["expected_charge"] > near["expected_charge"] * 1.9
    await world.admin.call("PUT", "/admin/settings/pricing", 422, json={"commission_pct": 90})
    await world.admin.call("PUT", "/admin/settings/pricing", 200, json={"demand_enabled": False, "peak_windows": []})
    m = await c.get("/campus/map")
    zone = next(z for z in m["zones"] if z["code"] == "south")
    await world.admin.call("PATCH", f"/admin/zones/{zone['id']}", 204, json={"active": False})
    assert (await c.post("/deliveries", near, 422))["error"]["code"] == "location_unavailable"
    await world.admin.call("PATCH", f"/admin/zones/{zone['id']}", 204, json={"active": True})
    route = {k: near[k] for k in ("pickup_location_id", "pickup_floor", "dropoff_location_id", "dropoff_floor")}
    before = (await c.post("/campus/route", route, 200))["distance_m"]
    await world.admin.call("PATCH", "/admin/paths", 204, json={"a": "loop-3", "b": "loop-2", "is_open": False})
    assert (await c.post("/campus/route", route, 200))["distance_m"] > before
    await world.admin.call("PATCH", "/admin/paths", 204, json={"a": "loop-3", "b": "loop-2", "is_open": True})


async def test_admin_surfaces(world):
    a = world.admin
    await a.get("/admin/overview"); await a.get("/admin/live"); await a.get("/admin/ledger"); await a.get("/admin/users?q=admin"); await a.get("/admin/deliveries?q=CD-"); await a.get("/admin/partners?status=approved"); await a.get("/admin/audit")
    day = f"{datetime.now(timezone.utc) + timedelta(hours=6):%Y-%m-%d}"
    for r in ("deliveries", "ledger", "partners"):
        assert (await a.call("GET", f"/admin/reports/{r}?start={day}&end={day}", 200)).text.count("\n") > 1
    loc = {"code": f"T-{uuid.uuid4().hex[:6]}", "name": "Room 501", "kind": "classroom", "zone_id": 2, "building_id": 1, "node_id": "wing-c", "fixed_floor": 5}
    lid = (await a.post("/admin/locations", loc, 201))["id"]
    await a.post("/admin/locations", loc, 409)
    await a.call("PUT", f"/admin/locations/{lid}", 204, json=loc | {"is_active": False})
    c = await world.person(funds=100000)
    did = await world.delivery(c)
    p = await world.partner()
    assert any(x["partner_id"] == p.id for x in (await a.get(f"/admin/deliveries/{did}/candidates"))["ranked"])
    await a.post(f"/admin/deliveries/{did}/assign", {"partner_id": p.id}, 204)
    await a.post(f"/admin/deliveries/{did}/unassign", {"reason": "wrong person"}, 204)
    assert (await p.get("/partner/me"))["performance"]["let_down"] == 0
    await a.post(f"/admin/deliveries/{did}/cancel", {"reason": "test cleanup"}, 204)
    await world.books()
