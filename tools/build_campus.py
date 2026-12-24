"""Builds the campus seed migration and the frontend geometry from one OpenStreetMap extract.

Run: python tools/build_campus.py
Map data (c) OpenStreetMap contributors, ODbL. Coordinates are metres east/north of ORIGIN.
Outdoor geometry is surveyed OSM data. Indoor nodes and wing names are schematic: admins confirm
them in the campus editor, which is why `position_verified` starts false for anything indoors.
"""
import json, math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORIGIN = (90.44965, 23.79870)
MX, MY = 101880, 110750  # metres per degree at this latitude
osm = json.loads((Path(__file__).parent / "osm-extract.json").read_text(encoding="utf8"))
pt = {e["id"]: (round((e["lon"] - ORIGIN[0]) * MX, 1), round((e["lat"] - ORIGIN[1]) * MY, 1)) for e in osm["elements"] if e["type"] == "node"}
ways = {e["id"]: e for e in osm["elements"] if e["type"] == "way"}
line = lambda i: [pt[n] for n in ways[i]["nodes"] if n in pt]

MAIN, BOUNDARY, FIELD, FOUNTAIN, BUS, MOSQUE = 499850413, 612500109, 612500110, 499850416, 499850417, 1221677696

nodes = {  # id: (x, y, indoor)
    "madani-rd": (-91.7, 173.9, 0), "road-n": (-84.6, 133.9, 0), "road-field": (-74.4, 81.1, 0), "field-gate": (-71.7, 74.6, 0),
    "road-mid": (-52.2, -32.6, 0), "road-w": (-45.0, -62.1, 0), "west-gate": (-39.8, -61.1, 0), "loop-1": (-31.0, -67.6, 0),
    "west-door": (-27.6, -87.0, 0), "loop-2": (-21.1, -113.2, 0), "loop-3": (-14.3, -141.8, 0), "loop-4": (4.0, -150.6, 0),
    "main-gate": (5.4, -161.1, 0), "entrance-rd-w": (-20.0, -174.7, 0), "entrance-rd-1": (6.6, -167.0, 0), "bus-stop": (42.5, -163.0, 0),
    "entrance-rd-e": (61.6, -152.2, 0), "loop-6": (52.1, -138.6, 0), "loop-5": (28.0, -142.6, 0),
    "terrace-w": (-31.0, -53.0, 0), "terrace-c": (6.0, -48.0, 0), "terrace-e": (28.0, -44.5, 0),
    "field-s": (4.0, -34.0, 0), "field-c": (-14.0, 62.0, 0), "field-w": (-55.0, 60.0, 0),
    "court-w": (2.0, -88.0, 0), "court-e": (34.0, -74.0, 0),
    "lobby": (24.0, -128.0, 1), "hall-w": (-9.0, -116.0, 1), "hall-c": (18.0, -108.0, 1), "hall-e": (52.0, -103.0, 1),
    "wing-w": (-14.0, -80.0, 1), "wing-c": (18.0, -80.0, 1), "wing-e": (53.0, -72.0, 1),
}
edges = """madani-rd road-n|road-n road-field|road-field field-gate|road-field road-mid|road-mid road-w|road-w west-gate|west-gate loop-1
loop-1 west-door|west-door loop-2|loop-2 loop-3|loop-3 loop-4|loop-4 main-gate|main-gate entrance-rd-1|entrance-rd-1 entrance-rd-w|entrance-rd-1 bus-stop
bus-stop entrance-rd-e|entrance-rd-e loop-6|loop-6 loop-5|loop-5 loop-4|entrance-rd-w road-w|loop-1 terrace-w|terrace-w terrace-c|terrace-c terrace-e
terrace-w field-s|terrace-c field-s|field-s field-c|field-c field-w|field-w field-gate|terrace-c court-w|terrace-e court-e
court-w hall-c|court-e hall-e|lobby loop-5|lobby hall-c|hall-c hall-w|hall-c hall-e|hall-w loop-2|hall-w wing-w|wing-w west-door|hall-c wing-c|hall-e wing-e""".replace("\n", "|").split("|")

