import ast
import dataclasses
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from custom_components.roborock_dashboard.parsing import map_blocks, map_file
from custom_components.roborock_dashboard.parsing.map_blocks import (
    MAX_GRID_CELLS,
    MAX_RECORDS,
    AutoZone,
    BlockType,
    CarpetFlags,
    CarpetModeZone,
    Furniture,
    MapBlockError,
    MapData,
    MapObstacleRecord,
    MapPath,
    MapPoint,
    MapPose,
    MapQuad,
    MapWall,
    MapZone,
    PlankDirection,
    Problem,
    decode_auto_zones,
    decode_carpet_mode_zones,
    decode_furniture,
    decode_map,
    decode_path,
    decode_path_kind,
    decode_plank_directions,
    decode_selected_rooms,
    decode_whole_integer,
)
from custom_components.roborock_dashboard.parsing.map_file import (
    MapBlock,
    split_map_file,
)
from tests.map_helpers import block, grid_block, le
from tests.map_helpers import map_file as build_file

SECRET = b"\xde\xad\xbe\xef\xca\xfe"


def u16s(*values: int) -> bytes:
    return b"".join(le(value, 2) for value in values)


def parsed(raw: bytes) -> MapBlock:
    return split_map_file(build_file(raw)).blocks[0]


def decoded(*blocks: bytes, **kwargs: int) -> MapData:
    return decode_map(split_map_file(build_file(*blocks, **kwargs)))


def reason_of(decoder: Callable[[MapBlock], Any], raw: bytes) -> str:
    with pytest.raises(MapBlockError) as error:
        decoder(parsed(raw))
    return error.value.reason


QUAD = u16s(1, 2, 3, 4, 5, 6, 7, 8)
PATH_HEADER = le(4, 4) + le(9, 4)
GRID_CELLS = bytes([0, 1, 15, 15, 23, 255])


def valid_blocks() -> list[bytes]:
    """One valid block of each decoded id, in id order."""
    return [
        block(1, le(10, 4) + le(20, 4) + le(30, 4)),
        grid_block(3, 2, GRID_CELLS, origin=(1, 2)),
        block(3, u16s(1, 2, 3, 4), count=2, header_extra=PATH_HEADER),
        block(4, u16s(5, 6), count=1, header_extra=PATH_HEADER),
        block(5, u16s(7, 8), count=1, header_extra=PATH_HEADER),
        block(6, u16s(1, 2, 3, 4), count=1),
        block(7, u16s(7, 8)),
        block(8, le(11, 4) + le(12, 4)),
        block(9, QUAD, count=1),
        block(10, u16s(1, 2, 3, 4), count=1),
        block(11, b"\x10\x11", count=2),
        block(12, QUAD, count=1),
        block(13, u16s(1, 2) + b"\x05", count=1),
        block(14, u16s(3, 4) + b"\x06", count=1),
        block(15, u16s(1, 2, 3, 4, 5), count=1),
        block(16, u16s(5, 6) + b"\x07\x00", count=1),
        block(17, bytes([1, 0, 8, 16, 0, 1 + 8])),
        block(18, b"\x01\x00\x01"),
        block(19, QUAD, count=1),
        block(20, b"\x02"),
        block(21, u16s(5, 1, 2, 3, 4) + bytes(range(8)), count=1),
        block(22, QUAD, count=1),
        block(24, bytes([0, 3, 4])),
        block(25, QUAD + u16s(300) + bytes([1, 2, 3, 4, 5]), count=1),
        block(26, le(7, 4)),
        block(32, b"\x02" + u16s(90), count=1),
        block(33, le(123456789012, 8)),
        block(36, QUAD, count=1),
        block(39, QUAD + le(2, 4), count=1),
    ]


QUAD_POINTS = MapQuad(
    tuple(MapPoint(x, y) for x, y in ((1, 2), (3, 4), (5, 6), (7, 8)))
)


