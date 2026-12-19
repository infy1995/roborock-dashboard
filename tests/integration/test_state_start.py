"""A clean seen from the pushed state, before core's poll sets ``in_cleaning``."""

import asyncio
import logging
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard.activity import CleanActivity
from custom_components.roborock_dashboard.const import (
    LIVE_INTERVAL_SECONDS as INTERVAL,
)
from custom_components.roborock_dashboard.const import STATE_CLEAN_PAUSE_MAX_SECONDS
from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEventType,
)
from tests.integration.test_manager_live import (
    DOCK_STATES,
    END,
    PACKAGE,
    FakeSource,
    clock,  # noqa: F401 - a fixture used by name
    dock,
    end_of_clean,
    make_live_manager,
    make_manager,
    poll_after,
    record_all,
    settle,
    timelines,
)
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_timeline,
    room_event,
    timeline_event,
)
from tests.timeline_helpers import BASE

DONE = RoborockInCleaning.complete
OTHER = BASE + 900
NUMBERS = {"clean_area": 23_000_000, "clean_time": 1200}

CLEANING_STATES = (
    RoborockStateCode.cleaning,
    RoborockStateCode.spot_cleaning,
    RoborockStateCode.zoned_cleaning,
    RoborockStateCode.segment_cleaning,
    RoborockStateCode.robot_status_mopping,
    RoborockStateCode.clean_mop_cleaning,
    RoborockStateCode.clean_mop_mopping,
    RoborockStateCode.segment_mopping,
    RoborockStateCode.segment_clean_mop_cleaning,
    RoborockStateCode.segment_clean_mop_mopping,
    RoborockStateCode.zoned_mopping,
    RoborockStateCode.zoned_clean_mop_cleaning,
    RoborockStateCode.zoned_clean_mop_mopping,
)
ALL_DOCK_STATES = (
    *DOCK_STATES,
    RoborockStateCode.attaching_the_mop,
    RoborockStateCode.detaching_the_mop,
    RoborockStateCode.back_to_dock_washing_duster,
)
INTERRUPTIONS = (RoborockStateCode.paused, RoborockStateCode.error)

# The robot pushed its state; core has not polled ``in_cleaning`` yet.
PUSHED = dock(RoborockStateCode.segment_cleaning)
PAUSED = dock(RoborockStateCode.paused)

SEEN = "Clean of ...1234 seen from the state: segment_cleaning"
CONFIRMED = "Clean of ...1234 confirmed by core"
DROPPED = "Clean of ...1234 seen from the state dropped unconfirmed: "
IGNORED = "Timeline of ...1234 is still the one from before this clean; ignored"
LEFT_OVER = (
    "State of ...1234 still reads segment_cleaning after the clean; "
    "no new clean from it"
)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


def logged(caplog: pytest.LogCaptureFixture, start: str) -> list[str]:
    return [m for m in caplog.messages if m.startswith(start)]


# --- the activity on its own ------------------------------------------------


def status(state: Any, in_cleaning: Any = DONE) -> SimpleNamespace:
    return SimpleNamespace(state=state, in_cleaning=in_cleaning)


@pytest.mark.parametrize("state", CLEANING_STATES, ids=lambda s: s.name)
def test_a_cleaning_state_starts_a_clean(state: RoborockStateCode) -> None:
    activity = CleanActivity()
    assert activity.observe(status(state), 0.0)
    assert activity.unconfirmed


@pytest.mark.parametrize(
    "value",
    [
        status(RoborockStateCode.cleaning, None),
        status(None),
        status([]),
        status(RoborockStateCode.charging),
        status(RoborockStateCode.going_to_target),
        *(status(state) for state in (*ALL_DOCK_STATES, *INTERRUPTIONS)),
        SimpleNamespace(state=RoborockStateCode.cleaning),
        None,
    ],
)
def test_other_states_start_nothing(value: Any) -> None:
    activity = CleanActivity()
    assert not activity.observe(value, 0.0)
    assert not activity.unconfirmed


@pytest.mark.parametrize("state", INTERRUPTIONS, ids=lambda s: s.name)
def test_an_interruption_is_limited_from_the_last_cleaning_state(
    state: RoborockStateCode,
) -> None:
    limit = STATE_CLEAN_PAUSE_MAX_SECONDS
    assert limit == 120
    activity = CleanActivity()
    activity.observe(status(RoborockStateCode.cleaning), 0.0)
    assert activity.observe(status(state), 100.0)
    activity.observe(status(RoborockStateCode.cleaning), 110.0)
    assert activity.observe(status(state), 110.0 + limit - 1)
    assert not activity.observe(status(state), 110.0 + limit)
    assert not activity.unconfirmed


