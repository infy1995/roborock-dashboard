"""The rooms of a map as a compact grid over its picture, and the picture's frame.

Built from the grid block of the map file (``MapGrid``): the room of each cell
as text, one place for the name of each room, and the frame that turns a place
on the picture (fractions of its width and height, from its top left corner)
into the robot's millimetres and back. The frame is the inverse of what
``obstacles.py`` does with the library's ``dimensions.to_img``, so a pin, a
room and a zone all sit in the same picture. The no-go zones, the no-mop zones and
the walls of the map are placed by that frame too (``read_map_limits``).

Nothing here logs or echoes the bytes of a map.
"""

import hashlib
import re
from collections import Counter
from collections.abc import Set as AbstractSet
from dataclasses import dataclass, replace

from .map_blocks import (
    MM_PER_CELL,
    QUAD_SIZE,
    ZONE_SIZE,
    BlockType,
    MapBlockError,
    MapGrid,
    MapPoint,
    decode_carpet_flags,
    decode_grid,
    decode_quads,
    decode_selected_rooms,
    decode_walls,
    floor_material,
    room_of,
)
from .map_file import MapBlock, MapFile, MapFileParseError, split_map_file
from .room_passes import ROOM_IDS

# The letter of a room in ``cells``: the first is "no room", then the room
# numbers 1 to 31 (the grid holds at most 30).
ROOM_LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEF"
# Places and fractions are given to four decimals.
_PLACES = 4
# The most no-go zones, no-mop zones and walls taken, all together.
MAX_LIMITS = 100
# Their blocks, with the bytes of one: four corners, or the two ends of a wall.
_LIMITS_SIZES = (
    (BlockType.NO_GO_ZONES, QUAD_SIZE),
    (BlockType.NO_MOP_ZONES, QUAD_SIZE),
    (BlockType.VIRTUAL_WALLS, ZONE_SIZE),
)
LIMIT_BLOCKS = tuple(block_type for block_type, _ in _LIMITS_SIZES)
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
    """Where a room's name stands: the middle of a cell of that room, as fractions."""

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


# A line or an outline on the picture: its corners as fractions, in the robot's order.
type MapShape = tuple[tuple[float, float], ...]


@dataclass(frozen=True)
class MapLimits:
    """Where the robot may not go or not mop: the no-go and no-mop zones, the walls.

    A zone has four corners, which may be turned, and a wall two. A place outside the
    picture stays as it is, below 0 or above 1. A kind that is not known is ``None``,
    which is not the same as none; at least one is known.
    """

    no_go: tuple[MapShape, ...] | None
    no_mop: tuple[MapShape, ...] | None
    walls: tuple[MapShape, ...] | None
    # Why a kind is not known, for the log: "no block 12".
    unknown: tuple[str, ...] = ()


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


def top_down(grid: MapGrid) -> bytes:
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


_CELL_RUN = re.compile(r"([a-zA-F])(\d*)")


def cell_letters(cells: str) -> str:
    """Return ``MapRooms.cells`` as one letter of ``ROOM_LETTERS`` for each cell.

    Left to right, top to bottom, as the runs were made; the inverse of
    ``_runs``.
    """
    return "".join(
        letter * (int(count) if count else 1)
        for letter, count in _CELL_RUN.findall(cells)
    )


def _middle(cell: int, size: int) -> float:
    """Return the middle of a cell as a fraction of ``size`` cells.

    Rounded to four decimals unless that moves it out of its cell (a long
    grid, where a cell is thinner than the rounding): then it stays exact.
    """
    exact = (cell + 0.5) / size
    rounded = round(exact, _PLACES)
    return rounded if int(rounded * size) == cell else exact


# The weights of the two-pass chamfer distance: a step along a row or a column
# costs 3, a diagonal one 4 (a distance in thirds of a cell, within 6% of the
# straight line).
_ORTHOGONAL = 3
_DIAGONAL = 4
_FAR = 1 << 30
# Whether a cell value is a room; a wall, the scan and the outside are not.
_IS_ROOM = tuple(bool(room_of(value)) for value in range(256))


