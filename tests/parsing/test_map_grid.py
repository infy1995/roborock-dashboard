import time

import pytest

from custom_components.roborock_dashboard.parsing.map_blocks import (
    MAX_GRID_CELLS,
    MM_PER_CELL,
    CarpetFlags,
    CellKind,
    MapBlockError,
    MapGrid,
    MapPoint,
    classify_cell,
    decode_carpet_flags,
    decode_grid,
    floor_material,
    room_of,
    to_cells,
)
from custom_components.roborock_dashboard.parsing.map_file import (
    MapBlock,
    split_map_file,
)
from tests.map_helpers import block, grid_block, map_file


def grid_of(
    width: int,
    height: int,
    cells: bytes,
    origin: tuple[int, int] = (0, 0),
    header_length: int = 28,
) -> MapGrid:
    data = map_file(
        grid_block(width, height, cells, origin=origin, header_length=header_length)
    )
    found = split_map_file(data).find(2)
    assert found is not None
    return decode_grid(found)


def reason_of(block_: MapBlock) -> str:
    with pytest.raises(MapBlockError) as error:
        decode_grid(block_)
    return error.value.reason


@pytest.mark.parametrize(
    ("value", "kind"),
    [
        (0, CellKind.OUTSIDE),
        (1, CellKind.WALL),
        (0xFF, CellKind.INSIDE),
        (7, CellKind.SCAN),
        (8, CellKind.GREY_WALL),
        (9, CellKind.SECOND_WALL),
        (15, CellKind.FLOOR),
        (0x17, CellKind.FLOOR),
        (0xF7, CellKind.FLOOR),
        (2, CellKind.UNKNOWN),
        (3, CellKind.UNKNOWN),
        (0x0C, CellKind.UNKNOWN),
        (0xFE, CellKind.UNKNOWN),
    ],
)
def test_classify_cell(value: int, kind: CellKind) -> None:
    assert classify_cell(value) is kind


@pytest.mark.parametrize(
    ("value", "room"),
    [(15, 1), (0x17, 2), (0xF7, 30), (0xFF, None), (7, None), (8, None), (1, None)],
)
def test_room_of(value: int, room: int | None) -> None:
    assert room_of(value) == room


def test_the_grid_header_is_read_from_its_end() -> None:
    cells = bytes(range(6))
    for header_length in (24, 28, 32, 40):
        grid = grid_of(3, 2, cells, (7, 9), header_length)
        assert (grid.top, grid.left, grid.height, grid.width) == (7, 9, 2, 3)
        assert grid.cells == cells


def test_row_zero_is_the_lowest_row_and_outside_reads_as_zero() -> None:
    grid = grid_of(3, 2, bytes([1, 2, 3, 4, 5, 6]))
    assert [grid.cell(x, 0) for x in range(3)] == [1, 2, 3]
    assert grid.cell(1, 1) == 5
    assert [grid.cell(-1, 0), grid.cell(3, 0), grid.cell(0, -1), grid.cell(0, 2)] == [
        0,
        0,
        0,
        0,
    ]


def test_a_header_shorter_than_24_bytes_is_refused() -> None:
    short = block(2, b"", header_extra=bytes(11))
    assert reason_of(split_map_file(map_file(short)).blocks[0]) == "header"


def test_a_grid_of_no_width_or_no_height_is_refused() -> None:
    for width, height in ((0, 3), (3, 0), (0, 0)):
        data = map_file(grid_block(width, height, b""))
        assert reason_of(split_map_file(data).blocks[0]) == "size"


def test_a_payload_that_does_not_fit_the_size_is_refused() -> None:
    for cells in (bytes(5), bytes(7)):
        data = map_file(grid_block(3, 2, cells))
        assert reason_of(split_map_file(data).blocks[0]) == "length"


def test_a_size_over_the_cap_is_refused_before_anything_is_built() -> None:
    wide = 0xFFFFFFFF
    for width, height in ((wide, wide), (MAX_GRID_CELLS + 1, 1), (2001, 2000)):
        data = map_file(grid_block(width, height, b"\0"))
        assert reason_of(split_map_file(data).blocks[0]) == "size"


def test_a_grid_at_the_cap_is_taken() -> None:
    grid = grid_of(MAX_GRID_CELLS, 1, bytes(MAX_GRID_CELLS))
    assert grid.width * grid.height == MAX_GRID_CELLS


def test_the_repr_of_a_grid_shows_no_cells() -> None:
    assert "\\xde" not in repr(grid_of(2, 1, b"\xde\xad"))


