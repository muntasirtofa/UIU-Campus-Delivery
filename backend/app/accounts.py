"""Accounts, sessions and emailed codes. Everything lives in the accounts schema, so any PostgreSQL host will do."""
import asyncio
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from uuid import UUID

import asyncpg
import bcrypt
import jwt

from . import mail
from .config import get_config
from .db import tx
from .errors import AppError

ACCESS_SECONDS = 900  # short, because a password reset ends the session and the access token should follow soon after
SESSION_DAYS = 30
CODE_MINUTES, CODE_ATTEMPTS, RESEND_SECONDS, CODE_SENDS, CODES_PER_HOUR = 10, 5, 45, 5, 6
BAD_LOGIN = AppError(401, "bad_credentials", "That email and password do not match.")
BAD_CODE = AppError(422, "bad_code", "That code is not right. Check the newest email we sent you.")
DEAD_CODE = AppError(410, "code_expired", "That code has expired. Ask for a new one.")
TAKEN = AppError(409, "email_taken", "An account with this email already exists. Sign in instead.")
DUMMY_HASH = "$2b$12$C6UzMDM.H6dfI/f/IKcEeO7ZBnW2dV0N6lKZ0dN5r5vC1oGk9y2dS"

_digest = lambda s: hashlib.sha256(s.encode()).hexdigest()


def verify(token) -> dict:
    return jwt.decode(token, get_config().app_secret, ["HS256"], audience="campus-delivery", options={"require": ["exp", "sub"]})


async def _hash(password: str) -> str:  # digest first: bcrypt ignores everything after 72 bytes
    return (await asyncio.to_thread(bcrypt.hashpw, _digest(password).encode(), bcrypt.gensalt(12))).decode()


async def _session(conn, uid):
    refresh, now = secrets.token_urlsafe(48), datetime.now(timezone.utc)
    await conn.execute("insert into accounts.sessions(token_hash,user_id,expires_at) values($1,$2,$3)", _digest(refresh), uid, now + timedelta(days=SESSION_DAYS))
    access = jwt.encode({"sub": str(uid), "aud": "campus-delivery", "iat": now, "exp": now + timedelta(seconds=ACCESS_SECONDS)}, get_config().app_secret, "HS256")
    return {"access_token": access, "refresh_token": refresh, "expires_in": ACCESS_SECONDS}


async def _create(conn, email, password_hash, name, phone):
    uid = await conn.fetchval("insert into accounts.logins(email,password_hash) values($1,$2) on conflict (email) do nothing returning id", email, password_hash)
    if not uid:
        raise TAKEN
    try:
        async with conn.transaction():
            await conn.execute("select create_profile($1,$2,$3,$4)", uid, email, name, phone)
    except asyncpg.CheckViolationError as e:
        if e.constraint_name != "campus_email_only":
            raise
        raise AppError(422, "email_domain", "Only university email addresses can use Campus Delivery.")
    return await _session(conn, uid)


# Emailed codes ---------------------------------------------------------------

def _code_hash(ticket, code):
    return hmac.new(get_config().app_secret.encode(), f"email:{ticket}:{code}".encode(), hashlib.sha256).hexdigest()


async def _send(purpose, email, code):
    title = "Confirm your email" if purpose == "signup" else "Reset your password"
    await mail.send(email, f"{code} is your Campus Delivery code", f"{title}\n\nYour code is {code}\n\nIt works for {CODE_MINUTES} minutes. Never share it: nobody from Campus Delivery will ask for it.\nIf this was not you, ignore this email and nothing will change.\n")


async def _ticket(conn, email, purpose, details):
    await conn.execute("select pg_advisory_xact_lock(hashtextextended('email_codes:'||$1,0))", email)  # count and insert as one step
    await conn.execute("delete from accounts.email_codes where created_at < now()-interval '1 day'")
    if await conn.fetchval("select count(*) from accounts.email_codes where email=$1 and created_at > now()-interval '1 hour'", email) >= CODES_PER_HOUR:
        raise AppError(429, "slow_down", "Too many codes were sent to this address. Try again in an hour.")
    ticket, code = UUID(bytes=secrets.token_bytes(16)), f"{secrets.randbelow(1_000_000):06d}"
    await conn.execute("insert into accounts.email_codes(id,email,purpose,code_hash,expires_at,details) values($1,$2,$3,$4,now()+make_interval(mins=>$5),$6)", ticket, email, purpose, _code_hash(ticket, code), CODE_MINUTES, details)
    return ticket, code


