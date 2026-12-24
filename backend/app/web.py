"""Serves the built web app, so one server and one address are enough."""
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse

from .errors import AppError


def install(app: FastAPI, folder: Path):
    root = folder.resolve()
    index = root / "index.html"
    if not index.is_file():
        raise RuntimeError(f"SERVE_WEB is on but {index} does not exist. Run: npm run build")

    @app.get("/{path:path}", include_in_schema=False)
    async def page(path: str):
        if path == "api" or path.startswith("api/"):
            raise AppError(404, "not_found", "There is nothing at this address.")
        file = (root / path).resolve()
        if path and file.is_relative_to(root) and file.is_file():  # built files have a hash in their name
            return FileResponse(file, headers={"Cache-Control": "public, max-age=31536000, immutable" if path.startswith("assets/") else "no-cache"})
        if path.startswith("assets/"):
            raise AppError(404, "not_found", "That file was not found.")
        return FileResponse(index, headers={"Cache-Control": "no-cache"})  # pages are drawn in the browser
