"""Walking graph over the real campus geometry."""
import heapq
import math
import time
from dataclasses import dataclass

from .errors import AppError

ORIGIN = (90.44965, 23.79870)
METRES = (101880, 110750)
WALK_MPS = 1.2
SECONDS_PER_FLOOR = 22
ROOM_ALLOWANCE_M = 18  # corridor walk from the wing's stair to a room


@dataclass
class Graph:
    nodes: dict
    adj: dict
    loaded: float

    def path(self, a: str, b: str) -> tuple[float, list[str]]:
        if a == b:
            return 0.0, [a]
        best, prev, queue = {a: 0.0}, {}, [(0.0, a)]
        while queue:
            d, n = heapq.heappop(queue)
            if n == b:
                out = [b]
                while out[-1] != a:
                    out.append(prev[out[-1]])
                return d, out[::-1]
            if d > best[n]:
                continue
            for m, w in self.adj.get(n, ()):
                if d + w < best.get(m, math.inf):
                    best[m], prev[m] = d + w, n
                    heapq.heappush(queue, (d + w, m))
        raise AppError(422, "no_route", "There is no open walking route between those points right now.")

    def distances(self, a: str) -> dict[str, float]:
        best, queue = {a: 0.0}, [(0.0, a)]
        while queue:
            d, n = heapq.heappop(queue)
            if d > best[n]:
                continue
            for m, w in self.adj.get(n, ()):
                if d + w < best.get(m, math.inf):
                    best[m] = d + w
                    heapq.heappush(queue, (d + w, m))
        return best

    def nearest(self, x, y):
        return min(self.nodes, key=lambda n: math.dist(self.nodes[n], (x, y)))


_graph: Graph | None = None


async def graph(conn) -> Graph:
    global _graph
    if _graph is None or time.monotonic() - _graph.loaded > 30:
        nodes = {r["id"]: (r["x"], r["y"]) for r in await conn.fetch("select id,x,y from campus_nodes")}
        adj = {}
        for r in await conn.fetch("select a,b,length_m from campus_edges where is_open"):
            adj.setdefault(r["a"], []).append((r["b"], r["length_m"]))
            adj.setdefault(r["b"], []).append((r["a"], r["length_m"]))
        _graph = Graph(nodes, adj, time.monotonic())
    return _graph


def invalidate():
    global _graph
    _graph = None


def to_xy(lat, lng):
    return (lng - ORIGIN[0]) * METRES[0], (lat - ORIGIN[1]) * METRES[1]


def on_campus(x, y):
    return -140 <= x <= 140 and -210 <= y <= 215


async def location(conn, loc_id: int, floor: int):
    r = await conn.fetchrow("""select l.*, z.is_active zone_active, z.name zone_name, b.floor_min, b.floor_max from delivery_locations l
        join campus_zones z on z.id=l.zone_id left join campus_buildings b on b.id=l.building_id where l.id=$1""", loc_id)
    if not r or not r["is_active"] or not r["zone_active"]:
        raise AppError(422, "location_unavailable", "That location is not available for deliveries right now.")
    lo, hi = (r["fixed_floor"],) * 2 if r["fixed_floor"] is not None else (r["floor_min"] or 0, r["floor_max"] or 0)
    if not lo <= floor <= hi:
        raise AppError(422, "bad_floor", f"{r['name']} has floors {lo} to {hi}.")
    return r


async def measure(conn, a, floor_a, b, floor_b) -> dict:
    g = await graph(conn)
    metres, path = g.path(a["node_id"], b["node_id"])
    same_building = a["building_id"] is not None and a["building_id"] == b["building_id"]
    floors = abs(floor_a - floor_b) if same_building else abs(floor_a) + abs(floor_b)
    metres += sum(ROOM_ALLOWANCE_M for l in (a, b) if l["building_id"])
    seconds = metres / WALK_MPS + floors * SECONDS_PER_FLOOR
    return {"distance_m": round(metres), "floors": floors, "walk_seconds": round(seconds),
            "path": [{"id": n, "x": g.nodes[n][0], "y": g.nodes[n][1]} for n in path]}


async def location_raw(conn, loc_id):
    return await conn.fetchrow("select * from delivery_locations where id=$1", loc_id)


async def path_between(conn, a, b) -> list[dict]:
    """For drawing an existing job. Falls back to a straight line if a path was closed after booking."""
    g = await graph(conn)
    try:
        _, ids = g.path(a, b)
    except AppError:
        ids = [a, b]
    return [{"id": n, "x": g.nodes[n][0], "y": g.nodes[n][1]} for n in ids]
