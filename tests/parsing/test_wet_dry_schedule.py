"""The schedule that the app keeps on a wet-dry vacuum, and when it runs."""

from __future__ import annotations

from datetime import UTC, datetime, time
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from custom_components.roborock_dashboard.parsing.wet_dry_schedule import (
    WetDrySchedule,
    is_over,
    next_run,
    schedule_of,
)

WARSAW = ZoneInfo("Europe/Warsaw")
OFF = WetDrySchedule(on=False)
EVERY_DAY = tuple(range(7))


def task(cron: object, *, on: object = True) -> dict[str, Any]:
    return {"id": 1, "on": on, "cron": cron, "dpAction": {"200": 1, "204": 1}}


def at(text: str, *, fold: int = 0) -> datetime:
    """A wall time in Warsaw."""
    return datetime.fromisoformat(text).replace(tzinfo=WARSAW, fold=fold)


@pytest.mark.parametrize(
    ("told", "schedule"),
    [
        ("", OFF),
        ([], OFF),
        ([task("5 14 * * 0,1,2,3,4,5,6", on=False)], OFF),
        ([task("made up", on=False)], OFF),
        ([{"on": False}], OFF),
        (
            [task("5 14 * * 0,1,2,3,4,5,6")],
            WetDrySchedule(on=True, time=time(14, 5), days=EVERY_DAY),
        ),
        ([task("0 9 * * 1")], WetDrySchedule(on=True, time=time(9), days=(1,))),
        ([task("0 9 * * 5,1")], WetDrySchedule(on=True, time=time(9), days=(1, 5))),
        ([task("30 7 2 1 *")], WetDrySchedule(on=True, time=time(7, 30), date=(1, 2))),
        ([task("0 0 29 2 *")], WetDrySchedule(on=True, time=time(0), date=(2, 29))),
    ],
)
def test_a_schedule_that_is_understood(told: object, schedule: WetDrySchedule) -> None:
    assert schedule_of(told) == schedule


@pytest.mark.parametrize(
    "told",
    [
        [task("5 14 * * 1"), task("5 15 * * 1")],
        '[{"id": 1, "on": tr',
        " ",
        None,
        0,
        False,
        {},
        task("5 14 * * 1"),
        ["5 14 * * 1"],
        [{"cron": "5 14 * * 1"}],
        [{"on": True}],
        [task("5 14 * * 1", on=1)],
        [task("5 14 * * 1", on=0)],
        [task("5 14 * * 1", on=None)],
        [task(514)],
        [{"id": 1, "on": True, "cron": "5 14 * * 1"}],
        *(
            [task(cron)]
            for cron in (
                "",
                "5 14 * *",
                "5 14 * * 1 *",
                "60 14 * * 1",
                "5 24 * * 1",
                "5 14 31 4 *",
                "5 14 0 4 *",
                "5 14 1 13 *",
                "5 14 * * 7",
                "5 14 * * 1-5",
                "*/5 14 * * 1",
                "5 */2 * * 1",
                "5 14 1 4 1",
                "5 14 * * *",
                "5 14 1 * *",
                "5 14 * 4 *",
            )
        ),
    ],
)
def test_any_other_value_is_not_understood(told: object) -> None:
    assert schedule_of(told) is None


DAILY = WetDrySchedule(on=True, time=time(14, 5), days=EVERY_DAY)
AT_NIGHT = WetDrySchedule(on=True, time=time(2, 30), days=EVERY_DAY)


