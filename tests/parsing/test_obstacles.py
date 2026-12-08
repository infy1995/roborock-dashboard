import hashlib
import re
import struct

import pytest
from PIL import Image, ImageChops
from roborock.devices.traits.v1.map_content import MapContent
from vacuum_map_parser_base.config.color import ColorsPalette, SupportedColor
from vacuum_map_parser_base.config.drawable import Drawable
from vacuum_map_parser_base.config.image_config import ImageConfig
from vacuum_map_parser_base.config.size import Size, Sizes
from vacuum_map_parser_base.map_data import (
    ImageData,
    MapData,
    Obstacle,
    ObstacleDetails,
    Point,
)
from vacuum_map_parser_roborock.map_data_parser import RoborockMapDataParser

from custom_components.roborock_dashboard.parsing import (
    OBSTACLE_KEYS,
    MapObstacle,
    MapObstacles,
    ObstaclePhotoRef,
    SkippedObstacles,
    map_obstacles,
    obstacle_photo_refs,
    obstacle_type,
    photo_uid,
)


def obstacle(photo_name: object, code: object = None) -> Obstacle:
    # The details are not validated by the library, so any value can be given.
    return Obstacle(0, 0, ObstacleDetails(type=code, photo_name=photo_name))


def content(
    photos: list[Obstacle] | None = None, ignored: list[Obstacle] | None = None
) -> MapContent:
    # The library's own classes, so that the names read are the real ones.
    data = MapData()
    data.obstacles_with_photo = photos
    data.ignored_obstacles_with_photo = ignored
    return MapContent(map_data=data)


def test_refs_from_all_maps() -> None:
    maps = {
        0: content([obstacle("p1", 49), obstacle("p2")]),
        1: content([obstacle("p1", 50)], ignored=[obstacle("p3", 26)]),
    }
    assert obstacle_photo_refs(maps) == [
        ObstaclePhotoRef("p1", 49),
        ObstaclePhotoRef("p2", None),
        ObstaclePhotoRef("p3", 26),
    ]


@pytest.mark.parametrize(
    "maps",
    [
        None,
        {},
        {0: MapContent(map_data=None)},
        {0: content()},
        {0: content([obstacle(None), obstacle(""), obstacle(5)])},
    ],
)
def test_refs_skip_what_is_unusable(maps: dict[int, MapContent] | None) -> None:
    assert obstacle_photo_refs(maps) == []


@pytest.mark.parametrize("code", ["49", True, 1.5])
def test_a_type_that_is_no_number_is_no_code(code: object) -> None:
    refs = obstacle_photo_refs({0: content([obstacle("p1", code)])})
    assert refs == [ObstaclePhotoRef("p1", None)]


def test_a_ref_does_not_print_the_photo_id() -> None:
    assert "secret-id" not in repr(ObstaclePhotoRef("secret-id", 49))


def test_every_key_is_translatable() -> None:
    for key in OBSTACLE_KEYS.values():
        assert re.fullmatch(r"[a-z]+(_[a-z]+)*", key)
    assert OBSTACLE_KEYS[3] == "pedestal"
    assert OBSTACLE_KEYS[49] == "pet"
    assert OBSTACLE_KEYS[50] == "pet"
    assert OBSTACLE_KEYS[69] == "plastic_bag"


def sure(code: int | None, confidence: object) -> Obstacle:
    details = ObstacleDetails(type=code, photo_name="p1", confidence_level=confidence)
    return Obstacle(0, 0, details)


def accuracy(code: int | None, confidence: object) -> int | None:
    refs = obstacle_photo_refs({0: content([sure(code, confidence)])})
    return refs[0].accuracy


@pytest.mark.parametrize(
    ("confidence", "percent"),
    [
        (86.50398406374502, 86),
        (79.69, 79),
        (100.0, 100),
        (1.0, 1),
        (99.999, 99),
        (50, 50),
    ],
)
def test_the_accuracy_is_cut_to_whole_percent(confidence: float, percent: int) -> None:
    assert accuracy(69, confidence) == percent


@pytest.mark.parametrize(
    "confidence",
    [None, 0, 0.5, -1, 100.1, float("nan"), float("inf"), True, "86"],
)
def test_no_accuracy_without_a_usable_confidence(confidence: object) -> None:
    assert accuracy(69, confidence) is None


def test_no_accuracy_for_the_unnamed_obstacle() -> None:
    codes = (18, 42, 69, None)
    assert [accuracy(code, 86.5) for code in codes] == [None, None, 86, 86]


def test_the_uid_of_a_photo_is_a_cut_hash() -> None:
    # Saved photos are named by it, so it must never change.
    assert photo_uid("p1") == hashlib.sha256(b"p1").hexdigest()[:20]


