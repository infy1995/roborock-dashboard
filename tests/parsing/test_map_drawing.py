"""The whole map for the card to draw, out of the bytes of the map file."""

import dataclasses
import random
from unittest.mock import Mock

import pytest

from custom_components.roborock_dashboard.parsing import (
    Carpets,
    FurniturePiece,
    MapDrawing,
    MapPoint,
    MapPose,
    MapRoomsError,
    Problem,
    RoomFloor,
    cell_letters,
    read_map_drawing,
    read_map_rooms,
)
from custom_components.roborock_dashboard.parsing import map_blocks as blocks_module
from custom_components.roborock_dashboard.parsing import map_drawing as drawing_module
from custom_components.roborock_dashboard.parsing.map_blocks import decode_quads
from custom_components.roborock_dashboard.parsing.map_rooms import (
    MAX_LIMITS,
    ROOM_LETTERS,
)
from tests.map_drawings import (
    BED,
    CARPET,
    CELLS,
    DIRTY,
    DOCK,
    DRY,
    FLAGS,
    FURNITURE,
    ISLANDS,
    KINDS,
    LEFT,
    MAPS,
    NO_ROOMS,
    OLD_MODEL,
    OPTIONAL,
    PARTS,
    REMOVED,
    ROBOT,
    ROOMS,
    ROUTE,
    TOP,
    UNKNOWN_KIND,
    WET,
    carpet,
    carpet_zones,
    corner,
    dirty_place,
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
    # What an older model or another job never has is no news.
    assert sorted(missing.problems, key=lambda problem: problem.type) == [
        Problem(number, "missing") for number in sorted(set(OLD_MODEL) - set(OPTIONAL))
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
    (6, "task_zones", "length"),
    (7, "target", "length"),
    (19, "no_carpet", "length"),
    (25, "furniture", "length"),
    (36, "task_zones", "length"),
    (42, "dirty", "length"),
    (45, "dirty", "length"),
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
    "task_zones",
    "target",
    "no_carpet",
    "floors",
    "carpets",
    "furniture",
    "dirty",
)
# What belongs to the plan, and stays while the robot does not tell its map.
OF_THE_PLAN = {"dock", "floors", "carpets", "furniture"}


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
    read_map_drawing(drawn_file(changes={28: None}), 0)
    read_calls = decode.call_count
    decode.reset_mock()
    one = quad((1, 1), (2, 1), (2, 2), (1, 2))
    many = block(28, one * (MAX_LIMITS + 1), count=MAX_LIMITS + 1)
    drawing = read_map_drawing(drawn_file(changes={28: many}), 0)
    calls = decode.call_count

    assert drawing.thresholds is None
    assert drawing.problems == (Problem(28, "over 100"),)
    # Those of other blocks only.
    assert calls == read_calls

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
    # Nor does that of its parts.
    of_a_part = repr((drawing.carpets, drawing.furniture))
    assert "MapPoint" not in of_a_part


def test_a_held_drawing_is_the_plan_only() -> None:
    drawing = read_map_drawing(drawn_file(), 0)
    held = drawing.held()

    assert held.version != drawing.version
    assert held.version == drawing.held().version
    assert len(held.version) == 16
    for name in PARTS_OF_A_DRAWING:
        assert (getattr(held, name) is None) == (name not in OF_THE_PLAN), name
    assert dataclasses.replace(held, version="") == dataclasses.replace(
        drawing,
        version="",
        **dict.fromkeys(set(PARTS_OF_A_DRAWING) - OF_THE_PLAN),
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


def read(**changes: bytes | None) -> MapDrawing:
    """Read the map of the tests with other blocks, by ``b`` and their number."""
    blocks = {int(name[1:]): made for name, made in changes.items()}
    return read_map_drawing(drawn_file(changes=blocks), 0)


def test_the_floors_with_the_way_their_planks_lie() -> None:
    # Room 3 is of something else, and rooms from 4 on are not told.
    assert read().floors == {1: RoomFloor("wood", 90), 2: RoomFloor("tile", 0)}
    # Without the directions, or with another angle, they lie along x.
    along_x = {1: RoomFloor("wood", 0), 2: RoomFloor("tile", 0)}
    turned = block(32, b"\x01" + le(45, 2))
    assert read(b32=None).floors == read(b32=turned).floors == along_x
    odd = read(b32=block(32, b"\x01"))
    assert odd.floors == along_x
    assert odd.problems == (Problem(32, "length"),)
    # Judged by their length alone, as the others are.
    one = b"\x01" + le(90, 2)
    most = read(b32=block(32, one * MAX_LIMITS))
    assert most.problems == ()
    more = read(b32=block(32, one * (MAX_LIMITS + 1)))
    assert more.floors == along_x
    assert more.problems == (Problem(32, "over 100"),)
    assert read(b24=block(24)).floors == {}
    assert read(b24=None).floors is None


def test_an_area_that_the_user_drew_and_the_robot_tells_is_one() -> None:
    drawn = corners(*CARPET)
    found = read()
    assert found.carpets == Carpets((drawn,), None, cells_known=False)
    # Either block alone tells them, too.
    for left_out in ("b22", "b39"):
        alone = read(**{left_out: None}).carpets
        assert alone is not None
        assert alone.areas is not None
        assert [frozenset(area) for area in alone.areas] == [frozenset(drawn)]
    assert read(b22=None, b39=None).carpets is None
    empty = read(b22=block(22, count=0), b39=None).carpets
    assert empty == Carpets((), None, cells_known=False)


def test_a_speck_counts_only_when_the_user_drew_it() -> None:
    # 50 x 45 cm, and 50 x 50 cm.
    speck = ((0, 0), (10, 0), (10, 9), (0, 9))
    large = ((0, 0), (10, 0), (10, 10), (0, 10))
    told = read(b39=carpet_zones(speck, large), b22=None).carpets
    assert told == Carpets((corners(*large),), None, cells_known=False)
    drawn = read(b39=carpet_zones(speck), b22=block(22, quad(*speck))).carpets
    assert drawn == Carpets((corners(*speck),), None, cells_known=False)


@pytest.mark.parametrize("damaged", [22, 39])
def test_a_damaged_block_of_carpets_leaves_the_other(damaged: int) -> None:
    found = read(**{f"b{damaged}": block(damaged, b"\x01", count=2)})
    assert found.problems == (Problem(damaged, "length"),)
    assert found.carpets is not None
    assert found.carpets.areas is not None
    assert len(found.carpets.areas) == 1


@pytest.mark.parametrize("damaged", [22, 39])
def test_no_carpet_beside_a_damaged_block_is_not_none_of_them(damaged: int) -> None:
    other = 61 - damaged
    # 50 x 45 cm: a speck, which only the robot found, is not a carpet either.
    speck = carpet_zones(((0, 0), (10, 0), (10, 9), (0, 9)))
    broken = {f"b{damaged}": block(damaged, b"\x01", count=2)}
    for nothing in (block(other, count=0), *((speck,) if other == 39 else ())):
        assert read(**broken, **{f"b{other}": nothing}).carpets is None
    # The cells are told, and the areas are not known.
    cells = read(**broken, b17=carpet(ROOMS, []), **{f"b{other}": block(other)})
    assert cells.carpets is not None
    assert cells.carpets.areas is None
    assert cells.carpets.cells_known


def test_no_carpet_in_a_file_that_is_cut_off_is_not_none_of_them() -> None:
    whole = map_file(grid_of_picture(ROOMS), block(22), PARTS[3])
    assert read_map_drawing(whole, 0).carpets == Carpets((), None, cells_known=False)
    # Block 39 may have stood behind the cut.
    assert read_map_drawing(whole[:-1], 0).carpets is None


def cells_of(rows: list[str]) -> tuple[Carpets | None, str]:
    """Read cells drawn as text (``x`` a carpet), and draw what is kept of them."""
    flags = {"x": 1, "b": 1 | 8, "r": 1 | 16, "k": 8, ".": 0, "o": 2, "m": 5}
    raw = b"".join(bytes(flags[one] for one in row) for row in reversed(rows))
    picture = ["a" * len(rows[0])] * len(rows)
    changes = {17: block(17, raw), 22: None, 39: None}
    carpets = read_map_drawing(drawn_file(picture, changes), 0).carpets
    assert carpets is not None
    assert carpets.cells_known
    if carpets.cells is None:
        return carpets, ""
    wide = len(rows[0])
    shown = "".join(".x"[one] for one in carpets.cells)
    return carpets, "\n".join(
        shown[at : at + wide] for at in range(0, len(shown), wide)
    )


def test_only_large_groups_of_cells_are_a_carpet() -> None:
    # 40 cells on the left; 39 on the right, and one that touches them at a corner.
    left, right = "x" * 8, "x" * 8
    rows = [
        f"{left}..{right}..",
        *[f"{left}..{right}.."] * 3,
        f"{left}..xxxxxxx.x.",
        "." * 20,
    ]
    carpets, kept = cells_of(rows)

    assert carpets is not None
    assert carpets.areas is None
    assert kept.splitlines() == [*[left + "." * 12] * 5, "." * 20]


def test_a_group_goes_round_corners_and_joins_its_arms() -> None:
    # A comb: its teeth meet only in the row of its back, below them.
    comb = ["x.x.x.x.x.x.x.x.x.x."] * 3 + ["x" * 19 + "."]
    assert cells_of(comb)[1].splitlines() == comb
    # The other way up, and a ring that closes at its foot.
    assert cells_of(comb[::-1])[1].splitlines() == comb[::-1]
    ring = ["x" * 12, *["x" + "." * 10 + "x"] * 9, "x" * 12]
    assert cells_of(ring)[1].splitlines() == ring
    # A run that goes on at the start of the next row is not beside it.
    apart = ["." * 25 + "x" * 25, "x" * 25 + "." * 25]
    assert cells_of(apart)[1] == ""


def test_removed_cells_are_no_carpet_and_do_not_join_one() -> None:
    rows = ["x" * 10 + "brk" + "x" * 5, *["x" * 10 + "bo." + "x" * 5] * 3]
    carpets, kept = cells_of(rows)
    assert carpets is not None
    assert kept.splitlines() == ["x" * 10 + "." * 8] * 4
    none, _ = cells_of(["." * 50])
    assert none == Carpets(None, None, cells_known=True)


def test_a_carpet_that_was_mopped_is_a_carpet() -> None:
    carpets, kept = cells_of(["m" * 5 + "x" * 5 + "." * 5] * 5)
    assert carpets is not None
    assert kept.splitlines() == ["x" * 10 + "." * 5] * 5
    # Its floor stays that of its room.
    flags = {17: block(17, bytes([5]) * len(ROOMS) * len(ROOMS[0]))}
    drawing = read_map_drawing(drawn_file(changes=flags), 0)
    assert drawing.cells == read_map_drawing(drawn_file(), 0).cells
    assert drawing.packed.carpet_cells is not None
    assert unpacked(drawing.packed.carpet_cells) == bytes([1]) * len(drawing.cells)


def test_the_kind_and_the_corners_of_the_furniture() -> None:
    assert read().furniture == (
        FurniturePiece(BED, corners((6, 1), (9, 1), (9, 3), (6, 3))),
        # Turned, and of a kind we do not know.
        FurniturePiece(UNKNOWN_KIND, corners((2, 1), (4, 2), (3, 4), (1, 3))),
    )
    assert read(b25=block(25, count=0)).furniture == ()
    assert read(b25=None).furniture is None


def test_the_zones_and_the_target_of_the_task() -> None:
    found = read()
    first = corners((1, 1), (3, 1), (3, 4), (1, 4))
    second = corners((6, 1), (9, 1), (9, 4), (6, 4))
    turned = corners((4, 1), (6, 2), (5, 4), (3, 3))
    assert found.task_zones == (first, second, turned)
    assert found.target == MapPoint(*corner(7, 3))
    assert read(b36=None).task_zones == (first, second)
    assert read(b6=None).task_zones == (turned,)
    assert read(b6=None, b36=None).task_zones is None
    assert read(b6=block(6), b36=block(36)).task_zones == ()
    # The same zone in both is one.
    again = block(36, quad((3, 4), (1, 4), (1, 1), (3, 1)))
    assert read(b36=again).task_zones == (first, second)
    assert read(b7=None).target is None


def test_the_zones_without_carpet_cleaning() -> None:
    assert read().no_carpet == (corners((1, 3), (3, 3), (3, 4), (1, 4)),)
    assert read(b19=block(19)).no_carpet == ()
    assert read(b19=None).no_carpet is None


def test_the_dirty_places_and_those_with_a_photo_instead() -> None:
    found = read().dirty
    assert found is not None
    assert [(one.is_dry, one.quad.points) for one in found] == [
        (True, corners((1, 1), (2, 1), (2, 2), (1, 2))),
        (False, corners((7, 1), (8, 2), (7, 3), (6, 2))),
    ]
    place = ((3, 3), (4, 3), (4, 4), (3, 4))
    name = b"SECRETNAMEOFAPIC"
    photo = block(45, dirty_place(DRY, *place, name=name), count=1)
    named = read(b45=photo)
    assert named.dirty is not None
    assert [(one.is_dry, one.quad.points) for one in named.dirty] == [
        (True, corners(*place))
    ]
    assert named.problems == ()
    assert "SECRET" not in repr(named)
    # Without one with a photo the others count, also when the block is there.
    assert read(b45=block(45, count=0)).dirty == found
    assert read(b45=photo, b42=None).dirty == named.dirty
    assert read(b42=None).dirty is None
    assert read(b42=block(42)).dirty == ()
    # Records that cannot be read may be any: nothing is known then.
    cut = block(45, dirty_place(WET, *place, name=name)[:-1])
    assert read(b45=cut).dirty is None


ONE = quad((1, 1), (2, 1), (2, 2), (1, 2))


@pytest.mark.parametrize(
    ("part", "number", "record"),
    [
        ("no_carpet", 19, ONE),
        ("furniture", 25, FURNITURE[:23]),
        ("dirty", 42, DIRTY[:18]),
        ("dirty", 45, DIRTY[:18] + bytes(16)),
    ],
)
def test_too_many_of_a_kind_are_not_known(
    part: str, number: int, record: bytes
) -> None:
    most = read(**{f"b{number}": block(number, record * MAX_LIMITS)})
    assert len(getattr(most, part)) == MAX_LIMITS
    more = read(**{f"b{number}": block(number, record * (MAX_LIMITS + 1))})
    assert getattr(more, part) is None
    assert more.problems == (Problem(number, "over 100"),)
    # Each kind has a hundred of its own.
    assert more.no_go is not None


@pytest.mark.parametrize(
    ("number", "record"), [(42, DIRTY[:18]), (45, DIRTY[:18] + bytes(16))]
)
def test_too_many_dirty_places_are_not_even_decoded(
    monkeypatch: pytest.MonkeyPatch, number: int, record: bytes
) -> None:
    decode = Mock(wraps=blocks_module._dirty_place)
    monkeypatch.setattr(blocks_module, "_dirty_place", decode)
    alone: dict[str, bytes | None] = {"b42": None, "b45": None}
    read(**alone | {f"b{number}": block(number, record * MAX_LIMITS)})
    assert decode.call_count == MAX_LIMITS
    decode.reset_mock()
    read(**alone | {f"b{number}": block(number, record * (MAX_LIMITS + 1))})
    decode.assert_not_called()


def test_blocks_of_one_kind_share_their_hundred() -> None:
    fifty = block(36, ONE * 50)
    full = read(b6=block(6, ONE[:8] * 50), b36=fifty)
    assert full.problems == ()
    zones = read(b6=block(6, ONE[:8] * 51), b36=fifty)
    assert zones.task_zones is None
    assert set(zones.problems) == {Problem(6, "over 100"), Problem(36, "over 100")}

    many = carpet_zones(*[CARPET] * 51)
    carpets = read(b22=block(22, ONE * 50), b39=many)
    assert carpets.carpets is None
    assert set(carpets.problems) == {Problem(22, "over 100"), Problem(39, "over 100")}
    # The cells do not count to it.
    cells = read(b22=block(22, ONE * 101), b39=None, b17=carpet(ROOMS, []))
    assert cells.carpets == Carpets(None, bytes([1]) * 60, cells_known=True)
    assert cells.packed.carpet_cells is not None
    assert unpacked(cells.packed.carpet_cells) == bytes([1]) * 60


def test_what_an_older_model_does_not_have_is_no_news() -> None:
    drawing = read_map_drawing(MAPS["old model"], 0)

    for name in ("task_zones", "target", "no_carpet", "floors", "carpets"):
        assert getattr(drawing, name) is None, name
    assert (drawing.furniture, drawing.dirty) == (None, None)
    assert not {one.type for one in drawing.problems} & set(OPTIONAL)
    # In a file that is cut off it may have been there.
    cut = read_map_drawing(MAPS["old model"][:-1], 0)
    assert {one.type for one in cut.problems if one.reason == "truncated"} == {
        *(9, 10, 12, 45),
        *OPTIONAL,
    }
    behind = map_file(grid_of_picture(ROOMS), PARTS[42], PARTS[6], PARTS[3])[:-1]
    drawing = read_map_drawing(behind, 0)
    # Those with a photo or the turned ones may have stood behind the cut.
    assert (drawing.dirty, drawing.task_zones) == (None, None)


def test_a_filled_block_that_is_not_drawn_is_named() -> None:
    changes: dict[int, bytes | None] = {
        number: block(number, bytes(9), count=3)
        for number in (29, 30, 31, 44, 46, 59, 777)
    }
    # Those that every map has, the ways to a target, or that are read elsewhere.
    known = (4, 5, 13, 14, 16, 20, 21, 26, 33, 34, 37, 38, 48, 57, 1024)
    changes |= {number: block(number, bytes(9)) for number in known}
    # An empty one is none.
    changes |= {number: block(number, count=0) for number in (27, 41, 60)}
    drawing = read_map_drawing(drawn_file(changes=changes), 0)

    assert drawing.problems == tuple(
        Problem(number, "3 not read, 9 bytes")
        for number in (29, 30, 31, 44, 46, 59, 777)
    )
