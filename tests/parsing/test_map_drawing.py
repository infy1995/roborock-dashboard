"""The whole map for the card to draw, out of the bytes of the map file."""

import dataclasses
import random
from unittest.mock import Mock

import pytest

from custom_components.roborock_dashboard.parsing import (
    MapDrawing,
    MapPoint,
    MapPose,
    MapRoomsError,
    Problem,
    cell_letters,
    read_map_drawing,
    read_map_rooms,
)
from custom_components.roborock_dashboard.parsing import map_drawing as drawing_module
from custom_components.roborock_dashboard.parsing.map_blocks import decode_quads
from custom_components.roborock_dashboard.parsing.map_rooms import (
    MAX_LIMITS,
    ROOM_LETTERS,
)
from tests.map_drawings import (
    CELLS,
    DOCK,
    FLAGS,
    ISLANDS,
    KINDS,
    LEFT,
    MAPS,
    NO_ROOMS,
    OLD_MODEL,
    PARTS,
    REMOVED,
    ROBOT,
    ROOMS,
    ROUTE,
    TOP,
    carpet,
    corner,
    drawn_file,
    grid_of_picture,
    places,
    quad,
    unpacked,
)
from tests.map_helpers import block, le, map_file
from tests.sim.house import HOUSE, MapState, Point

FLOOR = 7


