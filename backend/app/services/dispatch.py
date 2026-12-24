"""Who gets the job: exclusive offers to the best match, then the open marketplace."""
from datetime import datetime, timedelta, timezone

from .. import campus, push
from ..errors import AppError, conflict
from ..events import emit
from ..settings_store import Dispatch, load
from . import risk
from .deliveries import ACTIVE, lock, transition
from .notify import notify, notify_admins
from .pricing import DHAKA

SIZES = ["envelope", "small", "medium", "large"]


def within_hours(hours: list, now: datetime) -> bool:
    if not hours:
        return True  # no preference set means always available while online
    clock = now.strftime("%H:%M")
    return any(h["day"] == now.weekday() and h["start"] <= clock < h["end"] for h in hours)


async def rank(conn, d, cfg: Dispatch) -> list[dict]:
    """Eligible online partners, best first, with the reasons behind each score."""
    rows = await conn.fetch("""select p.user_id, p.last_node_id, p.performance_score, p.preferred_zones, p.working_hours, p.max_size::text max_size, u.full_name,
        (select count(*) from delivery_requests r where r.partner_id=p.user_id and r.status = any($2::delivery_status[])) active,
        (select count(*) from delivery_requests r where r.partner_id=p.user_id and r.assigned_at > now() - interval '12 hours') today
        from delivery_partners p join users u on u.id=p.user_id
        where p.is_online and p.status='approved' and not u.is_suspended and p.accepts_offers and p.user_id <> $3 and $4::package_category = any(p.categories)
        and not exists (select 1 from delivery_assignments a where a.partner_id=p.user_id and a.status in ('offered','reserved'))
        and not exists (select 1 from delivery_assignments a where a.delivery_id=$1 and a.partner_id=p.user_id and a.status in ('rejected','expired','released','cancelled'))""",
        d["id"], list(ACTIVE), d["customer_id"], d["category"])
    if not rows:
        return []
    loc = await conn.fetchrow("select node_id, zone_id from delivery_locations where id=$1", d["pickup_location_id"])
    far = (await campus.graph(conn)).distances(loc["node_id"])
    now, out = datetime.now(DHAKA), []
    for r in rows:
        if r["active"] >= cfg.max_active_jobs or not within_hours(r["working_hours"], now) or SIZES.index(r["max_size"]) < SIZES.index(d["size"]):
            continue
        metres = far.get(r["last_node_id"], 250) if r["last_node_id"] else 250  # unknown position scores as average
        parts = {"distance": cfg.weight_distance * max(0, 1 - metres / 500), "performance": cfg.weight_performance * r["performance_score"] / 100,
                 "fairness": cfg.weight_fairness / (1 + r["today"]), "zone": cfg.weight_zone if loc["zone_id"] in r["preferred_zones"] else 0}
        out.append({"partner_id": r["user_id"], "name": r["full_name"], "metres": round(metres), "active": r["active"], "score": round(sum(parts.values()), 1), "parts": {k: round(v, 1) for k, v in parts.items()}})
    return sorted(out, key=lambda x: -x["score"])


async def announce(conn, d):
    """The job is open to everyone now: tell partners on duty who carry this kind of thing and want to hear about it, once."""
    if not await conn.fetchval("update delivery_requests set announced_at=now() where id=$1 and status='open' and announced_at is null returning 1", d["id"]):
        return
    people = [r["user_id"] for r in await conn.fetch("""select p.user_id, p.working_hours, p.max_size::text max_size from delivery_partners p where p.is_online and p.status='approved' and p.user_id <> $2 and $3::package_category = any(p.categories)
        and not exists (select 1 from delivery_assignments a where a.delivery_id=$1 and a.partner_id=p.user_id)""", d["id"], d["customer_id"], d["category"])
        if SIZES.index(r["max_size"]) >= SIZES.index(d["size"]) and within_hours(r["working_hours"], datetime.now(DHAKA))]
    if people:
        ends = {r["id"]: r["name"] for r in await conn.fetch("select id, name from delivery_locations where id = any($1)", [d["pickup_location_id"], d["dropoff_location_id"]])}
        await push.enqueue(conn, people, f"New job: ৳{d['reward'] / 100:.0f}", f"{ends[d['pickup_location_id']]} to {ends[d['dropoff_location_id']]}, {d['distance_m']} m", f"/partner/jobs?job={d['id']}", tag="new-job", seconds=600, high=True, jobs=True)


