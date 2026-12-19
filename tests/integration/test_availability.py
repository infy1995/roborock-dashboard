"""The entities follow the availability of their vacuum in Home Assistant."""

import asyncio
import logging
from dataclasses import replace
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.const import EVENT_STATE_CHANGED, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant, State
from pytest_homeassistant.common import async_capture_events
from roborock import RoborockStateCode

from custom_components.roborock_dashboard.const import LIVE_TAIL_MAX_SECONDS
from custom_components.roborock_dashboard.history_entry import HistoryEntry
from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    CleanTimeline,
    CleanTimelineEventType,
)
from custom_components.roborock_dashboard.source import LIVE_COMMAND
from tests.entity_helpers import entity_id, manager_of, setup_ours
from tests.integration.test_setup import _coordinator
from tests.live_helpers import ACTIVE, IDLE, room_event, set_update_success
from tests.timeline_helpers import BASE, page

# The count sensor is disabled by default; these tests read its state.
pytestmark = pytest.mark.usefixtures("entity_registry_enabled_by_default")

PACKAGE = "custom_components.roborock_dashboard"
DUID = "duid-avail-1234"
ENTITIES = (
    ("event", "clean_timeline"),
    ("event", "clean_finished"),
    ("sensor", "last_clean_event"),
    ("sensor", "live_timeline_events"),
)
UNAVAILABLE_LINE = "Vacuum ...1234 unavailable: entities unavailable, live reads paused"
AVAILABLE_LINE = (
    "Vacuum ...1234 available again: entities available, live reads resumed"
)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


async def _setup(hass: HomeAssistant, make_roborock_entry, ok: Any = True):
    core = _coordinator(DUID)
    core.last_update_success = ok
    make_roborock_entry([core])
    entry = await setup_ours(hass)
    return core, manager_of(entry, DUID)


def _states(hass: HomeAssistant) -> dict[str, State]:
    return {
        key: hass.states.get(entity_id(hass, domain, DUID, key))
        for domain, key in ENTITIES
    }


def _record(record_id: int) -> HistoryEntry:
    return HistoryEntry(record_id, CleanRecordDetail(begin=record_id, complete=1))


async def _flip(hass: HomeAssistant, core: Any, ok: bool) -> None:
    set_update_success(core, ok)
    await hass.async_block_till_done()


async def _give_values(hass: HomeAssistant, manager: Any) -> None:
    """Give every entity a state of its own."""
    event = room_event(CleanTimelineEventType.segment_enter, 7, BASE)
    manager.live = replace(
        manager.live,
        timeline=CleanTimeline(BASE, [event]),
        last_event=event,
        room_id=7,
    )
    manager._notify((event,))
    manager.history._notify((_record(BASE),), False)
    await hass.async_block_till_done()


