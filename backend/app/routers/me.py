from fastapi import APIRouter

from ..schemas import ProfilePatch
from ..security import Conn, User
from ..services import wallet

router = APIRouter(prefix="/me", tags=["Me"])


@router.get("")
async def me(conn: Conn, user: User):
    p = await conn.fetchrow("select status::text status, is_online, review_note from delivery_partners where user_id=$1", user["id"])
    return {"id": user["id"], "email": user["email"], "full_name": user["full_name"], "phone": user["phone"], "role": user["role"], "created_at": user["created_at"],
            "partner": dict(p) if p else None, "balance": await wallet.balance(conn, "customer", user["id"]),
            "unread": await conn.fetchval("select count(*) from notifications where user_id=$1 and read_at is null", user["id"])}


@router.patch("")
async def update_me(body: ProfilePatch, conn: Conn, user: User):
    await conn.execute("update users set full_name=$2, phone=$3 where id=$1", user["id"], body.full_name, body.phone)
    return await me(conn, await conn.fetchrow("select * from users where id=$1", user["id"]))


@router.get("/notifications")
async def notifications(conn: Conn, user: User, before: int | None = None):
    return [dict(r) for r in await conn.fetch("select id,kind,title,body,link,read_at,created_at from notifications where user_id=$1 and ($2::bigint is null or id<$2) order by id desc limit 30", user["id"], before)]


@router.post("/notifications/read", status_code=204)
async def read_all(conn: Conn, user: User):
    await conn.execute("update notifications set read_at=now() where user_id=$1 and read_at is null", user["id"])