def house(points: int = 40) -> bytes:
    """The demo house, with a route."""
    path = [Point(*HOUSE.to_mm(5 + i % 170, 5 + i // 170)) for i in range(points)]
    return HOUSE.map_bytes(MapState(path=path))


def cell(drawing: MapDrawing, x: int, y: int) -> tuple[int, int]:
    """The room and the kind of a cell, by its column and its row from the top."""
    value = drawing.cells[y * drawing.width + x]
    return value >> 3, value & 7


def corners(*found: tuple[float, float]) -> tuple[MapPoint, ...]:
    return tuple(MapPoint(*corner(*one)) for one in found)


@pytest.mark.parametrize(
    ("letter", "drawn"),
    [
        (".", (0, 0)),
        ("#", (0, 1)),
        ("g", (0, 1)),
        ("w", (0, 1)),
        # Seen by the laser: in a room only when the map has floor of that room.
        ("x", (1, 2)),
        ("y", (0, 2)),
        # Never floor of room 0, and never room 31.
        ("s", (0, 3)),
        ("i", (0, 4)),
        ("a", (1, 7)),
        ("b", (2, 7)),
    ],
)
def test_a_cell_is_its_room_and_its_kind(letter: str, drawn: tuple[int, int]) -> None:
    drawing = read_map_drawing(drawn_file(KINDS), 0)

    found = [
        cell(drawing, x, y)
        for y, row in enumerate(KINDS)
        for x, char in enumerate(row)
        if char == letter
    ]
    assert found
    assert set(found) == {drawn}


def test_the_place_and_the_size_are_those_of_the_grid() -> None:
    drawing = read_map_drawing(drawn_file(), 3)

    assert (drawing.top, drawing.left) == (TOP, LEFT)
    assert (drawing.width, drawing.height) == (len(ROOMS[0]), len(ROOMS))
    assert len(drawing.cells) == drawing.width * drawing.height
    assert drawing.map == 3
    assert drawing.room_count == 2
    assert read_map_drawing(drawn_file(NO_ROOMS), 3).room_count == 0


def test_a_removed_cell_is_outside() -> None:
    drawing = read_map_drawing(MAPS["removed cells"], 0)

    for x, y in REMOVED:
        assert cell(drawing, x, y) == (0, 0)
    assert cell(drawing, 3, 1) == (1, FLOOR)


def test_a_mark_of_a_room_that_is_removed_whole_has_no_room() -> None:
    picture = ["aax.", "bbbb"]
    whole = carpet(picture, [(0, 0), (1, 0)])

    kept = read_map_drawing(drawn_file(picture), 0)
    gone = read_map_drawing(drawn_file(picture, {17: whole}), 0)

    assert (cell(kept, 2, 0), cell(gone, 2, 0)) == ((1, 2), (0, 2))


@pytest.mark.parametrize("raw", [*MAPS.values(), house()], ids=[*MAPS, "house"])
def test_the_floor_is_that_of_the_rooms(raw: bytes) -> None:
    drawing, rooms = read_map_drawing(raw, 0), read_map_rooms(raw, 0)

    assert (drawing.width, drawing.height) == (rooms.width, rooms.height)
    assert [value >> 3 if value & 7 == FLOOR else 0 for value in drawing.cells] == [
        ROOM_LETTERS.index(letter) for letter in cell_letters(rooms.cells)
    ]


def test_the_islands_are_as_large_as_they_say() -> None:
    # Those the card leaves out (59) and keeps (61).
    columns = [ISLANDS[y][15:25] for y in range(6)], [ISLANDS[y][28:] for y in range(6)]
    assert [sum(row.count("a") for row in one) for one in columns] == [59, 61]


def test_the_robot_the_dock_and_the_route() -> None:
    drawing = read_map_drawing(drawn_file(), 0)

    assert drawing.robot == MapPose(*ROBOT, -45)
    assert drawing.dock == MapPose(*DOCK, 90)
    assert drawing.route == tuple(MapPoint(*point) for point in ROUTE)
    assert drawing.route_flags == FLAGS
    assert drawing.task_rooms == frozenset({1})
    assert drawing.problems == ()
    assert drawing.unknown_cells == {}


def test_the_limits_and_the_thresholds_are_in_mm() -> None:
    drawing = read_map_drawing(drawn_file(), 0)

    assert drawing.no_go == (
        corners((1, 1), (3, 1), (3, 2), (1, 2)),
        # Past the edge of the map: as the robot gives it.
        corners((8, 1), (12, 3), (11, 5), (7, 3)),
    )
    assert drawing.no_mop == (corners((6, 1), (9, 1), (9, 4), (6, 4)),)
    # A wall has its two ends.
    assert drawing.walls == (corners((1, 2), (4, 3)),)
    assert drawing.thresholds == (
        corners((4.5, 1), (7.5, 1), (7.5, 21), (4.5, 21)),
        corners((2, 0), (4, 2), (3.8, 2.2), (1.8, 0.2)),
    )


def test_an_empty_block_is_none_of_them_and_a_missing_one_is_not_known() -> None:
    empty = {number: block(number, count=0) for number in (9, 10, 12, 28)}
    drawing = read_map_drawing(drawn_file(changes=dict(empty)), 0)
    missing = read_map_drawing(MAPS["old model"], 0)

    assert (drawing.no_go, drawing.no_mop, drawing.walls) == ((), (), ())
    assert drawing.thresholds == ()
    assert (missing.no_go, missing.no_mop, missing.walls) == (None, None, None)
    assert missing.thresholds is None
    assert missing.route_flags is None
    assert missing.task_rooms is None
    assert missing.route is not None
    # No rooms of a task is no news: only a clean of rooms has them.
    assert sorted(missing.problems, key=lambda problem: problem.type) == [
        Problem(number, "missing") for number in sorted(set(OLD_MODEL) - {11})
    ]


def test_a_route_without_a_point_is_a_route() -> None:
    empty = block(3, count=0, header_extra=le(4, 4) + le(0, 4))
    drawing = read_map_drawing(drawn_file(changes={3: empty, 18: block(18)}), 0)

    assert drawing.route == ()
    assert drawing.route_flags == b""
    assert places(drawing.packed.points or "") == []


@pytest.mark.parametrize("flags", [FLAGS[:-1], FLAGS + b"\x01", b""])
def test_flags_that_do_not_fit_the_route_are_left_out(flags: bytes) -> None:
    drawing = read_map_drawing(drawn_file(changes={18: block(18, flags)}), 0)

    assert drawing.route_flags is None
    assert drawing.problems == (Problem(18, "length"),)
    assert drawing.route is not None
    assert drawing.packed.flags is None


# The block that is damaged, the part that is gone with it, and why.
DAMAGED = [
    (1, "dock", "length"),
    (8, "robot", "length"),
    (9, "no_go", "unreadable"),
    (10, "walls", "unreadable"),
    (11, "task_rooms", "length"),
    (12, "no_mop", "unreadable"),
    (28, "thresholds", "length"),
]
PARTS_OF_A_DRAWING = (
    "robot",
    "dock",
    "route",
    "route_flags",
    "no_go",
    "no_mop",
    "walls",
    "thresholds",
    "task_rooms",
)


@pytest.mark.parametrize(("number", "part", "reason"), DAMAGED)
def test_a_damaged_block_takes_its_own_part_only(
    number: int, part: str, reason: str
) -> None:
    whole = read_map_drawing(drawn_file(), 0)
    damaged = block(number, b"\x01\x02\x03", count=2)
    drawing = read_map_drawing(drawn_file(changes={number: damaged}), 0)

    assert drawing.problems == (Problem(number, reason),)
    for name in PARTS_OF_A_DRAWING:
        expected = None if name == part else getattr(whole, name)
        assert getattr(drawing, name) == expected, name


def test_a_damaged_route_takes_its_flags_with_it() -> None:
    odd = block(3, b"\x01\x02\x03", count=1, header_extra=le(4, 4) + le(0, 4))
    drawing = read_map_drawing(drawn_file(changes={3: odd}), 0)

    assert (drawing.route, drawing.route_flags) == (None, None)
    assert drawing.problems == (Problem(3, "size"),)
    assert (drawing.packed.points, drawing.packed.flags) == (None, None)
    assert drawing.robot is not None


def test_flags_of_the_carpets_that_do_not_fit_remove_nothing_and_are_told() -> None:
    drawing = read_map_drawing(drawn_file(changes={17: block(17, b"\x10")}), 0)

    assert drawing.cells == read_map_drawing(drawn_file(), 0).cells
    assert drawing.problems == (Problem(17, "length"),)


def test_too_many_limits_give_none_of_the_three() -> None:
    one = quad((1, 1), (2, 1), (2, 2), (1, 2))
    many = block(9, one * (MAX_LIMITS - 1), count=MAX_LIMITS - 1)
    drawing = read_map_drawing(drawn_file(changes={9: many}), 0)

    assert (drawing.no_go, drawing.no_mop, drawing.walls) == (None, None, None)
    assert drawing.thresholds is not None
    assert {problem.type for problem in drawing.problems} == {9, 10, 12}
    assert {problem.reason for problem in drawing.problems} == {"over 100"}
    fewer = block(9, one * (MAX_LIMITS - 2), count=MAX_LIMITS - 2)
    assert read_map_drawing(drawn_file(changes={9: fewer}), 0).no_go is not None


def test_too_many_thresholds_are_not_even_decoded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    decode = Mock(wraps=decode_quads)
    monkeypatch.setattr(drawing_module, "decode_quads", decode)
    one = quad((1, 1), (2, 1), (2, 2), (1, 2))
    many = block(28, one * (MAX_LIMITS + 1), count=MAX_LIMITS + 1)
    drawing = read_map_drawing(drawn_file(changes={28: many}), 0)
    calls = decode.call_count

    assert drawing.thresholds is None
    assert drawing.problems == (Problem(28, "over 100"),)
    assert calls == 0

    most = block(28, one * MAX_LIMITS, count=MAX_LIMITS)
    found = read_map_drawing(drawn_file(changes={28: most}), 0).thresholds
    assert found is not None
    assert len(found) == MAX_LIMITS


@pytest.mark.parametrize(
    ("found", "reason"),
    [
        (block(31, bytes(48), count=2), "2 not read, 48 bytes"),
        (block(31, bytes(20)), "? not read, 20 bytes"),
    ],
)
def test_thresholds_the_robot_found_are_only_counted(found: bytes, reason: str) -> None:
    drawing = read_map_drawing(drawn_file(changes={31: found}), 0)

    assert drawing.problems == (Problem(31, reason),)
    assert drawing.thresholds == read_map_drawing(drawn_file(), 0).thresholds
    assert (
        read_map_drawing(drawn_file(changes={31: block(31, count=0)}), 0).problems == ()
    )


def test_values_of_cells_that_we_do_not_know_are_counted() -> None:
    drawing = read_map_drawing(drawn_file(KINDS), 0)

    # By the low bits alone: the others name a room.
    assert (CELLS["x"], CELLS["y"]) == (1 << 3 | 2, 9 << 3 | 2)
    assert drawing.unknown_cells == {2: 2}


@pytest.mark.parametrize(
    ("raw", "reason"),
    [
        (b"", "unreadable"),
        (b"SECRET", "unreadable"),
        (map_file(PARTS[1]), "no grid"),
        (map_file(block(2, b"\x01", count=1)), "unreadable"),
        # Cut off in the grid, which stands first in the file.
        (drawn_file()[:60], "no grid"),
    ],
)
def test_without_a_grid_there_is_no_drawing(raw: bytes, reason: str) -> None:
    with pytest.raises(MapRoomsError) as raised:
        read_map_drawing(raw, 0)
    with pytest.raises(MapRoomsError) as rooms:
        read_map_rooms(raw, 0)

    # In the words of the rooms, and nothing of the bytes.
    assert raised.value.reason == rooms.value.reason == reason
    assert "SECRET" not in repr(raised.value)


def test_a_file_that_is_cut_off_after_the_grid_is_a_plan() -> None:
    raw = map_file(grid_of_picture(ROOMS), PARTS[1], PARTS[9], PARTS[3])[:-3]
    drawing = read_map_drawing(raw, 0)

    assert drawing.cells == read_map_drawing(drawn_file(), 0).cells
    assert drawing.dock is not None
    assert drawing.route is None
    # What stood behind the cut is not known, nor are the limits, as in the push.
    assert (drawing.no_go, drawing.no_mop, drawing.walls) == (None, None, None)
    assert Problem(9, "truncated") in drawing.problems


def test_damaged_files_raise_nothing_else() -> None:
    whole = house()
    rng = random.Random(22)
    for number in range(300):
        raw = bytearray(whole)
        if number % 2:
            raw[rng.randrange(len(raw))] = rng.randrange(256)
        else:
            del raw[rng.randrange(len(raw)) :]
        try:
            read_map_drawing(bytes(raw), 0).packed  # noqa: B018 - packed as it is sent
        except MapRoomsError:
            continue


def test_the_version_follows_the_flag_and_every_byte() -> None:
    raw = drawn_file()
    version = read_map_drawing(raw, 0).version
    longer = drawn_file(changes={3: block(3, header_extra=le(0, 4) + le(4, 4) * 2)})

    assert len(version) == 16
    assert set(version) <= set("0123456789abcdef")
    assert read_map_drawing(bytes(bytearray(raw)), 0).version == version
    assert read_map_drawing(raw, 1).version != version
    assert read_map_drawing(longer, 0).version != version


def test_the_repr_holds_nothing_of_the_home() -> None:
    drawing = read_map_drawing(drawn_file(), 0)

    shown = repr(drawing)
    for name in ("cells", *PARTS_OF_A_DRAWING):
        assert f" {name}=" not in shown
    for number in (*ROUTE[0], *ROBOT, *DOCK):
        assert str(number) not in shown


def test_a_held_drawing_is_the_plan_and_the_dock_only() -> None:
    drawing = read_map_drawing(drawn_file(), 0)
    held = drawing.held()

    assert held.version != drawing.version
    assert held.version == drawing.held().version
    assert len(held.version) == 16
    for name in PARTS_OF_A_DRAWING:
        assert (getattr(held, name) is None) == (name != "dock"), name
    assert held.dock == drawing.dock
    assert dataclasses.replace(held, version="") == dataclasses.replace(
        drawing,
        version="",
        **dict.fromkeys(set(PARTS_OF_A_DRAWING) - {"dock"}),
    )


def test_what_is_packed_is_read_again() -> None:
    # Large steps back and forth, and one that does not move.
    route = [(65535, 0), (0, 65535), (0, 65535), *ROUTE]
    points = block(
        3,
        b"".join(le(value, 2) for point in route for value in point),
        count=len(route),
        header_extra=le(4, 4) + le(0, 4),
    )
    drawing = read_map_drawing(
        drawn_file(changes={3: points, 18: block(18, bytes(3) + FLAGS)}), 0
    )
    packed = drawing.packed

    assert unpacked(packed.cells) == drawing.cells
    assert packed.points is not None
    assert places(packed.points) == route
    assert packed.flags is not None
    assert unpacked(packed.flags) == bytes(3) + FLAGS
    # Packed once.
    assert drawing.packed is packed