async def advance(conn, d) -> bool:
    """Move an open, unclaimed job one step: offer it to someone, or leave it on the marketplace."""
    cfg = await load(conn, Dispatch)
    if cfg.mode == "marketplace" or (cfg.mode == "hybrid" and d["offer_round"] >= cfg.offer_rounds):
        await announce(conn, d)
        return False
    if await conn.fetchval("select 1 from delivery_assignments where delivery_id=$1 and status in ('offered','reserved','accepted')", d["id"]):
        return False
    ranked = await rank(conn, d, cfg)
    if not ranked:
        if cfg.mode == "hybrid":  # in auto mode nobody can pick a job themselves
            await announce(conn, d)
        return False
    best = ranked[0]
    expires = datetime.now(timezone.utc) + timedelta(seconds=cfg.offer_seconds)
    await conn.execute("insert into delivery_assignments(delivery_id,partner_id,source,status,score,expires_at) values($1,$2,'auto','offered',$3,$4)", d["id"], best["partner_id"], best["score"], expires)
    await conn.execute("update delivery_requests set offer_round=offer_round+1 where id=$1", d["id"])
    await notify(conn, best["partner_id"], "offer", f"Job offer: ৳{d['reward'] / 100:.0f}", f"You are the best match. Answer within {cfg.offer_seconds} seconds.", "/partner/jobs", cfg.offer_seconds)
    await emit(conn, [f"user:{best['partner_id']}", "partners", "admins"], "market.changed", {"id": d["id"]})
    return True


async def _partner(conn, partner_id):
    p = await conn.fetchrow("select *, status::text status from delivery_partners where user_id=$1 for update", partner_id)
    if p["status"] != "approved":
        raise AppError(403, "not_a_partner", "Your partner account is not active.")
    if not p["is_online"]:
        raise conflict("offline", "Go online to take jobs.")
    return p


async def _live(conn, delivery_id):
    return await conn.fetchrow("select *, status::text status, source::text source, expires_at > now() fresh from delivery_assignments where delivery_id=$1 and status in ('offered','reserved','accepted') for update", delivery_id)


async def _claimable(conn, delivery_id, partner_id, cfg):
    d = await lock(conn, delivery_id)
    if d["status"] != "open" or d["expires_at"] < datetime.now(timezone.utc):
        raise conflict("job_taken", "This job is no longer available.")
    if d["customer_id"] == partner_id:
        raise conflict("own_job", "You cannot deliver your own request.")
    await _partner(conn, partner_id)
    active = await conn.fetchval("select count(*) from delivery_requests where partner_id=$1 and status = any($2::delivery_status[])", partner_id, list(ACTIVE))
    if active >= cfg.max_active_jobs:
        raise conflict("at_limit", f"You can carry {cfg.max_active_jobs} jobs at a time. Finish one first.")
    live = await _live(conn, delivery_id)
    if live and live["partner_id"] != partner_id:
        if live["fresh"]:
            raise conflict("job_held", "Another partner is deciding on this job. It may come back in a moment.")
        await conn.execute("update delivery_assignments set status='expired', ended_at=now() where id=$1", live["id"])
        live = None
    if not live and cfg.mode == "auto":
        raise conflict("offer_only", "Jobs are being assigned automatically right now.")
    return d, live


async def assign(conn, d, partner_id, source, live_id=None, actor=None, note=None):
    if live_id:
        await conn.execute("update delivery_assignments set status='accepted', expires_at=null, source=case when source='reserve' then 'marketplace' else source end where id=$1", live_id)
    else:
        await conn.execute("insert into delivery_assignments(delivery_id,partner_id,source,status) values($1,$2,$3,'accepted')", d["id"], partner_id, source)
    # Release any other job this partner was only considering.
    await conn.execute("update delivery_assignments set status='released', ended_at=now() where partner_id=$1 and status='reserved' and delivery_id<>$2", partner_id, d["id"])
    await transition(conn, d, "assigned", actor or partner_id, note, partner_id=partner_id)
    name = await conn.fetchval("select full_name from users where id=$1", partner_id)
    await notify(conn, d["customer_id"], "delivery", "Partner assigned", f"{name} is heading to the pickup for {d['code']}.", f"/app/d/{d['id']}")


async def accept(conn, delivery_id, partner_id):
    d, live = await _claimable(conn, delivery_id, partner_id, await load(conn, Dispatch))
    await assign(conn, d, partner_id, "marketplace", live["id"] if live else None)


