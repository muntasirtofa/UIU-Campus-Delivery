"""Time-driven transitions. Safe to run in every API process: an advisory lock lets one tick at a time."""
import asyncio
import logging

from . import db, push
from .config import get_config
from .events import emit
from .services import deliveries, dispatch, rewards, wallet
from .services.notify import notify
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


async def _go_offline(conn, i):  # their phone went quiet, so stop sending them offers and say so
    minutes = (await load(conn, Dispatch)).stale_partner_minutes
    if await conn.fetchval("update delivery_partners set is_online=false, online_since=null where user_id=$1 and is_online and coalesce(last_seen_at, online_since) + make_interval(mins => $2) <= now() returning 1", i, minutes):
        await emit(conn, [f"user:{i}", "admins"], "partner.availability", {"id": i, "online": False})
        await notify(conn, i, "partner", "You are offline", "We have not heard from your phone for a while. Go online again to get jobs.", "/partner")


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
        await _each("select user_id from delivery_partners where is_online and coalesce(last_seen_at, online_since) + make_interval(mins => $1) <= now()", _go_offline, cfg.stale_partner_minutes)


async def next_due(conn) -> float | None:
    """Seconds until the next timed change, 0 while a job is waiting for an offer, None if nothing is pending."""
    c = await load(conn, Dispatch)
    left = await conn.fetchval("""select extract(epoch from min(t)-now())::float8 from (
        select min(scheduled_for) - make_interval(mins => $1) t from delivery_requests where status='scheduled'
        union all select min(expires_at) from delivery_requests where status='open'
        union all select min(assigned_at) + make_interval(mins => $2) from delivery_requests where status='assigned'
        union all select min(delivered_at) + make_interval(mins => $3) from delivery_requests where status='delivered'
        union all select min(expires_at) from delivery_assignments where status in ('offered','reserved')
        union all select min(clears_at) from delivery_earnings where status='pending'
        union all select min(ends_at) from competitions where status='active'
        union all select min(coalesce(last_seen_at, online_since)) + make_interval(mins => $4) from delivery_partners where is_online
        union all select now() where $5 <> 'marketplace' and exists (select 1 from delivery_partners where is_online)
            and exists (select 1 from delivery_requests d where status='open' and ($5 = 'auto' or offer_round < $6)
                and not exists (select 1 from delivery_assignments a where a.delivery_id=d.id and a.status in ('offered','reserved')))) due""",
        c.schedule_lead_minutes, c.no_show_minutes, c.auto_confirm_minutes, c.stale_partner_minutes, c.mode, c.offer_rounds)
    return None if left is None else max(0.0, left)


_changed = asyncio.Event()
MAX_SLEEP = 6 * 3600


def poke():
    """Something was written, so the next due time may have moved."""
    _changed.set()


async def run():
    """Tick when something is due instead of on a clock. With nothing pending no query runs, so a serverless
    database can go to sleep, and it wakes again for the next person or the next deadline."""
    interval = get_config().worker_interval
    while True:
        _changed.clear()
        wait = 30.0  # after a failure
        try:
            await tick()
            push.poke()
            async with db.tx() as conn:
                due = await next_due(conn)
            wait = MAX_SLEEP if due is None else min(due, MAX_SLEEP)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("worker tick failed")
        await asyncio.sleep(interval)
        if wait > interval:
            try:
                await asyncio.wait_for(_changed.wait(), wait - interval + 0.05)
            except asyncio.TimeoutError:
                pass