def test_a_clean_core_ended_is_not_continued_by_its_state() -> None:
    activity = CleanActivity()
    cleaning = status(RoborockStateCode.cleaning)
    activity.observe(status(RoborockStateCode.cleaning, ACTIVE["in_cleaning"]), 0.0)
    assert not activity.observe(cleaning, 1.0)
    assert activity.left_over
    assert not activity.observe(cleaning, 2.0)
    # Once the state moved on, a cleaning state is news again.
    activity.observe(status(RoborockStateCode.charging), 3.0)
    assert not activity.left_over
    assert activity.observe(cleaning, 4.0)


def test_a_clean_core_opens_ends_the_wait_for_another_state() -> None:
    activity = CleanActivity()
    open_clean = status(RoborockStateCode.cleaning, ACTIVE["in_cleaning"])
    activity.observe(open_clean, 0.0)
    activity.observe(status(RoborockStateCode.cleaning), 1.0)
    assert activity.observe(open_clean, 2.0)
    assert not activity.left_over


# --- the manager ------------------------------------------------------------


async def test_a_cleaning_state_starts_one_clean_and_one_read(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, source = make_live_manager(hass, [make_timeline(2, OTHER)])
    calls = record_all(manager)
    await manager.async_start()
    core.poll(**PUSHED, **NUMBERS)
    await settle(hass)
    core.poll()
    await settle(hass)
    assert source.calls == [None]
    assert manager.live.active is True
    assert [len(events) for _, events in calls if events] == [2]
    # Core still holds the numbers of the previous clean, also after a read.
    assert all((c.area_m2, c.duration_s) == (None, None) for c, _ in calls)
    assert (manager.live.area_m2, manager.live.duration_s) == (None, None)
    assert logged(caplog, "Clean of") == [SEEN]
    await manager.async_stop()


async def test_confirmation_by_core_resets_nothing(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, source = make_live_manager(
        hass, [make_timeline(2, OTHER), make_timeline(3, OTHER)]
    )
    calls = record_all(manager)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, {**PUSHED, **NUMBERS})
    timeline = manager.live.timeline

    # Core confirms the clean in the same state (another would be read at once).
    core.poll(
        **{**ACTIVE, "state": PUSHED["state"]}, clean_area=1_000_000, clean_time=30
    )
    assert manager.live.timeline is timeline
    assert manager.live.last_event is timeline.events[-1]
    assert (manager.live.area_m2, manager.live.duration_s) == (1.0, 30)
    await settle(hass)
    assert len(source.calls) == 1  # no new clean: the throttle holds

    await poll_after(hass, clock, core, INTERVAL, ACTIVE)
    assert source.calls[1] is timeline
    assert [len(events) for _, events in calls if events] == [2, 1]
    assert logged(caplog, "Clean of") == [SEEN, CONFIRMED]

    # From here core decides: its end of the clean ends it.
    await poll_after(hass, clock, core, INTERVAL, {**IDLE, **NUMBERS})
    assert manager.live.active is False
    assert (manager.live.area_m2, manager.live.duration_s) == (23.0, 1200)
    await manager.async_stop()


@pytest.mark.parametrize("state", INTERRUPTIONS, ids=lambda s: s.name)
async def test_an_unconfirmed_clean_survives_a_short_interruption(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
    state: RoborockStateCode,
) -> None:
    manager, core, source = make_live_manager(hass, timelines(5))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, PUSHED)
    await poll_after(hass, clock, core, 119, {**dock(state), **NUMBERS})
    assert manager.live.active is True
    assert (manager.live.area_m2, manager.live.duration_s) == (None, None)
    assert logged(caplog, DROPPED) == []
    await poll_after(hass, clock, core, 1, dock(state))
    assert manager.live.active is False
    assert logged(caplog, DROPPED) == [DROPPED + state.name]
    assert len(source.calls) == 3  # the last one is the closing read
    await manager.async_stop()


@pytest.mark.parametrize(
    "values",
    [
        END,
        dock(RoborockStateCode.charging),
        dock(RoborockStateCode.detaching_the_mop),
        {"in_cleaning": None, "state": RoborockStateCode.cleaning},
    ],
)
async def test_another_state_ends_an_unconfirmed_clean_with_its_tail(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
    values: dict[str, Any],
) -> None:
    manager, core, source = make_live_manager(hass, timelines(5))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, PUSHED)
    await poll_after(hass, clock, core, 0, values)  # the closing read: unthrottled
    assert manager.live.active is False
    assert len(source.calls) == 2
    assert logged(caplog, DROPPED) == [DROPPED + values["state"].name]
    await poll_after(hass, clock, core, INTERVAL, values)
    assert len(source.calls) == 3  # the tail
    await manager.async_stop()


