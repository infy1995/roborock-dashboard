"""The made-up house of the simulated vacuum: its rooms, its dock and its map.

Seven rooms on one floor, a hallway between two rows of rooms, the dock at
the hallway's west end, and obstacles the robot saw, most with a photo.
`House.map_bytes` draws the robot's map file (map v1) of a moment of a clean:
the rooms and their walls, the obstacles, the path so far, the robot and the
dock. Core's map parser reads it as it reads a robot's.

Map units are millimetres; a cell of the map's picture is 50 mm wide. Rows of
the picture count from the south, as the robot's map does.
"""

from __future__ import annotations

import struct
from dataclasses import dataclass, field, replace
from typing import NamedTuple

from tests.map_helpers import (
    block,
    grid_block,
    map_file,
    patrol_points_block,
    photo_obstacle,
    photo_obstacles_block,
    with_digest,
)

# Cell size of the map's picture, in millimetres.
CELL_MM = 50

# Pixel values of the map's picture (core's map parser reads them so).
_OUTSIDE = 0x00
_WALL = 0x01

# Block types of a map file.
_CHARGER = 1
_PATH = 3
_ROBOT = 8
_FLOORS = 24
_TASK_ROOMS = 11
_NO_GO = 9
_WALLS = 10
_NO_MOP = 12
_DRAWN_CARPETS = 22
_FURNITURE = 25
_PLANKS = 32
_CARPET_ZONES = 39
_DIRTY_PLACES = 42

# The length of a photo's id on the robot's map, in ASCII characters.
PHOTO_ID_LENGTH = 16


def _corners(shape: tuple[Point, ...]) -> bytes:
    return b"".join(struct.pack("<HH", *point) for point in shape)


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
    """The dock, which washes the mop and empties the dust bin."""

    position: Point
    angle: int = 90


@dataclass(frozen=True)
class Obstacle:
    """An obstacle the robot saw: its place, its type and its photo, if any."""

    # The place in millimetres, as the robot's map holds it.
    x: int
    y: int
    # The obstacle type code of the map (parsing/obstacles.py, OBSTACLE_KEYS).
    kind: int
    # The robot's id of its photo, 16 ASCII characters; None without a photo.
    photo_id: str | None
    # How sure the robot was, in percent; the map holds it as tenths.
    accuracy: int = 80

    def record(self) -> bytes:
        """Return the obstacle as a record of the map's block of photo obstacles."""
        name = bytes(PHOTO_ID_LENGTH)
        if self.photo_id is not None:
            name = self.photo_id.encode("ascii")
            assert len(name) == PHOTO_ID_LENGTH, self.photo_id
        return photo_obstacle(
            self.x, self.y, self.kind, name, numbers=(self.accuracy, 10)
        )


@dataclass
class MapState:
    """What the map shows at a moment: the path, the robot and the obstacles.

    `obstacles` None shows those of the house (`House.obstacles`). `task_rooms`
    are those of the room clean that runs. `dirty` are the places it found dirty, each
    the robot's number of its kind and its corners. `patrol` is the id of the task of
    a patrol and `patrol_points` where it took how many photos; `video` says of which
    kind.
    """

    path: list[Point] = field(default_factory=list)
    robot: Point | None = None
    angle: int = 90
    obstacles: tuple[Obstacle, ...] | None = None
    task_rooms: tuple[int, ...] = ()
    dirty: tuple[tuple[int, tuple[Point, ...]], ...] = ()
    patrol: int = 0
    patrol_points: tuple[tuple[Point, int], ...] = ()
    video: bool = True


