from datetime import datetime, timedelta

import asyncpg
from fastapi import APIRouter, Response

from ..errors import AppError, conflict, not_found
from ..schemas import Topup, Withdrawal
from ..security import Conn, Partner, User
from ..services import wallet
from ..services.notify import notify_admins
from ..services.pricing import DHAKA
from ..services.statements import csv_statement, pdf_statement
from ..settings_store import Wallet, load
from .campus import topup_methods

router = APIRouter(prefix="/wallet", tags=["Wallet"])

ENTRIES = """select e.id, t.kind::text kind, t.memo, e.amount, e.balance_after, w.kind::text wallet, t.delivery_id, t.created_at
    from wallet_entries e join wallet_transactions t on t.id=e.transaction_id join delivery_wallets w on w.id=e.wallet_id where w.owner_id=$1 and w.kind = any($2::wallet_kind[]) """
SIDES = {"customer": ["customer"], "partner": ["partner_available", "partner_pending"]}


@router.get("")
async def summary(conn: Conn, user: User):
    held = await conn.fetchval("select coalesce(sum(charge),0)::bigint from delivery_requests where customer_id=$1 and status not in ('completed','cancelled','expired','refunded')", user["id"])
    return {"balance": await wallet.balance(conn, "customer", user["id"]), "in_escrow": held,
            "topups": [dict(r) for r in await conn.fetch("select id,amount,method,reference,status,review_note,created_at from topup_requests where customer_id=$1 order by id desc limit 10", user["id"])]}


@router.get("/transactions")
async def transactions(conn: Conn, user: User, side: str = "customer", before: int | None = None):
    # The partner list shows what reached or left the spendable balance; pending is shown separately.
    kinds = ["partner_available"] if side == "partner" else ["customer"]
    return [dict(r) for r in await conn.fetch(ENTRIES + "and ($3::bigint is null or e.id<$3) order by e.id desc limit 30", user["id"], kinds, before)]


@router.post("/topups", status_code=201)
async def topup(body: Topup, conn: Conn, user: User):
    cfg = await load(conn, Wallet)
    if body.method not in [m["method"] for m in topup_methods(cfg)]:
        raise AppError(422, "method_unavailable", "That payment method is not available.")
    if not cfg.min_topup <= body.amount <= cfg.max_topup:
        raise AppError(422, "bad_amount", f"Top up between ৳{cfg.min_topup // 100} and ৳{cfg.max_topup // 100}.")
    if await conn.fetchval("select count(*) from topup_requests where customer_id=$1 and status='pending'", user["id"]) >= 3:
        raise conflict("too_many_pending", "You have three top-ups waiting for review. Wait for those first.")
    try:
        async with conn.transaction():
            tid = await conn.fetchval("insert into topup_requests(customer_id,amount,method,reference,sender_number) values($1,$2,$3,$4,$5) returning id", user["id"], body.amount, body.method, body.reference, body.sender_number)
    except asyncpg.UniqueViolationError:
        raise conflict("reference_used", "That transaction ID has already been submitted.")
    await notify_admins(conn, "topup", "Top-up to verify", f"{user['full_name']} sent ৳{body.amount / 100:.0f} by {body.method}.", "/admin/finance")
    return {"id": tid}


@router.get("/earnings")
async def earnings(conn: Conn, user: Partner, days: int = 30):
    days = min(max(days, 7), 180)
    cfg = await load(conn, Wallet)
    now = datetime.now(DHAKA)
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    # University week starts on Saturday (weekday 5).
    marks = {"today": today, "week": today - timedelta(days=(now.weekday() - 5) % 7), "month": today.replace(day=1)}
    # Net of reversals, so a disputed job disappears from the totals.
    q = """select coalesce(sum(e.amount),0)::bigint from wallet_entries e join wallet_transactions t on t.id=e.transaction_id join delivery_wallets w on w.id=e.wallet_id
        where w.owner_id=$1 and ((w.kind='partner_pending' and t.kind in ('settlement','settlement_reversal')) or (w.kind='partner_available' and t.kind in ('resolution','cancellation_fee','bonus'))) and t.created_at >= $2"""
    daily = await conn.fetch("""select (t.created_at at time zone 'Asia/Dhaka')::date as day,
        coalesce(sum(e.amount) filter (where t.kind<>'bonus'),0)::bigint delivery, coalesce(sum(e.amount) filter (where t.kind='bonus'),0)::bigint bonus
        from wallet_entries e join wallet_transactions t on t.id=e.transaction_id join delivery_wallets w on w.id=e.wallet_id
        where w.owner_id=$1 and ((w.kind='partner_pending' and t.kind in ('settlement','settlement_reversal')) or (w.kind='partner_available' and t.kind in ('resolution','cancellation_fee','bonus')))
        and t.created_at >= $2 group by 1""", user["id"], today - timedelta(days=days - 1))
    by_day = {r["day"]: r for r in daily}
    series = [(today - timedelta(days=i)).date() for i in range(days - 1, -1, -1)]
    return {"available": await wallet.balance(conn, "partner_available", user["id"]), "pending": await wallet.balance(conn, "partner_pending", user["id"]),
            **{k: await conn.fetchval(q, user["id"], v) for k, v in marks.items()}, "lifetime": await conn.fetchval(q, user["id"], user["created_at"]),
            "series": [{"day": d, "delivery": by_day[d]["delivery"] if d in by_day else 0, "bonus": by_day[d]["bonus"] if d in by_day else 0} for d in series],
            "clearing": [dict(r) for r in await conn.fetch("select e.amount, e.status, e.clears_at, d.code from delivery_earnings e join delivery_requests d on d.id=e.delivery_id where e.partner_id=$1 and e.status in ('pending','held') order by e.clears_at limit 20", user["id"])],
            "by_hour": [dict(r) for r in await conn.fetch("select extract(hour from completed_at at time zone 'Asia/Dhaka')::int as hour, count(*) jobs, sum(reward)::bigint earned from delivery_requests where partner_id=$1 and status='completed' group by 1 order by 1", user["id"])],
            "withdrawals": [dict(r) for r in await conn.fetch("select id,amount,method,account_number,status,payout_reference,review_note,created_at from withdrawal_requests where partner_id=$1 order by id desc limit 10", user["id"])],
            "min_withdrawal": cfg.min_withdrawal, "max_withdrawal": cfg.max_withdrawal, "hold_hours": cfg.hold_hours}


