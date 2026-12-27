"""The whole map of a map file, for the card to draw it.

``read_map_drawing`` takes the grid (every cell with its room and its kind), the robot,
the dock, the route, the floors, carpets and furniture, the zones and the dirty places
out of the bytes, all but the cells in the robot's millimetres. Only the grid is
needed: any other part that is missing or damaged is ``None``, which is not the same as
none of it, with a ``Problem`` that says why, but for what many maps do not have.

Nothing here logs or echoes the bytes of a map, and no repr shows a place.
"""

import hashlib
import re
import zlib
from base64 import b64encode
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field, replace
from functools import cached_property, partial
from typing import Final, Literal

from .map_blocks import (
    FURNITURE_SIZE,
    MODE_ZONE_SIZE,
    PLANK_SIZE,
    QUAD_SIZE,
    ZONE_SIZE,
    BlockType,
    CellKind,
    DirtyPlace,
    MapBlockError,
    MapGrid,
    MapPoint,
    MapPose,
    Problem,
    classify_cell,
    decode_carpet_flags,
    decode_carpet_mode_zones,
    decode_dirty_places,
    decode_furniture,
    decode_path,
    decode_plank_directions,
    decode_point,
    decode_pose,
    decode_quads,
    decode_selected_rooms,
    decode_zones,
    floor_material,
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
from .room_passes import ROOM_IDS

# What the floor of a room is made of.
type FloorKind = Literal["wood", "tile"]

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
# Those that only some models or some jobs have: without one there is no news.
_OPTIONAL: Final = frozenset(
    {
        BlockType.CLEAN_ZONES,
        BlockType.GOTO_TARGET,
        BlockType.SELECTED_ROOMS,
        BlockType.NO_CARPET_ZONES,
        BlockType.DRAWN_CARPETS,
        BlockType.FLOOR_MATERIALS,
        BlockType.FURNITURE,
        BlockType.PLANK_DIRECTIONS,
        BlockType.ZONE_QUADS_36,
        BlockType.CARPET_MODE_ZONES,
        BlockType.DIRTY_PLACES,
        BlockType.DIRTY_PHOTOS,
    }
)
# The blocks that are drawn, and then those that are not and are no news: the
# obstacles, which are the pins, the places of a patrol, the ways to a target (4 and 5,
# which ``parsing/map_blocks.py`` decodes), and what every map has (what
# is not in ``BlockType`` has no known meaning, but for the digest, 1024). Any other
# one that is not empty is named in the log, so that the first real example is noticed.
_EXPECTED_BLOCKS: Final = (
    _OPTIONAL
    | {1, 2, 3, 8, 9, 10, 12, 17, 18, 28}
    | {4, 5, 13, 14, 15, 16, 20, 21, 26, 33, 34, 37, 38, 48, 57, 1024}
)
_FLOOR_KINDS: Final[Mapping[int, FloorKind]] = {3: "wood", 4: "tile"}
# The direction of the planks that lie along y; any other angle counts as along x.
_ALONG_Y = 90
# An area that only the robot found, and that is smaller, is a speck (0.25 m2, in mm2).
_LEAST_CARPET_MM2 = 250_000
# The same for cells side by side. A guess: only one home was seen, with no such cell.
_LEAST_CARPET_CELLS = 40
_CARPET_RUN = re.compile(b"\x01+")
_VERSION_BYTES = 8
# What a byte of a number in base 128 holds, and the bit that says another follows.
_LOW_BITS = 0x7F
_MORE = 0x80
_MISSING = "missing"
_TRUNCATED = "truncated"


@dataclass(frozen=True, slots=True)
class RoomFloor:
    """The floor of a room, and which way its planks lie (0 along x, 90 along y)."""

    kind: FloorKind
    angle: Literal[0, 90]


@dataclass(frozen=True)
class Carpets:
    """Where the carpets lie, by areas and by cells: one may be in both."""

    # Four corners each, which may be turned; ``None`` when they are not known.
    areas: LimitPoints | None = field(repr=False)
    # One byte a cell as ``MapDrawing.cells``, 1 for a carpet; ``None`` for no cell.
    cells: bytes | None = field(repr=False)
    # Whether the map tells the cells, so that ``None`` above means none.
    cells_known: bool


@dataclass(frozen=True, slots=True)
class FurniturePiece:
    """A piece of furniture: the robot's number of its kind, and its corners."""

    kind: int
    points: tuple[MapPoint, ...] = field(repr=False)


@dataclass(frozen=True)
class PackedDrawing:
    """The large parts of a drawing as text: base64 of deflated (zlib) bytes."""

    cells: str = field(repr=False)
    # The steps of the route from point to point, the first from (0, 0): ``dx`` and
    # ``dy`` in mm, each a zigzag number in base 128, the lowest seven bits first.
    points: str | None = field(repr=False)
    flags: str | None = field(repr=False)
    carpet_cells: str | None = field(repr=False)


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
    # The zones of the robot's task, by four corners, and the place it was sent to:
    # they stay in the file after the job too.
    task_zones: LimitPoints | None = field(repr=False)
    target: MapPoint | None = field(repr=False)
    no_carpet: LimitPoints | None = field(repr=False)
    # By room; without those whose floor is neither wood nor tiles, or not told.
    floors: Mapping[int, RoomFloor] | None = field(repr=False)
    carpets: Carpets | None = field(repr=False)
    furniture: tuple[FurniturePiece, ...] | None = field(repr=False)
    dirty: tuple[DirtyPlace, ...] | None = field(repr=False)
    # What was missing or odd, for the log.
    problems: tuple[Problem, ...]

    def held(self) -> "MapDrawing":
        """Return the plan alone, for a time in which the robot does not tell its map.

        The floors, the carpets, the furniture and the dock belong to it; the robot, the
        route, its task, the limits and the dirty places do not. Under a version of its
        own.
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
            task_zones=None,
            target=None,
            no_carpet=None,
            dirty=None,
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
        carpet = None if self.carpets is None else self.carpets.cells
        return PackedDrawing(
            _pack(self.cells),
            None if self.route is None else _pack(_steps(self.route)),
            None if self.route_flags is None else _pack(self.route_flags),
            None if carpet is None else _pack(carpet),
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
        if block_type not in _OPTIONAL:
            problems.append(Problem(block_type.value, _MISSING))
        elif map_file.truncated:
            # It may have stood behind the cut.
            problems.append(Problem(block_type.value, _TRUNCATED))
        return None
    try:
        return decode(block)
    except MapBlockError as err:
        problems.append(Problem(block_type.value, err.reason))
        return None


def _quads(block: MapBlock) -> LimitPoints:
    return tuple(quad.points for quad in decode_quads(block))


def _rectangles(block: MapBlock) -> LimitPoints:
    return tuple(
        (
            MapPoint(zone.x0, zone.y0),
            MapPoint(zone.x1, zone.y0),
            MapPoint(zone.x1, zone.y1),
            MapPoint(zone.x0, zone.y1),
        )
        for zone in decode_zones(block)
    )


def _carpet_areas(block: MapBlock) -> LimitPoints:
    return tuple(zone.quad.points for zone in decode_carpet_mode_zones(block))


def _furniture(block: MapBlock) -> tuple[FurniturePiece, ...]:
    return tuple(
        FurniturePiece(piece.flags[0], piece.quad.points)
        for piece in decode_furniture(block)
    )


def _few[T](
    map_file: MapFile,
    kinds: Mapping[BlockType, tuple[int, Callable[[MapBlock], tuple[T, ...]]]],
    problems: list[Problem],
) -> dict[BlockType, tuple[T, ...] | None]:
    """Decode blocks of shapes, by the size of one, if they are few all together.

    Judged by their length alone, so that nothing of too many is decoded.
    """
    blocks = {kind: map_file.find(kind) for kind in kinds}
    count = sum(
        len(block.payload) // kinds[kind][0]
        for kind, block in blocks.items()
        if block is not None
    )
    if count > MAX_LIMITS:
        problems.extend(
            Problem(kind.value, f"over {MAX_LIMITS}")
            for kind, block in blocks.items()
            if block is not None
        )
        return dict.fromkeys(kinds)
    return {
        kind: _part(map_file, kind, decode, problems)
        for kind, (_, decode) in kinds.items()
    }


def _once(shapes: Iterable[tuple[MapPoint, ...]]) -> LimitPoints:
    """Return the shapes without those of the same corners, in whatever order."""
    found: dict[frozenset[MapPoint], tuple[MapPoint, ...]] = {}
    for shape in shapes:
        found.setdefault(frozenset(shape), shape)
    return tuple(found.values())


def _area(shape: tuple[MapPoint, ...]) -> float:
    """Return the area inside some corners, in mm2."""
    return (
        abs(
            sum(
                one.x * other.y - other.x * one.y
                for one, other in zip(shape, (*shape[1:], shape[0]), strict=True)
            )
        )
        / 2
    )


def _task_zones(map_file: MapFile, problems: list[Problem]) -> LimitPoints | None:
    """Return the zones of the task, or ``None`` when not all of them are known."""
    before = len(problems)
    kinds = _few(
        map_file,
        {
            BlockType.CLEAN_ZONES: (ZONE_SIZE, _rectangles),
            BlockType.ZONE_QUADS_36: (QUAD_SIZE, _quads),
        },
        problems,
    )
    known = [shapes for shapes in kinds.values() if shapes is not None]
    if len(problems) > before or not known:
        return None
    return _once(shape for shapes in known for shape in shapes)


def _floors(map_file: MapFile, problems: list[Problem]) -> dict[int, RoomFloor] | None:
    """Return the floors by room. Without its direction a floor lies along x."""
    turning = BlockType.PLANK_DIRECTIONS
    directions = _few(
        map_file, {turning: (PLANK_SIZE, decode_plank_directions)}, problems
    )[turning]
    codes = _part(map_file, BlockType.FLOOR_MATERIALS, lambda b: b.payload, problems)
    if codes is None:
        return None
    turned = {one.room for one in directions or () if one.angle == _ALONG_Y}
    kinds = {
        room: _FLOOR_KINDS.get(floor_material(codes, room) or 0) for room in ROOM_IDS
    }
    return {
        room: RoomFloor(kind, 90 if room in turned else 0)
        for room, kind in kinds.items()
        if kind is not None
    }


def _large_groups(cells: bytes, width: int) -> bytes | None:
    """Return the cells without the small groups; ``None`` when no cell is left.

    A group are cells that lie side by side, across or up. Worked out by the runs of
    each row, so that a map without a carpet costs next to nothing.
    """
    if 1 not in cells:
        return None
    # The first and the last cell of each run, and the run that stands for its group.
    runs: list[tuple[int, int]] = []
    heads: list[int] = []

    def head(run: int) -> int:
        while heads[run] != run:
            heads[run] = heads[heads[run]]
            run = heads[run]
        return run

    above = range(0)
    for start in range(0, len(cells), width):
        first = len(runs)
        beside = iter(above)
        other = next(beside, None)
        for found in _CARPET_RUN.finditer(cells, start, start + width):
            run = len(runs)
            runs.append((found.start(), found.end()))
            heads.append(run)
            while other is not None and runs[other][1] + width <= found.start():
                other = next(beside, None)
            while other is not None and runs[other][0] + width < found.end():
                heads[head(other)] = head(run)
                if runs[other][1] + width > found.end():
                    # It may reach the next run of this row too.
                    break
                other = next(beside, None)
        above = range(first, len(runs))
    sizes = [0] * len(runs)
    for run, (begin, end) in enumerate(runs):
        sizes[head(run)] += end - begin
    kept = bytearray(len(cells))
    for run, (begin, end) in enumerate(runs):
        if sizes[head(run)] >= _LEAST_CARPET_CELLS:
            kept[begin:end] = cells[begin:end]
    return bytes(kept) if 1 in kept else None


def _carpets(
    map_file: MapFile, grid: MapGrid, problems: list[Problem]
) -> Carpets | None:
    """Return the carpets, ``None`` when nothing of the map tells them.

    The areas are only none (empty) when both of their blocks could be read or are
    surely not there: else what is damaged may hold some.
    """
    before = len(problems)
    kinds = _few(
        map_file,
        {
            BlockType.DRAWN_CARPETS: (QUAD_SIZE, _quads),
            BlockType.CARPET_MODE_ZONES: (MODE_ZONE_SIZE, _carpet_areas),
        },
        problems,
    )
    drawn = kinds[BlockType.DRAWN_CARPETS]
    found = kinds[BlockType.CARPET_MODE_ZONES]
    areas: LimitPoints | None = None
    if drawn is not None or found is not None:
        large = (shape for shape in found or () if _area(shape) >= _LEAST_CARPET_MM2)
        areas = _once((*(drawn or ()), *large))
        if not areas and len(problems) > before:
            areas = None
    flags = map_file.find(BlockType.CARPET_FLAGS)
    if flags is None or len(flags.payload) != len(grid.cells):
        if flags is not None:
            problems.append(Problem(BlockType.CARPET_FLAGS.value, "length"))
        return None if areas is None else Carpets(areas, None, cells_known=False)
    cells = replace(grid, cells=decode_carpet_flags(flags.payload).drawn)
    return Carpets(areas, _large_groups(top_down(cells), grid.width), cells_known=True)


def _dirty(map_file: MapFile, problems: list[Problem]) -> tuple[DirtyPlace, ...] | None:
    """Return the dirty places: those with a photo count instead of the others.

    Compared with the app plugin only: not yet seen on a real robot.
    """
    decode = partial(decode_dirty_places, most=MAX_LIMITS)
    places = _part(map_file, BlockType.DIRTY_PLACES, decode, problems)
    named = _part(map_file, BlockType.DIRTY_PHOTOS, decode, problems)
    if named:
        return named
    block = map_file.find(BlockType.DIRTY_PHOTOS)
    may_have = map_file.truncated if block is None else block.payload != b""
    return None if may_have else places


def _not_drawn(map_file: MapFile) -> list[Problem]:
    """Name the blocks that hold something we do not draw, with how much."""
    last = {block.type: block for block in map_file.blocks}
    return [
        Problem(
            number,
            f"{'?' if block.count is None else block.count} not read, "
            f"{len(block.payload)} bytes",
        )
        for number, block in sorted(last.items())
        if block.payload and number not in _EXPECTED_BLOCKS
    ]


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


def _version_of_layers(layers: MapFile) -> str:
    """Return the version of the drawing of a layer file."""
    digest = hashlib.blake2b(digest_size=_VERSION_BYTES)
    for block in layers.blocks:
        digest.update(block.header)
        digest.update(block.payload)
    return digest.hexdigest()


def read_layers_drawing(layers: MapFile, flag: int) -> MapDrawing:
    """Return the drawing of a layer file (``parsing/map_layers.py``).

    Raises ``MapRoomsError`` as ``read_map_drawing`` does.
    """
    return _draw(layers, flag, _version_of_layers(layers))


def read_map_drawing(raw: bytes, flag: int) -> MapDrawing:
    """Return the drawing of a map file's bytes, the map's flag being ``flag``.

    Raises ``MapRoomsError`` as ``read_map_rooms`` does (``unreadable``: not a map file,
    or ``no grid``), and for nothing else that is wrong with the file.
    """
    try:
        map_file = split_map_file(raw)
    except MapFileParseError as err:
        raise MapRoomsError("unreadable") from err
    return _draw(map_file, flag, _version(flag, raw))


def _draw(map_file: MapFile, flag: int, version: str) -> MapDrawing:
    """Return the drawing of a map file under a version."""
    grid, removed = grid_of(map_file)
    problems: list[Problem] = []
    carpets = _carpets(map_file, grid, problems)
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
    drawn = _few(
        map_file, {BlockType.THRESHOLDS: (QUAD_SIZE, _quads)}, problems
    ) | _few(map_file, {BlockType.NO_CARPET_ZONES: (QUAD_SIZE, _quads)}, problems)
    furniture = _few(
        map_file, {BlockType.FURNITURE: (FURNITURE_SIZE, _furniture)}, problems
    )
    task_rooms = _part(
        map_file, BlockType.SELECTED_ROOMS, decode_selected_rooms, problems
    )
    task_zones = _task_zones(map_file, problems)
    target = _part(map_file, BlockType.GOTO_TARGET, decode_point, problems)
    floors = _floors(map_file, problems)
    dirty = _dirty(map_file, problems)
    problems.extend(_not_drawn(map_file))
    return MapDrawing(
        version=version,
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
        thresholds=drawn[BlockType.THRESHOLDS],
        task_rooms=None if task_rooms is None else frozenset(task_rooms),
        task_zones=task_zones,
        target=target,
        no_carpet=drawn[BlockType.NO_CARPET_ZONES],
        floors=floors,
        carpets=carpets,
        furniture=furniture[BlockType.FURNITURE],
        dirty=dirty,
        problems=tuple(problems),
    )