def test_the_type_of_a_code() -> None:
    assert [obstacle_type(code) for code in (None, 49, 999)] == [
        "obstacle",
        "pet",
        "unknown",
    ]


TOP, LEFT, HEIGHT, WIDTH, SCALE = 100, 200, 50, 80, 4


def at(
    column: float,
    row: float,
    code: object = 49,
    photo: object = None,
    confidence: object = None,
) -> Obstacle:
    """An obstacle at a cell of the map of ``picture``, in the robot's units."""
    details = ObstacleDetails(type=code, photo_name=photo, confidence_level=confidence)
    return Obstacle((LEFT + column) * 50, (TOP + row) * 50, details)


def picture(
    *,
    rotation: int = 0,
    scale: float = SCALE,
    frame: tuple[int, int, int, int] = (TOP, LEFT, HEIGHT, WIDTH),
    **lists: list[Obstacle],
) -> MapContent:
    """A map content whose image has ``frame``: top, left, height and width."""
    data = MapData()
    data.image = ImageData(
        0,
        *frame,
        ImageConfig(scale=scale, rotate=rotation),
        Image.new("RGBA", (1, 1)),
        lambda p: Point(p.x / 50, p.y / 50),
    )
    for name, value in lists.items():
        setattr(data, name, value)
    return MapContent(map_data=data)


def codes(found: MapObstacles | None) -> list[int | None]:
    assert found is not None
    return [item.code for item in found.obstacles]


def test_the_position_is_a_fraction_of_the_picture() -> None:
    thing = at(20, 10, photo="p1", confidence=86.5)
    content_ = picture(obstacles_with_photo=[thing])
    assert content_.map_data is not None
    assert content_.map_data.image is not None
    point = content_.map_data.image.dimensions.to_img(thing)

    found = map_obstacles(content_)

    assert (point.x, point.y) == (80, 156)
    uid = photo_uid("p1")
    assert found == MapObstacles(
        width=320,
        height=200,
        obstacles=(MapObstacle("p1", uid, uid, 49, 86, 0.25, 0.78),),
    )


def test_the_position_has_four_decimals() -> None:
    found = map_obstacles(picture(frame=(TOP, LEFT, 3, 3), obstacles=[at(1, 1)]))
    assert found is not None
    assert (found.obstacles[0].x, found.obstacles[0].y) == (0.3333, 0.3333)


def test_the_key_without_a_photo_is_of_the_robots_place_and_type() -> None:
    found = map_obstacles(picture(obstacles=[at(20, 10), at(20, 10, None)]))
    assert found is not None
    assert [item.key for item in found.obstacles] == [
        hashlib.sha256(b"11000,5500,49").hexdigest()[:16],
        hashlib.sha256(b"11000,5500,None").hexdigest()[:16],
    ]


def test_the_key_stays_when_the_picture_grows() -> None:
    lists = {"obstacles": [at(20, 10), at(5, 5, photo="p1")]}
    before = map_obstacles(picture(**lists))
    grown = (TOP - 10, LEFT - 10, HEIGHT + 20, WIDTH + 20)
    after = map_obstacles(picture(frame=grown, **lists))
    assert before is not None
    assert after is not None
    assert [item.x for item in before.obstacles] != [item.x for item in after.obstacles]
    assert [item.key for item in before.obstacles] == [
        item.key for item in after.obstacles
    ]


@pytest.mark.parametrize(
    "twice",
    [
        [at(1, 1, 1), at(1, 1, 1)],
        # The same photo, listed at another place.
        [at(1, 1, 1, photo="p1"), at(2, 2, 2, photo="p1")],
    ],
)
def test_a_key_is_listed_once(twice: list[Obstacle]) -> None:
    found = map_obstacles(picture(obstacles=[*twice, at(3, 3, 3)]))
    assert codes(found) == [1, 3]


@pytest.mark.parametrize(
    ("lists", "shown"),
    [
        ({}, []),
        ({"obstacles": [at(1, 1, 1)]}, [1]),
        ({"obstacles": [at(1, 1, 1)], "obstacles_with_photo": [at(2, 2, 2)]}, [2]),
        # The list is there, so it counts, also empty.
        ({"obstacles": [at(1, 1, 1)], "obstacles_with_photo": []}, []),
    ],
)
def test_the_list_with_photos_wins(
    lists: dict[str, list[Obstacle]], shown: list[int]
) -> None:
    assert codes(map_obstacles(picture(**lists))) == shown


