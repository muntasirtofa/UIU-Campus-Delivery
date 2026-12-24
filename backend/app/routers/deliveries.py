from uuid import UUID

from fastapi import APIRouter

from .. import campus, push
from ..errors import not_found
from ..events import emit
from ..schemas import DeliveryIn, Message, Rating, Reason
from ..security import Conn, User, handover_code
from ..services import deliveries as svc

router = APIRouter(prefix="/deliveries", tags=["Deliveries"])


async def view(conn, delivery_id, user):
    r = await conn.fetchrow(svc.SELECT + "where d.id=$1", delivery_id)
    if not r:
        raise not_found("That delivery")
    if r["customer_id"] == user["id"]:
        return r, "customer"
    if r["partner_id"] == user["id"]:
        return r, "partner"
    if user["role"] == "admin":
        return r, "admin"
    raise not_found("That delivery")


@router.post("", status_code=201)
async def create(body: DeliveryIn, conn: Conn, user: User):
    return await svc.create(conn, user, body)


@router.get("")
async def mine(conn: Conn, user: User, scope: str = "all", limit: int = 30, offset: int = 0):
    where = {"active": "and d.status not in ('completed','cancelled','expired','refunded')", "past": "and d.status in ('completed','cancelled','expired','refunded')"}.get(scope, "")
    rows = await conn.fetch(svc.SELECT + f"where d.customer_id=$1 {where} order by d.created_at desc limit $2 offset $3", user["id"], min(max(limit, 1), 100), max(offset, 0))
    return [svc.present(r, "customer") for r in rows]


@router.get("/{delivery_id}")
async def detail(delivery_id: UUID, conn: Conn, user: User):
    r, role = await view(conn, delivery_id, user)
    out = svc.present(r, role) | {"viewer": role}
    a, b = await campus.location_raw(conn, r["pickup_location_id"]), await campus.location_raw(conn, r["dropoff_location_id"])
    out["path"] = await campus.path_between(conn, a["node_id"], b["node_id"])
    out["events"] = [dict(e) for e in await conn.fetch("select status::text status, note, created_at from delivery_events where delivery_id=$1 order by id", delivery_id)]
    pos = await conn.fetchrow("select x,y,source,created_at from delivery_tracking where delivery_id=$1 and partner_id=$2 order by id desc limit 1", delivery_id, r["partner_id"]) if r["partner_id"] else None
    out["position"] = dict(pos) if pos else None
    out["my_rating"] = await conn.fetchval("select stars from delivery_ratings where delivery_id=$1 and rater_id=$2", delivery_id, user["id"])
    out["case_id"] = await conn.fetchval("select id from support_tickets where delivery_id=$1 and kind in ('dispute','failed_delivery') order by id desc limit 1", delivery_id) if role != "partner" else None
    if role == "customer":
        out["codes"] = {"pickup": handover_code(r["id"], "pickup", r["code_version"]) if r["status"] in ("scheduled", "open", "assigned", "at_pickup") else None,
                        "dropoff": handover_code(r["id"], "dropoff", r["code_version"]) if r["status"] in ("scheduled", "open", "assigned", "at_pickup", "in_transit", "at_dropoff") else None}
        out["can_dispute"] = r["status"] == "delivered" or (r["status"] == "completed" and bool(await conn.fetchval("select 1 from delivery_earnings where delivery_id=$1 and status in ('pending','held')", delivery_id)))
    return out


@router.post("/{delivery_id}/cancel")
async def cancel(delivery_id: UUID, body: Reason, conn: Conn, user: User):
    _, fee = await svc.cancel(conn, delivery_id, user, body.reason)
    return {"fee": fee}


@router.post("/{delivery_id}/confirm", status_code=204)
async def confirm(delivery_id: UUID, conn: Conn, user: User):
    await svc.confirm(conn, delivery_id, user)


@router.post("/{delivery_id}/dispute", status_code=201)
async def dispute(delivery_id: UUID, body: Reason, conn: Conn, user: User):
    return {"ticket_id": await svc.dispute(conn, delivery_id, user, body.reason)}


@router.post("/{delivery_id}/rating", status_code=204)
async def rate(delivery_id: UUID, body: Rating, conn: Conn, user: User):
    await svc.rate(conn, delivery_id, user, body.stars, body.comment)


@router.get("/{delivery_id}/messages")
async def messages(delivery_id: UUID, conn: Conn, user: User):
    await view(conn, delivery_id, user)
    return [dict(r) for r in await conn.fetch("select m.id, m.body, m.created_at, m.sender_id=$2 mine, u.full_name sender from delivery_messages m join users u on u.id=m.sender_id where delivery_id=$1 order by m.id", delivery_id, user["id"])]


@router.post("/{delivery_id}/messages", status_code=201)
async def send(delivery_id: UUID, body: Message, conn: Conn, user: User):
    r, role = await view(conn, delivery_id, user)
    if role == "admin" or not r["partner_id"] or r["status"] not in (*svc.ACTIVE, "delivered", "failed", "disputed"):
        raise svc.conflict("chat_closed", "Chat is open only while a delivery is in progress.")
    mid = await conn.fetchval("insert into delivery_messages(delivery_id,sender_id,body) values($1,$2,$3) returning id", delivery_id, user["id"], body.body)
    other = r["partner_id"] if role == "customer" else r["customer_id"]
    await emit(conn, [f"user:{r['customer_id']}", f"user:{r['partner_id']}"], "message", {"id": delivery_id, "from": user["full_name"], "to": other, "body": body.body[:120]})
    await push.enqueue(conn, [other], user["full_name"], body.body, f"/partner/job/{delivery_id}" if role == "customer" else f"/app/d/{delivery_id}", tag=f"chat:{delivery_id}", seconds=3600, high=True)
    return {"id": mid}
