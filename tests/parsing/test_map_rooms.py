"""The rooms of a map as a compact grid over its picture, and its frame."""

import dataclasses
import hashlib
import importlib
import time

import pytest
from vacuum_map_parser_base.map_data import Point

from custom_components.roborock_dashboard.parsing import (
    MapFrame,
    MapRoomsError,
    cells_by_room,
    frame_of,
    map_rooms,
    read_floors,
    read_map_limits,
    read_map_rooms,
    read_selected_rooms,
    room_cells,
    room_of,
    split_map_file,
)
from custom_components.roborock_dashboard.parsing.map_blocks import MapGrid
from custom_components.roborock_dashboard.parsing.map_rooms import ROOM_LETTERS
from tests.map_helpers import block, grid_block, le, map_file
from tests.parsing.test_map_library_agreement import library_parse

rooms_module = importlib.import_module(
    "custom_components.roborock_dashboard.parsing.map_rooms"
)

WIDTH, HEIGHT = 8, 6
TOP, LEFT = 3, 5
# Rows from the bottom. Rooms 1, 2 and 3 are the values 15, 23 and 31; room 2
# is an L whose middle row is its widest one, room 3 is a single row.
ROWS = [
    [0, 1, 1, 1, 1, 1, 1, 0],
    [1, 15, 15, 15, 9, 23, 23, 1],
    [1, 15, 15, 15, 1, 23, 23, 1],
    [1, 15, 15, 15, 8, 23, 1, 1],
    [255, 1, 1, 1, 1, 31, 31, 1],
    [0, 0, 0, 0, 7, 1, 1, 0],
]
CELLS = bytes(value for row in ROWS for value in row)
DOCK = (2500, 3100)


def the_grid() -> MapGrid:
    return MapGrid(TOP, LEFT, HEIGHT, WIDTH, CELLS)


def the_file(cells: bytes = CELLS) -> bytes:
    return map_file(
        block(1, le(DOCK[0], 4) + le(DOCK[1], 4) + le(90, 4)),
        grid_block(WIDTH, HEIGHT, cells, origin=(TOP, LEFT)),
    )


def expand(text: str) -> list[int]:
    """The room of each cell from the runs of ``cells``: the inverse of the format."""
    rooms: list[int] = []
    index = 0
    while index < len(text):
        room = ROOM_LETTERS.index(text[index])
        index += 1
        digits = ""
        while index < len(text) and text[index].isdigit():
            digits += text[index]
            index += 1
        rooms.extend([room] * int(digits or 1))
    return rooms


def room_at(found_cells: str, width: int, height: int, x: float, y: float) -> int:
    rooms = expand(found_cells)
    assert len(rooms) == width * height
    return rooms[int(y * height) * width + int(x * width)]


def test_the_cells_are_the_rooms_top_row_first_as_runs() -> None:
    found = map_rooms(the_grid(), 3)

    # The picture's top row is the grid's last. The scan (7), the walls and the
    # inside without a room are no room ("a"); a run goes on across a line.
    assert found.cells == "a13d2a2b3aca3b3ac2a2b3ac2a9"
    assert expand(found.cells) == [
        room_of(value) or 0 for row in reversed(ROWS) for value in row
    ]
    assert (found.width, found.height, found.map) == (WIDTH, HEIGHT, 3)


def test_a_run_is_its_letter_and_a_count_only_when_there_are_more() -> None:
    # Top row first: room 1, three cells of no room, room 17, ... room 1 twice.
    grid = MapGrid(0, 0, 2, 5, bytes([0, 0, 0, 15, 15, 15, 0, 1, 1, 143]))

    assert map_rooms(grid, 0).cells == "ba3ra3b2"


def test_the_grid_names_the_room_under_each_label() -> None:
    found = map_rooms(the_grid(), 3)

    assert [label.id for label in found.labels] == [1, 2, 3]
    for label in found.labels:
        assert room_at(found.cells, found.width, found.height, label.x, label.y) == (
            label.id
        )


