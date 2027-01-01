"""A room or zone start of ours, watched from the robot's next state.

The control's read-back still shows the robot on its dock; the clean begins at
the robot's first new state (its preparation, such as attaching the mop), so
that the preparation is read, and lasts until core or a cleaning state shows it.
A watch that is dropped takes back what was shown before.
"""

import logging
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

import pytest
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard.activity import CleanActivity
from custom_components.roborock_dashboard.const import (
    DOCK_MAP_DELAY_SECONDS,
    START_WATCH_SECONDS,
)
from custom_components.roborock_dashboard.const import (
    LIVE_INTERVAL_SECONDS as INTERVAL,
)
from custom_components.roborock_dashboard.live import HandledEvents
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEventType,
)
from tests.integration.test_manager_live import (
    END,
    PACKAGE,
    clock,  # noqa: F401 - a fixture used by name
    dock,
    end_of_clean,
    make_live_manager,
    poll_after,
    record_all,
    settle,
)
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_timeline,
    timeline_event,
)
from tests.timeline_helpers import BASE

DONE = RoborockInCleaning.complete
OTHER = BASE + 900
NUMBERS = {"clean_area": 23_000_000, "clean_time": 1200}
# The robot's preparation before it leaves the dock (seen live on a Saros: 33,
# then 23), and its first cleaning state, pushed before core's poll.
ATTACHING = dock(RoborockStateCode.attaching_the_mop)
WASHING = dock(RoborockStateCode.washing_the_mop)
PUSHED = dock(RoborockStateCode.segment_cleaning)
CONFIRMED = {
    "in_cleaning": RoborockInCleaning.segment_clean_not_complete,
    "state": RoborockStateCode.segment_cleaning,
}
STOPS = (
    RoborockStateCode.idle,
    RoborockStateCode.charging,
    RoborockStateCode.charging_complete,
    RoborockStateCode.error,
)
PREPARING = (
    RoborockStateCode.attaching_the_mop,
    RoborockStateCode.washing_the_mop,
    RoborockStateCode.going_to_wash_the_mop,
    RoborockStateCode.paused,
)

WATCHED = (
    "Clean of ...1234: start sent by a control; watched from the robot's next state"
)
BEGUN = "Clean of ...1234 begun from our start: {}"
GOES_ON = "Clean of ...1234 from our start goes on: {}"
FORGOTTEN = (
    "Clean of ...1234: our start not watched any more: "
    f"no new state within {START_WATCH_SECONDS} s"
)
DROPPED = "Clean of ...1234 from our start dropped: {}; previous steps restored"
BOUND = f"not seen within {START_WATCH_SECONDS} s"
SHOWN = "Clean of ...1234: start sent by a control; the clean already shows"
IGNORED = "Timeline of ...1234 is still the one from before this clean; ignored"
RESTORED_KEPT = (
    "Timeline of ...1234 is not the one restored after the dropped start; ignored"
)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


def logged(caplog: pytest.LogCaptureFixture, start: str) -> list[str]:
    return [m for m in caplog.messages if m.startswith(start)]


def status(state: Any, in_cleaning: Any = DONE) -> SimpleNamespace:
    return SimpleNamespace(state=state, in_cleaning=in_cleaning)


CHARGING = status(RoborockStateCode.charging)


def started(at: float = 0.0) -> CleanActivity:
    """An activity of a robot on its dock whose start of ours went through."""
    activity = CleanActivity()
    activity.observe(CHARGING, at)
    activity.start_requested(at)
    return activity


# --- the activity on its own ------------------------------------------------


def test_the_read_back_on_the_dock_begins_nothing() -> None:
    activity = started()
    assert not activity.observe(CHARGING, 1.0)
    assert not activity.unconfirmed
    assert activity.start_change is None
    assert activity.start_pending(1.0)


