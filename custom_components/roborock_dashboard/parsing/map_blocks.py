"""The blocks of a robot's map file, decoded into typed records.

Positions stay in millimetres, as the robot sends them; ``to_cells`` is the one
conversion to grid cells. Layouts were compared with the app plugin. A block is
decoded only once something needs it: every other block is kept as it came, in
``MapData.raw``, and one that does not fit its layout is kept there too, with a
``Problem`` that names the reason (``length``, ``header``, ``size`` or
``records``, too many of them) and never holds any of its bytes.
"""

from collections.abc import Callable, Iterator
from collections.abc import Set as AbstractSet
from dataclasses import dataclass, field
from enum import Enum, IntEnum
from typing import Any

from .map_file import MapBlock, MapFile

# Millimetres in one cell of the grid.
MM_PER_CELL = 50
# The largest grid taken: its size comes from the robot.
MAX_GRID_CELLS = 4_000_000
# The most records one block may decode into.
MAX_RECORDS = 1_000_000

# The grid header ends in top, left, height and width, u32 each, and holds the
# fixed 8 bytes before them.
_GRID_FIELDS_SIZE = 16
_GRID_HEADER_MIN = 8 + _GRID_FIELDS_SIZE

# The values of a grid cell.
_CELL_OUTSIDE = 0x00
_CELL_WALL = 0x01
_CELL_SCAN = 0x07
_CELL_INSIDE = 0xFF
_CELL_LOW_BITS = 0x07
_CELL_ROOM_SHIFT = 3
_LOW_GREY_WALL = 0
_LOW_SECOND_WALL = 1
_LOW_FLOOR = 7
# The cell values that are the floor of a room: the low three bits are 7, but
# not the scan (7) and not the inside without a room (0xFF).
_ROOM_VALUES = frozenset(range(15, 255, 8))

# The sizes of what the blocks hold, in bytes.
_POSE_SHORT_SIZE = 8
_POSE_SIZE = 12
_POINT_SIZE = 4
ZONE_SIZE = 8
QUAD_SIZE = 16
_ROOM_SIZE = 1
_PLAIN_OBSTACLE_SIZE = 5
_IGNORED_PHOTO_OBSTACLE_SIZE = 6
# A path header: the fixed 8 bytes, the number of points, the size of a point
# and the angle. The number of points is not read: the payload says it.
_PATH_HEADER_SKIP = 12
# What a record of the photo obstacles holds by its size: the place (4), the
# type (6), two numbers (10), and from 12 the robot's name of the photo.
_OBSTACLE_PLACE_SIZE = 4
_OBSTACLE_TYPE_SIZE = 6
_OBSTACLE_NUMBERS_SIZE = 10
_OBSTACLE_NAMED_SIZE = 28
_OBSTACLE_NAME_GAP = 2
_OBSTACLE_NAME_SIZE = 16
_AUTO_ZONE_SIZE = 18
_AUTO_ZONE_TAIL_SIZE = 8
FURNITURE_SIZE = 23
_FURNITURE_FLAGS = 5
_PLANK_SIZE = 3
MODE_ZONE_SIZE = QUAD_SIZE + 4
_DIRTY_SIZE = 2 + QUAD_SIZE
# The robot's name of a photo stands behind the area.
_DIRTY_NAMED_SIZE = _DIRTY_SIZE + 16
_PATH_KIND_SIZE = 1
_WHOLE_INTEGER_MAX_SIZE = 8

# The bits of a carpet flag.
_FLAG_CARPET = 1
_FLAG_REMOVED_BORDER = 8
_FLAG_REMOVED_AREA = 16
_FLAGS_REMOVED = _FLAG_REMOVED_BORDER | _FLAG_REMOVED_AREA
_FLAGS_KNOWN = _FLAG_CARPET | _FLAGS_REMOVED
# By the flag of a cell: 1 for a carpet that is not removed.
_DRAWN_CARPET = bytes(
    int(bool(value & _FLAG_CARPET) and not value & _FLAGS_REMOVED)
    for value in range(256)
)

