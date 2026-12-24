from datetime import datetime, timedelta, timezone
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Response
from pydantic import ValidationError

from .. import campus, storage
from ..errors import AppError, conflict, not_found
from ..events import emit
from ..schemas import (Announcement, Assign, BuildingPatch, CompetitionIn, DeskCredit, EdgePatch, FlagReview, LocationIn, PartnerReview, Payout, Reason, Resolve, Review, Suspension, Toggle)
from ..security import Admin, Conn
from ..services import deliveries as svc
from ..services import dispatch, wallet
from ..services.notify import audit, notify
from ..services.pricing import DHAKA
from ..services.statements import to_csv
from ..settings_store import GROUPS, Dispatch, Wallet, load

router = APIRouter(prefix="/admin", tags=["Admin"])
LIVE = "('open','assigned','at_pickup','in_transit','at_dropoff')"


def today():
    return datetime.now(DHAKA).replace(hour=0, minute=0, second=0, microsecond=0)


# overview -------------------------------------------------------------------
@router.get("/overview")
async def overview(conn: Conn, _: Admin, days: int = 14):
    days = min(max(days, 7), 90)
    start = today() - timedelta(days=days - 1)
    k = await conn.fetchrow(f"""select
        (select count(*) from delivery_requests where status in {LIVE}) live, (select count(*) from delivery_requests where status='open') unclaimed,
        (select count(*) from delivery_partners where is_online) online, (select count(*) from delivery_partners where status='approved') partners, (select count(*) from users) users,
        (select count(*) from delivery_requests where completed_at >= $1) completed_today, (select coalesce(sum(charge),0)::bigint from delivery_requests where status='completed' and completed_at >= $1) volume_today,
        (select count(*) from delivery_partners where status='pending') q_partners, (select count(*) from topup_requests where status='pending') q_topups, (select count(*) from withdrawal_requests where status='pending') q_withdrawals,
        (select count(*) from support_tickets where status='open') q_cases, (select count(*) from risk_flags where status='open') q_risk""", today())
    daily = {r["day"]: r for r in await conn.fetch("""select (created_at at time zone 'Asia/Dhaka')::date as day, count(*) requested, count(*) filter (where status='completed') completed,
        coalesce(sum(charge) filter (where status='completed'),0)::bigint volume, coalesce(sum(commission) filter (where status='completed'),0)::bigint commission from delivery_requests where created_at >= $1 group by 1""", start)}
    empty = {"requested": 0, "completed": 0, "volume": 0, "commission": 0}
    series = [{**empty, **dict(daily.get(d, {})), "day": d} for d in ((start + timedelta(days=i)).date() for i in range(days))]
    quality = await conn.fetchrow("""select count(*) filter (where status='completed') completed, count(*) filter (where status in ('expired')) expired, count(*) filter (where status='cancelled') cancelled,
        count(*) filter (where status in ('failed','disputed','refunded')) problems, round(avg(extract(epoch from assigned_at-published_at)) filter (where assigned_at is not null and published_at is not null))::int seconds_to_assign,
        round(avg(extract(epoch from delivered_at-assigned_at)/60) filter (where delivered_at is not null))::int minutes_to_deliver from delivery_requests where created_at >= $1""", start)
    return {**dict(k), "series": series, "quality": dict(quality),
            "routes": [dict(r) for r in await conn.fetch("select a.name origin, b.name destination, count(*) jobs from delivery_requests d join delivery_locations a on a.id=d.pickup_location_id join delivery_locations b on b.id=d.dropoff_location_id where d.created_at >= $1 group by 1,2 order by 3 desc limit 6", start)],
            "hours": [dict(r) for r in await conn.fetch("select extract(hour from created_at at time zone 'Asia/Dhaka')::int as hour, count(*) jobs from delivery_requests where created_at >= $1 group by 1 order by 1", start)]}


