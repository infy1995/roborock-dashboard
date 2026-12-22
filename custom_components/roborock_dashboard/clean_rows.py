"""One row of figures per finished clean, kept for good.

A row holds the record's raw codes and numbers, counts worked out of its
timeline, the obstacles of its kept map by kind and the cells per room of its
layer file. No room names, photo ids, positions or device id: nothing here
could say where in the home anything was. Rows are built from what the history
and the map stores already hold and never asked of the robot; the history's
length and the option to keep maps do not prune them.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, fields, replace
from typing import Any, Literal, get_args

from .parsing import CleanRecordDetail, CleanTimelineEvent, CleanTimelineEventType
from .parsing.map_file import MapFile
from .parsing.map_rooms import room_cells
from .past_map_store import StoredMap

RoomState = Literal["done", "cut", "skipped"]
_ROOM_STATES: tuple[str, ...] = get_args(RoomState)
# The codebase's "unknown" for an obstacle that has no kind.
UNKNOWN_OBSTACLE = -1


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


def _rooms(timeline: Sequence[CleanTimelineEvent]) -> tuple[RoomRun, ...]:
    """Return the rooms of a timeline in the order they first appear.

    Each start with its end adds its time and makes the room ``done``; a room
    with a start and no end at all is ``cut``; one only skipped is ``skipped``.
    """
    order: list[int] = []
    total: dict[int, int] = {}
    started: dict[int, int] = {}
    ended: set[int] = set()
    skipped: set[int] = set()
    for event in timeline:
        room = event.segment_id
        if room is None:
            continue
        kind = event.event_type
        if kind not in (
            CleanTimelineEventType.segment_clean_start,
            CleanTimelineEventType.segment_clean_end,
            CleanTimelineEventType.segment_skipped,
        ):
            continue
        if room not in order:
            order.append(room)
        if kind is CleanTimelineEventType.segment_clean_start:
            started[room] = event.time
        elif kind is CleanTimelineEventType.segment_clean_end:
            begin = started.pop(room, None)
            if begin is not None:
                total[room] = total.get(room, 0) + max(0, event.time - begin)
                ended.add(room)
        else:
            skipped.add(room)
    runs: list[RoomRun] = []
    for room in order:
        if room in ended:
            runs.append(RoomRun(room, total[room], "done"))
        elif room in started:
            runs.append(RoomRun(room, None, "cut"))
        elif room in skipped:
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
    """Return ``new`` over ``old``, field by field: a ``None`` never replaces a value."""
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
            or len(pair) != 2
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
            or len(item) != 3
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
