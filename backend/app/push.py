"""Phone notifications through the browser's own push service (Web Push: RFC 8030, 8291 and 8292).

No outside account is needed. The server's signing key is derived from APP_SECRET, and every message is encrypted for one
browser, so the push service in between cannot read it.
"""
import asyncio
import base64
import json
import logging
import os
import time
from email.utils import parseaddr
from functools import lru_cache
from urllib.parse import urlsplit

import httpx
import jwt
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from . import db
from .config import get_config
from .errors import AppError

log = logging.getLogger("campus.push")
CURVE = ec.SECP256R1()
ORDER = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
# The server posts to addresses that browsers hand in, so only the real push services are allowed.
SERVICES = ("fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com")
MAX_DEVICES, MAX_ATTEMPTS, MAX_SLEEP = 10, 6, 6 * 3600
transport = None  # tests put a fake push service here


def b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _point(key) -> bytes:
    return key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)


def _hkdf(salt, secret: bytes, info: bytes, length: int) -> bytes:
    return HKDF(hashes.SHA256(), length, salt, info).derive(secret)


@lru_cache
def _signing_key():
    seed = _hkdf(None, get_config().app_secret.encode(), b"campus web push", 48)
    return ec.derive_private_key(int.from_bytes(seed, "big") % (ORDER - 1) + 1, CURVE)


@lru_cache
def public_key() -> str:
    return b64(_point(_signing_key()))


def encrypt(message: bytes, p256dh: str, auth: str, sender=None, salt: bytes | None = None) -> bytes:
    theirs, sender, salt = unb64(p256dh), sender or ec.generate_private_key(CURVE), salt or os.urandom(16)
    shared = sender.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(CURVE, theirs))
    ours = _point(sender)
    secret = _hkdf(unb64(auth), shared, b"WebPush: info\0" + theirs + ours, 32)
    key, nonce = _hkdf(salt, secret, b"Content-Encoding: aes128gcm\0", 16), _hkdf(salt, secret, b"Content-Encoding: nonce\0", 12)
    return salt + (4096).to_bytes(4, "big") + bytes([len(ours)]) + ours + AESGCM(key).encrypt(nonce, message + b"\x02", None)


def _authorization(endpoint: str) -> str:
    u, cfg = urlsplit(endpoint), get_config()
    contact = parseaddr(cfg.mail_from)[1] or "no-reply@example.com"
    token = jwt.encode({"aud": f"{u.scheme}://{u.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": f"mailto:{contact}"}, _signing_key(), "ES256")
    return f"vapid t={token}, k={public_key()}"


def _check(endpoint: str, p256dh: str, auth: str):
    try:
        u = urlsplit(endpoint)
        host = u.hostname or ""
        ok = u.scheme == "https" and u.port in (None, 443) and not u.username and any(host == s or host.endswith("." + s) for s in SERVICES)
        ec.EllipticCurvePublicKey.from_encoded_point(CURVE, unb64(p256dh))
        ok = ok and len(unb64(auth)) == 16
    except ValueError:
        ok = False
    if not ok:
        raise AppError(422, "push_unsupported", "This browser's notification service is not supported.")


async def register(conn, user_id, endpoint: str, p256dh: str, auth: str, new_jobs: bool | None) -> bool:
    """Add or refresh this browser. A shared browser belongs to whoever is signed in now."""
    _check(endpoint, p256dh, auth)
    on = await conn.fetchval("""insert into private.push_devices as d (user_id,endpoint,p256dh,auth,new_jobs) values($1,$2,$3,$4,coalesce($5,true))
        on conflict (endpoint) do update set user_id=$1, p256dh=$3, auth=$4, new_jobs=coalesce($5, d.user_id<>$1 or d.new_jobs) returning new_jobs""", user_id, endpoint, p256dh, auth, new_jobs)
    # Whatever is still queued for the last person must not reach this one.
    await conn.execute("delete from private.push_outbox o using private.push_devices d where d.id=o.device_id and d.endpoint=$1 and o.payload->>'to' is distinct from $2", endpoint, str(user_id))
    await conn.execute("delete from private.push_devices where id in (select id from private.push_devices where user_id=$1 order by endpoint=$2 desc, created_at desc offset $3)", user_id, endpoint, MAX_DEVICES)
    return on


