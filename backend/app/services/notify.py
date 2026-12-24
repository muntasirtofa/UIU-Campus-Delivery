from .. import push
from ..events import emit


async def notify(conn, user_id, kind: str, title: str, body: str, link: str | None = None, seconds: int = 24 * 3600):
    """Tell one person: in their list, on open screens, and on their phone if they turned that on. seconds: how long it stays worth sending."""
    nid = await conn.fetchval("insert into notifications(user_id,kind,title,body,link) values($1,$2,$3,$4,$5) returning id", user_id, kind, title, body, link)
    await emit(conn, [f"user:{user_id}"], "notification", {"id": nid, "kind": kind, "title": title, "body": body, "link": link})
    await push.enqueue(conn, [user_id], title, body, link, tag=f"{kind}:{link}", seconds=seconds, high=kind in ("offer", "delivery"))


async def notify_admins(conn, kind, title, body, link=None):
    for r in await conn.fetch("select id from users where role='admin' and not is_suspended"):
        await notify(conn, r["id"], kind, title, body, link)


async def audit(conn, actor, action: str, entity: str, entity_id=None, **details):
    await conn.execute("insert into admin_activity_logs(actor_id,action,entity_type,entity_id,details) values($1,$2,$3,$4,$5)",
                       actor, action, entity, None if entity_id is None else str(entity_id), details)