@dataclass(frozen=True)
class House:
    """The rooms, their place on the map, and the dock."""

    rooms: dict[int, str]
    rects: dict[int, Rect]
    # The room type code (field 422 of a room's start), where one is known.
    room_types: dict[int, int]
    # The floor of a room by the robot's code (3 wood, 4 tiles), where it tells one.
    floors: dict[int, int]
    hallway: int
    dock: Dock
    # The obstacles on the map; `moving` (a photo id) is the one that the
    # robot sees again at `moved_to` (`House.moved`).
    obstacles: tuple[Obstacle, ...] = ()
    moving: str | None = None
    moved_to: Point | None = None
    # What the user drew in the app, by corners: no-go zones, no-mop zones, walls.
    no_go: tuple[tuple[Point, ...], ...] = ()
    no_mop: tuple[tuple[Point, ...], ...] = ()
    walls: tuple[tuple[Point, ...], ...] = ()
    # The rooms whose planks lie from south to north; the others lie from west to east.
    turned_floors: tuple[int, ...] = ()
    # The carpets, by corners: those that the user drew, and those the robot found.
    drawn_carpets: tuple[tuple[Point, ...], ...] = ()
    found_carpets: tuple[tuple[Point, ...], ...] = ()
    # The furniture: the robot's number of its kind, and its corners.
    furniture: tuple[tuple[int, tuple[Point, ...]], ...] = ()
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

    def moved(self) -> tuple[Obstacle, ...]:
        """Return the obstacles with the moving one seen again at its other place."""
        assert self.moved_to is not None
        return tuple(
            replace(o, x=self.moved_to.x, y=self.moved_to.y)
            if o.photo_id == self.moving
            else o
            for o in self.obstacles
        )

    def floor_cells(self, room: int) -> int:
        """Return the number of floor cells of a room (inside its walls)."""
        x0, y0, x1, y1 = self.rects[room]
        return (x1 - x0 - 2) * (y1 - y0 - 2)

    def area_mm2(self, room: int) -> int:
        """Return the floor area of a room in mm², as a record counts it."""
        return self.floor_cells(room) * CELL_MM * CELL_MM

    @staticmethod
    def rect_area_mm2(zone: Rect) -> int:
        """Return the area of a zone of cells in mm² (a zone has no walls)."""
        x0, y0, x1, y1 = zone
        return (x1 - x0) * (y1 - y0) * CELL_MM * CELL_MM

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
        return self.sweep_rect(self.rects[room], lanes)

    def sweep_rect(self, rect: Rect, lanes: int = 4) -> list[Point]:
        """Return the robot's path over cells `rect`, 3 cells inside its edges."""
        x0, y0, x1, y1 = rect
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

    def _floor_blocks(self) -> list[bytes]:
        """Return the blocks of the floors and of what lies or stands on them."""
        # The robot tells the carpets that the user drew among its own, too.
        carpets = (*self.drawn_carpets, *self.found_carpets)
        return [
            # One byte for each room number, 0 where the robot tells nothing.
            block(_FLOORS, bytes(self.floors.get(room, 0) for room in range(32))),
            block(
                _PLANKS,
                b"".join(struct.pack("<BH", room, 90) for room in self.turned_floors),
            ),
            block(
                _DRAWN_CARPETS,
                b"".join(map(_corners, self.drawn_carpets)),
                count=len(self.drawn_carpets),
            ),
            block(
                _CARPET_ZONES,
                b"".join(map(_corners, carpets)) + bytes(4 * len(carpets)),
                count=len(carpets),
            ),
            block(
                _FURNITURE,
                b"".join(
                    _corners(shape) + struct.pack("<HB4x", 0, kind)
                    for kind, shape in self.furniture
                ),
                count=len(self.furniture),
            ),
        ]

    def map_bytes(self, state: MapState) -> bytes:
        """Return the map file (map v1) of the house as `state` shows it.

        Built with `tests/map_helpers.py`, with the digest block that ends a
        robot's map.
        """
        dock = self.dock
        robot = state.robot or dock.position
        path = b"".join(struct.pack("<HH", x, y) for x, y in state.path)
        obstacles = self.obstacles if state.obstacles is None else state.obstacles
        rooms = state.task_rooms
        task = [block(_TASK_ROOMS, bytes(rooms), count=len(rooms))] if rooms else []
        if state.dirty:
            task.append(
                block(
                    _DIRTY_PLACES,
                    b"".join(
                        struct.pack("<H", kind) + _corners(shape)
                        for kind, shape in state.dirty
                    ),
                    count=len(state.dirty),
                )
            )
        points = [(*place, photos) for place, photos in state.patrol_points]
        if points:
            task.append(patrol_points_block(state.patrol, *points, video=state.video))
        data = map_file(
            block(_CHARGER, struct.pack("<iii", *dock.position, dock.angle)),
            grid_block(
                self.width, self.height, self._pixels(), origin=(self.top, self.left)
            ),
            photo_obstacles_block(*(o.record() for o in obstacles)),
            # The number of points, their size in bytes (4) and the angle (0).
            block(
                _PATH,
                path,
                count=len(state.path),
                header_extra=struct.pack("<II", 4, 0),
            ),
            block(_ROBOT, struct.pack("<iii", *robot, state.angle)),
            *task,
            *(
                block(
                    kind,
                    b"".join(map(_corners, shapes)),
                    count=len(shapes),
                )
                for kind, shapes in (
                    (_NO_GO, self.no_go),
                    (_WALLS, self.walls),
                    (_NO_MOP, self.no_mop),
                )
            ),
            *self._floor_blocks(),
        )
        return with_digest(data)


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