async def forget(conn, user_id, endpoint: str | None = None):
    await conn.execute("delete from private.push_devices where user_id=$1 and ($2::text is null or endpoint=$2)", user_id, endpoint)


async def enqueue(conn, user_ids: list, title: str, body: str, link: str | None, *, tag: str, seconds: int = 24 * 3600, high: bool = False, jobs: bool = False, endpoint: str | None = None) -> int:
    """Queue a message for every device these people have. A newer message with the same tag replaces the older one on screen."""
    message = {"title": title, "body": body[:240], "link": link or "/app", "tag": tag}
    return len(await conn.fetch("""insert into private.push_outbox(device_id,payload,urgency,expires_at)
        select d.id, $2::jsonb || jsonb_build_object('to', d.user_id), $3, now() + make_interval(secs => $4) from private.push_devices d join users u on u.id=d.user_id
        where d.user_id = any($1::uuid[]) and not u.is_suspended and (d.new_jobs or not $5) and ($6::text is null or d.endpoint=$6) returning 1""",
        list(user_ids), message, "high" if high else "normal", seconds, jobs, endpoint))


async def _post(client, r) -> str:
    """Returns sent, gone (the browser unsubscribed), refused, or later."""
    try:
        res = await client.post(r["endpoint"], content=encrypt(json.dumps(r["payload"], ensure_ascii=False).encode(), r["p256dh"], r["auth"]), headers={
            "Authorization": _authorization(r["endpoint"]), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", "TTL": str(max(0, int(r["ttl"]))), "Urgency": r["urgency"]})
    except httpx.HTTPError as e:
        log.warning("push service unreachable: %s", type(e).__name__)
        return "later"
    if res.is_success:
        return "sent"
    if res.status_code in (404, 410):
        return "gone"
    log.warning("push service %s answered %s", urlsplit(r["endpoint"]).hostname, res.status_code)
    return "later" if res.status_code == 429 or res.status_code >= 500 else "refused"


async def flush() -> float | None:
    """Send what is due. Returns the seconds until the next retry, or None when the queue is empty."""
    async with httpx.AsyncClient(timeout=10, follow_redirects=False, transport=transport) as client:
        while True:
            async with db.tx() as conn:  # taking a row moves its next try, so another server or a crash cannot send it twice at once
                await conn.execute("delete from private.push_outbox where expires_at <= now() or attempts >= $1", MAX_ATTEMPTS)
                rows = await conn.fetch("""with due as (select id from private.push_outbox where next_at <= now() order by id limit 40 for update skip locked)
                    update private.push_outbox o set attempts=attempts+1, next_at=now() + make_interval(secs => 20 * power(3, attempts)) from due, private.push_devices d
                    where o.id=due.id and d.id=o.device_id returning o.id, o.payload, o.urgency, extract(epoch from o.expires_at-now())::float8 ttl, d.id device_id, d.endpoint, d.p256dh, d.auth""")
                if not rows:
                    left = await conn.fetchval("select extract(epoch from min(next_at)-now())::float8 from private.push_outbox")
                    return None if left is None else max(1.0, left)
            results = await asyncio.gather(*(_post(client, r) for r in rows), return_exceptions=True)
            async with db.tx() as conn:
                for r, x in zip(rows, results):
                    if isinstance(x, BaseException):
                        log.error("push message %s could not be built", r["id"], exc_info=x)
                await conn.execute("delete from private.push_outbox where id = any($1::bigint[])", [r["id"] for r, x in zip(rows, results) if x != "later"])
                await conn.execute("delete from private.push_devices where id = any($1::uuid[])", [r["device_id"] for r, x in zip(rows, results) if x == "gone"])


_changed = asyncio.Event()


def poke():
    """Something was committed, so there may be a message to send."""
    _changed.set()


async def run():
    while True:
        _changed.clear()
        try:
            wait = await flush()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("sending notifications failed")
            wait = 30.0
        try:
            await asyncio.wait_for(_changed.wait(), MAX_SLEEP if wait is None else min(wait, MAX_SLEEP))
        except asyncio.TimeoutError:
            pass
