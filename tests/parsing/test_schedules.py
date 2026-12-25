"""What the schedules of a vacuum mean: their time, their clean and their edits.

The entries are made up, in the shape of those a vacuum answered.
"""

from __future__ import annotations

import dataclasses
import json
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from custom_components.roborock_dashboard.parsing.clean_modes import (
    CleanModeFeatures,
    CleanModeUnsupported,
)
from custom_components.roborock_dashboard.parsing.room_settings import (
    RoomValues,
    room_defaults,
    room_modes,
)
from custom_components.roborock_dashboard.parsing.schedules import (
    CleanPlan,
    Difference,
    Once,
    ScheduleEdit,
    ScheduleKind,
    ScheduleShape,
    SentSchedule,
    TurnOnBlock,
    UnsureSave,
    Weekly,
    When,
    change_of,
    cron_of,
    difference,
    edit_of,
    is_stray,
    kind_of,
    made_of,
    next_run,
    offered,
    once_on,
    parse_cron,
    plan_of,
    same_content,
    schedule_defaults,
    schedule_modes,
    schedule_params,
    schedule_version,
    segments_text,
    set_timer_params,
    settles,
    turn_on_block,
    zones_differ,
)
from custom_components.roborock_dashboard.parsing.timers import (
    CleanTimer,
    TimerStatus,
    UnreadTimer,
)
from tests.parsing.test_clean_modes import SAROS_10R

CRON = "30 17 * * 1,2,3,4,5"
AT = time(17, 30)
EVERY_DAY = (0, 1, 2, 3, 4, 5, 6)
NO_ROUTES = dataclasses.replace(
    SAROS_10R,
    is_clean_route_setting_supported=False,
    is_shake_mop_set_supported=False,
)
# A robot with routes whose mode codes carry none.
NO_SHAKE_MOP = dataclasses.replace(SAROS_10R, is_shake_mop_set_supported=False)
NO_SEQUENCE = dataclasses.replace(SAROS_10R, is_clean_then_mop_mode_supported=False)
NO_SMART_PLAN = dataclasses.replace(SAROS_10R, is_smart_clean_mode_set_supported=False)

# As a vacuum gives it back: with the order it adds, and without ``clean_mop``.
SMART = {
    "fan_power": 110,
    "water_box_mode": 209,
    "mop_mode": 306,
    "repeat": 1,
    "segments": "0",
    "clean_order_mode": 0,
    "map_index": -1,
    "seq_type": 0,
}
CUSTOM = SMART | {"fan_power": 106, "water_box_mode": 204, "mop_mode": 302}
# As an edit writes it, with the field the robot adds.
ROOMS = {
    "segments": "16,17",
    "repeat": 1,
    "fan_power": 102,
    "water_box_mode": 235,
    "clean_mop": 1,
    "seq_type": 0,
    "map_index": 0,
    "mop_mode": 300,
    "clean_order_mode": 0,
}
HOME = ROOMS | {"segments": "0", "map_index": -1}


def timer(
    params: object,
    *,
    status: TimerStatus = "on",
    cron: str = CRON,
    method: str = "start_clean",
) -> CleanTimer:
    return CleanTimer("1766570000000", status, cron, method, params)


def without(params: dict[str, Any], key: str) -> dict[str, Any]:
    return {name: value for name, value in params.items() if name != key}


# The time


@pytest.mark.parametrize(
    ("cron", "expected"),
    [
        (CRON, Weekly(AT, (1, 2, 3, 4, 5))),
        ("0 0 * * 0", Weekly(time(0, 0), (0,))),
        ("30 17 * * 5,1,3", Weekly(AT, (1, 3, 5))),
        ("05 07 * * 1", Weekly(time(7, 5), (1,))),
        ("59 23 31 12 *", Once(time(23, 59), 12, 31)),
        ("0 9 29 2 *", Once(time(9, 0), 2, 29)),
    ],
)
def test_a_cron_we_know(cron: str, expected: When) -> None:
    assert parse_cron(cron) == expected


@pytest.mark.parametrize(
    "cron",
    [
        "30 17 * * *",
        "30 17 * * 1-5",
        "30 17 * * 7",
        "30 17 * * 8",
        "30 17 * * 9",
        "30 17 * * 1,1",
        "30 17 31 4 *",
        "30 17 30 2 *",
        "30 17 0 1 *",
        "30 17 1 13 *",
        "30 17 24 12 4",
        "60 1 * * 1",
        "1 24 * * 1",
        "60 1 24 12 *",
        "+5 7 * * 1",
        "05 07 * * 1,",
        "30 17 * * 1 *",
        "0 30 17 * * 1",
        "30 17 ? * 1",
        "30  17 * * 1",
        " 30 17 * * 1",
        "30 17 * * 1\n",
        "",
        "\u0663\u0660 \u0661\u0667 * * 1",
        "30 17 * * \u0661",
    ],
)
def test_a_cron_we_do_not_know(cron: str) -> None:
    assert parse_cron(cron) is None