def test_a_block_of_each_id_decodes_into_its_field() -> None:
    result = decoded(*valid_blocks(), major=2, minor=3, index=4, sequence=5)
    assert (result.major, result.minor, result.index, result.sequence) == (2, 3, 4, 5)
    assert result.raw == ()
    assert result.problems == ()
    assert not result.truncated
    assert result.charger == MapPose(10, 20, 30)
    assert result.robot == MapPose(11, 12, None)
    assert result.grid is not None
    assert (result.grid.top, result.grid.left) == (1, 2)
    assert result.grid.cells == GRID_CELLS
    assert result.carpet is not None
    assert result.carpet.carpet == {0, 5}
    assert result.carpet.removed == {2, 3, 5}
    assert result.mop_path_flags == b"\x01\x00\x01"
    assert result.path == MapPath(4, 9, (MapPoint(1, 2), MapPoint(3, 4)))
    assert result.goto_path == MapPath(4, 9, (MapPoint(5, 6),))
    assert result.planned_path == MapPath(4, 9, (MapPoint(7, 8),))
    assert result.clean_zones == (MapZone(1, 2, 3, 4),)
    assert result.quad_zones == (QUAD_POINTS,)
    assert result.goto_target == MapPoint(7, 8)
    assert result.no_go_zones == (QUAD_POINTS,)
    assert result.no_mop_zones == (QUAD_POINTS,)
    assert result.no_carpet_zones == (QUAD_POINTS,)
    assert result.virtual_walls == (MapWall(1, 2, 3, 4),)
    assert result.selected_rooms == (16, 17)
    assert result.obstacles == (MapObstacleRecord(1, 2, 5, None, None, None),)
    assert result.ignored_obstacles == (MapObstacleRecord(3, 4, 6, None, None, None),)
    assert result.photo_obstacles == (MapObstacleRecord(1, 2, 3, 4, 5, None),)
    assert result.ignored_photo_obstacles == (
        MapObstacleRecord(5, 6, 7, None, None, None),
    )
    assert result.floor_materials == bytes([0, 3, 4])
    assert result.plank_directions == (PlankDirection(2, 90),)
    assert result.auto_zones == (AutoZone(5, MapZone(1, 2, 3, 4), bytes(range(8))),)
    assert result.drawn_carpets == (QUAD_POINTS,)
    assert result.carpet_mode_zones == (CarpetModeZone(QUAD_POINTS, 2),)
    assert result.furniture == (Furniture(QUAD_POINTS, 300, (1, 2, 3, 4, 5)),)
    assert result.station_kind == 7
    assert result.stamp == 123456789012
    assert result.path_kind == 2


def test_every_decoder_fills_a_field_of_map_data_once() -> None:
    names = [name for name, _ in map_blocks._DECODERS.values()]
    fields = {field.name for field in dataclasses.fields(MapData)}
    assert set(names) <= fields
    assert len(names) == len(set(names))
    assert set(map_blocks._DECODERS) == {
        1,
        2,
        3,
        4,
        5,
        6,
        7,
        8,
        9,
        10,
        11,
        12,
        13,
        14,
        15,
        16,
        17,
        18,
        19,
        20,
        21,
        22,
        24,
        25,
        26,
        32,
        33,
        36,
        39,
    }
    assert BlockType.CARPET_FLAGS == 17


def test_a_file_without_blocks_is_all_empty() -> None:
    result = decoded()
    assert result == MapData(1, 0, 1, 1)
    assert result.grid is None
    assert result.clean_zones == ()
    assert result.raw == ()
    assert result.problems == ()


def test_a_block_that_does_not_fit_goes_to_raw_and_the_others_decode() -> None:
    bad = block(6, u16s(1, 2, 3), count=1)
    result = decoded(bad, block(10, u16s(1, 2, 3, 4), count=1), block(7, bytes(3)))
    assert result.clean_zones == ()
    assert result.goto_target is None
    assert result.virtual_walls == (MapWall(1, 2, 3, 4),)
    assert [b.type for b in result.raw] == [6, 7]
    assert result.problems == (Problem(6, "length"), Problem(7, "length"))


def test_a_repeated_id_the_last_decides_and_the_earlier_stays_in_raw() -> None:
    first = block(6, u16s(1, 1, 1, 1), count=1)
    middle = block(8, le(1, 4) + le(2, 4))
    last = block(6, u16s(2, 2, 2, 2), count=1)
    result = decoded(first, middle, last)
    assert result.clean_zones == (MapZone(2, 2, 2, 2),)
    assert result.raw == (parsed(first),)
    assert result.robot == MapPose(1, 2, None)
    assert result.problems == ()


def test_a_repeated_id_whose_last_copy_is_bad_leaves_the_field_empty() -> None:
    good = block(6, u16s(1, 1, 1, 1), count=1)
    bad = block(6, u16s(2, 2, 2), count=1)
    result = decoded(good, bad)
    assert result.clean_zones == ()
    assert [b.payload for b in result.raw] == [u16s(1, 1, 1, 1), u16s(2, 2, 2)]
    assert result.problems == (Problem(6, "length"),)


