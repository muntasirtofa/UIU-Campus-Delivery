"""Realtime: services emit inside their transaction, PostgreSQL delivers on commit, the hub fans out to sockets."""
import asyncio
import json
import logging
from collections import defaultdict

import asyncpg
from fastapi import WebSocket

from .config import get_config

log = logging.getLogger("campus.events")
CHANNEL = "campus_events"


async def emit(conn, channels: list[str], kind: str, data: dict | None = None):
    await conn.execute("select pg_notify($1,$2)", CHANNEL, json.dumps({"to": sorted(set(channels)), "type": kind, "data": data or {}}, default=str))


class Hub:
    def __init__(self):
        self.channels: dict[str, set[WebSocket]] = defaultdict(set)
        self.task: asyncio.Task | None = None

    def join(self, ws: WebSocket, channels: list[str]):
        for c in channels:
            self.channels[c].add(ws)

    def leave(self, ws: WebSocket):
        for c in list(self.channels):
            self.channels[c].discard(ws)
            if not self.channels[c]:
                del self.channels[c]

    async def _send(self, ws, text):
        try:
            await asyncio.wait_for(ws.send_text(text), 5)
        except Exception:
            self.leave(ws)

    async def _deliver(self, ws, text, reconnect):
        await self._send(ws, text)
        if reconnect:  # role or suspension changed: the client reconnects and gets the channels it may hear now
            self.leave(ws)
            try:
                await ws.close(4000)
            except Exception:
                pass

    def dispatch(self, _conn, _pid, _channel, payload):
        msg = json.loads(payload)
        targets = {ws for c in msg["to"] for ws in self.channels.get(c, ())}
        text = json.dumps({"type": msg["type"], "data": msg["data"]})
        for ws in targets:
            asyncio.get_running_loop().create_task(self._deliver(ws, text, msg["type"] == "account.changed"))

    async def run(self):
        while True:
            conn = None
            try:
                conn = await asyncpg.connect(get_config().database_url)
                await conn.add_listener(CHANNEL, self.dispatch)
                # After a reconnect clients may have missed events, so ask them to refetch.
                for ws in {w for s in self.channels.values() for w in s}:
                    await self._send(ws, '{"type":"resync","data":{}}')
                while True:
                    await asyncio.sleep(20)
                    await conn.execute("select 1")
            except asyncio.CancelledError:
                raise
            except Exception as e:
                log.warning("event listener lost its connection, retrying: %s", e)
                await asyncio.sleep(2)
            finally:
                if conn and not conn.is_closed():
                    conn.terminate()


hub = Hub()