def _depths(grid: MapGrid) -> tuple[list[list[int]], list[list[int]]]:
    """Return the grid with a margin and, for each room cell, its depth.

    The depth is the chamfer distance to the nearest cell of another value (a
    wall, another room, the outside) or to the border of the grid: 3 for a step
    along a row or a column, 4 for a diagonal one, in two passes over the grid.
    """
    width = grid.width
    height = grid.height
    # Each row has a cell of no room on both sides and a row of them above and
    # below, so no neighbour needs a check.
    rows = [[-1] * (width + 2)]
    rows.extend(
        [-1, *grid.cells[y * width : (y + 1) * width], -1] for y in range(height)
    )
    rows.append([-1] * (width + 2))
    depth = [[_FAR] * (width + 2) for _ in rows]
    for y in range(1, height + 1):
        above, row, above_depth, row_depth = (
            rows[y - 1],
            rows[y],
            depth[y - 1],
            depth[y],
        )
        for x in range(1, width + 1):
            value = row[x]
            if not _IS_ROOM[value]:
                continue
            # A neighbour of another value is an edge, one step away; one of
            # the same value is as far from an edge as it is, plus the step.
            seen = row[x - 1]
            reach = _ORTHOGONAL if seen != value else row_depth[x - 1] + _ORTHOGONAL
            seen = above[x - 1]
            other = _DIAGONAL if seen != value else above_depth[x - 1] + _DIAGONAL
            reach = min(reach, other)
            seen = above[x]
            other = _ORTHOGONAL if seen != value else above_depth[x] + _ORTHOGONAL
            reach = min(reach, other)
            seen = above[x + 1]
            other = _DIAGONAL if seen != value else above_depth[x + 1] + _DIAGONAL
            best = min(reach, other)
            row_depth[x] = best
    for y in range(height, 0, -1):
        below, row, below_depth, row_depth = (
            rows[y + 1],
            rows[y],
            depth[y + 1],
            depth[y],
        )
        for x in range(width, 0, -1):
            value = row[x]
            if not _IS_ROOM[value]:
                continue
            best = row_depth[x]
            seen = row[x + 1]
            other = _ORTHOGONAL if seen != value else row_depth[x + 1] + _ORTHOGONAL
            best = min(best, other)
            seen = below[x + 1]
            other = _DIAGONAL if seen != value else below_depth[x + 1] + _DIAGONAL
            best = min(best, other)
            seen = below[x]
            other = _ORTHOGONAL if seen != value else below_depth[x] + _ORTHOGONAL
            best = min(best, other)
            seen = below[x - 1]
            other = _DIAGONAL if seen != value else below_depth[x - 1] + _DIAGONAL
            best = min(best, other)
            row_depth[x] = best
    return rows, depth


def _inner_cells(grid: MapGrid) -> dict[int, tuple[int, int]]:
    """Return, for each room's cell value, its cell farthest from the room's edge.

    The depth is ``_depths``, so a grid of 160,000 cells takes a fraction of a
    second. Ties, which a map of straight walls has many of, go to the cell
    nearest the room's centre of mass, then to the leftmost one, then to the
    highest in the picture; a cell is ``(x, y)`` with ``y`` counted from the
    lowest row.
    """
    rows, depth = _depths(grid)
    farthest: dict[int, int] = {}
    ties: dict[int, list[tuple[int, int]]] = {}
    sums: dict[int, list[int]] = {}
    for y in range(1, grid.height + 1):
        for x in range(1, grid.width + 1):
            value = rows[y][x]
            if not _IS_ROOM[value]:
                continue
            total = sums.setdefault(value, [0, 0, 0])
            total[0] += 1
            total[1] += x - 1
            total[2] += y - 1
            if depth[y][x] > farthest.get(value, 0):
                farthest[value] = depth[y][x]
                ties[value] = [(x - 1, y - 1)]
            elif depth[y][x] == farthest[value]:
                ties[value].append((x - 1, y - 1))
    inner: dict[int, tuple[int, int]] = {}
    for value, cells in ties.items():
        count, sum_x, sum_y = sums[value]
        inner[value] = min(
            cells,
            key=lambda cell: (
                (count * cell[0] - sum_x) ** 2 + (count * cell[1] - sum_y) ** 2,
                cell[0],
                -cell[1],
            ),
        )
    return inner