@pytest.mark.parametrize("state", ALL_DOCK_STATES, ids=lambda s: s.name)
async def test_dock_work_starts_no_clean_outside_the_tail(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
    state: RoborockStateCode,
) -> None:
    manager, core, source = make_live_manager(hass, [])
    await manager.async_start()
    await poll_after(hass, clock, core, INTERVAL, dock(state))
    assert manager.live.active is False
    assert source.calls == []
    assert logged(caplog, "Clean of") == []
    await manager.async_stop()


@pytest.mark.parametrize("state", ALL_DOCK_STATES, ids=lambda s: s.name)
async def test_dock_work_starts_no_clean_inside_the_tail(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
    state: RoborockStateCode,
) -> None:
    manager, core, source = await end_of_clean(hass, timelines(3))
    timeline = manager.live.timeline
    await poll_after(hass, clock, core, INTERVAL, dock(state))
    assert manager.live.active is False
    assert source.calls[2] is timeline  # the tail goes on
    assert logged(caplog, "Clean of") == []
    await manager.async_stop()


async def test_the_timeline_of_the_previous_clean_is_ignored(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    enter = CleanTimelineEventType.segment_enter
    previous = CleanTimeline(BASE, [room_event(enter, 6, BASE)])
    shorter = CleanTimeline(BASE, [])
    new = CleanTimeline(OTHER, [room_event(enter, 7, OTHER)])
    manager, core, source = await end_of_clean(
        hass, [previous, previous, previous, previous, shorter, previous, new]
    )
    await poll_after(hass, clock, core, 120, dock(RoborockStateCode.charging))
    calls = record_all(manager)

    await poll_after(hass, clock, core, 60, PUSHED)
    await poll_after(hass, clock, core, INTERVAL, PUSHED)
    # Confirmed, still the old answer.
    await poll_after(hass, clock, core, INTERVAL, ACTIVE)
    assert len(source.calls) == 6
    assert source.calls[-1] is None  # nothing of it was kept
    assert manager.live.timeline.events == []
    assert (manager.live.last_event, manager.live.room_id) == (None, None)
    assert all(events == () and not c.timeline.events for c, events in calls)
    assert logged(caplog, "Timeline of") == [IGNORED]

    await poll_after(hass, clock, core, INTERVAL, ACTIVE)
    assert manager.live.timeline is new
    assert manager.live.room_id == 7
    assert [events for _, events in calls if events] == [tuple(new.events)]
    await manager.async_stop()


async def test_every_clean_seen_from_the_state_notes_the_old_timeline(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, _ = await end_of_clean(hass, [make_timeline(2)] * 6)
    for _ in range(2):
        await poll_after(hass, clock, core, 60, PUSHED)
        await poll_after(hass, clock, core, INTERVAL, dock(RoborockStateCode.charging))
    assert logged(caplog, "Timeline of") == [IGNORED, IGNORED]
    await manager.async_stop()


async def test_a_grown_timeline_with_the_same_begin_is_shown(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    manager, core, _ = await end_of_clean(hass, timelines(3))
    calls = record_all(manager)
    await poll_after(hass, clock, core, 60, PUSHED)
    assert len(manager.live.timeline.events) == 3
    assert [len(events) for _, events in calls if events] == [1]
    await manager.async_stop()


async def test_a_start_in_a_cleaning_state_takes_a_baseline(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, source = make_live_manager(
        hass, timelines(4)[2:], FakeStatus(**PUSHED, **NUMBERS)
    )
    calls = record_all(manager)
    await manager.async_start()
    assert (manager.live.active, manager.live.area_m2) == (True, None)
    await settle(hass)
    assert source.calls == [None]
    assert len(manager.live.timeline.events) == 3
    assert [events for _, events in calls] == [()]
    assert manager.live.duration_s is None
    assert logged(caplog, "Clean of") == [SEEN]

    await poll_after(hass, clock, core, INTERVAL, ACTIVE)
    assert [len(events) for _, events in calls if events] == [1]
    assert logged(caplog, "Clean of") == [SEEN, CONFIRMED]
    await manager.async_stop()


async def test_a_start_in_a_pause_core_does_not_report_is_idle(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    manager, _, source = make_live_manager(hass, [], FakeStatus(**PAUSED, **NUMBERS))
    await manager.async_start()
    await settle(hass)
    assert source.calls == []
    assert (manager.live.active, manager.live.area_m2) == (False, 23.0)
    await manager.async_stop()


async def test_a_state_left_over_by_a_clean_starts_none(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, source = make_live_manager(hass, timelines(4))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, INTERVAL, PUSHED)
    await poll_after(hass, clock, core, INTERVAL, PUSHED)
    assert manager.live.active is False
    assert source.calls[-1] is not None  # the tail of the clean, not a new one
    assert logged(caplog, "State of") == [LEFT_OVER]
    assert logged(caplog, "Clean of") == []
    await manager.async_stop()


def change(core: FakeCoordinator, values: dict[str, Any]) -> None:
    """New status values that no update has handled yet."""
    for name, value in values.items():
        setattr(core.properties_api.status, name, value)


async def test_a_read_does_not_start_a_clean(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    manager, core, _ = make_live_manager(hass, timelines(2))
    await manager.async_start()
    change(core, {**PUSHED, **NUMBERS})
    await manager.async_refresh_live(force=True)
    assert (manager.live.active, manager.live.state) == (False, "segment_cleaning")
    core.poll()
    assert (manager.live.active, manager.live.area_m2) == (True, None)
    await settle(hass)
    await manager.async_stop()


@pytest.mark.parametrize(
    ("before", "after", "area"),
    [
        (ACTIVE, {**END, **NUMBERS}, 23.0),
        (PUSHED, {**dock(RoborockStateCode.charging), **NUMBERS}, None),
        (PUSHED, {**ACTIVE, **NUMBERS}, None),
    ],
    ids=["core ends", "dropped", "confirmed"],
)
async def test_a_read_keeps_the_activity_the_last_update_saw(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    before: dict[str, Any],
    after: dict[str, Any],
    area: float | None,
) -> None:
    manager, core, _ = make_live_manager(hass, timelines(3))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, before)
    change(core, after)
    await manager.async_refresh_live(force=True)
    assert (manager.live.active, manager.live.area_m2) == (True, area)
    calls = record_all(manager)
    core.poll()  # now the update handles it
    assert manager.live.active is (after["in_cleaning"] is not DONE)
    assert manager.live.area_m2 == 23.0
    assert (calls[0][0].area_m2, calls[0][1]) == (23.0, ())  # listeners hear of it
    await settle(hass)
    await manager.async_stop()


# --- nothing known before the clean ------------------------------------------


def finished(begin: int = BASE, *more: CleanTimelineEventType) -> CleanTimeline:
    """A timeline with a task end, followed by the ``more`` steps."""
    events = [
        room_event(CleanTimelineEventType.segment_enter, 6, begin),
        timeline_event(CleanTimelineEventType.task_end, begin + 1),
    ]
    events += [timeline_event(kind, begin + 2 + i) for i, kind in enumerate(more)]
    return CleanTimeline(begin, events)


def fired(calls: list[tuple[Any, tuple[Any, ...]]]) -> list[tuple[Any, ...]]:
    return [events for _, events in calls if events]


@pytest.mark.parametrize(
    "old",
    [finished(), finished(BASE, CleanTimelineEventType.state_change)],
    ids=["ends with the task end", "dock steps after it"],
)
async def test_after_a_restart_a_finished_timeline_is_the_previous_one(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
    old: CleanTimeline,
) -> None:
    new = make_timeline(2, OTHER)
    manager, core, source = make_live_manager(
        hass, [CleanTimeline(None, []), old, old, new]
    )
    calls = record_all(manager)
    await manager.async_start()
    for _ in range(3):
        await poll_after(hass, clock, core, INTERVAL, PUSHED)
    assert len(source.calls) == 3
    assert source.calls[-1] is None or source.calls[-1].begin is None
    assert manager.live.timeline.events == []
    assert (manager.live.last_event, manager.live.room_id) == (None, None)
    assert fired(calls) == []
    assert logged(caplog, "Timeline of") == [IGNORED]

    await poll_after(hass, clock, core, INTERVAL, PUSHED)
    assert manager.live.timeline is new
    assert fired(calls) == [tuple(new.events)]
    await manager.async_stop()


async def test_the_ignored_timeline_is_never_fired_later(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, _ = make_live_manager(hass, [finished()] * 3)
    calls = record_all(manager)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, PUSHED)
    await poll_after(hass, clock, core, INTERVAL, dock(RoborockStateCode.charging))
    # The closing read of the dropped clean: that task end opens no gate.
    assert logged(caplog, "History gate") == [
        "History gate of ...1234 still closed: task end from before this clean"
    ]
    await poll_after(hass, clock, core, INTERVAL, ACTIVE)  # core reports the next one
    assert fired(calls) == []
    await manager.async_stop()


@pytest.mark.parametrize(
    "first",
    [
        make_timeline(1, OTHER),
        finished(OTHER, CleanTimelineEventType.clean_resume),
    ],
    ids=["no task end", "cleaning resumed"],
)
async def test_after_a_restart_the_own_timeline_keeps_its_later_task_end(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
    first: CleanTimeline,
) -> None:
    last = CleanTimeline(
        OTHER,
        [*first.events, timeline_event(CleanTimelineEventType.task_end, OTHER + 50)],
    )
    manager, core, _ = make_live_manager(hass, [first, last])
    calls = record_all(manager)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, PUSHED)
    await poll_after(hass, clock, core, INTERVAL, END)
    assert manager.live.timeline is last
    assert fired(calls) == [tuple(first.events), (last.events[-1],)]
    assert logged(caplog, "Timeline of") == []
    assert "History gate of ...1234 opened by task end" in caplog.messages
    await manager.async_stop()


async def test_a_known_previous_timeline_leaves_a_finished_new_one_alone(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    new = finished(OTHER)
    manager, core, _ = await end_of_clean(hass, [*timelines(2), new])
    calls = record_all(manager)
    await poll_after(hass, clock, core, 60, PUSHED)
    assert manager.live.timeline is new
    assert fired(calls) == [tuple(new.events)]
    await manager.async_stop()


async def test_a_start_in_a_cleaning_state_ignores_a_finished_timeline(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    new = make_timeline(3, OTHER)
    manager, core, _ = make_live_manager(
        hass,
        [finished(), CleanTimeline(OTHER, new.events[:2]), new],
        FakeStatus(**PUSHED),
    )
    calls = record_all(manager)
    await manager.async_start()
    await settle(hass)
    assert manager.live.timeline.events == []
    assert logged(caplog, "Timeline of") == [IGNORED]

    await poll_after(hass, clock, core, INTERVAL, ACTIVE)
    assert len(manager.live.timeline.events) == 2
    assert fired(calls) == []  # the baseline: they may be from before the restart
    await poll_after(hass, clock, core, INTERVAL, ACTIVE)
    assert fired(calls) == [(new.events[2],)]
    await manager.async_stop()


async def test_a_start_in_a_clean_core_reports_takes_any_timeline(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    old = finished()
    manager, _, _ = make_live_manager(hass, [old], FakeStatus(**ACTIVE))
    calls = record_all(manager)
    await manager.async_start()
    await settle(hass)
    assert manager.live.timeline is old
    assert fired(calls) == []
    assert logged(caplog, "Timeline of") == []
    await manager.async_stop()


class RecordSource(FakeSource):
    """A source that lists records whose requests never end."""

    supports_dust_count = False

    def __init__(self, results: list[Any]) -> None:
        super().__init__(results)
        self.records: list[int] = []

    def record_ids(self) -> list[int]:
        return [OTHER + 10, BASE]

    def lists_no_cleans(self) -> bool:
        return False

    async def record(self, record_id: int) -> Any:
        self.records.append(record_id)
        await asyncio.Event().wait()


async def test_only_older_records_are_read_during_a_clean_seen_from_the_state(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, _ = make_manager(hass)
    source = RecordSource([make_timeline(1, OTHER)])
    manager.source = manager.history.source = source
    await manager.async_start()
    core.poll(**IDLE)  # a record request starts
    await asyncio.sleep(0)
    assert source.records == [OTHER + 10]
    core.poll(**PUSHED)
    await asyncio.sleep(0)
    # The clean lets the request run, and its first live read waits for it.
    assert "Abandoning" not in caplog.text
    assert manager._clean_begin is None
    clock.now += 31
    core.poll(**PUSHED)
    await asyncio.sleep(0)
    assert (
        f"History of ...1234: the record request of {OTHER + 10} yielded to the "
        "live timeline" in caplog.messages
    )
    # The clean's own timeline gives its begin: the record of the clean in
    # progress is not requested, an older one is.
    assert manager._clean_begin == OTHER
    assert await manager.async_get_record(OTHER + 10) is None
    assert (
        f"Record {OTHER + 10} of ...1234 not requested: the clean in progress"
        in caplog.messages
    )
    for _ in range(5):  # the abandoned request unwinds through two tasks
        await asyncio.sleep(0)
    clock.now += 15
    core.poll(**PUSHED)
    await asyncio.sleep(0)
    assert source.records == [OTHER + 10, BASE]
    await manager.async_stop()
