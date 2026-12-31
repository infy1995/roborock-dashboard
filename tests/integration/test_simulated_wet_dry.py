"""Core's Roborock integration and ours on simulated wet-dry vacuums.

What the tests with a stand-in for core cannot show: core's own setup, reload, unload,
polls and entities with our listener on the same channel, a robot beside the vacuum, and
that nothing is published to it but core's polls and our one query.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import time as time_of
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from roborock.devices.device_manager import DeviceManager
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.parsing.wet_dry import Phase, WetDryDp
from custom_components.roborock_dashboard.parsing.wet_dry_schedule import (
    WetDrySchedule,
)
from custom_components.roborock_dashboard.parsing.wet_dry_sessions import (
    Session,
    SessionKind,
)
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.util import short_id
from custom_components.roborock_dashboard.wet_dry_manager import (
    WetDryManager,
    async_get_wet_dry_managers,
)
from tests.sim.core import (
    SetUpWetDry,
    SimulatedWetDryHome,
    pass_time,
    until,
    wait_for_core,
)
from tests.sim.house import OFFICE
from tests.sim.script import RoomSettings, Script
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within
from tests.sim.wet_dry import (
    CORE_POLL,
    DUID,
    SCHEDULE_DP,
    SimulatedWetDry,
    WetDryScript,
    schedule_text,
)

pytestmark = pytest.mark.timeout(30)

# Core's own listeners of a vacuum: that of the device and that of its api.
CORE_LISTENERS = 2

# The query of version 0.25.0, with the settings of the vacuum. The first try asks for
# the schedule of the app too.
F25_QUERY = [
    *[201, 205, 206, 207, 208, 212, 213, 221, 223, 225, 235, 237, 238, 239],
    *[240, 241, 242, 244, 245, 247, 271, 272],
]
A320_QUERY = [
    *[201, 205, 206, 207, 208, 212, 213, 221, 223, 225, 235, 237, 238, 239],
    *[241, 242, 244, 245, 247],
]
A56_QUERY = [
    *[201, 205, 206, 207, 212, 213, 221, 222, 223, 225, 226, 227, 228],
    *[235, 237, 238],
]
# What is asked when the two longer ones were not answered: the query of version 0.24.0.
F25_SHORT_QUERY = [
    *[201, 205, 206, 207, 212, 213, 223, 225, 235, 237, 239, 242, 244, 247],
    *[271, 272],
]


def _manager(hass: HomeAssistant, duid: str = DUID) -> WetDryManager:
    return next(m for m in async_get_wet_dry_managers(hass) if m.duid == duid)


async def _answered(manager: WetDryManager) -> None:
    """Until our query was answered: the vacuum does not tell this by itself."""
    await until(
        lambda: manager.values.get(WetDryDp.FEATURE_INFO) is not None,
        "the answer to our query",
    )


async def _poll(home: SimulatedWetDryHome, duid: str = DUID) -> None:
    await within(
        home.coordinator(duid).async_refresh(), lambda: "a poll of core's coordinator"
    )


async def _poll_in_vain(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    home: SimulatedWetDryHome,
    vacuum: SimulatedWetDry,
) -> None:
    """A poll of core that the silent vacuum lets time out."""
    heard = len(vacuum.queries)
    poll = asyncio.ensure_future(home.coordinator(vacuum.duid).async_refresh())
    await until(lambda: len(vacuum.queries) > heard, "a poll of core")
    await pass_time(hass, freezer, 11)
    await within(poll, lambda: "the timeout of a poll of core")


async def _reload_core(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    home: SimulatedWetDryHome,
    devices: int = 1,
) -> None:
    """Reload core's entry, and wait until ours is set up on it again."""
    assert await hass.config_entries.async_reload(home.core_entry.entry_id)
    await wait_for_core(hass, home.core_entry, devices)
    if home.entry.state is ConfigEntryState.SETUP_RETRY:
        await pass_time(hass, freezer, 60)
    await until(
        lambda: (
            home.entry.state is ConfigEntryState.LOADED
            and len(async_get_wet_dry_managers(hass)) == len(home.devices)
        ),
        "our entry after a reload of core",
    )