@pytest.mark.parametrize(
    ("schedule", "after", "run"),
    [
        (DAILY, "2026-12-31 14:04:59", "2026-12-31T13:05"),
        (DAILY, "2026-12-31 14:05:00", "2027-01-01T13:05"),
        (DAILY, "2026-12-31 14:05:01", "2027-01-01T13:05"),
        # Over midnight, which is not that of UTC.
        (
            WetDrySchedule(on=True, time=time(0, 10), days=EVERY_DAY),
            "2026-12-31 23:59:00",
            "2026-12-31T23:10",
        ),
        # A Thursday: a week when its time has passed.
        (
            WetDrySchedule(on=True, time=time(9), days=(4,)),
            "2026-12-31 08:00:00",
            "2026-12-31T08:00",
        ),
        (
            WetDrySchedule(on=True, time=time(9), days=(4,)),
            "2026-12-31 09:00:00",
            "2027-01-07T08:00",
        ),
        (
            WetDrySchedule(on=True, time=time(9), days=(0, 1)),
            "2026-12-31 09:00:00",
            "2027-01-03T08:00",
        ),
        # The hour that is skipped, and the one that comes twice.
        (AT_NIGHT, "2027-03-27 12:00:00", "2027-03-28T01:30"),
        (AT_NIGHT, "2027-03-28 03:15:00", "2027-03-28T01:30"),
        (AT_NIGHT, "2027-03-28 03:30:00", "2027-03-29T00:30"),
        (AT_NIGHT, "2027-10-30 12:00:00", "2027-10-31T00:30"),
        (AT_NIGHT, "2027-10-31 02:45:00", "2027-11-01T01:30"),
        (
            WetDrySchedule(on=True, time=time(2, 30), date=(3, 28)),
            "2027-03-27 12:00:00",
            "2027-03-28T01:30",
        ),
        (
            WetDrySchedule(on=True, time=time(2, 30), date=(10, 31)),
            "2027-10-30 12:00:00",
            "2027-10-31T00:30",
        ),
        # Once: this year, else the next, and a day that not every year has.
        (
            WetDrySchedule(on=True, time=time(7, 30), date=(1, 2)),
            "2026-12-31 12:00:00",
            "2027-01-02T06:30",
        ),
        (
            WetDrySchedule(on=True, time=time(7, 30), date=(1, 2)),
            "2027-01-02 07:30:00",
            "2028-01-02T06:30",
        ),
        (
            WetDrySchedule(on=True, time=time(7, 30), date=(2, 29)),
            "2026-12-31 12:00:00",
            "2028-02-29T06:30",
        ),
        (
            WetDrySchedule(on=True, time=time(7, 30), date=(2, 29)),
            "2096-03-01 12:00:00",
            "2104-02-29T06:30",
        ),
    ],
)
def test_the_next_run(schedule: WetDrySchedule, after: str, run: str) -> None:
    found = next_run(schedule, at(after))
    assert found == datetime.fromisoformat(run).replace(tzinfo=UTC)
    assert found.tzinfo is UTC


def test_the_second_of_two_same_hours_has_no_run_of_its_own() -> None:
    after = at("2027-10-31 02:15:00", fold=1)
    assert next_run(AT_NIGHT, after) == datetime(2027, 11, 1, 1, 30, tzinfo=UTC)


def test_one_that_is_off_has_no_run() -> None:
    assert next_run(OFF, at("2026-12-31 12:00:00")) is None
    assert is_over(OFF, at("2026-12-31 12:00:00")) is False


@pytest.mark.parametrize(
    ("now", "over"),
    [
        ("2026-06-10 13:59:59", False),
        ("2026-06-10 14:00:00", True),
        ("2026-06-10 14:01:00", True),
        ("2026-11-10 14:00:00", True),
        # As far from the one as from the next: that one is still to come.
        ("2026-12-10 00:59:59", True),
        ("2026-12-10 01:00:00", False),
        # The next one is nearer now.
        ("2027-01-10 14:00:00", False),
    ],
)
def test_once_is_over_by_the_nearer_date(now: str, *, over: bool) -> None:
    once = WetDrySchedule(on=True, time=time(14), date=(6, 10))
    assert is_over(once, at(now)) is over


def test_a_weekly_one_is_never_over() -> None:
    assert is_over(DAILY, at("2026-12-31 14:06:00")) is False