async def test_entities_go_unavailable_and_back_with_their_values(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core, manager = await _setup(hass, make_roborock_entry)
    await _give_values(hass, manager)
    before = _states(hass)
    assert STATE_UNAVAILABLE not in {s.state for s in before.values()}
    assert before["live_timeline_events"].state == "1"

    await _flip(hass, core, False)
    assert {s.state for s in _states(hass).values()} == {STATE_UNAVAILABLE}

    await _flip(hass, core, True)
    after = _states(hass)
    for key, state in before.items():
        assert (after[key].state, after[key].attributes) == (
            state.state,
            state.attributes,
        ), key
    assert caplog.messages.count(UNAVAILABLE_LINE) == 1
    assert caplog.messages.count(AVAILABLE_LINE) == 1
    assert DUID not in caplog.text


async def test_an_entity_added_while_unavailable_is_unavailable(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core, _ = await _setup(hass, make_roborock_entry, ok=False)
    assert {s.state for s in _states(hass).values()} == {STATE_UNAVAILABLE}
    assert caplog.messages.count(UNAVAILABLE_LINE) == 1

    await _flip(hass, core, True)
    assert STATE_UNAVAILABLE not in {s.state for s in _states(hass).values()}
    assert caplog.messages.count(AVAILABLE_LINE) == 1


async def test_one_line_each_way_however_many_updates(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core, _ = await _setup(hass, make_roborock_entry)
    for _ in range(10):
        await _flip(hass, core, False)
        # Listeners that are called again while it lasts change nothing.
        core.poll()
        await hass.async_block_till_done()
    assert caplog.messages.count(UNAVAILABLE_LINE) == 1
    for _ in range(3):
        await _flip(hass, core, True)  # every success calls the listeners
    assert caplog.messages.count(AVAILABLE_LINE) == 1
    assert caplog.messages.count(UNAVAILABLE_LINE) == 1


async def test_nothing_is_asked_of_the_robot_while_unavailable(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core, manager = await _setup(hass, make_roborock_entry)
    send = core.properties_api.command.send
    await _flip(hass, core, False)
    core.poll(**ACTIVE)  # a clean starts: a live read would be due
    await hass.async_block_till_done()
    await manager.async_refresh_live(force=True)  # also a forced one is refused
    core.poll(**IDLE)
    await hass.async_block_till_done(wait_background_tasks=True)
    send.assert_not_awaited()
    assert manager.job_in_flight is None

    core.poll(**ACTIVE)
    await _flip(hass, core, True)  # back during the clean: reads resume
    await hass.async_block_till_done(wait_background_tasks=True)
    send.assert_awaited()


class _Robot:
    """Answers the live timeline with ``count`` steps, once ``gate`` is open."""

    def __init__(self, core: Any, count: int) -> None:
        self.count = count
        self.reads = 0
        self.gate = asyncio.Event()
        self.gate.set()
        core.properties_api.command.send.side_effect = self.send

    async def send(self, command: str, params: Any = None) -> Any:
        if command != LIVE_COMMAND:
            return {}
        self.reads += 1
        await self.gate.wait()
        start = params["from"]
        return page(start, max(self.count - start, 0))


async def test_a_read_in_flight_when_the_vacuum_goes_comes_again_on_return(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core, _ = await _setup(hass, make_roborock_entry)
    robot = _Robot(core, 2)
    target = entity_id(hass, "event", DUID, "clean_timeline")
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)
    robot.gate.clear()
    core.poll(**ACTIVE)
    await hass.async_block_till_done()
    assert robot.reads == 1  # in flight
    await _flip(hass, core, False)
    robot.gate.set()  # the answer comes while the vacuum is unavailable
    await hass.async_block_till_done(wait_background_tasks=True)
    assert "Live timeline read of ...1234 abandoned: vacuum unavailable" in (
        caplog.messages
    )

    await _flip(hass, core, True)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert robot.reads == 2  # asked again at once
    states = [c.data["new_state"] for c in changes if c.data["entity_id"] == target]
    fired = [s for s in states if s.attributes.get("event_type") is not None]
    # Both steps fire once, after the return, and the sensors agree.
    assert len(fired) == 2
    assert STATE_UNAVAILABLE not in {s.state for s in fired}
    assert states.index(fired[0]) > [s.state for s in states].index(STATE_UNAVAILABLE)
    assert _states(hass)["live_timeline_events"].state == "2"


async def test_a_state_read_in_flight_when_the_vacuum_goes_stays_due(
    hass: HomeAssistant,
    make_roborock_entry,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
) -> None:
    core, manager = await _setup(hass, make_roborock_entry)
    robot = _Robot(core, 2)
    core.poll(**ACTIVE)
    await hass.async_block_till_done(wait_background_tasks=True)
    reads = robot.reads
    clock.now += 1
    robot.gate.clear()
    core.poll(**{**ACTIVE, "state": RoborockStateCode.washing_the_mop})
    await hass.async_block_till_done()
    assert robot.reads == reads + 1  # the state read, in flight
    await _flip(hass, core, False)
    robot.gate.set()
    await hass.async_block_till_done(wait_background_tasks=True)
    assert (
        "Live timeline read of ...1234 abandoned: vacuum unavailable "
        "(the state read stays due)"
    ) in caplog.messages
    assert manager._state_read_pending is True

    await _flip(hass, core, True)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert robot.reads == reads + 2
    assert manager._state_read_pending is False


async def test_a_closing_read_in_flight_when_the_vacuum_goes_is_made_again(
    hass: HomeAssistant,
    make_roborock_entry,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
) -> None:
    core, _ = await _setup(hass, make_roborock_entry)
    robot = _Robot(core, 2)
    core.poll(**ACTIVE)
    core.poll(**IDLE)  # the clean ends: its tail begins
    await hass.async_block_till_done(wait_background_tasks=True)
    clock.now += LIVE_TAIL_MAX_SECONDS + 1
    robot.gate.clear()
    core.poll()  # the tail ends with the closing read
    await hass.async_block_till_done()
    reads = robot.reads
    await _flip(hass, core, False)
    robot.gate.set()
    await hass.async_block_till_done(wait_background_tasks=True)
    assert (
        "Live timeline read of ...1234 abandoned: vacuum unavailable "
        "(the closing read stays due)"
    ) in caplog.messages

    await _flip(hass, core, True)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert robot.reads == reads + 1
    await _flip(hass, core, True)  # once only
    await hass.async_block_till_done(wait_background_tasks=True)
    assert robot.reads == reads + 1


async def test_only_a_failed_update_makes_the_entities_unavailable(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    # As for the history's gate: a value that is not False is no failure.
    _, manager = await _setup(hass, make_roborock_entry, ok=None)
    assert manager.core_available
    assert STATE_UNAVAILABLE not in {s.state for s in _states(hass).values()}


async def test_a_record_that_arrives_while_unavailable_fires_when_back(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core, manager = await _setup(hass, make_roborock_entry)
    target = entity_id(hass, "event", DUID, "clean_finished")
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)
    await _flip(hass, core, False)
    # As a history request already in flight when the vacuum went would.
    manager.history._notify((_record(BASE + 10), _record(BASE)), False)
    await hass.async_block_till_done()
    states = [c.data["new_state"] for c in changes if c.data["entity_id"] == target]
    assert [s.state for s in states] == [STATE_UNAVAILABLE]
    assert hass.states.get(target).state == STATE_UNAVAILABLE

    await _flip(hass, core, True)
    states = [c.data["new_state"] for c in changes if c.data["entity_id"] == target]
    # Back first with the last event (none here), then both fired in the order
    # their cleans began: an automation that skips the change from unavailable
    # still sees each of them.
    assert [s.state for s in states[:2]] == [STATE_UNAVAILABLE, STATE_UNKNOWN]
    assert [s.attributes.get("record_id") for s in states] == [
        None,
        None,
        BASE,
        BASE + 10,
    ]
    assert STATE_UNAVAILABLE not in {s.state for s in states[1:]}
    assert (
        f"Clean finished of ...1234: record {BASE} held until the vacuum is available"
        in caplog.messages
    )
    # Fired once only, not again on the next flip.
    await _flip(hass, core, False)
    await _flip(hass, core, True)
    states = [c.data["new_state"] for c in changes if c.data["entity_id"] == target]
    assert [s.attributes.get("record_id") for s in states][-1] == BASE + 10
    assert [s.attributes.get("record_id") for s in states].count(BASE) == 1


async def test_a_failing_availability_listener_does_not_stop_the_others(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core, manager = await _setup(hass, make_roborock_entry)
    heard: list[bool] = []

    def failing(available: bool) -> None:
        raise RuntimeError

    remove = manager.add_availability_listener(failing)
    manager.add_availability_listener(heard.append)
    await _flip(hass, core, False)
    assert heard == [False]
    assert "An availability listener failed" in caplog.text
    remove()
    remove()  # a second removal changes nothing
    await _flip(hass, core, True)
    assert heard == [False, True]
    assert caplog.text.count("An availability listener failed") == 1


async def test_the_closing_read_of_a_clean_that_ended_meanwhile_waits(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core, _ = await _setup(hass, make_roborock_entry)
    send = core.properties_api.command.send
    core.poll(**ACTIVE)
    await hass.async_block_till_done(wait_background_tasks=True)
    send.assert_awaited()  # the live read of the clean
    send.reset_mock()
    # The update that fails is the one that shows the clean ended.
    for name, value in IDLE.items():
        setattr(core.properties_api.status, name, value)
    await _flip(hass, core, False)
    await hass.async_block_till_done(wait_background_tasks=True)
    send.assert_not_awaited()
    # Back at once: the closing read is still due, throttle or not.
    await _flip(hass, core, True)
    await hass.async_block_till_done(wait_background_tasks=True)
    send.assert_awaited()
    assert {c.args[0] for c in send.await_args_list} == {LIVE_COMMAND}


class _Unfireable(HistoryEntry):
    def summary(self) -> dict[str, object]:
        raise RuntimeError


async def test_a_held_record_that_fails_does_not_stop_the_others(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core, manager = await _setup(hass, make_roborock_entry)
    target = entity_id(hass, "event", DUID, "clean_finished")
    await _flip(hass, core, False)
    broken = _Unfireable(BASE, CleanRecordDetail(begin=BASE, complete=1))
    manager.history._notify((broken, _record(BASE + 10)), False)
    await hass.async_block_till_done()
    await _flip(hass, core, True)
    assert hass.states.get(target).attributes["record_id"] == BASE + 10
    assert (
        f"Clean finished of ...1234: held record {BASE} not fired: RuntimeError"
        in caplog.messages
    )


async def test_a_read_that_already_finished_is_not_abandoned(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    _, manager = await _setup(hass, make_roborock_entry)
    # Its body ended; its done callback has not run yet.
    done: asyncio.Future[None] = hass.loop.create_future()
    done.set_result(None)
    manager._task = done
    manager._last_refresh = 1.0
    manager._refresh_final = True
    manager._abandon_live_read()
    assert manager._task is done
    assert manager._last_refresh == 1.0
    assert not manager._activity.final_pending
    assert "abandoned" not in caplog.text
    manager._task = None


async def test_a_silent_failure_neither_holds_a_record_nor_writes_unavailable(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    """A failed refresh that overlapped a device push calls no listener.

    Core's coordinator then reads as failed while its entities, and ours, still
    show the vacuum as available, until the next update calls the listeners.
    """
    core, manager = await _setup(hass, make_roborock_entry)
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)
    core.last_update_success = False  # no listener is called
    # A record of a request in flight, and the steps of a read in flight.
    manager.history._notify((_record(BASE),), False)
    manager._notify((room_event(CleanTimelineEventType.segment_enter, 7, BASE),))
    await hass.async_block_till_done()
    assert not manager.core_available  # no live read starts meanwhile
    set_update_success(core, True)  # the next success calls the listeners
    await hass.async_block_till_done()

    assert STATE_UNAVAILABLE not in {c.data["new_state"].state for c in changes}
    states = _states(hass)
    assert states["clean_finished"].attributes["record_id"] == BASE
    assert states["clean_timeline"].attributes["event_type"] == "segment_enter"
    assert STATE_UNAVAILABLE not in {s.state for s in states.values()}