def _core_status(hass: HomeAssistant, home: SimulatedWetDryHome) -> str:
    """The state of core's status sensor of the wet-dry vacuum."""
    [entity] = [
        entity
        for entity in er.async_entries_for_config_entry(
            er.async_get(hass), home.core_entry.entry_id
        )
        if entity.translation_key == "a01_status"
    ]
    state = hass.states.get(entity.entity_id)
    assert state is not None
    return state.state


async def test_a_clean_a_self_clean_and_a_drying(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_storage: dict[str, Any],
) -> None:
    vacuum = SimulatedWetDry()
    home = await set_up([vacuum])
    manager = _manager(hass)
    assert vacuum.listeners == CORE_LISTENERS + 1
    # At rest it says nothing: the first message is the answer to core's poll.
    await _poll(home)
    await _answered(manager)
    assert (manager.phase, _core_status(hass, home)) == (Phase.DOCKED, "charging")

    script = WetDryScript(vacuum, freezer)
    script.lift(10)
    begin = int(time.time())
    script.clean(60)
    script.leave_cleaning()
    assert manager.phase is Phase.OFF_DOCK
    await pass_time(hass, freezer, 90)
    script.clean(45)
    await hass.async_block_till_done()
    assert (manager.phase, _core_status(hass, home)) == (Phase.CLEANING, "washing")
    script.leave_cleaning()
    script.tick(10)
    script.dock()
    script.self_clean(130)
    script.dry()
    assert manager.run_values[WetDryDp.DRYING_RATE].value == 100
    script.end_drying()
    await _poll(home)

    clean = Session(
        SessionKind.CLEAN,
        start=begin,
        end=begin + 195,
        seconds=105,
        last=begin + 195,
        battery_start=100,
        battery_end=95,
        mode=1,
        suction=3,
        water=3,
        lifted=begin - 10,
        pauses=((begin + 60, begin + 150),),
        over=begin + 205,
        gap_before=True,
    )
    self_clean = Session(
        SessionKind.SELF_CLEAN,
        start=begin + 205,
        end=begin + 335,
        seconds=130,
        last=begin + 335,
        battery_start=95,
        battery_end=95,
        temperature=3,
        intensity=1,
        gap_before=False,
    )
    drying = Session(
        SessionKind.DRYING,
        start=begin + 335,
        end=begin + 638,
        seconds=303,
        last=begin + 638,
        battery_start=95,
        battery_end=95,
        drying=5,
        percent=100,
        gap_before=False,
    )
    assert list(manager.store.rows()) == [clean, self_clean, drying]
    assert manager.docked_since == begin + 638
    # Core's setup, its two polls here, and ours once.
    assert vacuum.queries == [
        CORE_POLL,
        CORE_POLL,
        [*F25_QUERY, SCHEDULE_DP],
        CORE_POLL,
    ]
    assert manager.queries_sent == 1

    await manager.store.async_flush()
    stored = hass_storage[f"roborock_dashboard.wet_dry_sessions.{vacuum_hash(DUID)}"]
    assert len(stored["data"]["rows"]) == 3
    assert DUID not in json.dumps(stored)