def room_grid() -> MapGrid:
    # Rows from the bottom; room 1 is value 15 and room 2 is value 23.
    rows = [
        [0, 0, 0, 0, 0, 0],
        [0, 15, 15, 0, 23, 0],
        [0, 15, 1, 0, 23, 23],
        [0, 0, 255, 7, 8, 0],
    ]
    return grid_of(6, 4, bytes(value for row in rows for value in row))


def test_room_bounds_are_the_min_and_max_cells_of_each_room() -> None:
    # (min x, min y, max x, max y), y counted from the bottom row.
    assert room_grid().room_bounds() == {1: (1, 1, 2, 2), 2: (4, 1, 5, 2)}


def test_room_bounds_leave_out_removed_cells() -> None:
    grid = room_grid()
    width = grid.width
    removed = {1 * width + 1, 2 * width + 5, 99999, -4}
    assert grid.room_bounds(removed) == {1: (1, 1, 2, 2), 2: (4, 1, 4, 2)}
    assert grid.room_bounds({1 * width + 1, 1 * width + 2, 2 * width + 1}) == {
        2: (4, 1, 5, 2)
    }


def test_room_bounds_of_a_grid_without_rooms_is_empty() -> None:
    assert grid_of(2, 2, bytes([0, 1, 255, 7])).room_bounds() == {}


def test_room_bounds_of_a_tall_grid() -> None:
    # Taller than wide: scanned by columns, the same answer.
    cells = bytes([0, 0, 0, 15, 0, 0, 15, 23, 0, 0, 23, 0, 0, 0, 0, 0])
    grid = grid_of(2, 8, cells)
    assert grid.room_bounds() == {1: (0, 1, 1, 3), 2: (0, 3, 1, 5)}


@pytest.mark.parametrize(
    "shape", [(MAX_GRID_CELLS, 1), (1, MAX_GRID_CELLS), (2000, 2000)]
)
def test_room_bounds_of_the_largest_grid_are_fast(shape: tuple[int, int]) -> None:
    width, height = shape
    cells = bytearray(width * height)
    cells[0] = 15
    cells[-1] = 23
    cells[len(cells) // 2] = 15
    grid = grid_of(width, height, bytes(cells))
    started = time.perf_counter()
    bounds = grid.room_bounds()
    assert time.perf_counter() - started < 1.0
    assert bounds[2] == (width - 1, height - 1, width - 1, height - 1)
    assert bounds[1][:2] == (0, 0)


def test_a_point_in_the_middle_of_a_cell_is_half_a_cell_from_its_corner() -> None:
    grid = grid_of(4, 4, bytes(16), (10, 20))
    assert MM_PER_CELL == 50
    assert to_cells(MapPoint(20 * 50, 10 * 50), grid) == (0.0, 0.0)
    assert to_cells(MapPoint(20 * 50 + 25, 10 * 50 + 25), grid) == (0.5, 0.5)
    assert to_cells(MapPoint(23 * 50 + 49, 12 * 50), grid) == pytest.approx((3.98, 2.0))


@pytest.mark.parametrize(
    ("bits", "carpet", "removed", "unknown"),
    [
        (0, False, False, False),
        (1, True, False, False),
        (8, False, True, False),
        (16, False, True, False),
        (1 + 8, True, True, False),
        (1 + 16, True, True, False),
        (8 + 16, False, True, False),
        (1 + 8 + 16, True, True, False),
        (32, False, False, True),
        (1 + 32, True, False, True),
        (2 + 8, False, True, True),
        (0xFF, True, True, True),
    ],
)
def test_carpet_flags_by_bits(
    bits: int, carpet: bool, removed: bool, unknown: bool
) -> None:
    flags = decode_carpet_flags(bytes([0, bits, 0]))
    assert flags.carpet == ({1} if carpet else set())
    assert flags.removed == ({1} if removed else set())
    assert flags.unknown_bits == ({1} if unknown else set())


def test_a_removed_cell_is_never_visible_carpet() -> None:
    flags = decode_carpet_flags(bytes([1, 1 + 8, 1 + 16, 0, 1]))
    assert flags.carpet == {0, 1, 2, 4}
    assert flags.removed == {1, 2}
    assert flags.visible_carpet == {0, 4}


def test_the_repr_of_carpet_flags_shows_no_cells() -> None:
    flags = CarpetFlags(frozenset({123456}), frozenset({123457}), frozenset({123458}))
    assert "12345" not in repr(flags)


def test_floor_material_is_indexed_by_room_number() -> None:
    materials = bytes([0, 3, 4, 3])
    assert [floor_material(materials, room) for room in range(4)] == [0, 3, 4, 3]
    assert floor_material(materials, 4) is None
    assert floor_material(materials, -1) is None
    assert floor_material(None, 1) is None
