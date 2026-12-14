"""The timelines of the cached records: which are still to be read.

Nothing here sends a request or saves; the history does both.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable

from homeassistant.core import HomeAssistant

from .history_cache import HistoryCache
from .parsing import CleanTimelineEvent
from .record_retries import RecordRetries, timeline_failures_key
from .util import short_id

# These lines belong to the history in the log, whichever module writes them.
_LOGGER = logging.getLogger(f"{__package__}.history")


class HistoryTimelines:
    """Which cached records of one vacuum lack their timeline, and failed reads.

    ``listed`` are the ids the robot lists now, none if it cannot report past
    timelines. A timeline is read once; the cache keeps it as long as its record.
    """

    def __init__(
        self, hass: HomeAssistant, key: str, duid: str, cache: HistoryCache
    ) -> None:
        """``key`` is the store key of the history."""
        self.duid = duid
        self._cache = cache
        self.retries = RecordRetries(
            hass, timeline_failures_key(key), duid, "timeline of record"
        )

    def missing(self, listed: list[int]) -> list[int]:
        """Return the listed cached ids without a timeline, newest first."""
        cached = self._cache.records.keys() - self._cache.timelines.keys()
        return sorted(cached.intersection(listed), reverse=True)

    def pending(self, listed: list[int], now: float) -> list[int]:
        """Return the missing ones the background still requests, newest first.

        A given-up one counts again once its long wait is over.
        """
        return [i for i in self.missing(listed) if not self.retries.resting(i, now)]

    def due(self, listed: list[int], now: float) -> list[int]:
        """Return the pending ones that may be requested now, newest first."""
        pending = self.pending(listed, now)
        return [i for i in pending if not self.retries.blocked(i, now)]

    def add(self, record_id: int, events: Iterable[CleanTimelineEvent]) -> None:
        """Take the whole timeline of a cached record; it may have no steps."""
        self.retries.succeeded(record_id)
        self._cache.timelines[record_id] = steps = tuple(events)
        _LOGGER.debug(
            "History of %s: timeline of record %s fetched, %d steps",
            short_id(self.duid),
            record_id,
            len(steps),
        )