@pytest.mark.parametrize(
    ("lists", "shown"),
    [
        ({"ignored_obstacles": [at(1, 1, 1)]}, [2]),
        ({"ignored_obstacles_with_photo": [at(2, 2, 2)]}, [1]),
        (
            {
                "ignored_obstacles": [at(1, 1, 1)],
                "ignored_obstacles_with_photo": [at(2, 2, 2)],
            },
            [1],
        ),
        (
            {
                "ignored_obstacles": [at(1, 1, 1)],
                "ignored_obstacles_with_photo": [],
            },
            [1, 2],
        ),
        # Another place or another type is another obstacle.
        ({"ignored_obstacles": [at(3, 1, 1), at(1, 3, 1), at(1, 1, 2)]}, [1, 2]),
    ],
)
def test_ignored_obstacles_are_left_out(
    lists: dict[str, list[Obstacle]], shown: list[int]
) -> None:
    content_ = picture(obstacles=[at(1, 1, 1), at(2, 2, 2)], **lists)
    assert codes(map_obstacles(content_)) == shown


@pytest.mark.parametrize(
    ("column", "row", "inside"),
    [
        (0, 0, True),
        (WIDTH, HEIGHT - 1, True),
        (-0.1, 1, False),
        (WIDTH + 0.1, 1, False),
        (1, HEIGHT, False),
        (1, -1.1, False),
    ],
)
def test_what_lies_outside_the_picture_is_left_out(
    column: float, row: float, inside: bool
) -> None:
    found = map_obstacles(picture(obstacles=[at(column, row)]))
    assert found is not None
    assert len(found.obstacles) == inside


def test_unusable_details_become_none() -> None:
    found = map_obstacles(
        picture(
            obstacles=[
                at(1, 1, None, photo=""),
                at(2, 2, True, photo=5, confidence="86"),
            ]
        )
    )
    assert found is not None
    assert [(o.photo_id, o.uid, o.code, o.accuracy) for o in found.obstacles] == [
        (None, None, None, None),
        (None, None, None, None),
    ]


@pytest.mark.parametrize(
    "content_",
    [
        MapContent(map_data=None),
        MapContent(map_data=MapData()),
        picture(frame=(TOP, LEFT, 0, WIDTH)),
        picture(frame=(TOP, LEFT, HEIGHT, 0)),
        picture(scale=0),
        picture(scale=0.001),
        picture(rotation=90),
    ],
)
def test_no_picture_to_place_obstacles_on(content_: MapContent) -> None:
    assert map_obstacles(content_) is None


def test_an_obstacle_does_not_print_the_photo_id() -> None:
    found = map_obstacles(picture(obstacles=[at(1, 1, photo="secret-id")]))
    assert found is not None
    assert "secret-id" not in repr(found)


def raw_map(wall: tuple[int, int], obstacle_at: tuple[int, int]) -> bytes:
    """A map as the robot sends it: an image with one wall cell and one obstacle.

    ``wall`` is a (column, row) of the 40 by 30 image, ``obstacle_at`` a robot
    position.
    """
    height, width = 30, 40
    header = struct.pack("<HH16x", 0, 20)
    pixels = bytearray(width * height)
    pixels[wall[1] * width + wall[0]] = 1
    image = struct.pack("<HHIiiii", 2, 24, len(pixels), TOP, LEFT, height, width)
    # x, y, type, two parts of the confidence, then the photo's name at byte 12.
    item = struct.pack("<HHHHH2x16s", *obstacle_at, 49, 8, 1, b"p1")
    obstacles = struct.pack("<HHIH", 15, 10, len(item), 1)
    return header + image + bytes(pixels) + obstacles + item


def test_the_position_is_where_the_library_draws_the_obstacle() -> None:
    marker, wall_colour = (255, 0, 255), (0, 255, 255)
    column, row = 7, 4
    raw = raw_map((column, row), ((LEFT + column) * 50, (TOP + row) * 50))

    def render(drawables: list[Drawable]) -> MapData:
        return RoborockMapDataParser(
            ColorsPalette(
                {
                    SupportedColor.OBSTACLE_WITH_PHOTO: marker,
                    SupportedColor.MAP_WALL: wall_colour,
                }
            ),
            Sizes({Size.OBSTACLE_WITH_PHOTO_RADIUS: 1}),
            drawables,
            ImageConfig(scale=SCALE),
            [],
        ).parse(raw)

    plain = render([])
    drawn = render([Drawable.OBSTACLES_WITH_PHOTO])
    found = map_obstacles(MapContent(map_data=drawn))

    assert found is not None
    assert plain.image is not None
    assert drawn.image is not None
    assert drawn.image.data.size == (found.width, found.height) == (160, 120)
    x = round(found.obstacles[0].x * found.width)
    y = round(found.obstacles[0].y * found.height)
    box = (
        ImageChops.difference(plain.image.data, drawn.image.data)
        .convert("RGB")
        .getbbox()
    )
    assert box is not None
    # The library's circle is centred on the point, which is the corner of the
    # obstacle's cell: not flipped, scaled, and with its one-row offset.
    assert abs((box[0] + box[2] - 1) / 2 - x) <= 1
    assert abs((box[1] + box[3] - 1) / 2 - y) <= 1
    for dx, dy in ((0, 0), (SCALE - 1, SCALE - 1)):
        assert plain.image.data.getpixel((x + dx, y + dy))[:3] == wall_colour
    assert plain.image.data.getpixel((x, y - 1))[:3] != wall_colour


