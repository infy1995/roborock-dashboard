"""The passes of the rooms of a clean, worked out of its timeline."""

from collections.abc import Callable

import pytest

from custom_components.roborock_dashboard.parsing import (
    CleanTimelineEvent,
    CleanTimelineEventType,
    RoomPass,
    room_passes,
    skipped_rooms,
)

T = CleanTimelineEventType
type Ended = Callable[[int, int], CleanTimelineEvent]


def step(time: int, kind: int, **values: int) -> CleanTimelineEvent:
    return CleanTimelineEvent(
        time, T(kind), kind, {int(key[1:]): value for key, value in values.items()}
    )


def state(time: int, code: int) -> CleanTimelineEvent:
    return step(time, 11, f112=code)


def enter(time: int, room: int) -> CleanTimelineEvent:
    return step(time, 41, f2=room)


def start(time: int, room: int) -> CleanTimelineEvent:
    return step(time, 42, f2=room)


def end(time: int, room: int) -> CleanTimelineEvent:
    return step(time, 43, f2=room)


def over(time: int) -> CleanTimelineEvent:
    return step(time, 12, f121=14)


def run(
    *timeline: CleanTimelineEvent, complete: bool = True, ends: int | None = None
) -> list[tuple[int, int | None, bool]]:
    """Return the passes as (room, seconds, finished)."""
    found = room_passes(timeline, complete=complete, end=ends)
    return [(item.room, item.seconds, item.finished) for item in found]


def test_no_timeline_has_no_pass() -> None:
    assert room_passes((), complete=True, end=None) == ()


@pytest.mark.parametrize("complete", [True, False])
def test_a_pass_ends_at_the_rooms_own_end(complete: bool) -> None:
    timeline = [state(0, 18), start(10, 3), end(110, 3), state(200, 6), over(300)]

    assert run(*timeline, complete=complete) == [(3, 100, True)]


@pytest.mark.parametrize("next_step", [enter, start])
def test_a_pass_ends_where_another_room_begins(next_step: object) -> None:
    follows = next_step(110, 4)  # type: ignore[operator]  # one of the two above
    timeline = [state(0, 18), start(10, 3), follows, over(300)]

    assert run(*timeline, complete=False)[0] == (3, 100, True)


def test_the_way_to_the_dock_after_the_next_room_was_named_never_counts() -> None:
    timeline = [
        state(0, 18),
        start(10, 3),
        # The next room is named before the wash, still in a cleaning state.
        enter(110, 4),
        state(115, 26),
        state(130, 23),
        state(400, 18),
        start(420, 4),
        end(480, 4),
        over(600),
    ]

    assert run(*timeline) == [(3, 100, True), (4, 60, True)]


def test_a_trip_to_the_dock_and_a_pause_within_a_room_do_not_count() -> None:
    timeline = [
        state(0, 18),
        start(10, 3),
        state(60, 26),
        state(80, 23),
        state(380, 6),
        state(390, 18),
        state(400, 10),
        state(1400, 18),
        end(1420, 3),
        over(1500),
    ]

    assert run(*timeline) == [(3, 50 + 10 + 20, True)]


def test_the_same_start_twice_is_one_pass() -> None:
    timeline = [start(10, 3), start(12, 3), enter(20, 3), end(110, 3), over(300)]

    assert run(*timeline) == [(3, 100, True)]


def test_without_a_state_every_second_counts_until_the_first_one() -> None:
    assert run(start(10, 3), end(110, 3), over(300)) == [(3, 100, True)]
    assert run(start(10, 3), state(40, 23), end(110, 3), over(300)) == [(3, 30, True)]


def test_a_state_change_without_its_state_changes_nothing() -> None:
    timeline = [state(0, 23), start(10, 3), step(20, 11), state(50, 18), end(80, 3)]

    assert run(*timeline) == [(3, 30, True)]


@pytest.mark.parametrize(
    ("code", "seconds"),
    [(5, 100), (16, 100), (18, 100), (6304, 100), (6, 0), (10, 0), (22, 0)],
)
def test_only_the_states_of_cleaning_count(code: int, seconds: int) -> None:
    timeline = [state(0, code), start(10, 3), end(110, 3), over(300)]

    assert run(*timeline) == [(3, seconds, True)]


