"""What a clean history holds in memory, and which ids belong in it.

Nothing here reads from the robot or saves; the caller does both.
"""

from __future__ import annotations

import logging
from collections.abc import Callable

from .history_entry import HistoryEntry
from .history_file import StoredHistory
from .parsing import CleanRecordDetail, CleanTimelineEvent
from .util import short_id

# These lines belong to the history in the log, whichever module writes them.
_LOGGER = logging.getLogger(f"{__package__}.history")


class HistoryCache:
    """The cached records of one vacuum, their timelines and what is known of ids.

    ``given_up`` tells which ids failed too often, which ``complete`` leaves
    out; ``resting`` which of them are not requested in the background now.
    """

    def __init__(
        self,
        duid: str,
        retention: int,
        given_up: Callable[[int], bool],
        resting: Callable[[int], bool],
    ) -> None:
        self.duid = duid
        self.retention = retention
        self._given_up = given_up
        self._resting = resting
        self.records: dict[int, CleanRecordDetail] = {}
        # Ids that are never announced. None until a history exists: the ids the
        # robot lists first become the silent backlog.
        self.known: set[int] | None = None
        # Cached records that were read early and are to be read again.
        self.reread: set[int] = set()
        # The steps of cached records whose timeline was read; none is a result.
        self.timelines: dict[int, tuple[CleanTimelineEvent, ...]] = {}
        # Cached records that were news when they were read in this run.
        self.fresh: set[int] = set()

    def restore(self, stored: StoredHistory) -> None:
        self.records = stored.records
        self.known = stored.known
        self.reread = stored.reread
        self.timelines = stored.timelines

    def contents(self) -> StoredHistory:
        """Return what is to be stored."""
        return StoredHistory(self.records, self.known, self.reread, self.timelines)

    def entries(self) -> list[HistoryEntry]:
        """Return the cached records with their ids, newest first."""
        return [
            HistoryEntry(record_id, self.records[record_id])
            for record_id in sorted(self.records, reverse=True)
        ]

    def wanted(self, listed: list[int]) -> list[int]:
        """Return the ids that belong in the cache, newest first."""
        # Only these are requested, so a pruned id is not fetched again. Ids are
        # begin times: if the robot's clock were set back while the cache is full,
        # new cleans would count as old ones here.
        return sorted({*listed, *self.records}, reverse=True)[: self.retention]

    def missing(self, listed: list[int]) -> list[int]:
        """Return the ids to be cached that are not, newest first."""
        return [i for i in self.wanted(listed) if i not in self.records]

    def older(self, listed: list[int]) -> int:
        """Count the listed ids that are too old to be kept."""
        return len(set(listed) - set(self.wanted(listed)) - self.records.keys())

    def fill_pending(self, missing: list[int]) -> bool:
        """Whether one of the missing ids belongs to the silent backlog.

        A given-up id does not count, also once it is asked again later.
        """
        known = self.known or set()
        return any(i in known and not self._given_up(i) for i in missing)

    def pending(self, listed: list[int]) -> list[int]:
        """Return the missing ids that will still be requested, in request order.

        First those to be announced, oldest first, then the silent ones, newest
        first.
        """
        missing = [i for i in self.missing(listed) if not self._resting(i)]
        known = self.known or set()
        news = [i for i in reversed(missing) if i not in known]
        return news + [i for i in missing if i in known]

    def rereads(self, listed: list[int]) -> list[int]:
        """Return the ids that can be read again, oldest first.

        Like every request, one needs the robot to list the id now.
        """
        again = self.reread.intersection(listed)
        return [i for i in sorted(again) if not self._resting(i)]

    def drop_unlisted(self, listed: list[int]) -> bool:
        """Forget second reads of records the robot no longer lists."""
        gone = self.reread.difference(listed)
        for record_id in sorted(gone):
            self._drop_reread(record_id, "not listed by the robot")
        return bool(gone)

    def add(self, record_id: int, record: CleanRecordDetail, early: bool) -> bool:
        """Take a record that was not cached; return whether it is not news.

        An old record may not fit in the cache.
        """
        # Only listed ids are fetched, and observing the list set this.
        assert self.known is not None
        silent = record_id in self.known
        self.known.add(record_id)
        self.records[record_id] = record
        if not silent:
            self.fresh.add(record_id)
        self.prune()
        # Only a clean that is news can be the one the dock is working on.
        if early and not silent and record_id in self.records:
            self.reread.add(record_id)
            _LOGGER.debug(
                "History of %s: record %s read while the dock works; it will be "
                "read again afterwards",
                short_id(self.duid),
                record_id,
            )
        return silent

    def replace(self, record_id: int, record: CleanRecordDetail) -> bool:
        """Take the second read of a cached record; return whether it differs."""
        # An equal record is left in place: a new object would count as a change.
        if changed := record != self.records[record_id]:
            self.records[record_id] = record
        self.reread.discard(record_id)
        return changed

    def prune(self) -> bool:
        """Drop the oldest records beyond the retention, with their timelines."""
        excess = sorted(self.records, reverse=True)[self.retention :]
        for record_id in excess:
            del self.records[record_id]
            self.timelines.pop(record_id, None)
            self.fresh.discard(record_id)
            self._drop_reread(record_id, "pruned")
        if excess:
            _LOGGER.debug(
                "History of %s: %d records beyond the retention of %d pruned",
                short_id(self.duid),
                len(excess),
                self.retention,
            )
        return bool(excess)

    def _drop_reread(self, record_id: int, reason: str) -> None:
        if record_id in self.reread:
            self.reread.remove(record_id)
            _LOGGER.debug(
                "History of %s: record %s will not be read again: %s",
                short_id(self.duid),
                record_id,
                reason,
            )