async def reserve(conn, delivery_id, partner_id):
    cfg = await load(conn, Dispatch)
    d, live = await _claimable(conn, delivery_id, partner_id, cfg)
    if live:
        return live["expires_at"]
    if await conn.fetchval("select 1 from delivery_assignments where partner_id=$1 and status='reserved' and expires_at>now()", partner_id):
        raise conflict("already_holding", "You are already holding a job. Accept or release it first.")
    if await conn.fetchval("select 1 from delivery_assignments where delivery_id=$1 and partner_id=$2 and source='reserve'", delivery_id, partner_id):
        raise conflict("held_before", "You have already held this job once. Accept it, or leave it for others.")
    expires = datetime.now(timezone.utc) + timedelta(seconds=cfg.reserve_seconds)
    await conn.execute("insert into delivery_assignments(delivery_id,partner_id,source,status,expires_at) values($1,$2,'reserve','reserved',$3)", delivery_id, partner_id, expires)
    await emit(conn, ["partners"], "market.changed", {"id": delivery_id})
    return expires


async def reject(conn, delivery_id, partner_id):
    d = await lock(conn, delivery_id)
    live = await _live(conn, delivery_id)
    if not live or live["partner_id"] != partner_id or live["status"] == "accepted":
        raise conflict("no_offer", "That offer has already ended.")
    await conn.execute("update delivery_assignments set status=$2, ended_at=now() where id=$1", live["id"], "rejected" if live["status"] == "offered" else "released")
    await emit(conn, ["partners"], "market.changed", {"id": d["id"]})
    if d["status"] == "open":
        await advance(conn, d)


async def unassign(conn, delivery_id, reason: str, actor=None, *, expect_partner=None, blame=True):
    """Take a job back before pickup and send it out again."""
    d = await lock(conn, delivery_id)
    if d["status"] not in ("assigned", "at_pickup") or (expect_partner and d["partner_id"] != expect_partner):
        raise conflict("wrong_step", "This job can only be released before pickup.")
    cfg = await load(conn, Dispatch)
    old = d["partner_id"]
    await conn.execute("update delivery_assignments set status=$3, ended_at=now(), reason=$2 where delivery_id=$1 and status='accepted'", d["id"], reason, "released" if blame else "cancelled")
    # A new code version means the previous partner's codes stop working.
    expires = max(d["expires_at"], datetime.now(timezone.utc) + timedelta(minutes=cfg.job_ttl_minutes))
    d = await transition(conn, d, "open", actor, reason, partner_id=None, code_version=d["code_version"] + 1, offer_round=0, announced_at=None, expires_at=expires, assigned_at=None, pickup_arrived_at=None)
    if blame:
        await risk.after_drop(conn, old)
    await notify(conn, d["customer_id"], "delivery", "Finding a new partner", f"{d['code']} is being reassigned. Your handover codes have changed.", f"/app/d/{d['id']}")
    if actor != old:
        await notify(conn, old, "delivery", "Job reassigned", f"{d['code']} was reassigned: {reason}", "/partner")
    await advance(conn, d)


async def admin_assign(conn, delivery_id, partner_id, admin):
    d = await lock(conn, delivery_id)
    if d["status"] == "scheduled":
        d = await transition(conn, d, "open", admin["id"])
    if d["status"] != "open":
        raise conflict("wrong_step", "Only open jobs can be assigned. Release the current partner first.")
    if d["customer_id"] == partner_id:
        raise conflict("own_job", "A partner cannot deliver their own request.")
    p = await conn.fetchrow("select p.status::text status, u.is_suspended from delivery_partners p join users u on u.id=p.user_id where p.user_id=$1 for update of p", partner_id)
    if not p or p["status"] != "approved" or p["is_suspended"]:
        raise conflict("not_a_partner", "That partner is not active.")
    await conn.execute("update delivery_assignments set status='expired', ended_at=now() where delivery_id=$1 and status in ('offered','reserved')", d["id"])
    await assign(conn, d, partner_id, "admin", actor=admin["id"], note="Assigned by operations")
    await notify(conn, partner_id, "delivery", "You have a new job", f"Operations assigned {d['code']} to you, worth ৳{d['reward'] / 100:.0f}.", f"/partner/job/{d['id']}")


async def expire(conn, d):
    from . import wallet
    await conn.execute("update delivery_assignments set status='expired', ended_at=now() where delivery_id=$1 and status in ('offered','reserved')", d["id"])
    await transition(conn, d, "expired", None, "No partner was available", close_reason="No partner was available")
    await wallet.refund(conn, d, f"No partner found for {d['code']}")
    await notify(conn, d["customer_id"], "delivery", "No partner available", f"Nobody could take {d['code']} in time. You have been refunded in full.", f"/app/d/{d['id']}")
    await notify_admins(conn, "ops", "A job expired", f"{d['code']} expired without a partner.", "/admin/operations")