async def test_a_paused_self_clean_goes_on_by_its_start_alone(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    home = await set_up([vacuum])
    manager = _manager(hass)
    await _poll(home)
    await _answered(manager)
    script = WetDryScript(vacuum, freezer)
    script.self_clean(60)
    vacuum.push({200: 2, 201: 13})
    assert manager.phase is Phase.SELF_CLEAN_PAUSED
    script.tick(30)
    vacuum.push({200: 1})
    assert manager.phase is Phase.SELF_CLEANING
    script.tick(40)
    script.dry(1)
    [self_clean, _drying] = manager.store.rows()
    assert (self_clean.kind, self_clean.seconds) == (SessionKind.SELF_CLEAN, 100)


@pytest.mark.parametrize(
    ("model", "query"),
    [
        ("roborock.wdv.a194", F25_QUERY),
        ("roborock.wetdryvac.a320", A320_QUERY),
        ("roborock.wetdryvac.a56", A56_QUERY),
        # One that nobody knows is followed, but asked nothing.
        ("roborock.wetdryvac.a999", None),
    ],
)
async def test_each_group_of_models_sets_up(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    model: str,
    query: list[int] | None,
) -> None:
    vacuum = SimulatedWetDry(model)
    home = await set_up([vacuum])
    manager = _manager(hass)
    assert (manager.model, manager.features.basic) == (model, query is None)
    await _poll(home)
    if query is not None:
        await _answered(manager)
    script = WetDryScript(vacuum, freezer)
    script.clean(60)
    script.leave_cleaning()
    # Far longer than the time between two tries of a query.
    for _ in range(4):
        await pass_time(hass, freezer, 600)
        await _poll(home)
    [clean] = manager.store.rows()
    assert (clean.kind, clean.seconds) == (SessionKind.CLEAN, 60)
    assert vacuum.our_queries == ([] if query is None else [[*query, SCHEDULE_DP]])
    assert len(vacuum.queries) == 6 + len(vacuum.our_queries)


async def test_a_reload_of_core_during_a_drying_gives_two_rows(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    home = await set_up([vacuum])
    before = _manager(hass)
    await _poll(home)
    await _answered(before)
    script = WetDryScript(vacuum, freezer)
    begin = int(time.time())
    script.dry(40)
    cut = int(time.time())

    await _reload_core(hass, freezer, home)
    after = _manager(hass)
    assert after is not before
    assert (before.stopped, before.listening) == (True, False)
    assert vacuum.listeners == CORE_LISTENERS + 1
    [old] = after.store.rows()
    assert (old.start, old.end, old.end_unknown) == (begin, cut, True)
    assert (old.percent, old.drying) == (40, 5)

    # Nothing of the old run is told for the new one before the vacuum tells it.
    vacuum.silent = True
    resumed = int(time.time())
    vacuum.push({200: 1, 201: 10})
    assert after.session is not None
    assert (after.session.start, after.session.start_unknown) == (resumed, True)
    assert after.session.percent is None
    assert after.run_values == {}
    for percent in range(60, 101):
        script.tick(3)
        vacuum.push({247: percent})
    # As in the answer to our query, which this one keeps back.
    vacuum.push({235: 2})
    script.end_drying()
    [first, second] = after.store.rows()
    assert first == old
    assert (second.end_unknown, second.percent) == (False, 100)
    assert second.seconds == 41 * 3 + 3
    # A start of ours asks again, once.
    await until(lambda: len(vacuum.our_queries) == 2, "the query after the reload")


@pytest.mark.parametrize("other_account", [False, True])
async def test_our_listener_is_gone_before_core_closes_the_connection(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    make_roborock_entry: Any,
    monkeypatch: pytest.MonkeyPatch,
    other_account: bool,
) -> None:
    vacuum = SimulatedWetDry()
    home = await set_up([vacuum])
    if other_account:
        # We stay loaded while core sets the first account up again, so we attach, and
        # register our callback, before core has registered its own.
        make_roborock_entry([])
        await _reload_core(hass, freezer, home)
    vacuum.push({200: 1, 201: 1})

    called: list[str] = []
    left: list[int] = []
    close = DeviceManager.close
    schedule = hass.config_entries.async_schedule_reload

    async def note_and_close(manager: DeviceManager) -> None:
        left.append(vacuum.listeners)
        await close(manager)

    def close_called(manager: DeviceManager) -> Any:
        called.append("core")
        return note_and_close(manager)

    def reload_called(entry_id: str) -> None:
        called.append("ours")
        schedule(entry_id)

    monkeypatch.setattr(DeviceManager, "close", close_called)
    monkeypatch.setattr(hass.config_entries, "async_schedule_reload", reload_called)
    manager = _manager(hass)
    # Our reload has to wait for another change of our entry, so it comes too late.
    async with home.entry.setup_lock:
        assert await hass.config_entries.async_unload(home.core_entry.entry_id)
        assert not manager.listening
    await hass.async_block_till_done()
    assert called == (["core", "ours"] if other_account else ["ours", "core"])
    assert left == [CORE_LISTENERS]
    assert vacuum.listeners == 0
    assert manager.stopped
    [clean] = manager.store.rows()
    assert (clean.kind, clean.end) == (SessionKind.CLEAN, None)


async def test_our_unload_leaves_core_listening(
    hass: HomeAssistant, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    home = await set_up([vacuum])
    manager = _manager(hass)
    assert await hass.config_entries.async_unload(home.entry.entry_id)
    assert vacuum.listeners == CORE_LISTENERS
    vacuum.push({200: 1, 201: 1})
    await _poll(home)
    await hass.async_block_till_done()
    assert _core_status(hass, home) == "washing"
    assert (manager.phase, list(manager.store.rows())) == (None, [])
    assert vacuum.our_queries == []


async def test_after_its_sleep_a_poll_of_core_brings_the_state(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    home = await set_up([vacuum])
    manager = _manager(hass)
    await _poll(home)
    await _answered(manager)
    WetDryScript(vacuum, freezer).clean(60)
    vacuum.online(False)
    assert (manager.online, manager.phase) == (False, None)
    [clean] = manager.store.rows()
    assert clean.end_unknown
    await _poll_in_vain(hass, freezer, home, vacuum)
    await pass_time(hass, freezer, 900)
    # What it did meanwhile is lost, and we do not ask.
    vacuum.status.update({200: 0, 201: 3})
    vacuum.online(True)
    assert (manager.online, manager.phase) == (True, None)
    await _poll(home)
    assert manager.phase is Phase.DOCKED
    await hass.async_block_till_done()
    assert vacuum.our_queries == [[*F25_QUERY, SCHEDULE_DP]]


async def test_a_lost_connection_shows_by_the_entities_of_core(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    home = await set_up([vacuum])
    manager = _manager(hass)
    await _poll(home)
    await _answered(manager)
    await pass_time(hass, freezer, 600)
    WetDryScript(vacuum, freezer).clean(60)
    seen = int(time.time())
    vacuum.lose_cloud()
    # Core says nothing of a poll that failed right after a message.
    await _poll(home)
    assert manager.phase is Phase.CLEANING
    await pass_time(hass, freezer, 300)
    await _poll(home)
    await hass.async_block_till_done()
    assert _core_status(hass, home) == STATE_UNAVAILABLE
    assert manager.phase is None
    [clean] = manager.store.rows()
    assert (clean.end, clean.end_unknown) == (seen, True)
    assert vacuum.our_queries == [[*F25_QUERY, SCHEDULE_DP]]

    vacuum.find_cloud()
    await _poll(home)
    await until(lambda: len(vacuum.our_queries) == 2, "the query after the loss")
    assert manager.phase is Phase.CLEANING
    assert manager.session is not None
    assert manager.session.start_unknown


async def test_a_robot_and_a_wet_dry_vacuum_work_side_by_side(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum, robot = SimulatedWetDry(), SimulatedVacuum()
    home = await set_up([vacuum], robot=robot)
    [ours] = async_get_managers(hass)
    manager = _manager(hass)
    assert (ours.duid, manager.duid) == (robot.duid, vacuum.duid)
    await _poll(home)
    await _answered(manager)

    wet_dry = WetDryScript(vacuum, freezer)
    script = Script(hass, home.simulated_robot(hass), freezer)
    wet_dry.clean(40)
    await script.start([OFFICE], RoomSettings(fan_power=3, water_level=2, route=1))
    await script.enter(OFFICE)
    assert ours.live is not None
    assert ours.live.cleaning
    wet_dry.leave_cleaning()
    await script.room_done(OFFICE)
    wet_dry.self_clean(60)
    await script.finish()
    await script.dock()
    wet_dry.dry(10)
    assert ("get_clean_record", [script.record_id]) in robot.sent
    assert [row.kind for row in manager.store.rows()] == [
        SessionKind.CLEAN,
        SessionKind.SELF_CLEAN,
        SessionKind.DRYING,
    ]
    assert vacuum.our_queries == [[*F25_QUERY, SCHEDULE_DP]]

    await _reload_core(hass, freezer, home, devices=2)
    [ours] = async_get_managers(hass)
    assert (ours.duid, _manager(hass).listening) == (robot.duid, True)


async def test_a_wet_dry_vacuum_we_cannot_hear_leaves_the_robot_working(
    hass: HomeAssistant, set_up: SetUpWetDry
) -> None:
    vacuum, robot = SimulatedWetDry(), SimulatedVacuum()
    home = await set_up([vacuum], robot=robot)
    vacuum.mqtt_channel.inject_error(RoborockException("made-up-text"))
    assert await hass.config_entries.async_reload(home.entry.entry_id)
    await hass.async_block_till_done()
    assert home.entry.state is ConfigEntryState.LOADED
    assert not _manager(hass).listening
    [ours] = async_get_managers(hass)
    await _poll(home, robot.duid)
    assert ours.live is not None
    vacuum.mqtt_channel.clear_error()


async def test_an_unanswered_query_does_not_count_for_the_shared_connection(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum, robot = SimulatedWetDry(), SimulatedVacuum()
    home = await set_up([vacuum], robot=robot)
    restart = vacuum.mqtt_channel.restart
    assert robot.mqtt_channel.health_manager is vacuum.mqtt_channel.health_manager
    vacuum.silent = True
    # Two timeouts of core: the third in a row restarts the connection of them all.
    for _ in range(2):
        await _poll_in_vain(hass, freezer, home, vacuum)
    for asked in (1, 2, 3, 3):
        vacuum.push({209: 90})
        await until(lambda n=asked: len(vacuum.our_queries) >= n, "our query")
        await pass_time(hass, freezer, 600)
    assert vacuum.our_queries == [
        [*F25_QUERY, SCHEDULE_DP],
        F25_QUERY,
        F25_SHORT_QUERY,
    ]
    restart.assert_not_awaited()
    # Nor did ours start the count again.
    await _poll_in_vain(hass, freezer, home, vacuum)
    restart.assert_awaited_once()


async def test_a_vacuum_that_core_reaches_later_is_followed_then(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    first, late = SimulatedWetDry(), SimulatedWetDry(duid="sim-wet-dry-0002")
    late.mqtt_channel.inject_error(RoborockException("made-up-text"))
    home = await set_up([first], late=[late])
    assert [m.duid for m in async_get_wet_dry_managers(hass)] == [first.duid]
    late.mqtt_channel.clear_error()
    # The library tries again after 10 s.
    await pass_time(hass, freezer, 11)
    await wait_for_core(hass, home.core_entry, 2)
    await until(lambda: len(async_get_wet_dry_managers(hass)) == 2, "the second vacuum")
    late.push({200: 1, 201: 1})
    assert _manager(hass, late.duid).phase is Phase.CLEANING
    assert _manager(hass).phase is None


async def test_the_schedule_of_the_app_is_read_and_followed(
    hass: HomeAssistant, set_up: SetUpWetDry, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    vacuum = SimulatedWetDry()
    home = await set_up([vacuum])
    manager = _manager(hass)
    assert manager.schedule is None
    await _poll(home)
    await _answered(manager)
    await until(lambda: manager.schedule is not None, "the schedule")
    assert manager.schedule == WetDrySchedule(on=False)
    # Changed in the app: the vacuum tells it by itself.
    vacuum.push({SCHEDULE_DP: schedule_text("5 14 * * 1,2")})
    assert manager.schedule == WetDrySchedule(on=True, time=time_of(14, 5), days=(1, 2))
    vacuum.push({SCHEDULE_DP: schedule_text("30 7 2 1 *")})
    assert manager.schedule == WetDrySchedule(on=True, time=time_of(7, 30), date=(1, 2))
    vacuum.push({SCHEDULE_DP: schedule_text("30 7 2 1 *", on=False)})
    assert manager.schedule == WetDrySchedule(on=False)
    # Asked once, and nothing else was sent.
    assert vacuum.our_queries == [[*F25_QUERY, SCHEDULE_DP]]
    assert (vacuum.commands, vacuum.others) == ([], [])
    lines = [line for line in caplog.messages if line.startswith("Schedule of wet-dry")]
    short = short_id(DUID)
    assert lines == [
        f"Schedule of wet-dry vacuum {short}: {told}" for told in ("off", "on", "off")
    ]