@pytest.mark.parametrize("code", [0, 9999])
def test_a_state_that_nobody_knows_makes_the_time_of_its_pass_unknown(
    code: int,
) -> None:
    during = [state(0, 18), start(10, 3), state(50, code), state(60, 18), end(110, 3)]
    before = [state(0, code), start(120, 4), state(130, 18), end(150, 4)]
    at_once = [start(10, 3), state(50, code), state(50, 18), end(110, 3)]
    # Left before the pass began.
    outside = [state(0, code), state(155, 18), start(160, 5), end(200, 5)]

    assert run(*during, over(300)) == [(3, None, True)]
    assert run(*before, over(300)) == [(4, None, True)]
    assert run(*at_once, over(300)) == [(3, 100, True)]
    assert run(*outside, over(300)) == [(5, 40, True)]


@pytest.mark.parametrize("complete", [True, False])
@pytest.mark.parametrize("closes", [end(110, 3), enter(110, 4)])
def test_an_added_area_in_a_pass_leaves_it_unsure_unless_the_clean_was_completed(
    closes: CleanTimelineEvent, complete: bool
) -> None:
    timeline = [start(10, 3), step(50, 61), closes, over(300)]

    assert run(*timeline, complete=complete) == [(3, 100, complete)]


@pytest.mark.parametrize("complete", [True, False])
@pytest.mark.parametrize("place", [4, 36])
def test_a_skip_of_another_place_does_not_touch_the_pass(
    place: int, complete: bool
) -> None:
    timeline = [start(10, 3), step(50, 63, f2=place), end(110, 3), over(300)]

    assert run(*timeline, complete=complete) == [(3, 100, True)]


@pytest.mark.parametrize("complete", [True, False])
@pytest.mark.parametrize("skip", [step(50, 63, f2=3), step(50, 63)])
def test_a_skip_of_the_room_or_of_no_named_place_ends_its_pass(
    skip: CleanTimelineEvent, complete: bool
) -> None:
    timeline = [start(10, 3), skip, end(50, 3), over(300)]

    assert run(*timeline, complete=complete) == [(3, 40, False)]


def test_a_skip_is_of_the_room_it_names_else_of_the_one_the_robot_is_in() -> None:
    timeline = [
        # In no room yet.
        step(5, 63),
        start(10, 3),
        step(20, 63, f2=4),
        step(30, 63, f2=36),
        step(50, 63),
        step(60, 63),
        step(70, 63, f2=3),
    ]

    assert skipped_rooms(timeline) == (4, 36, 3, 3)
    assert skipped_rooms(()) == ()


def test_an_added_area_before_the_pass_does_not_touch_it() -> None:
    timeline = [
        start(10, 3),
        step(50, 61),
        enter(50, 36),
        start(60, 36),
        step(90, 62),
        # Back in the room.
        enter(90, 3),
        start(100, 3),
        end(200, 3),
        over(300),
    ]

    assert run(*timeline, complete=False) == [(3, 40, False), (3, 100, True)]


@pytest.mark.parametrize("complete", [True, False])
@pytest.mark.parametrize("closes", [[over(110)], [step(110, 53)]])
def test_the_last_room_is_finished_only_in_a_complete_clean(
    complete: bool, closes: list[CleanTimelineEvent]
) -> None:
    # The end of the task, or a timeline that just ends.
    assert run(start(10, 3), *closes, complete=complete) == [(3, 100, complete)]


def test_an_end_right_before_the_end_of_an_incomplete_clean_proves_nothing() -> None:
    def ended_at(time: int, complete: bool) -> bool:
        return run(start(10, 3), end(time, 3), over(300), complete=complete)[0][2]

    assert not ended_at(296, complete=False)
    assert not ended_at(290, complete=False)
    assert ended_at(289, complete=False)
    assert ended_at(296, complete=True)


def test_the_next_room_right_before_the_end_proves_nothing_either() -> None:
    timeline = [start(10, 3), enter(296, 4), over(300)]

    assert run(*timeline, complete=False) == [(3, 286, False)]


