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
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, fields, replace
from typing import Any, Literal, get_args

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import (
    CLEAN_ROWS_MAX,
    CLEAN_ROWS_SAVE_DELAY,
    CLEAN_ROWS_STORAGE_VERSION,
    DOMAIN,
)
from .parsing import CleanRecordDetail, CleanTimelineEvent, CleanTimelineEventType
from .parsing.map_file import MapFile
from .parsing.map_rooms import room_cells
from .past_map_store import StoredMap
from .photo_store import is_vacuum_hash

_LOGGER = logging.getLogger(__name__)

RoomState = Literal["done", "cut", "skipped"]
_ROOM_STATES: tuple[str, ...] = get_args(RoomState)
# The codebase's "unknown" for an obstacle that has no kind.
UNKNOWN_OBSTACLE = -1
_PAIR = 2
_ROOM_FIELDS = 3


@dataclass(frozen=True)
class RoomRun:
    """What one room of a clean came to, by the room's id."""

    id: int
    time: int | None
    state: RoomState


@dataclass(frozen=True)
class CleanRow:
    """The figures of one finished clean; ``None`` where they are not known."""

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


_ROOM_EVENTS = (
    CleanTimelineEventType.segment_clean_start,
    CleanTimelineEventType.segment_clean_end,
    CleanTimelineEventType.segment_skipped,
)


def _rooms(timeline: Sequence[CleanTimelineEvent]) -> tuple[RoomRun, ...]:
    """Return the rooms of a timeline in the order they first appear.

    A room with any pass that started and has no end is ``cut``, with the summed
    time of its finished passes (``None`` when none finished): a start while the
    room's previous pass is still open leaves that pass without an end. Else a
    room with an end is ``done``: the summed time of its passes, ``None`` when
    its only end has no start. A room that was only skipped is ``skipped``; one
    that started and was then skipped stays ``cut``.
    """
    order: list[int] = []
    total: dict[int, int] = {}
    started: dict[int, int] = {}
    finished: set[int] = set()
    unfinished: set[int] = set()
    ended: set[int] = set()
    skipped: set[int] = set()
    for event in timeline:
        room, kind = event.segment_id, event.event_type
        if room is None or kind not in _ROOM_EVENTS:
            continue
        if room not in order:
            order.append(room)
        if kind is CleanTimelineEventType.segment_clean_start:
            if room in started:
                unfinished.add(room)
            started[room] = event.time
        elif kind is CleanTimelineEventType.segment_clean_end:
            ended.add(room)
            begin = started.pop(room, None)
            if begin is not None:
                total[room] = total.get(room, 0) + max(0, event.time - begin)
                finished.add(room)
        else:
            skipped.add(room)
    runs: list[RoomRun] = []
    for room in order:
        time = total[room] if room in finished else None
        if room in started or room in unfinished:
            runs.append(RoomRun(room, time, "cut"))
        elif room in ended:
            runs.append(RoomRun(room, time, "done"))
        else:
            runs.append(RoomRun(room, None, "skipped"))
    return tuple(runs)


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
        rooms=None if timeline is None else _rooms(timeline),
        errors=(
            None
            if timeline is None
            else tuple(
                code
                for event in timeline
                if event.event_type is CleanTimelineEventType.error
                if (code := event.values.get(311)) is not None
            )
        ),
        obstacles=_obstacles(stored),
        map_rooms=None if layers is None else room_cells(layers),
    )


def merge_rows(old: CleanRow, new: CleanRow) -> CleanRow:
    """Return ``new`` over ``old`` by field; a ``None`` never replaces a value."""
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


def to_json(row: CleanRow) -> dict[str, Any]:
    """Return the row as plain JSON."""
    data: dict[str, Any] = {
        field.name: getattr(row, field.name) for field in fields(row)
    }
    data["rooms"] = (
        None
        if row.rooms is None
        else [[run.id, run.time, run.state] for run in row.rooms]
    )
    data["errors"] = None if row.errors is None else list(row.errors)
    data["obstacles"] = _pairs(row.obstacles)
    data["map_rooms"] = _pairs(row.map_rooms)
    return data


