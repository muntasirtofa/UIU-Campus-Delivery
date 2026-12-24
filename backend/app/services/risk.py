"""Transparent rules, not a black box: each flag says exactly what triggered it."""
from ..settings_store import Trust, load
from .notify import notify_admins


async def flag(conn, kind, severity, partner_id, delivery_id=None, **details):
    fid = await conn.fetchval("insert into risk_flags(kind,severity,partner_id,delivery_id,details) values($1,$2,$3,$4,$5) on conflict do nothing returning id", kind, severity, partner_id, delivery_id, details)
    if not fid:
        return
    if severity == "high" and delivery_id:  # freeze the earning until someone looks
        await conn.execute("update delivery_earnings set status='held' where delivery_id=$1 and status='pending'", delivery_id)
    await notify_admins(conn, "risk", "Activity to review", {"repeat_pair": "The same two people keep completing deliveries together.", "too_fast": "A delivery finished faster than the walk allows.",
                                                              "code_guessing": "A partner entered several wrong handover codes.", "frequent_drops": "A partner keeps dropping accepted jobs."}[kind], "/admin/risk")


async def after_completion(conn, d):
    t = await load(conn, Trust)
    same = await conn.fetchval("select count(*) from delivery_requests where customer_id=$1 and partner_id=$2 and status='completed' and completed_at > now() - interval '24 hours'", d["customer_id"], d["partner_id"])
    if same > t.pair_daily_limit:
        await flag(conn, "repeat_pair", "high", d["partner_id"], d["id"], completed_together_24h=same, limit=t.pair_daily_limit)
    if d["delivered_at"] and d["assigned_at"]:
        took, expected = (d["delivered_at"] - d["assigned_at"]).total_seconds(), d["eta_minutes"] * 60
        if took < expected * t.min_duration_ratio:
            await flag(conn, "too_fast", "medium", d["partner_id"], d["id"], took_seconds=round(took), expected_seconds=expected)


async def after_drop(conn, partner_id):
    t = await load(conn, Trust)
    drops = await conn.fetchval("select count(*) from delivery_assignments where partner_id=$1 and status='released' and source<>'reserve' and ended_at > now() - interval '7 days'", partner_id)
    if drops >= t.drops_weekly_limit and not await conn.fetchval("select 1 from risk_flags where kind='frequent_drops' and partner_id=$1 and created_at > now() - interval '7 days'", partner_id):
        last = await conn.fetchval("select delivery_id from delivery_assignments where partner_id=$1 and status='released' order by ended_at desc limit 1", partner_id)
        await flag(conn, "frequent_drops", "medium", partner_id, last, drops_7d=drops)