@router.post("/withdrawals", status_code=201)
async def withdraw(body: Withdrawal, conn: Conn, user: Partner):
    cfg = await load(conn, Wallet)
    if not cfg.min_withdrawal <= body.amount <= cfg.max_withdrawal:
        raise AppError(422, "bad_amount", f"Withdraw between ৳{cfg.min_withdrawal // 100} and ৳{cfg.max_withdrawal // 100}.")
    if body.method != "desk" and not body.account_number:
        raise AppError(422, "account_needed", "Enter the mobile account number to receive the money.")
    try:
        async with conn.transaction():
            wid = await conn.fetchval("insert into withdrawal_requests(partner_id,amount,method,account_number) values($1,$2,$3,$4) returning id", user["id"], body.amount, body.method, body.account_number)
    except asyncpg.UniqueViolationError:
        raise conflict("pending_withdrawal", "You already have a withdrawal waiting for approval.")
    await wallet.post(conn, "withdrawal_request", f"withdraw:{wid}", "Withdrawal requested", [("partner_available", user["id"], -body.amount), ("sys_payouts", None, body.amount)], actor=user["id"])
    await notify_admins(conn, "withdrawal", "Withdrawal to pay", f"{user['full_name']} asked for ৳{body.amount / 100:.0f}.", "/admin/finance")
    return {"id": wid}


@router.post("/withdrawals/{wid}/cancel", status_code=204)
async def cancel_withdrawal(wid: int, conn: Conn, user: Partner):
    w = await conn.fetchrow("select * from withdrawal_requests where id=$1 and partner_id=$2 for update", wid, user["id"])
    if not w:
        raise not_found("That withdrawal")
    if w["status"] != "pending":
        raise conflict("already_reviewed", "That withdrawal has already been processed.")
    await conn.execute("update withdrawal_requests set status='cancelled' where id=$1", wid)
    await wallet.post(conn, "withdrawal_returned", f"withdraw-return:{wid}", "Withdrawal cancelled", [("sys_payouts", None, -w["amount"]), ("partner_available", user["id"], w["amount"])], actor=user["id"])


@router.get("/statement")
async def statement(conn: Conn, user: User, month: str, side: str = "customer", format: str = "pdf"):
    try:
        start = datetime.strptime(month, "%Y-%m").replace(tzinfo=DHAKA)
    except ValueError:
        raise AppError(422, "bad_month", "Use a month like 2026-01.")
    if side not in SIDES or format not in ("pdf", "csv"):
        raise AppError(422, "bad_request", "Choose a customer or partner statement, as PDF or CSV.")
    end = (start + timedelta(days=32)).replace(day=1)
    rows = await conn.fetch(ENTRIES + "and t.created_at >= $3 and t.created_at < $4 order by e.id", user["id"], SIDES[side], start, end)
    opening = await conn.fetchval("select coalesce(sum(e.amount),0)::bigint from wallet_entries e join wallet_transactions t on t.id=e.transaction_id join delivery_wallets w on w.id=e.wallet_id where w.owner_id=$1 and w.kind = any($2::wallet_kind[]) and t.created_at < $3", user["id"], SIDES[side], start)
    name = f"campus-delivery-{side}-{month}.{format}"
    data = pdf_statement(user, side, start, opening, rows) if format == "pdf" else csv_statement(rows)
    return Response(data, media_type="application/pdf" if format == "pdf" else "text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{name}"'})
