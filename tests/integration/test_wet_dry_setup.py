"""Setup, reload, unload and removal with the wet-dry vacuums of core."""

from __future__ import annotations

import asyncio
import logging
from datetime import timedelta
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.components.roborock.coordinator import RoborockCoordinators
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard.const import (
    CONF_HISTORY_KEYS,
    CONF_PHOTO_KEYS,
    CONF_WET_DRY_KEYS,
    DOMAIN,
    SIGNAL_WET_DRY_ADDED,
    WET_DRY_STORAGE_VERSION,
)
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing.wet_dry import Phase
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.wet_dry_manager import (
    WET_DRY_MANAGERS,
    WetDryManager,
    async_get_wet_dry_managers,
)
from custom_components.roborock_dashboard.wet_dry_store import (
    async_delete_wet_dry_sessions,
)
from tests.integration.test_setup import (
    _announce,
    _coordinator,
    _core_issue,
    _setup_ours,
    _setup_that_fails,
)
from tests.integration.test_wet_dry_source import push
from tests.sim.core import subscribe_unmocked
from tests.wet_dry_helpers import washer_coordinator, wet_dry_coordinator

DUID = "made-up-device-ABCD"
VACUUM = vacuum_hash(DUID)
KEY = f"{DOMAIN}.wet_dry_sessions.{VACUUM}"