# operations -----------------------------------------------------------------
@router.get("/live")
async def live(conn: Conn, _: Admin):
    rows = await conn.fetch(svc.SELECT + f"where d.status in {LIVE} or d.status='scheduled' order by array_position(array['open','assigned','at_pickup','in_transit','at_dropoff','scheduled'], d.status::text), d.created_at limit 200")
    offers = {r["delivery_id"]: dict(r) for r in await conn.fetch("select a.delivery_id, u.full_name partner, a.status::text status, a.expires_at from delivery_assignments a join users u on u.id=a.partner_id where a.status in ('offered','reserved') and expires_at>now()")}
    partners = await conn.fetch("""select u.id, u.full_name name, p.last_x x, p.last_y y, p.last_seen_at, p.performance_score, (select count(*) from delivery_requests d where d.partner_id=u.id and d.status = any($1::delivery_status[])) active
        from delivery_partners p join users u on u.id=p.user_id where p.is_online or exists (select 1 from delivery_requests d where d.partner_id=u.id and d.status = any($1::delivery_status[])) order by u.full_name""", list(svc.ACTIVE))
    return {"jobs": [svc.present(r, "admin") | {"offer": offers.get(r["id"])} for r in rows], "partners": [dict(p) for p in partners]}


@router.get("/deliveries")
async def all_deliveries(conn: Conn, _: Admin, q: str = "", status: str = "", limit: int = 40, offset: int = 0):
    rows = await conn.fetch(svc.SELECT + """where ($1='' or d.code ilike '%'||$1||'%' or cu.full_name ilike '%'||$1||'%' or pu.full_name ilike '%'||$1||'%') and ($2='' or d.status::text=$2) order by d.created_at desc limit $3 offset $4""", q.strip(), status, min(max(limit, 1), 100), max(offset, 0))
    return [svc.present(r, "admin") for r in rows]


@router.get("/deliveries/{did}/candidates")
async def candidates(did: UUID, conn: Conn, _: Admin):
    d = await svc.lock(conn, did)
    ranked = await dispatch.rank(conn, d, await load(conn, Dispatch))
    known = {r["partner_id"] for r in ranked}
    others = await conn.fetch("select u.id partner_id, u.full_name name, p.is_online online from delivery_partners p join users u on u.id=p.user_id where p.status='approved' and not u.is_suspended and u.id<>$1 order by p.is_online desc, u.full_name limit 200", d["customer_id"])
    return {"ranked": ranked, "others": [dict(r) for r in others if r["partner_id"] not in known]}


@router.post("/deliveries/{did}/assign", status_code=204)
async def assign(did: UUID, body: Assign, conn: Conn, admin: Admin):
    await dispatch.admin_assign(conn, did, body.partner_id, admin)
    await audit(conn, admin["id"], "delivery.assign", "delivery", did, partner=str(body.partner_id))


@router.post("/deliveries/{did}/unassign", status_code=204)
async def unassign(did: UUID, body: Reason, conn: Conn, admin: Admin):
    await dispatch.unassign(conn, did, body.reason, admin["id"], blame=False)
    await audit(conn, admin["id"], "delivery.unassign", "delivery", did, reason=body.reason)


@router.post("/deliveries/{did}/cancel", status_code=204)
async def cancel(did: UUID, body: Reason, conn: Conn, admin: Admin):
    await svc.cancel(conn, did, admin, body.reason, by_admin=True)
    await audit(conn, admin["id"], "delivery.cancel", "delivery", did, reason=body.reason)


@router.post("/deliveries/{did}/resolve", status_code=204)
async def resolve(did: UUID, body: Resolve, conn: Conn, admin: Admin):
    d = await svc.resolve(conn, did, admin, body.partner_amount, body.refund_amount, body.note)
    await audit(conn, admin["id"], "case.settle", "delivery", did, code=d["code"], partner_amount=body.partner_amount, refund_amount=body.refund_amount, note=body.note)