# 24 December 2026 is a Thursday (4).
@pytest.mark.parametrize(
    ("when", "now", "expected"),
    [
        pytest.param(
            Weekly(AT, (4,)),
            datetime(2026, 12, 24, 10, 0),
            datetime(2026, 12, 24, 17, 30),
            id="today_later",
        ),
        pytest.param(
            Weekly(AT, (4,)),
            datetime(2026, 12, 24, 18, 0),
            datetime(2026, 12, 31, 17, 30),
            id="today_passed",
        ),
        pytest.param(
            Weekly(AT, (4,)),
            datetime(2026, 12, 24, 17, 30),
            datetime(2026, 12, 31, 17, 30),
            id="the_very_minute",
        ),
        pytest.param(
            Weekly(AT, (0, 2)),
            datetime(2026, 12, 24, 10, 0),
            datetime(2026, 12, 27, 17, 30),
            id="sunday_is_0",
        ),
        pytest.param(
            Weekly(AT, (5,)),
            datetime(2026, 12, 31, 18, 0),
            datetime(2027, 1, 1, 17, 30),
            id="over_new_year",
        ),
        pytest.param(
            Weekly(time(23, 59), EVERY_DAY),
            datetime(2026, 12, 24, 23, 59, 30),
            datetime(2026, 12, 25, 23, 59),
            id="every_day_before_midnight",
        ),
        pytest.param(
            Once(AT, 12, 24),
            datetime(2026, 12, 24, 10, 0),
            datetime(2026, 12, 24, 17, 30),
            id="once_today_later",
        ),
        pytest.param(
            Once(AT, 12, 24), datetime(2026, 12, 24, 17, 30), None, id="once_passed"
        ),
        pytest.param(
            Once(AT, 12, 25),
            datetime(2026, 12, 24, 18, 0),
            datetime(2026, 12, 25, 17, 30),
            id="once_tomorrow",
        ),
        pytest.param(
            Once(AT, 12, 26),
            datetime(2026, 12, 24, 10, 0),
            datetime(2026, 12, 26, 17, 30),
            id="once_the_day_after_tomorrow",
        ),
        pytest.param(
            Once(AT, 12, 27), datetime(2026, 12, 24, 10, 0), None, id="once_later"
        ),
        pytest.param(
            Once(AT, 1, 1),
            datetime(2026, 12, 31, 18, 0),
            datetime(2027, 1, 1, 17, 30),
            id="once_in_the_next_year",
        ),
    ],
)
def test_next_run(when: When, now: datetime, expected: datetime | None) -> None:
    assert next_run(when, now) == expected


ONCE_DATES = json.loads(
    (Path(__file__).parents[1] / "fixtures/websocket/once_dates.json").read_text()
)


@pytest.mark.parametrize("row", ONCE_DATES, ids=[row["now"] for row in ONCE_DATES])
def test_the_dates_of_one_that_runs_once(row: dict[str, Any]) -> None:
    """The same table as in the card."""
    now, at = datetime.fromisoformat(row["now"]), time.fromisoformat(row["time"])
    ahead = {}
    for text in row["ahead"]:
        month, day = map(int, text.split("-"))
        run = next_run(Once(at, month, day), now)
        ahead[text] = run and (run.date() - now.date()).days
    assert ahead == row["ahead"]
    saves = date.fromisoformat(row["saves"])
    for days in range(-1, 4):
        asked = now.date() + timedelta(days=days)
        stored = once_on(at, asked, now, margin=timedelta(seconds=120))
        assert (stored is not None) is (asked == saves)


NOON = datetime(2026, 12, 24, 12, 0)


@pytest.mark.parametrize(
    ("at", "asked", "now", "goes"),
    [
        pytest.param(AT, date(2026, 12, 24), NOON, True, id="today"),
        # Its next time is still today.
        pytest.param(AT, date(2026, 12, 25), NOON, False, id="too_early"),
        pytest.param(AT, date(2026, 12, 23), NOON, False, id="yesterday"),
        pytest.param(AT, date(2026, 12, 26), NOON, False, id="in_two_days"),
        pytest.param(AT, date(2027, 12, 24), NOON, False, id="in_a_year"),
        pytest.param(time(9), date(2026, 12, 25), NOON, True, id="tomorrow"),
        pytest.param(time(9), date(2026, 12, 24), NOON, False, id="passed"),
        pytest.param(time(12), date(2026, 12, 24), NOON, False, id="now"),
        pytest.param(time(12), date(2026, 12, 25), NOON, True, id="now_tomorrow"),
        pytest.param(time(12, 2), date(2026, 12, 24), NOON, True, id="in_120_s"),
        pytest.param(
            time(12, 2),
            date(2026, 12, 24),
            NOON + timedelta(seconds=1),
            False,
            id="in_119_s",
        ),
        # The next one far enough away counts.
        pytest.param(
            time(12, 2),
            date(2026, 12, 25),
            NOON + timedelta(seconds=1),
            True,
            id="in_119_s_so_tomorrow",
        ),
        pytest.param(
            time(0, 1),
            date(2026, 12, 25),
            datetime(2026, 12, 24, 23, 59),
            True,
            id="over_midnight",
        ),
        pytest.param(
            time(0, 0),
            date(2026, 12, 25),
            datetime(2026, 12, 24, 23, 59),
            False,
            id="over_midnight_too_late",
        ),
        pytest.param(
            time(0, 0),
            date(2026, 12, 26),
            datetime(2026, 12, 24, 23, 59),
            True,
            id="over_midnight_so_the_day_after",
        ),
        pytest.param(
            time(7),
            date(2027, 1, 1),
            datetime(2026, 12, 31, 20, 0),
            True,
            id="over_new_year",
        ),
        pytest.param(
            time(7),
            date(2026, 1, 1),
            datetime(2026, 12, 31, 20, 0),
            False,
            id="new_year_of_another_year",
        ),
        pytest.param(
            time(7),
            date(2028, 2, 29),
            datetime(2028, 2, 28, 20, 0),
            True,
            id="leap_day",
        ),
        # An hour that the clock change in Warsaw skips is taken as written.
        pytest.param(
            time(2, 30),
            date(2027, 3, 28),
            datetime(2027, 3, 27, 20, 0),
            True,
            id="skipped_hour",
        ),
    ],
)
def test_once_on(at: time, asked: date, now: datetime, goes: bool) -> None:
    expected = Once(at, asked.month, asked.day) if goes else None
    assert once_on(at, asked, now, margin=timedelta(seconds=120)) == expected


