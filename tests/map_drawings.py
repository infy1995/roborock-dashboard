"""Made-up maps for the tests of the drawing of the map.

Each is a whole map file, drawn as text with the top row first, as the picture and the
drawing have it. No real map is ever used (see ``tests/fixtures/README.md``).
"""

from __future__ import annotations

import base64
import zlib

from tests.map_helpers import block, grid_block, le, map_file

MM = 50
# The place of the lowest left cell in cells of the robot's frame.
TOP, LEFT = 100, 200

# What a letter of a picture is as a cell of the robot's grid. Rooms 1, 2 and 3 are
# the values 15, 23 and 31.
CELLS = {
    ".": 0x00,  # outside
    "#": 0x01,  # a wall
    "a": 15,
    "b": 23,
    "c": 31,
    "i": 0xFF,  # inside, in no room
    "s": 0x07,  # the scan
    "g": 1 << 3,  # a grey wall in room 1
    "w": (2 << 3) | 1,  # a second wall in room 2
    "x": (1 << 3) | 2,  # what the laser saw in room 1
    "y": (9 << 3) | 2,  # the same, in a room that the map has no floor of
}

# Two rooms with a wall between them and a door in it.
ROOMS = [
    "##########",
    "#aaaa#bbb#",
    "#aaaa#bbb#",
    "#aaaaabbb#",
    "#aaaa#bbb#",
    "##########",
]
# The same plan by a model that knows no rooms.
NO_ROOMS = [row.translate(str.maketrans("ab", "is")) for row in ROOMS]
# Every kind of cell: both other walls, the laser's marks, the scan and the inside.
KINDS = [
    ".gggwwws..",
    ".aaaabbbi.",
    ".axaabbbi.",
    ".aaaabbyi.",
    ".########.",
]
# Room 1 with an island of 59 cells and one of 61, apart from it.
ISLANDS = [
    "a" * 12 + "..." + "a" * 10 + "..." + "a" * 10 + ".",
    *["a" * 12 + "..." + "a" * 10 + "..." + "a" * 10 + "."] * 4,
    "a" * 12 + "..." + "a" * 9 + "...." + "a" * 11,
]

# A flag of each kind that the robot gives a point of its route.
FLAGS = bytes([0, 1, 8, 9, 10, 11, 12, 14])


def u16s(*values: int) -> bytes:
    return b"".join(le(value, 2) for value in values)


def corner(x: float, y: float) -> tuple[int, int]:
    """Return a corner in mm: ``x`` and ``y`` in cells from the lowest left one."""
    return round((LEFT + x) * MM), round((TOP + y) * MM)


def quad(*corners: tuple[float, float]) -> bytes:
    return u16s(*(value for one in corners for value in corner(*one)))


