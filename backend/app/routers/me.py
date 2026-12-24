from fastapi import APIRouter

from .. import push
from ..errors import AppError
from ..schemas import ProfilePatch, PushDevice, PushEndpoint
from ..security import Conn, RateLimit, User
from ..services import wallet

router = APIRouter(prefix="/me", tags=["Me"])
push_limit = RateLimit(20, 60)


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


@router.get("/push")
async def push_key(user: User):
    """The key a browser needs to turn on phone notifications."""
    return {"key": push.public_key()}


@router.put("/push")
async def push_on(body: PushDevice, conn: Conn, user: User):
    push_limit.check(str(user["id"]))
    return {"new_jobs": await push.register(conn, user["id"], body.endpoint, body.p256dh, body.auth, body.new_jobs)}


@router.post("/push/off", status_code=204)
async def push_off(body: PushEndpoint, conn: Conn, user: User):
    await push.forget(conn, user["id"], body.endpoint)


@router.post("/push/test", status_code=202)
async def push_test(body: PushEndpoint, conn: Conn, user: User):
    push_limit.check(str(user["id"]))
    if not await push.enqueue(conn, [user["id"]], "Notifications are working", "This is how updates will look.", "/app/account", tag="test", seconds=300, high=True, endpoint=body.endpoint):
        raise AppError(404, "not_found", "This browser is not registered. Turn notifications off and on again.")
