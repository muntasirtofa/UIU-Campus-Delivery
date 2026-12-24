import math
from datetime import datetime
from zoneinfo import ZoneInfo

from .. import campus
from ..errors import AppError
from ..settings_store import Pricing, load

DHAKA = ZoneInfo("Asia/Dhaka")
HANDLING_MINUTES = 4


async def quote(conn, *, pickup_id, pickup_floor, dropoff_id, dropoff_floor, size, priority, at: datetime | None = None) -> dict:
    p = await load(conn, Pricing)
    a = await campus.location(conn, pickup_id, pickup_floor)
    b = await campus.location(conn, dropoff_id, dropoff_floor)
    m = await campus.measure(conn, a, pickup_floor, b, dropoff_floor)

    lines = [("Base fee", p.base_fee)]
    lines.append((f"Walk, {m['distance_m']} m", round(p.per_100m * m["distance_m"] / 100)))
    lines.append((f"Stairs, {m['floors']} floor{'s' if m['floors'] != 1 else ''}", p.per_floor * m["floors"]))
    lines.append((f"{size.capitalize()} package", {"medium": p.size_medium, "large": p.size_large}.get(size, 0)))
    lines.append((f"{priority.capitalize()} priority", {"express": p.priority_express, "urgent": p.priority_urgent}.get(priority, 0)))
    subtotal = sum(v for _, v in lines)

    now = (at or datetime.now(DHAKA)).astimezone(DHAKA)
    clock = now.strftime("%H:%M")
    peak = max((w for w in p.peak_windows if now.weekday() in w.days and w.start <= clock < w.end), key=lambda w: w.multiplier, default=None)
    if peak:
        lines.append((peak.label, round(subtotal * (peak.multiplier - 1))))
    demand = 1.0
    if p.demand_enabled and at is None:  # demand is only knowable for immediate requests
        open_jobs = await conn.fetchval("select count(*) from delivery_requests where status='open'")
        online = await conn.fetchval("select count(*) from delivery_partners where is_online")
        pressure = open_jobs / max(online, 1)
        if open_jobs >= 3 and pressure > 1:
            demand = min(p.demand_max_multiplier, round(1 + (pressure - 1) * 0.1, 2))
            lines.append(("High demand", round(subtotal * (demand - 1))))

    raw = sum(v for _, v in lines)
    charge = max(100, math.ceil(raw / 100) * 100)  # whole taka
    if charge != raw:
        lines.append(("Rounding", charge - raw))
    # Partners are paid in whole taka, rounded in their favour.
    reward = min(charge, math.ceil(charge * (1 - p.commission_pct / 100) / 100) * 100)
    commission = charge - reward
    minutes = math.ceil(m["walk_seconds"] / 60) + HANDLING_MINUTES
    effort = m["distance_m"] / 200 + m["floors"] / 3 + {"medium": 0.7, "large": 1.6}.get(size, 0)
    return {"charge": charge, "commission": commission, "reward": reward,
            "distance_m": m["distance_m"], "floors": m["floors"], "eta_minutes": minutes, "path": m["path"],
            "difficulty": 1 if effort < 1.5 else 2 if effort < 3 else 3,
            "breakdown": [{"label": k, "amount": v} for k, v in lines if v]}


def check_value(p: Pricing, declared: int):
    if declared > p.max_declared_value:
        raise AppError(422, "value_too_high", f"Items worth more than ৳{p.max_declared_value // 100:,} cannot be sent.")