def _labels(grid: MapGrid) -> tuple[RoomLabel, ...]:
    """Return one label for each room, in the order of the room numbers.

    A label stands at the most inner point of its room (see ``_inner_cells``),
    so a name is drawn in the middle of an L-shaped or irregular room, never at
    an edge of it.
    """
    return tuple(
        RoomLabel(
            value >> 3,
            _middle(x, grid.width),
            _middle(grid.height - 1 - y, grid.height),
        )
        for value, (x, y) in sorted(
            _inner_cells(grid).items(), key=lambda item: item[0] >> 3
        )
    )


# The rooms built last (least recently used out first), by what they are built
# from, so that the labels (the slow part, on the event loop) are worked out
# once for a grid however often core's map is read again (the robot's path
# changes the bytes, not the grid).
_BUILT: dict[tuple[int, MapGrid, frozenset[int]], MapRooms] = {}
_KEPT = 4


def map_rooms(
    grid: MapGrid, map_flag: int, removed: AbstractSet[int] = frozenset()
) -> MapRooms:
    """Return the rooms of a grid, the map's flag being ``map_flag``.

    The cells whose index is in ``removed`` count as outside, as in the library's
    picture: a room left with no cell has no label and no cells. The same grid,
    flag and removed cells give the rooms built before, not worked out again.
    """
    key = (map_flag, grid, frozenset(removed))
    found = _BUILT.pop(key, None)
    if found is None:
        found = build_map_rooms(grid, map_flag, removed)
        while len(_BUILT) >= _KEPT:
            del _BUILT[next(iter(_BUILT))]
    # Newest last: the one used least recently goes first.
    _BUILT[key] = found
    return found


def without_cells(grid: MapGrid, removed: AbstractSet[int]) -> MapGrid:
    """Return the grid with the cells whose index is in ``removed`` outside."""
    if not removed:
        return grid
    kept = bytearray(grid.cells)
    for index in removed:
        if 0 <= index < len(kept):
            kept[index] = 0
    return replace(grid, cells=bytes(kept))


