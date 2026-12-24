from fastapi import APIRouter

from ..errors import conflict, not_found
from ..events import emit
from ..schemas import Message, Ticket
from ..security import Conn, User
from ..services.notify import notify, notify_admins

router = APIRouter(prefix="/support", tags=["Support"])

FIELDS = "t.id,t.kind,t.subject,t.status,t.resolution,t.created_at,t.updated_at,t.delivery_id,d.code delivery_code,d.status::text delivery_status"


@router.get("/tickets")
async def tickets(conn: Conn, user: User):
    return [dict(r) for r in await conn.fetch(f"select {FIELDS} from support_tickets t left join delivery_requests d on d.id=t.delivery_id where t.user_id=$1 order by t.updated_at desc limit 50", user["id"])]


@router.post("/tickets", status_code=201)
async def create(body: Ticket, conn: Conn, user: User):
    if body.delivery_id and not await conn.fetchval("select 1 from delivery_requests where id=$1 and $2 in (customer_id,partner_id)", body.delivery_id, user["id"]):
        raise not_found("That delivery")
    tid = await conn.fetchval("insert into support_tickets(user_id,delivery_id,kind,subject) values($1,$2,$3,$4) returning id", user["id"], body.delivery_id, body.kind, body.subject)
    await conn.execute("insert into ticket_messages(ticket_id,sender_id,body) values($1,$2,$3)", tid, user["id"], body.body)
    await notify_admins(conn, "support", f"New {body.kind}", body.subject, f"/admin/cases/{tid}")
    await emit(conn, ["admins"], "ticket.updated", {"id": tid})
    return {"id": tid}


async def _ticket(conn, tid, user):
    t = await conn.fetchrow(f"select {FIELDS}, t.user_id, u.full_name user_name, u.email user_email from support_tickets t join users u on u.id=t.user_id left join delivery_requests d on d.id=t.delivery_id where t.id=$1", tid)
    if not t or (t["user_id"] != user["id"] and user["role"] != "admin"):
        raise not_found("That conversation")
    return t


@router.get("/tickets/{tid}")
async def ticket(tid: int, conn: Conn, user: User):
    t = await _ticket(conn, tid, user)
    msgs = await conn.fetch("select m.id,m.body,m.created_at,m.sender_id=$2 mine,u.full_name sender,u.role='admin' and m.sender_id<>$3 staff from ticket_messages m join users u on u.id=m.sender_id where ticket_id=$1 order by m.id", tid, user["id"], t["user_id"])
    return {k: v for k, v in dict(t).items() if k != "user_id"} | {"messages": [dict(m) for m in msgs]}


@router.post("/tickets/{tid}/messages", status_code=201)
async def reply(tid: int, body: Message, conn: Conn, user: User):
    t = await _ticket(conn, tid, user)
    if t["status"] == "resolved":
        raise conflict("closed", "This conversation is resolved. Start a new one if you need more help.")
    await conn.execute("insert into ticket_messages(ticket_id,sender_id,body) values($1,$2,$3)", tid, user["id"], body.body)
    staff = user["id"] != t["user_id"]
    await conn.execute("update support_tickets set status=$2, updated_at=now() where id=$1", tid, "answered" if staff else "open")
    if staff:
        await notify(conn, t["user_id"], "support", "Support replied", t["subject"], f"/app/support/{tid}")
    else:
        await notify_admins(conn, "support", "New reply", t["subject"], f"/admin/cases/{tid}")
    await emit(conn, ["admins", f"user:{t['user_id']}"], "ticket.updated", {"id": tid})
