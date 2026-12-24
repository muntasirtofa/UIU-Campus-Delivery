"""Delivery lifecycle. Lock order everywhere: delivery row, then partner row, then wallets."""
import secrets
from datetime import datetime, timedelta, timezone

import asyncpg

from .. import campus
from ..errors import AppError, conflict, not_found
from ..events import emit
from ..security import handover_code
from ..settings_store import Dispatch, Pricing, Trust, load
from . import pricing, rewards, risk, wallet
from .notify import notify, notify_admins

ACTIVE = ("assigned", "at_pickup", "in_transit", "at_dropoff")
STAMP = {"open": "published_at", "assigned": "assigned_at", "at_pickup": "pickup_arrived_at", "in_transit": "picked_up_at",
         "at_dropoff": "dropoff_arrived_at", "delivered": "delivered_at", "completed": "completed_at"}
CLOSED = ("completed", "cancelled", "expired", "refunded")

SELECT = """select d.*, d.status::text status, d.category::text category, d.size::text size, d.priority::text priority,
 pl.code pickup_code, pl.name pickup_name, pl.node_id pickup_node, pn.x pickup_x, pn.y pickup_y, pl.building_id pickup_building, pl.zone_id pickup_zone,
 dl.code dropoff_code, dl.name dropoff_name, dl.node_id dropoff_node, dn.x dropoff_x, dn.y dropoff_y, dl.building_id dropoff_building,
 cu.full_name customer_name, cu.phone customer_phone, cp.rating_sum c_sum, cp.rating_count c_count,
 pu.full_name partner_name, pu.phone partner_phone, p.rating_sum p_sum, p.rating_count p_count, p.completed_count p_completed
 from delivery_requests d
 join delivery_locations pl on pl.id=d.pickup_location_id join campus_nodes pn on pn.id=pl.node_id
 join delivery_locations dl on dl.id=d.dropoff_location_id join campus_nodes dn on dn.id=dl.node_id
 join users cu on cu.id=d.customer_id left join customer_profiles cp on cp.user_id=d.customer_id
 left join delivery_partners p on p.user_id=d.partner_id left join users pu on pu.id=d.partner_id """


def rating(total, count):
    return round(total / count, 2) if count else None


def present(r, viewer: str) -> dict:
    """viewer: customer | partner (assigned) | market | admin. The marketplace never sees names, rooms or phones."""
    full = viewer != "market"

    def stop(k):
        out = {"location_id": r[f"{k}_location_id"], "code": r[f"{k}_code"], "name": r[f"{k}_name"], "floor": r[f"{k}_floor"],
               "indoor": r[f"{k}_building"] is not None, "x": r[f"{k}_x"], "y": r[f"{k}_y"]}
        return out | ({"room": r[f"{k}_room"]} if full else {})

    out = {k: r[k] for k in ("id", "code", "status", "category", "size", "priority", "description", "distance_m", "eta_minutes", "difficulty",
                             "reward", "scheduled_for", "created_at", "expires_at", "published_at")}
    out |= {"pickup": stop("pickup"), "dropoff": stop("dropoff"), "customer": {"name": r["customer_name"].split()[0], "rating": rating(r["c_sum"] or 0, r["c_count"])}}
    if not full:
        return out
    out |= {k: r[k] for k in ("instructions", "declared_value", "pickup_contact", "recipient_name", "recipient_phone", "assigned_at", "pickup_arrived_at",
                              "picked_up_at", "dropoff_arrived_at", "delivered_at", "completed_at", "closed_at", "close_reason")}
    if r["partner_id"]:
        out["partner"] = {"name": r["partner_name"], "rating": rating(r["p_sum"] or 0, r["p_count"]), "completed": r["p_completed"]}
        if r["status"] in ACTIVE and viewer != "partner":
            out["partner"]["phone"] = r["partner_phone"]
    if viewer in ("customer", "admin"):
        out |= {"charge": r["charge"], "price_breakdown": r["price_breakdown"]}
        out["customer"]["name"] = r["customer_name"]
    if viewer == "partner" and r["status"] not in ACTIVE:  # contact details end with the job
        out["recipient_phone"] = None
    if viewer == "partner" and r["status"] in ACTIVE:
        out["customer"]["phone"] = r["customer_phone"]
    if viewer == "admin":
        out |= {"commission": r["commission"], "customer_id": r["customer_id"], "partner_id": r["partner_id"], "offer_round": r["offer_round"]}
        out["customer"]["phone"] = r["customer_phone"]
    return out


