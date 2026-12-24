import asyncio
import json
import time

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from .. import db
from ..errors import AppError
from ..events import hub
from ..security import load_user

router = APIRouter()


@router.websocket("/ws")
async def socket(ws: WebSocket):
    """First message must be {"token": "..."}; the token never appears in a URL or access log."""
    await ws.accept()
    try:
        token = json.loads(await asyncio.wait_for(ws.receive_text(), 10)).get("token", "")
        async with db.tx() as conn:
            user, claims = await load_user(conn, token)
    except AppError as e:  # 4403: this account may not connect, so retrying is pointless
        return await ws.close(4403 if e.status == 403 else 4401)
    except (ValueError, AttributeError, asyncio.TimeoutError):
        return await ws.close(4401)
    except WebSocketDisconnect:
        return
    channels = [f"user:{user['id']}"] + (["partners"] if user["partner_status"] == "approved" else []) + (["admins"] if user["role"] == "admin" else [])
    hub.join(ws, channels)
    seen = 0.0
    try:
        await hub.listening()
        await ws.send_text('{"type":"ready","data":{}}')
        while (left := claims["exp"] - time.time()) > 0:
            try:
                await asyncio.wait_for(ws.receive_text(), min(left, 60))  # client heartbeat every 25 s
            except asyncio.TimeoutError:
                if left > 60:
                    break
            if user["partner_status"] == "approved" and time.monotonic() - seen > 60:
                seen = time.monotonic()
                async with db.tx() as conn:
                    await conn.execute("update delivery_partners set last_seen_at=now() where user_id=$1 and is_online and last_seen_at < now()-interval '1 minute'", user["id"])
        await ws.close(4401)
    except (WebSocketDisconnect, RuntimeError):
        pass
    except asyncio.TimeoutError:  # the database is unreachable: the client retries with a growing delay
        await ws.close(1013)
    finally:
        hub.leave(ws)
