"""The schedules of a vacuum as it answers them."""

from __future__ import annotations

import pytest

from custom_components.roborock_dashboard.parsing.timers import (
    MAX_TIMERS,
    CleanTimer,
    RobotInit,
    TooManyTimers,
    UnreadTimer,
    parse_robot_init,
    parse_timer_detail,
    parse_timer_summary,
    parse_timezone,
)

ID = "1766570000000"
CRON = "30 17 * * 1,2,3,4,5"
PARAMS = {
    "segments": "16,17",
    "repeat": 1,
    "fan_power": 102,
    "water_box_mode": 235,
    "clean_mop": 1,
    "seq_type": 0,
    "map_index": 0,
    "mop_mode": 300,
}
JOB = ["start_clean", PARAMS]
UNREAD = UnreadTimer(ID)


@pytest.mark.parametrize(
    ("entry", "expected"),
    [
        ([ID, "on", [CRON, JOB]], CleanTimer(ID, "on", CRON, "start_clean", PARAMS)),
        ([ID, "off", [CRON, JOB]], CleanTimer(ID, "off", CRON, "start_clean", PARAMS)),
        (
            [ID, "disable", [CRON, JOB]],
            CleanTimer(ID, "disable", CRON, "start_clean", PARAMS),
        ),
        (
            [ID, "on", [CRON, ["start_clean"]]],
            CleanTimer(ID, "on", CRON, "start_clean", None),
        ),
        # Those that come as JSON in a text stay a text.
        (
            [ID, "on", [CRON, ["start_patrol", '{"map_index": 0}']]],
            CleanTimer(ID, "on", CRON, "start_patrol", '{"map_index": 0}'),
        ),
    ],
)
def test_an_entry_is_taken_as_the_robot_gave_it(
    entry: list[object], expected: CleanTimer
) -> None:
    assert parse_timer_detail(ID, [entry]) == expected


def test_an_entry_the_robot_does_not_have_is_none() -> None:
    assert parse_timer_detail(ID, []) is None


@pytest.mark.parametrize(
    "response",
    [
        [["1766570000001", "on", [CRON, JOB]]],
        [[int(ID), "on", [CRON, JOB]]],
        [[ID, "on", [CRON, JOB], 0]],
        [[ID, "on"]],
        [[ID, "ON", [CRON, JOB]]],
        [[ID, 1, [CRON, JOB]]],
        [[ID, ["on"], [CRON, JOB]]],
        [[ID, "on", [30, JOB]]],
        [[ID, "on", [CRON, JOB, 0]]],
        [[ID, "on", [CRON]]],
        [[ID, "on", [CRON, []]]],
        [[ID, "on", [CRON, [1, PARAMS]]]],
        [[ID, "on", [CRON, ["start_clean", PARAMS, 0]]]],
        [[ID, "on", [CRON, "start_clean"]]],
        # Two entries, and one that is not in a list.
        [[ID, "on", [CRON, JOB]], [ID, "on", [CRON, JOB]]],
        [ID, "on", [CRON, JOB]],
        [None],
        "ok",
        {},
        None,
    ],
)
def test_an_entry_of_another_shape_is_there_but_not_read(response: object) -> None:
    # Never ``None``: that would hide a schedule that may start a clean.
    assert parse_timer_detail(ID, response) == UNREAD


@pytest.mark.parametrize(
    "ids",
    [
        [],
        [ID],
        [ID, "1766570000001"],
        ["x", "x" * 64],
        [str(number) for number in range(20)],
    ],
)
def test_the_summary_is_the_ids_in_their_order(ids: list[str]) -> None:
    assert parse_timer_summary(ids) == tuple(ids)


def test_more_schedules_than_we_read_are_told_apart() -> None:
    assert MAX_TIMERS == 20
    with pytest.raises(TooManyTimers, match=r"^too many schedules$"):
        parse_timer_summary([str(number) for number in range(21)])


@pytest.mark.parametrize(
    "response",
    [[ID, ID], [int(ID)], [ID, None], [""], ["x" * 65], [[ID]], "ok", {}, None],
)
def test_a_summary_that_is_no_list_of_ids_is_an_error(response: object) -> None:
    with pytest.raises(ValueError, match=r"^no list of schedules$") as caught:
        parse_timer_summary(response)
    assert type(caught.value) is ValueError


def test_the_zone_is_the_text_the_robot_gave() -> None:
    assert parse_timezone(["Europe/Warsaw"]) == "Europe/Warsaw"


@pytest.mark.parametrize("response", [[], [""], [1], ["a", "b"], "x", {}, None])
def test_an_answer_without_a_zone_is_an_error(response: object) -> None:
    with pytest.raises(ValueError, match=r"^no time zone$"):
        parse_timezone(response)


@pytest.mark.parametrize(
    ("info", "expected"),
    [
        ({"location": "DE", "featureset": 0}, RobotInit("de", 0)),
        ({"location": "us", "featureset": 1}, RobotInit("us", 1)),
        ({"location": "de"}, RobotInit("de", None)),
        ({"location": "de", "featureset": True}, RobotInit("de", None)),
        ({"location": "de", "featureset": "0"}, RobotInit("de", None)),
        # One that is missing does not lose the other.
        ({"featureset": 0}, RobotInit(None, 0)),
        ({"location": "", "featureset": 0}, RobotInit(None, 0)),
        ({"location": 1, "featureset": 0}, RobotInit(None, 0)),
        ({}, RobotInit(None, None)),
    ],
)
def test_the_init_status_tells_two_facts(
    info: dict[str, object], expected: RobotInit
) -> None:
    assert parse_robot_init([{"local_info": info, "feature_info": []}]) == expected
    assert parse_robot_init({"local_info": info}) == expected


@pytest.mark.parametrize("response", [[], {}, [{}], [{"local_info": None}], "ok", None])
def test_an_answer_that_is_no_init_status_is_an_error(response: object) -> None:
    with pytest.raises(ValueError, match=r"^no init status$"):
        parse_robot_init(response)