# The clean


@pytest.mark.parametrize(
    ("method", "expected"),
    [("start_clean", "clean"), ("start_patrol", "patrol"), ("start_dance", "other")],
)
def test_kind_of(method: str, expected: ScheduleKind) -> None:
    assert kind_of(timer(ROOMS, method=method)) == expected


NORMAL = RoomValues("vac_and_mop", 102, 235, 300, 1)


@pytest.mark.parametrize(
    ("params", "features", "expected"),
    [
        pytest.param(
            SMART,
            SAROS_10R,
            CleanPlan((), None, RoomValues("smart_mode", 110, 209, 306, 1)),
            id="smart_plan",
        ),
        pytest.param(ROOMS, SAROS_10R, CleanPlan((16, 17), 0, NORMAL), id="rooms"),
        pytest.param(
            ROOMS | {"segments": "32,1", "map_index": 3},
            SAROS_10R,
            CleanPlan((32, 1), 3, NORMAL),
            id="rooms_in_their_order",
        ),
        pytest.param(
            HOME | {"segments": "ok", "map_index": 2},
            SAROS_10R,
            CleanPlan((), None, NORMAL),
            id="the_whole_home_has_no_map",
        ),
        pytest.param(
            without(ROOMS, "map_index"),
            SAROS_10R,
            CleanPlan((16, 17), None, NORMAL),
            id="no_map",
        ),
        pytest.param(
            ROOMS | {"map_index": -1},
            SAROS_10R,
            CleanPlan((16, 17), None, NORMAL),
            id="any_map",
        ),
        pytest.param(
            ROOMS | {"map_index": "0"},
            SAROS_10R,
            CleanPlan((16, 17), None, NORMAL),
            id="a_map_as_text",
        ),
        pytest.param(
            ROOMS | {"seq_type": 1, "repeat": 2},
            SAROS_10R,
            CleanPlan((16, 17), 0, RoomValues("vac_then_mop", 102, 235, 300, 2)),
            id="passes_and_sequence",
        ),
        pytest.param(
            without(without(ROOMS, "repeat"), "seq_type"),
            SAROS_10R,
            CleanPlan((16, 17), 0, NORMAL),
            id="without_passes_and_sequence",
        ),
        pytest.param(
            ROOMS | {"fan_power": 999},
            SAROS_10R,
            CleanPlan((16, 17), 0, RoomValues(None, 999, 235, 300, 1)),
            id="no_mode",
        ),
        pytest.param(
            without(ROOMS, "mop_mode"),
            NO_ROUTES,
            CleanPlan((16, 17), 0, dataclasses.replace(NORMAL, route=None)),
            id="no_routes",
        ),
    ],
)
def test_plan_of(
    params: object, features: CleanModeFeatures, expected: CleanPlan
) -> None:
    assert plan_of(timer(params), features) == expected


@pytest.mark.parametrize(
    "params",
    [
        *(
            ROOMS | {"segments": segments}
            for segments in (
                "",
                [16],
                "16,16",
                "0,16",
                "33",
                "016",
                "16,",
                "16, 17",
                "16\n",
                "\u0661\u0666",
                16,
                None,
            )
        ),
        without(ROOMS, "segments"),
        without(ROOMS, "fan_power"),
        without(ROOMS, "water_box_mode"),
        without(ROOMS, "mop_mode"),
        ROOMS | {"fan_power": "102"},
        ROOMS | {"water_box_mode": True},
        ROOMS | {"mop_mode": None},
        ROOMS | {"repeat": "1"},
        ROOMS | {"seq_type": None},
        '{"segments": "0"}',
        [ROOMS],
        None,
    ],
)
def test_no_plan_of_what_we_do_not_understand(params: object) -> None:
    assert plan_of(timer(params), SAROS_10R) is None


def test_no_plan_of_a_patrol() -> None:
    assert plan_of(timer(ROOMS, method="start_patrol"), SAROS_10R) is None


# The edits


def edit(
    params: object,
    features: CleanModeFeatures = SAROS_10R,
    *,
    status: TimerStatus = "on",
    cron: str = CRON,
    current_map: int | None = 0,
) -> ScheduleEdit:
    entry = timer(params, status=status, cron=cron)
    return edit_of(entry, plan_of(entry, features), features, current_map=current_map)


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        pytest.param(HOME, "all", id="whole_home"),
        pytest.param(ROOMS, "all", id="rooms"),
        *(
            pytest.param(without(HOME, key), "all", id=f"without_{key}")
            for key in (
                "repeat",
                "seq_type",
                "map_index",
                "clean_mop",
                "clean_order_mode",
            )
        ),
        *(
            pytest.param(without(HOME, key), "none", id=f"without_{key}")
            for key in ("segments", "fan_power", "water_box_mode", "mop_mode")
        ),
        pytest.param(HOME | {"mop_template_id": 0}, "none", id="unknown_key"),
        pytest.param(ROOMS | {"new_segments": []}, "none", id="new_segments"),
        pytest.param(HOME | {"clean_mop": 0}, "none", id="clean_mop_0"),
        pytest.param(HOME | {"clean_mop": 2}, "none", id="clean_mop_2"),
        pytest.param(HOME | {"clean_mop": True}, "none", id="clean_mop_true"),
        pytest.param(HOME | {"clean_order_mode": 1}, "none", id="clean_order_1"),
        pytest.param(HOME | {"clean_order_mode": False}, "none", id="clean_order_no"),
        pytest.param(HOME | {"map_index": 0}, "none", id="whole_home_of_a_map"),
        pytest.param(HOME | {"map_index": "0"}, "none", id="map_as_text"),
        pytest.param(HOME | {"repeat": 2}, "all", id="passes_2"),
        pytest.param(HOME | {"repeat": 3}, "none", id="passes_3"),
        pytest.param(HOME | {"water_box_mode": 207}, "none", id="water_not_offered"),
        pytest.param(HOME | {"fan_power": 999}, "none", id="no_mode"),
        pytest.param(HOME | {"seq_type": 1}, "all", id="vac_then_mop"),
        pytest.param(HOME | {"seq_type": 2}, "none", id="unknown_sequence"),
        pytest.param(SMART, "all", id="smart_plan"),
        pytest.param(SMART | {"repeat": 2}, "none", id="smart_plan_passes_2"),
        pytest.param(CUSTOM | {"repeat": 2}, "none", id="custom_passes_2"),
        pytest.param(SMART | {"seq_type": 1}, "none", id="smart_plan_in_sequence"),
        pytest.param(SMART | {"fan_power": 102}, "none", id="smart_plan_in_part"),
        pytest.param(
            SMART | {"segments": "16", "map_index": 0}, "none", id="smart_plan_rooms"
        ),
        pytest.param(CUSTOM, "time", id="custom"),
        pytest.param(CUSTOM | {"mop_mode": 300}, "none", id="custom_in_part"),
        pytest.param(
            CUSTOM | {"segments": "16", "map_index": 0}, "none", id="custom_rooms"
        ),
    ],
)
def test_edit_of(params: object, expected: ScheduleEdit) -> None:
    assert edit(params) == expected


