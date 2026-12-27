"""The obstacles of the current map in the live state."""

import logging
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from PIL import Image
from pytest_homeassistant.common import MockConfigEntry
from roborock.data.v1.v1_code_mappings import RoborockDockTypeCode
from roborock.devices.traits.v1.map_content import MapContent
from vacuum_map_parser_base.config.image_config import ImageConfig
from vacuum_map_parser_base.map_data import (
    ImageData,
    MapData,
    Obstacle,
    ObstacleDetails,
    Point,
)

from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import photo_uid
from custom_components.roborock_dashboard.source import MapRotated, RawCommandSource
from tests.live_helpers import FakeCoordinator, make_properties_api

PHOTO_ID = "SECRETPHOTOID"


def content(*obstacles: Obstacle, rotation: int = 0) -> MapContent:
    data = MapData()
    data.image = ImageData(
        0,
        0,
        0,
        100,
        100,
        ImageConfig(scale=4, rotate=rotation),
        Image.new("RGBA", (1, 1)),
        lambda p: Point(p.x / 50, p.y / 50),
    )
    data.obstacles = list(obstacles)
    return MapContent(map_data=data)


def obstacle(place: int = 10, photo: str | None = None) -> Obstacle:
    details = ObstacleDetails(type=49, photo_name=photo)
    return Obstacle(place * 50, place * 50, details)


def api_of(contents: dict[int, MapContent], flag: int | None = 1) -> Any:
    api = make_properties_api()
    api.maps = type("Maps", (), {"current_map": flag})()
    api.home = type("Home", (), {"home_map_content": contents})()
    return api


def make_manager(hass: HomeAssistant, api: Any) -> VacuumManager:
    """A manager without core's entity of the map, which the obstacles do not need."""
    return VacuumManager(hass, MockConfigEntry(domain="roborock"), FakeCoordinator(api))


def read(manager: VacuumManager) -> int | None:
    """Read as a core update does; return how many obstacles there are."""
    found, _ = manager._read_obstacles(manager._follow_map_flag())
    return None if found is None else len(found.obstacles)


def test_the_source_reads_the_current_map_only() -> None:
    contents = {1: content(obstacle()), 2: content(obstacle(), obstacle(20))}
    found = RawCommandSource(api_of(contents, 2)).map_obstacles()
    assert found is not None
    assert len(found.obstacles) == 2


@pytest.mark.parametrize(
    "api",
    [
        make_properties_api(),
        api_of({1: content()}, None),
        api_of({}),
        api_of({2: content()}),
    ],
)
def test_the_source_without_a_current_map(api: Any) -> None:
    assert RawCommandSource(api).map_obstacles() is None
    api.command.send.assert_not_called()


def test_the_source_names_a_rotated_map() -> None:
    source = RawCommandSource(api_of({1: content(obstacle(), rotation=90)}))
    with pytest.raises(MapRotated):
        source.map_obstacles()