# The type of a dirty place that is dry; any other is wet.
_DRY_TYPE = 64


class MapBlockError(ValueError):
    """A block does not fit its layout. ``reason`` is a fixed word, never bytes."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class _Reader:
    """Reads little endian integers one after the other from some bytes."""

    def __init__(self, data: bytes, reason: str = "length") -> None:
        self._data = data
        self._reason = reason
        self._position = 0

    def take(self, size: int) -> bytes:
        end = self._position + size
        if end > len(self._data):
            raise MapBlockError(self._reason)
        chunk = self._data[self._position : end]
        self._position = end
        return chunk

    def skip(self, size: int) -> None:
        self.take(size)

    def u8(self) -> int:
        return self.take(1)[0]

    def u16(self) -> int:
        return int.from_bytes(self.take(2), "little")

    def u32(self) -> int:
        return int.from_bytes(self.take(4), "little")

    def i32(self) -> int:
        return int.from_bytes(self.take(4), "little", signed=True)


@dataclass(frozen=True, slots=True)
class MapPoint:
    """A place on the map, in millimetres."""

    x: int
    y: int


class CellKind(Enum):
    """What a cell of the grid is."""

    OUTSIDE = "outside"
    WALL = "wall"
    # Inside the home, in no room.
    INSIDE = "inside"
    SCAN = "scan"
    GREY_WALL = "grey_wall"
    SECOND_WALL = "second_wall"
    FLOOR = "floor"
    UNKNOWN = "unknown"


_SPECIAL_CELLS = {
    _CELL_OUTSIDE: CellKind.OUTSIDE,
    _CELL_WALL: CellKind.WALL,
    _CELL_SCAN: CellKind.SCAN,
    _CELL_INSIDE: CellKind.INSIDE,
}
_LOW_BITS_KINDS = {
    _LOW_GREY_WALL: CellKind.GREY_WALL,
    _LOW_SECOND_WALL: CellKind.SECOND_WALL,
    _LOW_FLOOR: CellKind.FLOOR,
}


def classify_cell(value: int) -> CellKind:
    """Return what a cell value is, as the library's map parser reads it."""
    kind = _SPECIAL_CELLS.get(value)
    if kind is None:
        kind = _LOW_BITS_KINDS.get(value & _CELL_LOW_BITS, CellKind.UNKNOWN)
    return kind


def room_of(value: int) -> int | None:
    """Return the room number of a floor cell, ``None`` for any other cell."""
    if classify_cell(value) is CellKind.FLOOR:
        return value >> _CELL_ROOM_SHIFT
    return None


@dataclass(frozen=True)
class MapGrid:
    """The cells of the map: ``width * height`` bytes, row 0 the lowest (y up).

    ``top`` and ``left`` are the place of the cell (0, 0) in cells of the whole
    map's frame.
    """

    top: int
    left: int
    height: int
    width: int
    cells: bytes = field(repr=False)

    def cell(self, x: int, y: int) -> int:
        """Return a cell's value; the places outside the grid read as 0."""
        if 0 <= x < self.width and 0 <= y < self.height:
            return self.cells[y * self.width + x]
        return _CELL_OUTSIDE

    def room_bounds(
        self, removed: AbstractSet[int] = frozenset()
    ) -> dict[int, tuple[int, int, int, int]]:
        """Return the box of each room as (min x, min y, max x, max y) in cells.

        Cells whose index is in ``removed`` count for nothing.
        """
        cells = bytearray(self.cells)
        for index in removed:
            if 0 <= index < len(cells):
                cells[index] = _CELL_OUTSIDE
        width = self.width
        # Whole lines are searched, along the shorter side, so the number of
        # steps stays small whatever the shape.
        by_rows = self.height <= width
        boxes: dict[int, list[int]] = {}
        for number in range(self.height if by_rows else width):
            line = (
                cells[number * width : (number + 1) * width]
                if by_rows
                else (cells[number::width])
            )
            for value in _ROOM_VALUES & set(line):
                low, high = line.find(value), line.rfind(value)
                x0, y0, x1, y1 = (
                    (low, number, high, number)
                    if by_rows
                    else (number, low, number, high)
                )
                box = boxes.setdefault(value, [x0, y0, x1, y1])
                box[0], box[1] = min(box[0], x0), min(box[1], y0)
                box[2], box[3] = max(box[2], x1), max(box[3], y1)
        return {
            value >> _CELL_ROOM_SHIFT: (box[0], box[1], box[2], box[3])
            for value, box in sorted(boxes.items())
        }