async def lock(conn, delivery_id):
    d = await conn.fetchrow("select *, status::text status from delivery_requests where id=$1 for update", delivery_id)
    if not d:
        raise not_found("That delivery")
    return d


async def transition(conn, d, to: str, actor=None, note=None, **cols):
    now = datetime.now(timezone.utc)
    sets = {"status": to, **cols}
    if to in STAMP:
        sets[STAMP[to]] = now
    if to in CLOSED:
        sets["closed_at"] = now
    names = list(sets)
    row = await conn.fetchrow(f"update delivery_requests set {', '.join(f'{n}=${i + 2}' for i, n in enumerate(names))} where id=$1 returning *, status::text status", d["id"], *sets.values())
    await conn.execute("insert into delivery_events(delivery_id,status,actor_id,note) values($1,$2,$3,$4)", d["id"], to, actor, note)
    to_whom = ["admins", f"user:{d['customer_id']}"] + [f"user:{p}" for p in {d["partner_id"], row["partner_id"]} if p]
    await emit(conn, to_whom, "delivery.updated", {"id": d["id"], "status": to})
    if "open" in (d["status"], to):
        await emit(conn, ["partners"], "market.changed", {"id": d["id"]})
    return row


async def create(conn, user, body) -> dict:
    from . import dispatch
    existing = await conn.fetchval("select id from delivery_requests where customer_id=$1 and client_request_id=$2", user["id"], body.client_request_id)
    if existing:
        return {"id": existing, "duplicate": True}
    rules, cfg = await load(conn, Pricing), await load(conn, Dispatch)
    pricing.check_value(rules, body.declared_value)
    now = datetime.now(timezone.utc)
    if body.scheduled_for and not now + timedelta(minutes=cfg.schedule_lead_minutes) <= body.scheduled_for <= now + timedelta(days=7):
        raise AppError(422, "bad_schedule", f"Choose a pickup time at least {cfg.schedule_lead_minutes} minutes ahead and within 7 days.")
    q = await pricing.quote(conn, pickup_id=body.pickup_location_id, pickup_floor=body.pickup_floor, dropoff_id=body.dropoff_location_id,
                            dropoff_floor=body.dropoff_floor, size=body.size, priority=body.priority, at=body.scheduled_for)
    if q["charge"] != body.expected_charge:
        raise conflict("price_changed", f"The price is now ৳{q['charge'] // 100}. Review it and send again.", quote=q)
    if (body.pickup_location_id, body.pickup_floor, body.pickup_room or "") == (body.dropoff_location_id, body.dropoff_floor, body.dropoff_room or ""):
        raise AppError(422, "same_place", "Pickup and drop-off are the same place.")
    if await wallet.balance(conn, "customer", user["id"]) < q["charge"]:
        raise AppError(402, "insufficient_balance", "Your wallet balance does not cover this delivery. Top up and try again.")
    code = "CD-" + "".join(secrets.choice("23456789ABCDEFGHJKLMNPQRSTUVWXYZ") for _ in range(6))
    start = body.scheduled_for or now
    d = await conn.fetchrow("""insert into delivery_requests(code,client_request_id,customer_id,status,category,size,description,instructions,declared_value,
        pickup_location_id,pickup_floor,pickup_room,pickup_contact,dropoff_location_id,dropoff_floor,dropoff_room,recipient_name,recipient_phone,priority,scheduled_for,
        distance_m,eta_minutes,difficulty,charge,commission,reward,price_breakdown,expires_at,published_at)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29) returning *, status::text status""",
        code, body.client_request_id, user["id"], "scheduled" if body.scheduled_for else "open", body.category, body.size, body.description, body.instructions, body.declared_value,
        body.pickup_location_id, body.pickup_floor, body.pickup_room, body.pickup_contact, body.dropoff_location_id, body.dropoff_floor, body.dropoff_room,
        body.recipient_name, body.recipient_phone, body.priority, body.scheduled_for, q["distance_m"], q["eta_minutes"], q["difficulty"],
        q["charge"], q["commission"], q["reward"], q["breakdown"], start + timedelta(minutes=cfg.job_ttl_minutes), None if body.scheduled_for else now)
    await conn.execute("insert into delivery_events(delivery_id,status,actor_id) values($1,$2,$3)", d["id"], d["status"], user["id"])
    await wallet.hold(conn, d)
    await emit(conn, ["admins", f"user:{user['id']}"], "delivery.updated", {"id": d["id"], "status": d["status"]})
    if d["status"] == "open":
        await emit(conn, ["partners"], "market.changed", {"id": d["id"]})
        await dispatch.advance(conn, d)
    return {"id": d["id"], "duplicate": False}


