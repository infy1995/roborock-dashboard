"""The clean activity state on its own: the dock tail and the history gate."""

from typing import Any

import pytest
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard.activity import (
    RECORD_BEGIN_SKEW_SECONDS,
    CleanActivity,
    answers_task,
    begin_matches,
    begin_skew,
    is_on_patrol,
    tells_task,
)
from custom_components.roborock_dashboard.const import (
    LIVE_TAIL_MAX_SECONDS,
    LIVE_TAIL_QUIET_SECONDS,
)
from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEventType,
)
from custom_components.roborock_dashboard.parsing.device_settings import RobotStatus
from tests.live_helpers import FakeStatus, timeline_event
from tests.photo_robot import Setup
from tests.timeline_helpers import BASE

ENDED = CleanTimeline(BASE, [timeline_event(CleanTimelineEventType.task_end, BASE)])


def test_without_a_tail_there_is_nothing_to_follow() -> None:
    activity = CleanActivity()
    activity.follow_tail(FakeStatus(), 0.0)
    assert not activity.in_tail
    assert not activity.final_pending


def test_the_tail_ends_when_the_dock_stays_quiet() -> None:
    activity = CleanActivity()
    activity.end_clean(0.0)
    activity.final_pending = False
    activity.follow_tail(FakeStatus(), LIVE_TAIL_QUIET_SECONDS - 1)
    assert activity.in_tail
    activity.follow_tail(FakeStatus(), LIVE_TAIL_QUIET_SECONDS)
    assert not activity.in_tail
    assert activity.final_pending


def test_the_gate_is_noted_on_change_and_closed_by_a_new_clean() -> None:
    activity = CleanActivity()
    activity.end_clean(0.0)
    assert activity.waits_for_dock
    assert activity.check_task_end(ENDED) == "opened by task end"
    assert activity.check_task_end(ENDED) is None
    assert not activity.waits_for_dock
    activity.start_clean((BASE, 1))
    activity.end_clean(LIVE_TAIL_MAX_SECONDS)
    assert activity.check_task_end(ENDED) == (
        "still closed: task end from before this clean"
    )
    assert activity.waits_for_dock
    activity.stop()
    assert not activity.in_tail
    assert not activity.final_pending


@pytest.mark.parametrize(
    ("record_begin", "matches"),
    [
        (BASE, True),  # the same second
        (BASE + 1, True),  # the robot's own stamp, seen live on a Saros
        (BASE + RECORD_BEGIN_SKEW_SECONDS, True),
        (BASE + RECORD_BEGIN_SKEW_SECONDS + 1, False),
        (BASE - 1, False),  # a record never begins before its live timeline
        (BASE - 3600, False),  # an older clean
        (BASE + 3600, False),  # a newer clean
    ],
)
def test_a_record_begins_up_to_the_skew_after_its_live_timeline(
    record_begin: int, matches: bool
) -> None:
    assert begin_matches(BASE, record_begin) is matches
    activity = CleanActivity()
    reason = activity.not_the_steps_of(ENDED, record_begin)
    assert (reason is None) is matches
    if reason is not None:
        assert f"begins at {BASE}, the record at {record_begin} " in reason
        assert f"({record_begin - BASE:+d} s)" in reason


def test_a_live_timeline_without_a_begin_is_nobodys() -> None:
    assert not begin_matches(None, BASE)
    assert begin_skew(None, BASE) is None


def test_the_early_gate_takes_the_skew_too() -> None:
    activity = CleanActivity()
    assert activity.why_not_ended(ENDED, BASE + 1) is None
    assert activity.why_not_ended(ENDED, BASE - 1) is not None


DONE, OPEN = RoborockInCleaning.complete, RoborockInCleaning.segment_clean_not_complete
DOCKED: dict[str, Any] = {
    "state": RoborockStateCode.charging,
    "in_cleaning": DONE,
    "in_fresh_state": 1,
}
CLEANING = RoborockStateCode.segment_cleaning


@pytest.mark.parametrize(
    ("change", "task"),
    [
        ({}, False),
        ({"in_fresh_state": None}, False),
        ({"in_fresh_state": True}, False),
        ({"state": RoborockStateCode.washing_the_mop}, False),
        ({"in_fresh_state": 0}, True),
        ({"in_cleaning": OPEN}, True),
        ({"state": CLEANING}, True),
        # In the middle of a clean.
        ({"state": RoborockStateCode.washing_the_mop, "in_cleaning": OPEN}, True),
    ],
)
def test_each_field_of_core_s_status_tells_a_task_alone(
    change: dict[str, Any], task: bool
) -> None:
    assert tells_task(FakeStatus(**DOCKED | change)) is task


@pytest.mark.parametrize(
    ("answer", "task"),
    [
        (RobotStatus(8, 0, 1, 0), False),
        (RobotStatus(23, 0, 1, 0), False),
        (RobotStatus(8, None, 1, 0), False),
        (RobotStatus(8, 0, None, 0), False),
        (RobotStatus(8, 0, 0, 0), True),
        (RobotStatus(33, 0, 0, 0), True),
        (RobotStatus(18, 0, 1, 0), True),
        (RobotStatus(8, 3, 1, 0), True),
        (RobotStatus(8, 3, None, 0), True),
        # It does not say that no clean is open.
        (RobotStatus(8, None, None, 0), True),
    ],
)
def test_what_the_robot_s_own_status_tells(answer: RobotStatus, task: bool) -> None:
    assert answers_task(answer) is task


def test_only_the_state_of_a_patrol_is_one() -> None:
    assert is_on_patrol(FakeStatus(state=RoborockStateCode.patrol))
    for state in RoborockStateCode:
        if state is not RoborockStateCode.patrol:
            assert not is_on_patrol(FakeStatus(state=state))
    assert not is_on_patrol(FakeStatus(state=None))
    assert not is_on_patrol(None)


async def test_task_running(setup: Setup) -> None:
    manager = setup.manager
    await setup.poll(DOCKED)
    assert not manager.task_running

    for change in ({"in_fresh_state": 0}, {"in_cleaning": OPEN}):
        await setup.poll(DOCKED | change)
        assert manager.task_running
        await setup.poll(DOCKED)
        assert not manager.task_running

    # Seen from its state only, then paused before core's next poll: the clean that
    # is followed is all that tells it.
    await setup.poll(DOCKED | {"state": CLEANING})
    await setup.poll(DOCKED | {"state": RoborockStateCode.paused}, seconds=5)
    assert not tells_task(setup.core.properties_api.status)
    assert manager.task_running
    await setup.poll(DOCKED)
    assert not manager.task_running

    # Core ended a clean while the state still reads cleaning: the state alone.
    await setup.poll(DOCKED | {"state": CLEANING, "in_cleaning": OPEN})
    await setup.poll(DOCKED | {"state": CLEANING})
    assert not manager.live.active
    assert manager.task_running
    await setup.poll(DOCKED)

    # A start of ours, which nothing shows yet.
    manager.note_start()
    assert not tells_task(setup.core.properties_api.status)
    assert not manager.live.active
    assert manager.task_running
