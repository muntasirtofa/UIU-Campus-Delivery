"""Permissions, privacy, and the rules PostgreSQL enforces by itself."""
import json

import asyncpg
import pytest

from app import db


async def test_role_boundaries(world, http):
    c, p = await world.person(funds=100000), await world.partner()
    for path in ("/admin/overview", "/admin/finance", "/admin/users", "/admin/audit", "/admin/settings", "/admin/live"):
        await c.call("GET", path, 403)
        await p.call("GET", path, 403)
        assert (await http.get("/api/v1" + path)).status_code == 401
    await c.call("GET", "/partner/jobs", 403)
    pending = await world.person()
    await world.apply(pending)
    await pending.call("GET", "/partner/jobs", 403)
    did = await world.delivery(c)
    await (await world.person()).call("GET", f"/deliveries/{did}", 404)
    await p.call("GET", f"/deliveries/{did}", 404)  # not assigned yet, so no private details
    off = await world.partner(online=False)
    assert (await off.post(f"/partner/jobs/{did}/accept", expect=409))["error"]["code"] == "offline"


async def test_partner_cannot_serve_self(world):
    p = await world.partner()
    await world.admin.post("/admin/desk-credit", {"email": p.email, "amount": 100000, "receipt": "self-1234"}, 201)
    did = await world.delivery(p)
    assert did not in [j["id"] for j in (await p.get("/partner/jobs"))["jobs"]]
    assert (await p.post(f"/partner/jobs/{did}/accept", expect=409))["error"]["code"] == "own_job"
    assert (await world.admin.post(f"/admin/deliveries/{did}/assign", {"partner_id": p.id}, 409))["error"]["code"] == "own_job"


async def test_wrong_codes_lock_and_flag(world):
    c, p = await world.person(funds=100000), await world.partner()
    did = await world.delivery(c)
    await world.carry(c, p, did, until="at_pickup")
    right = (await c.get(f"/deliveries/{did}"))["codes"]["pickup"]
    wrong = "000000" if right != "000000" else "111111"
    for left in (4, 3, 2, 1, 0):
        r = await p.post(f"/partner/deliveries/{did}/verify/pickup", {"code": wrong}, 422)
        assert (str(left) if left else "locked") in r["error"]["message"]
    assert (await p.post(f"/partner/deliveries/{did}/verify/pickup", {"code": right}, 429))["error"]["code"] == "code_locked"
    assert any(f["kind"] == "code_guessing" and f["delivery_id"] == did for f in await world.admin.get("/admin/risk"))


async def test_codes_change_after_release(world):
    c, a, b = await world.person(funds=100000), await world.partner(), await world.partner()
    did = await world.delivery(c)
    await world.carry(c, a, did, until="at_pickup")
    old = (await c.get(f"/deliveries/{did}"))["codes"]["pickup"]
    await a.post(f"/partner/deliveries/{did}/release", {"reason": "class started"}, 204)
    await a.call("GET", f"/deliveries/{did}", 404)
    assert (await c.get(f"/deliveries/{did}"))["codes"]["pickup"] != old
    await world.carry(c, b, did)


async def test_suspension_is_immediate(world):
    p = await world.partner()
    await world.admin.post(f"/admin/users/{p.id}/suspension", {"suspended": True, "reason": "Testing rules"}, 204)
    assert (await p.call("GET", "/me", 403)).json()["error"]["code"] == "suspended"
    await world.admin.post(f"/admin/users/{p.id}/suspension", {"suspended": False}, 204)
    await p.get("/me")