async def _use_code(ticket: UUID, purpose: str, code: str, then):
    """Check a code and act on it in one transaction. A wrong guess is counted even though the request fails."""
    async with tx() as conn:
        row = await conn.fetchrow("select * from accounts.email_codes where id=$1 and purpose=$2 for update", ticket, purpose)
        if not row or row["expires_at"] <= datetime.now(timezone.utc) or row["attempts"] >= CODE_ATTEMPTS:
            raise DEAD_CODE
        if hmac.compare_digest(row["code_hash"], _code_hash(ticket, code)):
            await conn.execute("delete from accounts.email_codes where id=$1", ticket)
            return await then(conn, row)
        await conn.execute("update accounts.email_codes set attempts=attempts+1 where id=$1", ticket)
    raise BAD_CODE


async def resend(ticket: UUID):
    async with tx() as conn:
        row = await conn.fetchrow("select *, sent_at > now()-make_interval(secs=>$2) too_soon from accounts.email_codes where id=$1 for update", ticket, RESEND_SECONDS)
        if not row:
            raise DEAD_CODE
        if row["too_soon"] or row["sends"] >= CODE_SENDS:
            raise AppError(429, "slow_down", "Wait a little before asking for another code.")
        code = f"{secrets.randbelow(1_000_000):06d}"
        await conn.execute("update accounts.email_codes set code_hash=$2, attempts=0, sends=sends+1, sent_at=now(), expires_at=now()+make_interval(mins=>$3) where id=$1", ticket, _code_hash(ticket, code), CODE_MINUTES)
        exists = row["purpose"] == "signup" or await conn.fetchval("select 1 from accounts.logins where email=$1", row["email"])
    if exists:
        await _send(row["purpose"], row["email"], code)


# What the routes call --------------------------------------------------------

async def signup(email, password, name, phone) -> dict:
    """A session straight away when no mail server is set (development only), otherwise a ticket to confirm with a code."""
    hashed = await _hash(password)
    async with tx() as conn:
        if await conn.fetchval("select 1 from accounts.logins where email=$1", email):
            raise TAKEN
        if not mail.enabled():
            return await _create(conn, email, hashed, name, phone)
        ticket, code = await _ticket(conn, email, "signup", {"password_hash": hashed, "full_name": name, "phone": phone})
    await _send("signup", email, code)
    return {"ticket": str(ticket)}


async def confirm(ticket: UUID, code: str) -> dict:
    return await _use_code(ticket, "signup", code, lambda conn, r: _create(conn, r["email"], r["details"]["password_hash"], r["details"]["full_name"], r["details"]["phone"]))


async def forgot(email) -> tuple[str, object]:
    """Same answer whether or not the account exists. The caller sends the email after replying, so timing says nothing either."""
    async with tx() as conn:
        exists = await conn.fetchval("select 1 from accounts.logins where email=$1", email)
        ticket, code = await _ticket(conn, email, "reset", {})
    return str(ticket), (lambda: _send("reset", email, code)) if exists else None


async def reset(ticket: UUID, code: str, password: str):
    hashed = await _hash(password)

    async def apply(conn, row):
        uid = await conn.fetchval("update accounts.logins set password_hash=$2 where email=$1 returning id", row["email"], hashed)
        if uid:
            await conn.execute("delete from accounts.sessions where user_id=$1", uid)
            await conn.execute("delete from private.push_devices where user_id=$1", uid)
    await _use_code(ticket, "reset", code, apply)


async def login(email, password):
    async with tx() as conn:
        row = await conn.fetchrow("select id,password_hash from accounts.logins where email=$1", email)
    # Same work whether or not the account exists, so timing does not reveal it.
    ok = await asyncio.to_thread(bcrypt.checkpw, _digest(password).encode(), (row["password_hash"] if row else DUMMY_HASH).encode())
    if not (row and ok):
        raise BAD_LOGIN
    async with tx() as conn:
        # Checked again under the lock: a reset that finished meanwhile must win.
        if not await conn.fetchval("select 1 from accounts.logins where id=$1 and password_hash=$2 for share", row["id"], row["password_hash"]):
            raise BAD_LOGIN
        return await _session(conn, row["id"])


async def refresh(token):
    async with tx() as conn:  # rotation: each refresh token works once
        uid = await conn.fetchval("delete from accounts.sessions where token_hash=$1 and expires_at>now() returning user_id", _digest(token))
        if not uid:
            raise AppError(401, "session_expired", "Your session has ended. Sign in again.")
        return await _session(conn, uid)


async def logout(token):
    async with tx() as conn:
        await conn.execute("delete from accounts.sessions where token_hash=$1 or expires_at<now()", _digest(token))