def _is_int(value: Any) -> bool:
    # ``type``: a boolean is no number of ours.
    return type(value) is int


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
            or item[2] not in _ROOM_STATES
        ):
            raise ValueError("not a room")
        runs.append(RoomRun(item[0], item[1], item[2]))
    return tuple(runs)


def from_json(data: object) -> CleanRow:
    """Return the row of stored JSON; raise ``ValueError`` for another shape."""
    names = {field.name for field in fields(CleanRow)}
    if not isinstance(data, dict) or data.keys() != names:
        raise ValueError("not a row")
    if not _is_int(data["id"]) or data["id"] <= 0:
        raise ValueError("not a record id")
    plain = {
        name: data[name]
        for name in names - {"rooms", "errors", "obstacles", "map_rooms"}
    }
    if not all(value is None or _is_int(value) for value in plain.values()):
        raise ValueError("not a number")
    errors = data["errors"]
    if errors is not None and not (
        isinstance(errors, list) and all(map(_is_int, errors))
    ):
        raise ValueError("not a list of errors")
    return CleanRow(
        **plain,
        rooms=_to_rooms(data["rooms"]),
        errors=None if errors is None else tuple(errors),
        obstacles=_to_pairs(data["obstacles"]),
        map_rooms=_to_pairs(data["map_rooms"]),
    )


def _store(hass: HomeAssistant, vacuum: str) -> Store[dict[str, Any]]:
    return Store(
        hass,
        CLEAN_ROWS_STORAGE_VERSION,
        f"{DOMAIN}.cleans.{vacuum}",
        atomic_writes=True,
    )


def _parse(data: Any) -> dict[int, CleanRow]:
    """Return the rows of a stored file; raise if anything is not ours.

    Nothing is skipped: a row left out would be lost with the next save.
    """
    if not isinstance(data, dict) or data.keys() != {"rows"}:
        raise ValueError("not a rows file")
    items = data["rows"]
    if not isinstance(items, list):
        raise ValueError("not a list of rows")
    rows: dict[int, CleanRow] = {}
    for item in items:
        row = from_json(item)
        if row.id in rows:
            raise ValueError("a row listed twice")
        rows[row.id] = row
    return rows


class CleanRowStore:
    """The rows of one vacuum.

    Nothing is written before ``async_load`` read the file whole: a file of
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

    @property
    def readable(self) -> bool:
        """Whether the file was read whole; without it nothing is written."""
        return self._readable

    @property
    def count(self) -> int:
        """How many rows are kept."""
        return len(self._rows)

    def get(self, record_id: int) -> CleanRow | None:
        """Return the row of a record, if there is one."""
        return self._rows.get(record_id)

    async def async_load(self) -> None:
        """Read the file; no file, or one Home Assistant moved aside, is no rows."""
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

    def upsert(self, rows: Iterable[CleanRow]) -> tuple[int, int]:
        """Add the rows and fill in the known ones; return how many of each.

        A known row takes the new values over the old ones and loses none
        (``merge_rows``); one that does not change is not counted. The
        ``CLEAN_ROWS_MAX`` rows with the highest ids are kept. Nothing happens
        while the file is not readable.
        """
        if not self._readable:
            return 0, 0
        new_ids: list[int] = []
        filled = 0
        for row in rows:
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
        """Write what is not written yet, at once; never raises."""
        if not self._readable or not self._unwritten:
            return
        try:
            await self._store.async_save(self._data())
        except Exception as err:
            _LOGGER.debug(
                "Clean rows %s not written: %s", self._name, type(err).__name__
            )
            return
        self._unwritten = False

    def _data(self) -> dict[str, Any]:
        return {"rows": [to_json(self._rows[key]) for key in sorted(self._rows)]}


async def async_delete_clean_rows(hass: HomeAssistant, vacuum: str) -> None:
    """Delete the rows file of a vacuum."""
    if not is_vacuum_hash(vacuum):
        _LOGGER.debug("Not deleting clean rows: not a vacuum hash")
        return
    await _store(hass, vacuum).async_remove()
    _LOGGER.debug("Clean rows %s: deleted", vacuum[:6])