@pytest.mark.parametrize("state", PREPARING, ids=lambda s: s.name)
def test_the_first_new_state_begins_an_unconfirmed_clean(
    state: RoborockStateCode,
) -> None:
    activity = started()
    assert activity.observe(status(state), 2.0)
    assert activity.unconfirmed
    assert activity.watching
    assert activity.start_change == ("begun", state.name)
    # The same state again: it goes on, with nothing new to tell.
    assert activity.observe(status(state), 3.0)
    assert activity.start_change is None


@pytest.mark.parametrize(
    "value",
    [
        *(status(state) for state in STOPS),
        # Somebody drives it, or it patrols: that is no clean of ours.
        status(RoborockStateCode.patrol),
        status(RoborockStateCode.manual_mode),
        status(RoborockStateCode.remote_control_active),
        status(RoborockStateCode.unknown),
        status(RoborockStateCode.dancing_mode),
        status(RoborockStateCode.sorting_items),
        status(RoborockStateCode.remote_control_to_pick_up),
        status(RoborockStateCode.retracting_the_arm),
        status(None),
        status(RoborockStateCode.attaching_the_mop, None),
    ],
    ids=str,
)
def test_no_new_state_of_a_preparation_begins_nothing(value: Any) -> None:
    activity = started()
    assert not activity.observe(value, 2.0)
    assert not activity.unconfirmed
    assert activity.start_pending(2.0)


@pytest.mark.parametrize(
    ("value", "reason"),
    [
        *((status(state), state.name) for state in STOPS),
        (status(RoborockStateCode.attaching_the_mop, None), "attaching_the_mop"),
        (status(None, None), "no state"),
    ],
)
def test_a_stop_in_the_preparation_drops_the_watch(value: Any, reason: str) -> None:
    activity = started()
    activity.observe(status(RoborockStateCode.attaching_the_mop), 2.0)
    assert not activity.observe(value, 3.0)
    assert activity.dropped_start == reason
    assert not activity.unconfirmed
    assert not activity.start_pending(3.0)
    # Nothing is left to watch: a new state begins nothing.
    assert not activity.observe(status(RoborockStateCode.attaching_the_mop), 4.0)


def test_a_preparation_lasts_at_most_the_bound_from_the_start() -> None:
    assert START_WATCH_SECONDS == 120
    attaching = status(RoborockStateCode.attaching_the_mop)
    activity = started(10.0)
    activity.observe(attaching, 12.0)
    assert activity.observe(attaching, 10.0 + START_WATCH_SECONDS - 1)
    assert activity.dropped_start is None
    assert not activity.observe(attaching, 10.0 + START_WATCH_SECONDS)
    assert activity.dropped_start == BOUND


def test_a_start_that_never_began_is_forgotten_at_the_bound() -> None:
    activity = started(10.0)
    assert activity.start_pending(10.0 + START_WATCH_SECONDS - 1)
    # Between core's updates the bound counts too, without a timer.
    assert not activity.start_pending(10.0 + START_WATCH_SECONDS)
    assert not activity.observe(CHARGING, 10.0 + START_WATCH_SECONDS)
    assert activity.start_change == (
        "forgotten",
        f"no new state within {START_WATCH_SECONDS} s",
    )
    assert activity.dropped_start is None
    # Forgotten: a later new state is no start of ours.
    assert not activity.observe(status(RoborockStateCode.attaching_the_mop), 200.0)


@pytest.mark.parametrize("begun", [True, False])
def test_core_takes_the_start(begun: bool) -> None:
    activity = started()
    if begun:
        activity.observe(status(RoborockStateCode.attaching_the_mop), 2.0)
    open_clean = status(RoborockStateCode.segment_cleaning, CONFIRMED["in_cleaning"])
    assert activity.observe(open_clean, 3.0)
    assert not activity.unconfirmed
    assert activity.start_change == ("taken", "core reports it")
    assert not activity.start_pending(3.0)
    # Past the bound core's clean goes on.
    assert activity.observe(open_clean, 3.0 + START_WATCH_SECONDS)