@pytest.mark.parametrize(
    ("params", "status", "current_map", "expected"),
    [
        (ROOMS, "off", 0, "all"),
        (ROOMS, "on", 1, "none"),
        (ROOMS, "off", 1, "none"),
        (ROOMS, "on", None, "none"),
        (ROOMS, "disable", 1, "all"),
        (ROOMS, "disable", None, "all"),
        (without(ROOMS, "map_index"), "disable", 0, "all"),
        (ROOMS | {"map_index": -1}, "disable", 0, "all"),
        (ROOMS | {"map_index": "0"}, "disable", 0, "none"),
        # A map that is not told is not the one that is not known.
        (without(ROOMS, "map_index"), "on", None, "none"),
        (without(ROOMS, "map_index"), "on", 0, "none"),
        (HOME, "on", None, "all"),
    ],
)
def test_rooms_are_edited_on_their_map_only(
    params: object,
    status: TimerStatus,
    current_map: int | None,
    expected: ScheduleEdit,
) -> None:
    assert edit(params, status=status, current_map=current_map) == expected


@pytest.mark.parametrize("params", [HOME, SMART, CUSTOM])
def test_no_edit_without_a_time_we_can_read(params: object) -> None:
    assert edit(params, cron="30 17 * * 1-5") == "none"


def test_no_edit_of_what_the_robot_does_not_offer() -> None:
    plain = without(HOME, "mop_mode")
    assert edit(plain, NO_ROUTES) == "all"
    assert edit(HOME, NO_ROUTES) == "none"
    assert edit(HOME, NO_SEQUENCE) == "all"
    assert edit(HOME | {"seq_type": 1}, NO_SEQUENCE) == "none"
    assert edit(SMART, NO_SMART_PLAN) == "none"


@pytest.mark.parametrize("params", [SMART, CUSTOM])
def test_no_edit_of_a_mode_whose_codes_have_no_route(params: object) -> None:
    """Its route cannot be compared, so an edit could change it unseen."""
    assert plan_of(timer(params), NO_SHAKE_MOP) is not None
    assert edit(params, NO_SHAKE_MOP) == "none"
    assert edit(HOME, NO_SHAKE_MOP) == "all"


# The version and the zones


def test_version_has_the_status() -> None:
    entry = timer(ROOMS)
    version = schedule_version(entry)
    assert len(version) == 16
    assert int(version, 16) >= 0
    others = [
        dataclasses.replace(entry, id="1766570000001"),
        dataclasses.replace(entry, status="off"),
        dataclasses.replace(entry, cron="31 17 * * 1"),
        dataclasses.replace(entry, method="start_patrol"),
        dataclasses.replace(entry, params=ROOMS | {"repeat": 2}),
    ]
    assert len({version, *map(schedule_version, others)}) == 6


def test_version_does_not_follow_the_order_of_the_fields() -> None:
    turned = dict(reversed(ROOMS.items()))
    assert schedule_version(timer(turned)) == schedule_version(timer(ROOMS))


@pytest.mark.parametrize(
    ("other", "now", "expected"),
    [
        ("Europe/Berlin", datetime(2026, 12, 24, 12, tzinfo=UTC), False),
        ("Europe/London", datetime(2026, 12, 24, 12, tzinfo=UTC), True),
        # Warsaw goes to summer time on 28 March 2027, Lagos never does.
        ("Africa/Lagos", datetime(2027, 3, 20, 12, tzinfo=UTC), False),
        ("Africa/Lagos", datetime(2027, 3, 21, 12, tzinfo=UTC), True),
        ("Africa/Lagos", datetime(2027, 3, 25, 12, tzinfo=UTC), True),
        # Still apart for an hour of the last night of summer time.
        ("Africa/Lagos", datetime(2026, 10, 25, 0, 30, tzinfo=UTC), True),
        ("Africa/Lagos", datetime(2026, 10, 25, 1, 30, tzinfo=UTC), False),
    ],
)
def test_zones_differ(other: str, now: datetime, expected: bool) -> None:
    warsaw = ZoneInfo("Europe/Warsaw")
    assert zones_differ(warsaw, ZoneInfo(other), now) is expected
    assert zones_differ(ZoneInfo(other), warsaw, now) is expected


# What cannot be turned on

NOON = datetime(2026, 12, 7, 12, 0)
MARGIN = timedelta(minutes=2)


