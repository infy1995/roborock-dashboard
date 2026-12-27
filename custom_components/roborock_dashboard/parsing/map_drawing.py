"""The whole map of a map file, for the card to draw it.

``read_map_drawing`` takes the grid (every cell with its room and its kind), the robot,
the dock, the route and what the user drew out of the bytes, all but the cells in the
robot's millimetres. Only the grid is needed: any other part that is missing or damaged
is ``None``, which is not the same as none of it, with a ``Problem`` that says why.

Nothing here logs or echoes the bytes of a map, and no repr shows a place.
"""

import hashlib
import zlib
from base64 import b64encode
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, replace
from functools import cached_property

from .map_blocks import (
    QUAD_SIZE,
    BlockType,
    CellKind,
    MapBlockError,
    MapGrid,
    MapPoint,
    MapPose,
    Problem,
    classify_cell,
    decode_path,
    decode_pose,
    decode_quads,
    decode_selected_rooms,
    room_of,
)
from .map_file import MapBlock, MapFile, MapFileParseError, split_map_file
from .map_rooms import (
    LIMIT_BLOCKS,
    MAX_LIMITS,
    LimitPoints,
    MapFrame,
    MapRoomsError,
    frame_of,
    grid_of,
    limits_in_mm,
    top_down,
    without_cells,
)

# What a cell of ``MapDrawing.cells`` holds beside its room: its low three bits.
_ROOM_SHIFT = 3
_FLOOR = 7
_KINDS = {
    CellKind.OUTSIDE: 0,
    CellKind.WALL: 1,
    CellKind.GREY_WALL: 1,
    CellKind.SECOND_WALL: 1,
    # Something the laser saw, also inside a room.
    CellKind.UNKNOWN: 2,
    CellKind.SCAN: 3,
    CellKind.INSIDE: 4,
    CellKind.FLOOR: _FLOOR,
}
# The thresholds that the robot found itself: their records are not known, so they are
# only counted, for the log.
_FOUND_THRESHOLDS = 31
_VERSION_BYTES = 8
# What a byte of a number in base 128 holds, and the bit that says another follows.
_LOW_BITS = 0x7F
_MORE = 0x80
_MISSING = "missing"


@dataclass(frozen=True)
class PackedDrawing:
    """The large parts of a drawing as text: base64 of deflated (zlib) bytes."""

    cells: str = field(repr=False)
    # The steps of the route from point to point, the first from (0, 0): ``dx`` and
    # ``dy`` in mm, each a zigzag number in base 128, the lowest seven bits first.
    points: str | None = field(repr=False)
    flags: str | None = field(repr=False)


@dataclass(frozen=True)
class MapDrawing:
    """One map, whole. ``None`` for a part means that it is not known."""

    # Another one for any other byte of the map, so also as the route grows.
    version: str
    # The flag of the map.
    map: int
    # The place and the size of the grid, in cells of the robot's frame.
    top: int
    left: int
    width: int
    height: int
    # One byte a cell, left to right and the top row first: ``room << 3 | kind``.
    cells: bytes = field(repr=False)
    # The cells of a kind we do not know: how many there are, by the low three bits of
    # the value. What stands above them may be a room.
    unknown_cells: Mapping[int, int]
    robot: MapPose | None = field(repr=False)
    dock: MapPose | None = field(repr=False)
    route: tuple[MapPoint, ...] | None = field(repr=False)
    # The robot's flag of each point of the route.
    route_flags: bytes | None = field(repr=False)
    # A zone and a threshold have four corners, which may be turned, and a wall two.
    no_go: LimitPoints | None = field(repr=False)
    no_mop: LimitPoints | None = field(repr=False)
    walls: LimitPoints | None = field(repr=False)
    thresholds: LimitPoints | None = field(repr=False)
    # The rooms of the robot's task, a set; they may linger after the clean.
    task_rooms: frozenset[int] | None = field(repr=False)
    # What was missing or odd, for the log.
    problems: tuple[Problem, ...]

    def held(self) -> "MapDrawing":
        """Return the plan alone, for a time in which the robot does not tell its map.

        Without the robot, the route, the rooms of the task and the limits, under a
        version of its own.
        """
        return replace(
            self,
            version=_version(self.map, self.version.encode(), "-held"),
            robot=None,
            route=None,
            route_flags=None,
            no_go=None,
            no_mop=None,
            walls=None,
            thresholds=None,
            task_rooms=None,
        )

    @property
    def frame(self) -> MapFrame:
        """The frame of the picture of this grid, as that of its ``MapRooms``."""
        return frame_of(MapGrid(self.top, self.left, self.height, self.width, b""))

    @property
    def missing_blocks(self) -> tuple[int, ...]:
        """The blocks that a whole map has and this one lacks."""
        return tuple(one.type for one in self.problems if one.reason == _MISSING)

    @property
    def odd_blocks(self) -> tuple[Problem, ...]:
        """The blocks that did not fit, or that we cannot read yet."""
        return tuple(one for one in self.problems if one.reason != _MISSING)

    @cached_property
    def room_count(self) -> int:
        """How many rooms have floor."""
        return sum(value & _FLOOR == _FLOOR for value in set(self.cells))

    @cached_property
    def packed(self) -> PackedDrawing:
        """The large parts as they are sent, packed when first asked for."""
        return PackedDrawing(
            _pack(self.cells),
            None if self.route is None else _pack(_steps(self.route)),
            None if self.route_flags is None else _pack(self.route_flags),
        )


def _version(flag: int, data: bytes, suffix: str = "") -> str:
    digest = hashlib.blake2b(f"{flag},".encode(), digest_size=_VERSION_BYTES)
    digest.update(data)
    digest.update(suffix.encode())
    return digest.hexdigest()