def to_cells(point: MapPoint, grid: MapGrid) -> tuple[float, float]:
    """Return a point's place in cells of the grid, as fractions.

    Whole numbers are the corners of cells, so the middle of a cell is at
    ``.5``. The row of a picture drawn with y up is ``grid.height`` minus the
    second number.
    """
    return point.x / MM_PER_CELL - grid.left, point.y / MM_PER_CELL - grid.top


def decode_grid(block: MapBlock) -> MapGrid:
    """Decode the grid block.

    The fields are read from the end of the header, as the library does. That
    equals reading from its start for the 28 bytes a Saros sends; for a longer
    header which of the two is right has not been checked on real data.
    """
    if len(block.header) < _GRID_HEADER_MIN:
        raise MapBlockError("header")
    reader = _Reader(block.header[-_GRID_FIELDS_SIZE:], "header")
    top, left, height, width = (reader.u32() for _ in range(4))
    if not 0 < width * height <= MAX_GRID_CELLS:
        raise MapBlockError("size")
    if len(block.payload) != width * height:
        raise MapBlockError("length")
    return MapGrid(top, left, height, width, block.payload)


@dataclass(frozen=True)
class CarpetFlags:
    """The flags of the carpet block: one byte for each cell of the grid.

    The bytes are kept as they came; the sets of the cell indexes they mark are
    built when asked for, so that decoding costs no memory for each cell.
    """

    flags: bytes = field(repr=False)

    def _marked(self, mask: int) -> frozenset[int]:
        return frozenset(i for i, value in enumerate(self.flags) if value & mask)

    @property
    def carpet(self) -> frozenset[int]:
        """Cells with the carpet bit, as the library counts them: removed too."""
        return self._marked(_FLAG_CARPET)

    @property
    def removed(self) -> frozenset[int]:
        """Cells of a removed border or a removed area."""
        return self._marked(_FLAGS_REMOVED)

    @property
    def drawn(self) -> bytes:
        """One byte for each cell, 1 for a carpet that is not removed, else 0."""
        return self.flags.translate(_DRAWN_CARPET)

    @property
    def unknown_bits(self) -> frozenset[int]:
        """Cells with any other bit set."""
        return self._marked(~_FLAGS_KNOWN)

    @property
    def visible_carpet(self) -> frozenset[int]:
        """The carpet cells to draw: a removed cell is never one."""
        return frozenset(index for index, value in enumerate(self.drawn) if value)


def decode_carpet_flags(payload: bytes) -> CarpetFlags:
    """Decode the carpet block: one flag byte per cell of the grid.

    A block longer than the largest grid cannot belong to one.
    """
    if len(payload) > MAX_GRID_CELLS:
        raise MapBlockError("length")
    return CarpetFlags(payload)


def floor_material(materials: bytes | None, room: int) -> int | None:
    """Return the floor material code of a room, ``None`` where there is none.

    The index is the room number. The codes 3 and 4 are our reading of one real
    map, not a list of kinds.
    """
    if materials is None or not 0 <= room < len(materials):
        return None
    return materials[room]