def test_a_label_of_a_room_that_bends_stays_inside_it() -> None:
    # A U: the middle of its box is the gap.
    rows = [
        [15, 0, 15],
        [15, 0, 15],
        [15, 15, 15],
    ]
    cells = bytes(value for row in rows for value in row)
    found = map_rooms(MapGrid(0, 0, 3, 3, cells), 0)

    (label,) = found.labels
    assert room_at(found.cells, 3, 3, label.x, label.y) == 1


def test_labels_are_in_the_order_of_the_room_numbers() -> None:
    cells = bytes([143, 135, 15, 255, 7])
    found = map_rooms(MapGrid(0, 0, 1, 5, cells), 0)

    assert [label.id for label in found.labels] == [1, 16, 17]


def labelled(rows: list[str], room: int = 15) -> tuple[float, float]:
    """The label of a picture drawn as text, top row first: '#' is the room."""
    height, width = len(rows), len(rows[0])
    cells = bytes(room if char == "#" else 0 for row in reversed(rows) for char in row)
    (label,) = map_rooms(MapGrid(0, 0, height, width, cells), 0).labels
    return label.x * width - 0.5, label.y * height - 0.5


def test_a_label_is_in_the_middle_of_a_room_not_at_the_median_cell() -> None:
    # The old label of this L is the median cell of its median row, which is
    # the thin arm; the most inner point is the middle of the thick bar.
    rows = [
        "..........",
        ".####.....",
        ".####.....",
        ".####.....",
        ".####.....",
        ".####.....",
        ".####.....",
        ".#########",
        ".#########",
        "..........",
    ]

    x, y = labelled(rows)

    # Two cells from the wall on every side of the bar, and of those the one
    # nearest the centre of mass of the whole L.
    assert (x, y) == (3.0, 5.0)


def test_ties_go_to_the_cell_nearest_the_centre_of_mass() -> None:
    # Every cell of a room three rows high is as far from its edge as any other
    # (one cell): the label is its middle cell.
    assert labelled(["....", ".###.", ".###.", ".###.", "...."]) == (2.0, 2.0)
    # An L whose bend is not its middle: the middle of the mass, not of the box.
    rows = [".....", ".#...", ".#...", ".###.", "....."]
    assert labelled(rows) == (1.0, 2.0)


def test_ties_that_stay_go_to_the_left_one_then_to_the_highest() -> None:
    # Two cells as near the centre of mass as each other, side by side.
    assert labelled(["....", ".##.", "...."]) == (1.0, 1.0)
    # Two cells one above the other: the one higher in the picture.
    assert labelled(["...", ".#.", ".#.", "..."]) == (1.0, 1.0)
    # Four cells in a square: the upper left.
    assert labelled(["....", ".##.", ".##.", "...."]) == (1.0, 1.0)


def test_the_edge_of_the_grid_is_an_edge_of_the_room() -> None:
    # No margin of "no room": the middle is still the farthest from the border.
    assert labelled(["###", "###", "###"]) == (1.0, 1.0)
    assert labelled(["#####", "#####", "#####"]) == (2.0, 1.0)


def test_another_room_is_an_edge_too() -> None:
    # Rows from the bottom: room 1 is one row, room 2 the two above it.
    cells = bytes([15] * 3 + [23] * 6)
    found = map_rooms(MapGrid(0, 0, 3, 3, cells), 0)

    # Room 2 is one cell from room 1 or the border everywhere: its upper middle.
    assert [(m.id, m.x, m.y) for m in found.labels] == [
        (1, 0.5, 0.8333),
        (2, 0.5, 0.1667),
    ]


