"""Persistence of the clean history: the Store of one vacuum and its contents.

The key, loading with its validation, saving and removal. What is requested from
the robot, and when, is not decided here.
"""

from __future__ import annotations

import hashlib
import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN, HISTORY_SAVE_DELAY, MAX_RETENTION, STORAGE_VERSION
from .parsing import (
    CleanRecordDetail,
    CleanRecordParseError,
    CleanTimelineEvent,
    CleanTimelineParseError,
    event_to_raw,
    parse_event,
)
from .record_retries import forget_failures
from .util import short_id

# These lines belong to the history in the log, whichever module writes them.
_LOGGER = logging.getLogger(f"{__package__}.history")


@dataclass(frozen=True)
class StoredHistory:
    """What the store of a history holds."""

    records: dict[int, CleanRecordDetail]
    # Ids that are never announced; ``None`` while there is no history yet.
    known: set[int] | None
    # Cached records that are to be read again.
    reread: set[int]
    # The steps of the records whose timeline was read.
    timelines: dict[int, tuple[CleanTimelineEvent, ...]]


def history_store_key(duid: str) -> str:
    """Return the key (file name) of the store of a vacuum's history.

    Home Assistant names its stores in messages and repair issues, so the key
    holds a hash of the device id rather than the id.
    """
    digest = hashlib.sha256(duid.encode()).hexdigest()[:16]
    return f"{DOMAIN}.history.{digest}"


def history_store(hass: HomeAssistant, key: str) -> Store[dict[str, Any]]:
    """Return the store with this history key."""
    return Store(hass, STORAGE_VERSION, key, atomic_writes=True)


async def async_delete_history(hass: HomeAssistant, key: str) -> None:
    """Delete the stored history with this key and forget its failed requests."""
    await history_store(hass, key).async_remove()
    forget_failures(hass, key)
    _LOGGER.debug("Deleted the history store %s", key)


def _parse_timeline(stored: Any) -> tuple[CleanTimelineEvent, ...] | None:
    """Return the steps of a stored timeline; ``None`` if it cannot be used."""
    if not isinstance(stored, list):
        return None
    try:
        return tuple(parse_event(raw) for raw in stored)
    except CleanTimelineParseError:
        return None


def _item(history: StoredHistory, record_id: int) -> dict[str, Any]:
    """Return the stored form of a record, with its timeline if that was read."""
    item: dict[str, Any] = {
        "id": record_id,
        "record": history.records[record_id].to_dict(),
    }
    if (events := history.timelines.get(record_id)) is not None:
        item["timeline"] = [event_to_raw(event) for event in events]
    return item