def test_a_cleaning_state_takes_the_start_as_a_clean_seen_from_the_state() -> None:
    activity = started()
    activity.observe(status(RoborockStateCode.attaching_the_mop), 2.0)
    assert activity.observe(status(RoborockStateCode.segment_cleaning), 3.0)
    assert activity.unconfirmed
    assert not activity.watching
    assert activity.start_change == ("taken", "state segment_cleaning")
    # From here the rules of a clean seen from the state hold: a short pause
    # goes on, a stop ends it (no drop of our start).
    assert activity.observe(status(RoborockStateCode.paused), 4.0)
    assert not activity.observe(CHARGING, 5.0)
    assert activity.dropped_start is None


def test_a_cleaning_state_or_an_open_clean_is_no_preparation() -> None:
    activity = started()
    assert activity.begins_at(status(RoborockStateCode.attaching_the_mop))
    assert not activity.begins_at(status(RoborockStateCode.segment_cleaning))
    assert not activity.begins_at(
        status(RoborockStateCode.attaching_the_mop, CONFIRMED["in_cleaning"])
    )


def test_putting_back_with_nothing_handled_keeps_nothing_aside() -> None:
    handled = HandledEvents()
    handled.put_back((BASE, 2))
    assert handled.seen == (BASE, 2)
    # No other timeline was handled: all of one is new.
    assert len(handled.take_new(make_timeline(2, OTHER))) == 2


def test_a_clean_already_shown_arms_no_start() -> None:
    activity = CleanActivity()
    activity.observe(status(RoborockStateCode.segment_cleaning), 0.0)
    assert activity.start_requested(1.0) is False
    assert not activity.start_pending(1.0)
    assert not activity.begins_at(status(RoborockStateCode.attaching_the_mop))


def test_a_stop_forgets_the_start() -> None:
    activity = started()
    activity.observe(status(RoborockStateCode.attaching_the_mop), 2.0)
    activity.stop()
    assert not activity.start_pending(2.0)
    assert not activity.unconfirmed


# --- the manager ------------------------------------------------------------


async def watched(
    hass: HomeAssistant, results: list[Any]
) -> tuple[VacuumManager, FakeCoordinator, Any]:
    """A manager of an idle robot on its dock whose start of ours went through."""
    manager, core, source = make_live_manager(hass, results, FakeStatus(**IDLE))
    await manager.async_start()
    manager.note_start()
    return manager, core, source


async def test_the_preparation_is_read_from_its_first_state(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, source = await watched(hass, timelines_of(OTHER, 3))
    calls = record_all(manager)
    assert manager.start_watched
    # Core's read-back still shows the robot on its dock: nothing begins.
    await poll_after(hass, clock, core, 1, {**IDLE, **NUMBERS})
    assert (manager.live.active, source.calls) == (False, [])
    # The robot's first new state: the clean begins and is read at once.
    await poll_after(hass, clock, core, 2, {**ATTACHING, **NUMBERS})
    assert manager.live.active is True
    assert source.calls == [None]
    # Core has no clean open yet: there is nothing to resume.
    assert manager.live.clean_open is False
    assert len(manager.live.timeline.events) == 1
    # Unconfirmed: core's numbers are still those of the previous clean.
    assert (manager.live.area_m2, manager.live.duration_s) == (None, None)
    # The card hears of the clean only from the preparation on.
    assert [c.active for c, _ in calls] == [False, True, True]
    # Its next state is read again (the change of state); core confirms.
    await poll_after(hass, clock, core, 9, WASHING)
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 30, CONFIRMED)
    assert manager.live.clean_open is True
    assert len(source.calls) == 3
    assert logged(caplog, "Clean of") == [
        WATCHED,
        BEGUN.format("attaching_the_mop"),
        GOES_ON.format("core reports it"),
        "Clean of ...1234 confirmed by core",
    ]
    assert manager.start_watched is False
    assert "duid-live-1234" not in caplog.text
    await manager.async_stop()