# people ---------------------------------------------------------------------
@router.get("/partners")
async def partners(conn: Conn, _: Admin, status: str = "pending", q: str = ""):
    rows = await conn.fetch("""select u.id,u.full_name,u.email,u.phone,u.is_suspended,p.status::text status,p.student_id,p.department,p.motivation,p.applied_at,p.reviewed_at,p.review_note,p.is_online,p.completed_count,p.performance_score,p.rating_sum,p.rating_count
        from delivery_partners p join users u on u.id=p.user_id where ($1='' or p.status::text=$1) and ($2='' or u.full_name ilike '%'||$2||'%' or u.email ilike '%'||$2||'%' or p.student_id like $2||'%') order by p.applied_at desc limit 100""", status, q.strip())
    return [dict(r) | {"rating": svc.rating(r["rating_sum"], r["rating_count"])} for r in rows]


@router.get("/partners/{uid}/id-card")
async def id_card(uid: UUID, conn: Conn, admin: Admin):
    path = await conn.fetchval("select id_card_path from delivery_partners where user_id=$1", uid)
    if not path:
        raise not_found("That application")
    await audit(conn, admin["id"], "partner.view_id", "user", uid)
    return Response(await storage.read(conn, path), media_type="image/jpeg")


@router.post("/partners/{uid}/review", status_code=204)
async def review_partner(uid: UUID, body: PartnerReview, conn: Conn, admin: Admin):
    if uid == admin["id"]:
        raise AppError(403, "own_application", "Another admin has to review your application.")
    p = await conn.fetchrow("select *, status::text status from delivery_partners where user_id=$1 for update", uid)
    if not p:
        raise not_found("That application")
    if body.status not in {"pending": ("approved", "rejected"), "approved": ("suspended",), "suspended": ("approved",), "rejected": ("approved",)}[p["status"]]:
        raise conflict("bad_transition", f"A partner who is {p['status']} cannot be marked {body.status}.")
    if body.status != "approved" and not body.note:
        raise AppError(422, "note_needed", "Tell the partner why.")
    await conn.execute("update delivery_partners set status=$2, is_online=false, online_since=null, reviewed_by=$3, reviewed_at=now(), review_note=$4 where user_id=$1", uid, body.status, admin["id"], body.note)
    await audit(conn, admin["id"], f"partner.{body.status}", "user", uid, note=body.note)
    msg = {"approved": ("You are approved", "Go online to start taking jobs.", "/partner"), "rejected": ("Application not approved", body.note, "/app/deliver"), "suspended": ("Partner account suspended", body.note, "/app/deliver")}[body.status]
    await notify(conn, uid, "partner", *msg)
    await emit(conn, [f"user:{uid}"], "account.changed", {})


@router.get("/users")
async def users(conn: Conn, _: Admin, q: str = "", offset: int = 0):
    return [dict(r) for r in await conn.fetch("""select u.id,u.full_name,u.email,u.phone,u.role::text role,u.is_suspended,u.suspended_reason,u.created_at,c.delivery_count,w.balance,p.status::text partner_status,(select count(*) from delivery_requests d where d.customer_id=u.id) requests
        from users u left join customer_profiles c on c.user_id=u.id left join delivery_wallets w on w.owner_id=u.id and w.kind='customer' left join delivery_partners p on p.user_id=u.id
        where $1='' or u.full_name ilike '%'||$1||'%' or u.email ilike '%'||$1||'%' or u.phone like '%'||$1||'%' order by u.created_at desc limit 50 offset $2""", q.strip(), max(offset, 0))]


@router.post("/users/{uid}/suspension", status_code=204)
async def suspension(uid: UUID, body: Suspension, conn: Conn, admin: Admin):
    if uid == admin["id"]:
        raise AppError(403, "self", "You cannot suspend yourself.")
    if body.suspended and not body.reason:
        raise AppError(422, "note_needed", "Give a reason for the suspension.")
    if not await conn.fetchval("update users set is_suspended=$2, suspended_reason=$3 where id=$1 returning 1", uid, body.suspended, body.reason if body.suspended else None):
        raise not_found("That user")
    await conn.execute("update delivery_partners set is_online=false, online_since=null where user_id=$1", uid)
    await audit(conn, admin["id"], "user.suspend" if body.suspended else "user.restore", "user", uid, reason=body.reason)
    await emit(conn, [f"user:{uid}"], "account.changed", {})