def block(
    entry: CleanTimer,
    *,
    current_map: int | None = 0,
    rooms: frozenset[int] | None = frozenset({16, 17}),
    now: datetime | None = NOON,
) -> TurnOnBlock | None:
    return turn_on_block(
        entry,
        plan_of(entry, SAROS_10R),
        current_map=current_map,
        rooms=rooms,
        now=now,
        margin=MARGIN,
    )


def test_the_first_reason_counts() -> None:
    gone = ROOMS | {"segments": "16,30"}
    once = "0 11 7 12 *"
    assert block(timer(gone, status="disable", cron=once)) == "disable"
    assert block(timer(gone, status="off", cron=once), now=None) == "rooms_gone"
    assert block(timer(HOME, status="off", cron=once), now=None) == "zone_unknown"
    assert block(timer(HOME, status="off", cron=once)) == "time_passed"


@pytest.mark.parametrize(
    ("current_map", "rooms"), [(1, frozenset({16})), (None, frozenset()), (0, None)]
)
def test_rooms_count_only_on_their_own_map(
    current_map: int | None, rooms: frozenset[int] | None
) -> None:
    entry = timer(ROOMS, status="off")
    assert block(entry, current_map=current_map, rooms=rooms) is None
    assert block(entry, rooms=frozenset({16})) == "rooms_gone"


@pytest.mark.parametrize(
    ("cron", "now", "expected"),
    [
        ("2 12 7 12 *", NOON, None),
        ("2 12 7 12 *", NOON + timedelta(seconds=1), "time_passed"),
        ("0 12 7 12 *", NOON, "time_passed"),
        ("59 23 8 12 *", NOON, None),
        ("0 12 9 12 *", NOON, None),
        ("0 12 10 12 *", NOON, "time_passed"),
        ("1 0 1 1 *", datetime(2026, 12, 31, 23, 59), None),
        # A week's times and one we cannot read need neither the zone nor the time.
        (CRON, None, None),
        ("0 12 * * 1-5", None, None),
    ],
)
def test_one_that_runs_once_needs_time(
    cron: str, now: datetime | None, expected: TurnOnBlock | None
) -> None:
    assert block(timer(HOME, status="off", cron=cron), now=now) == expected


def test_what_is_not_understood_can_be_turned_on() -> None:
    entry = timer(None, status="off", method="start_patrol")
    assert block(entry) is None


# What is written

WEEKDAYS = Weekly(AT, (1, 2, 3, 4, 5))
SHAPE = ScheduleShape(SAROS_10R, maps=True)
SMART_PLAN = RoomValues("smart_mode", 110, 209, 306, 1)
CUSTOMIZED = RoomValues("custom", 106, 204, 302, 1)


@pytest.mark.parametrize(
    ("rooms", "map_flag", "segments", "index"),
    [
        (None, None, "0", -1),
        # The whole home goes for any map, whatever the current one is.
        (None, 2, "0", -1),
        ((16, 17), 0, "16,17", 0),
    ],
)
def test_the_whole_command(
    rooms: tuple[int, ...] | None, map_flag: int | None, segments: str, index: int
) -> None:
    params = schedule_params(rooms, map_flag, NORMAL, SHAPE)
    command = set_timer_params("1766570000000", WEEKDAYS, params)
    assert json.dumps(command) == (
        '[["1766570000000", ["30 17 * * 1,2,3,4,5", ["start_clean", '
        f'{{"segments": "{segments}", "repeat": 1, "fan_power": 102, '
        '"water_box_mode": 235, "clean_mop": 1, "seq_type": 0, '
        f'"map_index": {index}, "mop_mode": 300}}]]]]'
    )


def test_the_params_of_other_values() -> None:
    whole = schedule_params(None, None, NORMAL, SHAPE)
    sequence = dataclasses.replace(NORMAL, mode="vac_then_mop")
    assert schedule_params(None, None, sequence, SHAPE) == whole | {"seq_type": 1}
    codes = {"fan_power": 110, "water_box_mode": 209, "mop_mode": 306}
    assert schedule_params(None, None, SMART_PLAN, SHAPE) == whole | codes
    twice = dataclasses.replace(NORMAL, passes=2)
    assert schedule_params(None, None, twice, SHAPE) == whole | {"repeat": 2}


@pytest.mark.parametrize(
    ("shape", "left_out"),
    [
        (ScheduleShape(NO_ROUTES, maps=True), "mop_mode"),
        (ScheduleShape(NO_SEQUENCE, maps=True), "seq_type"),
        (ScheduleShape(SAROS_10R, maps=False), "map_index"),
    ],
)
def test_the_params_a_robot_does_not_take(shape: ScheduleShape, left_out: str) -> None:
    whole = schedule_params(None, None, NORMAL, SHAPE)
    params = schedule_params(None, None, NORMAL, shape)
    assert list(params.items()) == list(without(whole, left_out).items())


@pytest.mark.parametrize("map_flag", [None, -1])
def test_rooms_need_their_map(map_flag: int | None) -> None:
    with pytest.raises(ValueError, match="no map"):
        schedule_params((16,), map_flag, NORMAL, SHAPE)


def test_segments_text() -> None:
    assert segments_text(None) == "0"
    assert segments_text((17, 1, 32)) == "17,1,32"
    assert segments_text([16]) == "16"


@pytest.mark.parametrize("rooms", [(), [], (0,), (16, 0), (16, 16), (33,), (-1,)])
def test_what_is_no_rooms_never_becomes_the_whole_home(rooms: Any) -> None:
    with pytest.raises(ValueError, match="no rooms"):
        segments_text(rooms)
    with pytest.raises(ValueError, match="no rooms"):
        schedule_params(rooms, 0, NORMAL, SHAPE)