@pytest.fixture(autouse=True)
def debug_log(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")


def _duids(hass: HomeAssistant) -> list[str]:
    return [manager.duid for manager in async_get_wet_dry_managers(hass)]


def _clean(vacuum: Mock) -> None:
    """The vacuum begins a clean."""
    vacuum.channel.notify_subscribers(push({201: 1}))


async def test_a_home_with_only_a_wet_dry_vacuum_loads(
    hass: HomeAssistant, make_roborock_entry: Any, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum = wet_dry_coordinator(DUID)
    core = make_roborock_entry([vacuum])
    entry = await _setup_ours(hass)

    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data == []
    [manager] = async_get_wet_dry_managers(hass)
    assert (manager.duid, manager.listening) == (DUID, True)
    assert _core_issue(hass) is None
    # Never under the keys of the robots.
    assert entry.data == {CONF_WET_DRY_KEYS: [VACUUM]}
    assert (
        f"Attached wet-dry coordinator ...ABCD of core entry {core.entry_id}"
        in caplog.text
    )
    assert DUID not in caplog.text
    _clean(vacuum)
    assert manager.phase is Phase.CLEANING
    # Core polls the vacuum for whoever listens to its coordinator.
    vacuum.async_add_listener.assert_not_called()

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert manager.stopped
    assert vacuum.channel.subscribers == []
    assert _duids(hass) == []
    assert entry.entry_id not in hass.data[WET_DRY_MANAGERS]


async def test_a_reload_of_core_reloads_a_home_without_a_robot(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    old, new = wet_dry_coordinator(DUID), wet_dry_coordinator(DUID)
    core = make_roborock_entry([old])
    entry = await _setup_ours(hass)
    [before] = async_get_wet_dry_managers(hass)

    # As core does it: ours is not ready until it is loaded again.
    core.mock_state(hass, ConfigEntryState.UNLOAD_IN_PROGRESS)
    await core._async_process_on_unload(hass)
    core.runtime_data = RoborockCoordinators()
    core.runtime_data.add(new)
    core.mock_state(hass, ConfigEntryState.LOADED)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.SETUP_RETRY
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(minutes=1))
    await hass.async_block_till_done()

    [after] = async_get_wet_dry_managers(hass)
    assert entry.state is ConfigEntryState.LOADED
    assert after is not before
    assert (before.stopped, after.stopped) == (True, False)
    assert (len(old.channel.subscribers), len(new.channel.subscribers)) == (0, 1)
    assert entry.data == {CONF_WET_DRY_KEYS: [VACUUM]}


async def test_our_listener_goes_before_core_closes_its_own(
    hass: HomeAssistant, make_roborock_entry: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    vacuum = wet_dry_coordinator(DUID)
    core = make_roborock_entry([vacuum])
    left: list[int] = []
    # Core registers its close in its setup, so before we attach.
    core.async_on_unload(lambda: left.append(len(vacuum.channel.subscribers)))
    await _setup_ours(hass)
    assert len(vacuum.channel.subscribers) == 1
    # Our own reload comes too late for that: it may have to wait.
    monkeypatch.setattr(hass.config_entries, "async_schedule_reload", Mock())
    await core._async_process_on_unload(hass)
    assert left == [0]


async def test_an_unload_of_core_after_ours_does_nothing(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    core = make_roborock_entry([wet_dry_coordinator(DUID)])
    entry = await _setup_ours(hass)
    assert await hass.config_entries.async_unload(entry.entry_id)
    with patch.object(hass.config_entries, "async_schedule_reload") as reload_mock:
        await core._async_process_on_unload(hass)
    reload_mock.assert_not_called()


async def test_a_robot_and_a_wet_dry_vacuum_reload_us_once(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    core = make_roborock_entry(
        [_coordinator("robot"), wet_dry_coordinator(DUID), wet_dry_coordinator("b")]
    )
    entry = await _setup_ours(hass)
    assert [m.duid for m in entry.runtime_data] == ["robot"]
    assert _duids(hass) == [DUID, "b"]
    assert entry.data[CONF_PHOTO_KEYS] == [vacuum_hash("robot")]
    assert entry.data[CONF_WET_DRY_KEYS] == [VACUUM, vacuum_hash("b")]
    assert len(entry.data[CONF_HISTORY_KEYS]) == 1
    with patch.object(hass.config_entries, "async_schedule_reload") as reload_mock:
        await core._async_process_on_unload(hass)
    reload_mock.assert_called_once_with(entry.entry_id)


async def test_the_repair_comes_and_goes_without_a_robot(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    core = make_roborock_entry([wet_dry_coordinator(DUID)])
    entry = await _setup_ours(hass)
    with patch(
        "homeassistant.components.roborock.async_unload_entry", return_value=None
    ):
        await hass.config_entries.async_set_disabled_by(
            core.entry_id, ConfigEntryDisabler.USER
        )
        await hass.async_block_till_done()
    assert _core_issue(hass) is not None
    assert entry.state is ConfigEntryState.SETUP_RETRY
    assert _duids(hass) == []

    object.__setattr__(core, "disabled_by", None)
    core.runtime_data = RoborockCoordinators()
    core.runtime_data.add(wet_dry_coordinator(DUID))
    core.mock_state(hass, ConfigEntryState.LOADED)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert _core_issue(hass) is None
    assert _duids(hass) == [DUID]


async def test_a_washing_machine_is_ignored(
    hass: HomeAssistant, make_roborock_entry: Any, caplog: pytest.LogCaptureFixture
) -> None:
    core = make_roborock_entry([washer_coordinator("washer")])
    entry = await _setup_ours(hass)
    _announce(hass, core, washer_coordinator("washer-late"))
    await hass.async_block_till_done()
    assert (entry.runtime_data, _duids(hass), entry.data) == ([], [], {})
    assert "neither a V1 robot nor a wet-dry vacuum, ignored" in caplog.text
    with patch.object(hass.config_entries, "async_schedule_reload") as reload_mock:
        await core._async_process_on_unload(hass)
    reload_mock.assert_not_called()


async def test_a_vacuum_that_core_announces_later_is_attached_once(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    core = make_roborock_entry([])
    entry = await _setup_ours(hass)
    told: list[WetDryManager] = []
    entry.async_on_unload(
        async_dispatcher_connect(
            hass, SIGNAL_WET_DRY_ADDED.format(entry.entry_id), told.append
        )
    )
    vacuum = wet_dry_coordinator(DUID)
    for _ in range(2):
        _announce(hass, core, vacuum)
        await hass.async_block_till_done()
    assert told == async_get_wet_dry_managers(hass)
    assert _duids(hass) == [DUID]
    assert len(vacuum.channel.subscribers) == 1


async def test_the_managers_are_announced_only_once_the_entry_is_loaded(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    make_roborock_entry([wet_dry_coordinator(DUID)])
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    told: list[tuple[ConfigEntryState, list[str]]] = []

    def added(manager: WetDryManager) -> None:
        told.append((entry.state, _duids(hass)))

    async_dispatcher_connect(hass, SIGNAL_WET_DRY_ADDED.format(entry.entry_id), added)
    forward = hass.config_entries.async_forward_entry_setups

    async def forward_and_look(*args: Any) -> None:
        # The vacuum is followed already, but is not listed.
        assert len(hass.data[WET_DRY_MANAGERS][entry.entry_id]) == 1
        assert (told, _duids(hass)) == ([], [])
        await forward(*args)

    with patch.object(
        hass.config_entries, "async_forward_entry_setups", forward_and_look
    ):
        await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
    assert told == [(ConfigEntryState.LOADED, [DUID])]


async def test_a_vacuum_announced_during_our_unload_is_not_attached(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    core = make_roborock_entry([])
    entry = await _setup_ours(hass)
    vacuum = wet_dry_coordinator(DUID)
    unload = hass.config_entries.async_unload_platforms

    async def announce_meanwhile(*args: Any) -> bool:
        _announce(hass, core, vacuum)
        await asyncio.sleep(0)
        return await unload(*args)

    with patch.object(
        hass.config_entries, "async_unload_platforms", announce_meanwhile
    ):
        assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert vacuum.channel.subscribers == []
    assert entry.data == {}


async def test_a_vacuum_whose_turn_comes_after_core_unloaded_is_skipped(
    hass: HomeAssistant, make_roborock_entry: Any, caplog: pytest.LogCaptureFixture
) -> None:
    first, second = wet_dry_coordinator(DUID), wet_dry_coordinator("b-WXYZ")
    core = make_roborock_entry([first, second])

    async def unload_core(callback: Any) -> Any:
        # As Home Assistant does at the end of an unload.
        object.__delattr__(core, "runtime_data")
        return await subscribe_unmocked(first.channel, callback)

    first.channel.subscribe.side_effect = unload_core
    await _setup_ours(hass)
    assert (
        f"Core entry {core.entry_id} unloaded meanwhile; wet-dry vacuum ...WXYZ "
        "not attached" in caplog.text
    )
    assert second.channel.subscribers == []
    assert [r for r in caplog.records if r.levelno >= logging.WARNING] == []


async def test_a_vacuum_whose_turn_comes_while_core_unloads_is_skipped(
    hass: HomeAssistant, make_roborock_entry: Any, caplog: pytest.LogCaptureFixture
) -> None:
    first, second = wet_dry_coordinator(DUID), wet_dry_coordinator("b-WXYZ")
    core = make_roborock_entry([first, second])

    async def begin_unload(callback: Any) -> Any:
        # Home Assistant runs the unload callbacks before it drops runtime_data.
        core.mock_state(hass, ConfigEntryState.UNLOAD_IN_PROGRESS)
        return await subscribe_unmocked(first.channel, callback)

    first.channel.subscribe.side_effect = begin_unload
    await _setup_ours(hass)
    assert (
        f"Core entry {core.entry_id} unloaded meanwhile; wet-dry vacuum ...WXYZ "
        "not attached" in caplog.text
    )
    assert second.channel.subscribers == []
    assert [r for r in caplog.records if r.levelno >= logging.WARNING] == []


async def test_a_subscription_that_fails_as_core_unloads_is_no_warning(
    hass: HomeAssistant, make_roborock_entry: Any, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum = wet_dry_coordinator(DUID)
    core = make_roborock_entry([vacuum])

    async def unload_and_fail(callback: Any) -> Any:
        core.mock_state(hass, ConfigEntryState.UNLOAD_IN_PROGRESS)
        await core._async_process_on_unload(hass)
        raise RoborockException("made-up-text")

    vacuum.channel.subscribe.side_effect = unload_and_fail
    with patch.object(hass.config_entries, "async_schedule_reload"):
        await _setup_ours(hass)
    assert (
        "Wet-dry vacuum ...ABCD not heard: RoborockException, as it was stopped "
        "meanwhile" in caplog.text
    )
    assert [r for r in caplog.records if r.levelno >= logging.WARNING] == []


async def test_a_vacuum_announced_while_core_is_still_setting_up_is_attached(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    core = make_roborock_entry([])
    await _setup_ours(hass)
    core.mock_state(hass, ConfigEntryState.SETUP_IN_PROGRESS)
    _announce(hass, core, wet_dry_coordinator(DUID))
    await hass.async_block_till_done()
    assert _duids(hass) == [DUID]


@pytest.mark.parametrize("where", ["__init__", "async_start"])
async def test_a_failing_wet_dry_attach_leaves_the_robot_working(
    hass: HomeAssistant,
    make_roborock_entry: Any,
    caplog: pytest.LogCaptureFixture,
    where: str,
) -> None:
    robot = _coordinator("robot")
    make_roborock_entry([robot])
    core = make_roborock_entry([wet_dry_coordinator(DUID)])
    with (
        patch.object(WetDryManager, where, side_effect=RuntimeError("made-up-text")),
        patch.object(
            WetDryManager, "async_stop", side_effect=RuntimeError("made-up-text")
        )
        if where == "async_start"
        else patch.object(WetDryManager, "async_stop"),
    ):
        entry = await _setup_ours(hass)
        assert entry.state is ConfigEntryState.LOADED
        [manager] = entry.runtime_data
        assert not manager._stopped
        assert robot.listeners
        assert _duids(hass) == []
        told = [r for r in caplog.records if "not attached" in r.getMessage()]
        assert [(r.levelno, r.getMessage()) for r in told] == [
            (
                logging.WARNING,
                "Wet-dry vacuum ...ABCD not attached: RuntimeError. Its sessions are "
                "not recorded until the integration is reloaded",
            )
        ]
        assert "made-up-text" not in caplog.text
        # The next reload of core gives it another chance, also without a robot.
        with patch.object(hass.config_entries, "async_schedule_reload") as reload_mock:
            await core._async_process_on_unload(hass)
        reload_mock.assert_called_once_with(entry.entry_id)
        assert await hass.config_entries.async_unload(entry.entry_id)
    assert manager._stopped


async def test_a_failing_stop_leaves_the_unload_of_the_robot_working(
    hass: HomeAssistant, make_roborock_entry: Any, caplog: pytest.LogCaptureFixture
) -> None:
    make_roborock_entry([_coordinator("robot"), wet_dry_coordinator(DUID)])
    entry = await _setup_ours(hass)
    [robot] = entry.runtime_data
    [manager] = async_get_wet_dry_managers(hass)
    with patch.object(manager.store, "async_flush", side_effect=RuntimeError):
        assert await hass.config_entries.async_unload(entry.entry_id)
    assert robot._stopped
    assert "Wet-dry vacuum ...ABCD not stopped cleanly: RuntimeError" in caplog.text


@pytest.mark.parametrize(
    "error", [HomeAssistantError("no platform"), asyncio.CancelledError()]
)
async def test_a_setup_that_fails_later_leaves_nobody_listening(
    hass: HomeAssistant,
    make_roborock_entry: Any,
    monkeypatch: pytest.MonkeyPatch,
    error: BaseException,
) -> None:
    vacuum = wet_dry_coordinator(DUID)
    make_roborock_entry([vacuum])
    forward = AsyncMock(side_effect=error)
    monkeypatch.setattr(hass.config_entries, "async_forward_entry_setups", forward)
    entry = await _setup_that_fails(hass)
    forward.assert_awaited_once()
    [manager] = hass.data[WET_DRY_MANAGERS][entry.entry_id]
    assert manager.stopped
    assert vacuum.channel.subscribers == []


def _seed(hass_storage: dict[str, Any], key: str = KEY, version: int = 1) -> None:
    hass_storage[key] = {"version": version, "key": key, "data": {"rows": []}}


async def test_the_removal_stops_the_manager_and_deletes_only_its_file(
    hass: HomeAssistant, make_roborock_entry: Any, hass_storage: dict[str, Any]
) -> None:
    other = f"{DOMAIN}.wet_dry_sessions.{vacuum_hash('other')}"
    _seed(hass_storage, other)
    vacuum = wet_dry_coordinator(DUID)
    make_roborock_entry([vacuum])
    entry = await _setup_ours(hass)
    _clean(vacuum)
    [manager] = async_get_wet_dry_managers(hass)
    await manager.store.async_flush()
    assert KEY in hass_storage

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert manager.stopped
    assert KEY not in hass_storage
    assert other in hass_storage


async def test_the_removal_deletes_the_file_of_a_vacuum_that_is_gone(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    _seed(hass_storage)
    entry = MockConfigEntry(domain=DOMAIN, data={CONF_WET_DRY_KEYS: [VACUUM]})
    entry.add_to_hass(hass)
    await hass.config_entries.async_remove(entry.entry_id)
    assert KEY not in hass_storage


async def test_after_an_unload_that_failed_the_removal_stops_first(
    hass: HomeAssistant, make_roborock_entry: Any, hass_storage: dict[str, Any]
) -> None:
    vacuum = wet_dry_coordinator(DUID)
    make_roborock_entry([_coordinator("robot"), vacuum])
    entry = await _setup_ours(hass)
    [robot] = entry.runtime_data
    [manager] = async_get_wet_dry_managers(hass)
    _clean(vacuum)
    with patch.object(
        hass.config_entries, "async_unload_platforms", AsyncMock(return_value=False)
    ):
        assert not await hass.config_entries.async_unload(entry.entry_id)
    assert not manager.stopped
    assert hass.data[WET_DRY_MANAGERS][entry.entry_id] == [manager]

    # Neither a robot that does not stop keeps the files of the wet-dry vacuum.
    with patch.object(robot, "async_stop", side_effect=RuntimeError):
        await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert manager.stopped
    assert vacuum.channel.subscribers == []
    assert KEY not in hass_storage
    assert entry.entry_id not in hass.data[WET_DRY_MANAGERS]
    await robot.async_stop()


async def test_an_unreadable_wet_dry_file_does_not_stop_the_removal(
    hass: HomeAssistant, make_roborock_entry: Any, hass_storage: dict[str, Any]
) -> None:
    _seed(hass_storage, version=WET_DRY_STORAGE_VERSION + 1)
    make_roborock_entry([wet_dry_coordinator(DUID)])
    entry = await _setup_ours(hass)
    [manager] = async_get_wet_dry_managers(hass)
    assert not manager.store.readable
    await hass.config_entries.async_remove(entry.entry_id)
    assert manager.stopped
    assert KEY not in hass_storage


async def test_a_file_that_is_not_deleted_does_not_keep_the_next(
    hass: HomeAssistant, hass_storage: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    _seed(hass_storage)
    noted = [vacuum_hash("other"), "no hash", VACUUM]
    entry = MockConfigEntry(domain=DOMAIN, data={CONF_WET_DRY_KEYS: noted})
    entry.add_to_hass(hass)

    async def fail_the_first(hass: HomeAssistant, vacuum: str) -> None:
        if vacuum == noted[0]:
            raise OSError("made-up-text")
        await async_delete_wet_dry_sessions(hass, vacuum)

    with patch(
        "custom_components.roborock_dashboard.async_delete_wet_dry_sessions",
        fail_the_first,
    ):
        await hass.config_entries.async_remove(entry.entry_id)
    assert KEY not in hass_storage
    assert f"Wet-dry sessions {noted[0][:6]}: not deleted: OSError" in caplog.text
    assert "made-up-text" not in caplog.text


async def test_the_robots_attach_first(
    hass: HomeAssistant, make_roborock_entry: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    order: list[str] = []
    for kind in (VacuumManager, WetDryManager):
        start = kind.async_start

        async def note(manager: Any, start: Any = start) -> None:
            order.append(manager.duid)
            await start(manager)

        monkeypatch.setattr(kind, "async_start", note)
    make_roborock_entry([wet_dry_coordinator(DUID)])
    make_roborock_entry([_coordinator("robot")])
    await _setup_ours(hass)
    assert order == ["robot", DUID]