async def cancel(conn, delivery_id, user, reason: str, *, by_admin=False):
    d = await lock(conn, delivery_id)
    if not by_admin and d["customer_id"] != user["id"]:
        raise not_found("That delivery")
    if d["status"] not in ("scheduled", "open", "assigned", "at_pickup"):
        raise conflict("too_late", "This delivery has already been picked up, so it cannot be cancelled. Open a dispute if something is wrong.")
    rules = await load(conn, Pricing)
    await conn.execute("update delivery_assignments set status='cancelled', ended_at=now(), reason=$2 where delivery_id=$1 and status in ('offered','reserved','accepted')", d["id"], reason)
    fee = 0 if by_admin or not d["partner_id"] else round(d["reward"] * rules.cancel_fee_pct / 100)
    row = await transition(conn, d, "cancelled", user["id"], reason, close_reason=reason)
    if fee:
        await wallet.cancel_with_fee(conn, d, fee, user["id"])
    else:
        await wallet.refund(conn, d, f"Cancelled {d['code']}", user["id"])
    if d["partner_id"]:
        await notify(conn, d["partner_id"], "delivery", "Job cancelled", f"{d['code']} was cancelled." + (f" ৳{fee / 100:.0f} was added to your balance for your time." if fee else ""), "/partner")
    if by_admin:
        await notify(conn, d["customer_id"], "delivery", "Delivery cancelled", f"{d['code']} was cancelled by the operations team and refunded in full.", f"/app/d/{d['id']}")
    return row, fee


async def owned_by_partner(conn, delivery_id, partner_id):
    d = await lock(conn, delivery_id)
    if d["partner_id"] != partner_id:
        raise not_found("That job")
    return d


async def arrive(conn, delivery_id, partner_id, stage: str):
    d = await owned_by_partner(conn, delivery_id, partner_id)
    need, to, loc = ("assigned", "at_pickup", "pickup_location_id") if stage == "pickup" else ("in_transit", "at_dropoff", "dropoff_location_id")
    if d["status"] != need:
        raise conflict("wrong_step", "This job is not at that step.")
    d = await transition(conn, d, to, partner_id)
    n = await conn.fetchrow("select n.id,n.x,n.y from delivery_locations l join campus_nodes n on n.id=l.node_id where l.id=$1", d[loc])
    await record_position(conn, partner_id, n["x"], n["y"], n["id"], "status", d)
    if stage == "pickup":
        await notify(conn, d["customer_id"], "delivery", "Partner at pickup", f"Share the pickup code for {d['code']} with whoever is handing over the item.", f"/app/d/{d['id']}")
    else:
        await notify(conn, d["customer_id"], "delivery", "Partner at drop-off", f"{d['code']} has arrived. The recipient needs the drop-off code.", f"/app/d/{d['id']}")