@pytest.mark.parametrize(
    ("when", "expected"),
    [
        (Weekly(AT, EVERY_DAY), "30 17 * * 0,1,2,3,4,5,6"),
        (Weekly(time(7, 5), (5, 1)), "5 7 * * 1,5"),
        (Once(time(0, 0), 2, 29), "0 0 29 2 *"),
    ],
)
def test_cron_of(when: When, expected: str) -> None:
    assert cron_of(when) == expected


@pytest.mark.parametrize(
    "when",
    [*(Weekly(AT, (day,)) for day in EVERY_DAY), WEEKDAYS, Once(time(23, 59), 12, 31)],
)
def test_a_time_is_read_as_it_was_written(when: When) -> None:
    assert parse_cron(cron_of(when)) == when


@pytest.mark.parametrize(
    "when", [Weekly(AT, ()), Weekly(AT, (7,)), Weekly(AT, (1, 1)), Once(AT, 2, 30)]
)
def test_no_cron_of_what_is_no_time(when: When) -> None:
    with pytest.raises(ValueError, match="no time"):
        cron_of(when)


# What is offered


def test_schedule_modes() -> None:
    assert schedule_modes(SAROS_10R) == (
        "smart_mode",
        "vac_then_mop",
        "vac_and_mop",
        "mop",
        "vacuum",
    )
    assert schedule_modes(NO_SMART_PLAN) == room_modes(NO_SMART_PLAN)
    # The code of its route is not known there, so it could not be written.
    assert schedule_modes(NO_SHAKE_MOP) == room_modes(NO_SHAKE_MOP)


@pytest.mark.parametrize("features", [SAROS_10R, NO_SMART_PLAN, NO_SHAKE_MOP])
def test_what_a_mode_starts_with_can_be_saved(features: CleanModeFeatures) -> None:
    for mode in schedule_modes(features):
        assert offered(schedule_defaults(mode, features), None, features, before=None)


def test_smart_plan_starts_with_its_own_codes() -> None:
    assert schedule_defaults("smart_mode", SAROS_10R) == SMART_PLAN
    for mode, features in (("smart_mode", NO_SMART_PLAN), ("custom", SAROS_10R)):
        with pytest.raises(CleanModeUnsupported):
            schedule_defaults(mode, features)


@pytest.mark.parametrize("rooms", [None, (16,)])
def test_the_modes_of_a_room_are_offered(rooms: tuple[int, ...] | None) -> None:
    modes = room_modes(SAROS_10R)
    assert len(modes) == 4
    for mode in modes:
        values = room_defaults(mode, SAROS_10R)
        assert offered(values, rooms, SAROS_10R, before=None)


@pytest.mark.parametrize(
    "change",
    [
        {"fan": 100},
        {"fan": 105},
        {"water": 220},
        {"water": 251},
        {"route": 299},
        {"route": None},
        {"passes": 0},
        {"passes": 3},
        {"mode": None},
    ],
)
def test_a_value_outside_is_not_offered(change: dict[str, Any]) -> None:
    values = dataclasses.replace(NORMAL, **change)
    assert not offered(values, None, SAROS_10R, before=None)
    # Nor when the entry has it already.
    before = CleanPlan((), None, values)
    assert not offered(values, None, SAROS_10R, before=before)


def test_smart_plan_is_offered_for_the_whole_home_with_its_codes() -> None:
    assert offered(SMART_PLAN, None, SAROS_10R, before=None)
    assert not offered(SMART_PLAN, (16,), SAROS_10R, before=None)
    assert not offered(SMART_PLAN, (), SAROS_10R, before=None)
    assert not offered(SMART_PLAN, None, NO_SMART_PLAN, before=None)
    changes: list[dict[str, Any]] = [
        {"fan": 102},
        {"water": 200},
        {"route": 300},
        {"passes": 2},
    ]
    for change in changes:
        values = dataclasses.replace(SMART_PLAN, **change)
        assert not offered(values, None, SAROS_10R, before=None)


def test_no_smart_plan_whose_route_is_not_known() -> None:
    without_route = dataclasses.replace(SMART_PLAN, route=None)
    assert not offered(SMART_PLAN, None, NO_SHAKE_MOP, before=None)
    assert not offered(without_route, None, NO_SHAKE_MOP, before=None)
    assert offered(without_route, None, NO_ROUTES, before=None)


def test_custom_is_only_kept() -> None:
    before = CleanPlan((), None, CUSTOMIZED)
    assert offered(CUSTOMIZED, None, SAROS_10R, before=before)
    assert not offered(CUSTOMIZED, None, SAROS_10R, before=None)
    assert not offered(CUSTOMIZED, (16,), SAROS_10R, before=before)
    of_rooms = CleanPlan((16,), 0, CUSTOMIZED)
    assert not offered(CUSTOMIZED, None, SAROS_10R, before=of_rooms)
    normal = CleanPlan((), None, NORMAL)
    assert not offered(CUSTOMIZED, None, SAROS_10R, before=normal)
    other = dataclasses.replace(CUSTOMIZED, route=300)
    for had in (before, CleanPlan((), None, other)):
        assert not offered(other, None, SAROS_10R, before=had)


ONE_PASS = dataclasses.replace(SAROS_10R, is_clean_count_setting_supported=False)


def test_more_passes_only_on_a_robot_that_keeps_them() -> None:
    twice = dataclasses.replace(NORMAL, passes=2)
    assert offered(twice, None, SAROS_10R, before=None)
    assert offered(NORMAL, None, ONE_PASS, before=None)
    assert not offered(twice, None, ONE_PASS, before=None)
    once = CleanPlan((), None, NORMAL)
    assert not offered(twice, None, ONE_PASS, before=once)
    # An entry that has them already keeps them, and gets no others.
    before = CleanPlan((), None, twice)
    assert offered(twice, None, ONE_PASS, before=before)
    assert offered(NORMAL, None, ONE_PASS, before=before)
    for passes in (0, 3):
        other = dataclasses.replace(NORMAL, passes=passes)
        assert not offered(other, None, ONE_PASS, before=before)


