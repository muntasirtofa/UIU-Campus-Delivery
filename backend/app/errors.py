import logging

import asyncpg
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

log = logging.getLogger("campus")


class AppError(Exception):
    def __init__(self, status: int, code: str, message: str, **extra):
        self.status, self.code, self.message, self.extra = status, code, message, extra
        super().__init__(message)


def not_found(what="That item"):
    return AppError(404, "not_found", f"{what} was not found.")


def conflict(code, message, **extra):
    return AppError(409, code, message, **extra)


def _body(code, message, **extra):
    return {"error": {"code": code, "message": message, **extra}}


def install(app: FastAPI):
    @app.exception_handler(AppError)
    async def app_error(_: Request, e: AppError):
        return JSONResponse(_body(e.code, e.message, **e.extra), e.status)

    @app.exception_handler(RequestValidationError)
    async def validation(_: Request, e: RequestValidationError):
        fields = {".".join(str(p) for p in x["loc"][1:]) or "body": x["msg"].removeprefix("Value error, ") for x in e.errors()}
        first = next(iter(fields.items()))
        return JSONResponse(_body("invalid_input", f"{first[0].replace('_', ' ').capitalize()}: {first[1]}", fields=fields), 422)

    @app.exception_handler(asyncpg.IntegrityConstraintViolationError)
    async def integrity(_: Request, e: asyncpg.IntegrityConstraintViolationError):
        # A database guard fired. Services translate the expected ones; this is the safety net.
        log.warning("constraint rejected a write: %s", e)
        return JSONResponse(_body("conflict", "That change conflicts with the current state. Refresh and try again."), 409)

    @app.exception_handler(Exception)
    async def unexpected(_: Request, e: Exception):
        log.exception("unhandled error", exc_info=e)
        return JSONResponse(_body("server_error", "Something went wrong on our side. Try again in a moment."), 500)
