"""The clean activity state on its own: the dock tail and the history gate."""

import pytest

from custom_components.roborock_dashboard.activity import (
    RECORD_BEGIN_SKEW_SECONDS,
    CleanActivity,
    begin_matches,
    begin_skew,
)
from custom_components.roborock_dashboard.const import (
    LIVE_TAIL_MAX_SECONDS,
    LIVE_TAIL_QUIET_SECONDS,
)
from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEventType,
)
from tests.live_helpers import FakeStatus, timeline_event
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