def test_a_notch_in_a_wall_is_kept_away_from_like_a_wall() -> None:
    # A bedroom with a notch cut out of its lower side (the demo map's, in
    # tens of millimetres): the label is the middle of the circle that fits.
    cells = bytearray()
    for y in range(0, 20):
        for x in range(0, 40):
            inside = 1 <= x <= 38 and 1 <= y <= 18 and not (16 <= x <= 24 and y < 5)
            cells.append(15 if inside else 0)
    grid = MapGrid(0, 0, 20, 40, bytes(cells))

    (label,) = map_rooms(grid, 0).labels

    x, y = label.x * 40 - 0.5, label.y * 20 - 0.5
    # The most inner point is left or right of the notch, on the top side.
    assert x < 16
    assert 6 <= y <= 12
    depth = min(
        ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
        for cx in range(40)
        for cy in range(20)
        if not (1 <= cx <= 38 and 1 <= cy <= 18 and not (16 <= cx <= 24 and cy < 5))
    )
    # Within a cell of the real inscribed circle, which is 6 cells there.
    assert depth >= 5.0


def test_a_grid_of_the_size_of_a_real_map_is_labelled_fast() -> None:
    width, height = 392, 407
    cells = bytearray(width * height)
    for y in range(20, height - 20):
        for x in range(20, width - 20):
            cells[y * width + x] = 1 if (x % 120 < 2 or y % 130 < 2) else 15
    start = time.perf_counter()
    found = map_rooms(MapGrid(0, 0, height, width, bytes(cells)), 0)
    # About 0.07 s where this was written; the bound is only for a slip back to
    # something that grows faster than the grid.
    assert time.perf_counter() - start < 2
    assert len(found.labels) == 1


def test_a_map_without_rooms_has_its_frame_and_no_labels() -> None:
    found = map_rooms(MapGrid(0, 0, 1, 3, bytes([0, 1, 255])), 0)

    assert found.labels == ()
    assert found.cells == "a3"


@pytest.mark.parametrize("place", [DOCK, (6 * 50, 8 * 50), (13 * 50 + 25, 3 * 50)])
def test_the_frame_maps_the_dock_point_both_ways(place: tuple[int, int]) -> None:
    data = the_file()
    found = read_map_rooms(data, 1)
    dimensions = library_parse(data).image.dimensions
    # The library's own placement of a point on the picture, as fractions.
    seen = dimensions.to_img(Point(*place))
    expected = (seen.x / dimensions.width, seen.y / dimensions.height)

    fraction = found.frame.to_fraction(*place)

    assert fraction == pytest.approx(expected)
    assert found.frame.to_mm(*fraction) == pytest.approx(place)


def test_the_frame_maps_the_corners_of_the_picture() -> None:
    frame = frame_of(the_grid())

    # The top left of the picture is the highest row of the grid, as in the library.
    assert frame.to_mm(0, 0) == (LEFT * 50, (TOP + HEIGHT - 1) * 50)
    assert frame.to_mm(1, 1) == ((LEFT + WIDTH) * 50, (TOP - 1) * 50)


def test_a_sheared_frame_is_inverted_too() -> None:
    frame = MapFrame(2, 1, 10, -1, 3, 5)
    place = frame.to_mm(0.25, 0.75)

    assert frame.to_fraction(*place) == pytest.approx((0.25, 0.75))


def test_the_version_follows_the_rooms_the_frame_and_the_map_not_the_rest() -> None:
    first = read_map_rooms(the_file(), 1)
    moved = read_map_rooms(the_file(), 1)
    other_flag = read_map_rooms(the_file(), 2)
    other_rooms = read_map_rooms(the_file(CELLS.replace(bytes([23]), bytes([15]))), 1)
    # The rest of the file (here the dock) is not part of the rooms.
    shifted_dock = read_map_rooms(
        map_file(
            block(1, le(100, 4) + le(100, 4) + le(90, 4)),
            grid_block(WIDTH, HEIGHT, CELLS, origin=(TOP, LEFT)),
        ),
        1,
    )
    other_frame = read_map_rooms(
        map_file(grid_block(WIDTH, HEIGHT, CELLS, origin=(TOP + 1, LEFT))), 1
    )

    assert first.version == moved.version == shifted_dock.version
    assert len({first.version, other_flag.version, other_rooms.version}) == 3
    assert other_frame.version != first.version


