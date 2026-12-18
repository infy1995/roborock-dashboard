"""The rooms of a map as a compact grid over its picture, and its frame."""

import pytest
from vacuum_map_parser_base.map_data import Point

from custom_components.roborock_dashboard.parsing import (
    MapFrame,
    MapRoomsError,
    frame_of,
    map_rooms,
    read_map_rooms,
    read_selected_rooms,
    room_of,
)
from custom_components.roborock_dashboard.parsing.map_blocks import MapGrid
from custom_components.roborock_dashboard.parsing.map_rooms import ROOM_LETTERS
from tests.map_helpers import block, grid_block, le, map_file
from tests.parsing.test_map_library_agreement import library_parse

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
