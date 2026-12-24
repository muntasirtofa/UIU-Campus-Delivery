"""Operations commands: python -m app.cli <migrate|make-admin|seed-demo>"""
import argparse
import asyncio
import io
import re
import sys
import uuid
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import asyncpg

from . import db
from .config import get_config

ROOT = Path(__file__).resolve().parent.parent.parent
DATABASE = ROOT / "database"


async def migrate(url=None):
    """Apply whatever is missing. Safe to run at every start, even from several servers at once."""
    url = url or get_config().database_url
    try:
        conn = await asyncpg.connect(url, ssl=db.tls(url))
    except asyncpg.InvalidCatalogNameError:  # first run on your own PostgreSQL: create the database
        u = urlsplit(url)
        name = u.path.lstrip("/")
        if not re.fullmatch(r"\w+", name):
            sys.exit("Unexpected database name")
        admin = await asyncpg.connect(urlunsplit(u._replace(path="/postgres")), ssl=db.tls(url))
        await admin.execute(f'create database "{name}"')
        await admin.close()
        conn = await asyncpg.connect(url, ssl=db.tls(url))
    try:
        await conn.execute("select pg_advisory_lock(72010)")  # released when the connection closes
        await conn.execute("create schema if not exists private; create table if not exists private.schema_migrations(name text primary key, applied_at timestamptz default now())")
        done = {r["name"] for r in await conn.fetch("select name from private.schema_migrations")}
        for f in sorted((DATABASE / "migrations").glob("*.sql")):
            if f.name not in done:
                async with conn.transaction():
                    await conn.execute(f.read_text("utf8"))
                    await conn.execute("insert into private.schema_migrations(name) values($1)", f.name)
                print("applied", f.name)
    finally:
        await conn.close()


async def make_admin(email):
    await db.open_pool()
    async with db.tx() as conn:
        uid = await conn.fetchval("update users set role='admin' where email=$1 returning id", email.lower())
        if not uid:
            sys.exit("No account with that email. Sign up in the app first, then run this again.")
        await conn.execute("insert into admin_activity_logs(actor_id,action,entity_type,entity_id) values(null,'user.make_admin','user',$1)", str(uid))
    await db.close_pool()
    print(email, "is now an administrator")


