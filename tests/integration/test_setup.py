import asyncio
import dataclasses
import logging
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.components.roborock.coordinator import (
    RoborockB01Q7UpdateCoordinator,
    RoborockB01Q10UpdateCoordinator,
    RoborockCoordinators,
    RoborockDataUpdateCoordinator,
    RoborockDataUpdateCoordinatorA01,
)
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryNotReady, HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_send
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard import CONFIG_SCHEMA, async_setup_entry
from custom_components.roborock_dashboard.const import CONF_PHOTO_KEYS, DOMAIN
from custom_components.roborock_dashboard.entity import async_get_core_device
from custom_components.roborock_dashboard.history_file import history_store_key
from custom_components.roborock_dashboard.manager import (
    VacuumManager,
    async_get_managers,
)
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.record_retries import FAILURES
from tests.live_helpers import ACTIVE, FakeCoordinator, make_properties_api


def _coordinator(
    duid: str,
    name: str | None = None,
    kind: type = RoborockDataUpdateCoordinator,
    properties_api: SimpleNamespace | None = None,
    duid_slug: str | None = None,
) -> Mock:
    """Return a stand-in that core's ``isinstance`` checks accept as ``kind``.

    Its listeners and ``poll`` are those of a ``FakeCoordinator``.
    """
    fake = FakeCoordinator(
        properties_api or make_properties_api(), duid, name, duid_slug
    )
    return Mock(
        spec=kind,
        duid=fake.duid,
        duid_slug=fake.duid_slug,
        device_info=fake.device_info,
        properties_api=fake.properties_api,
        last_update_success=fake.last_update_success,
        listeners=fake.listeners,
        async_add_listener=fake.async_add_listener,
        poll=fake.poll,
    )


