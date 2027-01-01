"""Rows with a key, kept in one file of a Home Assistant store.

What a row is, how it is written, read and merged comes from the caller.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable
from typing import Any

from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers.json import json_dumps
from homeassistant.helpers.storage import Store
from homeassistant.util.json import json_loads

# What the JSON writer takes: a number outside a signed 64-bit integer would
# make every save of the file fail.
_INT_MIN, _INT_MAX = -(2**63), 2**63 - 1


def is_int(value: Any) -> bool:
    """Whether a value of a row is a number that can be stored."""
    # ``type``: a boolean is no number of ours.
    return type(value) is int and _INT_MIN <= value <= _INT_MAX


def why_unloadable[Row](
    row: Row, dump: Callable[[Row], Any], load: Callable[[Any], Row]
) -> str | None:
    """Return why ``load`` would refuse the row as ``dump`` writes it, or ``None``.

    A row is kept only when the load takes it: one that it would refuse would
    make the whole file unreadable on every later start, and a number that the
    JSON writer cannot take would make every save fail. ``load`` must raise
    ``ValueError`` in words that hold no value of the row.
    """
    try:
        load(dump(row))
    except ValueError as err:
        return str(err)
    return None


class RowStore[K: (int, str), Row]:
    """The rows of one file, one row per key.

    The file is ``{"rows": [...]}`` with one string of compact JSON per row,
    ordered by key, or as they were added (``by_key``): Home Assistant's store
    indents every value of an array on a line of its own, which made a row of clean
    figures with 8 rooms about 1.7 KB instead of about 0.3 KB. Nothing is written
    before ``async_load`` read the file whole: a file of another version, or of a
    shape that is not ours, is left as it is for the whole run. Only ``limit``
    removes rows: the first ones of that order.
    """

    def __init__(  # noqa: PLR0913 - what a row is comes from the caller, in names
        self,
        hass: HomeAssistant,
        store: Store[dict[str, Any]],
        *,
        logger: logging.Logger,
        label: str,
        name: str,
        limit: int,
        save_delay: float,
        key: Callable[[Row], K],
        dump: Callable[[Row], Any],
        load: Callable[[Any], Row],
        merge: Callable[[Row, Row], Row],
        refuse: Callable[[Row], str | None],
        by_key: bool = True,
    ) -> None:
        """Keep the rows of ``store``.

        ``dump`` gives a row as a value that JSON takes and ``load`` reads it
        back, raising for another shape. ``merge`` puts a new row over the known
        one of its key. ``refuse`` says why a row cannot be stored, in words that
        hold none of its values, or ``None``. Without ``by_key`` the rows keep
        the order in which they were added, also in the file and for the limit. A log
        line starts with ``label`` and ``name``.
        """
        self._hass = hass
        self._store = store
        self._logger = logger
        self._label = label
        self._name = name
        self._limit = limit
        self._save_delay = save_delay
        self._key: Callable[[Row], K] = key
        self._dump = dump
        self._load = load
        self._merge = merge
        self._refuse = refuse
        self._by_key = by_key
        self._rows: dict[K, Row] = {}
        self._readable = False
        # Whether a change is not written yet.
        self._unwritten = False
        # Counts the changes, to see one that comes while a flush waits.
        self._changes = 0
        self._listeners: list[Callable[[], None]] = []

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Call ``listener`` at each ``notify``; returns how to remove it again."""
        self._listeners.append(listener)

        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    def notify(self) -> None:
        """Tell the listeners that the rows changed or were read.

        Whoever changes them calls it once for all of its changes, not ``upsert``. A
        listener that fails is logged and the others are told.
        """
        for listener in tuple(self._listeners):
            try:
                listener()
            except Exception as err:
                self._logger.debug(
                    "%s %s: a listener failed: %s",
                    self._label,
                    self._name,
                    type(err).__name__,
                )

    @property
    def readable(self) -> bool:
        """Whether the file was read whole; without it nothing is written."""
        return self._readable

    @property
    def count(self) -> int:
        """How many rows are kept."""
        return len(self._rows)

    def rows(self) -> list[Row]:
        """Return all the rows.

        Without ``by_key`` in the order in which they were added, the oldest first, also
        after a load; a known row keeps its place as it is filled in. Else in no order.
        """
        return list(self._rows.values())

    def get(self, key: K) -> Row | None:
        """Return the row of a key, if there is one."""
        return self._rows.get(key)

    async def async_load(self) -> None:
        """Read the file; no file, or one Home Assistant moved aside, is no rows.

        Tells the listeners: a client may have come while a new vacuum still read it.
        """
        self._rows, self._readable, self._unwritten = {}, False, False
        try:
            data = await self._store.async_load()
            rows = {} if data is None else self._parse(data)
        except Exception as err:
            self._logger.debug(
                "%s %s: file unreadable, left as it is: %s",
                self._label,
                self._name,
                type(err).__name__,
            )
            return
        self._rows, self._readable = rows, True
        self.notify()

    def upsert(self, rows: Iterable[Row]) -> tuple[int, int]:
        """Add the rows and fill in the known ones; return how many of each.

        A known row is merged with the new one (``merge``); one that does not
        change is not counted. A row that could not be stored as it is
        (``refuse``) is skipped and logged. The last ``limit`` rows of the order are
        kept. Nothing happens while the file is not readable.
        """
        if not self._readable:
            return 0, 0
        new_keys: list[K] = []
        filled = 0
        for row in rows:
            if (why := self._refuse(row)) is not None:
                self._logger.debug(
                    "%s %s: a row skipped: %s", self._label, self._name, why
                )
                continue
            key = self._key(row)
            old = self._rows.get(key)
            if old is None:
                self._rows[key] = row
                new_keys.append(key)
            elif (merged := self._merge(old, row)) != old:
                self._rows[key] = merged
                filled += 1
        if len(self._rows) > self._limit:
            for key in self._keys()[: len(self._rows) - self._limit]:
                del self._rows[key]
        # A row that is older than every kept one of a full file was cut again:
        # it is no change, and no save.
        added = sum(1 for key in new_keys if key in self._rows)
        if added or filled:
            self._unwritten = True
            self._changes += 1
            self._store.async_delay_save(self._data, self._save_delay)
        return added, filled

    async def async_flush(self) -> None:
        """Write what is not written yet, at once; never raises.

        The file is read back: only what is found on disk counts as written, and
        rows that are not on disk stay pending for the next flush. While Home
        Assistant stops, the store writes at its final write: nothing to read
        back then.
        """
        if not self._readable or not self._unwritten:
            return
        data = self._data()
        changes = self._changes
        # Read before the write: the store decides when it is called whether to
        # defer it, and a state that changed meanwhile must not hide a failure.
        stopping = self._hass.state is CoreState.stopping
        try:
            # Replaces a pending delayed save and waits for one being written.
            await self._store.async_save(data)
            if stopping:
                self._logger.debug(
                    "%s %s: left to Home Assistant's final write",
                    self._label,
                    self._name,
                )
                return
            written = await self._store.async_load() == data
        except Exception as err:
            self._logger.debug(
                "%s %s not written: %s", self._label, self._name, type(err).__name__
            )
            return
        if not written:
            self._logger.debug(
                "%s %s not written: the write failed", self._label, self._name
            )
            return
        self._unwritten = self._changes != changes

    def _parse(self, data: Any) -> dict[K, Row]:
        """Return the rows of a stored file; raise if anything is not ours.

        Nothing is skipped: a row left out would be lost with the next save.
        """
        if not isinstance(data, dict) or data.keys() != {"rows"}:
            raise ValueError("not a rows file")
        items = data["rows"]
        if not isinstance(items, list):
            raise ValueError("not a list of rows")
        rows: dict[K, Row] = {}
        for item in items:
            if not isinstance(item, str):
                raise ValueError("not a row")
            row = self._load(json_loads(item))
            key = self._key(row)
            if key in rows:
                raise ValueError("a row listed twice")
            rows[key] = row
        return rows

    def _keys(self) -> list[K]:
        """Return the keys in the order of the file; a ``dict`` keeps that of adding."""
        return sorted(self._rows) if self._by_key else list(self._rows)

    def _data(self) -> dict[str, Any]:
        return {
            "rows": [json_dumps(self._dump(self._rows[key])) for key in self._keys()]
        }
