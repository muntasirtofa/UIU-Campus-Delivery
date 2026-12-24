"""Private storage for student ID images."""
import io
import uuid

import httpx
from PIL import Image, UnidentifiedImageError

from .config import BACKEND, get_config
from .errors import AppError

MAX_BYTES = 6 * 1024 * 1024
LOCAL = BACKEND / "storage"


def clean_image(raw: bytes) -> bytes:
    """Re-encode uploads: rejects non-images and strips EXIF, including GPS."""
    if len(raw) > MAX_BYTES:
        raise AppError(413, "file_too_large", "The photo must be under 6 MB.")
    try:
        img = Image.open(io.BytesIO(raw))
        if img.width * img.height > 50_000_000:
            raise AppError(413, "file_too_large", "The photo has too many pixels. Use a smaller one.")
        img = img.convert("RGB")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise AppError(422, "bad_image", "Upload a JPG, PNG or WebP photo of your student ID.")
    img.thumbnail((1800, 1800))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=85)
    return out.getvalue()


def _supabase(path):
    c = get_config()
    return f"{c.supabase_url.rstrip('/')}/storage/v1/object/{c.supabase_bucket}/{path}", {"Authorization": f"Bearer {c.supabase_service_role_key}", "apikey": c.supabase_service_role_key}


async def save(owner, data: bytes) -> str:
    path = f"{owner}/{uuid.uuid4().hex}.jpg"
    if get_config().storage_provider == "supabase":
        url, headers = _supabase(path)
        async with httpx.AsyncClient(timeout=30) as http:
            r = await http.post(url, content=data, headers={**headers, "Content-Type": "image/jpeg"})
        if r.status_code >= 400:
            raise AppError(502, "upload_failed", "The photo could not be stored. Try again.")
    else:
        target = LOCAL / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    return path


async def read(path: str) -> bytes:
    if get_config().storage_provider == "supabase":
        url, headers = _supabase(path)
        async with httpx.AsyncClient(timeout=30) as http:
            r = await http.get(url, headers=headers)
        if r.status_code >= 400:
            raise AppError(404, "not_found", "The photo was not found.")
        return r.content
    target = (LOCAL / path).resolve()
    if not target.is_relative_to(LOCAL.resolve()) or not target.is_file():
        raise AppError(404, "not_found", "The photo was not found.")
    return target.read_bytes()