# money ----------------------------------------------------------------------
@router.get("/finance")
async def finance(conn: Conn, _: Admin):
    bal = {r["kind"]: r["s"] for r in await conn.fetch("select kind::text kind, coalesce(sum(balance),0)::bigint s from delivery_wallets group by 1")}
    return {"balances": bal, "reconciliation": await wallet.reconcile(conn),
            "topups": [dict(r) for r in await conn.fetch("select t.id,t.amount,t.method,t.reference,t.sender_number,t.created_at,u.full_name,u.email from topup_requests t join users u on u.id=t.customer_id where t.status='pending' order by t.id limit 100")],
            "withdrawals": [dict(r) for r in await conn.fetch("select w.id,w.amount,w.method,w.account_number,w.created_at,u.full_name,u.email,p.completed_count,(select count(*) from risk_flags f where f.partner_id=u.id and f.status='open') flags from withdrawal_requests w join users u on u.id=w.partner_id join delivery_partners p on p.user_id=u.id where w.status='pending' order by w.id limit 100")]}


@router.get("/ledger")
async def ledger(conn: Conn, _: Admin, before: int | None = None):
    rows = await conn.fetch("select t.id,t.kind::text kind,t.memo,t.created_at,u.full_name actor from wallet_transactions t left join users u on u.id=t.created_by where $1::bigint is null or t.id<$1 order by t.id desc limit 40", before)
    lines = await conn.fetch("select e.transaction_id, e.amount, w.kind::text wallet, u.full_name owner from wallet_entries e join delivery_wallets w on w.id=e.wallet_id left join users u on u.id=w.owner_id where e.transaction_id = any($1::bigint[]) order by e.amount", [r["id"] for r in rows])
    return [dict(r) | {"lines": [{k: x[k] for k in ("amount", "wallet", "owner")} for x in lines if x["transaction_id"] == r["id"]]} for r in rows]


@router.post("/topups/{tid}/review", status_code=204)
async def review_topup(tid: int, body: Review, conn: Conn, admin: Admin):
    t = await conn.fetchrow("select * from topup_requests where id=$1 for update", tid)
    if not t:
        raise not_found("That top-up")
    if t["status"] != "pending":
        raise conflict("already_reviewed", "Another admin has already reviewed this top-up.")
    if t["customer_id"] == admin["id"]:
        raise AppError(403, "own_request", "Another admin has to review your own top-up.")
    if not body.approve and not body.note:
        raise AppError(422, "note_needed", "Tell the customer why it was declined.")
    await conn.execute("update topup_requests set status=$2, reviewed_by=$3, reviewed_at=now(), review_note=$4 where id=$1", tid, "approved" if body.approve else "rejected", admin["id"], body.note)
    if body.approve:
        await wallet.post(conn, "topup", f"topup:{tid}", f"{t['method'].capitalize()} {t['reference']}", [("sys_cash", None, -t["amount"]), ("customer", t["customer_id"], t["amount"])], actor=admin["id"])
    await audit(conn, admin["id"], "topup.approve" if body.approve else "topup.reject", "topup", tid, amount=t["amount"], reference=t["reference"], note=body.note)
    await notify(conn, t["customer_id"], "wallet", "Top-up added" if body.approve else "Top-up declined", f"৳{t['amount'] / 100:.0f} is in your wallet." if body.approve else body.note, "/app/wallet")


