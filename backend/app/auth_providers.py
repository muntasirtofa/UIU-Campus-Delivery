"""Two interchangeable identity providers returning the same session shape."""
import asyncio
import hashlib
import secrets
from datetime import datetime, timedelta, timezone

import bcrypt
import httpx
import jwt

from .config import get_config
from .db import tx
from .errors import AppError

BAD_LOGIN = AppError(401, "bad_credentials", "That email and password do not match.")
SIGN_IN_AGAIN = AppError(401, "session_expired", "Your session has ended. Sign in again.")


class LocalAuth:
    """Development provider. Stores users in the same auth.users table shape Supabase uses."""
    can_reset = False
    TTL = 3600

    def _hash(self, password: str) -> bytes:  # pre-hash: bcrypt ignores everything after 72 bytes
        return hashlib.sha256(password.encode()).hexdigest().encode()

    async def _session(self, conn, uid):
        now = datetime.now(timezone.utc)
        refresh = secrets.token_urlsafe(48)
        await conn.execute("insert into auth.local_refresh_tokens(token_hash,user_id,expires_at) values($1,$2,$3)",
                           hashlib.sha256(refresh.encode()).hexdigest(), uid, now + timedelta(days=30))
        access = jwt.encode({"sub": str(uid), "aud": "authenticated", "iat": now, "exp": now + timedelta(seconds=self.TTL)}, get_config().app_secret, "HS256")
        return {"access_token": access, "refresh_token": refresh, "expires_in": self.TTL}

    async def signup(self, email, password, meta):
        hashed = (await asyncio.to_thread(bcrypt.hashpw, self._hash(password), bcrypt.gensalt(12))).decode()
        async with tx() as conn:
            if await conn.fetchval("select 1 from auth.users where email=$1", email):
                raise AppError(409, "email_taken", "An account with this email already exists. Sign in instead.")
            uid = await conn.fetchval("insert into auth.users(email,encrypted_password,raw_user_meta_data) values($1,$2,$3) returning id", email, hashed, meta)
            return await self._session(conn, uid)

    async def login(self, email, password):
        async with tx() as conn:
            row = await conn.fetchrow("select id,encrypted_password from auth.users where email=$1", email)
        # Same work whether or not the account exists, so timing does not reveal it.
        stored = row["encrypted_password"].encode() if row else b"$2b$12$C6UzMDM.H6dfI/f/IKcEeO7ZBnW2dV0N6lKZ0dN5r5vC1oGk9y2dS"
        ok = await asyncio.to_thread(bcrypt.checkpw, self._hash(password), stored)
        if not (row and ok):
            raise BAD_LOGIN
        async with tx() as conn:
            return await self._session(conn, row["id"])

    async def refresh(self, token):
        async with tx() as conn:  # rotation: each refresh token works once
            uid = await conn.fetchval("delete from auth.local_refresh_tokens where token_hash=$1 and expires_at>now() returning user_id", hashlib.sha256(token.encode()).hexdigest())
            if not uid:
                raise SIGN_IN_AGAIN
            return await self._session(conn, uid)

    async def logout(self, access, refresh):
        async with tx() as conn:
            await conn.execute("delete from auth.local_refresh_tokens where token_hash=$1", hashlib.sha256(refresh.encode()).hexdigest())

    async def verify(self, token) -> dict:
        return jwt.decode(token, get_config().app_secret, ["HS256"], audience="authenticated")


class SupabaseAuth:
    can_reset = True

    def __init__(self):
        c = get_config()
        self.base = c.supabase_url.rstrip("/") + "/auth/v1"
        self.http = httpx.AsyncClient(timeout=15, headers={"apikey": c.supabase_anon_key})
        self.jwks = jwt.PyJWKClient(self.base + "/.well-known/jwks.json", cache_keys=True, lifespan=3600)

    async def _call(self, method, path, **kw):
        try:
            r = await self.http.request(method, self.base + path, **kw)
        except httpx.HTTPError:
            raise AppError(503, "auth_unavailable", "Sign-in is temporarily unavailable. Try again in a minute.")
        data = r.json() if r.content else {}
        if r.status_code < 400:
            return data
        code = data.get("error_code") or data.get("error") or ""
        if code in ("invalid_credentials", "invalid_grant"):
            raise BAD_LOGIN
        if code in ("refresh_token_not_found", "refresh_token_already_used", "session_not_found", "session_expired"):
            raise SIGN_IN_AGAIN
        if code == "email_not_confirmed":
            raise AppError(403, "email_not_confirmed", "Confirm your email first. We sent you a link.")
        if code == "user_already_exists":
            raise AppError(409, "email_taken", "An account with this email already exists. Sign in instead.")
        if r.status_code == 429:
            raise AppError(429, "slow_down", "Too many attempts. Wait a minute and try again.")
        raise AppError(400, "auth_failed", data.get("msg") or data.get("error_description") or "Sign-in failed.")

    def _shape(self, d):
        if not d.get("access_token"):
            return {"confirmation_required": True}
        return {k: d[k] for k in ("access_token", "refresh_token", "expires_in")}

    async def signup(self, email, password, meta):
        return self._shape(await self._call("POST", "/signup", params={"redirect_to": get_config().app_url + "/login"}, json={"email": email, "password": password, "data": meta}))

    async def login(self, email, password):
        return self._shape(await self._call("POST", "/token", params={"grant_type": "password"}, json={"email": email, "password": password}))

    async def refresh(self, token):
        return self._shape(await self._call("POST", "/token", params={"grant_type": "refresh_token"}, json={"refresh_token": token}))

    async def logout(self, access, refresh):
        await self._call("POST", "/logout", params={"scope": "local"}, headers={"Authorization": f"Bearer {access}"})

    async def recover(self, email):
        await self._call("POST", "/recover", params={"redirect_to": get_config().app_url + "/reset-password"}, json={"email": email})

    async def set_password(self, access, password):
        await self._call("PUT", "/user", headers={"Authorization": f"Bearer {access}"}, json={"password": password})

    async def verify(self, token) -> dict:
        key = await asyncio.to_thread(self.jwks.get_signing_key_from_jwt, token)
        return jwt.decode(token, key.key, ["ES256", "RS256"], audience="authenticated", issuer=self.base)


_provider = None


def provider():
    global _provider
    if _provider is None:
        _provider = SupabaseAuth() if get_config().auth_provider == "supabase" else LocalAuth()
    return _provider