async def test_obstacles_only_with_a_current_map(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    api = api_of({1: content(obstacle(), obstacle(20, PHOTO_ID))})
    manager = make_manager(hass, api)

    api.maps.current_map = None
    assert read(manager) is None
    assert read(manager) is None
    api.maps.current_map = 1
    assert read(manager) == 2
    assert read(manager) == 2

    assert caplog.text.count("none, no current map") == 1
    assert caplog.text.count("2, 1 with a photo") == 1
    assert PHOTO_ID not in caplog.text
    assert photo_uid(PHOTO_ID) not in caplog.text


async def test_a_rotated_map_and_no_map_data_give_none(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    contents = {1: content(obstacle())}
    manager = make_manager(hass, api_of(contents))
    assert read(manager) == 1

    contents[1] = content(obstacle(), rotation=90)
    assert read(manager) is None
    assert read(manager) is None
    contents[1] = MapContent(map_data=None)
    assert read(manager) is None

    assert caplog.text.count("none, rotated map") == 1
    assert caplog.text.count("none, no map data") == 1


async def test_a_failure_keeps_the_obstacles_of_the_same_map(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    api = api_of({1: content(obstacle()), 2: content()})
    manager = make_manager(hass, api)
    assert read(manager) == 1

    def broken() -> None:
        raise ValueError(PHOTO_ID)

    with monkeypatch.context() as patch:
        patch.setattr(manager.source, "map_obstacles", broken)
        assert read(manager) == 1
        assert read(manager) == 1
        # Never the obstacles of another map, nor on a map that nobody tells.
        api.maps.current_map = 2
        assert read(manager) is None
        api.maps.current_map = None
        assert read(manager) is None
        api.maps.current_map = 1
        assert read(manager) is None
    assert read(manager) == 1

    assert caplog.text.count("unavailable: ValueError") == 2
    assert caplog.text.count("1, 0 with a photo") == 2
    assert PHOTO_ID not in caplog.text


async def test_core_updates_push_the_obstacles_on_change(
    hass: HomeAssistant,
) -> None:
    contents = {1: content(obstacle())}
    coordinator = FakeCoordinator(api_of(contents))
    entry = MockConfigEntry(domain="roborock")
    entry.add_to_hass(hass)
    manager = VacuumManager(hass, entry, coordinator)
    await manager.async_start()
    assert manager.live.obstacles is not None
    assert len(manager.live.obstacles.obstacles) == 1
    pushed: list[int] = []
    manager.add_live_listener(
        lambda live, events: pushed.append(len(live.obstacles.obstacles))  # type: ignore[union-attr]  # set above
    )

    coordinator.poll()
    contents[1] = content(obstacle(), obstacle(20))
    coordinator.poll()
    coordinator.poll()

    assert pushed == [2]
    await manager.async_stop()


@pytest.mark.parametrize(
    ("dock_type", "shown"),
    [
        (None, 1),
        (RoborockDockTypeCode.unknown, 1),
        (RoborockDockTypeCode.o0_dock, 1),
        (RoborockDockTypeCode.o1_dock, 0),
    ],
)
def test_the_source_takes_the_dock_type_from_the_status(
    dock_type: RoborockDockTypeCode | None, shown: int
) -> None:
    # 450 robot units from the dock: only another dock than the plain one hides it.
    found_ = content(obstacle(10))
    assert found_.map_data is not None
    found_.map_data.charger = Point(10 * 50 + 450, 10 * 50)
    api = api_of({1: found_})
    api.status.dock_type = dock_type
    found = RawCommandSource(api).map_obstacles()
    assert found is not None
    assert len(found.obstacles) == shown


async def test_what_was_left_out_is_logged(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    contents = {1: content(obstacle(10), obstacle(10), obstacle(500))}
    manager = make_manager(hass, api_of(contents))
    assert read(manager) == 1
    # Only what was left out changes.
    contents[1] = content(obstacle(10), obstacle(500), obstacle(600))
    assert read(manager) == 1

    counts = "1, 0 with a photo, left out: 0 ignored, 0 near the dock (within 300), "
    assert counts + "1 outside the picture, 1 duplicate" in caplog.text
    assert counts + "2 outside the picture, 0 duplicate" in caplog.text


async def test_the_dock_radius_is_logged(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    api = api_of({1: content(obstacle(10))})
    api.status.dock_type = RoborockDockTypeCode.o1_dock
    manager = make_manager(hass, api)
    assert read(manager) == 1
    assert "0 near the dock (within 600)" in caplog.text


async def test_a_core_update_reads_the_obstacles_of_its_own_map(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = api_of({1: content(obstacle()), 2: content(obstacle(20))}, None)
    coordinator = FakeCoordinator(api)
    entry = MockConfigEntry(domain="roborock")
    entry.add_to_hass(hass)
    manager = VacuumManager(hass, entry, coordinator)
    await manager.async_start()
    assert manager.live.obstacles is None

    # Core has no image entity of the map, as when it is disabled: they are there.
    api.maps.current_map = 1
    coordinator.poll()
    assert manager.live.map_entity is None
    assert manager.live.obstacles is not None

    def broken() -> None:
        raise ValueError

    monkeypatch.setattr(manager.source, "map_obstacles", broken)
    coordinator.poll()
    assert manager.live.obstacles is not None
    # Without an entity both floors look the same but for the flag.
    api.maps.current_map = 2
    coordinator.poll()
    assert manager.live.obstacles is None
    await manager.async_stop()


async def test_the_obstacles_of_an_update_that_failed_later_keep_their_map(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The new floor was read, but the push never got it: the old one must not stay."""
    api = api_of({1: content(obstacle()), 2: content(obstacle(20), obstacle(30))})
    coordinator = FakeCoordinator(api)
    entry = MockConfigEntry(domain="roborock")
    entry.add_to_hass(hass)
    manager = VacuumManager(hass, entry, coordinator)
    await manager.async_start()

    def broken(*args: Any) -> None:
        raise ValueError

    api.maps.current_map = 2
    with monkeypatch.context() as patch:
        patch.setattr(manager, "_observe_clean", broken)
        coordinator.poll()
    monkeypatch.setattr(manager.source, "map_obstacles", broken)
    coordinator.poll()
    assert manager.live.obstacles is not None
    assert len(manager.live.obstacles.obstacles) == 2
    await manager.async_stop()