class HistoryFile:
    """Loads and saves the store of one vacuum's history."""

    def __init__(
        self, hass: HomeAssistant, duid: str, contents: Callable[[], StoredHistory]
    ) -> None:
        """``contents`` returns the history as it is when it is written."""
        self.duid = duid
        self._hass = hass
        self._contents = contents
        self._store = history_store(hass, history_store_key(duid))
        # Set when the store could not be read: its file is then left alone.
        self._read_only = False
        # Whether the last load took over everything the store held: false for a
        # store that cannot be read, content replaced or entries dropped.
        self._readable = True
        # Whether anything was handed to the store since the last write of our
        # own (`async_flush`), which has to repeat it.
        self._unflushed = False

    @property
    def key(self) -> str:
        return self._store.key

    @property
    def readable(self) -> bool:
        """Whether the load took over all the store held.

        A store that is missing, or that Home Assistant moved aside, reads as
        empty and is still readable: a caller that deletes by the records
        (their maps) must also treat a history without records as doubtful.
        """
        return self._readable

    async def async_load(self) -> StoredHistory | None:
        """Read the stored history; ``None`` if there is none to take over.

        Content that is not a history gives ``None``, so it is replaced. A store
        that cannot be read at all (a read error, another version) keeps its
        file: nothing is saved from then on.
        """
        self._readable = True
        try:
            data = await self._store.async_load()
        except Exception as err:
            self._read_only = True
            self._readable = False
            _LOGGER.debug(
                "History of %s unreadable (%s); the file is kept and nothing is "
                "saved in this run",
                short_id(self.duid),
                type(err).__name__,
            )
            return None
        if data is None:
            return None
        try:
            return self._parse(data)
        except Exception as err:
            self._readable = False
            _LOGGER.debug(
                "History of %s unreadable (%s); starting empty",
                short_id(self.duid),
                type(err).__name__,
            )
            return None

    def save(self) -> None:
        """Write the history after a short delay."""
        if self._read_only:
            return
        self._unflushed = True
        self._store.async_delay_save(self._data, HISTORY_SAVE_DELAY)

    async def async_flush(self) -> str:
        """Write now whatever was saved in this run; return what happened.

        For use once nothing calls ``save`` any more (the history is stopped): a
        delayed save queued in between would answer the read-back below.
        ``Store.async_save`` only logs a failed write, so the file is read back.
        The outcome is "changes written", "changes not written: <why>" (they
        stay pending for the next flush), "changes left to Home Assistant's final
        write" (while it stops the store writes later, so there is nothing to
        read back), "nothing to write" or "the stored file is kept".
        """
        if self._read_only:
            return "the stored file is kept"
        if not self._unflushed:
            return "nothing to write"
        data = self._data()
        # Read before the write: the store decides when it is called whether to
        # defer it, and a state that changed meanwhile must not hide a failure.
        stopping = self._hass.state is CoreState.stopping
        try:
            # Replaces a pending delayed save and waits for one being written.
            await self._store.async_save(data)
            if stopping:
                return "changes left to Home Assistant's final write"
            written = await self._store.async_load() == data
        except Exception as err:
            return f"changes not written: {type(err).__name__}"
        if not written:
            return "changes not written: the write failed"
        self._unflushed = False
        return "changes written"

    def _parse(self, data: Any) -> StoredHistory:
        """Take over stored data; raise if it is not a history at all."""
        items, known = data["records"], data["known"]
        if not isinstance(items, list) or not isinstance(known, list):
            raise ValueError("not a history")
        known_ids = {item for item in known if type(item) is int}
        records: dict[int, CleanRecordDetail] = {}
        timelines: dict[int, tuple[CleanTimelineEvent, ...]] = {}
        dropped = unusable = 0
        for item in items:
            try:
                record_id = item["id"]
                if type(record_id) is not int:
                    raise TypeError("record id is not an integer")
                records[record_id] = CleanRecordDetail.from_dict(item["record"])
            except (KeyError, TypeError, CleanRecordParseError):
                dropped += 1
                continue
            # The timeline of an id belongs to the entry whose record is kept.
            timelines.pop(record_id, None)
            # Optional: not read yet, or a store written by an older version.
            if "timeline" not in item:
                continue
            if (events := _parse_timeline(item["timeline"])) is None:
                unusable += 1
            else:
                timelines[record_id] = events
        if dropped:
            self._readable = False
            _LOGGER.debug(
                "History of %s: %d unusable entries dropped",
                short_id(self.duid),
                dropped,
            )
        if unusable:
            _LOGGER.debug(
                "History of %s: %d unusable timelines dropped",
                short_id(self.duid),
                unusable,
            )
        reread = self._parse_reread(data.get("reread", []), records)
        return StoredHistory(records, known_ids, reread, timelines)

    def _parse_reread(
        self, stored: Any, records: dict[int, CleanRecordDetail]
    ) -> set[int]:
        """Return the stored ids to be read again; older stores have none."""
        if not isinstance(stored, list):
            _LOGGER.debug(
                "History of %s: list of records to be read again unusable; dropped",
                short_id(self.duid),
            )
            return set()
        return {item for item in stored if type(item) is int and item in records}

    def _data(self) -> dict[str, Any]:
        """Return what is written to the store; called when it is written."""
        history = self._contents()
        _LOGGER.debug(
            "History of %s: writing %d records",
            short_id(self.duid),
            len(history.records),
        )
        return {
            "records": [
                _item(history, record_id)
                for record_id in sorted(history.records, reverse=True)
            ],
            # The robot keeps far fewer ids than this, so none it lists is lost.
            "known": sorted(history.known or (), reverse=True)[:MAX_RETENTION],
            # Optional: stores written by older versions lack it.
            "reread": sorted(history.reread, reverse=True),
        }
