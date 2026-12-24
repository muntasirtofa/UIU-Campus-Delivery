"""Student ID photos, in a table only the API can read. Backups and moving hosts then cover them too."""
import io
import uuid

from PIL import Image, UnidentifiedImageError

from .errors import AppError

MAX_BYTES = 6 * 1024 * 1024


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


async def save(conn, owner, data: bytes) -> str:
    path = f"{owner}/{uuid.uuid4().hex}.jpg"
    await conn.execute("insert into private.files(path,owner_id,data) values($1,$2,$3)", path, owner, data)
    return path


async def read(conn, path: str) -> bytes:
    data = await conn.fetchval("select data from private.files where path=$1", path)
    if data is None:
        raise AppError(404, "not_found", "The photo was not found.")
    return data


async def remove(conn, path: str):
    await conn.execute("delete from private.files where path=$1", path)
