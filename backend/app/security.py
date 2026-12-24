import hashlib
import hmac
import time
from collections import defaultdict, deque
from typing import Annotated

import jwt
from fastapi import Depends, Header

from .auth_providers import provider
from .config import get_config
from .db import get_conn
from .errors import AppError

# scope="function": commit before the response is sent, so a 2xx always means "saved".
Conn = Annotated[object, Depends(get_conn, scope="function")]


async def load_user(conn, token: str):
    try:
        claims = await provider().verify(token)
    except jwt.PyJWTError:
        raise AppError(401, "session_expired", "Your session has ended. Sign in again.")
    user = await conn.fetchrow("""select u.*, p.status::text partner_status from users u left join delivery_partners p on p.user_id=u.id where u.id=$1""", claims["sub"])
    if not user:
        raise AppError(401, "session_expired", "Your session has ended. Sign in again.")
    if user["is_suspended"]:
        raise AppError(403, "suspended", f"This account is suspended. {user['suspended_reason'] or ''}".strip())
    return user, claims


async def current_user(conn: Conn, authorization: Annotated[str | None, Header()] = None):
    if not authorization or not authorization.startswith("Bearer "):
        raise AppError(401, "not_signed_in", "Sign in to continue.")
    return (await load_user(conn, authorization[7:]))[0]


User = Annotated[object, Depends(current_user)]


async def current_partner(user: User):
    if user["partner_status"] != "approved":
        raise AppError(403, "not_a_partner", "This needs an approved delivery partner account.")
    return user


async def current_admin(user: User):
    if user["role"] != "admin":
        raise AppError(403, "forbidden", "This needs an administrator account.")
    return user


async def partner_or_admin(user: User):
    if user["role"] != "admin" and user["partner_status"] != "approved":
        raise AppError(403, "not_a_partner", "The community is for approved delivery partners.")
    return user


Partner = Annotated[object, Depends(current_partner)]
Admin = Annotated[object, Depends(current_admin)]
Member = Annotated[object, Depends(partner_or_admin)]


class RateLimit:
    """Per-process sliding window. Enough to blunt guessing; put a proxy limit in front in production."""

    def __init__(self, limit: int, seconds: int):
        self.limit, self.seconds, self.hits = limit, seconds, defaultdict(deque)

    def check(self, key: str):
        now, q = time.monotonic(), self.hits[key]
        while q and now - q[0] > self.seconds:
            q.popleft()
        if len(q) >= self.limit:
            raise AppError(429, "slow_down", "Too many attempts. Wait a minute and try again.")
        q.append(now)
        if len(self.hits) > 20000:
            self.hits.clear()


def handover_code(delivery_id, kind: str, version: int) -> str:
    """Six digits derived from the app secret. Nothing to store, nothing to leak from the database."""
    mac = hmac.new(get_config().app_secret.encode(), f"{delivery_id}:{kind}:{version}".encode(), hashlib.sha256).digest()
    return f"{int.from_bytes(mac[:8], 'big') % 1_000_000:06d}"
