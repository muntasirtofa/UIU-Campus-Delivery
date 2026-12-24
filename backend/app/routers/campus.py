from fastapi import APIRouter

from .. import campus
from ..auth_providers import provider
from ..schemas import QuoteIn, Route
from ..security import Conn, User
from ..services import pricing
from ..settings_store import Access, Dispatch, Pricing, Wallet, load

router = APIRouter(tags=["Campus and public"])


@router.get("/health")
async def health(conn: Conn):
    await conn.fetchval("select 1")
    return {"ok": True}


def topup_methods(w: Wallet):
    numbers = {"bkash": w.bkash_number, "nagad": w.nagad_number, "rocket": w.rocket_number}
    return [{"method": k, "number": v} for k, v in numbers.items() if v]


@router.get("/config")
async def public_config(conn: Conn):
    p, w, d = await load(conn, Pricing), await load(conn, Wallet), await load(conn, Dispatch)
    return {"password_reset": provider().can_reset, "email_domains": (await load(conn, Access)).allowed_email_domains, "topup_methods": topup_methods(w), "desk_instructions": w.desk_instructions,
            "min_topup": w.min_topup, "max_topup": w.max_topup, "min_withdrawal": w.min_withdrawal, "max_withdrawal": w.max_withdrawal, "hold_hours": w.hold_hours,
            "base_fee": p.base_fee, "commission_pct": p.commission_pct, "max_declared_value": p.max_declared_value, "cancel_fee_pct": p.cancel_fee_pct,
            "schedule_lead_minutes": d.schedule_lead_minutes, "auto_confirm_minutes": d.auto_confirm_minutes, "max_active_jobs": d.max_active_jobs,
            "peak_windows": [x.model_dump() for x in p.peak_windows]}


@router.get("/stats")
async def public_stats(conn: Conn):
    """Real counts only. The landing page hides this strip until there is something to show."""
    return dict(await conn.fetchrow("""select (select count(*) from delivery_requests where status='completed') deliveries,
        (select count(*) from delivery_partners where status='approved') partners, (select coalesce(sum(reward),0)::bigint from delivery_requests where status='completed') earned,
        (select count(*) from delivery_partners where is_online) online,
        (select round(avg(extract(epoch from delivered_at-assigned_at)/60))::int from delivery_requests where status='completed') avg_minutes"""))


@router.get("/campus/map")
async def campus_map(conn: Conn):
    f = lambda q: conn.fetch(q)
    return {"zones": [dict(r) for r in await f("select id,code,name,is_active from campus_zones order by id")],
            "buildings": [dict(r) for r in await f("select id,code,name,floor_min,floor_max from campus_buildings order by id")],
            "locations": [dict(r) for r in await f("""select l.id,l.code,l.name,l.kind,l.zone_id,l.building_id,l.node_id,l.fixed_floor,l.is_active and z.is_active is_active,l.position_verified,n.x,n.y,
                coalesce(l.fixed_floor,b.floor_min,0) floor_min, coalesce(l.fixed_floor,b.floor_max,0) floor_max
                from delivery_locations l join campus_nodes n on n.id=l.node_id join campus_zones z on z.id=l.zone_id left join campus_buildings b on b.id=l.building_id order by l.id""")],
            "nodes": [dict(r) for r in await f("select id,x,y,is_indoor from campus_nodes order by id")],
            "edges": [dict(r) for r in await f("select a,b,length_m,is_open from campus_edges order by a,b")]}


@router.post("/campus/route")
async def route(body: Route, conn: Conn, _: User):
    a = await campus.location(conn, body.pickup_location_id, body.pickup_floor)
    b = await campus.location(conn, body.dropoff_location_id, body.dropoff_floor)
    return await campus.measure(conn, a, body.pickup_floor, b, body.dropoff_floor)


@router.post("/quote")
async def quote(body: QuoteIn, conn: Conn):
    """Public so visitors can price a delivery before signing up. Creating one always re-prices it."""
    q = await pricing.quote(conn, pickup_id=body.pickup_location_id, pickup_floor=body.pickup_floor, dropoff_id=body.dropoff_location_id, dropoff_floor=body.dropoff_floor,
                            size=body.size, priority=body.priority, at=body.scheduled_for)
    return {k: v for k, v in q.items() if k != "commission"}
