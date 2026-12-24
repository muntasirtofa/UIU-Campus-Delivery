"""Real PostgreSQL, real services, real HTTP layer. Each worker database is dropped and rebuilt.
Set TEST_DB to run files in parallel, for example TEST_DB=cd_test_a pytest tests/test_money.py"""
import io
import os
import re
import uuid

NAME = os.environ.get("TEST_DB", "cd_test")
assert re.fullmatch(r"cd_test\w*", NAME), "test databases must be named cd_test*"
BASE = os.environ.get("TEST_PG", "postgresql://postgres@127.0.0.1:54329")
os.environ |= {"DATABASE_URL": f"{BASE}/{NAME}", "APP_SECRET": "t" * 40, "ENVIRONMENT": "test", "AUTH_PROVIDER": "local", "STORAGE_PROVIDER": "local", "RUN_WORKER": "false"}

import asyncpg
import httpx
import pytest_asyncio
from PIL import Image

from app import cli, db, security, storage
from app.main import app
from app.routers import auth as auth_router


@pytest_asyncio.fixture(scope="session", autouse=True)
async def database(tmp_path_factory):
    storage.LOCAL = tmp_path_factory.mktemp("storage")
    admin = await asyncpg.connect(BASE + "/postgres")
    await admin.execute(f'drop database if exists "{NAME}" with (force)')
    await admin.close()
    await cli.migrate()
    await db.open_pool()
    for limiter in (auth_router.per_account, auth_router.per_ip, auth_router.signups):
        limiter.limit = 10_000
    async with db.tx() as c:  # predictable prices and no automatic offers unless a test asks for them
        await c.execute("insert into platform_settings(key,value) values('pricing',$1),('dispatch',$2) on conflict (key) do update set value=excluded.value", {"peak_windows": [], "demand_enabled": False}, {"mode": "marketplace"})
    yield
    await db.close_pool()


class Person:
    def __init__(self, http, token, id, email):
        self.http, self.h, self.id, self.email, self.token = http, {"Authorization": f"Bearer {token}"}, id, email, token

    async def call(self, method, path, expect=None, **kw):
        r = await self.http.request(method, "/api/v1" + path, headers=self.h, **kw)
        if expect is not None:
            assert r.status_code == expect, f"{method} {path} -> {r.status_code}: {r.text[:400]}"
        return r

    async def get(self, path, expect=200):
        return (await self.call("GET", path, expect)).json()

    async def post(self, path, body=None, expect=None):
        r = await self.call("POST", path, expect, json=body if body is not None else {})
        return r.json() if r.content else None


@pytest_asyncio.fixture(scope="session")
async def http(database):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test") as c:
        yield c


class World:
    def __init__(self, http):
        self.http, self.n, self.admin = http, 0, None

    async def person(self, name="Test Person", funds=0) -> Person:
        self.n += 1
        email = f"u{self.n}.{uuid.uuid4().hex[:6]}@bscse.uiu.ac.bd"
        r = await self.http.post("/api/v1/auth/signup", json={"email": email, "password": "correct horse", "full_name": name, "phone": "01712345678"})
        assert r.status_code == 201, r.text
        p = Person(self.http, r.json()["access_token"], None, email)
        p.id = (await p.get("/me"))["id"]
        if funds:
            await self.admin.post("/admin/desk-credit", {"email": email, "amount": funds, "receipt": uuid.uuid4().hex[:12]}, 201)
        return p

    async def partner(self, name="Test Partner", online=True, referral="") -> Person:
        p = await self.person(name)
        await self.apply(p, referral)
        await self.admin.post(f"/admin/partners/{p.id}/review", {"status": "approved"}, 204)
        if online:
            await p.post("/partner/availability", {"online": True}, 200)
        return p

    async def apply(self, p, referral="", expect=201, student_id=None):
        buf = io.BytesIO()
        Image.new("RGB", (300, 200), "white").save(buf, "PNG")
        return await p.call("POST", "/partner/apply", expect, data={"student_id": student_id or str(uuid.uuid4().int)[:10], "department": "CSE", "referral_code": referral}, files={"id_card": ("id.png", buf.getvalue(), "image/png")})

    async def body(self, customer, **over):
        loc = {x["code"]: x["id"] for x in (await customer.get("/campus/map"))["locations"]}
        b = {"pickup_location_id": loc["MAIN-GATE"], "pickup_floor": 0, "dropoff_location_id": loc["WEST-WING"], "dropoff_floor": 3, "size": "small", "priority": "normal"} | over
        q = await customer.post("/quote", b, 200)
        return {"client_request_id": str(uuid.uuid4()), "expected_charge": q["charge"], "category": "document", "description": "Lab report", "dropoff_room": "304", "recipient_name": "Imran", "recipient_phone": "01812345678"} | b

    async def delivery(self, customer, **over) -> str:
        return (await customer.post("/deliveries", await self.body(customer, **over), 201))["id"]

    async def carry(self, customer, partner, did, *, until="completed"):
        """Walk a job through the real endpoints."""
        steps = ["assigned", "at_pickup", "in_transit", "at_dropoff", "delivered", "completed"]
        for s in steps[: steps.index(until) + 1]:
            if s == "assigned":
                await partner.post(f"/partner/jobs/{did}/accept", expect=200)
            elif s in ("at_pickup", "at_dropoff"):
                await partner.post(f"/partner/deliveries/{did}/arrived/{'pickup' if s == 'at_pickup' else 'dropoff'}", expect=204)
            elif s in ("in_transit", "delivered"):
                stage = "pickup" if s == "in_transit" else "dropoff"
                code = (await customer.get(f"/deliveries/{did}"))["codes"][stage]
                await partner.post(f"/partner/deliveries/{did}/verify/{stage}", {"code": code}, 200)
            else:
                await customer.post(f"/deliveries/{did}/confirm", expect=204)

    async def books(self):
        r = (await self.admin.get("/admin/finance"))["reconciliation"]
        assert r["ok"], r


@pytest_asyncio.fixture(scope="session")
async def world(http):
    w = World(http)
    w.admin = await w.person("Admin One")
    async with db.tx() as c:
        await c.execute("update users set role='admin' where id=$1", w.admin.id)
    return w


async def _rest(self, customer, partner, did):
    for stage in ("pickup", "dropoff"):
        await partner.post(f"/partner/deliveries/{did}/arrived/{stage}", expect=204)
        code = (await customer.get(f"/deliveries/{did}"))["codes"][stage]
        await partner.post(f"/partner/deliveries/{did}/verify/{stage}", {"code": code}, 200)
    await customer.post(f"/deliveries/{did}/confirm", expect=204)


World.carry_rest = _rest
