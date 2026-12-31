"""The days, weeks and months that the statistics of the vacuums count by.

A day is one of the time zone the caller names (Home Assistant's), and a week starts on
Monday. Pure functions, no Home Assistant; nothing here logs.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta, tzinfo
from typing import Literal, TypeGuard

RECENT_DAYS = 30
PERIODS = 8

type Unit = Literal["week", "month"]

# A begin outside of these is no date: before, the robot's clock was reset; after,
# it is junk that a date in some zone could not hold.
_BEGIN_FIRST = int(datetime(2015, 1, 1, tzinfo=UTC).timestamp())
_BEGIN_LIMIT = int(datetime(9999, 1, 1, tzinfo=UTC).timestamp())


def has_day(begin: int | None) -> TypeGuard[int]:
    """Whether a begin is a time a clean can have, so not of a clock that was reset."""
    return begin is not None and _BEGIN_FIRST <= begin < _BEGIN_LIMIT


def day_of(begin: int, zone: tzinfo) -> date:
    """Return the day of a time in a zone."""
    return datetime.fromtimestamp(begin, zone).date()


def counted_day(begin: int, zone: tzinfo, today: date) -> date:
    """Return the day a clean counts to: never after today.

    The robot's clock may be ahead.
    """
    return min(day_of(begin, zone), today)


def is_recent(day: date, today: date, days: int = RECENT_DAYS) -> bool:
    """Whether a day is one of the last days, today included."""
    return (today - day).days < days


def start_of(day: date, unit: Unit) -> date:
    """Return the first day of the week or month of a day."""
    if unit == "week":
        return day - timedelta(days=day.weekday())
    return day.replace(day=1)


def end_of(start: date, unit: Unit) -> date:
    """Return the last day of the week or month that starts on a day."""
    if unit == "week":
        return start + timedelta(days=6)
    # Any day of the next month leads to its first one.
    return start_of(start + timedelta(days=31), unit) - timedelta(days=1)


def period_starts(since: date, today: date, unit: Unit) -> list[date]:
    """Return the starts of the newest weeks or months up to the current one.

    The oldest first, ``PERIODS`` at most, and none before the one that holds ``since``.
    """
    starts = [start_of(today, unit)]
    while len(starts) < PERIODS and starts[-1] > since:
        starts.append(start_of(starts[-1] - timedelta(days=1), unit))
    return starts[::-1]