zones = [("south", "South entrance"), ("academic", "Academic building"), ("courts", "Courtyards and terrace"), ("field", "Field and west side")]
FLOOR_MAX = 11  # twelve storeys (ground + 11), counted on photographs of the north elevation
locations = [  # code, name, kind, zone, in_building, node, fixed_floor, verified
    ("MAIN-GATE", "Main gate", "gate", "south", 0, "main-gate", 0, 1), ("BUS-STOP", "Bus stop", "transport", "south", 0, "bus-stop", 0, 1),
    ("FOUNTAIN", "Fountain drop-off", "outdoor", "south", 0, "loop-5", 0, 1), ("WEST-GATE", "West gate", "gate", "field", 0, "west-gate", 0, 1),
    ("FIELD-GATE", "Field gate", "gate", "field", 0, "field-gate", 0, 1), ("FIELD", "Playing field, south side", "outdoor", "field", 0, "field-s", 0, 1),
    ("COURT-W", "West courtyard", "outdoor", "courts", 0, "court-w", 0, 1), ("COURT-E", "East courtyard", "outdoor", "courts", 0, "court-e", 0, 1),
    ("LOBBY", "Main lobby", "office", "academic", 1, "lobby", 0, 0), ("SOUTH-BLOCK", "South block", "wing", "academic", 1, "hall-c", None, 0),
    ("WEST-WING", "West wing", "wing", "academic", 1, "wing-w", None, 0), ("CENTRAL-WING", "Central wing", "wing", "academic", 1, "wing-c", None, 0),
    ("EAST-WING", "East wing", "wing", "academic", 1, "wing-e", None, 0),
    # Positions confirmed by a UIU student.
    ("LIBRARY", "Library", "library", "academic", 1, "hall-w", None, 1), ("CAFETERIA", "Cafeteria", "food", "academic", 1, "hall-e", 0, 1),
]
achievements = [
    ("first-run", "First run", "Complete your first delivery", "footprints", "completed", 1, 0),
    ("ten-down", "Ten down", "Complete 10 deliveries", "package-check", "completed", 10, 2000),
    ("half-century", "Half century", "Complete 50 deliveries", "medal", "completed", 50, 10000),
    ("campus-legend", "Campus legend", "Complete 200 deliveries", "trophy", "completed", 200, 40000),
    ("five-star-five", "Five-star five", "Earn five 5-star ratings", "star", "five_star", 5, 1500),
    ("clockwork", "Clockwork", "10 on-time deliveries in a row", "timer", "on_time_streak", 10, 3000),
    ("express-lane", "Express lane", "Complete 10 express or urgent jobs", "zap", "express", 10, 2500),
    ("connector", "Connector", "Bring in 3 active partners", "users", "referrals", 3, 3000),
    ("marathon", "Marathon", "Walk 42 km on deliveries", "route", "distance_km", 42, 15000),
]

q = lambda s: "null" if s is None else ("'" + s.replace("'", "''") + "'" if isinstance(s, str) else str(s))
b = lambda v: "true" if v else "false"
out = ["-- GENERATED by tools/build_campus.py. Reference data every environment needs.",
       "-- Outdoor geometry (c) OpenStreetMap contributors, ODbL 1.0.", "",
       "insert into delivery_wallets (kind) values ('sys_escrow'),('sys_revenue'),('sys_promotions'),('sys_cash'),('sys_payouts');", "",
       "insert into platform_settings (key, value) values ('access', '{\"allowed_email_domains\": [\"uiu.ac.bd\"]}');", "",
       "insert into achievements (code,name,description,icon,metric,threshold,reward,sort) values"]
out.append(",\n".join(f"  ({','.join(map(q, a))},{i})" for i, a in enumerate(achievements)) + ";")
out += ["", "insert into campus_zones (code,name) values " + ", ".join(f"({q(c)},{q(n)})" for c, n in zones) + ";",
        f"insert into campus_buildings (code,name,footprint,floor_min,floor_max) values ('ACADEMIC','Academic building','{json.dumps(line(MAIN)[:-1])}',0,{FLOOR_MAX});", "",
        "insert into campus_nodes (id,x,y,is_indoor) values"]
out.append(",\n".join(f"  ({q(k)},{x},{y},{b(i)})" for k, (x, y, i) in nodes.items()) + ";")
rows = []
for e in edges:
    p, r = sorted(e.split())
    rows.append(f"  ({q(p)},{q(r)},{max(1, round(math.dist(nodes[p][:2], nodes[r][:2]), 1))})")
out += ["", "insert into campus_edges (a,b,length_m) values", ",\n".join(rows) + ";", "",
        "insert into delivery_locations (code,name,kind,zone_id,building_id,node_id,fixed_floor,position_verified) values"]
out.append(",\n".join(f"  ({q(c)},{q(n)},{q(k)},(select id from campus_zones where code={q(z)}),{'(select id from campus_buildings where code=' + q('ACADEMIC') + ')' if inb else 'null'},{q(nd)},{q(f)},{b(v)})" for c, n, k, z, inb, nd, f, v in locations) + ";")
(ROOT / "database/migrations/0004_reference_data.sql").write_text("\n".join(out) + "\n", encoding="utf8")

roads, context = [], []
for i, w in ways.items():
    t, p = w.get("tags") or {}, line(i)
    near = lambda q_: -185 < q_[0] < 175 and -235 < q_[1] < 235
    if len(p) < 2 or not any(map(near, p)): continue
    if "highway" in t and t["highway"] != "raceway":
        roads.append({"w": {"primary": 11, "secondary": 9, "tertiary": 6}.get(t["highway"], 4.5), "p": p, "name": t.get("name:en") or t.get("name")})
    elif "building" in t and i not in (MAIN,):
        context.append({"p": p[:-1], "mosque": i == MOSQUE})
geo = {"main": line(MAIN)[:-1], "boundary": line(BOUNDARY)[:-1], "field": line(FIELD)[:-1], "fountain": line(FOUNTAIN)[:-1], "bus": line(BUS)[:-1],
       "roads": roads, "context": context, "nodes": {k: v[:2] for k, v in nodes.items()}, "edges": [e.split() for e in edges]}
(ROOT / "frontend/src/data/campus.json").write_text(json.dumps(geo, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
used = {n for e in edges for n in e.split()}
assert used == set(nodes), used ^ set(nodes)
print(len(nodes), "nodes", len(edges), "edges", len(locations), "locations", len(roads), "roads", len(context), "context buildings")
