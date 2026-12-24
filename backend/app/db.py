import json
import ssl
from contextlib import asynccontextmanager
from urllib.parse import parse_qsl, urlsplit

import asyncpg

from .config import get_config

pool: asyncpg.Pool | None = None


async def init_connection(conn):
    for t in ("json", "jsonb"):
        await conn.set_type_codec(t, encoder=json.dumps, decoder=json.loads, schema="pg_catalog")


def tls(url):
    """Encrypt and check the certificate for any database that is not on this computer. In the URL, sslmode=disable
    turns that off for a private network, and sslrootcert=<file> trusts a provider's own certificate authority."""
    u = urlsplit(url)
    q = dict(parse_qsl(u.query))
    if u.hostname in ("127.0.0.1", "localhost", "::1", None) or q.get("sslmode") == "disable":
        return False
    return ssl.create_default_context(cafile=q.get("sslrootcert"))


async def open_pool():
    global pool
    url = get_config().database_url
    # An open connection keeps a serverless database awake, even an idle one, so the minimum must be 0:
    # asyncpg never closes the last min_size connections.
    pool = await asyncpg.create_pool(url, ssl=tls(url), min_size=0, max_size=20, max_inactive_connection_lifetime=120, init=init_connection, command_timeout=30)
    await pool.fetchval("select 1")  # fail at startup, not on the first request


async def close_pool():
    if pool:
        await pool.close()


@asynccontextmanager
async def tx():
    async with pool.acquire() as conn, conn.transaction():
        yield conn


async def get_conn():
    """FastAPI dependency: one transaction per request, committed only if the handler succeeds."""
    async with tx() as conn:
        yield conn