async def verify(conn, delivery_id, partner_id, stage: str, code: str) -> AppError | None:
    """Returns the error instead of raising it, so the failed attempt is committed and counted."""
    d = await owned_by_partner(conn, delivery_id, partner_id)
    if d["status"] != ("at_pickup" if stage == "pickup" else "at_dropoff"):
        raise conflict("wrong_step", "Mark that you have arrived first.")
    t = await load(conn, Trust)
    recent = await conn.fetchval("""select count(*) from delivery_code_attempts where delivery_id=$1 and kind=$2 and not succeeded and created_at > now() - make_interval(mins => $3)""", d["id"], stage, t.code_lock_minutes)
    if recent >= t.max_code_attempts:
        raise AppError(429, "code_locked", f"Too many wrong codes. Try again in {t.code_lock_minutes} minutes or contact support.")
    ok = secrets.compare_digest(code, handover_code(d["id"], stage, d["code_version"]))
    await conn.execute("insert into delivery_code_attempts(delivery_id,partner_id,kind,succeeded) values($1,$2,$3,$4)", d["id"], partner_id, stage, ok)
    if not ok:
        left = t.max_code_attempts - recent - 1
        if left == 0:
            await risk.flag(conn, "code_guessing", "high", partner_id, d["id"], stage=stage)
        return AppError(422, "wrong_code", f"That code is not right. {left} {'try' if left == 1 else 'tries'} left." if left else f"That code is not right. Entry is locked for {t.code_lock_minutes} minutes.")
    if stage == "pickup":
        await transition(conn, d, "in_transit", partner_id)
        await notify(conn, d["customer_id"], "delivery", "Picked up", f"{d['code']} is on its way.", f"/app/d/{d['id']}")
    else:
        await transition(conn, d, "delivered", partner_id)
        await conn.execute("update delivery_assignments set status='completed', ended_at=now() where delivery_id=$1 and status='accepted'", d["id"])
        await notify(conn, d["customer_id"], "delivery", "Delivered", f"{d['code']} was handed over. Confirm receipt to release the payment.", f"/app/d/{d['id']}")
    return None


async def complete(conn, d, actor=None, note=None):
    d = await transition(conn, d, "completed", actor, note)
    await wallet.settle(conn, d, actor)
    await conn.execute("update customer_profiles set delivery_count=delivery_count+1 where user_id=$1", d["customer_id"])
    await notify(conn, d["partner_id"], "earning", f"৳{d['reward'] / 100:.0f} earned", f"{d['code']} is complete. The money is pending and clears after the hold period.", "/partner/earnings")
    await risk.after_completion(conn, d)
    await rewards.after_completion(conn, d["partner_id"])


async def confirm(conn, delivery_id, user):
    d = await lock(conn, delivery_id)
    if d["customer_id"] != user["id"]:
        raise not_found("That delivery")
    if d["status"] == "completed":
        return
    if d["status"] != "delivered":
        raise conflict("wrong_step", "This delivery has not been handed over yet.")
    await complete(conn, d, user["id"])


async def open_case(conn, d, user_id, kind, subject, body):
    try:
        async with conn.transaction():
            tid = await conn.fetchval("insert into support_tickets(user_id,delivery_id,kind,subject) values($1,$2,$3,$4) returning id", user_id, d["id"], kind, subject)
    except asyncpg.UniqueViolationError:
        raise conflict("case_open", "A case is already open for this delivery.")
    await conn.execute("insert into ticket_messages(ticket_id,sender_id,body) values($1,$2,$3)", tid, user_id, body)
    await notify_admins(conn, "case", subject, f"{d['code']} needs a decision.", f"/admin/cases/{tid}")
    await emit(conn, ["admins"], "ticket.updated", {"id": tid})
    return tid


async def fail(conn, delivery_id, partner_id, reason: str):
    d = await owned_by_partner(conn, delivery_id, partner_id)
    if d["status"] not in ("in_transit", "at_dropoff"):
        raise conflict("wrong_step", "You can report a failed delivery only after pickup.")
    await transition(conn, d, "failed", partner_id, reason, close_reason=reason)
    await conn.execute("update delivery_assignments set status='failed', ended_at=now(), reason=$2 where delivery_id=$1 and status='accepted'", d["id"], reason)
    await open_case(conn, d, partner_id, "failed_delivery", f"Could not deliver {d['code']}", reason)
    await notify(conn, d["customer_id"], "delivery", "Delivery problem", f"{d['code']} could not be handed over: {reason}. The operations team will settle it.", f"/app/d/{d['id']}")


async def dispute(conn, delivery_id, user, reason: str):
    d = await lock(conn, delivery_id)
    if d["customer_id"] != user["id"]:
        raise not_found("That delivery")
    if d["status"] not in ("delivered", "completed"):
        raise conflict("wrong_step", "You can dispute a delivery after it has been handed over.")
    if d["status"] == "completed":
        await wallet.reverse_settlement(conn, d, user["id"])
    await transition(conn, d, "disputed", user["id"], reason)
    tid = await open_case(conn, d, user["id"], "dispute", f"Dispute on {d['code']}", reason)
    await notify(conn, d["partner_id"], "delivery", "Delivery disputed", f"The customer raised a problem with {d['code']}. Payment is on hold until it is settled.", f"/partner/job/{d['id']}")
    return tid