# What the robot made of it


def sent(rooms: tuple[int, ...] | None = (16, 17)) -> SentSchedule:
    return CRON, schedule_params(rooms, 0, NORMAL, SHAPE)


# The robot adds the order and leaves ``clean_mop`` out.
FILLED_IN = without(ROOMS, "clean_mop")
HOME_FILLED_IN = without(HOME, "clean_mop")


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        pytest.param(FILLED_IN, None, id="filled_in"),
        pytest.param(sent()[1], None, id="as_sent"),
        pytest.param(FILLED_IN | {"segments": "17,16"}, None, id="other_order"),
        pytest.param({"segments": "16,17"}, None, id="only_the_rooms"),
        pytest.param(FILLED_IN | {"own": [None]}, None, id="something_added"),
        pytest.param(FILLED_IN | {"segments": "0"}, "time_or_place", id="whole_home"),
        pytest.param(FILLED_IN | {"segments": "ok"}, "time_or_place", id="ok"),
        pytest.param(FILLED_IN | {"segments": "16"}, "time_or_place", id="one_less"),
        pytest.param(
            FILLED_IN | {"segments": "16,17,18"}, "time_or_place", id="one_more"
        ),
        pytest.param(
            FILLED_IN | {"segments": "16,17,17"}, "time_or_place", id="one_twice"
        ),
        pytest.param(FILLED_IN | {"segments": ""}, "time_or_place", id="no_room"),
        pytest.param(
            FILLED_IN | {"segments": [16, 17]}, "time_or_place", id="rooms_as_list"
        ),
        pytest.param(FILLED_IN | {"segments": None}, "time_or_place", id="rooms_none"),
        pytest.param(
            without(FILLED_IN, "segments"), "time_or_place", id="rooms_missing"
        ),
        pytest.param(without(FILLED_IN, "map_index"), None, id="map_missing"),
        pytest.param(FILLED_IN | {"map_index": 1}, "time_or_place", id="other_map"),
        pytest.param(FILLED_IN | {"map_index": -1}, "time_or_place", id="any_map"),
        pytest.param(FILLED_IN | {"map_index": None}, "time_or_place", id="map_none"),
        pytest.param(FILLED_IN | {"map_index": "0"}, "time_or_place", id="map_text"),
        pytest.param(FILLED_IN | {"map_index": False}, "time_or_place", id="map_no"),
        pytest.param(FILLED_IN | {"water_box_mode": 225}, "settings", id="water"),
        pytest.param(FILLED_IN | {"fan_power": "102"}, "settings", id="fan_as_text"),
        pytest.param(FILLED_IN | {"mop_mode": None}, "settings", id="route_none"),
        pytest.param(FILLED_IN | {"repeat": True}, "settings", id="passes_true"),
        pytest.param(FILLED_IN | {"seq_type": 1}, "settings", id="sequence"),
        pytest.param(FILLED_IN | {"clean_mop": 0}, "settings", id="clean_mop"),
        pytest.param(
            FILLED_IN | {"water_box_mode": 225, "map_index": 1},
            "time_or_place",
            id="water_and_map",
        ),
        pytest.param(None, "time_or_place", id="no_params"),
        pytest.param({}, "time_or_place", id="empty_params"),
        pytest.param([FILLED_IN], "time_or_place", id="params_as_list"),
        pytest.param(json.dumps(FILLED_IN), "time_or_place", id="params_as_text"),
    ],
)
def test_difference(params: object, expected: Difference | None) -> None:
    assert difference(sent(), timer(params)) == expected
    # Whether it is on does not count.
    assert difference(sent(), timer(params, status="off")) == expected


@pytest.mark.parametrize("cron", ["31 17 * * 1,2,3,4,5", "30 17 * * 1", "", "* * *"])
def test_another_time_is_a_difference(cron: str) -> None:
    for params in (FILLED_IN, FILLED_IN | {"water_box_mode": 225}):
        assert difference(sent(), timer(params, cron=cron)) == "time_or_place"


def test_a_date_is_no_weekday() -> None:
    once = ("30 17 5 1 *", sent()[1])
    assert difference(once, timer(FILLED_IN, cron="30 17 5 1 *")) is None
    assert difference(once, timer(FILLED_IN, cron="30 17 * * 1,5")) == "time_or_place"


def test_the_order_of_the_days_is_no_difference() -> None:
    assert difference(sent(), timer(FILLED_IN, cron="30 17 * * 5,4,3,2,1")) is None


@pytest.mark.parametrize("method", ["start_patrol", "start_dance", ""])
def test_another_method_is_a_difference(method: str) -> None:
    assert difference(sent(), timer(FILLED_IN, method=method)) == "time_or_place"


@pytest.mark.parametrize(
    ("change", "expected"),
    [
        ({}, None),
        ({"segments": "ok"}, None),
        ({"segments": "16"}, "time_or_place"),
        ({"map_index": 0}, "time_or_place"),
    ],
)
def test_difference_of_the_whole_home(
    change: dict[str, Any], expected: Difference | None
) -> None:
    found = timer(HOME_FILLED_IN | change)
    assert difference(sent(None), found) == expected


def test_a_map_that_was_not_sent_is_no_difference() -> None:
    params = schedule_params(None, None, NORMAL, ScheduleShape(SAROS_10R, maps=False))
    assert difference((CRON, params), timer(HOME_FILLED_IN | {"map_index": 3})) is None


BEFORE = timer(HOME_FILLED_IN, cron="0 9 * * 6")