def test_the_end_is_the_records_without_a_task_end_else_the_last_step() -> None:
    timeline = [start(10, 3), end(110, 3), step(111, 53)]

    assert run(*timeline, complete=False, ends=130) == [(3, 100, True)]
    assert run(*timeline, complete=False, ends=114) == [(3, 100, False)]
    assert run(*timeline, complete=False) == [(3, 100, False)]
    # The end of the task is the better one: the record may end later.
    assert run(*timeline, over(113), complete=False, ends=900) == [(3, 100, False)]


def test_a_task_end_that_the_clean_went_on_after_is_not_its_end() -> None:
    timeline = [
        state(0, 18),
        start(10, 3),
        over(110),
        state(110, 8),
        step(500, 13, f131=2),
        state(500, 18),
        start(510, 3),
        end(560, 3),
        start(570, 4),
        end(596, 4),
    ]

    # Nothing says that the first pass was finished, but that all of the clean was.
    assert run(*timeline, complete=False, ends=600) == [
        (3, 100, False),
        (3, 50, True),
        (4, 26, False),
    ]
    assert run(*timeline, ends=600) == [(3, 100, True), (3, 50, True), (4, 26, True)]


@pytest.mark.parametrize(
    "goes_on", [[], [step(120, 13, f131=2)], [enter(120, 3)], [enter(120, 4)]]
)
def test_a_start_after_a_task_end_says_that_the_clean_went_on(
    goes_on: list[CleanTimelineEvent],
) -> None:
    timeline = [over(110), *goes_on, start(130, 3), end(200, 3)]

    assert run(*timeline, complete=False, ends=300) == [(3, 70, True)]


@pytest.mark.parametrize("ended", [end, lambda time, _: enter(time, 4)])
def test_no_end_right_before_any_task_end_proves_anything(ended: Ended) -> None:
    def ended_at(time: int, complete: bool = False) -> bool:
        timeline = [
            start(10, 3),
            ended(time, 3),
            over(110),
            step(500, 13, f131=2),
            start(510, 5),
            end(560, 5),
            over(900),
        ]
        found = run(*timeline, complete=complete)
        assert found[1] == (5, 50, True)
        return found[0][2]

    assert ended_at(99)
    assert not ended_at(100)
    assert not ended_at(106)
    assert not ended_at(110)
    assert ended_at(106, complete=True)


@pytest.mark.parametrize("complete", [True, False])
def test_a_room_left_for_an_added_area_is_finished_only_in_a_completed_clean(
    complete: bool,
) -> None:
    timeline = [start(10, 3), start(110, 36), over(300)]

    assert run(*timeline, complete=complete) == [(3, 100, complete)]


@pytest.mark.parametrize("zone", [0, 32, 36])
def test_a_place_that_is_no_room_ends_a_pass_and_has_none(zone: int) -> None:
    timeline = [start(10, 3), end(60, zone), start(110, zone), end(200, zone)]

    assert run(*timeline, complete=False) == [(3, 100, False)]


@pytest.mark.parametrize("room", [1, 31])
def test_the_numbers_of_rooms(room: int) -> None:
    assert run(start(10, room), end(110, room)) == [(room, 100, True)]


def test_a_start_that_names_no_place_ends_a_pass_and_has_none() -> None:
    timeline = [start(10, 3), step(110, 42), end(200, 3)]

    assert run(*timeline, complete=False) == [(3, 100, False)]


def test_an_end_without_a_start_is_no_pass() -> None:
    assert run(end(110, 3), over(300)) == []


def test_a_clock_set_back_never_takes_time_away() -> None:
    timeline = [start(100, 3), step(150, 24), state(120, 23), end(160, 3)]

    assert run(*timeline) == [(3, 50, True)]


def test_a_pass_has_the_settings_of_its_start() -> None:
    timeline = [
        step(10, 42, f2=3, f3=102, f4=203, f5=300, f6=2, f422=14),
        # The repeated start changes nothing.
        step(12, 42, f2=3, f3=104),
        end(110, 3),
        start(120, 4),
        end(220, 4),
    ]

    assert room_passes(timeline, complete=True, end=None) == (
        RoomPass(3, 100, True, fan=102, water=203, route=300, passes=2, kind=14),
        RoomPass(
            4, 100, True, fan=None, water=None, route=None, passes=None, kind=None
        ),
    )
