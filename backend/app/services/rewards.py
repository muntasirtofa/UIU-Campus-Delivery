"""Performance score, badges, referrals and competitions. Bonuses are paid from the promotions budget."""
from datetime import datetime, timezone

from ..settings_store import Incentives, load
from . import wallet
from .notify import notify

ON_TIME = "d.delivered_at <= d.assigned_at + make_interval(mins => (d.eta_minutes * 1.5)::int + 5)"


async def metrics(conn, partner) -> dict:
    r = await conn.fetchrow(f"""select count(*) completed, coalesce(sum(distance_m),0) distance_m, count(*) filter (where priority<>'normal') express,
        count(*) filter (where {ON_TIME}) on_time from delivery_requests d where partner_id=$1 and status='completed'""", partner)
    streak = await conn.fetchval(f"""select count(*) from (select bool_and({ON_TIME}) over (order by d.delivered_at desc rows unbounded preceding) ok
        from delivery_requests d where partner_id=$1 and status='completed') s where ok""", partner)
    return {"completed": r["completed"], "distance_m": int(r["distance_m"]), "distance_km": int(r["distance_m"]) // 1000, "express": r["express"], "on_time": r["on_time"], "on_time_streak": streak,
            "five_star": await conn.fetchval("select count(*) from delivery_ratings where ratee_id=$1 and stars=5 and rater_id in (select customer_id from delivery_requests where partner_id=$1)", partner),
            "referrals": await conn.fetchval("select count(*) from partner_referrals where referrer_id=$1 and status='rewarded'", partner)}


async def score(conn, partner, m) -> dict:
    """0-100 from reliability 40, rating 35, punctuality 25. Five virtual average jobs stop one bad day sinking a newcomer."""
    let_down = await conn.fetchval("select count(*) from delivery_assignments where partner_id=$1 and source<>'reserve' and status in ('released','failed')", partner)
    p = await conn.fetchrow("select rating_sum, rating_count from delivery_partners where user_id=$1", partner)
    reliability = (m["completed"] + 3.5) / (m["completed"] + let_down + 5)
    stars = (p["rating_sum"] + 3.5 * 5) / (p["rating_count"] + 5) / 5
    punctual = (m["on_time"] + 3.5) / (m["completed"] + 5)
    return {"score": round(40 * reliability + 35 * stars + 25 * punctual), "reliability": round(reliability * 100), "rating": round(stars * 100), "punctuality": round(punctual * 100), "let_down": let_down}


async def after_completion(conn, partner):
    await conn.execute("select 1 from delivery_partners where user_id=$1 for update", partner)
    m = await metrics(conn, partner)
    s = await score(conn, partner, m)
    await conn.execute("update delivery_partners set completed_count=$2, performance_score=$3 where user_id=$1", partner, m["completed"], s["score"])
    await award(conn, partner, m)
    ref = await conn.fetchrow("select * from partner_referrals where referee_id=$1 and status='pending' for update", partner)
    cfg = await load(conn, Incentives)
    if ref and m["completed"] >= cfg.referral_deliveries:
        await conn.execute("update partner_referrals set status='rewarded', rewarded_at=now() where referee_id=$1", partner)
        await wallet.bonus(conn, ref["referrer_id"], cfg.referrer_bonus, f"referral:{partner}:referrer", "Referral reward")
        await wallet.bonus(conn, partner, cfg.referee_bonus, f"referral:{partner}:referee", "Welcome reward")
        await notify(conn, ref["referrer_id"], "bonus", "Referral reward", f"Your friend is up and running. ৳{cfg.referrer_bonus / 100:.0f} added to your balance.", "/partner/earnings")
        await notify(conn, partner, "bonus", "Welcome reward", f"৳{cfg.referee_bonus / 100:.0f} added to your balance.", "/partner/earnings")
        await award(conn, ref["referrer_id"], await metrics(conn, ref["referrer_id"]))


async def award(conn, partner, m):
    due = await conn.fetch("select * from achievements a where not exists (select 1 from partner_achievements x where x.partner_id=$1 and x.achievement_code=a.code) order by sort", partner)
    for a in due:
        if m[a["metric"]] >= a["threshold"]:
            if await conn.fetchval("insert into partner_achievements(partner_id,achievement_code) values($1,$2) on conflict do nothing returning 1", partner, a["code"]):
                await wallet.bonus(conn, partner, a["reward"], f"badge:{partner}:{a['code']}", f"Badge: {a['name']}")
                await notify(conn, partner, "badge", f"Badge earned: {a['name']}", a["description"] + (f". ৳{a['reward'] / 100:.0f} bonus added." if a["reward"] else "."), "/partner/profile")


async def standings(conn, metric: str, start, end, limit=20):
    value = "sum(d.reward)::bigint" if metric == "earnings" else "count(*)"
    return await conn.fetch(f"""select d.partner_id, u.full_name name, {value} score, count(*) deliveries, rank() over (order by {value} desc, min(d.completed_at)) rank
        from delivery_requests d join users u on u.id=d.partner_id where d.status='completed' and d.completed_at >= $1 and d.completed_at < $2
        group by 1,2 order by rank limit $3""", start, end, limit)


async def finish_competition(conn, c):
    rows = await standings(conn, c["metric"], c["starts_at"], c["ends_at"], len(c["prizes"]))
    for i, (r, prize) in enumerate(zip(rows, c["prizes"]), 1):
        await conn.execute("insert into competition_results(competition_id,rank,partner_id,score,prize) values($1,$2,$3,$4,$5)", c["id"], i, r["partner_id"], r["score"], prize)
        await wallet.bonus(conn, r["partner_id"], prize, f"competition:{c['id']}:{i}", f"{c['title']}, place {i}")
        await notify(conn, r["partner_id"], "bonus", f"You placed {i} in {c['title']}", f"৳{prize / 100:.0f} added to your balance.", "/partner/community")
    await conn.execute("update competitions set status='finished' where id=$1", c["id"])


def month_start(now=None):
    from .pricing import DHAKA
    n = (now or datetime.now(timezone.utc)).astimezone(DHAKA)
    return n.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