def _pack(data: bytes) -> str:
    return b64encode(zlib.compress(data, 9)).decode("ascii")


def _steps(points: tuple[MapPoint, ...]) -> bytes:
    """Return the steps between the points; see ``PackedDrawing.points``."""
    out = bytearray()
    x = y = 0
    for point in points:
        for step in (point.x - x, point.y - y):
            number = step * 2 if step >= 0 else -step * 2 - 1
            while number > _LOW_BITS:
                out.append(number & _LOW_BITS | _MORE)
                number >>= 7
            out.append(number)
        x, y = point.x, point.y
    return bytes(out)


def _draw_cells(raw: bytes) -> tuple[bytes, dict[int, int]]:
    """Return the cells by room and kind, and how many there are of unknown kinds."""
    values = set(raw)
    rooms = {room for value in values if (room := room_of(value))}
    drawn = bytearray(256)
    unknown: dict[int, int] = {}
    for value in sorted(values):
        kind = classify_cell(value)
        room = 0
        if kind is CellKind.FLOOR:
            room = value >> _ROOM_SHIFT
        elif kind is CellKind.UNKNOWN:
            low = value & _FLOOR
            unknown[low] = unknown.get(low, 0) + raw.count(value)
            if value >> _ROOM_SHIFT in rooms:
                room = value >> _ROOM_SHIFT
        drawn[value] = room << _ROOM_SHIFT | _KINDS[kind]
    return raw.translate(bytes(drawn)), unknown


def _part[T](
    map_file: MapFile,
    block_type: BlockType,
    decode: Callable[[MapBlock], T],
    problems: list[Problem],
) -> T | None:
    """Decode one part; without it, or when it is damaged, say so in ``problems``."""
    block = map_file.find(block_type)
    if block is None:
        # Only a clean of rooms has them: no news.
        if block_type is not BlockType.SELECTED_ROOMS:
            problems.append(Problem(block_type.value, _MISSING))
        return None
    try:
        return decode(block)
    except MapBlockError as err:
        problems.append(Problem(block_type.value, err.reason))
        return None


def _thresholds(block: MapBlock) -> LimitPoints:
    # By its length alone, so that nothing of too many is decoded.
    if len(block.payload) // QUAD_SIZE > MAX_LIMITS:
        raise MapBlockError(f"over {MAX_LIMITS}")
    return tuple(quad.points for quad in decode_quads(block))


def _limits(
    map_file: MapFile, problems: list[Problem]
) -> dict[BlockType, LimitPoints | None]:
    """Return what the live push has as ``map_limits``, in mm and by its rules."""
    found: dict[BlockType, LimitPoints | None] = dict.fromkeys(LIMIT_BLOCKS)
    try:
        kinds = limits_in_mm(map_file)
    except MapRoomsError as err:
        problems.extend(Problem(kind.value, err.reason) for kind in LIMIT_BLOCKS)
        return found
    for kind, shapes in kinds.items():
        if not isinstance(shapes, str):
            found[kind] = shapes
        elif map_file.find(kind) is None:
            problems.append(Problem(kind.value, _MISSING))
        else:
            problems.append(Problem(kind.value, "unreadable"))
    return found


def read_map_drawing(raw: bytes, flag: int) -> MapDrawing:
    """Return the drawing of a map file's bytes, the map's flag being ``flag``.

    Raises ``MapRoomsError`` as ``read_map_rooms`` does (``unreadable``: not a map file,
    or ``no grid``), and for nothing else that is wrong with the file.
    """
    try:
        map_file = split_map_file(raw)
    except MapFileParseError as err:
        raise MapRoomsError("unreadable") from err
    grid, removed = grid_of(map_file)
    problems: list[Problem] = []
    carpet = map_file.find(BlockType.CARPET_FLAGS)
    if carpet is not None and len(carpet.payload) != len(grid.cells):
        problems.append(Problem(BlockType.CARPET_FLAGS.value, "length"))
    cells, unknown_cells = _draw_cells(top_down(without_cells(grid, removed)))
    path = _part(map_file, BlockType.PATH, decode_path, problems)
    flags = _part(map_file, BlockType.MOP_PATH_FLAGS, lambda b: b.payload, problems)
    if path is None:
        flags = None
    elif flags is not None and len(flags) != len(path.points):
        problems.append(Problem(BlockType.MOP_PATH_FLAGS.value, "length"))
        flags = None
    robot = _part(map_file, BlockType.ROBOT, decode_pose, problems)
    dock = _part(map_file, BlockType.CHARGER, decode_pose, problems)
    limits = _limits(map_file, problems)
    thresholds = _part(map_file, BlockType.THRESHOLDS, _thresholds, problems)
    task_rooms = _part(
        map_file, BlockType.SELECTED_ROOMS, decode_selected_rooms, problems
    )
    found = map_file.find(_FOUND_THRESHOLDS)
    if found is not None and found.payload:
        count = "?" if found.count is None else found.count
        problems.append(
            Problem(_FOUND_THRESHOLDS, f"{count} not read, {len(found.payload)} bytes")
        )
    return MapDrawing(
        version=_version(flag, raw),
        map=flag,
        top=grid.top,
        left=grid.left,
        width=grid.width,
        height=grid.height,
        cells=cells,
        unknown_cells=unknown_cells,
        robot=robot,
        dock=dock,
        route=None if path is None else path.points,
        route_flags=flags,
        no_go=limits[BlockType.NO_GO_ZONES],
        no_mop=limits[BlockType.NO_MOP_ZONES],
        walls=limits[BlockType.VIRTUAL_WALLS],
        thresholds=thresholds,
        task_rooms=None if task_rooms is None else frozenset(task_rooms),
        problems=tuple(problems),
    )