async def resolve(conn, delivery_id, admin, partner_amount: int, refund_amount: int, note: str):
    d = await lock(conn, delivery_id)
    if d["status"] not in ("failed", "disputed"):
        raise conflict("wrong_step", "This delivery has no open case.")
    if admin["id"] in (d["customer_id"], d["partner_id"]):
        raise AppError(403, "own_case", "You are part of this delivery. Another admin has to settle it.")
    await transition(conn, d, "completed" if partner_amount else "refunded", admin["id"], note, close_reason=note)
    await wallet.resolve(conn, d, partner_amount, refund_amount, admin["id"])
    await conn.execute("update support_tickets set status='resolved', resolution=$2, resolved_by=$3, updated_at=now() where delivery_id=$1 and kind in ('dispute','failed_delivery') and status<>'resolved'", d["id"], note, admin["id"])
    await notify(conn, d["customer_id"], "case", "Case settled", f"{d['code']}: ৳{refund_amount / 100:.0f} refunded. {note}", f"/app/d/{d['id']}")
    await notify(conn, d["partner_id"], "case", "Case settled", f"{d['code']}: ৳{partner_amount / 100:.0f} paid to you. {note}", "/partner/earnings")
    await rewards.after_completion(conn, d["partner_id"])
    return d


async def rate(conn, delivery_id, user, stars: int, comment):
    d = await lock(conn, delivery_id)
    if user["id"] not in (d["customer_id"], d["partner_id"]):
        raise not_found("That delivery")
    if d["status"] != "completed":
        raise conflict("wrong_step", "You can rate a delivery once it is complete.")
    by_customer = user["id"] == d["customer_id"]
    ratee = d["partner_id"] if by_customer else d["customer_id"]
    try:
        async with conn.transaction():
            await conn.execute("insert into delivery_ratings(delivery_id,rater_id,ratee_id,stars,comment) values($1,$2,$3,$4,$5)", d["id"], user["id"], ratee, stars, comment)
    except asyncpg.UniqueViolationError:
        raise conflict("already_rated", "You have already rated this delivery.")
    table = "delivery_partners" if by_customer else "customer_profiles"
    await conn.execute(f"update {table} set rating_sum=rating_sum+$2, rating_count=rating_count+1 where user_id=$1", ratee, stars)
    if by_customer:
        await notify(conn, ratee, "rating", f"{stars}-star rating", f"For {d['code']}." + (f" “{comment}”" if comment else ""), "/partner/profile")
        await rewards.after_completion(conn, ratee)


async def record_position(conn, partner_id, x, y, node, source, d=None):
    await conn.execute("update delivery_partners set last_x=$2,last_y=$3,last_node_id=$4,last_seen_at=now() where user_id=$1", partner_id, x, y, node)
    jobs = [d] if d else await conn.fetch("select id,customer_id from delivery_requests where partner_id=$1 and status in ('assigned','at_pickup','in_transit','at_dropoff')", partner_id)
    for j in jobs:
        await conn.execute("insert into delivery_tracking(delivery_id,partner_id,x,y,source) values($1,$2,$3,$4,$5)", j["id"], partner_id, x, y, source)
        await emit(conn, [f"user:{j['customer_id']}", "admins"], "tracking", {"id": j["id"], "x": round(x, 1), "y": round(y, 1), "source": source})


async def move_partner(conn, partner_id, *, node=None, lat=None, lng=None):
    g = await campus.graph(conn)
    if node:
        if node not in g.nodes:
            raise not_found("That place")
        (x, y), source = g.nodes[node], "checkin"
    else:
        x, y = campus.to_xy(lat, lng)
        if not campus.on_campus(x, y):
            raise AppError(422, "off_campus", "Your phone reports a position outside campus. Check in at a landmark instead.")
        node, source = g.nearest(x, y), "gps"
    await record_position(conn, partner_id, x, y, node, source)
    return {"x": x, "y": y, "node": node}
