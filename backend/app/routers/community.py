from datetime import datetime, timedelta, timezone

from fastapi import APIRouter

from ..errors import not_found
from ..events import emit
from ..schemas import Comment, Post
from ..security import Conn, Member, Partner
from ..services import rewards

router = APIRouter(prefix="/community", tags=["Community"])


@router.get("/feed")
async def feed(conn: Conn, user: Member, before: int | None = None):
    rows = await conn.fetch("""select p.id,p.kind,p.body,p.is_pinned,p.created_at,u.full_name author,u.role='admin' by_staff,p.author_id=$1 mine,
        (select count(*) from post_likes l where l.post_id=p.id) likes, exists(select 1 from post_likes l where l.post_id=p.id and l.user_id=$1) liked,
        (select count(*) from post_comments c where c.post_id=p.id) comments
        from community_posts p join users u on u.id=p.author_id where deleted_at is null and ($2::bigint is null or p.id<$2 and not p.is_pinned) order by p.is_pinned desc, p.id desc limit 20""", user["id"], before)
    return [dict(r) for r in rows]


@router.post("/posts", status_code=201)
async def create_post(body: Post, conn: Conn, user: Member):
    pid = await conn.fetchval("insert into community_posts(author_id,body) values($1,$2) returning id", user["id"], body.body)
    await emit(conn, ["partners", "admins"], "feed.changed", {"id": pid})
    return {"id": pid}


async def _post(conn, pid):
    p = await conn.fetchrow("select * from community_posts where id=$1 and deleted_at is null", pid)
    if not p:
        raise not_found("That post")
    return p


@router.delete("/posts/{pid}", status_code=204)
async def delete_post(pid: int, conn: Conn, user: Member):
    p = await _post(conn, pid)
    if p["author_id"] != user["id"] and user["role"] != "admin":
        raise not_found("That post")
    await conn.execute("update community_posts set deleted_at=now() where id=$1", pid)
    await emit(conn, ["partners", "admins"], "feed.changed", {"id": pid})


@router.post("/posts/{pid}/like")
async def like(pid: int, conn: Conn, user: Member):
    await _post(conn, pid)
    if not await conn.fetchval("delete from post_likes where post_id=$1 and user_id=$2 returning 1", pid, user["id"]):
        await conn.execute("insert into post_likes(post_id,user_id) values($1,$2) on conflict do nothing", pid, user["id"])
    return dict(await conn.fetchrow("select count(*) likes, coalesce(bool_or(user_id=$2),false) liked from post_likes where post_id=$1", pid, user["id"]))


@router.get("/posts/{pid}/comments")
async def comments(pid: int, conn: Conn, user: Member):
    await _post(conn, pid)
    return [dict(r) for r in await conn.fetch("select c.id,c.body,c.created_at,u.full_name author from post_comments c join users u on u.id=c.author_id where post_id=$1 order by c.id limit 200", pid)]


@router.post("/posts/{pid}/comments", status_code=201)
async def comment(pid: int, body: Comment, conn: Conn, user: Member):
    await _post(conn, pid)
    await conn.execute("insert into post_comments(post_id,author_id,body) values($1,$2,$3)", pid, user["id"], body.body)
    await emit(conn, ["partners", "admins"], "feed.changed", {"id": pid})


@router.get("/leaderboard")
async def leaderboard(conn: Conn, user: Member, period: str = "month"):
    now = datetime.now(timezone.utc)
    start = {"week": now - timedelta(days=7), "all": datetime(2020, 1, 1, tzinfo=timezone.utc)}.get(period, rewards.month_start())
    rows = await rewards.standings(conn, "earnings", start, now, 25)
    return [{k: r[k] for k in ("name", "score", "deliveries", "rank")} | {"me": r["partner_id"] == user["id"]} for r in rows]


@router.get("/competitions")
async def competitions(conn: Conn, user: Member):
    out = []
    for c in await conn.fetch("select * from competitions where status<>'cancelled' order by status, ends_at desc limit 8"):
        if c["status"] == "active":
            top = [{"name": r["name"], "score": r["score"], "rank": r["rank"], "me": r["partner_id"] == user["id"]} for r in await rewards.standings(conn, c["metric"], c["starts_at"], c["ends_at"], 10)]
        else:
            top = [{"name": r["full_name"], "score": r["score"], "rank": r["rank"], "me": r["partner_id"] == user["id"]} for r in await conn.fetch("select r.*, u.full_name from competition_results r join users u on u.id=r.partner_id where competition_id=$1 order by rank", c["id"])]
        out.append({k: c[k] for k in ("id", "title", "metric", "starts_at", "ends_at", "prizes", "status")} | {"standings": top})
    return out


@router.get("/referrals")
async def referrals(conn: Conn, user: Partner):
    from ..settings_store import Incentives, load
    cfg = await load(conn, Incentives)
    return {"code": await conn.fetchval("select referral_code from delivery_partners where user_id=$1", user["id"]), **cfg.model_dump(),
            "friends": [dict(r) for r in await conn.fetch("select u.full_name name, r.status, p.completed_count completed, r.created_at from partner_referrals r join users u on u.id=r.referee_id join delivery_partners p on p.user_id=r.referee_id where r.referrer_id=$1 order by r.created_at desc", user["id"])]}