@dataclass(frozen=True, slots=True)
class MapPose:
    """The place and heading of the robot or the charger, in millimetres."""

    x: int
    y: int
    # As the robot sends it (a signed number), ``None`` in a short block.
    angle: int | None


@dataclass(frozen=True)
class MapPath:
    """A path: the points of it, in the order the robot passed them."""

    # The bytes of one point in the block, of which the first four are the place.
    point_size: int
    angle: int
    points: tuple[MapPoint, ...]


@dataclass(frozen=True, slots=True)
class MapZone:
    """A rectangle given by two corners."""

    x0: int
    y0: int
    x1: int
    y1: int


@dataclass(frozen=True, slots=True)
class MapQuad:
    """An area given by four corners."""

    points: tuple[MapPoint, ...]


@dataclass(frozen=True, slots=True)
class MapWall:
    """A line from one point to another."""

    x0: int
    y0: int
    x1: int
    y1: int


@dataclass(frozen=True, slots=True)
class MapObstacleRecord:
    """An obstacle of the map, as the block holds it.

    ``u1`` and ``u2`` are two numbers whose ratio is the robot's confidence.
    """

    x: int
    y: int
    type: int | None
    u1: int | None
    u2: int | None
    # The robot's name of the photo, byte for byte: never shown, never logged.
    photo_id: str | None = field(repr=False)


def _readers(payload: bytes, stride: int) -> Iterator[_Reader]:
    for start in range(0, len(payload), stride):
        yield _Reader(payload[start : start + stride])


def _each[T](
    block: MapBlock, stride: int, read: Callable[[_Reader], T]
) -> tuple[T, ...]:
    """Read the records of a block, ``stride`` bytes each.

    The payload says how many there are; a count in the header, which the real
    robot omits on several blocks, must agree with it.
    """
    _record_count(block, stride)
    return tuple(read(reader) for reader in _readers(block.payload, stride))


def _record_count(block: MapBlock, stride: int) -> int:
    """Return how many ``stride`` byte records the payload holds, if it agrees."""
    count, rest = divmod(len(block.payload), stride)
    if count > MAX_RECORDS:
        raise MapBlockError("records")
    if rest or (block.count is not None and block.count != count):
        raise MapBlockError("length")
    return count


def _point(reader: _Reader) -> MapPoint:
    return MapPoint(reader.u16(), reader.u16())


def _zone(reader: _Reader) -> MapZone:
    return MapZone(reader.u16(), reader.u16(), reader.u16(), reader.u16())


def _wall(reader: _Reader) -> MapWall:
    return MapWall(reader.u16(), reader.u16(), reader.u16(), reader.u16())


def _quad(reader: _Reader) -> MapQuad:
    return MapQuad(tuple(_point(reader) for _ in range(4)))


def decode_pose(block: MapBlock) -> MapPose:
    """Decode the robot or the charger: 8 bytes, or 12 with the angle."""
    if len(block.payload) not in (_POSE_SHORT_SIZE, _POSE_SIZE):
        raise MapBlockError("length")
    reader = _Reader(block.payload)
    x, y = reader.u32(), reader.u32()
    angle = reader.i32() if len(block.payload) == _POSE_SIZE else None
    return MapPose(x, y, angle)


def decode_path(block: MapBlock) -> MapPath:
    """Decode a path: the number of points is the payload over their size."""
    header = _Reader(block.header, "header")
    header.skip(_PATH_HEADER_SKIP)
    size, angle = header.u32(), header.u32()
    if not block.payload:
        return MapPath(size, angle, ())
    if size < _POINT_SIZE or len(block.payload) % size:
        raise MapBlockError("size")
    if len(block.payload) // size > MAX_RECORDS:
        raise MapBlockError("records")
    return MapPath(
        size, angle, tuple(_point(reader) for reader in _readers(block.payload, size))
    )


def decode_zones(block: MapBlock) -> tuple[MapZone, ...]:
    """Decode the rectangles of a block."""
    return _each(block, ZONE_SIZE, _zone)