def build_map_rooms(
    grid: MapGrid, map_flag: int, removed: AbstractSet[int]
) -> MapRooms:
    """Work out the rooms of a grid; see ``map_rooms``.

    It keeps nothing, so it may run in a thread.
    """
    grid = without_cells(grid, removed)
    labels = _labels(grid)
    frame = frame_of(grid)
    cells = _runs(top_down(grid).translate(_LETTER_OF_VALUE))
    digest = hashlib.sha256(
        f"{map_flag},{grid.width},{grid.height},{frame},{cells},{labels}".encode()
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


def removed_cells(block: MapBlock | None, grid: MapGrid) -> frozenset[int]:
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
    grid, removed = grid_of(map_file)
    return map_rooms(grid, map_flag, removed)


def grid_of(map_file: MapFile) -> tuple[MapGrid, frozenset[int]]:
    """Return the grid of a map file and the cells the robot marks as removed.

    Raises ``MapRoomsError`` (``no grid`` or ``unreadable``).
    """
    block = map_file.find(BlockType.GRID)
    if block is None:
        raise MapRoomsError("no grid")
    try:
        grid = decode_grid(block)
    except MapBlockError as err:
        raise MapRoomsError("unreadable") from err
    return grid, removed_cells(map_file.find(BlockType.CARPET_FLAGS), grid)


def room_cells(map_file: MapFile) -> dict[int, int] | None:
    """Return the number of cells of each room of a map file's grid.

    Counted as the rooms of ``read_map_rooms`` are: the removed cells count as
    outside. ``None`` without a grid or for one that cannot be read.
    """
    try:
        grid, removed = grid_of(map_file)
    except MapRoomsError:
        return None
    counts: dict[int, int] = {}
    for value, count in Counter(without_cells(grid, removed).cells).items():
        room = room_of(value)
        if room:
            counts[room] = counts.get(room, 0) + count
    return counts


def cells_by_room(rooms: MapRooms) -> dict[int, int]:
    """Return the number of cells of each room, the same count as ``room_cells``."""
    counts: Counter[int] = Counter()
    for letter, count in _CELL_RUN.findall(rooms.cells):
        if room := ROOM_LETTERS.index(letter):
            counts[room] += int(count) if count else 1
    return dict(counts)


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


# The corners, in mm, of each zone or wall of a block.
type LimitPoints = tuple[tuple[MapPoint, ...], ...]


def _limits_points(map_file: MapFile, block_type: BlockType) -> LimitPoints:
    """Return the corners, in mm, of each zone or wall of a block."""
    block = map_file.find(block_type)
    if block is None:
        raise MapRoomsError(f"no block {block_type.value}")
    try:
        if block_type is BlockType.VIRTUAL_WALLS:
            return tuple(
                (MapPoint(wall.x0, wall.y0), MapPoint(wall.x1, wall.y1))
                for wall in decode_walls(block)
            )
        return tuple(quad.points for quad in decode_quads(block))
    except MapBlockError as err:
        raise MapRoomsError(f"block {block_type.value} unreadable") from err


def limits_in_mm(map_file: MapFile) -> dict[BlockType, LimitPoints | str]:
    """Return the no-go zones, the no-mop zones and the walls, by their block.

    The corners in mm, or the reason why that kind is not known (``no block 9``,
    ``block 9 unreadable``). Raises ``MapRoomsError`` when none of them can be told:
    ``truncated``, or ``over 100`` in all.
    """
    if map_file.truncated:
        raise MapRoomsError("truncated")
    # By their length alone, so that nothing of too many is decoded.
    if (
        sum(
            len(block.payload) // size
            for block_type, size in _LIMITS_SIZES
            if (block := map_file.find(block_type)) is not None
        )
        > MAX_LIMITS
    ):
        raise MapRoomsError(f"over {MAX_LIMITS}")
    kinds: dict[BlockType, LimitPoints | str] = {}
    for block_type in LIMIT_BLOCKS:
        try:
            kinds[block_type] = _limits_points(map_file, block_type)
        except MapRoomsError as err:
            kinds[block_type] = err.reason
    return kinds


def read_map_limits(data: bytes, frame: MapFrame) -> MapLimits:
    """Return the no-go zones, the no-mop zones and the walls of a map file's bytes.

    ``frame`` is that of the picture of the same bytes. An empty block means none. A
    missing or damaged one says nothing of its kind, which is then ``None``, and the
    others are given: a model without no-mop zones may never send theirs. Raises
    ``MapRoomsError`` when no kind is known: ``unreadable`` (not a map file),
    ``truncated``, ``over 100`` in all, or the reasons of all three (``no block 9``,
    ``block 9 unreadable``).
    """
    try:
        map_file = split_map_file(data)
    except MapFileParseError as err:
        raise MapRoomsError("unreadable") from err
    kinds = limits_in_mm(map_file)
    unknown = tuple(found for found in kinds.values() if isinstance(found, str))
    if len(unknown) == len(kinds):
        raise MapRoomsError(", ".join(unknown))

    def placed(shapes: LimitPoints | str) -> tuple[MapShape, ...] | None:
        if isinstance(shapes, str):
            return None
        return tuple(
            tuple(
                (round(x, _PLACES), round(y, _PLACES))
                for x, y in (frame.to_fraction(point.x, point.y) for point in shape)
            )
            for shape in shapes
        )

    no_go, no_mop, walls = (placed(kinds[block_type]) for block_type in LIMIT_BLOCKS)
    return MapLimits(no_go, no_mop, walls, unknown)


def read_floors(data: bytes) -> dict[int, int]:
    """Return the raw code of the floor of each room in a map file's bytes (block 24).

    Without the rooms that have none (code 0). Empty without the block, and for bytes
    that are no map file: then no floor is known.
    """
    try:
        block = split_map_file(data).find(BlockType.FLOOR_MATERIALS)
    except MapFileParseError:
        return {}
    if block is None:
        return {}
    codes = {room: floor_material(block.payload, room) for room in ROOM_IDS}
    return {room: code for room, code in codes.items() if code}