def test_the_ignored_type_is_compared_as_one_byte() -> None:
    content_ = picture(
        obstacles=[at(1, 1, 49), at(2, 2, 50)],
        ignored_obstacles_with_photo=[at(1, 1, 0x0100 + 49)],
    )
    assert codes(map_obstacles(content_)) == [50]


def test_a_type_of_two_bytes_is_compared_as_one_byte_on_both_sides() -> None:
    content_ = picture(
        obstacles=[at(1, 1, 0x0100 + 49), at(2, 2, 50)],
        ignored_obstacles_with_photo=[at(1, 1, 0x0100 + 49)],
    )
    assert codes(map_obstacles(content_)) == [50]


def test_an_ignored_obstacle_without_a_type_matches_the_place() -> None:
    content_ = picture(
        obstacles=[at(1, 1, 49), at(1, 1, None), at(2, 1, 50)],
        ignored_obstacles=[at(1, 1, None)],
    )
    assert codes(map_obstacles(content_)) == [50]


# Where the dock stands in these tests, in the robot's units.
DOCK = ((LEFT + 20) * 50, (TOP + 20) * 50)


def around_the_dock(distance: float, photo: str | None = None) -> Obstacle:
    details = ObstacleDetails(type=49, photo_name=photo)
    return Obstacle(DOCK[0] + distance, DOCK[1], details)


def near(distance: float, *, other_dock: bool, photo: str | None) -> int:
    content_ = picture(obstacles=[around_the_dock(distance, photo)])
    assert content_.map_data is not None
    content_.map_data.charger = Point(*DOCK)
    found = map_obstacles(content_, other_dock=other_dock)
    assert found is not None
    assert found.skipped.near_dock == 1 - len(found.obstacles)
    return len(found.obstacles)


@pytest.mark.parametrize("photo", [None, "p1"])
@pytest.mark.parametrize(
    ("distance", "other_dock", "shown"),
    [
        (0, False, 0),
        (300, False, 0),
        (301, False, 1),
        (600, False, 1),
        (301, True, 0),
        (600, True, 0),
        (601, True, 1),
    ],
)
def test_no_icon_near_the_dock(
    distance: float, other_dock: bool, shown: int, photo: str | None
) -> None:
    assert near(distance, other_dock=other_dock, photo=photo) == shown


@pytest.mark.parametrize("charger", [None, Point(0, DOCK[1]), Point(DOCK[0], 0)])
def test_a_dock_without_a_place_hides_nothing(charger: Point | None) -> None:
    place = DOCK if charger is None else (charger.x, charger.y)
    content_ = picture(
        obstacles=[Obstacle(*place, ObstacleDetails())], frame=(0, 0, 1000, 1000)
    )
    assert content_.map_data is not None
    content_.map_data.charger = charger
    found = map_obstacles(content_)
    assert found is not None
    assert len(found.obstacles) == 1


def test_what_was_left_out_is_counted() -> None:
    content_ = picture(
        obstacles=[
            at(1, 1, 1),
            at(2, 2, 2),
            around_the_dock(0),
            at(-5, 1),
            at(-6, 1),
            at(-7, 1),
            at(3, 3, 3),
            at(3, 3, 3),
            at(3, 3, 3),
            at(3, 3, 3),
            at(3, 3, 3),
        ],
        ignored_obstacles=[at(1, 1, 1)],
    )
    assert content_.map_data is not None
    content_.map_data.charger = Point(*DOCK)
    found = map_obstacles(content_)
    assert found is not None
    assert codes(found) == [2, 3]
    assert found.skipped == SkippedObstacles(
        ignored=1, near_dock=1, outside=3, duplicate=4
    )


def test_the_counts_alone_are_no_change() -> None:
    assert MapObstacles(1, 1, (), SkippedObstacles(ignored=1)) == MapObstacles(1, 1, ())


@pytest.mark.parametrize("value", [float("nan"), float("inf"), float("-inf")])
@pytest.mark.parametrize("axis", ["x", "y"])
def test_a_position_that_is_no_number_is_left_out(value: float, axis: str) -> None:
    thing = at(1, 1)
    setattr(thing, axis, value)
    found = map_obstacles(picture(obstacles=[thing]))
    assert found is not None
    assert found.obstacles == ()
    assert found.skipped.outside == 1
