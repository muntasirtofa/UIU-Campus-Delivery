import json
from contextlib import asynccontextmanager

import asyncpg

from .config import get_config

pool: asyncpg.Pool | None = None


async def init_connection(conn):
    for t in ("json", "jsonb"):
        await conn.set_type_codec(t, encoder=json.dumps, decoder=json.loads, schema="pg_catalog")


async def open_pool():
    global pool
    pool = await asyncpg.create_pool(get_config().database_url, min_size=2, max_size=20, init=init_connection, command_timeout=30)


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
