"""The schedule that the Roborock app keeps on a wet-dry vacuum (Roborock's A01 "Dyad"
family): when the dock may start by itself, compared with the app plugin.

Where this differs from python-roborock 7.26.1:

- The library has the task as it is told (``DyadScheduleTask``: ``id``, ``on``, ``cron``
  and ``dp_action``). ``WetDrySchedule`` keeps only what may be shown: the rest does not
  tell what will run.
- Anything but the one task that the app writes is not understood, and that is told as
  not known, never as no schedule.
- The time is a wall time of the vacuum, which does not tell us its zone: the caller
  hands in the one to take for it.

Pure Python, no Home Assistant; nothing here sends or logs anything.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Final

from .schedules import Weekly, parse_cron

__all__ = ["WetDrySchedule", "is_over", "next_run", "schedule_of"]

# The same weekday of the next week, when the time of today has passed.
_DAYS_AHEAD: Final = 7
# 29 February comes again within so many years, also over 2100.
_YEARS_AROUND: Final = 8


@dataclass(frozen=True)
class WetDrySchedule:
    """When the dock may start, if the floor was cleaned before."""

    # False: off, or none is set.
    on: bool
    # Of one that is on, as is one of the two below.
    time: dt.time | None = None
    # 0 = Sunday, rising.
    days: tuple[int, ...] | None = None
    # The month and the day of one that runs once; the vacuum keeps no year.
    date: tuple[int, int] | None = None


def schedule_of(told: object) -> WetDrySchedule | None:
    """The schedule out of the value of its data point; ``None``: not understood.

    ``told`` is as the library decodes it: a list of tasks, or the text itself.
    """
    if isinstance(told, str | list) and not told:
        return WetDrySchedule(on=False)
    if not isinstance(told, list) or len(told) != 1 or not isinstance(told[0], dict):
        return None
    on, cron = told[0].get("on"), told[0].get("cron")
    if on is False:
        return WetDrySchedule(on=False)
    # The app writes every task with this key; one without it is of somebody else.
    ours = on is True and "dpAction" in told[0]
    when = parse_cron(cron) if ours and isinstance(cron, str) else None
    if when is None:
        return None
    if isinstance(when, Weekly):
        return WetDrySchedule(on=True, time=when.at, days=when.days)
    return WetDrySchedule(on=True, time=when.at, date=(when.month, when.day))


def next_run(schedule: WetDrySchedule, after: dt.datetime) -> dt.datetime | None:
    """The first run after a moment, in UTC; ``None`` for one that is off.

    ``after`` is aware, in the zone of the schedule. A time that a clock change skips
    moves on by it (02:30 is 03:30), of one that comes twice the first counts.
    """
    return next((run for run in _runs(schedule, after) if run > after), None)


def is_over(schedule: WetDrySchedule, now: dt.datetime) -> bool:
    """Whether one that runs once has run, by the nearer of its dates.

    The vacuum leaves it on, and keeps no year.
    """
    if schedule.date is None:
        return False
    runs = list(_runs(schedule, now))
    last = max(run for run in runs if run <= now)
    following = min(run for run in runs if run > now)
    return now - last < following - now


def _runs(schedule: WetDrySchedule, around: dt.datetime) -> Iterator[dt.datetime]:
    """The runs in UTC, the oldest first: of a date those of the years around."""
    if schedule.time is None:
        return
    today = around.date()
    for day in _dates(schedule, today):
        at = dt.datetime.combine(day, schedule.time, tzinfo=around.tzinfo)
        yield at.astimezone(dt.UTC)


def _dates(schedule: WetDrySchedule, today: dt.date) -> list[dt.date]:
    if schedule.date is None:
        week = (today + dt.timedelta(days=ahead) for ahead in range(_DAYS_AHEAD + 1))
        return [day for day in week if day.isoweekday() % 7 in (schedule.days or ())]
    dates = []
    for year in range(today.year - _YEARS_AROUND, today.year + _YEARS_AROUND + 1):
        try:
            dates.append(dt.date(year, *schedule.date))
        except ValueError:  # 29 February
            continue
    return dates
