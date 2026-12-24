import secrets
from typing import Annotated
from uuid import UUID

import asyncpg
from fastapi import APIRouter, File, Form, UploadFile

from .. import campus, storage
from ..errors import AppError, conflict, not_found
from ..events import emit
from ..schemas import Availability, Code, Position, Preferences, Reason
from ..security import Conn, Partner, RateLimit, User
from ..services import deliveries as svc
from ..services import dispatch, rewards
from ..services.notify import notify_admins
from ..settings_store import Dispatch, load

router = APIRouter(prefix="/partner", tags=["Partner"])
moves = RateLimit(40, 60)


@router.post("/apply", status_code=201)
async def apply(conn: Conn, user: User, student_id: Annotated[str, Form(pattern=r"^[0-9]{6,14}$")], department: Annotated[str, Form(min_length=2, max_length=80)],
                id_card: Annotated[UploadFile, File()], motivation: Annotated[str, Form(max_length=500)] = "", referral_code: Annotated[str, Form(max_length=12)] = ""):
    current = await conn.fetchrow("select status::text status, id_card_path from delivery_partners where user_id=$1", user["id"])
    if current and current["status"] != "rejected":
        raise conflict("already_applied", "You have already applied.")
    referrer = None
    if code := referral_code.strip().upper():
        referrer = await conn.fetchval("select user_id from delivery_partners where referral_code=$1 and status='approved'", code)
        if not referrer or referrer == user["id"]:
            raise AppError(422, "bad_referral", "That referral code does not exist.")
    image = storage.clean_image(await id_card.read(storage.MAX_BYTES + 1))
    path = await storage.save(conn, user["id"], image)
    try:
        async with conn.transaction():
            await conn.execute("""insert into delivery_partners(user_id,student_id,department,id_card_path,motivation,referral_code) values($1,$2,$3,$4,$5,$6)
                on conflict (user_id) do update set status='pending', student_id=excluded.student_id, department=excluded.department, id_card_path=excluded.id_card_path,
                motivation=excluded.motivation, applied_at=now(), review_note=null, reviewed_by=null, reviewed_at=null""",
                user["id"], student_id, department.strip(), path, motivation.strip() or None, "".join(secrets.choice("23456789ABCDEFGHJKLMNPQRSTUVWXYZ") for _ in range(7)))
            if current:  # applying again: the old photo is no longer needed
                await storage.remove(conn, current["id_card_path"])
            if referrer:
                await conn.execute("insert into partner_referrals(referee_id,referrer_id) values($1,$2) on conflict do nothing", user["id"], referrer)
    except asyncpg.UniqueViolationError:
        raise conflict("student_id_taken", "That student ID is already registered to another partner.")
    await notify_admins(conn, "partner", "New partner application", f"{user['full_name']} applied to deliver.", "/admin/partners")
    return {"status": "pending"}


@router.get("/me")
async def me(conn: Conn, user: Partner):
    p = await conn.fetchrow("select * from delivery_partners where user_id=$1", user["id"])
    m = await rewards.metrics(conn, user["id"])
    s = await rewards.score(conn, user["id"], m)
    earned = {r["code"]: r["earned_at"] for r in await conn.fetch("select achievement_code code, earned_at from partner_achievements where partner_id=$1", user["id"])}
    return {**{k: p[k] for k in ("student_id", "department", "is_online", "online_since", "categories", "preferred_zones", "working_hours", "accepts_offers", "referral_code", "completed_count", "last_x", "last_y", "last_node_id", "applied_at")},
            "max_size": p["max_size"], "rating": svc.rating(p["rating_sum"], p["rating_count"]), "rating_count": p["rating_count"], "metrics": m, "performance": s,
            "achievements": [dict(a) | {"earned_at": earned.get(a["code"]), "progress": min(m[a["metric"]], a["threshold"])} for a in await conn.fetch("select code,name,description,icon,metric,threshold,reward from achievements order by sort")],
            "reviews": [dict(r) for r in await conn.fetch("select r.stars, r.comment, r.created_at from delivery_ratings r join delivery_requests d on d.id=r.delivery_id and d.partner_id=$1 where ratee_id=$1 order by r.id desc limit 10", user["id"])]}


@router.put("/preferences", status_code=204)
async def preferences(body: Preferences, conn: Conn, user: Partner):
    await conn.execute("update delivery_partners set categories=$2::package_category[], max_size=$3, preferred_zones=$4, working_hours=$5, accepts_offers=$6 where user_id=$1",
                       user["id"], body.categories, body.max_size, body.preferred_zones, [h.model_dump() for h in body.working_hours], body.accepts_offers)


@router.post("/availability")
async def availability(body: Availability, conn: Conn, user: Partner):
    await conn.execute("update delivery_partners set is_online=$2, online_since=case when $2 then coalesce(online_since,now()) end, last_seen_at=now() where user_id=$1", user["id"], body.online)
    if not body.online:  # hand back anything we were only considering
        for r in await conn.fetch("select delivery_id from delivery_assignments where partner_id=$1 and status in ('offered','reserved')", user["id"]):
            await dispatch.reject(conn, r["delivery_id"], user["id"])
    await emit(conn, ["admins", f"user:{user['id']}"], "partner.availability", {"id": user["id"], "online": body.online})
    return {"online": body.online}


