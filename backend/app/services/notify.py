from ..events import emit


async def notify(conn, user_id, kind: str, title: str, body: str, link: str | None = None):
    nid = await conn.fetchval("insert into notifications(user_id,kind,title,body,link) values($1,$2,$3,$4,$5) returning id", user_id, kind, title, body, link)
    await emit(conn, [f"user:{user_id}"], "notification", {"id": nid, "kind": kind, "title": title, "body": body, "link": link})


async def notify_admins(conn, kind, title, body, link=None):
    for r in await conn.fetch("select id from users where role='admin' and not is_suspended"):
        await notify(conn, r["id"], kind, title, body, link)


async def audit(conn, actor, action: str, entity: str, entity_id=None, **details):
    await conn.execute("insert into admin_activity_logs(actor_id,action,entity_type,entity_id,details) values($1,$2,$3,$4,$5)",
                       actor, action, entity, None if entity_id is None else str(entity_id), details)
