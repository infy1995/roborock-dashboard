"""The entities of a wet-dry vacuum: a finished drying and a missing self-clean.

On the simulated vacuum, with each state read from Home Assistant as an automation reads
it.
"""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any
from unittest.mock import Mock

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import (
    EVENT_STATE_CHANGED,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import (
    MockConfigEntry,
    async_capture_events,
    async_fire_time_changed,
)

from custom_components.roborock_dashboard.const import (
    DOMAIN,
    SIGNAL_WET_DRY_ADDED,
    WET_DRY_MANAGERS,
    WET_DRY_STORAGE_VERSION,
)
from custom_components.roborock_dashboard.entity import (
    async_add_wet_dry_entities,
    async_get_core_device,
)
from custom_components.roborock_dashboard.parsing.wet_dry_sessions import Session
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.wet_dry_manager import (
    WetDryManager,
    async_get_wet_dry_managers,
)
from tests.integration.test_setup import (
    _announce,
    _register_core_device,
    _setup_ours,
)
from tests.integration.test_wet_dry_source import push
from tests.sim.core import SetUpWetDry, SimulatedWetDryHome, until
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.wet_dry import (
    DUID,
    SCHEDULE_DP,
    SimulatedWetDry,
    WetDryScript,
    schedule_text,
)
from tests.wet_dry_helpers import wet_dry_coordinator

pytestmark = pytest.mark.timeout(30)

EVENT = "event.demo_wet_dry_vacuum_drying_finished"
SENSOR = "binary_sensor.demo_wet_dry_vacuum_needs_a_self_clean"
# A model whose modes nobody knows: it is never asked for anything.
BASIC = "roborock.wdv.made-up"

enabled = pytest.mark.usefixtures("entity_registry_enabled_by_default")


def _state(hass: HomeAssistant, entity_id: str) -> State:
    state = hass.states.get(entity_id)
    assert state is not None, entity_id
    return state


def _needs(hass: HomeAssistant) -> str:
    return _state(hass, SENSOR).state


def _manager(hass: HomeAssistant, duid: str = DUID) -> WetDryManager:
    return next(m for m in async_get_wet_dry_managers(hass) if m.duid == duid)


def _ours(hass: HomeAssistant, duid: str = DUID) -> dict[str, er.RegistryEntry]:
    """Our entities of a vacuum, by the key at the end of their unique id."""
    prefix = f"{DOMAIN}_{duid}_"
    return {
        entity.unique_id.removeprefix(prefix): entity
        for entity in er.async_get(hass).entities.values()
        if entity.platform == DOMAIN and entity.unique_id.startswith(prefix)
    }


class Told:
    """The changes of the event's state that the documented automation lets through."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._changes = async_capture_events(hass, EVENT_STATE_CHANGED)

    async def fired(self, hass: HomeAssistant) -> list[State]:
        await hass.async_block_till_done()
        found = []
        for change in self._changes:
            old, new = change.data["old_state"], change.data["new_state"]
            if change.data["entity_id"] != EVENT or old is None or new is None:
                continue
            if STATE_UNAVAILABLE not in (old.state, new.state) and (
                old.state != new.state
            ):
                found.append(new)
        return found


async def _start(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    vacuum: SimulatedWetDry | None = None,
) -> tuple[SimulatedWetDryHome, WetDryScript]:
    """A home whose vacuum stands on its dock and has told all it was asked for."""
    vacuum = vacuum or SimulatedWetDry()
    home = await set_up([vacuum])
    vacuum.push({201: 3})
    manager = _manager(hass)
    if not manager.features.basic:
        await until(lambda: manager.schedule is not None, "the answer to our query")
    return home, WetDryScript(vacuum, freezer)


def _rest(script: WetDryScript) -> None:
    """On the dock, with nothing to do."""
    script.vacuum.push({200: 0, 201: 3})
    script.tick(5)


def _clean(script: WetDryScript, seconds: int = 60) -> None:
    """A clean that ends on the dock, with nothing after it."""
    script.lift(5)
    script.clean(seconds)
    script.leave_cleaning()
    script.tick(5)
    _rest(script)


async def _restart(hass: HomeAssistant, home: SimulatedWetDryHome) -> None:
    assert await hass.config_entries.async_reload(home.entry.entry_id)
    await hass.async_block_till_done()


# Which entities there are.


async def test_both_are_off_by_default_and_on_the_device_of_core(
    hass: HomeAssistant, set_up: SetUpWetDry
) -> None:
    await set_up([SimulatedWetDry()])
    ours = _ours(hass)
    assert {key: entity.entity_id for key, entity in ours.items()} == {
        "drying_finished": EVENT,
        "needs_self_clean": SENSOR,
    }
    device = async_get_core_device(hass, DUID)
    assert device is not None
    for entity in ours.values():
        assert entity.disabled_by is er.RegistryEntryDisabler.INTEGRATION
        assert entity.device_id == device.id
        assert hass.states.get(entity.entity_id) is None


@enabled
async def test_their_names(hass: HomeAssistant, set_up: SetUpWetDry) -> None:
    await set_up([SimulatedWetDry()])
    names = {_state(hass, name).attributes["friendly_name"] for name in (EVENT, SENSOR)}
    assert names == {
        "Demo wet-dry vacuum Drying finished",
        "Demo wet-dry vacuum Needs a self-clean",
    }
    assert _state(hass, EVENT).attributes["event_types"] == ["finished"]


@enabled
async def test_a_model_without_known_modes_has_only_the_sensor(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry(model=BASIC)
    _, script = await _start(hass, freezer, set_up, vacuum)
    assert set(_ours(hass)) == {"needs_self_clean"}
    _clean(script)
    assert _needs(hass) == STATE_ON
    assert vacuum.our_queries == []


async def test_a_robot_keeps_its_entities_beside_a_wet_dry_vacuum(
    hass: HomeAssistant, set_up: SetUpWetDry
) -> None:
    robot = SimulatedVacuum()
    await set_up([SimulatedWetDry()], robot=robot)
    assert set(_ours(hass)) == {"drying_finished", "needs_self_clean"}
    # The four of every robot and the three settings of its dock.
    assert set(_ours(hass, robot.duid)) == {
        "clean_finished",
        "clean_timeline",
        "last_clean_event",
        "live_timeline_events",
        "dust_collection_switch",
        "smart_wash",
        "wash_towel_mode",
    }


async def test_a_vacuum_that_core_announces_later_gets_them_once(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    core = make_roborock_entry([])
    await _setup_ours(hass)
    vacuum = wet_dry_coordinator(DUID)
    for _ in range(2):
        _announce(hass, core, vacuum)
        await hass.async_block_till_done()
    # They wait for core's device, as they belong on it.
    assert _ours(hass) == {}
    _register_core_device(hass, core, DUID)
    await hass.async_block_till_done()
    ours = _ours(hass)
    assert set(ours) == {"drying_finished", "needs_self_clean"}
    async_dispatcher_send(hass, SIGNAL_WET_DRY_ADDED, _manager(hass))
    await hass.async_block_till_done()
    assert _ours(hass) == ours


async def test_each_entry_takes_only_its_own_vacuums(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    core = make_roborock_entry([wet_dry_coordinator("first")])
    _register_core_device(hass, core, "first")
    _register_core_device(hass, core, "second")
    await _setup_ours(hass)
    other = MockConfigEntry(domain=DOMAIN)
    other.add_to_hass(hass)
    [first] = async_get_wet_dry_managers(hass)
    second = WetDryManager(hass, other, wet_dry_coordinator("second"))
    hass.data[WET_DRY_MANAGERS][other.entry_id] = []
    taken: list[str] = []

    def factory(manager: WetDryManager, _device: object) -> list[Any]:
        taken.append(manager.duid)
        return []

    async_add_wet_dry_entities(hass, other, Mock(), factory)
    assert taken == []
    for manager in (first, second, second):
        async_dispatcher_send(hass, SIGNAL_WET_DRY_ADDED, manager)
    await hass.async_block_till_done()
    assert taken == ["second"]


@enabled
async def test_a_home_with_only_a_wet_dry_vacuum_unloads(
    hass: HomeAssistant, make_roborock_entry: Any
) -> None:
    vacuum = wet_dry_coordinator(DUID)
    core = make_roborock_entry([vacuum])
    _register_core_device(hass, core, DUID)
    entry = await _setup_ours(hass)
    assert entry.runtime_data == []
    ids = {key: entity.entity_id for key, entity in _ours(hass).items()}
    vacuum.channel.notify_subscribers(push({201: 1}))
    assert {key: _state(hass, name).state for key, name in ids.items()} == {
        "drying_finished": STATE_UNKNOWN,
        "needs_self_clean": STATE_OFF,
    }
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert {_state(hass, name).state for name in ids.values()} == {STATE_UNAVAILABLE}


# The sensor.


@enabled
async def test_the_sensor_through_a_day(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    home, script = await _start(hass, freezer, set_up)
    # Nothing was recorded since the start.
    assert _needs(hass) == STATE_UNKNOWN

    script.lift(5)
    assert _needs(hass) == STATE_UNKNOWN
    script.clean(60)
    assert _needs(hass) == STATE_OFF
    # Paused, asleep in the pause, and awake again.
    script.leave_cleaning()
    assert _needs(hass) == STATE_OFF
    script.tick(300)
    script.vacuum.online(False)
    assert _needs(hass) == STATE_OFF
    script.vacuum.online(True)
    script.leave_cleaning()
    assert _needs(hass) == STATE_OFF
    # Docked: at once, not after the three minutes of the card.
    _rest(script)
    assert _needs(hass) == STATE_ON
    # A lift, a sleep off the dock and a short clean take nothing back.
    script.lift(5)
    assert _needs(hass) == STATE_ON
    script.vacuum.online(False)
    assert _needs(hass) == STATE_ON
    script.vacuum.online(True)
    _clean(script, seconds=10)
    assert _needs(hass) == STATE_ON

    script.self_clean(60)
    assert _needs(hass) == STATE_OFF
    script.vacuum.push({200: 2, 201: 13})
    assert _needs(hass) == STATE_OFF
    # Stopped before its end.
    _rest(script)
    assert _needs(hass) == STATE_OFF
    script.dry(10)
    script.end_drying()
    assert _needs(hass) == STATE_OFF

    _clean(script)
    assert _needs(hass) == STATE_ON
    await _restart(hass, home)
    assert _needs(hass) == STATE_UNKNOWN
    script.vacuum.push({201: 3})
    assert _needs(hass) == STATE_UNKNOWN
    # A self-clean after the gap.
    script.self_clean(60)
    assert _needs(hass) == STATE_OFF
    _rest(script)
    assert _needs(hass) == STATE_OFF
    await _restart(hass, home)
    script.vacuum.push({201: 3})
    # There may have been a clean meanwhile.
    assert _needs(hass) == STATE_UNKNOWN
    _clean(script)
    assert _needs(hass) == STATE_ON


@enabled
async def test_neither_a_short_clean_nor_a_drying_alone_tells_the_need(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    home, script = await _start(hass, freezer, set_up)
    _clean(script)
    script.self_clean(60)
    _rest(script)
    # A short clean after a self-clean asks for none.
    _clean(script, seconds=10)
    assert _needs(hass) == STATE_OFF
    await _restart(hass, home)
    script.vacuum.push({201: 3})
    # Started by hand, perhaps after a clean that was missed.
    script.dry(10)
    script.end_drying()
    assert _needs(hass) == STATE_UNKNOWN


@enabled
async def test_nothing_is_known_without_a_readable_file(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_storage: dict[str, Any],
) -> None:
    key = f"{DOMAIN}.wet_dry_sessions.{vacuum_hash(DUID)}"
    # Of a newer version of the integration: no session is stored.
    newer = WET_DRY_STORAGE_VERSION + 1
    hass_storage[key] = {"version": newer, "key": key, "data": {"rows": []}}
    _, script = await _start(hass, freezer, set_up)
    assert not _manager(hass).store.readable
    _clean(script)
    assert _needs(hass) == STATE_UNKNOWN
    script.vacuum.push({200: 2, 201: 13})
    assert _needs(hass) == STATE_UNKNOWN
    _rest(script)
    assert _needs(hass) == STATE_UNKNOWN


@enabled
async def test_a_message_without_news_writes_no_state(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    _, script = await _start(hass, freezer, set_up)
    _clean(script)
    # Also a state that is written again as it was moves this time.
    written = [_state(hass, entity).last_reported for entity in (SENSOR, EVENT)]
    script.tick(20)
    script.vacuum.push({209: 90})
    assert [_state(hass, entity).last_reported for entity in (SENSOR, EVENT)] == written


@enabled
async def test_an_offline_notice_on_the_dock_is_a_gap(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    _, script = await _start(hass, freezer, set_up)
    _clean(script)
    assert _needs(hass) == STATE_ON
    script.vacuum.online(False)
    assert _needs(hass) == STATE_UNKNOWN
    script.vacuum.online(True)
    # A self-clean first seen paused, which is not recorded.
    script.vacuum.push({200: 2, 201: 13})
    assert _needs(hass) == STATE_OFF
    _rest(script)
    assert _needs(hass) == STATE_OFF


@enabled
async def test_a_lost_connection_makes_both_unavailable_and_the_need_unknown(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    _, script = await _start(hass, freezer, set_up)
    _clean(script)
    assert _needs(hass) == STATE_ON
    script.vacuum.lose_cloud()
    _manager(hass).look()
    assert _needs(hass) == STATE_UNAVAILABLE
    assert _state(hass, EVENT).state == STATE_UNAVAILABLE
    script.vacuum.find_cloud()
    script.vacuum.push({201: 3})
    assert _needs(hass) == STATE_UNKNOWN
    assert _state(hass, EVENT).state == STATE_UNKNOWN


@enabled
async def test_the_sensor_tells_whether_the_schedule_is_on(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    vacuum.status[SCHEDULE_DP] = schedule_text()
    _, script = await _start(hass, freezer, set_up, vacuum)
    _clean(script)

    def schedule_on() -> object:
        assert _needs(hass) == STATE_ON
        return _state(hass, SENSOR).attributes["schedule_on"]

    assert schedule_on() is True
    vacuum.push({SCHEDULE_DP: schedule_text(on=False)})
    assert schedule_on() is False
    vacuum.push({SCHEDULE_DP: "made up"})
    assert schedule_on() is None
    # One that runs once is on until its time, as on the card.
    soon = dt_util.now() + timedelta(minutes=5)
    once = f"{soon.minute} {soon.hour} {soon.day} {soon.month} *"
    vacuum.push({SCHEDULE_DP: schedule_text(once)})
    assert schedule_on() is True
    script.tick(360)
    vacuum.push({201: 3})
    assert schedule_on() is False


# The event.


@enabled
async def test_the_event_of_a_complete_drying(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    home, script = await _start(hass, freezer, set_up)
    assert _state(hass, EVENT).state == STATE_UNKNOWN
    told = Told(hass)
    _clean(script)
    script.self_clean(60)
    start = dt_util.utcnow()
    script.dry()
    assert await told.fired(hass) == []
    script.end_drying()
    end = dt_util.utcnow()
    [event] = await told.fired(hass)
    keys = ("event_type", "start", "end", "duration_s")
    assert {key: event.attributes[key] for key in keys} == {
        "event_type": "finished",
        "start": start.replace(microsecond=0).isoformat(),
        "end": end.replace(microsecond=0).isoformat(),
        "duration_s": 303,
    }
    # What follows tells nothing new, and a restart brings the last one back.
    _clean(script)
    await _restart(hass, home)
    script.vacuum.push({201: 3})
    assert await told.fired(hass) == [event]
    assert _state(hass, EVENT).state == event.state


@enabled
async def test_a_drying_whose_start_was_missed_fires_once(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    home, script = await _start(hass, freezer, set_up)
    told = Told(hass)
    script.dry(50)
    await _restart(hass, home)
    script.vacuum.push({201: 10})
    # The answer to our query, which may hold it, is not waited for.
    script.vacuum.push({235: 2})
    script.tick(150)
    script.vacuum.push({247: 100})
    assert await told.fired(hass) == []
    script.end_drying()
    [event] = await told.fired(hass)
    assert event.attributes["event_type"] == "finished"
    assert event.attributes["start"] is None
    assert event.attributes["duration_s"] is None
    assert event.attributes["end"] is not None


@enabled
@pytest.mark.parametrize(
    ("percent", "end", "why"),
    [
        pytest.param(99, "docked", "it stopped before its end", id="99 percent"),
        pytest.param(100, "offline", "its end was not seen", id="offline"),
        # The entity is gone as the integration ends the drying.
        pytest.param(100, "restart", None, id="a restart"),
        pytest.param(None, "docked", "no percent was told", id="no percent"),
    ],
)
async def test_no_event_of_any_other_drying(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    caplog: pytest.LogCaptureFixture,
    percent: int | None,
    end: str,
    why: str | None,
) -> None:
    vacuum = SimulatedWetDry()
    if percent is None:
        # It tells the time left instead.
        vacuum.status[235] = 1
    home, script = await _start(hass, freezer, set_up, vacuum)
    told = Told(hass)
    script.dry(percent or 0)
    if end == "offline":
        vacuum.online(False)
        vacuum.online(True)
    elif end == "restart":
        await _restart(hass, home)
    _rest(script)
    assert await told.fired(hass) == []
    lines = [m for m in caplog.messages if m.startswith("Drying finished of ")]
    assert lines == ([] if why is None else [f"Drying finished of ...0001: {why}"])


# What they do not do.


@enabled
async def test_they_ask_nothing_and_have_no_timer(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    _, script = await _start(hass, freezer, set_up)
    _clean(script)
    script.self_clean(60)
    script.dry()
    script.end_drying()
    _clean(script)
    await hass.async_block_till_done()
    vacuum = script.vacuum
    assert len(vacuum.our_queries) == 1
    before = (_state(hass, EVENT), _state(hass, SENSOR))
    asked = list(vacuum.queries)
    for _ in range(12):
        freezer.tick(timedelta(minutes=5))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
    assert (_state(hass, EVENT), _state(hass, SENSOR)) == before
    assert vacuum.queries == asked
    assert vacuum.commands == []


@enabled
async def test_a_listener_that_raises_reaches_nobody_else(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _, script = await _start(hass, freezer, set_up)
    manager = _manager(hass)
    told = Told(hass)
    heard: list[Session] = []

    def fail(_session: Session) -> None:
        raise ValueError("made-up-secret")

    # Before the one of the entity; the other one comes after it.
    manager._session_listeners.insert(0, fail)
    remove = manager.add_session_listener(heard.append)
    script.dry()
    # A session that began is not told.
    assert heard == []
    script.end_drying()
    assert len(await told.fired(hass)) == 1
    assert heard == list(manager.store.rows())
    assert len(heard) == 1
    assert "made-up-secret" not in caplog.text
    assert "A listener of wet-dry vacuum ...0001 failed: ValueError" in caplog.text
    remove()
    remove()
    script.dry()
    script.end_drying()
    assert len(heard) == 1


@enabled
async def test_the_log_tells_a_change_once(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _, script = await _start(hass, freezer, set_up)
    caplog.clear()
    _clean(script)
    script.vacuum.push({201: 3})
    script.self_clean(60)
    script.dry()
    script.end_drying()
    lines = [
        record.getMessage()
        for record in caplog.records
        if record.levelno == logging.DEBUG
        and record.getMessage().startswith(("Needs a self-clean", "Drying finished"))
    ]
    assert lines == [
        "Needs a self-clean of ...0001: no",
        "Needs a self-clean of ...0001: yes",
        "Needs a self-clean of ...0001: no",
        "Drying finished of ...0001: fired",
    ]
