"""Our map parser against the library's, on the same made-up map file.

A mistake made the same way in a decoder and in its test (a swapped axis, the
header read from its start, a flipped row) cannot be caught by tests of our own
parser alone; the library's parser, which core ships, is the second opinion for
what both decode.
"""

import pytest
from vacuum_map_parser_base.config.color import ColorsPalette
from vacuum_map_parser_base.config.image_config import ImageConfig
from vacuum_map_parser_base.config.size import Sizes
from vacuum_map_parser_base.map_data import MapData as LibraryMapData
from vacuum_map_parser_base.map_data import Point
from vacuum_map_parser_roborock.map_data_parser import RoborockMapDataParser

from custom_components.roborock_dashboard.parsing.map_blocks import (
    MM_PER_CELL,
    MapData,
    MapPoint,
    decode_map,
    to_cells,
)
from custom_components.roborock_dashboard.parsing.map_file import split_map_file
from tests.map_helpers import block, grid_block, le, map_file

WIDTH, HEIGHT = 8, 6
TOP, LEFT = 3, 5
# Rows from the bottom. Rooms 1, 2 and 3 are the values 15, 23 and 31.
ROWS = [
    [0, 1, 1, 1, 1, 1, 1, 0],
    [1, 15, 15, 15, 9, 23, 23, 1],
    [1, 15, 15, 15, 1, 23, 23, 1],
    [1, 15, 15, 15, 8, 23, 23, 1],
    [255, 1, 1, 1, 1, 31, 31, 1],
    [0, 0, 0, 0, 7, 1, 1, 0],
]
CELLS = bytes(value for row in ROWS for value in row)


def index(x: int, y: int) -> int:
    return y * WIDTH + x


def flags() -> bytes:
    result = bytearray(WIDTH * HEIGHT)
    # Carpet inside room 1, where it leaves the box of the room as it is.
    result[index(2, 2)] = 1
    # Carpet that is removed, on the edge of room 3: nothing of it is left.
    result[index(6, 4)] = 1 | 8
    result[index(4, 1)] = 16
    result[index(3, 2)] = 32
    return bytes(result)


def u16s(*values: int) -> bytes:
    return b"".join(le(value, 2) for value in values)


PATH_HEADER = le(4, 4) + le(7, 4)
QUADS = [
    (1000, 2000, 1100, 2000, 1100, 2100, 1000, 2100),
    (0, 65535, 65535, 65535, 65535, 0, 0, 0),
]
PHOTO_NAME = b"photo-0123456789"
NUL_NAME = b"ab" + bytes(14)


def photo(x: int, y: int, kind: int, name: bytes) -> bytes:
    return u16s(x, y, kind, 7, 4) + b"\0\0" + name


def the_file(*, robot_angle: bool = True) -> bytes:
    robot = (
        le((LEFT + 3) * 50, 4)
        + le((TOP + 2) * 50, 4)
        + (le(200, 4) if robot_angle else b"")
    )
    return map_file(
        block(1, le(2500, 4) + le(3000, 4) + le(90, 4)),
        grid_block(WIDTH, HEIGHT, CELLS, origin=(TOP, LEFT), header_length=32),
        block(
            3,
            u16s(1000, 2000, 1050, 2000, 1100, 2050),
            # The number of points is false on purpose: the payload decides, in the
            # library and in ours.
            count=2,
            header_extra=PATH_HEADER,
        ),
        block(6, u16s(10, 20, 30, 40, 50, 60, 65535, 0), count=2),
        block(8, robot),
        block(9, b"".join(u16s(*quad) for quad in QUADS), count=2),
        block(10, u16s(1, 2, 3, 4, 65535, 0, 0, 65535), count=2),
        block(11, bytes([1, 3]), count=2),
        block(12, u16s(*QUADS[0]), count=1),
        block(13, u16s(11, 12) + b"\x05" + u16s(13, 14) + b"\x06", count=2),
        block(
            15,
            photo(100, 200, 49, PHOTO_NAME)
            + photo(300, 400, 0, bytes(16))
            + photo(500, 600, 25, NUL_NAME),
            count=3,
        ),
        block(16, u16s(21, 22, 50) + u16s(23, 24, 3), count=2),
        block(17, flags()),
        block(19, u16s(*QUADS[1]), count=1),
    )


