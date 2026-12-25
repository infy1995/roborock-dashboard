"""One row of figures per finished clean, kept for good.

A row holds the record's raw codes and numbers, counts worked out of its
timeline, the obstacles of its kept map by kind and the cells per room of its
layer file. No room names, photo ids, positions or device id: nothing here
could say where in the home anything was. Rows are built from what the history
and the map stores already hold and never asked of the robot; the history's
length and the option to keep maps do not prune them.
"""

from __future__ import annotations

import logging
from collections import Counter
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, fields, replace
from typing import Any

from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers.json import json_dumps
from homeassistant.helpers.storage import Store
from homeassistant.util.json import json_loads

from .const import (
    CLEAN_ROWS_MAX,
    CLEAN_ROWS_SAVE_DELAY,
    CLEAN_ROWS_STORAGE_VERSION,
    DOMAIN,
)
from .parsing import (
    CleanRecordDetail,
    CleanTimelineEvent,
    CleanTimelineEventType,
    RoomPass,
    room_passes,
    skipped_rooms,
)
from .parsing.map_file import MapFile
from .parsing.map_rooms import room_cells
from .past_map_store import StoredMap
from .photo_store import is_vacuum_hash

_LOGGER = logging.getLogger(__name__)

# The codebase's "unknown" for an obstacle that has no kind.
UNKNOWN_OBSTACLE = -1
# The same "unknown" for an error event without its code (field 311): the error
# is counted, so that an empty list still means "no error".
UNKNOWN_ERROR = -1
_PAIR = 2
_ROOM_FIELDS = 5
_COMPLETE = 1
# How much longer than the record says the time of one room may be, in seconds.
_DURATION_SLACK = 70
# What the JSON writer takes: a number outside a signed 64-bit integer would
# make every save of the file fail.
_INT_MIN, _INT_MAX = -(2**63), 2**63 - 1


@dataclass(frozen=True)
class RoomRun:
    """What one room of a clean came to, as raw counts: no single label.

    ``started`` and ``finished`` count the room's passes (``room_passes``),
    ``skipped`` its skips (``skipped_rooms``). ``seconds`` is the time of cleaning
    in all of its passes, ``None`` when none of them finished or it is not known.
    A row made before 0.21.0, whose record left the history since, has them as they
    were then: only the events 42 and 43, and the whole time between the two.
    """

    room: int
    seconds: int | None
    started: int
    finished: int
    skipped: int


@dataclass(frozen=True)
class CleanRow:
    """The figures of one finished clean; ``None`` where they are not known.

    Stored as a JSON array of its fields in this order (``ROW_FIELDS``): id,
    begin, end, duration, area, cleaned_area, passes, complete, finish_reason,
    start_type, clean_type, map_flag, error, mop_washes, emptyings, rooms,
    errors, obstacles, map_rooms, avoid_count. ``rooms`` is an array of ``[room,
    seconds, started, finished, skipped]``, ``obstacles`` and ``map_rooms`` are
    arrays of ``[key, count]``. The store keeps each array as one string of compact
    JSON (``CleanRowStore``).
    """

    id: int
    begin: int | None = None
    end: int | None = None
    duration: int | None = None
    area: int | None = None
    cleaned_area: int | None = None
    passes: int | None = None
    complete: int | None = None
    finish_reason: int | None = None
    start_type: int | None = None
    clean_type: int | None = None
    map_flag: int | None = None
    error: int | None = None
    mop_washes: int | None = None
    emptyings: int | None = None
    rooms: tuple[RoomRun, ...] | None = None
    errors: tuple[int, ...] | None = None
    # Obstacle kind -> how many, and room id -> cells.
    obstacles: dict[int, int] | None = None
    map_rooms: dict[int, int] | None = None
    # Last, as rows stored before 0.20.0 end without it (``from_json``).
    avoid_count: int | None = None


def _count(timeline: Sequence[CleanTimelineEvent], kind: CleanTimelineEventType) -> int:
    return sum(1 for event in timeline if event.event_type is kind)


def _mop_washes(
    record: CleanRecordDetail, timeline: Sequence[CleanTimelineEvent] | None
) -> int | None:
    if record.wash_count is not None:
        return record.wash_count
    if timeline is None:
        return None
    return _count(timeline, CleanTimelineEventType.mop_wash_start)


