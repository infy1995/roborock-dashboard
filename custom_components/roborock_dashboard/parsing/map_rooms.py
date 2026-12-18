"""The rooms of a map as a compact grid over its picture, and the picture's frame.

Built from the grid block of the map file (``MapGrid``): the room of each cell
as text, one place for the name of each room, and the frame that turns a place
on the picture (fractions of its width and height, from its top left corner)
into the robot's millimetres and back. The frame is the inverse of what
``obstacles.py`` does with the library's ``dimensions.to_img``, so a pin, a
room and a zone all sit in the same picture.

Nothing here logs or echoes the bytes of a map.
"""

import hashlib
import re
from collections.abc import Set as AbstractSet
from dataclasses import dataclass, replace
from itertools import accumulate

from .map_blocks import (
    MM_PER_CELL,
    BlockType,
    MapBlockError,
    MapGrid,
    decode_carpet_flags,
    decode_grid,
    decode_selected_rooms,
    room_of,
)
from .map_file import MapBlock, MapFileParseError, split_map_file

# The letter of a room in ``cells``: the first is "no room", then the room
# numbers 1 to 31 (the grid holds at most 30).
ROOM_LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEF"
# Places and fractions are given to four decimals.
_PLACES = 4
_RUN = re.compile(rb"(.)\1*", re.DOTALL)
# What a cell value turns into: the letter of its room, or "no room".
_LETTER_OF_VALUE = bytes(ord(ROOM_LETTERS[room_of(value) or 0]) for value in range(256))


class MapRoomsError(Exception):
    """The map file holds no usable grid; the message is a fixed reason."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class MapFrame:
    """The picture's frame: fractions of its size, from its top left corner, to mm.

    ``x_mm = a * x + b * y + c`` and ``y_mm = d * x + e * y + f`` for a place
    ``(x, y)`` on the picture. ``to_fraction`` is the inverse.
    """

    a: float
    b: float
    c: float
    d: float
    e: float
    f: float

    def to_mm(self, x: float, y: float) -> tuple[float, float]:
        """Return the robot's place, in millimetres, of a place on the picture."""
        return self.a * x + self.b * y + self.c, self.d * x + self.e * y + self.f

    def to_fraction(self, x_mm: float, y_mm: float) -> tuple[float, float]:
        """Return the place on the picture of a place of the robot, in mm."""
        determinant = self.a * self.e - self.b * self.d
        x = x_mm - self.c
        y = y_mm - self.f
        return (
            (self.e * x - self.b * y) / determinant,
            (self.a * y - self.d * x) / determinant,
        )


@dataclass(frozen=True, slots=True)
class RoomLabel:
    """Where a room's name stands: a cell of that room, as fractions of the picture."""

    id: int
    x: float
    y: float


@dataclass(frozen=True)
class MapRooms:
    """The rooms of one map over its picture."""

    # The flag of the map.
    map: int
    # Changes with the rooms or the frame, not with the robot's path.
    version: str
    width: int
    height: int
    # The room of each cell, left to right, top to bottom, as runs: a letter of
    # ``ROOM_LETTERS`` and its count when more than one (``a12b3c``).
    cells: str
    labels: tuple[RoomLabel, ...]
    frame: MapFrame


def frame_of(grid: MapGrid) -> MapFrame:
    """Return the frame of the picture the grid is drawn as.

    The place of a point on the picture is the library's ``to_img``: the
    column is the point's cell minus ``left``, the row counts from the top,
    ``height - (cell - top) - 1``, and both are divided by the picture's size.
    """
    return MapFrame(
        a=float(MM_PER_CELL * grid.width),
        b=0.0,
        c=float(MM_PER_CELL * grid.left),
        d=0.0,
        e=-float(MM_PER_CELL * grid.height),
        f=float(MM_PER_CELL * (grid.top + grid.height - 1)),
    )


def _top_down(grid: MapGrid) -> bytes:
    """Return the cells with the top row of the picture first."""
    width = grid.width
    return b"".join(
        grid.cells[row * width : (row + 1) * width]
        for row in range(grid.height - 1, -1, -1)
    )