@pytest.mark.parametrize(
    ("data", "reason"),
    [
        (b"not a map", "unreadable"),
        (map_file(block(1, le(1, 4) + le(1, 4))), "no grid"),
        (map_file(block(2, b"\0" * 4, header_extra=b"\0" * 4)), "unreadable"),
    ],
)
def test_a_file_without_a_usable_grid_names_the_reason(
    data: bytes, reason: str
) -> None:
    with pytest.raises(MapRoomsError) as raised:
        read_map_rooms(data, 0)

    assert raised.value.reason == reason
    assert str(raised.value) == reason


# Room 1 (15) left, room 2 (23) right, room 3 (31) only in the top row. Rows
# from the bottom.
REMOVED_ROWS = [[15, 15, 23, 23], [15, 15, 23, 23], [15, 15, 31, 31]]


def removal_file(flags: bytes | None) -> bytes:
    cells = bytes(value for row in REMOVED_ROWS for value in row)
    blocks = [grid_block(4, 3, cells)]
    if flags is not None:
        blocks.append(block(17, flags))
    return map_file(*blocks)


def test_cells_the_robot_marks_as_removed_count_as_outside() -> None:
    flags = bytearray(12)
    # All of room 3, and the whole middle row of room 1 (a border and an area).
    flags[10] = flags[11] = 8
    flags[4] = 16
    flags[5] = 8 | 1

    found = read_map_rooms(removal_file(bytes(flags)), 0)

    assert [label.id for label in found.labels] == [1, 2]
    # Top row first: the grid's row 2, 1, 0.
    assert expand(found.cells) == [1, 1, 0, 0, 0, 0, 2, 2, 1, 1, 2, 2]
    for label in found.labels:
        assert room_at(found.cells, 4, 3, label.x, label.y) == label.id
    # Without the flags nothing is removed, and a carpet alone removes nothing.
    assert [m.id for m in read_map_rooms(removal_file(None), 0).labels] == [1, 2, 3]
    carpet = read_map_rooms(removal_file(bytes([1] * 12)), 0)
    assert carpet == read_map_rooms(removal_file(None), 0)


def counted(cells: str) -> dict[int, int]:
    """Cells per room of ``MapRooms.cells``, rooms only."""
    counts: dict[int, int] = {}
    for room in expand(cells):
        if room:
            counts[room] = counts.get(room, 0) + 1
    return counts


@pytest.mark.parametrize("removed", [False, True])
def test_room_cells_counts_as_the_rooms_do(removed: bool) -> None:
    flags = bytearray(12)
    if removed:
        flags[10] = flags[11] = 8
        flags[4] = 16
    data = removal_file(bytes(flags))

    found = room_cells(split_map_file(data))

    assert found == counted(read_map_rooms(data, 0).cells)
    assert found == cells_by_room(read_map_rooms(data, 0))
    assert found == ({1: 5, 2: 4} if removed else {1: 6, 2: 4, 3: 2})


def test_room_cells_without_a_usable_grid_is_none() -> None:
    assert room_cells(split_map_file(map_file(block(1, b"dock")))) is None
    unreadable = map_file(block(2, b"\0" * 4, header_extra=b"\0" * 4))
    assert room_cells(split_map_file(unreadable)) is None


def test_a_carpet_block_of_another_size_removes_nothing() -> None:
    flags = bytes([8] * 5)

    assert read_map_rooms(removal_file(flags), 0) == read_map_rooms(
        removal_file(None), 0
    )


def test_removed_indexes_outside_the_grid_are_ignored() -> None:
    grid = MapGrid(0, 0, 1, 2, bytes([15, 15]))

    assert map_rooms(grid, 0, frozenset({-1, 2, 99})) == map_rooms(grid, 0)
    assert expand(map_rooms(grid, 0, frozenset({0})).cells) == [0, 1]