def library_parse(data: bytes) -> LibraryMapData:
    parser = RoborockMapDataParser(ColorsPalette(), Sizes(), [], ImageConfig(), [])
    return parser.parse(data)


def ours(data: bytes) -> MapData:
    return decode_map(split_map_file(data))


def corners(quad: object) -> tuple[int, ...]:
    return tuple(
        coordinate for point in quad.points for coordinate in (point.x, point.y)
    )  # type: ignore[attr-defined]


def test_the_fields_both_decode_are_equal() -> None:
    data = the_file()
    theirs, mine = library_parse(data), ours(data)
    assert mine.problems == ()
    assert mine.raw == ()

    assert (mine.charger.x, mine.charger.y, mine.charger.angle) == (
        theirs.charger.x,
        theirs.charger.y,
        theirs.charger.a,
    )
    assert (mine.robot.x, mine.robot.y, mine.robot.angle) == (
        theirs.vacuum_position.x,
        theirs.vacuum_position.y,
        theirs.vacuum_position.a,
    )
    assert [(p.x, p.y) for p in mine.path.points] == [
        (p.x, p.y) for p in theirs.path.path[0]
    ]
    assert mine.path.point_size == theirs.path.point_size == 4
    assert mine.path.angle == theirs.path.angle == 7
    assert [(z.x0, z.y0, z.x1, z.y1) for z in mine.clean_zones] == [
        (z.x0, z.y0, z.x1, z.y1) for z in theirs.zones
    ]
    assert [(w.x0, w.y0, w.x1, w.y1) for w in mine.virtual_walls] == [
        (w.x0, w.y0, w.x1, w.y1) for w in theirs.walls
    ]
    assert bytes(mine.selected_rooms) == theirs.blocks == bytes([1, 3])


def test_the_areas_both_decode_are_equal() -> None:
    data = the_file()
    theirs, mine = library_parse(data), ours(data)
    for ours_, theirs_ in (
        (mine.no_go_zones, theirs.no_go_areas),
        (mine.no_mop_zones, theirs.no_mopping_areas),
        (mine.no_carpet_zones, theirs.no_carpet_areas),
    ):
        assert [corners(quad) for quad in ours_] == [
            (a.x0, a.y0, a.x1, a.y1, a.x2, a.y2, a.x3, a.y3) for a in theirs_
        ]
    assert corners(mine.no_go_zones[1]) == QUADS[1]
    assert corners(mine.no_carpet_zones[0]) == QUADS[1]


def test_the_obstacles_both_decode_are_equal() -> None:
    data = the_file()
    theirs, mine = library_parse(data), ours(data)
    assert [(o.x, o.y) for o in mine.obstacles] == [
        (o.x, o.y) for o in theirs.obstacles
    ]
    for mine_list, theirs_list in (
        (mine.photo_obstacles, theirs.obstacles_with_photo),
        (mine.ignored_photo_obstacles, theirs.ignored_obstacles_with_photo),
    ):
        assert len(mine_list) == len(theirs_list) > 0
        for record, other in zip(mine_list, theirs_list, strict=True):
            assert (record.x, record.y, record.type) == (
                other.x,
                other.y,
                other.details.type,
            )
    # The photo ids, byte for byte, with the NULs of a short name.
    assert [o.photo_id for o in mine.photo_obstacles] == [
        o.details.photo_name for o in theirs.obstacles_with_photo
    ]
    assert [o.photo_id for o in mine.photo_obstacles] == [
        PHOTO_NAME.decode(),
        None,
        NUL_NAME.decode(),
    ]


