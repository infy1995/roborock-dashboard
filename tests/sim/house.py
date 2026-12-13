"""The made-up house of the simulated vacuum: its rooms, its dock and its map.

Seven rooms on one floor, a hallway between two rows of rooms, and the dock at
the hallway's west end. `House.map_bytes` draws the robot's map file (map v1)
of a moment of a clean: the rooms and their walls, the path so far, the robot
and the dock. Core's map parser reads it as it reads a robot's.

Map units are millimetres; a cell of the map's picture is 50 mm wide. Rows of
the picture count from the south, as the robot's map does.
"""

from __future__ import annotations

import hashlib
import struct
from dataclasses import dataclass, field
from typing import NamedTuple

from tests.map_helpers import block, grid_block, map_file

# Cell size of the map's picture, in millimetres.
CELL_MM = 50

# Pixel values of the map's picture (core's map parser reads them so).
_OUTSIDE = 0x00
_WALL = 0x01

# Block types of a map file.
_CHARGER = 1
_PATH = 3
_ROBOT = 8
_DIGEST = 1024


class Point(NamedTuple):
    """A place on the map, in millimetres."""

    x: int
    y: int


class Rect(NamedTuple):
    """Cells ``x0 <= x < x1``, ``y0 <= y < y1`` of the picture, walls included."""

    x0: int
    y0: int
    x1: int
    y1: int


@dataclass(frozen=True)
class Dock:
    """The dock: where it stands and what it does after a clean."""

    position: Point
    angle: int = 90
    washes_mop: bool = True
    empties_dust: bool = True


@dataclass
class MapState:
    """What the map shows at a moment: the path so far and the robot's pose."""

    path: list[Point] = field(default_factory=list)
    robot: Point | None = None
    angle: int = 90


@dataclass(frozen=True)
class House:
    """The rooms, their place on the map, and the dock."""

    rooms: dict[int, str]
    rects: dict[int, Rect]
    # The room type code (field 422 of a room's start), where one is known.
    room_types: dict[int, int]
    hallway: int
    dock: Dock
    # The picture's place on the robot's map and its size, in cells.
    left: int = 400
    top: int = 400
    width: int = 184
    height: int = 124

    def to_mm(self, x: float, y: float) -> Point:
        """Return the middle of cell (x, y) of the picture in millimetres."""
        return Point(
            int((self.left + x) * CELL_MM + CELL_MM // 2),
            int((self.top + y) * CELL_MM + CELL_MM // 2),
        )

    def floor_cells(self, room: int) -> int:
        """Return the number of floor cells of a room (inside its walls)."""
        x0, y0, x1, y1 = self.rects[room]
        return (x1 - x0 - 2) * (y1 - y0 - 2)

    def area_mm2(self, room: int) -> int:
        """Return the floor area of a room in mm², as a record counts it."""
        return self.floor_cells(room) * CELL_MM * CELL_MM

    def center(self, room: int) -> Point:
        x0, y0, x1, y1 = self.rects[room]
        return self.to_mm((x0 + x1) / 2, (y0 + y1) / 2)

    def door(self, room: int) -> Point:
        """Return the hallway in front of a room's door."""
        x0, _, x1, _ = self.rects[room]
        _, hy0, _, hy1 = self.rects[self.hallway]
        return self.to_mm((x0 + x1) // 2, (hy0 + hy1) / 2)

    def sweep(self, room: int, lanes: int = 4) -> list[Point]:
        """Return the robot's path over a room: lanes from west to east and back."""
        x0, y0, x1, y1 = self.rects[room]
        points: list[Point] = []
        for lane in range(lanes):
            y = y0 + 3 + (y1 - y0 - 6) * lane / max(lanes - 1, 1)
            west, east = self.to_mm(x0 + 3, y), self.to_mm(x1 - 4, y)
            points.extend((west, east) if lane % 2 == 0 else (east, west))
        return points

    def _doors(self) -> set[tuple[int, int]]:
        """Return the wall cells that are doors: each room to the hallway."""
        cells: set[tuple[int, int]] = set()
        hy0 = self.rects[self.hallway].y0
        for room, (x0, y0, x1, y1) in self.rects.items():
            if room == self.hallway:
                continue
            # The wall that the room shares with the hallway, south or north.
            row = y1 - 1 if y0 < hy0 else y0
            mid = (x0 + x1) // 2
            cells.update((x, row) for x in range(mid - 4, mid + 4))
        return cells

    def _pixels(self) -> bytes:
        doors = self._doors()
        pixels = bytearray([_OUTSIDE]) * (self.width * self.height)
        for room, (x0, y0, x1, y1) in self.rects.items():
            floor = (room << 3) | 7
            for y in range(y0, y1):
                for x in range(x0, x1):
                    edge = x in (x0, x1 - 1) or y in (y0, y1 - 1)
                    wall = edge and (x, y) not in doors
                    pixels[x + self.width * y] = _WALL if wall else floor
        return bytes(pixels)

    def map_bytes(self, state: MapState) -> bytes:
        """Return the map file (map v1) of the house as `state` shows it.

        Built with `tests/map_helpers.py`; the digest block that ends a robot's
        map (a SHA-1 of all before it) is added here.
        """
        dock = self.dock
        robot = state.robot or dock.position
        path = b"".join(struct.pack("<HH", x, y) for x, y in state.path)
        data = map_file(
            block(_CHARGER, struct.pack("<iii", *dock.position, dock.angle)),
            grid_block(
                self.width, self.height, self._pixels(), origin=(self.top, self.left)
            ),
            # The number of points, their size in bytes (4) and the angle (0).
            block(
                _PATH,
                path,
                count=len(state.path),
                header_extra=struct.pack("<II", 4, 0),
            ),
            block(_ROBOT, struct.pack("<iii", *robot, state.angle)),
        ) + struct.pack("<HHI", _DIGEST, 8, 20)
        return data + hashlib.sha1(data, usedforsecurity=False).digest()


KITCHEN = 16
LIVING_ROOM = 17
HALLWAY = 18
BEDROOM = 19
BATHROOM = 20
DINING_ROOM = 21
OFFICE = 22

# Two rows of rooms with the hallway between them, two cells of outside around.
_RECTS = {
    KITCHEN: Rect(2, 2, 52, 58),
    DINING_ROOM: Rect(51, 2, 97, 58),
    BATHROOM: Rect(96, 2, 127, 58),
    OFFICE: Rect(126, 2, 182, 58),
    HALLWAY: Rect(2, 57, 182, 72),
    LIVING_ROOM: Rect(2, 71, 84, 122),
    BEDROOM: Rect(83, 71, 182, 122),
}

HOUSE = House(
    rooms={
        KITCHEN: "Kitchen",
        LIVING_ROOM: "Living room",
        HALLWAY: "Hallway",
        BEDROOM: "Bedroom",
        BATHROOM: "Bathroom",
        DINING_ROOM: "Dining room",
        OFFICE: "Office",
    },
    rects=_RECTS,
    # Made-up codes in the shape of the robot's: kitchen 14, corridor 8,
    # bathroom 15, study 9.
    room_types={KITCHEN: 14, HALLWAY: 8, BATHROOM: 15, OFFICE: 9},
    hallway=HALLWAY,
    dock=Dock(position=Point((400 + 5) * CELL_MM, (400 + 64) * CELL_MM)),
)