def decode_point(block: MapBlock) -> MapPoint:
    """Decode a block that is one point."""
    if len(block.payload) != _POINT_SIZE:
        raise MapBlockError("length")
    return _point(_Reader(block.payload))


def decode_quads(block: MapBlock) -> tuple[MapQuad, ...]:
    """Decode the four-cornered areas of a block."""
    return _each(block, QUAD_SIZE, _quad)


def decode_walls(block: MapBlock) -> tuple[MapWall, ...]:
    """Decode the walls of a block."""
    return _each(block, ZONE_SIZE, _wall)


def decode_selected_rooms(block: MapBlock) -> tuple[int, ...]:
    """Decode the room numbers of a block, one byte each."""
    return _each(block, _ROOM_SIZE, _Reader.u8)


def _plain_obstacle(reader: _Reader) -> MapObstacleRecord:
    return MapObstacleRecord(reader.u16(), reader.u16(), reader.u8(), None, None, None)


def _ignored_photo_obstacle(reader: _Reader) -> MapObstacleRecord:
    # The sixth byte is not read.
    return MapObstacleRecord(reader.u16(), reader.u16(), reader.u8(), None, None, None)


def decode_plain_obstacles(block: MapBlock) -> tuple[MapObstacleRecord, ...]:
    """Decode the obstacles of the old form: place and a one byte type."""
    return _each(block, _PLAIN_OBSTACLE_SIZE, _plain_obstacle)


def decode_ignored_photo_obstacles(block: MapBlock) -> tuple[MapObstacleRecord, ...]:
    """Decode the ignored obstacles that had a photo: a one byte type, too."""
    return _each(block, _IGNORED_PHOTO_OBSTACLE_SIZE, _ignored_photo_obstacle)


def _photo_name(raw: bytes) -> str | None:
    """Return the robot's name of a photo, ``None`` if it has none."""
    if raw[0] == 0:
        return None
    try:
        return raw.decode("ascii")
    except UnicodeDecodeError:
        return None


def _photo_obstacle(reader: _Reader, size: int) -> MapObstacleRecord:
    x, y = reader.u16(), reader.u16()
    kind = reader.u16() if size >= _OBSTACLE_TYPE_SIZE else None
    u1 = u2 = None
    if size >= _OBSTACLE_NUMBERS_SIZE:
        u1, u2 = reader.u16(), reader.u16()
    photo_id = None
    if size == _OBSTACLE_NAMED_SIZE:
        reader.skip(_OBSTACLE_NAME_GAP)
        photo_id = _photo_name(reader.take(_OBSTACLE_NAME_SIZE))
    return MapObstacleRecord(x, y, kind, u1, u2, photo_id)


def decode_photo_obstacles(block: MapBlock) -> tuple[MapObstacleRecord, ...]:
    """Decode the obstacles with a photo, as the library does.

    The size of a record is the payload over ``num``, and decides what it holds,
    so unlike the others the count is needed unless the payload is empty.
    """
    count = block.count
    if not block.payload:
        if count:
            raise MapBlockError("length")
        return ()
    if count is None:
        raise MapBlockError("header")
    if count == 0:
        raise MapBlockError("length")
    size, rest = divmod(len(block.payload), count)
    if rest or size < _OBSTACLE_PLACE_SIZE:
        raise MapBlockError("length")
    return tuple(
        _photo_obstacle(reader, size) for reader in _readers(block.payload, size)
    )


@dataclass(frozen=True, slots=True)
class AutoZone:
    """A zone the robot made by itself, with the number it gave it."""

    id: int
    zone: MapZone
    # The last 8 bytes of the record, whose meaning is not known.
    tail: bytes = field(repr=False)


@dataclass(frozen=True, slots=True)
class Furniture:
    """A piece of furniture: its corners, a number and five small values."""

    quad: MapQuad
    value: int
    flags: tuple[int, ...]


