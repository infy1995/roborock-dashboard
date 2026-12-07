"""The order of the requests of a clean history."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class HistoryJob:
    """One request: the record of an id, or the timeline of its cached record."""

    record_id: int
    timeline: bool = False


def next_job(
    records: list[int],
    silent: set[int],
    timelines: list[int],
    fresh: set[int],
    again: int | None,
) -> HistoryJob | None:
    """Return the request to send now, if any.

    All that is passed may be requested now: what is blocked, given up or not
    listed by the robot is left out and so holds nothing back, as are timelines
    and second reads while the dock works. ``records`` are the missing ones in
    request order (those to be announced first, oldest first, then the
    ``silent`` ones, newest first). ``timelines`` are the cached ids lacking one,
    newest first, ``fresh`` the new records read in this run, and ``again`` the
    record to read a second time.

    In this order: timelines of fresh records, oldest first; missing records to
    be announced; while a silent record is missing, such records and the other
    timelines together, newest first, so that a clean gets its record, then its
    timeline; the second read; the remaining timelines, newest first.
    """
    new = [i for i in timelines if i in fresh]
    if new:
        return HistoryJob(new[-1], timeline=True)
    if records:
        record_id = records[0]
        if record_id in silent and timelines and timelines[0] > record_id:
            return HistoryJob(timelines[0], timeline=True)
        return HistoryJob(record_id)
    if again is not None:
        return HistoryJob(again)
    if timelines:
        return HistoryJob(timelines[0], timeline=True)
    return None
