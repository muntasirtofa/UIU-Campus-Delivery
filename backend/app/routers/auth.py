from fastapi import APIRouter, BackgroundTasks, Request, Response

from .. import accounts, mail
from ..db import tx
from ..errors import AppError
from ..schemas import CodeTicket, Confirm, Forgot, Login, Refresh, Reset, Signup
from ..security import RateLimit
from ..settings_store import Access, load

router = APIRouter(prefix="/auth", tags=["Auth"])
# A campus shares a few public addresses, so the per-address limits are wide and the per-account limits do the real work.
per_account, per_email, per_ip, signups = RateLimit(8, 300), RateLimit(40, 3600), RateLimit(600, 300), RateLimit(400, 3600)


def ip(request: Request):
    return request.client.host if request.client else "?"


@router.post("/signup", status_code=201)
async def signup(body: Signup, request: Request, response: Response):
    """Answers 202 with a ticket when the address must be confirmed first, or 201 with a session when no mail server is set."""
    signups.check(ip(request))
    email = body.email.lower()
    async with tx() as conn:
        domains = (await load(conn, Access)).allowed_email_domains
    host = email.split("@")[1]
    if domains and not any(host == d or host.endswith("." + d) for d in domains):
        raise AppError(422, "email_domain", f"Use your university email, ending in {' or '.join(domains)}.")
    out = await accounts.signup(email, body.password, body.full_name, body.phone)
    if "ticket" in out:
        response.status_code = 202
    return out


@router.post("/confirm")
async def confirm(body: Confirm, request: Request):
    """Creates the account once the emailed code is right, and signs in."""
    per_ip.check(ip(request))
    return await accounts.confirm(body.ticket, body.code)


@router.post("/resend", status_code=204)
async def resend(body: CodeTicket, request: Request):
    per_ip.check(ip(request))
    await accounts.resend(body.ticket)


@router.post("/login")
async def login(body: Login, request: Request):
    per_ip.check(ip(request))
    per_account.check(f"{ip(request)}:{body.email.lower()}")
    per_email.check(body.email.lower())
    return await accounts.login(body.email.lower(), body.password)


@router.post("/forgot", status_code=202)
async def forgot(body: Forgot, request: Request, tasks: BackgroundTasks):
    signups.check(ip(request))
    if not mail.enabled():
        raise AppError(404, "not_available", "This server cannot send email. Ask an administrator.")
    ticket, send = await accounts.forgot(body.email.lower())
    if send:
        tasks.add_task(_quietly, send)
    return {"ticket": ticket}


async def _quietly(send):
    try:
        await send()
    except AppError:
        pass  # already logged, and telling the visitor would reveal that the account exists


@router.post("/reset", status_code=204)
async def reset(body: Reset, request: Request):
    """Sets a new password and signs the account out everywhere."""
    per_ip.check(ip(request))
    await accounts.reset(body.ticket, body.code, body.password)


@router.post("/refresh")
async def refresh(body: Refresh):
    return await accounts.refresh(body.refresh_token)


@router.post("/logout", status_code=204)
async def logout(body: Refresh):
    await accounts.logout(body.refresh_token)