def test_blocks_kept_raw_come_in_file_order() -> None:
    ids = [1024, 23, 27, 28, 29, 30, 31, 34, 41, 44, 48, 57, 37, 99, 5000, 42, 60]
    blocks = [block(i, bytes([i % 256])) for i in ids]
    result = decoded(blocks[0], block(10, u16s(1, 2, 3, 4), count=1), *blocks[1:])
    assert [b.type for b in result.raw] == ids
    assert result.problems == ()
    assert result.virtual_walls == (MapWall(1, 2, 3, 4),)


def test_the_carpet_must_have_a_flag_for_each_cell_of_the_grid() -> None:
    grid = grid_block(3, 2, GRID_CELLS)
    for payload in (bytes(5), bytes(7)):
        result = decoded(grid, block(17, payload))
        assert result.carpet is None
        assert result.grid is not None
        assert result.problems == (Problem(17, "length"),)
        assert [b.type for b in result.raw] == [17]


def test_the_carpet_is_checked_against_a_grid_that_comes_after_it() -> None:
    result = decoded(block(17, bytes(7)), grid_block(3, 2, GRID_CELLS))
    assert result.carpet is None
    assert result.problems == (Problem(17, "length"),)
    assert result.grid is not None


def test_the_carpet_is_taken_as_it_is_without_a_usable_grid() -> None:
    assert decoded(block(17, bytes(7))).carpet is not None
    broken_grid = grid_block(3, 2, bytes(5))
    result = decoded(broken_grid, block(17, bytes(7)))
    assert result.carpet is not None
    assert result.grid is None
    assert result.problems == (Problem(2, "length"),)


def test_the_truncation_of_the_file_is_passed_on() -> None:
    data = build_file(block(10, u16s(1, 2, 3, 4), count=1)) + b"123"
    result = decode_map(split_map_file(data))
    assert result.truncated
    assert result.virtual_walls == (MapWall(1, 2, 3, 4),)


# The decoders of the other blocks.


def test_the_path_kind_is_one_byte() -> None:
    assert decode_path_kind(parsed(block(20, b"\x09"))) == 9
    assert reason_of(decode_path_kind, block(20, b"")) == "length"
    assert reason_of(decode_path_kind, block(20, b"\0\0")) == "length"


def test_a_whole_integer_is_one_to_eight_bytes_little_endian() -> None:
    assert decode_whole_integer(parsed(block(26, b"\x01"))) == 1
    assert decode_whole_integer(parsed(block(26, le(0x0102, 2)))) == 0x0102
    assert decode_whole_integer(parsed(block(33, le(2**64 - 1, 8)))) == 2**64 - 1
    assert reason_of(decode_whole_integer, block(26, b"")) == "length"
    assert reason_of(decode_whole_integer, block(26, bytes(9))) == "length"


def test_auto_zones_are_18_bytes_each() -> None:
    one = u16s(1, 10, 20, 30, 40) + bytes(range(8))
    two = u16s(65535, 0, 0, 65535, 65535) + bytes(8)
    assert decode_auto_zones(parsed(block(21, one + two, count=2))) == (
        AutoZone(1, MapZone(10, 20, 30, 40), bytes(range(8))),
        AutoZone(65535, MapZone(0, 0, 65535, 65535), bytes(8)),
    )
    assert reason_of(decode_auto_zones, block(21, one[:-1], count=1)) == "length"
    assert decode_auto_zones(parsed(block(21, b"", count=0))) == ()


def test_furniture_is_strictly_23_bytes_each() -> None:
    record = QUAD + u16s(65535) + bytes([0, 1, 2, 3, 255])
    assert len(record) == 23
    assert (
        decode_furniture(parsed(block(25, record * 2, count=2)))
        == (Furniture(QUAD_POINTS, 65535, (0, 1, 2, 3, 255)),) * 2
    )
    assert reason_of(decode_furniture, block(25, record[:-1], count=1)) == "length"
    assert reason_of(decode_furniture, block(25, record + b"\0", count=1)) == "length"


