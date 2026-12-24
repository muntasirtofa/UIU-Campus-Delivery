"""Time-driven transitions. Safe to run in every API process: an advisory lock lets one tick at a time."""
import asyncio
import logging

from . import db
from .config import get_config
from .events import emit
from .services import deliveries, dispatch, rewards, wallet
from .settings_store import Dispatch, load

log = logging.getLogger("campus.worker")
LOCK = 740211


async def _each(sql, handler, *args):
    """Handle rows one per transaction, so a single bad row cannot block the rest."""
    async with db.tx() as conn:
        ids = [r[0] for r in await conn.fetch(sql, *args)]
    for i in ids:
        try:
            async with db.tx() as conn:
                await handler(conn, i)
        except Exception:
            log.exception("worker step %s failed for %s", handler.__name__, i)
    return len(ids)


async def _publish(conn, i):
    d = await deliveries.lock(conn, i)
    if d["status"] == "scheduled":
        await dispatch.advance(conn, await deliveries.transition(conn, d, "open", None, "Scheduled time reached"))


async def _lapse(conn, i):  # an unanswered offer or an abandoned hold
    d = await deliveries.lock(conn, i)
    if await conn.fetchval("update delivery_assignments set status='expired', ended_at=now() where delivery_id=$1 and status in ('offered','reserved') and expires_at<=now() returning 1", i) and d["status"] == "open":
        await emit(conn, ["partners", "admins"], "market.changed", {"id": i})
        await dispatch.advance(conn, d)


async def _offer(conn, i):
    d = await deliveries.lock(conn, i)
    if d["status"] == "open":
        await dispatch.advance(conn, d)


async def _expire(conn, i):
    d = await deliveries.lock(conn, i)
    if d["status"] == "open" and await conn.fetchval("select $1 <= now()", d["expires_at"]):
        await dispatch.expire(conn, d)


async def _no_show(conn, i):
    d = await deliveries.lock(conn, i)
    if d["status"] == "assigned":
        await dispatch.unassign(conn, i, "The partner did not reach the pickup in time")


async def _auto_confirm(conn, i):
    d = await deliveries.lock(conn, i)
    if d["status"] == "delivered":
        await deliveries.complete(conn, d, None, "Confirmed automatically")


async def _clear(conn, i):
    e = await conn.fetchrow("select e.*, d.code from delivery_earnings e join delivery_requests d on d.id=e.delivery_id where e.id=$1 and e.status='pending' for update of e", i)
    if e:
        await wallet.clear_earning(conn, e)


async def _finish(conn, i):
    c = await conn.fetchrow("select * from competitions where id=$1 and status='active' for update", i)
    if c:
        await rewards.finish_competition(conn, c)


async def tick():
    async with db.pool.acquire() as guard, guard.transaction():
        if not await guard.fetchval("select pg_try_advisory_xact_lock($1)", LOCK):
            return
        cfg = await load(guard, Dispatch)
        await _each("select id from delivery_requests where status='scheduled' and scheduled_for - make_interval(mins => $1) <= now()", _publish, cfg.schedule_lead_minutes)
        await _each("select id from delivery_requests where status='open' and expires_at <= now()", _expire)
        await _each("select distinct delivery_id from delivery_assignments where status in ('offered','reserved') and expires_at <= now()", _lapse)
        if cfg.mode != "marketplace":
            await _each("""select d.id from delivery_requests d where status='open' and ($1 = 'auto' or offer_round < $2)
                and exists (select 1 from delivery_partners where is_online)
                and not exists (select 1 from delivery_assignments a where a.delivery_id=d.id and a.status in ('offered','reserved'))
                order by priority desc, created_at limit 50""", _offer, cfg.mode, cfg.offer_rounds)
        await _each("select id from delivery_requests where status='assigned' and assigned_at + make_interval(mins => $1) <= now()", _no_show, cfg.no_show_minutes)
        await _each("select id from delivery_requests where status='delivered' and delivered_at + make_interval(mins => $1) <= now()", _auto_confirm, cfg.auto_confirm_minutes)
        await _each("select id from delivery_earnings where status='pending' and clears_at <= now() limit 200", _clear)
        await _each("select id from competitions where status='active' and ends_at <= now()", _finish)
        async with db.tx() as conn:
            await conn.execute("update delivery_partners set is_online=false, online_since=null where is_online and coalesce(last_seen_at, online_since) + make_interval(mins => $1) <= now()", cfg.stale_partner_minutes)


async def run():
    while True:
        try:
            await tick()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("worker tick failed")
        await asyncio.sleep(get_config().worker_interval)