@pytest.mark.parametrize("before", [None, BEFORE])
@pytest.mark.parametrize(
    ("found", "expected"),
    [
        pytest.param(timer(FILLED_IN), False, id="as_sent"),
        pytest.param(timer(HOME_FILLED_IN), True, id="the_whole_home"),
        pytest.param(timer(FILLED_IN, cron="0 3 * * 1"), True, id="another_time"),
        pytest.param(timer(FILLED_IN, cron="every night"), True, id="no_time"),
        pytest.param(timer(None), True, id="no_params"),
        pytest.param(timer(HOME_FILLED_IN, status="off"), False, id="off"),
        pytest.param(timer(HOME_FILLED_IN, status="disable"), False, id="disabled"),
        pytest.param(timer(FILLED_IN | {"repeat": 2}), False, id="settings"),
        pytest.param(UnreadTimer("1766570000000"), True, id="unread"),
    ],
)
def test_is_stray(
    found: CleanTimer | UnreadTimer, expected: bool, before: CleanTimer | None
) -> None:
    assert is_stray(UnsureSave(sent(), before), found) is expected


@pytest.mark.parametrize(
    ("was", "status", "expected"),
    [
        ("on", "on", False),
        ("on", "off", False),
        ("off", "off", False),
        ("off", "on", True),
        ("disable", "on", True),
    ],
)
def test_the_entry_before_is_a_stray_only_when_it_came_on(
    was: TimerStatus, status: TimerStatus, expected: bool
) -> None:
    before = dataclasses.replace(BEFORE, status=was)
    found = dataclasses.replace(BEFORE, status=status)
    assert is_stray(UnsureSave(sent(), before), found) is expected


def test_an_entry_that_came_on_as_asked_is_no_stray() -> None:
    before = timer(FILLED_IN | {"water_box_mode": 225}, status="off")
    found = dataclasses.replace(before, status="on")
    assert not is_stray(UnsureSave(sent(), before), found)


@pytest.mark.parametrize(
    "change",
    [
        {"cron": "0 3 * * 6"},
        {"method": "start_patrol"},
        {"params": HOME_FILLED_IN | {"repeat": 2}},
    ],
)
def test_an_entry_near_the_one_before_is_a_stray(change: dict[str, Any]) -> None:
    found = dataclasses.replace(BEFORE, **change)
    assert is_stray(UnsureSave(sent(), BEFORE), found)


@pytest.mark.parametrize(
    ("found", "expected"),
    [
        (timer(FILLED_IN), True),
        (timer(FILLED_IN, status="off"), True),
        (timer(FILLED_IN | {"water_box_mode": 200}), True),
        # A stray, and the same once it cannot start.
        (timer(FILLED_IN, cron="0 3 * * 6"), False),
        (timer(FILLED_IN, cron="0 3 * * 6", status="off"), True),
        (timer(FILLED_IN, cron="0 3 * * 6", status="disable"), True),
        (UnreadTimer("1766570000000"), False),
        # The content of before: the save may still arrive.
        (BEFORE, False),
        (dataclasses.replace(BEFORE, status="off"), False),
    ],
)
def test_settles(found: CleanTimer | UnreadTimer, expected: bool) -> None:
    assert settles(UnsureSave(sent(), BEFORE), found) is expected


def test_the_content_of_before_settles_only_as_sent() -> None:
    as_sent = timer(FILLED_IN, status="disable")
    came_on = dataclasses.replace(as_sent, status="on")
    assert settles(UnsureSave(sent(), as_sent), came_on)
    # Exactly the entry of before shows no save.
    assert not settles(UnsureSave(sent(), as_sent), as_sent)
    settings = timer(FILLED_IN | {"water_box_mode": 200})
    assert not settles(UnsureSave(sent(), settings), settings)
    assert settles(UnsureSave(sent(), None), settings)


@pytest.mark.parametrize(
    ("key", "expected"),
    [
        ("repeat", "settings"),
        ("seq_type", "settings"),
        # What the robot does not tell, or what has no value of its own, says nothing.
        ("map_index", None),
        ("clean_mop", None),
        ("mop_mode", None),
    ],
)
def test_an_entry_of_its_own_that_lacks_what_is_asked(
    key: str, expected: Difference | None
) -> None:
    cron, params = sent()
    asked = (cron, params | {"repeat": 2, "seq_type": 1})
    has = FILLED_IN | {"repeat": 2, "seq_type": 1}
    lacking = timer(without(has, key), status="off")
    assert change_of(asked, lacking) == expected
    # Stored by our save it lacks only what the robot leaves out.
    assert difference(asked, lacking) is None
    assert settles(UnsureSave(asked, BEFORE), lacking)
    # The content of before is not of our save, but where it came on with it.
    save, came_on = (
        UnsureSave(asked, lacking),
        dataclasses.replace(lacking, status="on"),
    )
    assert made_of(save, lacking) == expected
    assert settles(save, came_on) is (expected is None)
    assert not is_stray(save, came_on)


def test_an_entry_of_its_own_that_lacks_what_it_does_anyway() -> None:
    lacking = timer({"segments": "0", "fan_power": 102, "water_box_mode": 235})
    assert change_of(sent(None), lacking) is None
    assert change_of(sent(None), timer(HOME | {"repeat": 2})) == "settings"
    assert change_of(sent(None), timer(HOME, cron="0 9 * * 6")) == "time_or_place"
    # Without parameters it says nothing of what it cleans.
    assert change_of(sent(None), timer(None)) == "time_or_place"


def test_same_content() -> None:
    assert same_content(BEFORE, dataclasses.replace(BEFORE, status="off"))
    assert not same_content(BEFORE, dataclasses.replace(BEFORE, method="start_patrol"))
