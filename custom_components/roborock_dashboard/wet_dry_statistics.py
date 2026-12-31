"""What the history of a wet-dry vacuum comes to: its weeks, months and self-cleans.

The days are those of ``periods.py``, as for the robots; a clean belongs to the day it
began, once it is over. ``None`` is "not known", never 0, and a clean of which nobody
knows whether a self-clean followed it is in no share. A period without a clean is
``partial`` where messages may have been missed in it, so that no 0 is said where
nothing was heard. A gap does so to every empty period between the sessions around it,
not only to the one in which it was. So does a clean that still goes on to the one it
began in.

Pure functions of the entries (``HistoryEntry``) and of the sessions that they are made
of, no Home Assistant; nothing here logs.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, tzinfo

from .parsing.wet_dry_history import HistoryEntry
from .parsing.wet_dry_sessions import Session, SessionKind
from .parsing.wet_dry_view import Moment, is_since
from .periods import (
    Unit,
    counted_day,
    day_of,
    end_of,
    has_day,
    is_recent,
    period_starts,
    start_of,
)


@dataclass(frozen=True)
class WetDryPeriod:
    """The cleans of one week or month; ``end`` is its last day.

    ``seconds`` is the time of cleaning, without the pauses. With ``partial`` it is a
    minimum, as a start or an end was not seen; without any clean, there may have been
    one, as messages may have been missed, or one that began in it still goes on.
    """

    start: date
    end: date
    cleans: int
    seconds: int
    partial: bool


@dataclass(frozen=True)
class WetDryRecent:
    """The cleans of the last ``RECENT_DAYS`` days, today included.

    ``without`` of the ``known`` ones no self-clean followed; ``known`` are those of
    which we know. A clean that still waits for it is neither known nor ``unknown``.
    """

    cleans: int
    # Seconds; ``None`` without a clean whose start and end were seen.
    average: int | None
    without: int
    known: int
    unknown: int


@dataclass(frozen=True)
class WetDryTotal:
    """All that is recorded, also with a clock that was wrong; as ``WetDryPeriod``."""

    cleans: int
    seconds: int
    partial: bool
    # Those that are over, also stopped ones and those that belong to no clean.
    self_cleans: int


@dataclass(frozen=True)
class WetDryStatistics:
    """All figures; ``None`` and no period where nothing is recorded or readable."""

    readable: bool
    today: date
    # The day of the oldest entry: nothing is known of the time before.
    since: date | None
    # The oldest first, up to the current one.
    weeks: tuple[WetDryPeriod, ...]
    months: tuple[WetDryPeriod, ...]
    recent: WetDryRecent | None
    total: WetDryTotal | None


def first_start(entries: Iterable[HistoryEntry]) -> int | None:
    """Return the start of the oldest entry that has a day.

    By the clock, not by the order of recording, so that no entry lies before it.
    """
    starts = (entry.first.start for entry in entries)
    return min((start for start in starts if has_day(start)), default=None)


def wet_dry_statistics(  # noqa: PLR0913 - the record, its last gap and the time
    entries: Sequence[HistoryEntry],
    sessions: Sequence[Session],
    gap: Moment | None,
    zone: tzinfo,
    now: int,
    *,
    readable: bool,
) -> WetDryStatistics:
    """Return the figures of the entries at a time, ``now`` in UTC seconds.

    ``sessions`` are all that were recorded, in that order, also those that are in no
    entry; ``gap`` is the last one. ``readable``: whether the sessions could be read at
    all.
    """
    today = day_of(now, zone)
    if not readable or not entries:
        return WetDryStatistics(readable, today, None, (), (), None, None)
    cleans = [entry for entry in entries if entry.first.kind is SessionKind.CLEAN]
    dated = [
        (counted_day(entry.first.start, zone, today), entry)
        for entry in cleans
        if has_day(entry.first.start)
    ]
    first = first_start(entries)
    since = None if first is None else counted_day(first, zone, today)
    unheard = _unheard(sessions, gap, zone, today)
    recent = [entry for day, entry in dated if is_recent(day, today)]
    return WetDryStatistics(
        readable=True,
        today=today,
        since=since,
        weeks=_periods(dated, unheard, since, today, "week"),
        months=_periods(dated, unheard, since, today, "month"),
        # Without any day nobody knows which cleans these are.
        recent=None if since is None else _recent(recent, now),
        total=_total(entries, cleans),
    )


def _is_partial(clean: Session) -> bool:
    return clean.start_unknown or clean.end_unknown


def _unheard(
    sessions: Sequence[Session], gap: Moment | None, zone: tzinfo, today: date
) -> list[tuple[date, date]]:
    """The first and the last day of each time that is no proof of no clean.

    Where messages may have been missed, from one session to the next, as nobody knows
    when in between; and the day of a clean that goes on, as it is no entry yet.
    """
    times: list[tuple[date, date]] = []
    # Nothing is known of the time before the first one.
    before, missed = date.min, True
    for session in sessions:
        missed = missed or session.gap_before is not False
        if not has_day(session.start):
            continue
        day = counted_day(session.start, zone, today)
        if missed:
            # The clock may have been set back.
            times.append((min(before, day), max(before, day)))
        if session.kind is SessionKind.CLEAN and session.end is None:
            times.append((day, day))
        before, missed = day, False
    if missed or is_since(sessions, len(sessions) - 1, gap):
        times.append((before, today))
    return times


def _periods(
    dated: Iterable[tuple[date, HistoryEntry]],
    unheard: Sequence[tuple[date, date]],
    since: date | None,
    today: date,
    unit: Unit,
) -> tuple[WetDryPeriod, ...]:
    if since is None:
        return ()
    cleans: dict[date, list[Session]] = {}
    for day, entry in dated:
        cleans.setdefault(start_of(day, unit), []).append(entry.first)

    def period(start: date) -> WetDryPeriod:
        end, found = end_of(start, unit), cleans.get(start, [])
        return WetDryPeriod(
            start=start,
            end=end,
            cleans=len(found),
            seconds=sum(clean.seconds for clean in found),
            partial=any(map(_is_partial, found))
            if found
            else any(first <= end and start <= last for first, last in unheard),
        )

    return tuple(period(start) for start in period_starts(since, today, unit))


def _recent(entries: Sequence[HistoryEntry], now: int) -> WetDryRecent:
    whole = [entry.first.seconds for entry in entries if not _is_partial(entry.first)]
    without = sum(_is_without(entry, now) for entry in entries)
    followed = sum(
        entry.self_clean in {"done", "stopped", "later"} for entry in entries
    )
    return WetDryRecent(
        cleans=len(entries),
        average=round(sum(whole) / len(whole)) if whole else None,
        without=without,
        known=without + followed,
        unknown=sum(entry.self_clean == "unknown" for entry in entries),
    )


def _is_without(entry: HistoryEntry, now: int) -> bool:
    """Whether no self-clean followed the clean, also when its wait is over by now."""
    if entry.self_clean == "waiting":
        return entry.waits_until is not None and entry.waits_until <= now
    return entry.self_clean == "none"


def _total(
    entries: Iterable[HistoryEntry], cleans: Sequence[HistoryEntry]
) -> WetDryTotal:
    return WetDryTotal(
        cleans=len(cleans),
        seconds=sum(entry.first.seconds for entry in cleans),
        partial=any(_is_partial(entry.first) for entry in cleans),
        self_cleans=sum(
            run.kind is SessionKind.SELF_CLEAN and run.end is not None
            for entry in entries
            for run in (entry.first, *entry.steps)
        ),
    )
