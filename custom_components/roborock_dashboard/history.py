"""The local history of finished cleans of one vacuum.

The records and their timelines are filled one request at a time; the caller
decides when a request may be sent. ``history_file.py`` keeps them in a Home
Assistant ``Store``.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable, Coroutine
from typing import Any

from homeassistant.core import HomeAssistant, callback

from .const import DOMAIN
from .history_cache import HistoryCache
from .history_entry import HistoryEntry
from .history_file import HistoryFile, history_store_key
from .history_jobs import HistoryJob, next_job
from .history_progress import HistoryProgress
from .history_timelines import HistoryTimelines
from .parsing import CleanRecordDetail, CleanTimelineEvent, is_patrol
from .record_retries import RecordRetries
from .source import CleanDataSource
from .util import short_id

_LOGGER = logging.getLogger(__name__)

type HistoryListener = Callable[[tuple[HistoryEntry, ...], bool], None]
# What the change listeners compare: records, ids with a timeline, ``complete``.
type _ChangeState = tuple[tuple[tuple[int, int], ...], tuple[int, ...], bool]

# Why no timeline is requested while the tail of a clean lasts.
_DOCK_WORKS = "the dock still works"


class CleanHistory:
    """Caches the newest clean records of one vacuum.

    Ids come from the robot's list (``source.record_ids()``). Records that were
    listed when the history was first created, or that were cached once before,
    are announced as silent. The others are news: they are fetched first, oldest
    first, so they are announced in the order the cleans happened. The silent
    ones follow, newest first.

    A new record read while the dock was still working ("early") is read once
    more after that work, when no missing record is due; one that waits for its
    retry, or is given up and resting, does not hold it back. A given-up record
    is not asked while the dock works, also when it is due again.

    On a robot that supports it, the timeline of each listed record is read too,
    once and never while the dock works; ``history_jobs.py`` has the order of all
    requests.
    """

    def __init__(
        self, hass: HomeAssistant, duid: str, source: CleanDataSource, retention: int
    ) -> None:
        self.hass = hass
        self.duid = duid
        self.source = source
        self._retries = RecordRetries(hass, history_store_key(duid), duid)
        self._cache = HistoryCache(
            duid,
            retention,
            self._retries.given_up,
            lambda i: self._retries.resting(i, time.monotonic()),
        )
        self._timelines = HistoryTimelines(
            hass, history_store_key(duid), duid, self._cache
        )
        self._file = HistoryFile(hass, duid, self._cache.contents)
        self._listeners: list[HistoryListener] = []
        self._change_listeners: list[Callable[[], None]] = []
        self._final_listeners: list[Callable[[], None]] = []
        # The records read for good when the final listeners were last called.
        self._last_final: frozenset[int] = frozenset()
        # As before the load, so that what the load brings counts as a change.
        self._last_change_state: _ChangeState = ((), (), False)
        self._lock = asyncio.Lock()
        self._request: asyncio.Task[Any] | None = None
        # Whether the last request sent asks for a timeline.
        self._asks_timeline = False
        self._request_id: int | None = None
        self._loaded = False
        self._stopped = False
        self._progress = HistoryProgress(duid)
        # What was last logged about an unreadable record list.
        self._logged_list_error: str | None = None
        # The same of the robot's clean count, asked while no backlog is taken.
        self._logged_count_error: str | None = None

    @property
    def retention(self) -> int:
        """Number of past cleans that are kept."""
        return self._cache.retention

    @retention.setter
    def retention(self, value: int) -> None:
        self._cache.retention = value

    @property
    def readable(self) -> bool:
        """Whether the stored history was taken over whole by the load.

        ``False`` for a store that could not be read, for content that was
        replaced, and when entries were dropped: what depends on the records
        (their maps) is then not deleted for the ids missing here.
        """
        return self._file.readable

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

    def is_final(self, record_id: int) -> bool:
        """Whether a cached record is read for good: not waiting for its second read."""
        return record_id in self._cache.records and record_id not in self._cache.reread

    def is_patrol(self, record_id: int) -> bool:
        """Whether a cached record is of a patrol, not of a clean."""
        record = self.get(record_id)
        return record is not None and is_patrol(record.raw_clean_type)

    def map_candidates(self) -> list[int]:
        """Return the final records the history holds, newest first.

        These get their map in the background, also after a restart: news of
        this run or not, silent or not, once the record is read for good. The
        robot's list and the retention bound them. Patrols are among them.
        """
        return [
            i for i in sorted(self._cache.records, reverse=True) if self.is_final(i)
        ]

    def layer_candidates(self) -> list[int]:
        """Return the final records of cleans, newest first: a patrol has no layers."""
        return [i for i in self.map_candidates() if not self.is_patrol(i)]

    def map_skipped(self) -> dict[int, str]:
        """Return why held records are not candidates for a background map."""
        return {
            record_id: "not read for good yet"
            for record_id in self._cache.records
            if not self.is_final(record_id)
        }

    def listed_ids(self) -> list[int]:
        """Return the robot's list of past cleans; empty if it cannot be read."""
        return self.read_listed() or []

    def read_listed(self) -> list[int] | None:
        """Return the robot's list of past cleans; ``None`` if it cannot be read."""
        try:
            listed = self.source.record_ids()
        except Exception as err:
            error = type(err).__name__
            if error != self._logged_list_error:
                self._logged_list_error = error
                _LOGGER.debug(
                    "Record list of %s unreadable: %s", short_id(self.duid), error
                )
            return None
        self._logged_list_error = None
        return listed

    def _lists_no_cleans(self) -> bool:
        """Return whether the robot's read summary says it has no cleans.

        False if that cannot be told; the error is logged when it changes.
        """
        try:
            empty = self.source.lists_no_cleans()
        except Exception as err:
            error = type(err).__name__
            if error != self._logged_count_error:
                self._logged_count_error = error
                _LOGGER.debug(
                    "Clean count of %s unreadable: %s", short_id(self.duid), error
                )
            return False
        self._logged_count_error = None
        return empty

    def is_listed(self, record_id: int) -> bool:
        """Whether the robot's list of past cleans holds this id now."""
        return record_id in self.listed_ids()

    def timeline(self, record_id: int) -> tuple[CleanTimelineEvent, ...] | None:
        """Return the steps of a cached record; ``None`` while not read.

        An empty tuple is a result: the timeline was read and has no steps.
        """
        return self._cache.timelines.get(record_id)

    def wants_timeline(self, record_id: int) -> bool:
        """Whether the background still reads the timeline of this cached record.

        A given-up timeline is wanted again once its long wait is over.
        """
        pending = self._timelines.pending(self._timeline_listed(), time.monotonic())
        return record_id in pending

    def timeline_askable(self, record_id: int) -> bool:
        """Whether a client's open may ask for the timeline of this cached record.

        Any listed record without its timeline, also a given-up one.
        """
        return record_id in self._timelines.missing(self._timeline_listed())

    def waits_for_retry(self, record_id: int) -> bool:
        """Whether what an open of this id would ask waits for its retry delay.

        That is the timeline of a cached record, else the record. Checked
        before an open abandons another request, so that a refused open
        abandons nothing.
        """
        cached = record_id in self._cache.records
        retries = self._timelines.retries if cached else self._retries
        return retries.waiting(record_id, time.monotonic())

    def timeline_given_up(self, record_id: int) -> bool:
        """Whether a failed timeline failed too often to be read in the usual turn.

        It is asked again in the background after a long wait, or when opened.
        """
        return self._timelines.retries.given_up(record_id)

    @property
    def request_kind(self) -> str:
        """What the request in flight (or the last one) asks for, for the log."""
        return "past timeline" if self._asks_timeline else "record"

    @property
    def request_id(self) -> int | None:
        """The id of the record the request in flight is for; ``None`` without one."""
        return self._request_id

    @property
    def complete(self) -> bool:
        """Whether the first fill is finished.

        False until the robot's list was seen, and while a record of the silent
        backlog is still to be fetched; records given up on do not count.
        """
        if not self._ready or self._cache.known is None:
            return False
        return not self._cache.fill_pending(self._cache.missing(self.listed_ids()))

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
        """Call ``listener()`` when cached records or ``complete`` change.

        A timeline that is added counts as a change too.
        """
        self._change_listeners.append(listener)

        def remove() -> None:
            if listener in self._change_listeners:
                self._change_listeners.remove(listener)

        return remove

    def add_final_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Call ``listener()`` when the set of records read for good changes.

        Unlike the change listeners it also hears of a second read that changed
        nothing (which the card is not told of), and of one dropped because the
        robot no longer lists the record.
        """
        self._final_listeners.append(listener)

        def remove() -> None:
            if listener in self._final_listeners:
                self._final_listeners.remove(listener)

        return remove

    @callback
    def async_observe(self) -> None:
        """Take the silent backlog of a new history once the robot lists records.

        Called on every update, so that a clean finishing before the first request
        is not mistaken for an old one. A robot whose read summary says it has no
        cleans gets an empty backlog, so that its first clean is news; an empty
        list alone may only mean that it is not read yet, and takes nothing.
        """
        if not self._ready:
            return
        if self._cache.known is None:
            listed = self.read_listed()
            if listed:
                self._cache.known = set(listed)
                _LOGGER.debug(
                    "History of %s: new history, %d listed records form the "
                    "silent backlog",
                    short_id(self.duid),
                    len(self._cache.known),
                )
                self._file.save()
            # Not after a list that could not be read.
            elif listed is not None and self._lists_no_cleans():
                self._cache.known = set()
                _LOGGER.debug(
                    "History of %s: new history, the robot lists no cleans, the "
                    "backlog is empty",
                    short_id(self.duid),
                )
                self._file.save()
        self._drop_unlisted()
        self._report()
        self._notify_if_changed()

    @callback
    def async_note_wait(
        self,
        reason: str,
        early: bool = False,
        before: int | None = None,
        skip: frozenset[int] = frozenset(),
    ) -> None:
        """Log why nothing pending is requested now, when the reason changes.

        ``early``: the dock still works, so records that wait for its end anyway
        (to be read again, or failed early) are left out, and where only
        timelines wait, that work is the reason. ``before``: ids from it up, and
        the ids in ``skip``, are not counted.
        """
        count = len(self._allowed(self._due_pending(early), before, skip))
        again = 0 if early else len(self._allowed(self._rereads(), before, skip))
        timelines = len(
            self._allowed(
                self._timelines.pending(self._timeline_listed(), time.monotonic()),
                before,
                skip,
            )
        )
        if early and not count:
            reason = _DOCK_WORKS
        self._progress.waiting(reason, count, again, timelines)

    @callback
    def async_next_due(
        self,
        early: bool = False,
        before: int | None = None,
        skip: frozenset[int] = frozenset(),
    ) -> HistoryJob | None:
        """Return what to request now, if anything.

        Records to be read again and timelines are due only if not ``early``,
        that is once the dock work is over. Logs when all that is left waits.
        Ids from ``before`` up and the ids in ``skip`` are left out of all of it.
        """
        records = [
            i
            for i in self._allowed(self._due_pending(early), before, skip)
            if not self._blocked(i)
        ]
        again: int | None = None
        timelines: list[int] = []
        if not early:
            again = next(
                (
                    i
                    for i in self._allowed(self._rereads(), before, skip)
                    if not self._blocked(i)
                ),
                None,
            )
            timelines = self._allowed(
                self._timelines.due(self._timeline_listed(), time.monotonic()),
                before,
                skip,
            )
        job = next_job(
            records, self._cache.known or set(), timelines, self._cache.fresh, again
        )
        if job is None:
            self.async_note_wait("waiting for retry", early, before, skip)
        return job

    async def async_fetch_next(
        self,
        early: bool = False,
        before: int | None = None,
        skip: frozenset[int] = frozenset(),
    ) -> CleanRecordDetail | None:
        """Send the next due request, for a record or a timeline; at most one.

        Returns the record if one was fetched. ``early``: the dock still works,
        so a record fetched now is read again later, and no timeline is read.
        ``before`` and ``skip`` leave ids out, as in ``async_next_due``.
        Does nothing while another request of this history is in flight.
        """
        if not self._ready:
            return None
        if self._lock.locked():
            self.async_note_wait(
                f"{self.request_kind} request in flight", early, before, skip
            )
            return None
        async with self._lock:
            self.async_observe()
            if (job := self.async_next_due(early, before, skip)) is None:
                return None
            if job.timeline:
                await self._fetch_timeline(job.record_id)
                return None
            return await self._fetch(job.record_id, early)

    async def async_ensure(
        self, record_id: int, early: bool = False
    ) -> CleanRecordDetail | None:
        """Return a record, fetching it and its timeline where still to be read.

        A missing record is fetched with one request and, if it is kept, its
        timeline with another, both under the same lock. For a cached record only
        a timeline not read yet is fetched. Nothing is sent if the history is not
        ready, another request of it is in flight, the robot does not list the
        id, the id waits for its retry delay, or (``early``: the dock still
        works) it waits for the end of that work, as every timeline does. A
        given-up id is asked without its long wait: a client opened it.
        As with ``async_fetch_next``, the caller decides whether the vacuum is
        free. None only without a record (refused, failed or abandoned): a
        timeline that is refused or fails leaves the record.
        """
        if (record := self.get(record_id)) is not None:
            if self._lacks_timeline(record_id) and self._may_ask_timeline(
                record_id, early, self._lock.locked()
            ):
                async with self._lock:
                    self.async_observe()
                    await self._fetch_timeline(record_id)
            return record
        dock = None
        if early and self._retries.failed_early(record_id):
            dock = "waiting for the end of the dock work"
        refusal = self._refusal(record_id, self._retries, dock, self._lock.locked())
        if refusal is not None:
            _LOGGER.debug(
                "History of %s: record %s not requested: %s",
                short_id(self.duid),
                record_id,
                refusal,
            )
            return None
        async with self._lock:
            self.async_observe()
            record = await self._fetch(record_id, early)
            # A record beyond the retention is not kept, nor would its timeline be.
            if self._lacks_timeline(record_id) and self._may_ask_timeline(
                record_id, early, False
            ):
                await self._fetch_timeline(record_id)
            return record

    def _lacks_timeline(self, record_id: int) -> bool:
        """Whether this is a cached record whose timeline the robot could report."""
        return (
            self.source.supports_history
            and record_id in self._cache.records
            and record_id not in self._cache.timelines
        )

    def _may_ask_timeline(self, record_id: int, early: bool, locked: bool) -> bool:
        """Whether a timeline asked for on demand may be requested; log if not."""
        refusal = self._refusal(
            record_id, self._timelines.retries, _DOCK_WORKS if early else None, locked
        )
        if refusal is None:
            return True
        _LOGGER.debug(
            "History of %s: timeline of record %s not requested: %s",
            short_id(self.duid),
            record_id,
            refusal,
        )
        return False

    def _refusal(
        self, record_id: int, retries: RecordRetries, dock: str | None, locked: bool
    ) -> str | None:
        """Why a request asked for on demand is not sent, if anything.

        ``dock`` says why it waits for the end of the dock work, if it does;
        ``locked`` whether another request of this history is in flight.
        """
        reason = None
        if not self._ready:
            reason = "history not ready"
        elif locked:
            reason = f"{self.request_kind} request in flight"
        elif not self.is_listed(record_id):
            reason = "not listed by the robot"
        elif dock is not None:
            reason = dock
        # A given-up id is asked when a client opens it, without its long wait.
        elif retries.waiting(record_id, time.monotonic()):
            reason = "waiting for retry"
        return reason

    async def async_stop(self) -> None:
        """Abandon the request in flight and try to put the history on disk.

        If anything was saved in this run, it is written once more, also when the
        delayed write has started: that write may still be running, and a reload
        must not load the previous file and announce a record again. The file is
        read back; a write that failed leaves the changes pending, and a call
        again repeats it. While Home Assistant stops, the store writes later, at
        its final write, what was handed to it. No write of ours starts after
        this returns. Safe to call more than once.
        """
        self._stopped = True
        self._listeners.clear()
        self._change_listeners.clear()
        if (request := self._request) is not None:
            request.cancel()
            await asyncio.wait({request})
        outcome = await self._file.async_flush()
        _LOGGER.debug("History of %s stopped (%s)", short_id(self.duid), outcome)

    def _timeline_listed(self) -> list[int]:
        """Return the listed ids whose timelines the robot can report."""
        return self.listed_ids() if self.source.supports_history else []

    @staticmethod
    def _allowed(
        ids: list[int], before: int | None, skip: frozenset[int] = frozenset()
    ) -> list[int]:
        """Keep, in order, the ids below ``before`` that are not in ``skip``."""
        return [i for i in ids if (before is None or i < before) and i not in skip]

    def _due_pending(self, early: bool) -> list[int]:
        """Return the pending ids that may be asked at this stage.

        While the dock works, a given-up id waits for the end of that work even
        when it is due again: an early failure counts nothing and would leave
        it due at once afterwards.
        """
        pending = self._cache.pending(self.listed_ids())
        if early:
            return [
                i
                for i in pending
                if not self._retries.failed_early(i) and not self._retries.given_up(i)
            ]
        return pending

    def _rereads(self) -> list[int]:
        """Return the ids that can be read again, oldest first."""
        if not self._cache.reread:
            return []
        return self._cache.rereads(self.listed_ids())

    def _drop_unlisted(self) -> None:
        """Forget second reads of records the robot no longer lists."""
        # An empty list may only mean that core has not read it.
        if not self._cache.reread or not (listed := self.listed_ids()):
            return
        if self._cache.drop_unlisted(listed):
            self._file.save()

    def _report(self) -> None:
        """Log changes of what is missing and the end of a fill."""
        if not (listed := self.listed_ids()) or self._cache.known is None:
            return
        self._progress.older(self._cache.older(listed), self.retention)
        missing = self._cache.missing(listed)
        self._progress.missing(
            len(missing), self._cache.fill_pending(missing), len(self._cache.records)
        )
        if self.source.supports_history:
            self._progress.missing_timelines(len(self._timelines.missing(listed)))

    def _blocked(self, record_id: int) -> bool:
        return self._retries.blocked(record_id, time.monotonic())

    async def _fetch(self, record_id: int, early: bool) -> CleanRecordDetail | None:
        """Send one record request; the caller holds the lock."""
        self._progress.request_sent()
        if not early:
            self._retries.end_early_wait(record_id)
        # A cached record is only ever asked for to read it again.
        again = record_id in self._cache.records
        self._retries.note_asked_again(record_id)
        _LOGGER.debug(
            "History of %s: reading record %s again after the dock work"
            if again
            else "History of %s: fetching record %s",
            short_id(self.duid),
            record_id,
        )
        request = await self._send(record_id, False, self.source.record(record_id))
        if request is None:
            return None
        if (error := request.exception()) is not None:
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

    async def _fetch_timeline(self, record_id: int) -> None:
        """Read the timeline of a cached record; the caller holds the lock."""
        begin = self._cache.records[record_id].begin
        self._progress.request_sent()
        self._timelines.retries.note_asked_again(record_id)
        _LOGGER.debug(
            "History of %s: fetching timeline of record %s",
            short_id(self.duid),
            record_id,
        )
        # The source returns the whole timeline, however many pages, or raises.
        request = await self._send(
            record_id,
            True,
            self.source.timeline(record_id if begin is None else begin),
        )
        if request is None:
            return
        if (error := request.exception()) is not None:
            self._timelines.retries.note_failure(record_id, error, time.monotonic())
        else:
            self._timelines.add(record_id, request.result().events)
            self._file.save()
        self._report()
        self._notify_if_changed()

    async def _send[T](
        self, record_id: int, timeline: bool, answer: Coroutine[Any, Any, T]
    ) -> asyncio.Task[T] | None:
        """Run the one request of this history until it is done.

        Returns the finished task, or ``None`` if its answer must not be used: the
        request was abandoned or the history stopped.
        """
        self._asks_timeline = timeline
        subject = "timeline of record" if timeline else "record"
        name = "clean timeline" if timeline else "clean record"
        try:
            self._request_id = record_id
            request = self.hass.async_create_background_task(
                answer, f"{DOMAIN} {name} {short_id(self.duid)}"
            )
        except BaseException:
            # No task will ever run it; do not leave the answer unawaited.
            answer.close()
            self._request_id = None
            raise
        self._request = request
        try:
            await asyncio.wait({request})
        except asyncio.CancelledError:
            request.cancel()
            await asyncio.wait({request})
            self._log_abandoned(subject, record_id)
            raise
        finally:
            self._request = None
            self._request_id = None
        if request.cancelled():
            self._log_abandoned(subject, record_id)
            return None
        # Read even when stopped, so asyncio does not report it as unhandled.
        request.exception()
        if self._stopped:
            _LOGGER.debug(
                "History of %s: %s %s answer discarded after the stop",
                short_id(self.duid),
                subject,
                record_id,
            )
            return None
        return request

    def _log_abandoned(self, subject: str, record_id: int) -> None:
        _LOGGER.debug(
            "History of %s: %s %s request abandoned",
            short_id(self.duid),
            subject,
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

    def _snapshot(self) -> _ChangeState:
        return (
            tuple((k, id(v)) for k, v in sorted(self._cache.records.items())),
            # A timeline is read once, so which records have one says it all.
            tuple(sorted(self._cache.timelines)),
            self.complete,
        )

    def _notify_final_if_changed(self) -> None:
        final = frozenset(self._cache.records.keys() - self._cache.reread)
        if final == self._last_final:
            return
        self._last_final = final
        for listener in tuple(self._final_listeners):
            try:
                listener()
            except Exception:
                _LOGGER.exception("A clean history final listener failed")

    def _notify_if_changed(self) -> None:
        self._notify_final_if_changed()
        state = self._snapshot()
        if state == self._last_change_state:
            return
        self._last_change_state = state
        self._call_change_listeners()

    @callback
    def async_notify_change(self) -> None:
        """Tell the change listeners of a change this history does not see.

        The map of a record was kept: what a payload shows of the record changed,
        not the records themselves.
        """
        self._call_change_listeners()

    def _call_change_listeners(self) -> None:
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
