"""The days, weeks and months that the statistics count by (``periods``)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from custom_components.roborock_dashboard.periods import (
    PERIODS,
    RECENT_DAYS,
    Unit,
    counted_day,
    day_of,
    end_of,
    has_day,
    is_recent,
    period_starts,
    start_of,
)

WARSAW = ZoneInfo("Europe/Warsaw")
TODAY = date(2026, 12, 25)  # A Friday.


def _utc(*parts: int) -> int:
    return int(datetime(*parts, tzinfo=UTC).timestamp())  # type: ignore[arg-type,misc]  # a date and a time


@pytest.mark.parametrize(
    ("begin", "known"),
    [
        (None, False),
        (0, False),
        (_utc(2014, 12, 31, 23, 59, 59), False),
        (_utc(2015, 1, 1), True),
        (_utc(2026, 12, 25), True),
        (_utc(9999, 1, 1), False),
        (2**62, False),
    ],
)
def test_a_time_of_a_clock_that_was_reset_has_no_day(
    begin: int | None, known: bool
) -> None:
    assert has_day(begin) is known


@pytest.mark.parametrize(
    ("begin", "day"),
    [
        # Midnight in Warsaw is 23:00 of the day before in UTC, in summer 22:00.
        (_utc(2026, 12, 24, 22, 59), date(2026, 12, 24)),
        (_utc(2026, 12, 24, 23, 0), date(2026, 12, 25)),
        (_utc(2026, 7, 1, 22, 0), date(2026, 7, 2)),
        # The hour that comes twice, and the end of the one that is skipped.
        (_utc(2026, 10, 25, 0, 30), date(2026, 10, 25)),
        (_utc(2026, 10, 25, 1, 30), date(2026, 10, 25)),
        (_utc(2026, 3, 29, 1, 0), date(2026, 3, 29)),
    ],
)
def test_a_day_is_one_of_the_zone(begin: int, day: date) -> None:
    assert day_of(begin, WARSAW) == day


def test_a_clean_never_counts_after_today() -> None:
    ahead = _utc(2026, 12, 27, 12)
    assert counted_day(ahead, WARSAW, TODAY) == TODAY
    before = _utc(2026, 12, 20, 12)
    assert counted_day(before, WARSAW, TODAY) == date(2026, 12, 20)


def test_the_last_days_include_today() -> None:
    assert is_recent(TODAY, TODAY)
    assert is_recent(TODAY - timedelta(days=RECENT_DAYS - 1), TODAY)
    assert not is_recent(TODAY - timedelta(days=RECENT_DAYS), TODAY)
    assert not is_recent(TODAY - timedelta(days=7), TODAY, 7)


@pytest.mark.parametrize(
    ("day", "unit", "start", "end"),
    [
        (date(2026, 12, 20), "week", date(2026, 12, 14), date(2026, 12, 20)),
        (date(2026, 12, 21), "week", date(2026, 12, 21), date(2026, 12, 27)),
        (date(2027, 1, 1), "week", date(2026, 12, 28), date(2027, 1, 3)),
        (date(2026, 12, 31), "month", date(2026, 12, 1), date(2026, 12, 31)),
        (date(2027, 2, 1), "month", date(2027, 2, 1), date(2027, 2, 28)),
        (date(2028, 2, 29), "month", date(2028, 2, 1), date(2028, 2, 29)),
    ],
)
def test_a_week_starts_on_monday_and_a_month_on_its_first(
    day: date, unit: Unit, start: date, end: date
) -> None:
    assert start_of(day, unit) == start
    assert end_of(start, unit) == end


def test_the_starts_go_from_the_oldest_to_the_current_one() -> None:
    assert period_starts(TODAY, TODAY, "week") == [date(2026, 12, 21)]
    # The first day of a period is in it, the day before in the one before.
    assert period_starts(date(2026, 12, 21), TODAY, "week") == [date(2026, 12, 21)]
    assert period_starts(date(2026, 12, 20), TODAY, "week") == [
        date(2026, 12, 14),
        date(2026, 12, 21),
    ]
    assert period_starts(date(2026, 10, 31), TODAY, "month") == [
        date(2026, 10, 1),
        date(2026, 11, 1),
        date(2026, 12, 1),
    ]
    weeks = period_starts(date(2020, 1, 1), TODAY, "week")
    assert (len(weeks), weeks[0]) == (PERIODS, date(2026, 11, 2))
    assert period_starts(date(2020, 1, 1), TODAY, "month")[0] == date(2026, 5, 1)