@router.post("/desk-credit", status_code=201)
async def desk_credit(body: DeskCredit, conn: Conn, admin: Admin):
    """Cash paid at the desk. Recorded as an approved top-up so it carries the same audit trail."""
    uid = await conn.fetchval("select id from users where email=$1", body.email.lower())
    if not uid:
        raise not_found("An account with that email")
    if uid == admin["id"]:
        raise AppError(403, "own_request", "Another admin has to credit your wallet.")
    cfg = await load(conn, Wallet)
    if body.amount > cfg.max_topup:
        raise AppError(422, "bad_amount", f"The limit for one top-up is ৳{cfg.max_topup // 100}.")
    try:
        async with conn.transaction():
            tid = await conn.fetchval("insert into topup_requests(customer_id,amount,method,reference,status,reviewed_by,reviewed_at) values($1,$2,'desk',$3,'approved',$4,now()) returning id", uid, body.amount, body.receipt, admin["id"])
    except asyncpg.UniqueViolationError:
        raise conflict("reference_used", "That receipt number has already been used.")
    await wallet.post(conn, "topup", f"topup:{tid}", f"Desk {body.receipt}", [("sys_cash", None, -body.amount), ("customer", uid, body.amount)], actor=admin["id"])
    await audit(conn, admin["id"], "topup.desk", "topup", tid, amount=body.amount, receipt=body.receipt)
    await notify(conn, uid, "wallet", "Top-up added", f"৳{body.amount / 100:.0f} is in your wallet.", "/app/wallet")
    return {"id": tid}


@router.post("/withdrawals/{wid}/review", status_code=204)
async def review_withdrawal(wid: int, body: Payout, conn: Conn, admin: Admin):
    w = await conn.fetchrow("select * from withdrawal_requests where id=$1 for update", wid)
    if not w:
        raise not_found("That withdrawal")
    if w["status"] != "pending":
        raise conflict("already_reviewed", "This withdrawal has already been processed.")
    if w["partner_id"] == admin["id"]:
        raise AppError(403, "own_request", "Another admin has to pay your own withdrawal.")
    if body.approve and not body.payout_reference:
        raise AppError(422, "reference_needed", "Send the money first, then enter its transaction ID.")
    if not body.approve and not body.note:
        raise AppError(422, "note_needed", "Tell the partner why it was declined.")
    await conn.execute("update withdrawal_requests set status=$2, payout_reference=$3, reviewed_by=$4, reviewed_at=now(), review_note=$5 where id=$1", wid, "paid" if body.approve else "rejected", body.payout_reference, admin["id"], body.note)
    if body.approve:
        await wallet.post(conn, "withdrawal_paid", f"withdraw-paid:{wid}", f"Paid by {w['method']}, {body.payout_reference}", [("sys_payouts", None, -w["amount"]), ("sys_cash", None, w["amount"])], actor=admin["id"])
    else:
        await wallet.post(conn, "withdrawal_returned", f"withdraw-return:{wid}", "Withdrawal declined", [("sys_payouts", None, -w["amount"]), ("partner_available", w["partner_id"], w["amount"])], actor=admin["id"])
    await audit(conn, admin["id"], "withdrawal.pay" if body.approve else "withdrawal.reject", "withdrawal", wid, amount=w["amount"], reference=body.payout_reference, note=body.note)
    await notify(conn, w["partner_id"], "wallet", "Withdrawal paid" if body.approve else "Withdrawal declined", f"৳{w['amount'] / 100:.0f} sent. Reference {body.payout_reference}." if body.approve else f"{body.note} The money is back in your balance.", "/partner/earnings")


# cases and risk ---------------------------------------------------------------
@router.get("/cases")
async def cases(conn: Conn, _: Admin, status: str = "open"):
    return [dict(r) for r in await conn.fetch("select t.id,t.kind,t.subject,t.status,t.created_at,t.updated_at,t.delivery_id,d.code delivery_code,u.full_name user_name from support_tickets t join users u on u.id=t.user_id left join delivery_requests d on d.id=t.delivery_id where $1='' or t.status=$1 order by t.kind in ('dispute','failed_delivery') desc, t.updated_at limit 100", status)]


@router.post("/cases/{tid}/close", status_code=204)
async def close_case(tid: int, body: Reason, conn: Conn, admin: Admin):
    t = await conn.fetchrow("select * from support_tickets where id=$1 for update", tid)
    if not t:
        raise not_found("That case")
    if t["kind"] in ("dispute", "failed_delivery"):
        raise conflict("needs_settlement", "Settle the payment to close this case.")
    await conn.execute("update support_tickets set status='resolved', resolution=$2, resolved_by=$3, updated_at=now() where id=$1", tid, body.reason, admin["id"])
    await audit(conn, admin["id"], "case.close", "ticket", tid, note=body.reason)
    await notify(conn, t["user_id"], "support", "Request resolved", body.reason, f"/app/support/{tid}")
    await emit(conn, ["admins", f"user:{t['user_id']}"], "ticket.updated", {"id": tid})