def test_plank_directions_are_three_bytes_each() -> None:
    raw = b"\x01" + u16s(0) + b"\xff" + u16s(65535)
    assert decode_plank_directions(parsed(block(32, raw, count=2))) == (
        PlankDirection(1, 0),
        PlankDirection(255, 65535),
    )
    assert reason_of(decode_plank_directions, block(32, raw, count=3)) == "length"


def test_carpet_mode_zones_have_their_quads_first_and_their_modes_after() -> None:
    other = u16s(0, 0, 65535, 0, 65535, 65535, 0, 65535)
    raw = QUAD + other + le(3, 4) + le(0xFFFFFFFF, 4)
    zones = decode_carpet_mode_zones(parsed(block(39, raw, count=2)))
    assert zones[0] == CarpetModeZone(QUAD_POINTS, 3)
    assert zones[1].mode == 0xFFFFFFFF
    assert zones[1].quad.points[2] == MapPoint(65535, 65535)
    assert reason_of(decode_carpet_mode_zones, block(39, raw[:-1], count=2)) == "length"
    assert reason_of(decode_carpet_mode_zones, block(39, raw, count=1)) == "length"
    assert decode_carpet_mode_zones(parsed(block(39, b"", count=0))) == ()
    assert len(decode_carpet_mode_zones(parsed(block(39, raw)))) == 2


# Nothing of a block leaks.


def test_the_reasons_are_fixed_words_and_hold_no_bytes() -> None:
    bad = [
        block(6, SECRET, count=1),
        block(7, SECRET),
        block(8, SECRET),
        block(3, SECRET, header_extra=SECRET),
        block(15, SECRET + b"\0", count=2),
        block(26, SECRET + SECRET),
        grid_block(0, 1, SECRET),
        block(9, SECRET, count=1),
    ]
    result = decoded(*bad)
    assert {p.reason for p in result.problems} <= {"length", "header", "size"}
    assert len(result.problems) == len(bad)
    for problem in result.problems:
        shown = repr(problem)
        assert "xde" not in shown
        assert repr(SECRET) not in shown
        assert SECRET.decode("latin-1") not in shown


def test_the_repr_of_a_decoded_map_shows_no_bytes() -> None:
    secret_cells = bytes([0xDE, 0xAD, 0xBE, 0xEF, 0xCA, 0xFE])
    name = b"secretphotoname1"
    named = u16s(1, 2, 3, 4, 5) + b"\0\0" + name
    result = decoded(
        grid_block(3, 2, secret_cells),
        block(17, secret_cells),
        block(18, secret_cells),
        block(24, secret_cells),
        block(15, named, count=1),
        block(16, SECRET),
        block(21, u16s(5, 1, 2, 3, 4) + SECRET + SECRET[:2], count=1),
        block(60000, SECRET, header_extra=SECRET),
    )
    text = repr(result) + repr(result.photo_obstacles) + repr(result.auto_zones)
    assert text
    for hidden in (SECRET, secret_cells, name):
        assert repr(hidden) not in text
        assert hidden.decode("latin-1") not in text
    assert result.photo_obstacles[0].photo_id == "secretphotoname1"
    assert result.raw


# The modules stay shaped like a library module.


@pytest.mark.parametrize("module", [map_file, map_blocks])
def test_the_modules_import_no_logging_and_no_home_assistant(module: Any) -> None:
    source = Path(module.__file__).read_text(encoding="utf-8")
    imported = {
        name.split(".")[0]
        for node in ast.walk(ast.parse(source))
        for name in (
            [alias.name for alias in node.names]
            if isinstance(node, ast.Import)
            else [node.module or ""]
            if isinstance(node, ast.ImportFrom) and node.level == 0
            else []
        )
    }
    assert "logging" not in imported
    assert not [name for name in imported if "homeassistant" in name]
    assert "homeassistant" not in source.lower()
    assert "logging" not in source


# Blocks whose header is only the fixed 8 bytes, with no count.


def test_plank_directions_are_counted_by_the_payload_without_a_count() -> None:
    raw = b"\x02" + u16s(0) + b"\x03" + u16s(90) + b"\x07" + u16s(180)
    assert decode_plank_directions(parsed(block(32, raw))) == (
        PlankDirection(2, 0),
        PlankDirection(3, 90),
        PlankDirection(7, 180),
    )
    assert decode_plank_directions(parsed(block(32, b""))) == ()
    assert decode_plank_directions(parsed(block(32, raw, count=3))) == (
        decode_plank_directions(parsed(block(32, raw)))
    )
    assert reason_of(decode_plank_directions, block(32, raw[:-1])) == "length"
    assert reason_of(decode_plank_directions, block(32, raw, count=2)) == "length"
    assert reason_of(decode_plank_directions, block(32, b"", count=1)) == "length"


