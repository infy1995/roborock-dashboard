"""The map entity: reading the map from core, and finding core's image entity."""

import logging
from types import SimpleNamespace
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify
from pytest_homeassistant.common import MockConfigEntry
from roborock import RoborockStateCode

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import (
    DOMAIN,
    PATROL_MAP_SECONDS,
    ROBOROCK_DOMAIN,
)
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import CleanRecordDetail
from custom_components.roborock_dashboard.source import (
    CleanDataSource,
    RawCommandSource,
)
from tests.live_helpers import (
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_properties_api,
    map_traits,
)

PACKAGE = "custom_components.roborock_dashboard"
DUID = "duid-map-1234"
SLUG = "slug_map"


def make_source(current: object, names: dict[int, object] | None = None) -> Any:
    return RawCommandSource(make_properties_api(**map_traits(current, names)))


def test_protocol_declares_the_map_reads() -> None:
    assert callable(CleanDataSource.current_map_flag)
    assert callable(CleanDataSource.map_name)
    assert callable(CleanDataSource.known_map_flags)


def test_current_map_flag_is_the_flag_core_reports() -> None:
    assert make_source(2).current_map_flag() == 2
    assert make_source(0).current_map_flag() == 0


@pytest.mark.parametrize("value", [None, "2", True, 2.0, 63, -1])
def test_current_map_flag_is_none_for_what_is_no_map(value: object) -> None:
    assert make_source(value).current_map_flag() is None


def test_current_map_flag_is_none_without_the_maps_trait() -> None:
    assert RawCommandSource(make_properties_api()).current_map_flag() is None


def test_known_map_flags_are_those_of_core_s_maps() -> None:
    maps = {1: "Up", 0: "Down", 63: "Ghost", -1: "Ghost", "2": "Odd"}
    assert make_source(0, maps).known_map_flags() == (0, 1)
    assert RawCommandSource(make_properties_api()).known_map_flags() == ()
    api = make_properties_api(home=SimpleNamespace(home_map_info=None))
    assert RawCommandSource(api).known_map_flags() == ()


def test_map_name_is_the_name_core_uses_for_the_entity() -> None:
    source = make_source(0, {0: "Up", 1: "Down", 3: "", 4: None, 5: 7})
    assert source.map_name(1) == "Down"
    # Core: ``map_name or f"Map {map_flag}"``.
    assert source.map_name(3) == "Map 3"
    assert source.map_name(4) == "Map 4"
    assert source.map_name(5) == "Map 5"


@pytest.mark.parametrize("flag", [2, 63, -1])
def test_map_name_is_none_for_an_unknown_flag_or_no_map(flag: int) -> None:
    source = make_source(0, {0: "Up", 63: "Ghost", -1: "Ghost"})
    assert source.map_name(flag) is None


def test_map_name_is_none_without_map_info() -> None:
    assert RawCommandSource(make_properties_api()).map_name(0) is None
    api = make_properties_api(home=SimpleNamespace(home_map_info=None))
    assert RawCommandSource(api).map_name(0) is None


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


def make_manager(
    hass: HomeAssistant,
    current: object = 1,
    names: dict[int, object] | None = None,
    duid_slug: Any = SLUG,
) -> tuple[VacuumManager, FakeCoordinator, SimpleNamespace]:
    """A manager of a vacuum with two maps: 1 is "Down" and 2 is "Up"."""
    names = {1: "Down", 2: "Up"} if names is None else names
    api = make_properties_api(FakeStatus(**IDLE), **map_traits(current, names))
    core = FakeCoordinator(api, DUID, duid_slug=duid_slug)
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    return VacuumManager(hass, entry, core), core, api


def register(
    hass: HomeAssistant,
    name: str,
    *,
    slug: str = SLUG,
    disabled: bool = False,
) -> str:
    """Register an image entity as core names it; return its entity id."""
    return (
        er.async_get(hass)
        .async_get_or_create(
            "image",
            ROBOROCK_DOMAIN,
            f"{slug}_map_{name}",
            suggested_object_id=f"map_{slugify(name)}",
            disabled_by=er.RegistryEntryDisabler.USER if disabled else None,
        )
        .entity_id
    )


