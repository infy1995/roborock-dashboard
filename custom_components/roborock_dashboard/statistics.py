"""What the rows of the finished cleans come to: periods, frequent codes and pace.

A day is one of the time zone the caller names (Home Assistant's), a clean
belongs to the day it began, and a week starts on Monday. ``None`` is "not
known", never 0. Patrols clean nothing: only the periods count them.

Pure functions of the rows (``CleanRow``), no Home Assistant; nothing here logs.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta, tzinfo
from typing import Literal

from .clean_rows import UNKNOWN_ERROR, UNKNOWN_OBSTACLE, CleanRow
from .parsing.record import is_patrol

RECENT_DAYS = 30
PERIODS = 8
TOP = 5
# Fewer cleans than this say nothing about what is frequent.
MIN_BASE = 3
PACE_DAYS = 56
PACE_MIN_DAYS = 28
PACE_MIN_CLEANS = 5

_COMPLETE = 1
_MM2_PER_M2 = 1_000_000
# A begin from here on is junk that a date in some zone could not hold.
_BEGIN_LIMIT = int(datetime(9999, 1, 1, tzinfo=UTC).timestamp())


@dataclass(frozen=True)
class Period:
    """The cleans of one week or month; ``end`` is its last day.

    ``partial`` names the figures that some clean of the period lacks, so that the
    sum is a minimum. A figure that every clean lacks is ``None`` instead.
    """

    start: date
    end: date
    cleans: int
    interrupted: int
    area: float | None  # m²
    duration: int | None  # seconds
    mop_washes: int | None
    emptyings: int | None
    avoided: int | None
    patrols: int
    partial: tuple[str, ...]


@dataclass(frozen=True)
class Ranked:
    """The most frequent codes: ``top`` holds (code, in how many cleans).

    ``cleans`` is the number of cleans that knew their codes.
    """

    cleans: int
    top: tuple[tuple[int, int], ...]


def _dated(rows: Iterable[CleanRow]) -> list[tuple[int, CleanRow]]:
    """Return the rows with a usable begin, oldest first."""
    dated = [
        (row.begin, row)
        for row in rows
        if row.begin is not None and 0 < row.begin < _BEGIN_LIMIT
    ]
    return sorted(dated, key=lambda item: (item[0], item[1].id))


def cleans_of(rows: Iterable[CleanRow]) -> list[CleanRow]:
    """Return the cleans among the rows, oldest first: no patrol, with a begin."""
    return [row for _, row in _dated(rows) if not is_patrol(row.clean_type)]


def day_of(begin: int, zone: tzinfo) -> date:
    """Return the day of a time in a zone."""
    return datetime.fromtimestamp(begin, zone).date()


def counted_day(begin: int, zone: tzinfo, today: date) -> date:
    """Return the day a clean counts to: never after today.

    The robot's clock may be ahead.
    """
    return min(day_of(begin, zone), today)


def _recent(
    cleans: Iterable[CleanRow], zone: tzinfo, today: date, days: int = RECENT_DAYS
) -> list[CleanRow]:
    """Return the cleans of the last days, today included."""
    first = today - timedelta(days=days - 1)
    return [
        row for begin, row in _dated(cleans) if counted_day(begin, zone, today) >= first
    ]


def _start_of(day: date, unit: Literal["week", "month"]) -> date:
    if unit == "week":
        return day - timedelta(days=day.weekday())
    return day.replace(day=1)


def _end_of(start: date, unit: Literal["week", "month"]) -> date:
    if unit == "week":
        return start + timedelta(days=6)
    # Any day of the next month leads to its first one.
    return _start_of(start + timedelta(days=31), unit) - timedelta(days=1)


def _period(start: date, end: date, cleans: Sequence[CleanRow], patrols: int) -> Period:
    columns = {
        "area": [row.cleaned_area for row in cleans],
        "duration": [row.duration for row in cleans],
        "mop_washes": [row.mop_washes for row in cleans],
        "emptyings": [row.emptyings for row in cleans],
        "avoided": [row.avoid_count for row in cleans],
    }
    sums: dict[str, int | None] = {}
    partial: list[str] = []
    for name, values in columns.items():
        known = [value for value in values if value is not None]
        sums[name] = sum(known) if known or not values else None
        if known and len(known) < len(values):
            partial.append(name)
    area = sums["area"]
    return Period(
        start=start,
        end=end,
        cleans=len(cleans),
        interrupted=sum(row.complete != _COMPLETE for row in cleans),
        area=None if area is None else round(area / _MM2_PER_M2, 1),
        duration=sums["duration"],
        mop_washes=sums["mop_washes"],
        emptyings=sums["emptyings"],
        avoided=sums["avoided"],
        patrols=patrols,
        partial=tuple(partial),
    )


def periods(
    rows: Iterable[CleanRow],
    zone: tzinfo,
    today: date,
    unit: Literal["week", "month"],
) -> tuple[Period, ...]:
    """Return the newest weeks or months, oldest first, up to the current one.

    None is left out between, and none is before the oldest clean: nothing is
    known of that time. The robot keeps patrols longer than cleans, so those before
    the day of the oldest clean do not count either.
    """
    days = [(counted_day(begin, zone, today), row) for begin, row in _dated(rows)]
    since = next((day for day, row in days if not is_patrol(row.clean_type)), None)
    if since is None:
        return ()
    cleans: dict[date, list[CleanRow]] = {}
    patrols: Counter[date] = Counter()
    for day, row in days:
        start = _start_of(day, unit)
        if not is_patrol(row.clean_type):
            cleans.setdefault(start, []).append(row)
        elif day >= since:
            patrols[start] += 1
    starts = [_start_of(today, unit)]
    while len(starts) < PERIODS and starts[-1] > since:
        starts.append(_start_of(starts[-1] - timedelta(days=1), unit))
    return tuple(
        _period(start, _end_of(start, unit), cleans.get(start, []), patrols[start])
        for start in reversed(starts)
    )


def _ranked(codes: Sequence[Iterable[int]], unknown: int) -> Ranked | None:
    """Rank the codes by the number of cleans, each code once per clean."""
    if len(codes) < MIN_BASE:
        return None
    counts = Counter(code for found in codes for code in set(found) if code != unknown)
    top = sorted(counts.items(), key=lambda item: (-item[1], item[0]))[:TOP]
    return Ranked(cleans=len(codes), top=tuple(top))


def ranked_obstacles(
    cleans: Iterable[CleanRow], zone: tzinfo, today: date
) -> Ranked | None:
    """Return the most frequent kinds of obstacle of the recent cleans.

    An obstacle without a kind is not listed, but its clean counts to the base.
    ``None`` when fewer than ``MIN_BASE`` cleans knew their obstacles.
    """
    recent = _recent(cleans, zone, today)
    return _ranked(
        [row.obstacles for row in recent if row.obstacles is not None],
        UNKNOWN_OBSTACLE,
    )


def ranked_errors(
    cleans: Iterable[CleanRow], zone: tzinfo, today: date
) -> Ranked | None:
    """Return the most frequent errors of the recent cleans, as the obstacles."""
    recent = _recent(cleans, zone, today)
    return _ranked(
        [row.errors for row in recent if row.errors is not None], UNKNOWN_ERROR
    )


def pace(cleans: Sequence[CleanRow], zone: tzinfo, today: date) -> int | None:
    """Return the seconds of cleaning per day over the last ``PACE_DAYS``.

    Over the days since the oldest clean when there are fewer. ``None`` when that is
    too short a time or too few cleans, when the last one is long ago, or when more
    than half of them lack their duration.
    """
    span = _recent(cleans, zone, today, PACE_DAYS)
    if len(span) < PACE_MIN_CLEANS or not _recent(span, zone, today, PACE_MIN_DAYS):
        return None
    since = counted_day(_dated(cleans)[0][0], zone, today)
    days = min((today - since).days + 1, PACE_DAYS)
    durations = [row.duration for row in span if row.duration is not None]
    if days < PACE_MIN_DAYS or 2 * len(durations) < len(span):
        return None
    return round(sum(durations) / days)