async def seed_demo(password):
    """Creates demo people and runs real deliveries through the real services. Development only."""
    cfg = get_config()
    if cfg.environment == "production" or cfg.smtp_host:
        sys.exit("Demo data is only for local development.")
    from PIL import Image, ImageDraw
    from . import storage
    from . import accounts
    from .schemas import DeliveryIn
    from .security import handover_code
    from .services import deliveries as svc, dispatch, pricing, wallet
    await db.open_pool()
    people = [("admin", "Nusrat Jahan", 1, 0), ("customer", "Tanvir Ahmed", 0, 0), ("partner", "Rafiul Islam", 0, 1), ("sadia", "Sadia Rahman", 0, 1), ("mehedi", "Mehedi Hasan", 0, 1), ("farhana", "Farhana Akter", 0, 0)]
    ids = {}
    for i, (key, name, is_admin, is_partner) in enumerate(people):
        email = f"{key}@demo.uiu.ac.bd"
        async with db.tx() as conn:
            uid = await conn.fetchval("select id from users where email=$1", email)
        if uid:
            await db.close_pool()
            sys.exit("Demo data already exists.")
        await accounts.signup(email, password, name, f"0170000000{i}")
        async with db.tx() as conn:
            uid = ids[key] = await conn.fetchval("select id from users where email=$1", email)
            if is_admin:
                await conn.execute("update users set role='admin' where id=$1", uid)
            if is_partner:
                img = Image.new("RGB", (900, 560), "#F1F4EE")
                d = ImageDraw.Draw(img)
                d.rectangle([0, 0, 900, 110], fill="#08624A")
                d.text((40, 40), "DEMO CARD - NOT A REAL ID", fill="white", font_size=34)
                d.text((40, 180), name, fill="#10231C", font_size=54)
                buf = io.BytesIO(); img.save(buf, "PNG")
                path = await storage.save(conn, uid, storage.clean_image(buf.getvalue()))
                await conn.execute("insert into delivery_partners(user_id,student_id,department,id_card_path,referral_code,status,is_online,online_since,last_seen_at,reviewed_by,reviewed_at) values($1,$2,'Computer Science and Engineering',$3,$4,'approved',true,now(),now(),$5,now())", uid, f"01120000{i:02d}", path, f"DEMO{i}XY", ids["admin"])
    async with db.tx() as conn:
        for k in ("customer", "farhana"):
            tid = await conn.fetchval("insert into topup_requests(customer_id,amount,method,reference,status,reviewed_by,reviewed_at) values($1,200000,'desk',$2,'approved',$3,now()) returning id", ids[k], f"DEMO-{k}", ids["admin"])
            await wallet.post(conn, "topup", f"topup:{tid}", f"Desk DEMO-{k}", [("sys_cash", None, -200000), ("customer", ids[k], 200000)], actor=ids["admin"])
        loc = {r["code"]: r["id"] for r in await conn.fetch("select code,id from delivery_locations")}
    async def request(who, a, fa, b, fb, category, size, desc, priority="normal", ra=None, rb=None):
        async with db.tx() as conn:
            user = await conn.fetchrow("select * from users where id=$1", ids[who])
            q = await pricing.quote(conn, pickup_id=loc[a], pickup_floor=fa, dropoff_id=loc[b], dropoff_floor=fb, size=size, priority=priority)
            r = await svc.create(conn, user, DeliveryIn(client_request_id=uuid.uuid4(), expected_charge=q["charge"], pickup_location_id=loc[a], pickup_floor=fa, dropoff_location_id=loc[b], dropoff_floor=fb, size=size, priority=priority,
                category=category, description=desc, pickup_room=ra, dropoff_room=rb, recipient_name="Imran Hossain", recipient_phone="01710000000"))
            return r["id"]
    done = [("customer", "MAIN-GATE", 0, "WEST-WING", 3, "document", "envelope", "Printed lab report", "partner", 5), ("farhana", "CAFETERIA", 0, "EAST-WING", 4, "food", "small", "Lunch box", "partner", 5),
            ("customer", "LIBRARY", 1, "CENTRAL-WING", 2, "book", "medium", "Two algorithms textbooks", "sadia", 4), ("farhana", "BUS-STOP", 0, "SOUTH-BLOCK", 5, "electronics", "small", "Scientific calculator", "partner", 5), ("customer", "WEST-GATE", 0, "LIBRARY", 2, "stationery", "small", "Graph paper and markers", "mehedi", 5)]
    for who, a, fa, b, fb, cat, size, desc, partner, stars in done:
        did, pid = await request(who, a, fa, b, fb, cat, size, desc), ids[partner]
        async with db.tx() as conn:
            admin = await conn.fetchrow("select * from users where id=$1", ids["admin"])
            await dispatch.admin_assign(conn, did, pid, admin)
            # A walk takes minutes, not milliseconds: without this the fraud rules rightly flag every demo delivery.
            await conn.execute("update delivery_requests set created_at=now()-make_interval(mins=>eta_minutes+3), published_at=now()-make_interval(mins=>eta_minutes+3), assigned_at=now()-make_interval(mins=>eta_minutes+1) where id=$1", did)
        async with db.tx() as conn:
            for stage in ("pickup", "dropoff"):
                await svc.arrive(conn, did, pid, stage)
                assert await svc.verify(conn, did, pid, stage, handover_code(did, stage, 0)) is None
            user = await conn.fetchrow("select * from users where id=$1", ids[who])
            await svc.confirm(conn, did, user)
            await svc.rate(conn, did, user, stars, None)
    async with db.tx() as conn:  # leave partners offline so the open jobs wait on the marketplace
        await conn.execute("update delivery_partners set is_online=false, online_since=null")
    await request("farhana", "CAFETERIA", 0, "WEST-WING", 4, "food", "small", "Chicken khichuri and a cold drink", "express", rb="Room 412")
    await request("customer", "MAIN-GATE", 0, "EAST-WING", 2, "document", "envelope", "Signed internship form", rb="Office 208")
    await request("farhana", "LIBRARY", 1, "FIELD", 0, "book", "medium", "Digital logic design, 2 volumes")
    async with db.tx() as conn:
        await conn.execute("insert into community_posts(author_id,kind,body,is_pinned) values($1,'announcement',$2,true)", ids["admin"], "Welcome to the partner community. Keep items upright, call the recipient when you reach the floor, and never hand over without the code.")
        print("books balance:", (await wallet.reconcile(conn))["ok"])
    await db.close_pool()
    print("Demo accounts:", ", ".join(f"{k}@demo.uiu.ac.bd" for k in ids))


def main():
    p = argparse.ArgumentParser(prog="app.cli")
    s = p.add_subparsers(dest="cmd", required=True)
    s.add_parser("migrate")
    s.add_parser("make-admin").add_argument("email")
    s.add_parser("seed-demo").add_argument("--password", required=True, help="password for every demo account")
    a = p.parse_args()
    asyncio.run({"migrate": migrate, "make-admin": lambda: make_admin(a.email), "seed-demo": lambda: seed_demo(a.password)}[a.cmd]())


if __name__ == "__main__":
    main()
