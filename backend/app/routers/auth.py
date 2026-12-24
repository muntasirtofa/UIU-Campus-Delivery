from typing import Annotated

from fastapi import APIRouter, Header, Request

from ..auth_providers import provider
from ..db import tx
from ..errors import AppError
from ..schemas import Login, Recover, Refresh, ResetPassword, Signup
from ..security import RateLimit
from ..settings_store import Access, load

router = APIRouter(prefix="/auth", tags=["Auth"])
# A campus shares a few public addresses, so the per-address limits are wide and the per-account limits do the real work.
per_account, per_email, per_ip, signups = RateLimit(8, 300), RateLimit(40, 3600), RateLimit(600, 300), RateLimit(400, 3600)


def ip(request: Request):
    return request.client.host if request.client else "?"


@router.post("/signup", status_code=201)
async def signup(body: Signup, request: Request):
    signups.check(ip(request))
    email = body.email.lower()
    async with tx() as conn:
        domains = (await load(conn, Access)).allowed_email_domains
    host = email.split("@")[1]
    if domains and not any(host == d or host.endswith("." + d) for d in domains):
        raise AppError(422, "email_domain", f"Use your university email, ending in {' or '.join(domains)}.")
    return await provider().signup(email, body.password, {"full_name": body.full_name, "phone": body.phone})


@router.post("/login")
async def login(body: Login, request: Request):
    per_ip.check(ip(request))
    per_account.check(f"{ip(request)}:{body.email.lower()}")
    per_email.check(body.email.lower())
    return await provider().login(body.email.lower(), body.password)


@router.post("/refresh")
async def refresh(body: Refresh):
    return await provider().refresh(body.refresh_token)


@router.post("/logout", status_code=204)
async def logout(body: Refresh, authorization: Annotated[str, Header()] = ""):
    await provider().logout(authorization.removeprefix("Bearer "), body.refresh_token)


@router.post("/recover", status_code=204)
async def recover(body: Recover, request: Request):
    per_ip.check(ip(request))
    if not provider().can_reset:
        raise AppError(501, "not_available", "Password reset by email needs Supabase Auth. Ask an administrator.")
    await provider().recover(body.email.lower())


@router.post("/reset-password", status_code=204)
async def reset(body: ResetPassword, request: Request):
    per_ip.check(ip(request))
    if not provider().can_reset:
        raise AppError(501, "not_available", "Password reset by email needs Supabase Auth. Ask an administrator.")
    await provider().set_password(body.access_token, body.password)