# A zone of the living room, in front of the sofa, cleaned on its own.
SOFA = Rect(20, 80, 50, 104)

# Made-up photo ids, in the robot's length.
PET = "sim0000000000001"
PET_WASTE = "sim0000000000002"
SHOE = "sim0000000000003"
PLANT = "sim0000000000004"
FABRIC = "sim0000000000005"
WIRE = "sim0000000000006"


def _corner(x: int, y: int) -> Point:
    """Return the corner of cell (x, y) of the picture in millimetres.

    A corner lies on a whole pixel of core's picture.
    """
    return Point((400 + x) * CELL_MM, (400 + y) * CELL_MM)


def _obstacle(
    cell: tuple[int, int], kind: int, photo_id: str | None, accuracy: int
) -> Obstacle:
    return Obstacle(*_corner(*cell), kind=kind, photo_id=photo_id, accuracy=accuracy)


# The obstacles of the map, in cells of the picture (rows from the south), with
# the cases a card must draw right (card/e2e): three so close in the living
# room that one pin holds them until the map is zoomed in, one at the top edge
# (by the bedroom's north wall), one at the right edge (by the office's east wall),
# the wire that moves (`House.moved`) and a power strip without a photo. All lie
# more than 600 mm from the dock, which hides what is near it.
_OBSTACLES = (
    _obstacle((28, 96), 49, PET, 86),
    _obstacle((32, 97), 1, PET_WASTE, 72),
    _obstacle((36, 96), 2, SHOE, 91),
    _obstacle((120, 120), 65, PLANT, 64),
    _obstacle((180, 30), 10, FABRIC, 69),
    _obstacle((26, 20), 0, WIRE, 80),
    _obstacle((110, 30), 5, None, 77),
)


def _box(x0: int, y0: int, x1: int, y1: int) -> tuple[Point, ...]:
    """Return the corners of cells ``x0 <= x < x1``, ``y0 <= y < y1``."""
    return _corner(x0, y0), _corner(x1, y0), _corner(x1, y1), _corner(x0, y1)


# A dry place in the living room and a wet one in the bedroom, by the robot's numbers
# (any but 64 is wet; made up). On the map of the cleans that found them only.
DIRTY = ((64, _box(56, 102, 74, 115)), (65, _box(142, 77, 162, 91)))

# The furniture, by the robot's numbers.
_TELEVISION, _TOILET, _BED, _SOFA, _DINNER_TABLE = 43, 44, 45, 46, 47
_WARDROBE, _CHAIR, _PLANT_POT = 51, 63, 68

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
    floors={KITCHEN: 4, BATHROOM: 4, LIVING_ROOM: 3, BEDROOM: 3, DINING_ROOM: 3},
    hallway=HALLWAY,
    dock=Dock(position=Point((400 + 5) * CELL_MM, (400 + 64) * CELL_MM)),
    obstacles=_OBSTACLES,
    moving=WIRE,
    # Seen again in the living room, near the top of the picture.
    moved_to=_corner(60, 112),
    # Two no-go zones (the second too small for its sign
    # on a phone), a no-mop zone that is turned and a wall across the dining room.
    no_go=(
        (_corner(148, 101), _corner(168, 101), _corner(168, 120), _corner(148, 120)),
        (_corner(4, 4), _corner(10, 4), _corner(10, 10), _corner(4, 10)),
    ),
    no_mop=((_corner(60, 75), _corner(80, 73), _corner(82, 93), _corner(62, 95)),),
    walls=((_corner(53, 14), _corner(95, 18)),),
    turned_floors=(DINING_ROOM,),
    # Under the pins of the living room, and a turned one in the office.
    drawn_carpets=(_box(14, 82, 46, 104),),
    found_carpets=(
        (_corner(132, 16), _corner(152, 12), _corner(156, 30), _corner(136, 34)),
    ),
    furniture=(
        (_SOFA, _box(12, 108, 42, 121)),
        # Too low for its icon, but not too narrow.
        (_TELEVISION, _box(16, 73, 40, 77)),
        (_BED, _box(90, 98, 114, 121)),
        (_WARDROBE, _box(170, 76, 181, 100)),
        (_DINNER_TABLE, _box(66, 36, 84, 48)),
        (_TOILET, _box(98, 44, 108, 57)),
        # Turned, and one too small for its icon.
        (
            _CHAIR,
            (_corner(160, 40), _corner(170, 44), _corner(166, 54), _corner(156, 50)),
        ),
        (_PLANT_POT, _box(6, 50, 10, 54)),
    ),
)
