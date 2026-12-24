"""Writes the data behind the static preview on GitHub Pages (frontend/src/data/preview.json) from the migrations.

Run after changing prices, rules or the campus:  backend/.venv/Scripts/python tools/build_preview.py
It uses its own database, cd_test_preview, on the development server. It also writes tools/preview_cases.json: real
prices from the API that `node tools/check_preview.mjs` compares with the browser's calculator.
"""
import asyncio
import json
import os
import random
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE = os.environ.get("TEST_PG", "postgresql://postgres@127.0.0.1:54329")
os.environ |= {"DATABASE_URL": f"{BASE}/cd_test_preview", "APP_SECRET": "p" * 40, "ENVIRONMENT": "test", "SMTP_HOST": ""}
sys.path.insert(0, str(ROOT / "backend"))
import asyncpg  # noqa: E402
from app import cli, db  # noqa: E402
from app.routers.campus import campus_map, public_config  # noqa: E402
from app.services import pricing  # noqa: E402
from app.settings_store import Pricing, load  # noqa: E402


async def main():
    admin = await asyncpg.connect(BASE + "/postgres")
    await admin.execute("drop database if exists cd_test_preview with (force)")
    await admin.close()
    await cli.migrate()
    await db.open_pool()
    async with db.tx() as c:
        p = await load(c, Pricing)
        campus = await campus_map(c)
        data = {"config": await public_config(c), "pricing": p.model_dump(), "campus": campus}
        cases, sizes, quiet, busy = [], ("envelope", "small", "medium", "large"), datetime.fromisoformat("2026-01-01T09:00+06:00"), datetime.fromisoformat("2026-01-03T12:30+06:00")
        for a in campus["locations"]:
            for b in campus["locations"]:
                for floor in range(b["floor_min"], b["floor_max"] + 1):
                    if a["id"] == b["id"]:
                        continue
                    size, at = random.choice(sizes), random.choice((quiet, busy))
                    q = await pricing.quote(c, pickup_id=a["id"], pickup_floor=a["floor_min"], dropoff_id=b["id"], dropoff_floor=floor, size=size, priority="normal", at=at)
                    q.pop("commission")
                    cases.append({"body": {"pickup_location_id": a["id"], "pickup_floor": a["floor_min"], "dropoff_location_id": b["id"], "dropoff_floor": floor, "size": size}, "at": at.isoformat(), "quote": q})
    await db.close_pool()
    (ROOT / "frontend/src/data/preview.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", "utf8")
    (ROOT / "tools/preview_cases.json").write_text(json.dumps(cases, ensure_ascii=False, separators=(",", ":")) + "\n", "utf8")
    print(len(cases), "prices")


asyncio.run(main())