def _rooms(
    timeline: Sequence[CleanTimelineEvent], record: CleanRecordDetail
) -> tuple[RoomRun, ...]:
    """Return the rooms of a timeline in the order they first start or are skipped."""
    passes: dict[int, list[RoomPass]] = {}
    for item in room_passes(
        timeline, complete=record.complete == _COMPLETE, end=record.end
    ):
        passes.setdefault(item.room, []).append(item)
    skips = Counter(skipped_rooms(timeline))
    # As keys: each room once, in order.
    order: dict[int, None] = {}
    for event in timeline:
        room, kind = event.segment_id, event.event_type
        if room is not None and (
            kind is CleanTimelineEventType.segment_skipped
            or (kind is CleanTimelineEventType.segment_clean_start and room in passes)
        ):
            order[room] = None
    return tuple(
        RoomRun(
            room,
            _seconds(passes.get(room, []), record.duration),
            started=len(passes.get(room, [])),
            finished=sum(item.finished for item in passes.get(room, [])),
            skipped=skips[room],
        )
        for room in order
    )


def _seconds(passes: Sequence[RoomPass], duration: int | None) -> int | None:
    """Return the time of a room that was finished, over all of its passes.

    ``None`` when the time of one of them is not known.

    The states of the timeline give a little more than the record's duration in some
    cleans. Far more is wrong, and stays for the statistics to leave out.
    """
    times = [item.seconds for item in passes if item.seconds is not None]
    if len(times) < len(passes) or not any(item.finished for item in passes):
        return None
    seconds = sum(times)
    if duration is not None and duration < seconds <= duration + _DURATION_SLACK:
        return duration
    return seconds


def _obstacles(stored: StoredMap | None) -> dict[int, int] | None:
    if stored is None or stored.obstacles is None:
        return None
    counts: dict[int, int] = {}
    for item in stored.obstacles["items"]:
        code = item["code"]
        kind = UNKNOWN_OBSTACLE if code is None else code
        counts[kind] = counts.get(kind, 0) + 1
    return counts


def build_row(
    record_id: int,
    record: CleanRecordDetail,
    timeline: Sequence[CleanTimelineEvent] | None,
    stored: StoredMap | None,
    layers: MapFile | None,
) -> CleanRow:
    """Return the row of a clean from what is known of it.

    ``record_id`` is the history's id of the record. A figure that needs a
    timeline, a kept map or a layer file is ``None`` without it, never 0.
    """
    return CleanRow(
        id=record_id,
        begin=record.begin,
        end=record.end,
        duration=record.duration,
        area=record.area,
        cleaned_area=record.cleaned_area,
        passes=record.clean_times,
        complete=record.complete,
        finish_reason=record.raw_finish_reason,
        start_type=record.raw_start_type,
        clean_type=record.raw_clean_type,
        map_flag=record.map_flag,
        error=record.error,
        mop_washes=_mop_washes(record, timeline),
        emptyings=(
            None
            if timeline is None
            else _count(timeline, CleanTimelineEventType.dust_collection_start)
        ),
        rooms=None if timeline is None else _rooms(timeline, record),
        errors=(
            None
            if timeline is None
            else tuple(
                event.values.get(311, UNKNOWN_ERROR)
                for event in timeline
                if event.event_type is CleanTimelineEventType.error
            )
        ),
        obstacles=_obstacles(stored),
        map_rooms=None if layers is None else room_cells(layers),
        avoid_count=record.avoid_count,
    )


def layer_row(record_id: int, layers: MapFile) -> CleanRow:
    """Return a row with only the cells per room of a layer file.

    It fills in the known row of the record (``merge_rows``) and loses nothing.
    """
    return CleanRow(id=record_id, map_rooms=room_cells(layers))


def merge_rows(old: CleanRow, new: CleanRow) -> CleanRow:
    """Return ``new`` over ``old`` by field; a ``None`` never replaces a value.

    How the rooms are judged depends on ``complete``: a new record that does not tell
    it does not replace the rooms of one that did.
    """
    if new.complete is None and old.complete is not None and old.rooms is not None:
        new = replace(new, rooms=old.rooms)
    return replace(
        new,
        **{
            field.name: getattr(old, field.name)
            for field in fields(CleanRow)
            if getattr(new, field.name) is None
        },
    )


def _pairs(value: dict[int, int] | None) -> list[list[int]] | None:
    return None if value is None else [[key, count] for key, count in value.items()]


ROW_FIELDS = tuple(field.name for field in fields(CleanRow))
# How many fields a row of 0.19.0 has: a number of its own, as a field added later
# leaves those rows as they are.
_ROW_LENGTH_0_19 = 19
_ROW_LENGTHS = (len(ROW_FIELDS), _ROW_LENGTH_0_19)
_LISTS = frozenset({"rooms", "errors", "obstacles", "map_rooms"})


