"""Validate profile uploads and retain only a small, metadata-free JPEG."""

import asyncio
import base64
from io import BytesIO

from PIL import Image, ImageOps

from app.core.exceptions import AppException

MAX_LENGTH = 8_000_000
# Limit concurrent decodes on small API instances.
_decoder = asyncio.Semaphore(1)


def _thumbnail(value: str) -> str:
    header, _, payload = value.partition(",")
    if len(value) > MAX_LENGTH or header.lower() not in {
        "data:image/jpeg;base64",
        "data:image/jpg;base64",
        "data:image/png;base64",
        "data:image/webp;base64",
    }:
        raise ValueError
    raw = base64.b64decode(payload, validate=True)
    with Image.open(BytesIO(raw), formats=("JPEG", "PNG", "WEBP")) as image:
        if image.width * image.height > 20_000_000:
            raise ValueError
        image.draft("RGB", (512, 512))
        image.thumbnail((512, 512), Image.Resampling.LANCZOS)
        upright = ImageOps.exif_transpose(image)
        output = BytesIO()
        thumbnail = upright.convert("RGB")
        thumbnail.info.clear()
        thumbnail.save(output, format="JPEG", quality=85)
    return "data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode("ascii")


async def normalize_photo(value: str) -> str:
    if not value:
        return ""
    try:
        async with _decoder:
            return await asyncio.to_thread(_thumbnail, value)
    except (ValueError, OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise AppException(
            status_code=422,
            error_code="INVALID_PHOTO",
            message="Choose a smaller JPEG, PNG or WebP photo (up to 20 megapixels).",
            field="avatar_url",
        ) from exc
