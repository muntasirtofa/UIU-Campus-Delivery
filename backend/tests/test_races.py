"""The promises that matter most when several people press the button at once."""
import asyncio
from collections import Counter

from app import db


async def test_one_job_one_partner(world):
    c = await world.person(funds=500000)
    partners = [await world.partner(f"Racer {i}") for i in range(8)]
    for _ in range(3):
        did = await world.delivery(c)
        r = await asyncio.gather(*(p.call("POST", f"/partner/jobs/{did}/accept") for p in partners))
        codes = Counter(x.status_code for x in r)
        assert codes[200] == 1 and codes[409] == 7, [x.text for x in r]
        winner = partners[[x.status_code for x in r].index(200)]
        async with db.tx() as conn:
            assert await conn.fetchval("select count(*) from delivery_assignments where delivery_id=$1 and status='accepted'", did) == 1
        await world.carry_rest(c, winner, did)
    await world.books()


async def test_limit_holds_under_parallel_accepts(world):
    c, p = await world.person(funds=500000), await world.partner()
    jobs = [await world.delivery(c) for _ in range(5)]
    r = await asyncio.gather(*(p.call("POST", f"/partner/jobs/{j}/accept") for j in jobs))
    assert Counter(x.status_code for x in r) == {200: 2, 409: 3}


async def test_cancel_against_accept(world):
    c = await world.person(funds=500000)
    for _ in range(4):
        p = await world.partner()
        did = await world.delivery(c)
        await asyncio.gather(c.call("POST", f"/deliveries/{did}/cancel", json={"reason": "changed my mind"}), p.call("POST", f"/partner/jobs/{did}/accept"))
        assert (await c.get(f"/deliveries/{did}"))["status"] == "cancelled"
    await world.books()


async def test_wallet_cannot_be_overspent(world):
    c = await world.person()
    body = await world.body(c)
    await world.admin.post("/admin/desk-credit", {"email": c.email, "amount": body["expected_charge"] * 2, "receipt": "overspend-1"}, 201)
    bodies = [await world.body(c) for _ in range(6)]
    r = await asyncio.gather(*(c.call("POST", "/deliveries", json=b) for b in bodies))
    assert Counter(x.status_code for x in r) == {201: 2, 402: 4}
    assert (await c.get("/wallet"))["balance"] == 0
    await world.books()


async def test_double_submit_and_double_review(world):
    c = await world.person(funds=500000)
    body = await world.body(c)
    r = await asyncio.gather(*(c.call("POST", "/deliveries", json=body) for _ in range(5)))
    assert all(x.status_code in (201, 409) for x in r) and len({x.json()["id"] for x in r if x.status_code == 201}) == 1
    assert (await c.get("/wallet"))["in_escrow"] == body["expected_charge"]
    await world.admin.call("PUT", "/admin/settings/wallet", 200, json={"bkash_number": "01700000000"})
    before = (await c.get("/wallet"))["balance"]
    tid = (await c.post("/wallet/topups", {"amount": 10000, "method": "bkash", "reference": "TRX9ABC1"}, 201))["id"]
    r = await asyncio.gather(*(world.admin.call("POST", f"/admin/topups/{tid}/review", json={"approve": True}) for _ in range(5)))
    assert Counter(x.status_code for x in r) == {204: 1, 409: 4}
    assert (await c.get("/wallet"))["balance"] == before + 10000
    other = await world.person()
    assert (await other.post("/wallet/topups", {"amount": 10000, "method": "bkash", "reference": "trx9abc1"}, 409))["error"]["code"] == "reference_used"


async def test_confirm_races_pay_once(world):
    c, p = await world.person(funds=500000), await world.partner()
    did = await world.delivery(c)
    await world.carry(c, p, did, until="delivered")
    r = await asyncio.gather(*(c.call("POST", f"/deliveries/{did}/confirm") for _ in range(6)))
    assert all(x.status_code == 204 for x in r)
    async with db.tx() as conn:
        assert await conn.fetchval("select count(*) from delivery_earnings where delivery_id=$1", did) == 1
    await world.books()
