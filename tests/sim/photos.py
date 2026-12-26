"""The obstacle photos of the simulated vacuum: drawn pictures, never real ones.

`drawn_jpeg` draws a small JPEG for a photo id, the same bytes for the same id
on every run; `photo` puts it in the blob that the robot answers `get_photo`
with, which python-roborock's `parse_photo_data` reads: typed blocks, type,
header size and payload size little endian, the picture in the block of type 3.
`patrol_photos` puts several in the one body that answers `get_patrol_photo`.
"""

from __future__ import annotations

import hashlib
import io
import struct
from functools import cache

from PIL import Image, ImageDraw

from tests.map_helpers import patrol_photo_body

# The size of a drawn photo in pixels: small, so that the tests stay fast.
SIZE = (64, 48)

# A block of the photo blob: type (2 bytes), header size (2) and payload size (4).
_BLOCK = struct.Struct("<HHI")
# The block type of the picture.
_PICTURE = 3


@cache
def drawn_jpeg(photo_id: str) -> bytes:
    """Return the JPEG drawn for `photo_id`: a colour and a box of its own."""
    digest = hashlib.sha256(photo_id.encode()).digest()
    background = (digest[0], digest[1], digest[2])
    image = Image.new("RGB", SIZE, background)
    width, height = SIZE
    left, top = digest[3] % (width // 2), digest[4] % (height // 2)
    ImageDraw.Draw(image).rectangle(
        (left, top, left + width // 3, top + height // 3),
        fill=(255 - digest[0], 255 - digest[1], 255 - digest[2]),
    )
    out = io.BytesIO()
    image.save(out, format="JPEG", quality=90)
    return out.getvalue()


def _block(block_type: int, payload: bytes) -> bytes:
    return _BLOCK.pack(block_type, _BLOCK.size, len(payload)) + payload


def photo(photo_id: str) -> bytes:
    """Return the robot's answer to `get_photo` for `photo_id`, unframed."""
    return _block(_PICTURE, drawn_jpeg(photo_id))


def patrol_photos(*photo_ids: str, place: tuple[int, int]) -> bytes:
    """Return the robot's answer to `get_patrol_photo` with these photos, unframed."""
    return patrol_photo_body(*map(drawn_jpeg, photo_ids), place=place)