ROUTE = tuple(corner(1.5 + index % 4, 1.5 + index // 4) for index in range(len(FLAGS)))
DOCK, ROBOT = corner(1, 4), corner(7, 2)
# The second one is turned and reaches past the right edge of the map.
NO_GO = quad((1, 1), (3, 1), (3, 2), (1, 2)) + quad((8, 1), (12, 3), (11, 5), (7, 3))
NO_MOP = quad((6, 1), (9, 1), (9, 4), (6, 4))
WALL = quad((1, 2), (4, 3))
# In the door, 1000 x 150 mm, and one that is turned.
THRESHOLDS = quad((4.5, 1), (7.5, 1), (7.5, 21), (4.5, 21)) + quad(
    (2, 0), (4, 2), (3.8, 2.2), (1.8, 0.2)
)

# Two zones of the clean by two corners, and one that is turned.
ZONES = quad((1, 1), (3, 4)) + quad((6, 1), (9, 4))
TURNED_ZONE = quad((4, 1), (6, 2), (5, 4), (3, 3))
TARGET = quad((7, 3))
NO_CARPET = quad((1, 3), (3, 3), (3, 4), (1, 4))
# A carpet of 1.5 m across, which the user drew and the robot tells too, beginning at
# another corner and the other way round.
CARPET = ((2, 1), (32, 1), (32, 31), (2, 31))
CARPET_AGAIN = (CARPET[2], CARPET[1], CARPET[0], CARPET[3])
# Rooms 1 and 2: wood that lies along y, and tiles. Room 3 is anything else.
FLOORS = bytes([0, 3, 4, 7])
PLANKS = b"\x01" + le(90, 2) + b"\x02" + le(0, 2)
BED, UNKNOWN_KIND = 45, 200


def carpet_zones(*shapes: tuple[tuple[float, float], ...]) -> bytes:
    """Return block 39: the areas of the carpets that the robot tells."""
    data = b"".join(quad(*shape) for shape in shapes)
    return block(39, data + le(0, 4) * len(shapes), count=len(shapes))


def piece(kind: int, *corners: tuple[float, float]) -> bytes:
    """Return the record of a piece of furniture."""
    return quad(*corners) + le(0, 2) + bytes([kind, 0, 0, 0, 0])


# The second one is turned.
FURNITURE = piece(BED, (6, 1), (9, 1), (9, 3), (6, 3)) + piece(
    UNKNOWN_KIND, (2, 1), (4, 2), (3, 4), (1, 3)
)


def dirty_place(kind: int, *corners: tuple[float, float], name: bytes = b"") -> bytes:
    """Return the record of a dirty place, with the name of a photo or without."""
    return le(kind, 2) + quad(*corners) + name


DRY, WET = 64, 65
DIRTY = dirty_place(DRY, (1, 1), (2, 1), (2, 2), (1, 2)) + dirty_place(
    WET, (7, 1), (8, 2), (7, 3), (6, 2)
)


# The blocks of a whole map in the order of a file, by their number.
PARTS: dict[int, bytes] = {
    1: block(1, le(DOCK[0], 4) + le(DOCK[1], 4) + le(90, 4)),
    6: block(6, ZONES, count=2),
    7: block(7, TARGET),
    3: block(
        3, u16s(*sum(ROUTE, ())), count=len(ROUTE), header_extra=le(4, 4) + le(0, 4)
    ),
    8: block(
        8, le(ROBOT[0], 4) + le(ROBOT[1], 4) + (-45).to_bytes(4, "little", signed=True)
    ),
    9: block(9, NO_GO, count=2),
    10: block(10, WALL, count=1),
    11: block(11, bytes([1]), count=1),
    12: block(12, NO_MOP, count=1),
    18: block(18, FLAGS, count=len(FLAGS)),
    19: block(19, NO_CARPET, count=1),
    22: block(22, quad(*CARPET), count=1),
    24: block(24, FLOORS),
    25: block(25, FURNITURE, count=2),
    28: block(28, THRESHOLDS, count=2),
    32: block(32, PLANKS),
    36: block(36, TURNED_ZONE, count=1),
    39: carpet_zones(CARPET_AGAIN),
    42: block(42, DIRTY, count=2),
}


def grid_of_picture(picture: list[str]) -> bytes:
    """Return the block of the grid of a picture drawn as text."""
    rows = [bytes(CELLS[char] for char in row) for row in picture]
    return grid_block(
        len(rows[0]), len(rows), b"".join(reversed(rows)), origin=(TOP, LEFT)
    )


def drawn_file(
    picture: list[str] = ROOMS, changes: dict[int, bytes | None] | None = None
) -> bytes:
    """Return a map file with every part of a drawing.

    ``changes`` puts another block in the place of a part or a block beside them, or
    leaves a part out (``None``).
    """
    parts: dict[int, bytes | None] = {**PARTS, **(changes or {})}
    return map_file(
        grid_of_picture(picture), *(part for part in parts.values() if part is not None)
    )


def carpet(picture: list[str], removed: list[tuple[int, int]]) -> bytes:
    """Return the block of the carpets, with cells that the robot marks as removed.

    A cell is its column and its row from the top; every other cell is a carpet.
    """
    width, height = len(picture[0]), len(picture)
    flags = bytearray(b"\x01" * (width * height))
    for number, (x, y) in enumerate(removed):
        # A removed border and a removed area, in turn.
        flags[(height - 1 - y) * width + x] = 8 if number % 2 else 16
    return block(17, bytes(flags))


REMOVED = [(1, 1), (2, 1), (6, 2), (0, 0)]
# What only some models or some jobs have: without one there is no news.
OPTIONAL = (6, 7, 11, 19, 22, 24, 25, 32, 36, 39, 42)
# An older model: no flags of the carpets, of the route or of the floors, and nothing
# that the user drew.
OLD_MODEL: dict[int, bytes | None] = dict.fromkeys((9, 10, 12, 18, 28, *OPTIONAL))

MAPS = {
    "rooms": drawn_file(),
    "no rooms": drawn_file(NO_ROOMS),
    "kinds": drawn_file(KINDS),
    "islands": drawn_file(ISLANDS),
    "removed cells": drawn_file(changes={17: carpet(ROOMS, REMOVED)}),
    "old model": drawn_file(changes=OLD_MODEL),
}


def unpacked(text: str) -> bytes:
    return zlib.decompress(base64.b64decode(text, validate=True))


def places(text: str) -> list[tuple[int, int]]:
    """Read packed points as the card does: zigzag varints of the steps."""
    numbers: list[int] = []
    value = shift = 0
    for byte in unpacked(text):
        value |= (byte & 0x7F) << shift
        shift += 7
        if not byte & 0x80:
            numbers.append((value >> 1) ^ -(value & 1))
            value = shift = 0
    assert shift == 0
    found, x, y = [], 0, 0
    for dx, dy in zip(numbers[::2], numbers[1::2], strict=True):
        x, y = x + dx, y + dy
        found.append((x, y))
    return found
