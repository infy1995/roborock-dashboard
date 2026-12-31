"""What the history of a wet-dry vacuum comes to: its weeks, months and self-cleans.

The days are those of ``periods.py``, as for the robots; a clean belongs to the day it
began. ``None`` is "not known", never 0, and a clean of which nobody knows whether a
self-clean followed it is in no share.

Pure functions of the entries (``HistoryEntry``), no Home Assistant; nothing here logs.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, tzinfo

from .parsing.wet_dry_history import HistoryEntry
from .parsing.wet_dry_sessions import Session, SessionKind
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

    ``seconds`` is the time of cleaning, without the pauses; with ``partial`` it is a
    minimum, as a start or an end was not seen.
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


def wet_dry_statistics(
    entries: Sequence[HistoryEntry], zone: tzinfo, now: int, *, readable: bool
) -> WetDryStatistics:
    """Return the figures of the entries at a time, ``now`` in UTC seconds.

    ``readable``: whether the sessions could be read at all.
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
    recent = [entry for day, entry in dated if is_recent(day, today)]
    return WetDryStatistics(
        readable=True,
        today=today,
        since=since,
        weeks=_periods(dated, since, today, "week"),
        months=_periods(dated, since, today, "month"),
        # Without any day nobody knows which cleans these are.
        recent=None if since is None else _recent(recent, now),
        total=_total(entries, cleans),
    )


def _is_partial(clean: Session) -> bool:
    return clean.start_unknown or clean.end_unknown


def _periods(
    dated: Iterable[tuple[date, HistoryEntry]],
    since: date | None,
    today: date,
    unit: Unit,
) -> tuple[WetDryPeriod, ...]:
    if since is None:
        return ()
    cleans: dict[date, list[Session]] = {}
    for day, entry in dated:
        cleans.setdefault(start_of(day, unit), []).append(entry.first)
    return tuple(
        WetDryPeriod(
            start=start,
            end=end_of(start, unit),
            cleans=len(found := cleans.get(start, [])),
            seconds=sum(clean.seconds for clean in found),
            partial=any(map(_is_partial, found)),
        )
        for start in period_starts(since, today, unit)
    )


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