@pytest.mark.parametrize("record_size", [6, 10])
def test_short_photo_obstacle_records_agree(record_size: int) -> None:
    record = u16s(1000, 2000, 49, 7, 4)[:record_size]
    data = map_file(block(15, record * 2, count=2))
    theirs, mine = library_parse(data), ours(data)
    assert [(o.x, o.y, o.type) for o in mine.photo_obstacles] == [
        (o.x, o.y, o.details.type) for o in theirs.obstacles_with_photo
    ]
    assert [o.u1 for o in mine.photo_obstacles] == [
        7 if record_size == 10 else None
    ] * 2
    assert all(o.photo_id is None for o in mine.photo_obstacles)


def test_a_photo_name_that_is_not_ascii_is_a_record_without_an_id() -> None:
    name = b"ab\xc3\xa9defghijklmno"
    data = map_file(block(15, photo(1, 2, 3, name), count=1))
    # The library raises on such a name; ours keeps the obstacle.
    with pytest.raises(UnicodeDecodeError):
        library_parse(data)
    assert [(o.x, o.y, o.photo_id) for o in ours(data).photo_obstacles] == [
        (1, 2, None)
    ]


def test_a_robot_of_eight_bytes_has_no_angle_in_either() -> None:
    data = the_file(robot_angle=False)
    assert library_parse(data).vacuum_position.a is None
    assert ours(data).robot.angle is None


def test_the_carpet_and_removed_cells_are_equal() -> None:
    data = the_file()
    theirs, mine = library_parse(data), ours(data)
    assert mine.carpet.carpet == theirs.carpet_map == {index(2, 2), index(6, 4)}
    removed = theirs.additional_parameters["removed_map"]
    assert mine.carpet.removed == removed == {index(6, 4), index(4, 1)}
    assert mine.carpet.unknown_bits == {index(3, 2)}
    assert mine.carpet.visible_carpet == {index(2, 2)}


def test_the_room_boxes_are_equal() -> None:
    data = the_file()
    theirs, mine = library_parse(data), ours(data)
    assert mine.grid is not None
    assert mine.carpet is not None
    bounds = mine.grid.room_bounds(mine.carpet.removed)
    assert set(bounds) == set(theirs.rooms) == {1, 2, 3}
    for number, (x0, y0, x1, y1) in bounds.items():
        room = theirs.rooms[number]
        assert (room.x0, room.y0, room.x1, room.y1) == (
            (x0 + LEFT) * MM_PER_CELL,
            (y0 + TOP) * MM_PER_CELL,
            (x1 + LEFT) * MM_PER_CELL,
            (y1 + TOP) * MM_PER_CELL,
        )
    # Room 3 lost its removed cell in both.
    assert bounds[3] == (5, 4, 5, 4)


def test_the_grid_of_a_32_byte_header_is_the_same() -> None:
    data = the_file()
    theirs, mine = library_parse(data), ours(data)
    image = theirs.image
    assert mine.grid is not None
    assert (mine.grid.top, mine.grid.left) == (
        image.dimensions.top,
        image.dimensions.left,
    )
    assert (mine.grid.height, mine.grid.width) == (
        image.dimensions.height,
        image.dimensions.width,
    )
    assert mine.grid.cells == CELLS


@pytest.mark.parametrize(
    "place",
    [(5 * 50, 3 * 50), (7 * 50 + 25, 6 * 50 + 25), (12 * 50 + 49, 8 * 50)],
)
def test_a_point_lands_one_row_above_where_the_library_puts_it(
    place: tuple[int, int],
) -> None:
    # The library maps a point to the corner of its cell (its own row counts
    # from the top, minus one): the middle of a cell is half a cell further. Ours
    # is the continuous place; with y up the picture's row is ``height - y``,
    # one row below the library's.
    data = the_file()
    theirs, mine = library_parse(data), ours(data)
    dimensions = theirs.image.dimensions
    assert dimensions.scale == 1
    assert mine.grid is not None
    cell_x, cell_y = to_cells(MapPoint(*place), mine.grid)
    seen = dimensions.to_img(Point(*place))
    assert seen.x == pytest.approx(cell_x)
    assert seen.y + 1 == pytest.approx(mine.grid.height - cell_y)