async def test_database_refuses_bad_writes(world):
    c, p = await world.person(funds=100000), await world.partner()
    did = await world.delivery(c)

    async def refused(sql, *args, error=asyncpg.PostgresError):
        with pytest.raises(error):
            async with db.tx() as conn:
                await conn.execute(sql, *args)
    await refused("update delivery_requests set status='completed', partner_id=$2 where id=$1", did, p.id, error=asyncpg.CheckViolationError)
    await refused("update delivery_requests set charge=charge+100, reward=reward+100 where id=$1", did, error=asyncpg.CheckViolationError)
    await refused("update delivery_requests set partner_id=customer_id, status='assigned' where id=$1", did, error=asyncpg.CheckViolationError)
    await refused("update delivery_wallets set balance=balance+1000 where owner_id=$1", c.id)
    await refused("update wallet_entries set amount=amount*2")
    await refused("delete from wallet_transactions")
    await refused("truncate admin_activity_logs")
    await refused("""with t as (insert into wallet_transactions(kind,idempotency_key,memo) values('adjustment','bad','bad') returning id)
        insert into wallet_entries(transaction_id,wallet_id,amount) select t.id, w.id, 500 from t, delivery_wallets w where w.owner_id=$1""", c.id, error=asyncpg.CheckViolationError)
    await refused("""insert into delivery_assignments(delivery_id,partner_id,source,status) values($1,$2,'admin','accepted'),($1,$2,'admin','accepted')""", did, p.id, error=asyncpg.UniqueViolationError)
    with pytest.raises(asyncpg.CheckViolationError):  # sign-up straight against the auth table
        async with db.tx() as conn:
            await conn.execute("insert into auth.users(email,encrypted_password) values('intruder@gmail.com','x')")


async def test_row_level_security(world):
    a, b, p = await world.person(funds=100000), await world.person(funds=100000), await world.partner()
    did = await world.delivery(a)

    async def as_user(uid, sql, *args):
        async with db.tx() as conn:
            await conn.execute("select set_config('request.jwt.claims',$1,true)", json.dumps({"sub": str(uid)}))
            await conn.execute("set local role authenticated")
            return await conn.fetch(sql, *args)
    assert len(await as_user(a.id, "select 1 from delivery_requests where id=$1", did)) == 1
    assert len(await as_user(b.id, "select 1 from delivery_requests where id=$1", did)) == 0
    assert len(await as_user(p.id, "select 1 from delivery_requests where id=$1", did)) == 0
    assert [str(r["id"]) for r in await as_user(b.id, "select id from users")] == [b.id]
    assert {str(r["owner_id"]) for r in await as_user(b.id, "select owner_id from delivery_wallets")} == {b.id}
    assert len(await as_user(b.id, "select 1 from wallet_entries")) == 1
    assert len(await as_user(world.admin.id, "select 1 from delivery_requests where id=$1", did)) == 1
    assert len(await as_user(b.id, "select 1 from admin_activity_logs")) == 0
    assert len(await as_user(b.id, "select 1 from community_posts")) == 0
    for sql in ("update users set role='admin'", "insert into notifications(user_id,kind,title,body) select id,'x','x','x' from users", "delete from delivery_requests", "select * from delivery_code_attempts"):
        with pytest.raises(asyncpg.InsufficientPrivilegeError):
            await as_user(b.id, sql)
    with pytest.raises(asyncpg.InsufficientPrivilegeError):
        async with db.tx() as conn:
            await conn.execute("set local role anon")
            await conn.fetch("select * from users")


async def test_application_rules(world):
    p, q = await world.person(), await world.person()
    await world.apply(p, student_id="0112233445")
    assert (await world.apply(q, student_id="0112233445", expect=409)).json()["error"]["code"] == "student_id_taken"
    assert (await world.apply(q, referral="NOPE", expect=422)).json()["error"]["code"] == "bad_referral"
    r = await q.call("POST", "/partner/apply", 422, data={"student_id": "0119999999", "department": "CSE"}, files={"id_card": ("x.png", b"<script>", "image/png")})
    assert r.json()["error"]["code"] == "bad_image"
    await p.call("GET", f"/admin/partners/{p.id}/id-card", 403)
    assert (await world.admin.call("GET", f"/admin/partners/{p.id}/id-card", 200)).headers["content-type"] == "image/jpeg"
    await world.admin.post(f"/admin/partners/{p.id}/review", {"status": "rejected"}, 422)
    await world.admin.post(f"/admin/partners/{p.id}/review", {"status": "rejected", "note": "Blurry photo"}, 204)
    await world.apply(p, student_id="0112233445")