async def test_a_cleaning_state_goes_on_from_the_watch(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, source = await watched(hass, timelines_of(OTHER, 3))
    await poll_after(hass, clock, core, 2, ATTACHING)
    await poll_after(hass, clock, core, 10, PUSHED)
    assert manager.live.active is True
    assert len(source.calls) == 2
    # Past the bound of our start the clean seen from the state goes on.
    await poll_after(hass, clock, core, START_WATCH_SECONDS, PUSHED)
    assert manager.live.active is True
    assert logged(caplog, "Clean of") == [
        WATCHED,
        BEGUN.format("attaching_the_mop"),
        GOES_ON.format("state segment_cleaning"),
    ]
    await manager.async_stop()


async def test_the_previous_timeline_in_the_watch_is_ignored(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    old = finished()
    new = make_timeline(2, OTHER)
    manager, core, source = await end_of_clean(hass, [old, old, old, old, new])
    # The tail ends with its closing read.
    await poll_after(hass, clock, core, 900, dock(RoborockStateCode.charging))
    assert len(source.calls) == 3
    gates = logged(caplog, "History gate")
    calls = record_all(manager)
    manager.note_start()
    await poll_after(hass, clock, core, 2, ATTACHING)
    # The robot still answers with the last clean's timeline: not shown.
    assert len(source.calls) == 4
    assert manager.live.timeline.events == []
    assert logged(caplog, "Timeline of") == [IGNORED]
    assert manager._clean_begin is None
    assert logged(caplog, "History gate") == gates
    await poll_after(hass, clock, core, 9, WASHING)
    assert manager.live.timeline is new
    assert [events for _, events in calls if events] == [tuple(new.events)]
    await manager.async_stop()


@pytest.mark.parametrize("stop", STOPS, ids=lambda s: s.name)
async def test_a_stop_in_the_preparation_restores_the_previous_steps(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
    stop: RoborockStateCode,
) -> None:
    manager, core, source = await end_of_clean(hass, timelines(4))
    await poll_after(hass, clock, core, 900, dock(RoborockStateCode.charging))
    previous = manager.live
    assert (previous.timeline.begin, previous.active) == (BASE, False)
    begin_before = manager._begin_before_clean
    manager.note_start()
    await poll_after(hass, clock, core, 2, ATTACHING)
    assert manager.live.timeline.begin == BASE  # the robot answered the old one
    calls = record_all(manager)

    await poll_after(hass, clock, core, 5, dock(stop))
    assert manager.live.active is False
    assert manager.live.timeline is previous.timeline
    assert manager.live.last_event is previous.last_event
    assert manager.live.room_id == previous.room_id
    assert calls[-1][0].active is False
    # No end of a clean: no tail, no closing read, no map refresh after it.
    assert manager._activity.in_tail is False
    assert manager._dock_map.armed is False
    assert manager._begin_before_clean == begin_before
    await poll_after(hass, clock, core, INTERVAL, dock(stop))
    assert len(source.calls) == 4
    assert logged(caplog, "Clean of ...1234 from our start dropped") == [
        DROPPED.format(stop.name)
    ]
    assert logged(caplog, "Clean of ...1234 seen from the state dropped") == []
    await manager.async_stop()


async def test_a_preparation_past_the_bound_is_dropped(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, _ = await watched(hass, timelines_of(OTHER, 3))
    await poll_after(hass, clock, core, 2, ATTACHING)
    await poll_after(hass, clock, core, START_WATCH_SECONDS - 3, ATTACHING)
    assert manager.live.active is True
    await poll_after(hass, clock, core, 1, ATTACHING)
    assert manager.live.active is False
    assert manager.live.timeline.events == []  # nothing was shown before
    assert logged(caplog, "Clean of ...1234 from our start") == [DROPPED.format(BOUND)]
    await manager.async_stop()


async def test_a_start_the_robot_never_showed_is_forgotten(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, source = await watched(hass, [])
    await poll_after(hass, clock, core, START_WATCH_SECONDS, IDLE)
    assert manager.start_watched is False
    assert logged(caplog, "Clean of") == [WATCHED, FORGOTTEN]
    await poll_after(hass, clock, core, 2, ATTACHING)
    assert (manager.live.active, source.calls) == (False, [])
    await manager.async_stop()


async def test_a_clean_after_a_dropped_start_keeps_the_robot_s_new_timeline(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The robot began a timeline in the dropped preparation, then cleans.

    That timeline is this clean's: its begin is the history's limit, not taken
    for a finished clean's (which would keep the history waiting all clean).
    """
    manager, core, _ = await end_of_clean(
        hass,
        [
            *timelines(2),
            make_timeline(2),
            make_timeline(1, OTHER),
            make_timeline(2, OTHER),
        ],
    )
    await poll_after(hass, clock, core, 900, dock(RoborockStateCode.charging))
    calls = record_all(manager)
    manager.note_start()
    await poll_after(hass, clock, core, 2, ATTACHING)
    assert manager._clean_begin == OTHER
    await poll_after(hass, clock, core, START_WATCH_SECONDS, ATTACHING)
    assert manager.live.active is False
    assert manager._clean_begin is None

    await poll_after(hass, clock, core, 5, PUSHED)
    assert manager.live.active is True
    assert manager.live.timeline.begin == OTHER
    assert manager._clean_begin == OTHER
    assert logged(caplog, "Live timeline of ...1234 begins at") == []
    # The event of the preparation was fired once; only the new one now.
    assert [[e.time for e in events] for _, events in calls if events] == [
        [OTHER],
        [OTHER + 1],
    ]
    await manager.async_stop()


async def test_a_start_in_the_dock_tail_gives_its_map_refresh_back(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, _ = await end_of_clean(hass, timelines(6))
    await poll_after(hass, clock, core, 5, dock(RoborockStateCode.charging))
    docked = manager._dock_map.docked
    assert docked is not None
    previous = manager.live.timeline
    manager.note_start()
    await poll_after(hass, clock, core, 2, ATTACHING)
    assert manager._dock_map.armed is False
    assert manager._activity.in_tail is False

    await poll_after(hass, clock, core, 3, dock(RoborockStateCode.charging))
    assert manager.live.active is False
    # The tail of the previous clean goes on, and its map refresh is due as it
    # was: from its own docked time.
    assert manager._activity.in_tail is True
    assert manager._dock_map.armed is True
    assert manager._dock_map.docked == docked
    assert manager._dock_map.due(docked[0] + DOCK_MAP_DELAY_SECONDS)
    assert manager.live.timeline.begin == previous.begin
    assert DROPPED.format("charging") in caplog.messages
    await manager.async_stop()


async def test_the_restored_tail_keeps_its_steps_over_the_dropped_start_s_timeline(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The robot began a timeline for the dropped start and answers with it."""
    manager, core, source = await end_of_clean(
        hass, [*timelines(3), *timelines_of(OTHER, 8)]
    )
    await poll_after(hass, clock, core, 5, dock(RoborockStateCode.charging))
    previous = manager.live
    assert previous.timeline.begin == BASE
    calls = record_all(manager)
    manager.note_start()
    await poll_after(hass, clock, core, 2, ATTACHING)
    assert manager.live.timeline.begin == OTHER

    await poll_after(hass, clock, core, 3, dock(RoborockStateCode.charging))
    reads = len(source.calls)
    for _ in range(3):  # the tail goes on reading
        await poll_after(hass, clock, core, INTERVAL + 1, WASHING)
    assert len(source.calls) == reads + 3
    assert manager._activity.in_tail is True
    assert manager.live.timeline is previous.timeline
    assert manager.live.last_event is previous.last_event
    # Its events were fired once, in the watch; never again.
    assert [len(e) for _, e in calls if e] == [1]
    assert logged(caplog, "Timeline of") == [RESTORED_KEPT]

    # The next clean takes the robot's timeline again, without its first event
    # (fired in the watch).
    await poll_after(hass, clock, core, 5, PUSHED)
    assert manager.live.timeline.begin == OTHER
    assert manager._clean_begin == OTHER
    assert calls[-1][1][0].time == OTHER + 1
    await manager.async_stop()


async def test_the_restored_steps_read_again_fire_nothing(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    """After the drop the robot answers with the restored timeline itself."""
    manager, core, source = await end_of_clean(
        hass, [*timelines(3), make_timeline(1, OTHER), *[make_timeline(3)] * 4]
    )
    await poll_after(hass, clock, core, 5, dock(RoborockStateCode.charging))
    previous = manager.live.timeline
    calls = record_all(manager)
    manager.note_start()
    await poll_after(hass, clock, core, 2, ATTACHING)
    await poll_after(hass, clock, core, 3, dock(RoborockStateCode.charging))
    for _ in range(2):
        await poll_after(hass, clock, core, INTERVAL + 1, WASHING)
    assert len(source.calls) >= 6
    assert manager.live.timeline.begin == previous.begin
    assert len(manager.live.timeline.events) == len(previous.events)
    # Only the preparation's event was fired; the restored steps never again.
    assert [[e.time for e in events] for _, events in calls if events] == [[OTHER]]
    await manager.async_stop()


async def test_the_restored_steps_grown_in_the_watch_fire_once(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    """The preparation read answers the previous timeline with one more event."""
    manager, core, _ = await end_of_clean(
        hass, [*timelines(3), *[make_timeline(4)] * 6]
    )
    await poll_after(hass, clock, core, 5, dock(RoborockStateCode.charging))
    calls = record_all(manager)
    manager.note_start()
    await poll_after(hass, clock, core, 2, ATTACHING)
    await poll_after(hass, clock, core, 3, dock(RoborockStateCode.charging))
    for _ in range(2):
        await poll_after(hass, clock, core, INTERVAL + 1, WASHING)
    # The fourth event fired once, in the watch; none fired twice, none lost.
    assert [[e.time for e in events] for _, events in calls if events] == [[BASE + 3]]
    await manager.async_stop()


async def test_a_preparation_begun_at_once_is_read_despite_a_recent_read(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    manager, core, source = make_live_manager(
        hass, timelines_of(OTHER, 2), FakeStatus(**IDLE)
    )
    await manager.async_start()
    await poll_after(hass, clock, core, 2, ATTACHING)
    # A read of a few seconds ago (in a dock tail): the interval would hold.
    manager._last_refresh = clock.now - 1
    manager._control_pending = True  # the control's command is in flight
    manager.note_start()
    await settle(hass)
    assert source.calls == []  # the read waits for the control
    manager._control_pending = False
    manager._control_done()
    await settle(hass)
    assert source.calls == [None]
    await manager.async_stop()


async def test_restored_empty_steps_stay_empty(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, _ = await watched(hass, [make_timeline(1, OTHER)] * 2)
    await poll_after(hass, clock, core, 2, ATTACHING)
    assert manager.live.timeline.begin == OTHER
    await poll_after(hass, clock, core, 3, dock(RoborockStateCode.charging))
    assert manager.live.timeline.events == []

    await manager.async_refresh_live(force=True)
    assert manager.live.timeline.events == []
    assert logged(caplog, "Timeline of") == [RESTORED_KEPT]
    await manager.async_stop()


async def test_a_preparation_seen_while_the_command_went_begins_at_once(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, source = make_live_manager(
        hass, timelines_of(OTHER, 2), FakeStatus(**IDLE)
    )
    await manager.async_start()
    # Core's update came before the command's answer: no start to watch yet.
    await poll_after(hass, clock, core, 2, ATTACHING)
    assert manager.live.active is False
    calls = record_all(manager)

    manager.note_start()
    assert manager.live.active is True
    assert calls[-1][0].active is True
    await settle(hass)
    assert source.calls == [None]
    assert logged(caplog, "Clean of") == [WATCHED, BEGUN.format("attaching_the_mop")]
    await manager.async_stop()


async def test_a_clean_shown_while_the_command_went_is_not_watched(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, _ = make_live_manager(
        hass, timelines_of(OTHER, 4), FakeStatus(**IDLE)
    )
    await manager.async_start()
    await poll_after(hass, clock, core, 2, PUSHED)  # before the command's answer
    timeline = manager.live.timeline
    manager.note_start()
    assert manager.start_watched is False
    assert logged(caplog, "Clean of") == [
        "Clean of ...1234 seen from the state: segment_cleaning",
        SHOWN,
    ]
    # The clean seen from the state goes on by its own rules, nothing of ours.
    await poll_after(hass, clock, core, 5, dock(RoborockStateCode.paused))
    assert manager.live.active is True
    await poll_after(hass, clock, core, 5, dock(RoborockStateCode.charging))
    assert manager.live.active is False
    assert manager.live.timeline.begin == timeline.begin == OTHER
    assert logged(caplog, "Clean of ...1234 from our start") == []
    await manager.async_stop()


async def test_a_begin_at_once_that_fails_leaves_the_answer(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    manager, core, _ = make_live_manager(hass, [], FakeStatus(**IDLE))
    await manager.async_start()
    await poll_after(hass, clock, core, 2, ATTACHING)
    monkeypatch.setattr(manager, "_schedule", Mock(side_effect=RuntimeError))
    manager.note_start()  # raises nothing
    assert "Clean of ...1234 from our start not begun at once: RuntimeError" in (
        caplog.messages
    )
    await manager.async_stop()


async def test_a_reload_during_the_watch_forgets_it(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    manager, core, _ = await watched(hass, timelines_of(OTHER, 2))
    await poll_after(hass, clock, core, 2, ATTACHING)
    assert manager.live.active is True
    await manager.async_stop()

    again = VacuumManager(hass, manager.entry, core)
    again.source = manager.source
    await again.async_start()
    assert again.start_watched is False
    assert again.live.active is False
    await poll_after(hass, clock, core, 2, WASHING)
    assert again.live.active is False
    await again.async_stop()


async def test_no_start_of_ours_begins_nothing_at_a_preparation_state(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    manager, core, source = make_live_manager(hass, [], FakeStatus(**IDLE))
    await manager.async_start()
    await poll_after(hass, clock, core, 2, ATTACHING)
    assert (manager.live.active, source.calls) == (False, [])
    assert manager.start_watched is False
    await manager.async_stop()


async def test_the_end_of_a_clean_from_our_start_has_its_tail(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    manager, core, _ = await watched(hass, timelines_of(OTHER, 4))
    await poll_after(hass, clock, core, 2, ATTACHING)
    await poll_after(hass, clock, core, 30, ACTIVE)
    await poll_after(hass, clock, core, 30, END)
    assert manager.live.active is False
    assert manager._activity.in_tail is True
    assert manager._dock_map.armed is True
    await manager.async_stop()


# --- helpers ----------------------------------------------------------------


def timelines(count: int) -> list[CleanTimeline]:
    """Timelines of one clean (begin ``BASE``) that grow by an event each."""
    return timelines_of(BASE, count)


def timelines_of(begin: int, count: int) -> list[CleanTimeline]:
    return [make_timeline(i + 1, begin) for i in range(count)]


def finished(begin: int = BASE) -> CleanTimeline:
    """A timeline with a task end: a clean that is over."""
    return CleanTimeline(
        begin,
        [
            timeline_event(CleanTimelineEventType.state_change, begin),
            timeline_event(CleanTimelineEventType.task_end, begin + 1),
        ],
    )