@pytest.mark.parametrize("last", [False, True])
@pytest.mark.parametrize("wide", [True, False])
def test_a_label_stays_inside_its_cell_in_a_long_grid(wide: bool, last: bool) -> None:
    # Cells thinner than four decimals: rounding the middle would reach the edge.
    size = 10_000
    cells = bytearray(size)
    cells[size - 1 if last else 0] = 15
    width, height = (size, 1) if wide else (1, size)

    found = map_rooms(MapGrid(0, 0, height, width, bytes(cells)), 0)

    (label,) = found.labels
    assert 0 < label.x < 1
    assert 0 < label.y < 1
    assert room_at(found.cells, width, height, label.x, label.y) == 1


def test_the_rooms_of_the_task_are_a_set_of_block_11() -> None:
    data = map_file(
        grid_block(WIDTH, HEIGHT, CELLS, origin=(TOP, LEFT)),
        block(11, bytes([3, 1, 3])),
    )

    # The order of the block is not kept: it says which rooms, not their order.
    assert read_selected_rooms(data) == frozenset({1, 3})


def test_a_map_without_block_11_has_no_rooms_of_a_task() -> None:
    assert read_selected_rooms(the_file()) == frozenset()


@pytest.mark.parametrize(
    "data",
    [
        b"SECRETBYTES",
        # The header counts two rooms, the payload holds three.
        map_file(block(11, bytes([1, 2, 3]), count=2)),
    ],
)
def test_bytes_whose_block_11_cannot_be_read_are_unreadable(data: bytes) -> None:
    with pytest.raises(MapRoomsError) as raised:
        read_selected_rooms(data)

    assert raised.value.reason == "unreadable"
    assert "SECRET" not in repr(raised.value)


def test_the_version_includes_the_labels() -> None:
    found = read_map_rooms(the_file(), 1)

    text = f"1,{WIDTH},{HEIGHT},{found.frame},{found.cells},{found.labels}"

    assert found.version == hashlib.sha256(text.encode()).hexdigest()[:16]


def test_a_diagonal_step_counts_nearly_as_far_as_the_straight_line() -> None:
    # The cell nearest the walls by the straight line is (2, 2): (3, 2) is as
    # far from a wall in steps along rows and columns, but its diagonal neighbour
    # (4, 3) is outside, one step away. With a diagonal step costing as two
    # straight ones the label would be (3, 2).
    rows = [
        ".......",
        ".####..",
        ".#####.",
        ".###...",
        ".......",
    ]

    assert labelled(rows) == pytest.approx((2.0, 2.0), abs=0.01)


@pytest.fixture(autouse=True)
def _fresh_rooms() -> None:
    rooms_module._BUILT.clear()