def _runs(letters: bytes) -> str:
    """Return the letters as runs: a letter, and its count when more than one."""
    return "".join(
        run.group(1).decode() + (str(len(run.group())) if len(run.group()) > 1 else "")
        for run in _RUN.finditer(letters)
    )


def _middle(cell: int, size: int) -> float:
    """Return the middle of a cell as a fraction of ``size`` cells.

    Rounded to four decimals unless that moves it out of its cell (a long
    grid, where a cell is thinner than the rounding): then it stays exact.
    """
    exact = (cell + 0.5) / size
    rounded = round(exact, _PLACES)
    return rounded if int(rounded * size) == cell else exact


def _label(grid: MapGrid, rows: list[bytes], value: int) -> RoomLabel:
    """Return a place inside the room: the middle cell of its middle row.

    ``rows`` are the rows of the grid, the lowest first.
    """
    width = grid.width
    counts = [row.count(value) for row in rows]
    middle = (sum(counts) + 1) // 2
    y = next(y for y, seen in enumerate(accumulate(counts)) if seen >= middle)
    columns = [x for x, cell in enumerate(rows[y]) if cell == value]
    x = columns[len(columns) // 2]
    return RoomLabel(
        value >> 3,
        _middle(x, width),
        _middle(grid.height - 1 - y, grid.height),
    )


def map_rooms(
    grid: MapGrid, map_flag: int, removed: AbstractSet[int] = frozenset()
) -> MapRooms:
    """Return the rooms of a grid, the map's flag being ``map_flag``.

    The cells whose index is in ``removed`` count as outside, as in the library's
    picture: a room left with no cell has no label and no cells.
    """
    if removed:
        kept = bytearray(grid.cells)
        for index in removed:
            if 0 <= index < len(kept):
                kept[index] = 0
        grid = replace(grid, cells=bytes(kept))
    rows = [
        grid.cells[y * grid.width : (y + 1) * grid.width] for y in range(grid.height)
    ]
    labels = tuple(
        sorted(
            (_label(grid, rows, value) for value in set(grid.cells) if room_of(value)),
            key=lambda label: label.id,
        )
    )
    frame = frame_of(grid)
    cells = _runs(_top_down(grid).translate(_LETTER_OF_VALUE))
    digest = hashlib.sha256(
        f"{map_flag},{grid.width},{grid.height},{frame},{cells}".encode()
    )
    return MapRooms(
        map_flag,
        digest.hexdigest()[:16],
        grid.width,
        grid.height,
        cells,
        labels,
        frame,
    )


def _removed_cells(block: MapBlock | None, grid: MapGrid) -> frozenset[int]:
    """Return the cells the robot marks as removed; none for a block that misfits."""
    if block is None or len(block.payload) != grid.width * grid.height:
        return frozenset()
    return decode_carpet_flags(block.payload).removed


def read_map_rooms(data: bytes, map_flag: int) -> MapRooms:
    """Return the rooms of a map file's bytes.

    Raises ``MapRoomsError`` (``unreadable``: not a map file, or ``no grid``).
    """
    try:
        map_file = split_map_file(data)
    except MapFileParseError as err:
        raise MapRoomsError("unreadable") from err
    block = map_file.find(BlockType.GRID)
    if block is None:
        raise MapRoomsError("no grid")
    try:
        grid = decode_grid(block)
    except MapBlockError as err:
        raise MapRoomsError("unreadable") from err
    return map_rooms(
        grid, map_flag, _removed_cells(map_file.find(BlockType.CARPET_FLAGS), grid)
    )


def read_selected_rooms(data: bytes) -> frozenset[int]:
    """Return the rooms of the robot's task in a map file's bytes (block 11).

    A set: the block names the rooms of a room clean, not the order in which
    they are cleaned. An empty set without the block. Raises ``MapRoomsError``
    (``unreadable``: not a map file, or a block that is no list of rooms).
    """
    try:
        map_file = split_map_file(data)
        block = map_file.find(BlockType.SELECTED_ROOMS)
        rooms = () if block is None else decode_selected_rooms(block)
    except (MapFileParseError, MapBlockError) as err:
        raise MapRoomsError("unreadable") from err
    return frozenset(rooms)
