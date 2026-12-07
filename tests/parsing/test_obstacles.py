import re

import pytest
from roborock.devices.traits.v1.map_content import MapContent
from vacuum_map_parser_base.map_data import MapData, Obstacle, ObstacleDetails

from custom_components.roborock_dashboard.parsing import (
    OBSTACLE_KEYS,
    ObstaclePhotoRef,
    obstacle_photo_refs,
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
    assert OBSTACLE_KEYS[49] == "cat"
    assert OBSTACLE_KEYS[50] == "dog"
    assert OBSTACLE_KEYS[69] == "plastic_bag"