@router.get("/risk")
async def risk_list(conn: Conn, _: Admin, status: str = "open"):
    return [dict(r) for r in await conn.fetch("select f.id,f.kind,f.severity,f.details,f.status,f.created_at,f.delivery_id,d.code delivery_code,u.full_name partner,f.partner_id,cu.full_name customer,(select e.status from delivery_earnings e where e.delivery_id=d.id and e.status<>'reversed') earning from risk_flags f join users u on u.id=f.partner_id left join delivery_requests d on d.id=f.delivery_id left join users cu on cu.id=d.customer_id where f.status=$1 order by array_position(array['high','medium','low'],f.severity), f.id desc limit 100", status)]


@router.post("/risk/{fid}/review", status_code=204)
async def review_flag(fid: int, body: FlagReview, conn: Conn, admin: Admin):
    f = await conn.fetchrow("select * from risk_flags where id=$1 for update", fid)
    if not f or f["status"] != "open":
        raise conflict("already_reviewed", "This has already been reviewed.")
    if f["partner_id"] == admin["id"]:
        raise AppError(403, "own_case", "Another admin has to review this.")
    await conn.execute("update risk_flags set status=$2, reviewed_by=$3, reviewed_at=now() where id=$1", fid, body.status, admin["id"])
    if f["delivery_id"]:
        d = await svc.lock(conn, f["delivery_id"])
        if body.status == "cleared" and not await conn.fetchval("select 1 from risk_flags where delivery_id=$1 and status='open' and severity='high'", d["id"]):
            await conn.execute("update delivery_earnings set status='pending' where delivery_id=$1 and status='held'", d["id"])
        if body.status == "confirmed" and d["status"] == "completed" and await conn.fetchval("select 1 from delivery_earnings where delivery_id=$1 and status in ('pending','held')", d["id"]):
            # Pull the money back to escrow; an admin then settles it like any other dispute.
            await wallet.reverse_settlement(conn, d, admin["id"])
            await svc.transition(conn, d, "disputed", admin["id"], "Flagged by risk review")
            await svc.open_case(conn, d, admin["id"], "dispute", f"Risk review of {d['code']}", f"Confirmed: {f['kind'].replace('_', ' ')}.")
    await audit(conn, admin["id"], f"risk.{body.status}", "risk_flag", fid, flag=f["kind"])


# campus -----------------------------------------------------------------------
async def _campus_changed(conn):
    campus.invalidate()
    await emit(conn, ["partners", "admins"], "campus.changed", {})


@router.post("/locations", status_code=201)
async def add_location(body: LocationIn, conn: Conn, admin: Admin):
    try:
        async with conn.transaction():
            lid = await conn.fetchval("insert into delivery_locations(code,name,kind,zone_id,building_id,node_id,fixed_floor,is_active,position_verified) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id", *body.model_dump().values())
    except asyncpg.UniqueViolationError:
        raise conflict("code_taken", "That location code is already used.")
    except asyncpg.ForeignKeyViolationError:
        raise AppError(422, "bad_reference", "Choose an existing zone, building and map point.")
    await audit(conn, admin["id"], "location.create", "location", lid, **body.model_dump())
    await _campus_changed(conn)
    return {"id": lid}


@router.put("/locations/{lid}", status_code=204)
async def edit_location(lid: int, body: LocationIn, conn: Conn, admin: Admin):
    try:
        async with conn.transaction():
            ok = await conn.fetchval("update delivery_locations set code=$2,name=$3,kind=$4,zone_id=$5,building_id=$6,node_id=$7,fixed_floor=$8,is_active=$9,position_verified=$10 where id=$1 returning 1", lid, *body.model_dump().values())
    except asyncpg.UniqueViolationError:
        raise conflict("code_taken", "That location code is already used.")
    except asyncpg.ForeignKeyViolationError:
        raise AppError(422, "bad_reference", "Choose an existing zone, building and map point.")
    if not ok:
        raise not_found("That location")
    await audit(conn, admin["id"], "location.update", "location", lid, **body.model_dump())
    await _campus_changed(conn)


