"""What the schedules of a vacuum mean: their time, their clean and their edits.

The entries are made up, in the shape of those a vacuum answered.
"""

from __future__ import annotations

import dataclasses
from datetime import UTC, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from custom_components.roborock_dashboard.parsing.clean_modes import CleanModeFeatures
from custom_components.roborock_dashboard.parsing.room_settings import RoomValues
from custom_components.roborock_dashboard.parsing.schedules import (
    CleanPlan,
    Once,
    ScheduleEdit,
    ScheduleKind,
    TurnOnBlock,
    Weekly,
    When,
    edit_of,
    kind_of,
    next_run,
    parse_cron,
    plan_of,
    schedule_version,
    turn_on_block,
    zones_differ,
)
from custom_components.roborock_dashboard.parsing.timers import (
    CleanTimer,
    TimerStatus,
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
            Once(AT, 12, 26), datetime(2026, 12, 24, 10, 0), None, id="once_later"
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
        ("0 12 9 12 *", NOON, "time_passed"),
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
