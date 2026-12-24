"""Double-entry ledger. Every movement is a set of lines that sums to zero."""
from collections import defaultdict
from datetime import timedelta

import asyncpg

from ..errors import AppError
from ..settings_store import Wallet, load


async def wallet_id(conn, kind, owner=None) -> int:
    q = "select id from delivery_wallets where kind=$1 and owner_id is not distinct from $2"
    found = await conn.fetchval(q, kind, owner)
    if found:
        return found
    await conn.execute("insert into delivery_wallets(kind,owner_id) values($1,$2) on conflict do nothing", kind, owner)
    return await conn.fetchval(q, kind, owner)


async def balance(conn, kind, owner) -> int:
    return await conn.fetchval("select balance from delivery_wallets where kind=$1 and owner_id=$2", kind, owner) or 0


async def post(conn, kind: str, key: str, memo: str, lines: list[tuple], *, delivery=None, actor=None) -> int:
    """lines: (wallet_kind, owner_id | None, amount). Wallets are locked in id order to rule out deadlocks."""
    net = defaultdict(int)
    for w, owner, amount in lines:
        net[await wallet_id(conn, w, owner)] += amount
    assert sum(net.values()) == 0, f"unbalanced posting {key}"
    txn = await conn.fetchval("insert into wallet_transactions(kind,idempotency_key,memo,delivery_id,created_by) values($1,$2,$3,$4,$5) returning id", kind, key, memo, delivery, actor)
    try:
        for wid, amount in sorted(net.items()):
            if amount:
                await conn.execute("insert into wallet_entries(transaction_id,wallet_id,amount) values($1,$2,$3)", txn, wid, amount)
    except asyncpg.CheckViolationError as e:
        if e.constraint_name == "wallet_not_negative":
            raise AppError(402, "insufficient_balance", "There is not enough balance for this.")
        raise
    return txn


async def hold(conn, d):
    await post(conn, "hold", f"hold:{d['id']}", f"Delivery {d['code']}", [("customer", d["customer_id"], -d["charge"]), ("sys_escrow", None, d["charge"])], delivery=d["id"], actor=d["customer_id"])


async def refund(conn, d, memo, actor=None):
    await post(conn, "refund", f"close:{d['id']}", memo, [("sys_escrow", None, -d["charge"]), ("customer", d["customer_id"], d["charge"])], delivery=d["id"], actor=actor)


async def cancel_with_fee(conn, d, fee: int, actor):
    await post(conn, "cancellation_fee", f"close:{d['id']}", f"Cancelled {d['code']}", [("sys_escrow", None, -d["charge"]), ("customer", d["customer_id"], d["charge"] - fee), ("partner_available", d["partner_id"], fee)], delivery=d["id"], actor=actor)


async def settle(conn, d, actor=None):
    """Completion: escrow pays the partner (pending) and the platform commission."""
    cfg = await load(conn, Wallet)
    await post(conn, "settlement", f"settle:{d['id']}", f"Delivery {d['code']}",
               [("sys_escrow", None, -d["charge"]), ("partner_pending", d["partner_id"], d["reward"]), ("sys_revenue", None, d["commission"])], delivery=d["id"], actor=actor)
    now = await conn.fetchval("select now()")
    await conn.execute("insert into delivery_earnings(delivery_id,partner_id,amount,clears_at) values($1,$2,$3,$4)", d["id"], d["partner_id"], d["reward"], now + timedelta(hours=cfg.hold_hours))


async def reverse_settlement(conn, d, actor):
    """A dispute after completion pulls the money back into escrow while it is still pending."""
    e = await conn.fetchrow("select * from delivery_earnings where delivery_id=$1 and status in ('pending','held') for update", d["id"])
    if not e:
        raise AppError(409, "dispute_window_closed", "The dispute window for this delivery has closed. Open a support ticket instead.")
    await conn.execute("update delivery_earnings set status='reversed' where id=$1", e["id"])
    await post(conn, "settlement_reversal", f"unsettle:{d['id']}", f"Dispute on {d['code']}",
               [("sys_escrow", None, d["charge"]), ("partner_pending", d["partner_id"], -d["reward"]), ("sys_revenue", None, -d["commission"])], delivery=d["id"], actor=actor)


async def resolve(conn, d, partner_amount: int, refund_amount: int, actor):
    rest = d["charge"] - partner_amount - refund_amount
    if min(partner_amount, refund_amount, rest) < 0:
        raise AppError(422, "bad_split", "The refund and partner payment cannot exceed the delivery charge.")
    await post(conn, "resolution", f"close:{d['id']}", f"Case settled for {d['code']}",
               [("sys_escrow", None, -d["charge"]), ("customer", d["customer_id"], refund_amount), ("partner_available", d["partner_id"], partner_amount), ("sys_revenue", None, rest)], delivery=d["id"], actor=actor)
    if partner_amount:
        await conn.execute("insert into delivery_earnings(delivery_id,partner_id,amount,status,clears_at) values($1,$2,$3,'available',now())", d["id"], d["partner_id"], partner_amount)


async def bonus(conn, partner, amount: int, key: str, memo: str):
    if amount:
        await post(conn, "bonus", key, memo, [("sys_promotions", None, -amount), ("partner_available", partner, amount)])


async def clear_earning(conn, e):
    await conn.execute("update delivery_earnings set status='available' where id=$1", e["id"])
    await post(conn, "clearance", f"clear:{e['id']}", f"Earnings cleared, {e['code']}", [("partner_pending", e["partner_id"], -e["amount"]), ("partner_available", e["partner_id"], e["amount"])], delivery=e["delivery_id"])


async def reconcile(conn) -> dict:
    """Independent proof that the books balance: recomputes every balance from the ledger."""
    drift = await conn.fetchval("""select count(*) from delivery_wallets w left join (select wallet_id, sum(amount) s from wallet_entries group by 1) e on e.wallet_id=w.id where w.balance <> coalesce(e.s,0)""")
    unbalanced = await conn.fetchval("select count(*) from (select 1 from wallet_entries group by transaction_id having sum(amount)<>0) x")
    total = await conn.fetchval("select coalesce(sum(balance),0)::bigint from delivery_wallets")
    escrow = await conn.fetchval("select balance from delivery_wallets where kind='sys_escrow'")
    owed = await conn.fetchval("""select coalesce(sum(charge),0)::bigint from delivery_requests where status in ('scheduled','open','assigned','at_pickup','in_transit','at_dropoff','delivered','failed','disputed')""")
    payouts = await conn.fetchval("select balance from delivery_wallets where kind='sys_payouts'")
    pending = await conn.fetchval("select coalesce(sum(amount),0)::bigint from withdrawal_requests where status='pending'")
    return {"ok": not drift and not unbalanced and total == 0 and escrow == owed and payouts == pending,
            "drifted_wallets": drift, "unbalanced_transactions": unbalanced, "ledger_total": total,
            "escrow_balance": escrow, "escrow_expected": owed, "payouts_balance": payouts, "payouts_expected": pending}
