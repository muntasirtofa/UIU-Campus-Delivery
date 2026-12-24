"""Running on somebody else's server: settings, and letting an idle database sleep."""
import asyncio

import pytest

from app import db, worker
from app.config import Config
from app.events import Hub
from app.services import dispatch


def test_settings_for_any_host():
    base = {"app_secret": "s" * 40, "_env_file": None}
    c = Config(database_url="postgres://u:p@db.example.com/app?channel_binding=require&sslmode=require", **base)
    assert c.database_url == "postgresql://u:p@db.example.com/app?sslmode=require"
    assert db.tls(c.database_url).check_hostname
    assert not db.tls("postgresql://postgres@127.0.0.1:1/x") and not db.tls("postgresql://u:p@db:5432/app?sslmode=disable")
    for pooled in ("postgresql://u:p@ep-x-pooler.example.com/db", "postgresql://u:p@db.example.com:6543/db"):
        with pytest.raises(ValueError, match="pooled"):
            Config(database_url=pooled, **base)
    with pytest.raises(ValueError, match="SMTP_HOST"):
        Config(environment="production", smtp_host="", **base)
    with pytest.raises(ValueError, match="MAIL_FROM"):
        Config(smtp_host="mail.example.com", mail_from="", **base)
    assert Config(environment="production", smtp_host="mail.example.com", mail_from="A <a@example.com>", **base)


async def test_worker_sleeps_until_due(world, monkeypatch):
    async def due():
        async with db.tx() as c:
            return await worker.next_due(c)
    async with db.tx() as c:  # finish whatever other tests left behind
        await c.execute("update delivery_partners set is_online=false, online_since=null")
        await c.execute("update competitions set status='cancelled' where status='active'")
        await c.execute("update delivery_earnings set clears_at=now() where status='pending'")
        await c.execute("update delivery_requests set delivered_at=now()-interval '3 days' where status='delivered'")
        await c.execute("update delivery_requests set assigned_at=now()-interval '3 days' where status='assigned'")
    for _ in range(3):
        async with db.tx() as c:
            await c.execute("update delivery_requests set expires_at=now()-interval '1 second' where status='open'")
            await c.execute("update delivery_earnings set clears_at=now() where status='pending'")
        await worker.tick()
    assert await due() is None
    ticks = []

    async def counted():
        ticks.append(1)
    monkeypatch.setattr(worker, "tick", counted)
    monkeypatch.setattr(worker.get_config(), "worker_interval", 0.05)
    task = asyncio.create_task(worker.run())
    await asyncio.sleep(0.8)
    assert len(ticks) == 1  # nothing pending: one look, then silence
    worker.poke()
    await asyncio.sleep(0.4)
    assert len(ticks) == 2
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)

    did = await world.delivery(await world.person(funds=100000))
    left = await due()
    assert 0 < left <= 45 * 60
    async with db.tx() as c:
        await dispatch.expire(c, await c.fetchrow("select * from delivery_requests where id=$1", did))
    assert await due() is None


async def test_listener_rests_and_recovers(world):
    """It connects for the first person, lets go after the last, and tells clients to refetch only after a real drop."""
    class Socket:
        def __init__(self):
            self.got = []

        async def send_text(self, text):
            self.got.append(text)

    async def until(check):
        async with asyncio.timeout(10):
            while not check():
                await asyncio.sleep(0.02)

    hub, ws = Hub(), Socket()
    hub.KEEPALIVE = 0.1
    task = asyncio.create_task(hub.run())
    try:
        await asyncio.sleep(0.2)
        assert not hub.live.is_set()
        for _ in range(3):  # coming and going must not look like a lost connection
            hub.join(ws, ["user:x"])
            await hub.listening()
            await asyncio.sleep(0.3)
            assert hub.live.is_set() and ws.got == []
            hub.leave(ws)
            await until(lambda: not hub.live.is_set())
        hub.join(ws, ["user:x"])
        await hub.listening()
        async with db.tx() as c:
            assert await c.fetchval("select count(pg_terminate_backend(pid)) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and application_name='campus-events'") >= 1
        await until(lambda: ws.got)
        assert ws.got == ['{"type":"resync","data":{}}'] and hub.live.is_set()
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


async def test_no_connection_is_kept_when_idle(world):
    holders = db.pool._holders
    assert db.pool.get_min_size() == 0 and holders[0]._max_inactive_time <= 240  # serverless hosts sleep after about 300 s
