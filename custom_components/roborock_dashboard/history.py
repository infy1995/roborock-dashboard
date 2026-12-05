"""The local history of finished cleans of one vacuum.

The records are filled one request at a time; the caller decides when a request
may be sent. ``history_file.py`` keeps them in a Home Assistant ``Store``.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable

from homeassistant.core import HomeAssistant, callback

from .const import DOMAIN
from .history_cache import HistoryCache
from .history_entry import HistoryEntry
from .history_file import HistoryFile, history_store_key
from .history_progress import HistoryProgress
from .parsing import CleanRecordDetail
from .record_retries import RecordRetries
from .source import CleanDataSource
from .util import short_id

_LOGGER = logging.getLogger(__name__)

type HistoryListener = Callable[[tuple[HistoryEntry, ...], bool], None]


class CleanHistory:
    """Caches the newest clean records of one vacuum.

    Ids come from the robot's list (``source.record_ids()``). Records that were
    listed when the history was first created, or that were cached once before,
    are announced as silent. The others are news: they are fetched first, oldest
    first, so they are announced in the order the cleans happened. The silent
    ones follow, newest first.

    A new record read while the dock was still working ("early") is read once
    more after that work, when no missing record is due; one that waits for its
    retry or is given up does not hold it back.
    """

    def __init__(
        self, hass: HomeAssistant, duid: str, source: CleanDataSource, retention: int
    ) -> None:
        self.hass = hass
        self.duid = duid
        self.source = source
        self._retries = RecordRetries(hass, history_store_key(duid), duid)
        self._cache = HistoryCache(duid, retention, self._retries.given_up)
        self._file = HistoryFile(hass, duid, self._cache.contents)
        self._listeners: list[HistoryListener] = []
        self._change_listeners: list[Callable[[], None]] = []
        # As before the load, so that what the load brings counts as a change.
        self._last_change_state: tuple[tuple[tuple[int, int], ...], bool] = ((), False)
        self._lock = asyncio.Lock()
        self._request: asyncio.Task[CleanRecordDetail] | None = None
        self._loaded = False
        self._stopped = False
        self._progress = HistoryProgress(duid)
        # What was last logged about an unreadable record list.
        self._logged_list_error: str | None = None

    @property
    def retention(self) -> int:
        """Number of past cleans that are kept."""
        return self._cache.retention

    @retention.setter
    def retention(self, value: int) -> None:
        self._cache.retention = value

    @property
    def _ready(self) -> bool:
        return self._loaded and not self._stopped

    async def async_load(self) -> None:
        """Read the cache.

        Content that is not a history is replaced by an empty one. A store that
        cannot be read at all (a read error, another version) keeps its file: the
        history of this run starts empty and is not saved.
        """
        if (stored := await self._file.async_load()) is not None:
            self._cache.restore(stored)
        if self._stopped:
            return
        self._loaded = True
        _LOGGER.debug(
            "History of %s loaded: %d records (store %s)",
            short_id(self.duid),
            len(self._cache.records),
            self._file.key,
        )
        if self._cache.reread:
            _LOGGER.debug(
                "History of %s: %d records to be read again after the dock work",
                short_id(self.duid),
                len(self._cache.reread),
            )
        if self._cache.prune():
            self._file.save()
        self.async_observe()

    def entries(self) -> list[HistoryEntry]:
        """Return the cached records with their ids, newest first."""
        return self._cache.entries()

    def records(self) -> list[CleanRecordDetail]:
        """Return the cached records, newest first."""
        return [entry.record for entry in self.entries()]

    def get(self, record_id: int) -> CleanRecordDetail | None:
        return self._cache.records.get(record_id)

    def is_listed(self, record_id: int) -> bool:
        """Whether the robot's list of past cleans holds this id now."""
        return record_id in self._listed()

    @property
    def complete(self) -> bool:
        """Whether the first fill is finished.

        False until the robot's list was seen, and while a record of the silent
        backlog is still to be fetched; records given up on do not count.
        """
        if not self._ready or self._cache.known is None:
            return False
        return not self._cache.fill_pending(self._cache.missing(self._listed()))

    def add_listener(self, listener: HistoryListener) -> Callable[[], None]:
        """Call ``listener(new, silent)`` when a record is added to the cache.

        ``silent`` is true for cleans that are not news: those that existed when
        the history was created, and those that were cached once before.

        Returns a function that removes the listener again.
        """
        self._listeners.append(listener)

        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    def add_change_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Call ``listener()`` when cached records or ``complete`` change."""
        self._change_listeners.append(listener)

        def remove() -> None:
            if listener in self._change_listeners:
                self._change_listeners.remove(listener)

        return remove

    @callback
    def async_observe(self) -> None:
        """Take the silent backlog of a new history once the robot lists records.

        Called on every update, so that a clean finishing before the first request
        is not mistaken for an old one.
        """
        if not self._ready:
            return
        if self._cache.known is None and (listed := self._listed()):
            self._cache.known = set(listed)
            _LOGGER.debug(
                "History of %s: new history, %d listed records form the silent backlog",
                short_id(self.duid),
                len(self._cache.known),
            )
            self._file.save()
        self._drop_unlisted()
        self._report()
        self._notify_if_changed()

    @callback
    def async_note_wait(self, reason: str, early: bool = False) -> None:
        """Log why pending records are not requested now, when the reason changes.

        ``early``: the dock still works, so records that wait for its end anyway
        (to be read again, or failed early) are left out.
        """
        count = len(self._due_pending(early))
        again = 0 if early else len(self._rereads())
        self._progress.waiting(reason, count, again)

    @callback
    def async_next_due(self, early: bool = False) -> int | None:
        """Return the id to request now, if any.

        Missing records go first. Records to be read again are due only if not
        ``early``, that is once the dock work is over. Logs when the only records
        left are failed ones that are not due yet.
        """
        record_id = self._next_missing(early)
        if record_id is None and not early:
            record_id = next((i for i in self._rereads() if not self._blocked(i)), None)
        if record_id is None:
            self.async_note_wait("waiting for retry", early)
        return record_id

    async def async_fetch_next(self, early: bool = False) -> CleanRecordDetail | None:
        """Fetch the next due record, with at most one request.

        ``early``: the dock still works, so a record fetched now is read again
        later. Does nothing while another request of this history is in flight.
        """
        if not self._ready:
            return None
        if self._lock.locked():
            self.async_note_wait("record request in flight", early)
            return None
        async with self._lock:
            self.async_observe()
            if (record_id := self.async_next_due(early)) is None:
                return None
            return await self._fetch(record_id, early)

    async def async_ensure(
        self, record_id: int, early: bool = False
    ) -> CleanRecordDetail | None:
        """Return a record from the cache, else fetch it with one request.

        None if no request may be sent (the history is not ready, another request
        of it is in flight, the robot does not list the id, or the id is given up
        or waiting for its retry) or if the request failed or was abandoned. As
        with ``async_fetch_next``, the caller decides whether the vacuum is free.
        """
        if (record := self.get(record_id)) is not None:
            return record
        if not self._ready:
            refusal = "history not ready"
        elif self._lock.locked():
            refusal = "record request in flight"
        elif not self.is_listed(record_id):
            refusal = "not listed by the robot"
        elif self._retries.given_up(record_id):
            refusal = "given up"
        elif early and self._retries.failed_early(record_id):
            refusal = "waiting for the end of the dock work"
        elif self._blocked(record_id):
            refusal = "waiting for retry"
        else:
            async with self._lock:
                self.async_observe()
                return await self._fetch(record_id, early)
        _LOGGER.debug(
            "History of %s: record %s not requested: %s",
            short_id(self.duid),
            record_id,
            refusal,
        )
        return None

    async def async_stop(self) -> None:
        """Abandon the request in flight and make sure the history is on disk.

        If anything was saved in this run, it is written once more, also when the
        delayed write has started: that write may still be running, and a reload
        must not load the previous file and announce a record again. Nothing is
        written after this returns. Safe to call more than once.
        """
        self._stopped = True
        self._listeners.clear()
        self._change_listeners.clear()
        if (request := self._request) is not None:
            request.cancel()
            await asyncio.wait({request})
        outcome = await self._file.async_flush()
        _LOGGER.debug("History of %s stopped (%s)", short_id(self.duid), outcome)

    def _listed(self) -> list[int]:
        try:
            listed = self.source.record_ids()
        except Exception as err:
            error = type(err).__name__
            if error != self._logged_list_error:
                self._logged_list_error = error
                _LOGGER.debug(
                    "Record list of %s unreadable: %s", short_id(self.duid), error
                )
            return []
        self._logged_list_error = None
        return listed

    def _due_pending(self, early: bool) -> list[int]:
        """Return the pending ids that may be asked at this stage."""
        pending = self._cache.pending(self._listed())
        if early:
            return [i for i in pending if not self._retries.failed_early(i)]
        return pending

    def _next_missing(self, early: bool) -> int | None:
        return next((i for i in self._due_pending(early) if not self._blocked(i)), None)

    def _rereads(self) -> list[int]:
        """Return the ids that can be read again, oldest first."""
        if not self._cache.reread:
            return []
        return self._cache.rereads(self._listed())

    def _drop_unlisted(self) -> None:
        """Forget second reads of records the robot no longer lists."""
        # An empty list may only mean that core has not read it.
        if not self._cache.reread or not (listed := self._listed()):
            return
        if self._cache.drop_unlisted(listed):
            self._file.save()

    def _report(self) -> None:
        """Log changes of the number of missing records and the end of a fill."""
        if not (listed := self._listed()) or self._cache.known is None:
            return
        self._progress.older(self._cache.older(listed), self.retention)
        missing = self._cache.missing(listed)
        self._progress.missing(
            len(missing), self._cache.fill_pending(missing), len(self._cache.records)
        )

    def _blocked(self, record_id: int) -> bool:
        return self._retries.blocked(record_id, time.monotonic())

    async def _fetch(self, record_id: int, early: bool) -> CleanRecordDetail | None:
        """Send one record request; the caller holds the lock."""
        self._progress.request_sent()
        if not early:
            self._retries.end_early_wait(record_id)
        # A cached record is only ever asked for to read it again.
        again = record_id in self._cache.records
        _LOGGER.debug(
            "History of %s: reading record %s again after the dock work"
            if again
            else "History of %s: fetching record %s",
            short_id(self.duid),
            record_id,
        )
        request = self.hass.async_create_background_task(
            self.source.record(record_id),
            f"{DOMAIN} clean record {short_id(self.duid)}",
        )
        self._request = request
        try:
            await asyncio.wait({request})
        except asyncio.CancelledError:
            request.cancel()
            await asyncio.wait({request})
            self._log_abandoned(record_id)
            raise
        finally:
            self._request = None
        if request.cancelled():
            self._log_abandoned(record_id)
            return None
        # Read even when stopped, so asyncio does not report it as unhandled.
        error = request.exception()
        if self._stopped:
            _LOGGER.debug(
                "History of %s: record %s answer discarded after the stop",
                short_id(self.duid),
                record_id,
            )
            return None
        if error is not None:
            if early:
                self._retries.note_early_failure(record_id, error)
            else:
                self._retries.note_failure(record_id, error, time.monotonic())
            if again:
                _LOGGER.debug(
                    "History of %s: the cached record %s is kept",
                    short_id(self.duid),
                    record_id,
                )
            self._report()
            self._notify_if_changed()
            return None
        record = request.result()
        self._retries.succeeded(record_id)
        if again:
            self._replace(record_id, record)
        else:
            self._add(record_id, record, early)
        self._report()
        return record

    def _log_abandoned(self, record_id: int) -> None:
        _LOGGER.debug(
            "History of %s: record %s request abandoned",
            short_id(self.duid),
            record_id,
        )

    def _add(self, record_id: int, record: CleanRecordDetail, early: bool) -> None:
        silent = self._cache.add(record_id, record, early)
        self._file.save()
        # An old record fetched on demand may not fit in the cache.
        if record_id not in self._cache.records:
            _LOGGER.debug(
                "History of %s: record %s is older than the retention; not kept",
                short_id(self.duid),
                record_id,
            )
            return
        _LOGGER.debug(
            "History of %s: record %s fetched (%s), %d cached",
            short_id(self.duid),
            record_id,
            "silent" if silent else "new",
            len(self._cache.records),
        )
        self._notify((HistoryEntry(record_id, record),), silent)
        self._notify_if_changed()

    def _snapshot(self) -> tuple[tuple[tuple[int, int], ...], bool]:
        return (
            tuple((k, id(v)) for k, v in sorted(self._cache.records.items())),
            self.complete,
        )

    def _notify_if_changed(self) -> None:
        state = self._snapshot()
        if state == self._last_change_state:
            return
        self._last_change_state = state
        for listener in tuple(self._change_listeners):
            try:
                listener()
            except Exception:
                _LOGGER.exception("A clean history change listener failed")

    def _replace(self, record_id: int, record: CleanRecordDetail) -> None:
        """Take the second read of a cached record.

        It is not news: only the change listeners hear of it, if it differs.
        """
        changed = self._cache.replace(record_id, record)
        self._file.save()
        _LOGGER.debug(
            "History of %s: record %s read again, %s",
            short_id(self.duid),
            record_id,
            "updated" if changed else "unchanged",
        )
        self._notify_if_changed()

    def _notify(self, new: tuple[HistoryEntry, ...], silent: bool) -> None:
        for listener in tuple(self._listeners):
            try:
                listener(new, silent)
            except Exception:
                _LOGGER.exception("A clean history listener failed")
