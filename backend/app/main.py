import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import db, errors, push, web, worker
from .config import get_config
from .events import hub
from .routers import admin, auth, campus, community, deliveries, me, partner, support, wallet, ws

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    await db.open_pool()
    tasks = [asyncio.create_task(hub.run())]
    if get_config().run_worker:
        tasks += [asyncio.create_task(worker.run()), asyncio.create_task(push.run())]
    yield
    for t in tasks:
        t.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    await db.close_pool()


cfg = get_config()
app = FastAPI(title="UIU Campus Delivery API", version="1.0.0", lifespan=lifespan, docs_url=None if cfg.environment == "production" else "/docs", redoc_url=None, openapi_url=None if cfg.environment == "production" else "/openapi.json")
errors.install(app)
app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in cfg.cors_origins.split(",") if o.strip()], allow_methods=["*"], allow_headers=["Authorization", "Content-Type"], expose_headers=["Content-Disposition"])


@app.middleware("http")
async def headers(request, call_next):
    r = await call_next(request)
    if request.method not in ("GET", "HEAD", "OPTIONS"):  # committed by now
        worker.poke()
        push.poke()
    r.headers["X-Content-Type-Options"] = "nosniff"
    if request.url.path.startswith("/api/"):
        r.headers["Cache-Control"] = "no-store"
    return r


for m in (auth, me, campus, deliveries, partner, wallet, community, support, admin, ws):
    app.include_router(m.router, prefix="/api/v1")
if cfg.serve_web:
    web.install(app, cfg.web_dir)