@router.patch("/zones/{zid}", status_code=204)
async def toggle_zone(zid: int, body: Toggle, conn: Conn, admin: Admin):
    if not await conn.fetchval("update campus_zones set is_active=$2 where id=$1 returning 1", zid, body.active):
        raise not_found("That zone")
    await audit(conn, admin["id"], "zone.toggle", "zone", zid, active=body.active)
    await _campus_changed(conn)


@router.patch("/buildings/{bid}", status_code=204)
async def edit_building(bid: int, body: BuildingPatch, conn: Conn, admin: Admin):
    if not await conn.fetchval("update campus_buildings set floor_min=$2, floor_max=$3 where id=$1 returning 1", bid, body.floor_min, body.floor_max):
        raise not_found("That building")
    await audit(conn, admin["id"], "building.floors", "building", bid, **body.model_dump())
    await _campus_changed(conn)


@router.patch("/paths", status_code=204)
async def toggle_path(body: EdgePatch, conn: Conn, admin: Admin):
    a, b = sorted((body.a, body.b))
    if not await conn.fetchval("update campus_edges set is_open=$3 where a=$1 and b=$2 returning 1", a, b, body.is_open):
        raise not_found("That path")
    await audit(conn, admin["id"], "path.toggle", "path", f"{a}:{b}", open=body.is_open)
    await _campus_changed(conn)


# community --------------------------------------------------------------------
@router.post("/announcements", status_code=201)
async def announce(body: Announcement, conn: Conn, admin: Admin):
    pid = await conn.fetchval("insert into community_posts(author_id,kind,body,is_pinned) values($1,'announcement',$2,$3) returning id", admin["id"], body.body, body.is_pinned)
    if body.notify:
        for r in await conn.fetch("select user_id from delivery_partners where status='approved'"):
            await notify(conn, r["user_id"], "announcement", "Announcement", body.body[:140], "/partner/community")
    await emit(conn, ["partners", "admins"], "feed.changed", {"id": pid})
    await audit(conn, admin["id"], "announcement.create", "post", pid)
    return {"id": pid}


@router.post("/posts/{pid}/pin", status_code=204)
async def pin(pid: int, body: Toggle, conn: Conn, admin: Admin):
    if not await conn.fetchval("update community_posts set is_pinned=$2 where id=$1 and deleted_at is null returning 1", pid, body.active):
        raise not_found("That post")
    await emit(conn, ["partners", "admins"], "feed.changed", {"id": pid})


@router.post("/competitions", status_code=201)
async def add_competition(body: CompetitionIn, conn: Conn, admin: Admin):
    if body.ends_at <= max(body.starts_at, datetime.now(timezone.utc)):
        raise AppError(422, "bad_dates", "The end must be after the start and in the future.")
    cid = await conn.fetchval("insert into competitions(title,metric,starts_at,ends_at,prizes,created_by) values($1,$2,$3,$4,$5,$6) returning id", body.title, body.metric, body.starts_at, body.ends_at, body.prizes, admin["id"])
    await audit(conn, admin["id"], "competition.create", "competition", cid, title=body.title, prizes=body.prizes)
    return {"id": cid}


@router.post("/competitions/{cid}/cancel", status_code=204)
async def cancel_competition(cid: int, conn: Conn, admin: Admin):
    if not await conn.fetchval("update competitions set status='cancelled' where id=$1 and status='active' returning 1", cid):
        raise not_found("That active competition")
    await audit(conn, admin["id"], "competition.cancel", "competition", cid)


# settings, audit, reports -------------------------------------------------------
@router.get("/settings")
async def get_settings(conn: Conn, _: Admin):
    return {k: (await load(conn, v)).model_dump() for k, v in GROUPS.items()}


