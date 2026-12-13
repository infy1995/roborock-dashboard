"""Build map files from made-up bytes, for the tests of the map parser.

No real map is ever used (see ``tests/fixtures/README.md``).
"""

from __future__ import annotations

import hashlib


def le(value: int, size: int) -> bytes:
    """Return ``value`` as ``size`` little endian bytes."""
    return value.to_bytes(size, "little")


def block(
    block_type: int,
    payload: bytes = b"",
    *,
    count: int | None = None,
    header_extra: bytes = b"",
    header_length: int | None = None,
) -> bytes:
    """Return one block: type, header length, payload length, the header, the payload.

    ``count`` is the u32 that follows the fixed 8 bytes, ``header_extra`` what
    follows that. ``header_length`` overrides the length the header states.
    """
    header = le(block_type, 2) + b"\0\0" + le(len(payload), 4)
    if count is not None:
        header += le(count, 4)
    header += header_extra
    stated = len(header) if header_length is None else header_length
    return header[:2] + le(stated, 2) + header[4:] + payload


def map_file(
    *blocks: bytes,
    major: int = 1,
    minor: int = 0,
    index: int = 1,
    sequence: int = 1,
) -> bytes:
    """Return a map file: its 20 byte header and the blocks."""
    body = b"".join(blocks)
    return (
        b"rr"
        + le(20, 2)
        + le(len(body), 4)
        + le(major, 2)
        + le(minor, 2)
        + le(index, 4)
        + le(sequence, 4)
        + body
    )


def grid_block(
    width: int,
    height: int,
    cells: bytes,
    *,
    origin: tuple[int, int] = (0, 0),
    header_length: int = 28,
) -> bytes:
    """Return a grid block (type 2) whose header is ``header_length`` bytes.

    The last 16 bytes of the header are top, left, height and width; what lies
    between the fixed 8 bytes and them is filled with distinct non-zero bytes, so
    that reading the fields from the start of the header gives other values.
    """
    filler = bytes(range(0x71, 0x71 + header_length - 24))
    top, left = origin
    fields = le(top, 4) + le(left, 4) + le(height, 4) + le(width, 4)
    return block(2, cells, header_extra=filler + fields)


# The block of the obstacles with a photo (type 15) and its records of 28 bytes.
PHOTO_OBSTACLES = 15
PHOTO_NAME_SIZE = 16


def photo_obstacle(
    x: int,
    y: int,
    kind: int,
    name: bytes = bytes(PHOTO_NAME_SIZE),
    *,
    numbers: tuple[int, int] = (7, 4),
) -> bytes:
    """Return one record of the obstacles with a photo: 28 bytes.

    The place, the type and two numbers ``(u1, u2)`` (the library reads the
    accuracy as ``u1 * 10 / u2``), two bytes of gap and the photo's name in 16
    bytes; a name of NULs is an obstacle without a photo.
    """
    assert len(name) == PHOTO_NAME_SIZE, "a photo name is 16 bytes"
    values = (x, y, kind, *numbers)
    return b"".join(le(value, 2) for value in values) + b"\0\0" + name


def photo_obstacles_block(*records: bytes) -> bytes:
    """Return the block of the obstacles with a photo, from ``photo_obstacle``s."""
    return block(PHOTO_OBSTACLES, b"".join(records), count=len(records))


def with_digest(data: bytes) -> bytes:
    """Return a map file with the digest block that ends a robot's map.

    Its type (1024), header size (8) and payload size (20), then the SHA-1 of
    all before it. Core's map parser reads a map without it too.
    """
    data += le(1024, 2) + le(8, 2) + le(20, 4)
    return data + hashlib.sha1(data, usedforsecurity=False).digest()