@router.post("/position")
async def position(body: Position, conn: Conn, user: Partner):
    moves.check(str(user["id"]))
    if not body.node and (body.lat is None or body.lng is None):
        raise AppError(422, "bad_position", "Send a landmark or GPS coordinates.")
    return await svc.move_partner(conn, user["id"], node=body.node, lat=body.lat, lng=body.lng)


@router.get("/jobs")
async def jobs(conn: Conn, user: Partner):
    """The marketplace, ordered by what suits this partner now."""
    cfg = await load(conn, Dispatch)
    me = await conn.fetchrow("select * from delivery_partners where user_id=$1", user["id"])
    offer = await conn.fetchrow("select delivery_id, status::text status, expires_at from delivery_assignments where partner_id=$1 and status in ('offered','reserved') and expires_at>now()", user["id"])
    rows = await conn.fetch(svc.SELECT + """where d.status='open' and d.expires_at>now() and d.customer_id<>$1
        and not exists (select 1 from delivery_assignments a where a.delivery_id=d.id and a.partner_id<>$1 and a.status in ('offered','reserved') and a.expires_at>now())
        order by d.created_at limit 100""", user["id"])
    g = await campus.graph(conn)
    far = g.distances(me["last_node_id"]) if me["last_node_id"] in g.nodes else {}
    out = []
    for r in rows:
        mine = offer and r["id"] == offer["delivery_id"]
        if cfg.mode == "auto" and not mine:
            continue
        away = far.get(r["pickup_node"])
        minutes = r["eta_minutes"] + (away or 0) / campus.WALK_MPS / 60
        fits = r["category"] in me["categories"] and dispatch.SIZES.index(r["size"]) <= dispatch.SIZES.index(me["max_size"])
        # taka per minute of real work, nudged by urgency, zone and what the partner carries
        match = r["reward"] / 100 / minutes * {"normal": 1, "express": 1.1, "urgent": 1.25}[r["priority"]] * (1.15 if r["pickup_zone"] in me["preferred_zones"] else 1) * (1 if fits else 0.4)
        out.append(svc.present(r, "market") | {"away_m": None if away is None else round(away), "fits": fits, "match": match, "hold": {"kind": offer["status"], "expires_at": offer["expires_at"]} if mine else None})
    out.sort(key=lambda j: (j["hold"] is None, -j["match"]))
    for i, j in enumerate(x for x in out if not x["hold"]):
        j["recommended"] = i < 2 and j["fits"] and len(out) > 2
        j.pop("match")
    return {"mode": cfg.mode, "online": me["is_online"], "jobs": out}


@router.post("/jobs/{delivery_id}/accept")
async def accept(delivery_id: UUID, conn: Conn, user: Partner):
    try:
        await dispatch.accept(conn, delivery_id, user["id"])
    except asyncpg.UniqueViolationError:
        raise conflict("job_taken", "Another partner took this job a moment ago.")
    return {"id": delivery_id}


@router.post("/jobs/{delivery_id}/hold")
async def hold(delivery_id: UUID, conn: Conn, user: Partner):
    return {"expires_at": await dispatch.reserve(conn, delivery_id, user["id"])}


@router.post("/jobs/{delivery_id}/decline", status_code=204)
async def decline(delivery_id: UUID, conn: Conn, user: Partner):
    await dispatch.reject(conn, delivery_id, user["id"])


@router.get("/deliveries")
async def my_deliveries(conn: Conn, user: Partner, scope: str = "active", limit: int = 30, offset: int = 0):
    op = "=" if scope == "active" else "<>"
    rows = await conn.fetch(svc.SELECT + f"where d.partner_id=$1 and (d.status = any($2::delivery_status[])) {op} true order by d.assigned_at desc limit $3 offset $4", user["id"], list(svc.ACTIVE), min(max(limit, 1), 100), max(offset, 0))
    return [svc.present(r, "partner") for r in rows]


@router.post("/deliveries/{delivery_id}/arrived/{stage}", status_code=204)
async def arrived(delivery_id: UUID, stage: str, conn: Conn, user: Partner):
    if stage not in ("pickup", "dropoff"):
        raise not_found("That step")
    await svc.arrive(conn, delivery_id, user["id"], stage)


@router.post("/deliveries/{delivery_id}/verify/{stage}")
async def verify(delivery_id: UUID, stage: str, body: Code, conn: Conn, user: Partner):
    if stage not in ("pickup", "dropoff"):
        raise not_found("That step")
    error = await svc.verify(conn, delivery_id, user["id"], stage, body.code)
    if error:  # returned, not raised, so the attempt counter is committed
        from fastapi.responses import JSONResponse
        return JSONResponse({"error": {"code": error.code, "message": error.message}}, error.status)
    return {"ok": True}


@router.post("/deliveries/{delivery_id}/release", status_code=204)
async def release(delivery_id: UUID, body: Reason, conn: Conn, user: Partner):
    await dispatch.unassign(conn, delivery_id, body.reason, user["id"], expect_partner=user["id"])


@router.post("/deliveries/{delivery_id}/fail", status_code=204)
async def fail(delivery_id: UUID, body: Reason, conn: Conn, user: Partner):
    await svc.fail(conn, delivery_id, user["id"], body.reason)
