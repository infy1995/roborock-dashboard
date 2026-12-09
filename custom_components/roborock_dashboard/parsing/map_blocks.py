"""The blocks of a robot's map file, decoded into typed records.

Positions stay in millimetres, as the robot sends them; ``to_cells`` is the one
conversion to grid cells. Layouts were compared with the app plugin. A block is
decoded only once something needs it: every other block is kept as it came, in
``MapData.raw``, and one that does not fit its layout is kept there too, with a
``Problem`` that names the reason and never holds any of its bytes.
"""

from collections.abc import Set as AbstractSet
from dataclasses import dataclass, field
from enum import Enum

from .map_file import MapBlock

# Millimetres in one cell of the grid.
MM_PER_CELL = 50
# The largest grid taken: its size comes from the robot.
MAX_GRID_CELLS = 4_000_000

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

# The bits of a carpet flag.
_FLAG_CARPET = 1
_FLAG_REMOVED_BORDER = 8
_FLAG_REMOVED_AREA = 16
_FLAGS_REMOVED = _FLAG_REMOVED_BORDER | _FLAG_REMOVED_AREA
_FLAGS_KNOWN = _FLAG_CARPET | _FLAGS_REMOVED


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


@dataclass(frozen=True)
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
            line = cells[number * width : (number + 1) * width] if by_rows else (
                cells[number::width]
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
    """The flags of the carpet block, as the sets of the cell indexes they mark."""

    # Cells with the carpet bit, as the library counts them: a removed cell too.
    carpet: frozenset[int] = field(repr=False)
    # Cells of a removed border or a removed area.
    removed: frozenset[int] = field(repr=False)
    # Cells with any other bit set.
    unknown_bits: frozenset[int] = field(repr=False)

    @property
    def visible_carpet(self) -> frozenset[int]:
        """The carpet cells to draw: a removed cell is never one."""
        return self.carpet - self.removed


def decode_carpet_flags(payload: bytes) -> CarpetFlags:
    """Decode the carpet block: one flag byte per cell of the grid."""
    carpet: set[int] = set()
    removed: set[int] = set()
    unknown: set[int] = set()
    for index, value in enumerate(payload):
        if value & _FLAG_CARPET:
            carpet.add(index)
        if value & _FLAGS_REMOVED:
            removed.add(index)
        if value & ~_FLAGS_KNOWN:
            unknown.add(index)
    return CarpetFlags(frozenset(carpet), frozenset(removed), frozenset(unknown))


def floor_material(materials: bytes | None, room: int) -> int | None:
    """Return the floor material code of a room, ``None`` where there is none.

    The index is the room number. The codes 3 and 4 are our reading of one real
    map, not a list of kinds.
    """
    if materials is None or not 0 <= room < len(materials):
        return None
    return materials[room]