def to_json(row: CleanRow) -> list[Any]:
    """Return the row as a JSON array of its fields in ``ROW_FIELDS`` order."""
    data: dict[str, Any] = {name: getattr(row, name) for name in ROW_FIELDS}
    data["rooms"] = (
        None
        if row.rooms is None
        else [
            [run.room, run.seconds, run.started, run.finished, run.skipped]
            for run in row.rooms
        ]
    )
    data["errors"] = None if row.errors is None else list(row.errors)
    data["obstacles"] = _pairs(row.obstacles)
    data["map_rooms"] = _pairs(row.map_rooms)
    return [data[name] for name in ROW_FIELDS]


def _is_int(value: Any) -> bool:
    # ``type``: a boolean is no number of ours.
    return type(value) is int and _INT_MIN <= value <= _INT_MAX


def _to_pairs(value: Any) -> dict[int, int] | None:
    if value is None:
        return None
    if not isinstance(value, list):
        raise ValueError("not a list of pairs")
    found: dict[int, int] = {}
    for pair in value:
        if (
            not isinstance(pair, list)
            or len(pair) != _PAIR
            or not all(map(_is_int, pair))
            or pair[0] in found
        ):
            raise ValueError("not a pair of integers")
        found[pair[0]] = pair[1]
    return found


def _to_rooms(value: Any) -> tuple[RoomRun, ...] | None:
    if value is None:
        return None
    if not isinstance(value, list):
        raise ValueError("not a list of rooms")
    runs: list[RoomRun] = []
    for item in value:
        if (
            not isinstance(item, list)
            or len(item) != _ROOM_FIELDS
            or not _is_int(item[0])
            or not (item[1] is None or _is_int(item[1]))
            or not all(map(_is_int, item[2:]))
        ):
            raise ValueError("not a room")
        runs.append(RoomRun(*item))
    return tuple(runs)


def from_json(data: object) -> CleanRow:
    """Return the row of a stored array; raise ``ValueError`` for another shape.

    A row stored before 0.20.0 has no ``avoid_count``, the last field: not known.
    """
    if not isinstance(data, list) or len(data) not in _ROW_LENGTHS:
        raise ValueError("not a row")
    named = dict(zip(ROW_FIELDS, data, strict=False))
    if not _is_int(named["id"]) or named["id"] <= 0:
        raise ValueError("not a record id")
    plain = {name: value for name, value in named.items() if name not in _LISTS}
    if not all(value is None or _is_int(value) for value in plain.values()):
        raise ValueError("not a number")
    errors = named["errors"]
    if errors is not None and not (
        isinstance(errors, list) and all(map(_is_int, errors))
    ):
        raise ValueError("not a list of errors")
    return CleanRow(
        **plain,
        rooms=_to_rooms(named["rooms"]),
        errors=None if errors is None else tuple(errors),
        obstacles=_to_pairs(named["obstacles"]),
        map_rooms=_to_pairs(named["map_rooms"]),
    )


def _storable(row: CleanRow) -> str | None:
    """Return why the row cannot be stored, or ``None``.

    A row is kept only when the load takes it: one that it would refuse would
    make the whole file unreadable on every later start, and a number that the
    JSON writer cannot take would make every save fail.
    """
    try:
        from_json(to_json(row))
    except ValueError as err:
        # Our own fixed reasons: they hold no value of the row.
        return str(err)
    return None


def _store(hass: HomeAssistant, vacuum: str) -> Store[dict[str, Any]]:
    return Store(
        hass,
        CLEAN_ROWS_STORAGE_VERSION,
        f"{DOMAIN}.cleans.{vacuum}",
        atomic_writes=True,
    )


def _parse(data: Any) -> dict[int, CleanRow]:
    """Return the rows of a stored file; raise if anything is not ours.

    Each row is a string of compact JSON (``to_json``). Nothing is skipped: a
    row left out would be lost with the next save.
    """
    if not isinstance(data, dict) or data.keys() != {"rows"}:
        raise ValueError("not a rows file")
    items = data["rows"]
    if not isinstance(items, list):
        raise ValueError("not a list of rows")
    rows: dict[int, CleanRow] = {}
    for item in items:
        if not isinstance(item, str):
            raise ValueError("not a row")
        row = from_json(json_loads(item))
        if row.id in rows:
            raise ValueError("a row listed twice")
        rows[row.id] = row
    return rows