@dataclass(frozen=True, slots=True)
class PlankDirection:
    """The direction of the planks of the floor of a room."""

    room: int
    angle: int


@dataclass(frozen=True, slots=True)
class CarpetModeZone:
    """An area with its own setting for the carpet."""

    quad: MapQuad
    mode: int


def _auto_zone(reader: _Reader) -> AutoZone:
    return AutoZone(reader.u16(), _zone(reader), reader.take(_AUTO_ZONE_TAIL_SIZE))


def _furniture(reader: _Reader) -> Furniture:
    quad = _quad(reader)
    value = reader.u16()
    return Furniture(quad, value, tuple(reader.u8() for _ in range(_FURNITURE_FLAGS)))


def _plank_direction(reader: _Reader) -> PlankDirection:
    return PlankDirection(reader.u8(), reader.u16())


def decode_auto_zones(block: MapBlock) -> tuple[AutoZone, ...]:
    """Decode the zones the robot made: 18 bytes each."""
    return _each(block, _AUTO_ZONE_SIZE, _auto_zone)


def decode_furniture(block: MapBlock) -> tuple[Furniture, ...]:
    """Decode the furniture: exactly 23 bytes each."""
    return _each(block, FURNITURE_SIZE, _furniture)


def decode_plank_directions(block: MapBlock) -> tuple[PlankDirection, ...]:
    """Decode the plank directions: 3 bytes each, counted by the payload.

    A real block has no count in its header; one that has a count must agree.
    """
    return _each(block, _PLANK_SIZE, _plank_direction)


def decode_carpet_mode_zones(block: MapBlock) -> tuple[CarpetModeZone, ...]:
    """Decode the carpet mode zones: all the quads first, then all the modes."""
    count = _record_count(block, MODE_ZONE_SIZE)
    reader = _Reader(block.payload)
    quads = [_quad(reader) for _ in range(count)]
    return tuple(CarpetModeZone(quad, reader.u32()) for quad in quads)


@dataclass(frozen=True, slots=True)
class DirtyPlace:
    """An area that the robot found dirty."""

    quad: MapQuad
    # Dry dirt; else it is wet.
    is_dry: bool


def _dirty_place(reader: _Reader) -> DirtyPlace:
    is_dry = reader.u16() == _DRY_TYPE
    return DirtyPlace(_quad(reader), is_dry)


def decode_dirty_places(
    block: MapBlock, most: int = MAX_RECORDS
) -> tuple[DirtyPlace, ...]:
    """Decode the dirty places: 18 bytes each, or 34 with the name of a photo.

    The name is never read. Not yet seen on a real robot. Over ``most`` nothing is
    decoded.
    """
    stride = _DIRTY_NAMED_SIZE if block.type == BlockType.DIRTY_PHOTOS else _DIRTY_SIZE
    if len(block.payload) // stride > most:
        raise MapBlockError(f"over {most}")
    return _each(block, stride, _dirty_place)


def decode_path_kind(block: MapBlock) -> int:
    """Decode the kind of the path: one byte."""
    if len(block.payload) != _PATH_KIND_SIZE:
        raise MapBlockError("length")
    return block.payload[0]


def decode_whole_integer(block: MapBlock) -> int:
    """Decode a block that is one little endian integer of 1 to 8 bytes."""
    if not 0 < len(block.payload) <= _WHOLE_INTEGER_MAX_SIZE:
        raise MapBlockError("length")
    return int.from_bytes(block.payload, "little")


def _payload(block: MapBlock) -> bytes:
    return block.payload


def _carpet_flags(block: MapBlock) -> CarpetFlags:
    return decode_carpet_flags(block.payload)