def core_images(monkeypatch: pytest.MonkeyPatch, *platforms: dict[str, object]) -> None:
    """Let core's platforms hold these entities, one image platform per dict."""
    found = [SimpleNamespace(domain="sensor", entities={"sensor.x": object()})]
    found += [SimpleNamespace(domain="image", entities=held) for held in platforms]
    monkeypatch.setattr(
        manager_module,
        "async_get_platforms",
        lambda hass, domain: found if domain == ROBOROCK_DOMAIN else [],
    )


def image(flag: object) -> SimpleNamespace:
    """Stands in for core's image entity of a map."""
    return SimpleNamespace(map_flag=flag)


def messages(caplog: pytest.LogCaptureFixture, start: str) -> list[str]:
    return [
        r.getMessage()
        for r in caplog.records
        if r.name.startswith(PACKAGE) and r.getMessage().startswith(start)
    ]


async def test_the_entity_of_a_map_is_found_by_its_name_and_confirmed(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, _, _ = make_manager(hass)
    down, up = register(hass, "Down"), register(hass, "Up")
    core_images(monkeypatch, {down: image(1), up: image(2)})
    assert manager._map_entity(1) == (down, None)
    assert manager._map_entity(2) == (up, None)


async def test_the_entity_may_sit_on_the_image_platform_of_another_entry(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, _, _ = make_manager(hass)
    down = register(hass, "Down")
    core_images(monkeypatch, {"image.of_another_vacuum": image(1)}, {down: image(1)})
    assert manager._map_entity(1) == (down, None)


@pytest.mark.parametrize("flag", [None, 63, -1, True])
async def test_what_is_no_map_gives_no_entity(
    hass: HomeAssistant, flag: object
) -> None:
    manager, _, _ = make_manager(hass)
    assert manager._map_entity(flag) == (None, "no map")  # type: ignore[arg-type]  # a deliberately wrong type


async def test_a_map_core_does_not_know_gives_no_entity(hass: HomeAssistant) -> None:
    manager, _, _ = make_manager(hass)
    assert manager._map_entity(7) == (None, "unknown map")


@pytest.mark.parametrize("slug", ["", 5, None])
async def test_without_a_usable_slug_there_is_no_entity(
    hass: HomeAssistant, slug: object
) -> None:
    manager, core, _ = make_manager(hass)
    core.duid_slug = slug
    assert manager._map_entity(1) == (None, "no duid slug")


async def test_a_coordinator_without_a_slug_gives_no_entity(
    hass: HomeAssistant,
) -> None:
    manager, core, _ = make_manager(hass)
    del core.duid_slug
    assert manager._map_entity(1) == (None, "no duid slug")


async def test_an_entity_core_never_registered_is_not_registered(
    hass: HomeAssistant,
) -> None:
    manager, _, _ = make_manager(hass)
    register(hass, "Down", slug="other_slug")
    assert manager._map_entity(1) == (None, "not registered")


async def test_a_disabled_entity_is_disabled(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, _, _ = make_manager(hass)
    down = register(hass, "Down", disabled=True)
    core_images(monkeypatch, {down: image(1)})
    assert manager._map_entity(1) == (None, "disabled")


async def test_an_entity_core_has_not_loaded_is_not_loaded(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, _, _ = make_manager(hass)
    register(hass, "Down")
    core_images(monkeypatch, {})
    assert manager._map_entity(1) == (None, "not loaded")
    # Without any image platform of core, too.
    core_images(monkeypatch)
    assert manager._map_entity(1) == (None, "not loaded")


async def test_the_entity_of_another_map_is_never_taken_for_the_map(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, _, _ = make_manager(hass)
    down = register(hass, "Down")
    core_images(monkeypatch, {down: image(2)})
    assert manager._map_entity(1) == (None, "other map")


async def test_an_entity_without_a_map_flag_is_of_another_map(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, _, _ = make_manager(hass)
    down = register(hass, "Down")
    core_images(monkeypatch, {down: object()})
    assert manager._map_entity(1) == (None, "other map")


async def test_two_maps_of_one_name_give_the_entity_to_the_first_only(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Core registered one entity, of the map it saw first; the second map's
    # lookup by name finds that entity, which holds the first map's flag.
    manager, _, _ = make_manager(hass, names={1: "Same", 2: "Same"})
    same = register(hass, "Same")
    core_images(monkeypatch, {same: image(1)})
    assert manager._map_entity(1) == (same, None)
    assert manager._map_entity(2) == (None, "other map")


async def test_swapped_names_give_each_map_the_entity_of_the_other(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The entities were created when map 1 was "Down" and map 2 was "Up"; now
    # the names are swapped while Home Assistant runs.
    manager, _, _ = make_manager(hass, names={1: "Up", 2: "Down"})
    down, up = register(hass, "Down"), register(hass, "Up")
    core_images(monkeypatch, {down: image(1), up: image(2)})
    assert manager._map_entity(1) == (None, "other map")
    assert manager._map_entity(2) == (None, "other map")


async def test_a_map_without_a_name_is_found_by_core_s_fallback_name(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, _, _ = make_manager(hass, names={3: ""})
    fallback = register(hass, "Map 3")
    core_images(monkeypatch, {fallback: image(3)})
    assert manager._map_entity(3) == (fallback, None)


async def test_the_live_field_follows_the_current_map(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, core, api = make_manager(hass, current=1)
    down, up = register(hass, "Down"), register(hass, "Up")
    core_images(monkeypatch, {down: image(1), up: image(2)})
    await manager.async_start()
    assert manager.live.map_entity == down

    calls: list[Any] = []
    manager.add_live_listener(lambda live, events: calls.append(live.map_entity))
    api.maps.current_map = 2
    core.poll(**IDLE)
    assert manager.live.map_entity == up
    assert calls == [up]
    core.poll(**IDLE)
    assert calls == [up]
    await manager.async_stop()


async def test_the_live_field_is_none_without_a_map(hass: HomeAssistant) -> None:
    manager, core, api = make_manager(hass, current=63)
    await manager.async_start()
    assert manager.live.map_entity is None
    del api.maps
    core.poll(**IDLE)
    assert manager.live.map_entity is None
    await manager.async_stop()


async def test_on_patrol_the_last_map_told_stays(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    freezer: FrozenDateTimeFactory,
) -> None:
    manager, core, api = make_manager(hass, current=1)
    down, up = register(hass, "Down"), register(hass, "Up")
    core_images(monkeypatch, {down: image(1), up: image(2)})
    await manager.async_start()
    core.poll(state=RoborockStateCode.patrol)
    # The state came before the poll that has no map any more.
    assert manager.live.map_entity == down
    assert not manager.live.map_before_patrol
    api.maps.current_map = 63
    core.poll()
    core.poll()
    assert manager.live.map_entity == down
    assert manager.live.map_before_patrol

    # What the robot tells counts at once, also another map, also on patrol.
    api.maps.current_map = 2
    core.poll()
    assert manager.live.map_entity == up
    assert not manager.live.map_before_patrol
    api.maps.current_map = 63
    core.poll()
    assert manager.live.map_entity == up

    # Back from it, until the robot tells a map, but only for a while after the patrol.
    freezer.tick(3600)
    core.poll()
    freezer.tick(PATROL_MAP_SECONDS - 1)
    core.poll(**IDLE)
    assert manager.live.map_entity == up
    assert manager.live.map_before_patrol
    freezer.tick(1)
    core.poll()
    assert manager.live.map_entity is None
    assert not manager.live.map_before_patrol
    api.maps.current_map = 1
    core.poll()
    assert manager.live.map_entity == down
    await manager.async_stop()


async def test_a_map_told_after_a_patrol_ends_what_was_kept(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, core, api = make_manager(hass, current=1)
    down = register(hass, "Down")
    core_images(monkeypatch, {down: image(1)})
    await manager.async_start()
    # Without a patrol no flag is no map, at once.
    api.maps.current_map = 63
    core.poll()
    assert manager.live.map_entity is None
    core.poll(state=RoborockStateCode.patrol)
    core.poll(**IDLE)
    assert manager.live.map_entity == down
    api.maps.current_map = 1
    core.poll()
    api.maps.current_map = 63
    core.poll()
    assert manager.live.map_entity is None
    await manager.async_stop()


async def test_a_start_during_a_patrol_knows_no_map(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, core, api = make_manager(hass, current=63)
    down = register(hass, "Down")
    core_images(monkeypatch, {down: image(1)})
    api.status.state = RoborockStateCode.patrol
    await manager.async_start()
    core.poll()
    assert manager.live.map_entity is None
    assert not manager.live.map_before_patrol
    await manager.async_stop()


async def test_a_kept_map_that_cannot_be_read_is_not_told_as_one(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, core, api = make_manager(hass, current=1)
    down = register(hass, "Down")
    core_images(monkeypatch, {down: image(1)})
    await manager.async_start()
    api.maps.current_map = 63
    core.poll(state=RoborockStateCode.patrol)
    assert manager.live.map_before_patrol
    monkeypatch.setattr(manager, "_map_entity", lambda flag: 1 / 0)
    core.poll()
    assert (manager.live.map_entity, manager.live.map_before_patrol) == (None, False)
    await manager.async_stop()


async def test_the_result_is_logged_once_per_change(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, api = make_manager(hass, current=1)
    down = register(hass, "Down")
    core_images(monkeypatch, {down: image(1)})
    await manager.async_start()
    for _ in range(3):
        core.poll(**IDLE)
    assert messages(caplog, "Map entity of") == ["Map entity of ...1234: found"]

    # Another reason, with no entity before and after, is a change too.
    api.maps.current_map = 2
    core.poll(**IDLE)
    core.poll(**IDLE)
    api.maps.current_map = 63
    core.poll(**IDLE)
    core.poll(**IDLE)
    assert messages(caplog, "Map entity of") == [
        "Map entity of ...1234: found",
        "Map entity of ...1234: not registered",
        "Map entity of ...1234: no map",
    ]
    assert down not in "".join(messages(caplog, "Map entity"))
    await manager.async_stop()


async def test_the_first_result_without_an_entity_is_logged(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    manager, _, _ = make_manager(hass, current=None)
    await manager.async_start()
    assert messages(caplog, "Map entity of") == ["Map entity of ...1234: no map"]
    await manager.async_stop()


async def test_a_failed_read_gives_no_entity_and_keeps_the_status_update(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, api = make_manager(hass, current=1)
    down, up = register(hass, "Down"), register(hass, "Up")
    core_images(monkeypatch, {down: image(1), up: image(2)})
    await manager.async_start()
    assert manager.live.map_entity == down

    def broken() -> int:
        raise RuntimeError("secret-boom")

    working = manager.source.current_map_flag
    manager.source.current_map_flag = broken  # type: ignore[method-assign]  # replace the method on the instance
    # The map changed to 2, but it cannot be read: map 1's picture must not stay.
    api.maps.current_map = 2
    core.poll(battery=40)
    core.poll(battery=41)
    assert manager.live.battery == 41
    assert manager.live.map_entity is None
    assert messages(caplog, "Map entity of") == [
        "Map entity of ...1234: found",
        "Map entity of ...1234 unavailable: RuntimeError",
    ]
    assert "secret-boom" not in caplog.text

    # A read that works again gives the entity of the map it reads, logged once.
    manager.source.current_map_flag = working  # type: ignore[method-assign]  # replace the method on the instance
    core.poll(battery=42)
    core.poll(battery=43)
    assert manager.live.map_entity == up
    assert messages(caplog, "Map entity of")[2:] == ["Map entity of ...1234: found"]
    await manager.async_stop()


async def test_a_poll_that_fails_later_does_not_log_the_result_twice(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, api = make_manager(hass, current=63)
    down = register(hass, "Down")
    core_images(monkeypatch, {down: image(1)})
    await manager.async_start()
    api.maps.current_map = 1

    def broken(now: float) -> bool:
        raise RuntimeError("later step")

    # The update fails after the map entity was read: the live state keeps the
    # old entity, but the result was logged already.
    monkeypatch.setattr(manager, "_observe_clean", broken)
    core.poll(battery=40)
    monkeypatch.undo()
    core_images(monkeypatch, {down: image(1)})
    core.poll(battery=41)
    assert manager.live.map_entity == down
    assert messages(caplog, "Map entity of") == [
        "Map entity of ...1234: no map",
        "Map entity of ...1234: found",
    ]
    await manager.async_stop()


async def test_a_failing_slug_does_not_reach_core(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    class Broken(FakeCoordinator):
        @property
        def duid_slug(self) -> str:  # type: ignore[override]  # a property in place of the attribute
            raise RuntimeError("no slug today")

        @duid_slug.setter
        def duid_slug(self, value: object) -> None:
            """The constructor sets it; reading it is what fails."""

    api = make_properties_api(FakeStatus(**IDLE), **map_traits(1, {1: "Down"}))
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    core = Broken(api, DUID)
    manager = VacuumManager(hass, entry, core)
    await manager.async_start()
    assert manager.live.map_entity is None
    assert messages(caplog, "Map entity of") == [
        "Map entity of ...1234 unavailable: RuntimeError"
    ]
    await manager.async_stop()


def record_of(map_flag: int | None) -> CleanRecordDetail:
    return CleanRecordDetail(begin=1000, map_flag=map_flag)


async def test_a_record_gets_the_entity_of_its_own_map_not_the_current_one(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, _, _ = make_manager(hass, current=1)
    down, up = register(hass, "Down"), register(hass, "Up")
    core_images(monkeypatch, {down: image(1), up: image(2)})
    assert manager.record_map_entity(1000, record_of(2)) == up
    assert manager.record_map_entity(1000, record_of(1)) == down


async def test_a_record_of_a_map_without_an_entity_gets_none_not_the_current_one(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, _, _ = make_manager(hass, current=1)
    down = register(hass, "Down")
    core_images(monkeypatch, {down: image(1)})
    assert manager.record_map_entity(1000, record_of(2)) is None
    assert messages(caplog, "Map entity for record") == [
        "Map entity for record 1000 of ...1234 unavailable: not registered"
    ]
    # Each request is answered with its own line.
    assert manager.record_map_entity(1000, record_of(2)) is None
    assert len(messages(caplog, "Map entity for record")) == 2


async def test_a_record_without_a_map_is_not_logged(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    manager, _, _ = make_manager(hass)
    assert manager.record_map_entity(1000, record_of(None)) is None
    assert messages(caplog, "Map entity for record") == []


@pytest.mark.parametrize("flag", [63, -1])
async def test_a_record_of_a_flag_that_means_no_map_is_not_logged(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture, flag: int
) -> None:
    manager, _, _ = make_manager(hass)
    assert manager.record_map_entity(1000, record_of(flag)) is None
    assert messages(caplog, "Map entity for record") == []


async def test_a_record_lookup_that_fails_gives_none_and_logs_the_type(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    manager, _, _ = make_manager(hass)

    def broken(flag: int) -> str:
        raise RuntimeError("secret-boom")

    manager.source.map_name = broken  # type: ignore[method-assign]  # replace the method on the instance
    assert manager.record_map_entity(1000, record_of(1)) is None
    assert messages(caplog, "Map entity for record") == [
        "Map entity for record 1000 of ...1234 unavailable: RuntimeError"
    ]
    assert "secret-boom" not in caplog.text