@pytest.mark.parametrize(
    ("block_id", "payload", "field", "expected"),
    [
        (17, bytes([1, 0, 8, 16, 0, 0]), "carpet", None),
        (18, b"\x01\x00\x01", "mop_path_flags", b"\x01\x00\x01"),
        (24, bytes([0, 3, 4]), "floor_materials", bytes([0, 3, 4])),
        (26, le(7, 4), "station_kind", 7),
        (33, le(123456, 8), "stamp", 123456),
        (32, b"\x02" + u16s(90), "plank_directions", (PlankDirection(2, 90),)),
    ],
)
def test_blocks_with_an_eight_byte_header_decode(
    block_id: int, payload: bytes, field: str, expected: object
) -> None:
    raw = block(block_id, payload)
    assert len(raw) == 8 + len(payload)
    result = decoded(raw)
    assert result.problems == ()
    assert result.raw == ()
    value = getattr(result, field)
    if block_id == 17:
        assert value is not None
        assert value.carpet == {0}
    else:
        assert value == expected


# The carpet flags are held as the bytes they came in.


def test_a_carpet_block_without_a_grid_costs_no_memory_per_cell() -> None:
    size = MAX_GRID_CELLS
    result = decoded(block(17, bytes(size)))
    assert result.problems == ()
    assert result.carpet is not None
    assert isinstance(result.carpet.flags, bytes)
    assert len(result.carpet.flags) == size
    held = vars(result.carpet).values()
    assert not [value for value in held if isinstance(value, set | frozenset)]


def test_a_carpet_block_over_the_cell_cap_is_a_problem_with_or_without_a_grid() -> None:
    size = MAX_GRID_CELLS + 1
    for blocks in (
        [block(17, bytes(size))],
        [grid_block(3, 2, GRID_CELLS), block(17, bytes(size))],
    ):
        result = decoded(*blocks)
        assert result.carpet is None
        assert result.problems == (Problem(17, "length"),)
        assert [b.type for b in result.raw] == [17]


def test_the_last_grid_decides_the_size_of_the_carpet() -> None:
    first = grid_block(3, 2, GRID_CELLS)
    last = grid_block(4, 3, bytes(12))
    good = decoded(first, last, block(17, bytes(12)))
    assert good.carpet is not None
    assert good.problems == ()
    # Sized for the first grid, it does not fit the last.
    bad = decoded(first, last, block(17, bytes(6)))
    assert bad.carpet is None
    assert bad.problems == (Problem(17, "length"),)


# The most records one block may decode into.


def test_a_fixed_stride_block_may_hold_the_most_records_but_not_one_more() -> None:
    assert len(decode_selected_rooms(parsed(block(11, bytes(MAX_RECORDS))))) == (
        MAX_RECORDS
    )
    assert reason_of(decode_selected_rooms, block(11, bytes(MAX_RECORDS + 1))) == (
        "records"
    )


def test_a_path_may_hold_the_most_points_but_not_one_more() -> None:
    extra = le(4, 4) + le(0, 4)
    exact = block(3, bytes(4 * MAX_RECORDS), count=0, header_extra=extra)
    assert len(decode_path(parsed(exact)).points) == MAX_RECORDS
    over = block(3, bytes(4 * (MAX_RECORDS + 1)), count=0, header_extra=extra)
    assert reason_of(decode_path, over) == "records"


def test_a_block_over_the_record_limit_stays_in_raw_with_its_reason() -> None:
    result = decoded(block(11, bytes(MAX_RECORDS + 1)))
    assert result.selected_rooms == ()
    assert result.problems == (Problem(11, "records"),)
    assert [b.type for b in result.raw] == [11]


def test_visible_carpet_is_the_carpet_cells_that_are_not_removed() -> None:
    assert CarpetFlags(bytes([1 + 8, 1 + 16, 1 + 8 + 16])).visible_carpet == set()
    mixed = CarpetFlags(bytes([1, 1 + 8, 0, 8, 1 + 32, 1 + 16, 1]))
    assert mixed.visible_carpet == {0, 4, 6}
    assert mixed.carpet == {0, 1, 4, 5, 6}
    assert mixed.removed == {1, 3, 5}
