"""Realtime: services emit inside their transaction, PostgreSQL delivers on commit, the hub fans out to sockets."""
import asyncio
import json
import logging
from collections import defaultdict

import asyncpg
from fastapi import WebSocket

from .config import get_config
from .db import tls

log = logging.getLogger("campus.events")
CHANNEL = "campus_events"


async def emit(conn, channels: list[str], kind: str, data: dict | None = None):
    await conn.execute("select pg_notify($1,$2)", CHANNEL, json.dumps({"to": sorted(set(channels)), "type": kind, "data": data or {}}, default=str))


class Hub:
    KEEPALIVE = 45  # seconds between checks of the listening connection

    def __init__(self):
        self.channels: dict[str, set[WebSocket]] = defaultdict(set)
        self.wanted, self.live = asyncio.Event(), asyncio.Event()

    def join(self, ws: WebSocket, channels: list[str]):
        for c in channels:
            self.channels[c].add(ws)
        self.wanted.set()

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

    async def listening(self):
        """Wait until events reach this process, so a client told "ready" misses nothing after that."""
        await asyncio.wait_for(self.live.wait(), 15)

    async def run(self):
        """Hold a LISTEN connection while anyone is connected, and none otherwise, so an idle database can sleep."""
        was_live = False
        while True:
            conn, lost = None, asyncio.Event()
            try:
                await self.wanted.wait()
                url = get_config().database_url
                conn = await asyncpg.connect(url, ssl=tls(url), timeout=20, server_settings={"application_name": "campus-events"})
                conn.add_termination_listener(lambda _, lost=lost: lost.set())
                await conn.add_listener(CHANNEL, self.dispatch)
                self.live.set()
                if was_live:  # clients may have missed events, so ask them to refetch
                    for ws in {w for s in self.channels.values() for w in s}:
                        await self._send(ws, '{"type":"resync","data":{}}')
                was_live = True
                while self.channels:
                    try:
                        await asyncio.wait_for(lost.wait(), self.KEEPALIVE)
                        raise ConnectionError("closed by the server")
                    except asyncio.TimeoutError:
                        await conn.execute("select 1", timeout=15)
                self.live.clear()
                self.wanted.clear()
                was_live = False
            except asyncio.CancelledError:
                raise
            except Exception as e:
                self.live.clear()
                log.warning("event listener lost its connection, retrying: %s", e)
                await asyncio.sleep(2)
            finally:
                if conn and not conn.is_closed():
                    conn.terminate()


hub = Hub()