class BlockType(IntEnum):
    """The ids of the blocks that are decoded, by our own names."""

    CHARGER = 1
    GRID = 2
    PATH = 3
    GOTO_PATH = 4
    GOTO_PLANNED_PATH = 5
    CLEAN_ZONES = 6
    GOTO_TARGET = 7
    ROBOT = 8
    NO_GO_ZONES = 9
    VIRTUAL_WALLS = 10
    SELECTED_ROOMS = 11
    NO_MOP_ZONES = 12
    OBSTACLES = 13
    IGNORED_OBSTACLES = 14
    PHOTO_OBSTACLES = 15
    IGNORED_PHOTO_OBSTACLES = 16
    CARPET_FLAGS = 17
    MOP_PATH_FLAGS = 18
    NO_CARPET_ZONES = 19
    PATH_KIND = 20
    AUTO_ZONES = 21
    DRAWN_CARPETS = 22
    FLOOR_MATERIALS = 24
    FURNITURE = 25
    STATION_KIND = 26
    # Decoded by ``map_drawing`` only: the layout of the no-go zones.
    THRESHOLDS = 28
    PLANK_DIRECTIONS = 32
    STAMP = 33
    ZONE_QUADS_36 = 36
    CARPET_MODE_ZONES = 39
    # Decoded by ``map_drawing`` only, both: without and with the name of a photo.
    DIRTY_PLACES = 42
    DIRTY_PHOTOS = 45


@dataclass(frozen=True)
class Problem:
    """A block that did not fit its layout, and the fixed word for why."""

    type: int
    reason: str


@dataclass(frozen=True)
class MapData:
    """A map file decoded.

    A field is empty (``None`` or no items) when the file has no block for it or
    the block is a problem. Blocks not decoded, superseded by a later block of
    the same id or a problem are in ``raw``, in file order.
    """

    major: int
    minor: int
    index: int
    sequence: int
    grid: MapGrid | None = None
    carpet: CarpetFlags | None = None
    mop_path_flags: bytes | None = field(default=None, repr=False)
    charger: MapPose | None = None
    robot: MapPose | None = None
    path: MapPath | None = None
    goto_path: MapPath | None = None
    planned_path: MapPath | None = None
    clean_zones: tuple[MapZone, ...] = ()
    quad_zones: tuple[MapQuad, ...] = ()
    goto_target: MapPoint | None = None
    no_go_zones: tuple[MapQuad, ...] = ()
    no_mop_zones: tuple[MapQuad, ...] = ()
    no_carpet_zones: tuple[MapQuad, ...] = ()
    virtual_walls: tuple[MapWall, ...] = ()
    selected_rooms: tuple[int, ...] = ()
    obstacles: tuple[MapObstacleRecord, ...] = ()
    ignored_obstacles: tuple[MapObstacleRecord, ...] = ()
    photo_obstacles: tuple[MapObstacleRecord, ...] = ()
    ignored_photo_obstacles: tuple[MapObstacleRecord, ...] = ()
    floor_materials: bytes | None = field(default=None, repr=False)
    plank_directions: tuple[PlankDirection, ...] = ()
    auto_zones: tuple[AutoZone, ...] = ()
    drawn_carpets: tuple[MapQuad, ...] = ()
    carpet_mode_zones: tuple[CarpetModeZone, ...] = ()
    furniture: tuple[Furniture, ...] = ()
    station_kind: int | None = None
    stamp: int | None = None
    path_kind: int | None = None
    raw: tuple[MapBlock, ...] = field(default=(), repr=False)
    problems: tuple[Problem, ...] = ()
    # Whether the file was damaged at its end and only read as far as it held.
    truncated: bool = False


