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
    header_extra: bytes = b"",
) -> bytes:
    """Return a map file: its 20 byte header, ``header_extra`` and the blocks."""
    body = b"".join(blocks)
    return (
        b"rr"
        + le(20 + len(header_extra), 2)
        + le(len(body), 4)
        + le(major, 2)
        + le(minor, 2)
        + le(index, 4)
        + le(sequence, 4)
        + header_extra
        + body
    )


# A made-up grid of 4 by 3 cells: room 1 (value 15) left, room 2 (23) right,
# a wall (1) in the middle of the top row. Rows from the bottom.
LAYER_GRID_ROWS = [[15, 15, 23, 23], [15, 15, 23, 23], [15, 1, 1, 23]]
LAYER_GRID_CELLS = bytes(value for row in LAYER_GRID_ROWS for value in row)
# Carpet and mopped flags of that grid with no bit set.
NO_FLAGS = bytes(12)


def layered_map_file(
    *,
    flags: bytes | None = NO_FLAGS,
    obstacles: bool = True,
    header_extra: bytes = b"",
    **header: int,
) -> bytes:
    """Return a made-up map file with every block a layer file keeps.

    The charger (1), the grid (2), the path (3), the clean zones (6), the
    selected rooms (11), the carpet and mopped flags (17, left out for
    ``flags=None``), the mop path flags (18) and the dirt rectangles (42), with
    a block the layers drop (7, the target of a drive) between them and, with
    ``obstacles``, the obstacle blocks (13, 15) that are never kept.
    ``header`` is the major, minor, index and sequence of ``map_file``.
    """
    blocks = [
        block(1, le(2500, 4) + le(3100, 4) + le(90, 4)),
        grid_block(4, 3, LAYER_GRID_CELLS, origin=(3, 5)),
        block(3, le(1, 4) * 4, count=2, header_extra=le(2, 4) + le(5, 4)),
        block(6, le(100, 2) * 4 + le(1, 2), count=1),
        block(7, le(7, 2) * 2),
        block(11, bytes([16, 17]), count=2),
    ]
    if obstacles:
        blocks.append(block(13, le(3, 2) * 3, count=1))
        blocks.append(
            photo_obstacles_block(photo_obstacle(10, 20, 3, b"P" * PHOTO_NAME_SIZE))
        )
    if flags is not None:
        blocks.append(block(17, flags))
    blocks.append(block(18, bytes([0, 1, 1, 0]), count=4))
    blocks.append(block(42, le(4, 2) * 4, count=1))
    return map_file(
        *blocks,
        header_extra=header_extra,
        **header,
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
    all before it.
    """
    data += le(1024, 2) + le(8, 2) + le(20, 4)
    return data + hashlib.sha1(data, usedforsecurity=False).digest()


# The blocks of the places with photos of a patrol: a video one and a search for a pet.
VIDEO_POINTS = 37
PET_POINTS = 38


def patrol_point(x: int, y: int, photos: int, *, video: bool) -> bytes:
    """Return the record of one place of a patrol, its photos' names made up."""
    names = b"n" * (8 * 34 if video else 32)
    return le(x, 2) + le(y, 2) + bytes([1, photos]) + names


def patrol_points_block(
    task_id: int, *points: tuple[int, int, int], video: bool = False
) -> bytes:
    """Return the block of a patrol's places, each ``(x, y, photos)``.

    The id of the task stands where other blocks count; only the block of a video
    patrol has a count, after it.
    """
    return block(
        VIDEO_POINTS if video else PET_POINTS,
        b"".join(patrol_point(*point, video=video) for point in points),
        header_extra=le(task_id, 4) + (le(len(points), 4) if video else b""),
    )


def patrol_photo_body(
    *pictures: bytes, filler: bytes = bytes(12), place: tuple[int, int] = (0, 0)
) -> bytes:
    """Return the body of an answer with a patrol's photos, one after the other.

    The header of each holds the place, the size in pixels and the angle.
    """
    numbers = b"".join(le(number, 2) for number in (*place, 640, 480, 90))
    return filler + b"".join(
        le(16, 2) + numbers + le(len(picture), 4) + picture for picture in pictures
    )