def test_the_same_grid_is_worked_out_once_the_labels_included(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = []
    real = rooms_module._inner_cells
    monkeypatch.setattr(
        rooms_module, "_inner_cells", lambda grid: calls.append(1) or real(grid)
    )
    data = the_file()

    first = read_map_rooms(data, 1)
    # Another bytes object of the same grid, as after every refresh of core's map:
    # the rest of the file (the robot's place) changed, the grid did not.
    again = read_map_rooms(
        map_file(
            block(1, le(100, 4) + le(100, 4) + le(90, 4)),
            grid_block(WIDTH, HEIGHT, CELLS, origin=(TOP, LEFT)),
        ),
        1,
    )

    assert again == first
    assert len(calls) == 1
    # Another grid, another flag, another removal: worked out again.
    read_map_rooms(the_file(CELLS.replace(bytes([23]), bytes([15]))), 1)
    read_map_rooms(data, 2)
    read_map_rooms(removal_file(bytes([8] * 12)), 1)
    assert len(calls) == 4


def test_only_the_last_few_grids_are_kept() -> None:
    grids = [MapGrid(0, 0, 1, 2, bytes([15, value])) for value in (15, 23, 31, 39, 47)]
    for grid in grids:
        map_rooms(grid, 0)

    assert len(rooms_module._BUILT) == rooms_module._KEPT
    # The oldest was dropped, the newest are still there.
    assert (0, grids[0], frozenset()) not in rooms_module._BUILT
    assert (0, grids[-1], frozenset()) in rooms_module._BUILT


def test_the_map_in_use_stays_while_others_come_and_go() -> None:
    # Five maps polled in turn, the first read again between the others: it is
    # the least recently used only if hits do not renew it.
    grids = [MapGrid(0, 0, 1, 2, bytes([15, value])) for value in (15, 23, 31, 39, 47)]
    keep = grids[0]
    kept = map_rooms(keep, 0)
    for grid in grids[1:]:
        map_rooms(grid, 0)
        assert map_rooms(keep, 0) is kept
    assert (0, keep, frozenset()) in rooms_module._BUILT
    # The ones not used again went, the oldest first.
    assert (0, grids[1], frozenset()) not in rooms_module._BUILT


@pytest.mark.parametrize(
    ("rows", "label"),
    [
        # A diagonal step of 3 (as long as a straight one) would pick another cell.
        (
            [".....", "..#..", ".###.", "..#..", ".###.", "....."],
            (2.0, 2.0),
        ),
        # So would a step of 5.
        (
            [
                "........",
                ".#####..",
                ".######.",
                ".#####..",
                ".######.",
                ".######.",
                "..#####.",
                "........",
            ],
            (3.0, 3.0),
        ),
    ],
)
def test_the_diagonal_step_is_four_thirds_of_a_straight_one(
    rows: list[str], label: tuple[float, float]
) -> None:
    assert labelled(rows) == pytest.approx(label, abs=0.01)


@pytest.mark.parametrize(
    ("materials", "expected"),
    [
        # Room 0 is none. A code we have no word for (9) is told as it is.
        (bytes([4, 3, 4, 9]), {1: 3, 2: 4, 3: 9}),
        # The code 0 is no floor, and a short block tells nothing of room 3.
        (bytes([0, 0, 4]), {2: 4}),
        (b"", {}),
        # Numbers past 31 are no rooms.
        (bytes([3] * 40), dict.fromkeys(range(1, 32), 3)),
    ],
)
def test_the_floors_are_the_codes_by_room(
    materials: bytes, expected: dict[int, int]
) -> None:
    assert read_floors(map_file(block(24, materials))) == expected


@pytest.mark.parametrize("data", [the_file(), b"SECRETBYTES", b""])
def test_a_map_that_tells_no_floors_has_none(data: bytes) -> None:
    assert read_floors(data) == {}


# A zone that is turned, one that reaches out of the picture, and a wall.
TURNED = (300, 200, 420, 240, 380, 360, 260, 320)
OUTSIDE = (0, 0, 5000, 0, 5000, 5000, 0, 5000)
WALL = (300, 400, 555, 210)


def limits_file(*blocks: bytes, grid: bool = True) -> bytes:
    cells = [grid_block(WIDTH, HEIGHT, CELLS, origin=(TOP, LEFT))] if grid else []
    return map_file(*cells, *blocks)


def shapes(block_type: int, *records: tuple[int, ...]) -> bytes:
    payload = b"".join(le(value, 2) for record in records for value in record)
    return block(block_type, payload, count=len(records))


NO_LIMITS = (block(9), block(10), block(12))


def test_the_zones_and_walls_stand_where_the_library_puts_them() -> None:
    data = limits_file(
        shapes(9, TURNED, OUTSIDE), shapes(10, WALL), shapes(12, TURNED[::-1])
    )
    theirs = library_parse(data)
    dimensions = theirs.image.dimensions

    def placed(area: object, corners: int) -> tuple[tuple[float, float], ...]:
        places = []
        for n in range(corners):
            point = Point(getattr(area, f"x{n}"), getattr(area, f"y{n}"))
            seen = dimensions.to_img(point)
            places.append(
                (
                    round(seen.x / dimensions.width, 4),
                    round(seen.y / dimensions.height, 4),
                )
            )
        return tuple(places)

    found = read_map_limits(data, frame_of(the_grid()))

    assert found.no_go is not None
    assert found.no_mop is not None
    assert found.walls is not None
    assert found.no_go == tuple(placed(area, 4) for area in theirs.no_go_areas)
    assert found.no_mop == tuple(placed(area, 4) for area in theirs.no_mopping_areas)
    assert found.walls == tuple(placed(wall, 2) for wall in theirs.walls)
    assert [len(found.no_go), len(found.no_mop), len(found.walls)] == [2, 1, 1]
    # Its four corners stay where they are, none of them on the side of another.
    assert len({x for x, _ in found.no_go[0]} | {y for _, y in found.no_go[0]}) == 8
    # Neither cut nor moved to the edge of the picture.
    assert min(found.no_go[1])[0] < 0
    assert max(found.no_go[1])[0] > 1


def test_empty_blocks_are_a_map_without_zones_and_walls() -> None:
    # Without the count too, which the robot leaves out of some blocks.
    data = limits_file(block(9, count=0), block(10), block(12, count=0))

    found = read_map_limits(data, frame_of(the_grid()))

    assert (found.no_go, found.no_mop, found.walls) == ((), (), ())


@pytest.mark.parametrize(
    ("data", "reason"),
    [
        (b"SECRETBYTES", "unreadable"),
        # No kind is known, never none.
        (limits_file(), "no block 9, no block 12, no block 10"),
        (
            limits_file(shapes(9, TURNED[:6]), shapes(10, WALL[:3])),
            "block 9 unreadable, no block 12, block 10 unreadable",
        ),
        # The end of the file is gone: a newer block may have been there.
        (limits_file(*NO_LIMITS) + b"\0", "truncated"),
        (
            limits_file(shapes(9, *[TURNED] * 60), shapes(10, *[WALL] * 41), block(12)),
            "over 100",
        ),
        # Counted by the length alone, before a fault of the block is seen.
        (
            limits_file(shapes(9, *[TURNED] * 101, (1,)), block(10), block(12)),
            "over 100",
        ),
    ],
)
def test_what_cannot_be_read_is_not_known(data: bytes, reason: str) -> None:
    with pytest.raises(MapRoomsError) as raised:
        read_map_limits(data, frame_of(the_grid()))

    assert raised.value.reason == reason


@pytest.mark.parametrize(
    ("kind", "blocks", "reason"),
    [
        ("no_go", (shapes(10, WALL), shapes(12, TURNED)), "no block 9"),
        ("no_mop", (shapes(9, TURNED), shapes(10, WALL)), "no block 12"),
        ("walls", (shapes(9, TURNED), shapes(12, TURNED)), "no block 10"),
        # A corner short, and two zones counted for one.
        (
            "no_go",
            (shapes(9, TURNED[:6]), shapes(10, WALL), shapes(12, TURNED)),
            "block 9 unreadable",
        ),
        (
            "no_mop",
            (shapes(9, TURNED), shapes(10, WALL), block(12, bytes(16), count=2)),
            "block 12 unreadable",
        ),
        (
            "walls",
            (shapes(9, TURNED), shapes(10, WALL[:3]), shapes(12, TURNED)),
            "block 10 unreadable",
        ),
    ],
)
def test_a_kind_that_cannot_be_read_hides_no_other(
    kind: str, blocks: tuple[bytes, ...], reason: str
) -> None:
    whole = limits_file(shapes(9, TURNED), shapes(10, WALL), shapes(12, TURNED))
    frame = frame_of(the_grid())

    found = read_map_limits(limits_file(*blocks), frame)

    # Not known, never none, and the others as in the whole file.
    assert found == dataclasses.replace(
        read_map_limits(whole, frame), **{kind: None}, unknown=(reason,)
    )


def test_a_hundred_zones_and_walls_are_read() -> None:
    data = limits_file(shapes(9, *[TURNED] * 60), shapes(10, *[WALL] * 40), block(12))

    found = read_map_limits(data, frame_of(the_grid()))

    assert found.no_go is not None
    assert found.walls is not None
    assert (len(found.no_go), len(found.walls)) == (60, 40)


def test_the_zones_and_walls_are_not_of_the_version_of_the_rooms() -> None:
    drawn = limits_file(shapes(9, TURNED), shapes(10, WALL), shapes(12, TURNED))

    assert read_map_rooms(drawn, 1) == read_map_rooms(the_file(), 1)