# The id of a block and, for it, the field of ``MapData`` it fills and how it is
# decoded.
_DECODERS: dict[int, tuple[str, Callable[[MapBlock], Any]]] = {
    BlockType.CHARGER: ("charger", decode_pose),
    BlockType.GRID: ("grid", decode_grid),
    BlockType.PATH: ("path", decode_path),
    BlockType.GOTO_PATH: ("goto_path", decode_path),
    BlockType.GOTO_PLANNED_PATH: ("planned_path", decode_path),
    BlockType.CLEAN_ZONES: ("clean_zones", decode_zones),
    BlockType.GOTO_TARGET: ("goto_target", decode_point),
    BlockType.ROBOT: ("robot", decode_pose),
    BlockType.NO_GO_ZONES: ("no_go_zones", decode_quads),
    BlockType.VIRTUAL_WALLS: ("virtual_walls", decode_walls),
    BlockType.SELECTED_ROOMS: ("selected_rooms", decode_selected_rooms),
    BlockType.NO_MOP_ZONES: ("no_mop_zones", decode_quads),
    BlockType.OBSTACLES: ("obstacles", decode_plain_obstacles),
    BlockType.IGNORED_OBSTACLES: ("ignored_obstacles", decode_plain_obstacles),
    BlockType.PHOTO_OBSTACLES: ("photo_obstacles", decode_photo_obstacles),
    BlockType.IGNORED_PHOTO_OBSTACLES: (
        "ignored_photo_obstacles",
        decode_ignored_photo_obstacles,
    ),
    BlockType.CARPET_FLAGS: ("carpet", _carpet_flags),
    BlockType.MOP_PATH_FLAGS: ("mop_path_flags", _payload),
    BlockType.NO_CARPET_ZONES: ("no_carpet_zones", decode_quads),
    BlockType.PATH_KIND: ("path_kind", decode_path_kind),
    BlockType.AUTO_ZONES: ("auto_zones", decode_auto_zones),
    BlockType.DRAWN_CARPETS: ("drawn_carpets", decode_quads),
    BlockType.FLOOR_MATERIALS: ("floor_materials", _payload),
    BlockType.FURNITURE: ("furniture", decode_furniture),
    BlockType.STATION_KIND: ("station_kind", decode_whole_integer),
    BlockType.PLANK_DIRECTIONS: ("plank_directions", decode_plank_directions),
    BlockType.STAMP: ("stamp", decode_whole_integer),
    BlockType.ZONE_QUADS_36: ("quad_zones", decode_quads),
    BlockType.CARPET_MODE_ZONES: ("carpet_mode_zones", decode_carpet_mode_zones),
}


def _readable_grid(map_file: MapFile) -> MapGrid | None:
    """Return the grid the file holds, ``None`` without a usable one."""
    block = map_file.find(BlockType.GRID)
    if block is None:
        return None
    try:
        return decode_grid(block)
    except MapBlockError:
        return None


def _check_carpet(block: MapBlock, grid: MapGrid | None) -> None:
    """A carpet block holds one flag for each cell of the grid, if there is one."""
    if grid is not None and len(block.payload) != grid.width * grid.height:
        raise MapBlockError("length")


def decode_map(map_file: MapFile) -> MapData:
    """Decode every block of a map file that has a known layout.

    Never raises for a block: one that does not fit is kept in ``raw`` with a
    ``Problem``, and the others are decoded all the same. Of a repeated id the
    last block decides; the earlier ones stay in ``raw``.
    """
    last = {block.type: index for index, block in enumerate(map_file.blocks)}
    grid = _readable_grid(map_file)
    values: dict[str, Any] = {}
    raw: list[MapBlock] = []
    problems: list[Problem] = []
    for index, block in enumerate(map_file.blocks):
        entry = _DECODERS.get(block.type)
        if entry is None or last[block.type] != index:
            raw.append(block)
            continue
        name, decoder = entry
        try:
            if block.type == BlockType.CARPET_FLAGS:
                _check_carpet(block, grid)
            values[name] = decoder(block)
        except MapBlockError as error:
            raw.append(block)
            problems.append(Problem(block.type, error.reason))
    return MapData(
        map_file.major,
        map_file.minor,
        map_file.index,
        map_file.sequence,
        **values,
        raw=tuple(raw),
        problems=tuple(problems),
        truncated=map_file.truncated,
    )