@router.put("/settings/{group}")
async def put_settings(group: str, body: dict, conn: Conn, admin: Admin):
    if group not in GROUPS:
        raise not_found("That settings group")
    before = (await load(conn, GROUPS[group])).model_dump()
    try:
        after = GROUPS[group](**body).model_dump()
    except ValidationError as e:
        err = e.errors()[0]
        raise AppError(422, "invalid_input", f"{' '.join(str(p) for p in err['loc']).replace('_', ' ').capitalize()}: {err['msg']}")
    await conn.execute("insert into platform_settings(key,value,updated_by) values($1,$2,$3) on conflict (key) do update set value=excluded.value, updated_by=excluded.updated_by, updated_at=now()", group, after, admin["id"])
    await audit(conn, admin["id"], "settings.update", "settings", group, changed={k: {"from": before[k], "to": after[k]} for k in after if before[k] != after[k]})
    return after


@router.get("/audit")
async def audit_log(conn: Conn, _: Admin, before: int | None = None):
    return [dict(r) for r in await conn.fetch("select l.id,l.action,l.entity_type,l.entity_id,l.details,l.created_at,u.full_name actor from admin_activity_logs l left join users u on u.id=l.actor_id where $1::bigint is null or l.id<$1 order by l.id desc limit 50", before)]


REPORTS = {
    "deliveries": """select d.code,d.status::text status,cu.full_name customer,pu.full_name partner,a.name pickup,b.name dropoff,d.category::text category,d.distance_m,d.charge/100.0 charge_bdt,d.reward/100.0 reward_bdt,d.commission/100.0 commission_bdt,
        d.created_at at time zone 'Asia/Dhaka' created,d.completed_at at time zone 'Asia/Dhaka' completed from delivery_requests d join users cu on cu.id=d.customer_id left join users pu on pu.id=d.partner_id
        join delivery_locations a on a.id=d.pickup_location_id join delivery_locations b on b.id=d.dropoff_location_id where d.created_at>=$1 and d.created_at<$2 order by d.created_at""",
    "ledger": """select t.id txn,t.kind::text kind,t.memo,w.kind::text wallet,u.email owner,e.amount/100.0 amount_bdt,t.created_at at time zone 'Asia/Dhaka' created from wallet_entries e join wallet_transactions t on t.id=e.transaction_id join delivery_wallets w on w.id=e.wallet_id left join users u on u.id=w.owner_id where t.created_at>=$1 and t.created_at<$2 order by e.id""",
    "partners": """select u.full_name name,p.student_id,p.status::text status,count(d.id) deliveries,coalesce(sum(d.reward),0)/100.0 earned_bdt,p.performance_score from delivery_partners p join users u on u.id=p.user_id left join delivery_requests d on d.partner_id=u.id and d.status='completed' and d.completed_at>=$1 and d.completed_at<$2 group by u.id,p.user_id order by 5 desc""",
}


@router.get("/reports/{name}")
async def report(name: str, conn: Conn, admin: Admin, start: str, end: str):
    if name not in REPORTS:
        raise not_found("That report")
    try:
        a, b = (datetime.strptime(x, "%Y-%m-%d").replace(tzinfo=DHAKA) for x in (start, end))
    except ValueError:
        raise AppError(422, "bad_date", "Use dates like 2026-01-31.")
    if not 0 <= (b - a).days <= 366:
        raise AppError(422, "bad_date", "Choose a range of up to one year.")
    stmt = await conn.prepare(REPORTS[name])
    rows = await stmt.fetch(a, b + timedelta(days=1))
    fmt = lambda v: f"{v:%Y-%m-%d %H:%M}" if isinstance(v, datetime) else f"{v:.2f}" if v.__class__.__name__ == "Decimal" else v
    await audit(conn, admin["id"], "report.export", "report", name, start=start, end=end, rows=len(rows))
    return Response(to_csv([c.name for c in stmt.get_attributes()], [[fmt(v) for v in r.values()] for r in rows]), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{name}-{start}-to-{end}.csv"'})
