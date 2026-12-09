import dataclasses

import pytest
from roborock.devices.traits.v1.map_content import MapContent
from vacuum_map_parser_base.map_data import MapData

from custom_components.roborock_dashboard.parsing import (
    MapObstacles,
    PastMap,
    PastMapUnavailable,
    past_map_from_content,
)
from tests.parsing.test_obstacles import at, picture

PNG = b"\x89PNG\r\n\x1a\nsynthetic"


def with_png(content: MapContent, png: bytes | None = PNG) -> MapContent:
    content.image_content = png
    return content


def test_past_map_holds_the_picture_and_the_obstacles() -> None:
    content = with_png(picture(obstacles_with_photo=[at(20, 10, photo="p1")]))
    found = past_map_from_content(content)
    assert found.png == PNG
    assert isinstance(found.obstacles, MapObstacles)
    assert len(found.obstacles.obstacles) == 1
    with pytest.raises(dataclasses.FrozenInstanceError):
        found.png = b""  # type: ignore[misc]


def test_other_dock_reaches_the_obstacles() -> None:
    near = at(20, 10)
    content = with_png(picture(obstacles=[near]))
    assert content.map_data is not None
    content.map_data.charger = near
    plain = past_map_from_content(content)
    other = past_map_from_content(content, other_dock=True)
    assert plain.obstacles is not None
    assert other.obstacles is not None
    assert other.obstacles.skipped.dock_radius > plain.obstacles.skipped.dock_radius


def test_a_rotated_map_has_a_picture_without_obstacles() -> None:
    content = with_png(
        picture(rotation=90, obstacles_with_photo=[at(20, 10, photo="p1")])
    )
    assert past_map_from_content(content) == PastMap(PNG, None)


def test_a_map_without_data_has_a_picture_without_obstacles() -> None:
    assert past_map_from_content(MapContent(image_content=PNG)) == PastMap(PNG, None)


@pytest.mark.parametrize("png", [None, b""])
def test_no_picture_is_unavailable_as_empty(png: bytes | None) -> None:
    content = MapContent(image_content=png, map_data=MapData())
    with pytest.raises(PastMapUnavailable) as raised:
        past_map_from_content(content)
    assert raised.value.reason == "empty"
    assert str(raised.value) == "empty"


def test_the_error_is_a_plain_exception() -> None:
    assert PastMapUnavailable.__bases__ == (Exception,)