class CleanRowStore:
    """The rows of one vacuum.

    The file is ``{"rows": [...]}`` with one string of compact JSON per row,
    ordered by id: Home Assistant's store indents every value of an array on a
    line of its own, which made a row of 8 rooms about 1.7 KB instead of about
    0.3 KB. Nothing is written before ``async_load`` read the file whole: a file of
    another version, or of a shape that is not ours, is left as it is for the
    whole run. Rows are never pruned by the history; only ``CLEAN_ROWS_MAX``
    limits them.
    """

    def __init__(self, hass: HomeAssistant, vacuum: str) -> None:
        """``vacuum`` is the ``vacuum_hash`` of the vacuum."""
        self._hass = hass
        # Enough to tell the vacuums apart in the log.
        self._name = vacuum[:6]
        self._store = _store(hass, vacuum)
        self._rows: dict[int, CleanRow] = {}
        self._readable = False
        # Whether a change is not written yet.
        self._unwritten = False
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
                _LOGGER.debug(
                    "Clean rows %s: a listener failed: %s",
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

    def rows(self) -> list[CleanRow]:
        """Return all the rows, in no order."""
        return list(self._rows.values())

    def get(self, record_id: int) -> CleanRow | None:
        """Return the row of a record, if there is one."""
        return self._rows.get(record_id)

    async def async_load(self) -> None:
        """Read the file; no file, or one Home Assistant moved aside, is no rows.

        Tells the listeners: a client may have come while a new vacuum still read it.
        """
        self._rows, self._readable, self._unwritten = {}, False, False
        try:
            data = await self._store.async_load()
            rows = {} if data is None else _parse(data)
        except Exception as err:
            _LOGGER.debug(
                "Clean rows %s: file unreadable, left as it is: %s",
                self._name,
                type(err).__name__,
            )
            return
        self._rows, self._readable = rows, True
        self.notify()

    def upsert(self, rows: Iterable[CleanRow]) -> tuple[int, int]:
        """Add the rows and fill in the known ones; return how many of each.

        A known row takes the new values over the old ones and loses none
        (``merge_rows``); one that does not change is not counted. A row that
        could not be stored as it is (an id that is not positive, a number the
        JSON writer cannot take) is skipped and logged. The
        ``CLEAN_ROWS_MAX`` rows with the highest ids are kept. Nothing happens
        while the file is not readable.
        """
        if not self._readable:
            return 0, 0
        new_ids: list[int] = []
        filled = 0
        for row in rows:
            if (why := _storable(row)) is not None:
                _LOGGER.debug("Clean rows %s: a row skipped: %s", self._name, why)
                continue
            old = self._rows.get(row.id)
            if old is None:
                self._rows[row.id] = row
                new_ids.append(row.id)
            elif (merged := merge_rows(old, row)) != old:
                self._rows[row.id] = merged
                filled += 1
        if len(self._rows) > CLEAN_ROWS_MAX:
            for record_id in sorted(self._rows)[: len(self._rows) - CLEAN_ROWS_MAX]:
                del self._rows[record_id]
        # A row that is older than every kept one of a full file was cut again:
        # it is no change, and no save.
        added = sum(1 for record_id in new_ids if record_id in self._rows)
        if added or filled:
            self._unwritten = True
            self._store.async_delay_save(self._data, CLEAN_ROWS_SAVE_DELAY)
        return added, filled

    async def async_flush(self) -> None:
        """Write what is not written yet, at once; never raises.

        ``Store.async_save`` only logs a failed write, so the file is read back;
        rows that are not on disk stay pending for the next flush. While Home
        Assistant stops, the store writes at its final write: nothing to read
        back then.
        """
        if not self._readable or not self._unwritten:
            return
        data = self._data()
        # Read before the write: the store decides when it is called whether to
        # defer it, and a state that changed meanwhile must not hide a failure.
        stopping = self._hass.state is CoreState.stopping
        try:
            # Replaces a pending delayed save and waits for one being written.
            await self._store.async_save(data)
            if stopping:
                _LOGGER.debug(
                    "Clean rows %s: left to Home Assistant's final write", self._name
                )
                return
            written = await self._store.async_load() == data
        except Exception as err:
            _LOGGER.debug(
                "Clean rows %s not written: %s", self._name, type(err).__name__
            )
            return
        if not written:
            _LOGGER.debug("Clean rows %s not written: the write failed", self._name)
            return
        self._unwritten = False

    def _data(self) -> dict[str, Any]:
        return {
            "rows": [json_dumps(to_json(self._rows[key])) for key in sorted(self._rows)]
        }


async def async_delete_clean_rows(hass: HomeAssistant, vacuum: str) -> None:
    """Delete the rows file of a vacuum."""
    if not is_vacuum_hash(vacuum):
        _LOGGER.debug("Not deleting clean rows: not a vacuum hash")
        return
    await _store(hass, vacuum).async_remove()
    _LOGGER.debug("Clean rows %s: deleted", vacuum[:6])