async def _setup_ours(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_setup_creates_one_manager_per_v1_coordinator(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a"), _coordinator("b")])
    entry = await _setup_ours(hass)
    assert entry.state is ConfigEntryState.LOADED
    assert len(entry.runtime_data) == 2
    assert [m.duid for m in async_get_managers(hass)] == ["a", "b"]


async def test_setup_without_roborock_entry_is_not_ready(hass: HomeAssistant) -> None:
    entry = await _setup_ours(hass)
    assert entry.state is ConfigEntryState.SETUP_RETRY


async def test_only_v1_coordinators_are_used(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry(
        [
            _coordinator("a"),
            _coordinator("wet_dry", kind=RoborockDataUpdateCoordinatorA01),
            _coordinator("q7", kind=RoborockB01Q7UpdateCoordinator),
            _coordinator("q10", kind=RoborockB01Q10UpdateCoordinator),
        ]
    )
    entry = await _setup_ours(hass)
    assert [m.duid for m in entry.runtime_data] == ["a"]


async def test_reload_when_roborock_entry_reloads(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    roborock_entry = make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    with patch.object(
        hass.config_entries, "async_reload", AsyncMock(return_value=True)
    ) as reload_mock:
        await roborock_entry._async_process_on_unload(hass)
        await hass.async_block_till_done()
    reload_mock.assert_awaited_once_with(entry.entry_id)


async def test_unload_stops_managers(hass: HomeAssistant, make_roborock_entry) -> None:
    make_roborock_entry([_coordinator("a"), _coordinator("b")])
    entry = await _setup_ours(hass)
    managers = list(entry.runtime_data)
    with patch.object(VacuumManager, "async_stop", AsyncMock()) as stop_mock:
        assert await hass.config_entries.async_unload(entry.entry_id)
    assert stop_mock.await_count == len(managers)
    assert entry.state is ConfigEntryState.NOT_LOADED


async def _setup_that_fails(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    assert not await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


@pytest.mark.parametrize(
    "error", [HomeAssistantError("no platform"), asyncio.CancelledError()]
)
async def test_a_setup_that_fails_at_the_platforms_stops_its_managers(
    hass: HomeAssistant,
    make_roborock_entry,
    monkeypatch: pytest.MonkeyPatch,
    error: BaseException,
) -> None:
    vacuums = [_coordinator("a"), _coordinator("b")]
    make_roborock_entry(vacuums)
    forward = AsyncMock(side_effect=error)
    monkeypatch.setattr(hass.config_entries, "async_forward_entry_setups", forward)
    entry = await _setup_that_fails(hass)
    forward.assert_awaited_once()
    assert [manager._stopped for manager in entry.runtime_data] == [True, True]
    # Core tells nobody of ours of its next update.
    assert [vacuum.listeners for vacuum in vacuums] == [[], []]


async def test_a_manager_that_does_not_start_stops_the_ones_before_it(
    hass: HomeAssistant, make_roborock_entry, monkeypatch: pytest.MonkeyPatch
) -> None:
    vacuums = [_coordinator("a"), _coordinator("b")]
    make_roborock_entry(vacuums)
    start = VacuumManager.async_start

    async def fail_the_second(manager: VacuumManager) -> None:
        await start(manager)
        if manager.duid == vacuums[1].duid:
            raise HomeAssistantError("no start")

    monkeypatch.setattr(VacuumManager, "async_start", fail_the_second)
    entry = await _setup_that_fails(hass)
    assert [manager._stopped for manager in entry.runtime_data] == [True, True]
    assert [vacuum.listeners for vacuum in vacuums] == [[], []]


async def test_the_managers_stop_only_after_the_platforms_unloaded(
    hass: HomeAssistant, make_roborock_entry, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    (manager,) = entry.runtime_data
    unload = hass.config_entries.async_unload_platforms
    stopped: list[bool] = []

    async def unload_and_look(*args: Any) -> bool:
        done = await unload(*args)
        stopped.append(manager._stopped)
        return done

    monkeypatch.setattr(hass.config_entries, "async_unload_platforms", unload_and_look)
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert stopped == [False]
    assert manager._stopped


async def test_core_device_lookup_finds_the_core_device(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    roborock_entry = make_roborock_entry([_coordinator("duid1")])
    assert async_get_core_device(hass, "duid1") is None

    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=roborock_entry.entry_id,
        identifiers={("roborock", "duid1")},
    )
    assert async_get_core_device(hass, "duid1") == device


async def test_non_loaded_roborock_entry_is_skipped(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    class Untouchable:
        @property
        def v1(self):
            raise AssertionError("runtime_data of a non-loaded entry was read")

    broken = MockConfigEntry(domain="roborock", state=ConfigEntryState.SETUP_ERROR)
    broken.add_to_hass(hass)
    broken.runtime_data = Untouchable()
    make_roborock_entry([_coordinator("a")])

    entry = await _setup_ours(hass)

    assert entry.state is ConfigEntryState.LOADED
    assert [m.duid for m in entry.runtime_data] == ["a"]


async def test_core_unload_after_our_unload_schedules_nothing(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    roborock_entry = make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    assert await hass.config_entries.async_unload(entry.entry_id)

    with patch.object(
        hass.config_entries, "async_reload", AsyncMock(return_value=True)
    ) as reload_mock:
        await roborock_entry._async_process_on_unload(hass)
        await hass.async_block_till_done()
    reload_mock.assert_not_awaited()


async def test_core_unload_after_our_removal_schedules_nothing(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    roborock_entry = make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    # Keep the callback live as if the entry vanished without unloading cleanly.
    await hass.config_entries.async_remove(entry.entry_id)

    with patch.object(
        hass.config_entries, "async_reload", AsyncMock(return_value=True)
    ) as reload_mock:
        await roborock_entry._async_process_on_unload(hass)
        await hass.async_block_till_done()
    reload_mock.assert_not_awaited()


async def test_repeated_reloads_do_not_stack_core_callbacks(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    roborock_entry = make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    for _ in range(3):
        assert await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED

    with patch.object(
        hass.config_entries, "async_reload", AsyncMock(return_value=True)
    ) as reload_mock:
        await roborock_entry._async_process_on_unload(hass)
        await hass.async_block_till_done()
    reload_mock.assert_awaited_once_with(entry.entry_id)


async def test_options_change_reloads_entry(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    with patch.object(
        hass.config_entries, "async_reload", AsyncMock(return_value=True)
    ) as reload_mock:
        hass.config_entries.async_update_entry(entry, options={"retention_cleans": 50})
        await hass.async_block_till_done()
    reload_mock.assert_awaited_once_with(entry.entry_id)


async def test_unchanged_options_do_not_reload(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    with patch.object(
        hass.config_entries, "async_reload", AsyncMock(return_value=True)
    ) as reload_mock:
        hass.config_entries.async_update_entry(entry, options=dict(entry.options))
        await hass.async_block_till_done()
    reload_mock.assert_not_awaited()


def _announce(hass: HomeAssistant, core_entry: MockConfigEntry, coordinator) -> None:
    """Add a coordinator to a core entry the way core does after its setup."""
    core_entry.runtime_data.add(coordinator)
    async_dispatcher_send(
        hass, f"roborock_coordinator_added_{core_entry.entry_id}", coordinator
    )


async def test_loaded_core_entry_without_vacuums_is_not_a_reason_to_retry(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([])
    entry = await _setup_ours(hass)
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data == []


async def test_vacuum_added_by_core_after_setup_is_attached(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([])
    entry = await _setup_ours(hass)

    _announce(hass, core_entry, _coordinator("a"))
    await hass.async_block_till_done()

    assert [m.duid for m in entry.runtime_data] == ["a"]
    assert [m.duid for m in async_get_managers(hass)] == ["a"]


async def test_second_vacuum_added_later_is_attached_too(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)

    _announce(hass, core_entry, _coordinator("b"))
    await hass.async_block_till_done()

    assert [m.duid for m in entry.runtime_data] == ["a", "b"]


async def test_attached_managers_are_started(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([])
    await _setup_ours(hass)
    with patch.object(VacuumManager, "async_start", AsyncMock()) as start_mock:
        _announce(hass, core_entry, _coordinator("a"))
        await hass.async_block_till_done()
    start_mock.assert_awaited_once_with()


async def test_late_coordinators_that_are_not_v1_are_ignored(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([])
    entry = await _setup_ours(hass)

    for duid, kind in (
        ("wet_dry", RoborockDataUpdateCoordinatorA01),
        ("q7", RoborockB01Q7UpdateCoordinator),
        ("q10", RoborockB01Q10UpdateCoordinator),
    ):
        _announce(hass, core_entry, _coordinator(duid, kind=kind))
    await hass.async_block_till_done()

    assert entry.runtime_data == []


async def test_announcing_the_same_vacuum_twice_attaches_it_once(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    vacuum = _coordinator("a")
    core_entry = make_roborock_entry([vacuum])
    entry = await _setup_ours(hass)

    _announce(hass, core_entry, vacuum)
    await hass.async_block_till_done()

    assert [m.duid for m in entry.runtime_data] == ["a"]


async def test_vacuum_of_a_core_entry_that_loads_after_ours_is_attached(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    retrying = make_roborock_entry([], state=ConfigEntryState.SETUP_RETRY)
    entry = await _setup_ours(hass)
    assert [m.duid for m in entry.runtime_data] == ["a"]

    # The second core entry finally loads and its device setup finishes.
    retrying.mock_state(hass, ConfigEntryState.LOADED)
    _announce(hass, retrying, _coordinator("b"))
    await hass.async_block_till_done()

    assert [m.duid for m in entry.runtime_data] == ["a", "b"]


async def test_vacuum_of_a_core_entry_added_after_ours_is_attached(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)

    # Added through core's API (which announces it), as when a second account
    # is configured; the entry is still being set up and is not LOADED yet.
    second = MockConfigEntry(domain="roborock", state=ConfigEntryState.NOT_LOADED)
    second.runtime_data = RoborockCoordinators()
    await hass.config_entries.async_add(second)
    second.mock_state(hass, ConfigEntryState.LOADED)
    _announce(hass, second, _coordinator("b"))
    await hass.async_block_till_done()

    assert [m.duid for m in entry.runtime_data] == ["a", "b"]


async def test_other_domains_added_later_are_not_watched(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    with patch(
        "custom_components.roborock_dashboard.async_dispatcher_connect"
    ) as connect_mock:
        await hass.config_entries.async_add(MockConfigEntry(domain="other"))
        await hass.async_block_till_done()
    connect_mock.assert_not_called()
    assert [m.duid for m in entry.runtime_data] == ["a"]


async def test_vacuum_announced_after_our_unload_is_ignored(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([])
    entry = await _setup_ours(hass)
    managers = entry.runtime_data
    assert await hass.config_entries.async_unload(entry.entry_id)

    _announce(hass, core_entry, _coordinator("a"))
    await hass.async_block_till_done()

    assert managers == []


async def test_late_vacuum_makes_core_unload_reload_us(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([])
    entry = await _setup_ours(hass)
    _announce(hass, core_entry, _coordinator("a"))
    _announce(hass, core_entry, _coordinator("b"))
    await hass.async_block_till_done()

    with patch.object(
        hass.config_entries, "async_reload", AsyncMock(return_value=True)
    ) as reload_mock:
        await core_entry._async_process_on_unload(hass)
        await hass.async_block_till_done()
    reload_mock.assert_awaited_once_with(entry.entry_id)


async def test_core_entry_without_vacuums_does_not_reload_us(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry(
        [_coordinator("wet_dry", kind=RoborockDataUpdateCoordinatorA01)]
    )
    entry = await _setup_ours(hass)
    for _ in range(3):
        assert await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()
    with patch.object(
        hass.config_entries, "async_reload", AsyncMock(return_value=True)
    ) as reload_mock:
        await core_entry._async_process_on_unload(hass)
        await hass.async_block_till_done()
    reload_mock.assert_not_awaited()


async def test_repeated_reloads_attach_a_late_vacuum_only_once(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([])
    entry = await _setup_ours(hass)
    for _ in range(3):
        assert await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()

    with patch.object(VacuumManager, "async_start", AsyncMock()) as start_mock:
        _announce(hass, core_entry, _coordinator("a"))
        await hass.async_block_till_done()
    start_mock.assert_awaited_once_with()
    assert [m.duid for m in entry.runtime_data] == ["a"]


async def test_setup_with_only_unloaded_core_entries_is_not_ready(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([], state=ConfigEntryState.SETUP_RETRY)
    entry = await _setup_ours(hass)
    assert entry.state is ConfigEntryState.SETUP_RETRY


def test_yaml_configuration_is_reported_as_unsupported(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    # hassfest requires a config schema for integrations that define async_setup.
    assert CONFIG_SCHEMA({}) == {}
    assert "does not support YAML setup" not in caplog.text
    config = {DOMAIN: {}}
    assert CONFIG_SCHEMA(config) == config
    assert "does not support YAML setup" in caplog.text


def _register_core_device(
    hass: HomeAssistant,
    core_entry: MockConfigEntry,
    duid: str,
    name: str | None = None,
) -> dr.DeviceEntry:
    """Register the device core creates for a vacuum, owned by the core entry."""
    return dr.async_get(hass).async_get_or_create(
        config_entry_id=core_entry.entry_id,
        identifiers={("roborock", duid)},
        name=name or f"Vacuum {duid}",
    )


def _our_entities(hass: HomeAssistant, entry: MockConfigEntry) -> list[str]:
    return sorted(
        e.unique_id
        for e in er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id)
    )


def _entities_of(duid: str) -> list[str]:
    return sorted(
        f"{DOMAIN}_{duid}_{key}"
        for key in (
            "clean_finished",
            "clean_timeline",
            "last_clean_event",
            "live_timeline_events",
        )
    )


async def test_live_timeline_events_sensor_is_disabled_by_default(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core = make_roborock_entry([_coordinator("a")])
    _register_core_device(hass, core, "a")
    entry = await _setup_ours(hass)
    registry = er.async_get(hass)
    by_key = {
        e.unique_id: e
        for e in er.async_entries_for_config_entry(registry, entry.entry_id)
    }
    count = by_key[f"{DOMAIN}_a_live_timeline_events"]
    assert count.disabled_by is er.RegistryEntryDisabler.INTEGRATION
    assert hass.states.get(count.entity_id) is None
    for key in ("clean_finished", "clean_timeline", "last_clean_event"):
        assert by_key[f"{DOMAIN}_a_{key}"].disabled_by is None


async def test_entities_added_for_manager_attached_later(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([_coordinator("a")])
    _register_core_device(hass, core_entry, "a")
    entry = await _setup_ours(hass)
    assert _our_entities(hass, entry) == _entities_of("a")

    _register_core_device(hass, core_entry, "b")
    _announce(hass, core_entry, _coordinator("b"))
    await hass.async_block_till_done()
    assert _our_entities(hass, entry) == sorted(_entities_of("a") + _entities_of("b"))

    # Announcing a manager again (or an old one) adds nothing.
    for manager in entry.runtime_data:
        async_dispatcher_send(hass, f"{DOMAIN}_manager_added_{entry.entry_id}", manager)
    await hass.async_block_till_done()
    assert _our_entities(hass, entry) == sorted(_entities_of("a") + _entities_of("b"))


async def test_entities_wait_for_the_core_device_of_a_late_vacuum(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([])
    entry = await _setup_ours(hass)

    # The manager exists, but core has not created the device yet.
    _announce(hass, core_entry, _coordinator("a"))
    await hass.async_block_till_done()
    assert [m.duid for m in entry.runtime_data] == ["a"]
    assert _our_entities(hass, entry) == []
    assert list(dr.async_get(hass).devices) == []

    # Another vacuum's device does not release the entities.
    other = _register_core_device(hass, core_entry, "other")
    dr.async_get(hass).async_update_device(other.id, name="Renamed")  # not a creation
    await hass.async_block_till_done()
    assert _our_entities(hass, entry) == []

    # A second announcement while waiting does not add a second wait.
    async_dispatcher_send(
        hass, f"{DOMAIN}_manager_added_{entry.entry_id}", entry.runtime_data[0]
    )
    device = _register_core_device(hass, core_entry, "a", "Kitchen")
    await hass.async_block_till_done()
    assert _our_entities(hass, entry) == _entities_of("a")
    for entity in er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id):
        assert entity.device_id == device.id

    # The wait is over: further device registry events change nothing.
    _register_core_device(hass, core_entry, "another")
    await hass.async_block_till_done()
    assert _our_entities(hass, entry) == _entities_of("a")


async def test_core_device_registered_before_the_announcement_is_used(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([])
    entry = await _setup_ours(hass)
    device = _register_core_device(hass, core_entry, "a", "Kitchen")
    _announce(hass, core_entry, _coordinator("a"))
    await hass.async_block_till_done()
    assert _our_entities(hass, entry) == _entities_of("a")
    state = hass.states.get("event.kitchen_clean_timeline")
    assert state is not None
    assert (
        er.async_get(hass).async_get("event.kitchen_clean_timeline").device_id
        == device.id
    )


async def test_unload_removes_the_wait_for_a_core_device(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([])
    entry = await _setup_ours(hass)
    _announce(hass, core_entry, _coordinator("a"))
    await hass.async_block_till_done()
    assert await hass.config_entries.async_unload(entry.entry_id)

    _register_core_device(hass, core_entry, "a")
    await hass.async_block_till_done()
    assert _our_entities(hass, entry) == []


async def test_reload_adds_the_entities_again_without_duplicates(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([_coordinator("a")])
    _register_core_device(hass, core_entry, "a", "Kitchen")
    entry = await _setup_ours(hass)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    assert _our_entities(hass, entry) == _entities_of("a")
    assert hass.states.get("event.kitchen_clean_timeline") is not None


async def test_late_manager_signal_is_ignored_after_unload(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core_entry = make_roborock_entry([_coordinator("a")])
    _register_core_device(hass, core_entry, "a")
    entry = await _setup_ours(hass)
    assert await hass.config_entries.async_unload(entry.entry_id)
    before = _our_entities(hass, entry)

    _register_core_device(hass, core_entry, "b")
    late = VacuumManager(hass, entry, _coordinator("b"))
    async_dispatcher_send(hass, f"{DOMAIN}_manager_added_{entry.entry_id}", late)
    await hass.async_block_till_done()

    assert _our_entities(hass, entry) == before
    assert not [r for r in caplog.records if r.levelno >= logging.ERROR]


async def test_removing_our_entry_leaves_the_core_device(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([_coordinator("a")])
    device = _register_core_device(hass, core_entry, "a")
    entry = await _setup_ours(hass)
    assert _our_entities(hass, entry) == _entities_of("a")

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()

    assert dr.async_get(hass).async_get(device.id) is not None
    assert er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id) == []


def _record_api(*ids: int) -> SimpleNamespace:
    """A properties API whose robot keeps these records."""

    async def send(command: str, params: Any) -> Any:
        return [{"begin": params[0]}] if command == "get_clean_record" else {}

    api = make_properties_api()
    api.command.send.side_effect = send
    api.clean_summary.records = list(ids)
    return api


async def _update(hass: HomeAssistant, *coordinators: Mock) -> None:
    for coordinator in coordinators:
        coordinator.poll()
    await hass.async_block_till_done(wait_background_tasks=True)


def _history_keys(hass_storage: dict[str, Any]) -> list[str]:
    return sorted(k for k in hass_storage if k.startswith(f"{DOMAIN}.history."))


async def test_entry_remembers_the_vacuums_with_a_history_without_reloading(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([_coordinator("a")])
    with patch.object(
        hass.config_entries, "async_reload", AsyncMock(return_value=True)
    ) as reload_mock:
        entry = await _setup_ours(hass)
        _announce(hass, core_entry, _coordinator("b"))
        await hass.async_block_till_done()
    reload_mock.assert_not_awaited()
    keys = {
        "history_keys": [history_store_key("a"), history_store_key("b")],
        "photo_keys": [vacuum_hash("a"), vacuum_hash("b")],
    }
    assert entry.data == keys

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.data == keys


async def test_reload_keeps_the_history_and_fetches_only_what_is_missing(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    api = _record_api(1_700_000_001, 1_700_000_002)
    vacuum = _coordinator("a", properties_api=api)
    make_roborock_entry([vacuum])
    entry = await _setup_ours(hass)
    await _update(hass, vacuum)

    hass.config_entries.async_update_entry(entry, options={"retention_cleans": 50})
    await hass.async_block_till_done()
    history = entry.runtime_data[0].history
    assert history.retention == 50
    assert [r.begin for r in history.records()] == [1_700_000_002]
    for _ in range(3):  # the timeline of the newer one, then the older record
        await _update(hass, vacuum)
    assert [
        call.args[1]
        for call in api.command.send.await_args_list
        if call.args[0] == "get_clean_record"
    ] == [[1_700_000_002], [1_700_000_001]]


async def test_removing_the_entry_deletes_the_histories(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    vacuums = [
        _coordinator(duid, properties_api=_record_api(1_700_000_001))
        for duid in ("a", "b")
    ]
    make_roborock_entry(vacuums)
    entry = await _setup_ours(hass)
    await _update(hass, *vacuums)
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert _history_keys(hass_storage) == sorted(
        [history_store_key("a"), history_store_key("b")]
    )
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    await _update(hass, *vacuums)

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert _history_keys(hass_storage) == []


@pytest.mark.parametrize(
    ("listed", "left"),
    [
        (["gone", "never_saved"], ["other"]),
        ([], ["gone", "other"]),
    ],
)
async def test_removing_an_entry_that_is_not_loaded(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    listed: list[str],
    left: list[str],
) -> None:
    for duid in ("gone", "other"):
        key = history_store_key(duid)
        hass_storage[key] = {"version": 1, "key": key, "data": {}}
    data = {"history_keys": [history_store_key(d) for d in listed]} if listed else {}
    entry = MockConfigEntry(domain=DOMAIN, data=data)
    entry.add_to_hass(hass)

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()

    assert _history_keys(hass_storage) == sorted(history_store_key(d) for d in left)


async def test_removing_the_entry_deletes_the_clean_rows_of_its_vacuums(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    ours, other = vacuum_hash("a"), vacuum_hash("other")
    for vacuum in (ours, other):
        key = f"{DOMAIN}.cleans.{vacuum}"
        hass_storage[key] = {"version": 1, "key": key, "data": {"rows": []}}
    entry = MockConfigEntry(domain=DOMAIN, data={CONF_PHOTO_KEYS: [ours]})
    entry.add_to_hass(hass)

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()

    assert sorted(k for k in hass_storage if ".cleans." in k) == [
        f"{DOMAIN}.cleans.{other}"
    ]


async def test_removing_the_entry_forgets_failed_records(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    api = _record_api(1_700_000_001)
    api.command.send.side_effect = TimeoutError
    vacuum = _coordinator("a", properties_api=api)
    make_roborock_entry([vacuum])
    entry = await _setup_ours(hass)
    await _update(hass, vacuum)
    assert hass.data[FAILURES][history_store_key("a")]

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert history_store_key("a") not in hass.data[FAILURES]

    await _setup_ours(hass)  # added again: the record is asked at once
    await _update(hass, vacuum)
    assert api.command.send.await_count == 2


async def test_vacuum_announced_while_we_unload_is_not_attached(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    core_entry = make_roborock_entry([])
    entry = await _setup_ours(hass)
    managers = entry.runtime_data
    unload_platforms = hass.config_entries.async_unload_platforms

    async def announce_meanwhile(*args: Any) -> bool:
        _announce(hass, core_entry, _coordinator("duid-late-1234"))
        await asyncio.sleep(0)
        return await unload_platforms(*args)

    with patch.object(
        hass.config_entries, "async_unload_platforms", announce_meanwhile
    ):
        assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    assert managers == []
    assert "Coordinator ...1234 announced while unloading; skipping" in caplog.text


async def test_a_device_of_another_integration_is_not_the_core_device(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core_entry = make_roborock_entry([])
    entry = await _setup_ours(hass)
    other = MockConfigEntry(domain="other")
    other.add_to_hass(hass)
    dr.async_get(hass).async_get_or_create(
        config_entry_id=other.entry_id, identifiers={("roborock", "a")}
    )
    _announce(hass, core_entry, _coordinator("a"))
    await hass.async_block_till_done()
    assert _our_entities(hass, entry) == []

    _register_core_device(hass, core_entry, "a")
    await hass.async_block_till_done()
    assert _our_entities(hass, entry) == _entities_of("a")


async def test_no_deprecation_reports_for_this_integration(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    # Home Assistant logs a "Detected that custom integration ..." warning when
    # our code uses core objects in a deprecated way. Go through a whole life of
    # the entry: setup, entities, a clean, a late vacuum and the unload.
    first = _coordinator("a")
    core_entry = make_roborock_entry([first])
    _register_core_device(hass, core_entry, "a")
    entry = await _setup_ours(hass)

    first.poll(**ACTIVE)
    await hass.async_block_till_done(wait_background_tasks=True)
    _register_core_device(hass, core_entry, "b")
    _announce(hass, core_entry, _coordinator("b"))
    await hass.async_block_till_done()
    assert _our_entities(hass, entry) == sorted(_entities_of("a") + _entities_of("b"))
    assert await hass.config_entries.async_unload(entry.entry_id)

    reports = [
        record.getMessage()
        for record in caplog.records
        if f"Detected that custom integration '{DOMAIN}'" in record.getMessage()
    ]
    assert reports == []


ISSUE_ID = "core_roborock_missing"


def _core_issue(hass: HomeAssistant) -> ir.IssueEntry | None:
    return ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_ID)


async def test_no_core_entry_creates_a_repair_issue(hass: HomeAssistant) -> None:
    entry = await _setup_ours(hass)
    assert entry.state is ConfigEntryState.SETUP_RETRY
    issue = _core_issue(hass)
    assert issue is not None
    assert issue.is_fixable is False
    assert issue.severity is ir.IssueSeverity.WARNING
    assert issue.translation_key == ISSUE_ID
    assert issue.translation_placeholders is None
    assert issue.learn_more_url == (
        "https://github.com/infy1995/roborock-dashboard#requirements"
    )
    assert issue.is_persistent is False
    # Tied to our entry, so Home Assistant removes it with the entry.
    assert hass.config_entries.async_get_entry(entry.entry_id) is not None
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert _core_issue(hass) is None


async def test_only_disabled_core_entries_create_a_repair_issue(
    hass: HomeAssistant,
) -> None:
    MockConfigEntry(
        domain="roborock",
        state=ConfigEntryState.NOT_LOADED,
        disabled_by=ConfigEntryDisabler.USER,
    ).add_to_hass(hass)
    entry = await _setup_ours(hass)
    assert entry.state is ConfigEntryState.SETUP_RETRY
    assert _core_issue(hass) is not None


async def test_enabled_unloaded_core_entry_creates_no_repair_issue(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([], state=ConfigEntryState.NOT_LOADED)
    MockConfigEntry(
        domain="roborock",
        state=ConfigEntryState.NOT_LOADED,
        disabled_by=ConfigEntryDisabler.USER,
    ).add_to_hass(hass)
    entry = await _setup_ours(hass)
    assert entry.state is ConfigEntryState.SETUP_RETRY
    assert _core_issue(hass) is None


async def test_loaded_core_entry_deletes_the_repair_issue(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    entry = await _setup_ours(hass)
    assert _core_issue(hass) is not None
    make_roborock_entry([_coordinator("a")])
    caplog.set_level(logging.DEBUG)
    caplog.clear()
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    assert _core_issue(hass) is None
    assert caplog.text.count("deleting the repair issue") == 1
    # The issue stays gone, and a later setup logs nothing more about it.
    caplog.clear()
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert "repair issue" not in caplog.text


async def test_restored_inactive_issue_is_created_and_logged(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    # A non-persistent issue comes back from storage after a restart as inactive.
    registry = ir.async_get(hass)
    ir.async_create_issue(
        hass,
        DOMAIN,
        ISSUE_ID,
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key=ISSUE_ID,
    )
    issue = registry.issues[(DOMAIN, ISSUE_ID)]
    registry.issues[(DOMAIN, ISSUE_ID)] = dataclasses.replace(issue, active=False)
    caplog.set_level(logging.DEBUG)
    await _setup_ours(hass)
    assert caplog.text.count("creating the repair issue") == 1
    restored = _core_issue(hass)
    assert restored is not None
    assert restored.active


async def test_inactive_issue_is_deleted_silently(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    entry = await _setup_ours(hass)
    registry = ir.async_get(hass)
    issue = registry.issues[(DOMAIN, ISSUE_ID)]
    registry.issues[(DOMAIN, ISSUE_ID)] = dataclasses.replace(issue, active=False)
    make_roborock_entry([_coordinator("a")])
    caplog.set_level(logging.DEBUG)
    caplog.clear()
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert _core_issue(hass) is None
    assert "deleting the repair issue" not in caplog.text


async def test_core_entry_without_vacuum_disabled_brings_the_repair(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core = make_roborock_entry([])
    entry = await _setup_ours(hass)
    assert entry.state is ConfigEntryState.LOADED
    assert _core_issue(hass) is None
    caplog.set_level(logging.DEBUG)
    await hass.config_entries.async_set_disabled_by(
        core.entry_id, ConfigEntryDisabler.USER
    )
    await hass.async_block_till_done()
    assert _core_issue(hass) is not None
    assert caplog.text.count("creating the repair issue") == 1


async def test_core_entry_without_vacuum_enabled_again_clears_the_repair(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core = make_roborock_entry([])
    await _setup_ours(hass)
    await hass.config_entries.async_set_disabled_by(
        core.entry_id, ConfigEntryDisabler.USER
    )
    await hass.async_block_till_done()
    assert _core_issue(hass) is not None
    object.__setattr__(core, "disabled_by", None)
    core._async_set_state(hass, ConfigEntryState.LOADED, None)
    await hass.async_block_till_done()
    assert _core_issue(hass) is None


async def test_core_entry_without_vacuum_removed_brings_the_repair(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core = make_roborock_entry([])
    await _setup_ours(hass)
    assert _core_issue(hass) is None
    await hass.config_entries.async_remove(core.entry_id)
    await hass.async_block_till_done()
    assert _core_issue(hass) is not None


async def test_core_entry_update_with_another_enabled_keeps_no_repair(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core = make_roborock_entry([])
    make_roborock_entry([])
    await _setup_ours(hass)
    await hass.config_entries.async_set_disabled_by(
        core.entry_id, ConfigEntryDisabler.USER
    )
    await hass.async_block_till_done()
    assert _core_issue(hass) is None


async def test_failed_repair_check_never_raises(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core = make_roborock_entry([])
    await _setup_ours(hass)
    caplog.set_level(logging.DEBUG)
    with patch(
        "custom_components.roborock_dashboard.ir.async_create_issue",
        side_effect=RuntimeError("x"),
    ):
        await hass.config_entries.async_set_disabled_by(
            core.entry_id, ConfigEntryDisabler.USER
        )
        await hass.async_block_till_done()
    assert "Repair check after a core entry change failed: RuntimeError" in caplog.text


async def test_unload_keeps_the_repair_issue(hass: HomeAssistant) -> None:
    entry = await _setup_ours(hass)
    await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert _core_issue(hass) is not None


async def test_repair_issue_is_logged_once_over_retries(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    entry = await _setup_ours(hass)
    for _ in range(2):
        await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()
    assert caplog.text.count("creating the repair issue") == 1
    assert entry.state is ConfigEntryState.SETUP_RETRY


async def test_not_ready_message_is_translated(hass: HomeAssistant) -> None:
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    with pytest.raises(ConfigEntryNotReady) as raised:
        await async_setup_entry(hass, entry)
    assert raised.value.translation_domain == DOMAIN
    assert raised.value.translation_key == "core_roborock_not_loaded"
    await hass.config_entries.async_setup(entry.entry_id)
    assert "core Roborock integration is not loaded yet" in str(entry.reason)
