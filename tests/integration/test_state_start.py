"""A clean seen from the pushed state, before core's poll sets ``in_cleaning``."""

import asyncio
import logging
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard.activity import CleanActivity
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
from tests.live_helpers import ACTIVE, IDLE, FakeStatus, make_timeline, room_event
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


def test_asking_changes_nothing() -> None:
    activity = CleanActivity()
    assert activity.is_active(status(RoborockStateCode.cleaning), 0.0)
    assert (activity.was_active, activity.unconfirmed) == (False, False)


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
    assert not activity.is_active(cleaning, 1.0)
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

    core.poll(**ACTIVE, clean_area=1_000_000, clean_time=30)
    assert manager.live.timeline is timeline
    assert manager.live.last_event is timeline.events[-1]
    assert (manager.live.area_m2, manager.live.duration_s) == (1.0, 30)
    await settle(hass)
    assert len(source.calls) == 1  # no new clean: the throttle holds

    await poll_after(hass, clock, core, 15, ACTIVE)
    assert source.calls[1] is timeline
    assert [len(events) for _, events in calls if events] == [2, 1]
    assert logged(caplog, "Clean of") == [SEEN, CONFIRMED]

    # From here core decides: its end of the clean ends it.
    await poll_after(hass, clock, core, 15, {**IDLE, **NUMBERS})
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
    await poll_after(hass, clock, core, 15, values)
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
    await poll_after(hass, clock, core, 15, dock(state))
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
    await poll_after(hass, clock, core, 15, dock(state))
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
    await poll_after(hass, clock, core, 15, PUSHED)
    await poll_after(hass, clock, core, 15, ACTIVE)  # confirmed, still the old answer
    assert len(source.calls) == 6
    assert source.calls[-1] is None  # nothing of it was kept
    assert manager.live.timeline.events == []
    assert (manager.live.last_event, manager.live.room_id) == (None, None)
    assert all(events == () and not c.timeline.events for c, events in calls)
    assert logged(caplog, "Timeline of") == [IGNORED]

    await poll_after(hass, clock, core, 15, ACTIVE)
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
        await poll_after(hass, clock, core, 15, dock(RoborockStateCode.charging))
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
    assert (manager.live.active, manager.live.area_m2) == (True, None)
    calls = record_all(manager)
    await manager.async_start()
    await settle(hass)
    assert source.calls == [None]
    assert len(manager.live.timeline.events) == 3
    assert [events for _, events in calls] == [()]
    assert manager.live.duration_s is None
    assert logged(caplog, "Clean of") == [SEEN]

    await poll_after(hass, clock, core, 15, ACTIVE)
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
    await poll_after(hass, clock, core, 15, PUSHED)
    await poll_after(hass, clock, core, 15, PUSHED)
    assert manager.live.active is False
    assert source.calls[-1] is not None  # the tail of the clean, not a new one
    assert logged(caplog, "State of") == [LEFT_OVER]
    assert logged(caplog, "Clean of") == []
    await manager.async_stop()


async def test_a_read_during_the_start_hides_the_old_numbers(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
) -> None:
    manager, core, source = make_live_manager(hass, [make_timeline(1, OTHER)])
    await manager.async_start()
    for name, value in {**PUSHED, **NUMBERS}.items():
        setattr(core.properties_api.status, name, value)
    await manager.async_refresh_live(force=True)  # before any update saw it
    assert len(source.calls) == 1
    assert (manager.live.active, manager.live.area_m2) == (True, None)
    await manager.async_stop()


class RecordSource(FakeSource):
    """A source that lists one record whose request never ends."""

    supports_dust_count = False

    def record_ids(self) -> list[int]:
        return [BASE]

    async def record(self, record_id: int) -> Any:
        await asyncio.Event().wait()


async def test_no_record_is_read_during_a_clean_seen_from_the_state(
    hass: HomeAssistant,
    clock: SimpleNamespace,  # noqa: F811 - the fixture
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager, core, _ = make_manager(hass)
    manager.source = manager.history.source = RecordSource([make_timeline(1, OTHER)])
    await manager.async_start()
    core.poll(**IDLE)  # a record request starts
    await asyncio.sleep(0)
    core.poll(**PUSHED)
    await asyncio.sleep(0)
    assert "Abandoning the record request of ...1234: new clean" in caplog.messages
    assert await manager.async_get_record(BASE) is None
    assert f"Record {BASE} of ...1234 not requested: clean active" in caplog.messages
    await manager.async_stop()
