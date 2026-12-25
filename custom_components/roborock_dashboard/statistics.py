"""What the rows of the finished cleans come to: periods, codes, pace and rooms.

A day is one of the time zone the caller names (Home Assistant's), a clean
belongs to the day it began, and a week starts on Monday. ``None`` is "not
known", never 0. Patrols clean nothing: only the periods and ``patrols_of`` count them.

Pure functions of the rows (``CleanRow``), no Home Assistant; nothing here logs.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta, tzinfo
from statistics import median
from typing import Literal, TypeGuard

from .clean_rows import UNKNOWN_ERROR, UNKNOWN_OBSTACLE, CleanRow
from .parsing.obstacles import OBSTACLE_KEYS
from .parsing.record import is_patrol
from .parsing.room_passes import ROOM_IDS
from .source import NO_MAP

RECENT_DAYS = 30
PERIODS = 8
TOP = 5
# Fewer cleans than this say nothing about what is frequent.
MIN_BASE = 3
PACE_DAYS = 56
PACE_MIN_DAYS = 28
PACE_MIN_CLEANS = 5
# A room that ends sooner was not cleaned, as one behind a closed door.
VISIT_MIN_SECONDS = 30
MEDIAN_MIN_VISITS = 3
# A room whose cells change by more than a fifth was split or merged. The same room
# differs by a few percent from clean to clean, a tiny one by more.
SAME_ROOM_SHARE = 0.8
COMPARED_FROM_CELLS = 100

_PLAIN_OBSTACLE = "obstacle"
# The lowest code of each kind of obstacle that has more than one, as a cat and a dog
# are both a pet. The app has no name for a plain obstacle, so that is no kind.
_FIRST_OF_KIND = {
    code: UNKNOWN_OBSTACLE
    if key == _PLAIN_OBSTACLE
    else min(other for other, name in OBSTACLE_KEYS.items() if name == key)
    for code, key in OBSTACLE_KEYS.items()
}

_COMPLETE = 1
_ZONE_CLEAN = 2
_MM2_PER_M2 = 1_000_000
# A begin outside of these is no date: before, the robot's clock was reset; after,
# it is junk that a date in some zone could not hold.
_BEGIN_FIRST = int(datetime(2015, 1, 1, tzinfo=UTC).timestamp())
_BEGIN_LIMIT = int(datetime(9999, 1, 1, tzinfo=UTC).timestamp())


@dataclass(frozen=True)
class Period:
    """The cleans of one week or month; ``end`` is its last day.

    ``partial`` names the figures that some clean of the period lacks, so that the
    sum is a minimum. A figure that every clean lacks is ``None`` instead.
    """

    start: date
    end: date
    cleans: int
    interrupted: int | None
    area: float | None  # m²
    duration: int | None  # seconds
    mop_washes: int | None
    emptyings: int | None
    avoided: int | None
    patrols: int
    partial: tuple[str, ...]


@dataclass(frozen=True)
class Ranked:
    """The most frequent codes: ``top`` holds (code, in how many cleans).

    ``cleans`` is the number of cleans that knew their codes, ``unnamed`` how many of
    them had one that nobody knows: an empty ``top`` alone is not "none".
    """

    cleans: int
    top: tuple[tuple[int, int], ...]
    unnamed: int


@dataclass(frozen=True)
class Patrols:
    """All the patrols we have a row of; ``since`` is the day of the oldest.

    ``partial``: some patrol lacks its time, so ``duration`` (seconds) is a
    minimum, ``None`` when all of them do.
    """

    count: int
    duration: int | None
    since: date
    partial: bool


def has_day(begin: int | None) -> TypeGuard[int]:
    """Whether a begin is a time a clean can have, so not of a clock that was reset."""
    return begin is not None and _BEGIN_FIRST <= begin < _BEGIN_LIMIT


def _dated(rows: Iterable[CleanRow]) -> list[tuple[int, CleanRow]]:
    """Return the rows with a usable begin, oldest first."""
    dated = [(row.begin, row) for row in rows if has_day(row.begin)]
    return sorted(dated, key=lambda item: (item[0], item[1].id))


def cleans_of(rows: Iterable[CleanRow]) -> list[CleanRow]:
    """Return the cleans among the rows, oldest first: no patrol, with a begin."""
    return [row for _, row in _dated(rows) if not is_patrol(row.clean_type)]


def day_of(begin: int, zone: tzinfo) -> date:
    """Return the day of a time in a zone."""
    return datetime.fromtimestamp(begin, zone).date()


def counted_day(begin: int, zone: tzinfo, today: date) -> date:
    """Return the day a clean counts to: never after today.

    The robot's clock may be ahead.
    """
    return min(day_of(begin, zone), today)


def _is_recent(day: date, today: date, days: int = RECENT_DAYS) -> bool:
    """Whether a day is one of the last days, today included."""
    return (today - day).days < days


def _recent(
    cleans: Iterable[CleanRow], zone: tzinfo, today: date, days: int = RECENT_DAYS
) -> list[CleanRow]:
    """Return the cleans of the last days, today included."""
    return [
        row
        for begin, row in _dated(cleans)
        if _is_recent(counted_day(begin, zone, today), today, days)
    ]


def _start_of(day: date, unit: Literal["week", "month"]) -> date:
    if unit == "week":
        return day - timedelta(days=day.weekday())
    return day.replace(day=1)


def _end_of(start: date, unit: Literal["week", "month"]) -> date:
    if unit == "week":
        return start + timedelta(days=6)
    # Any day of the next month leads to its first one.
    return _start_of(start + timedelta(days=31), unit) - timedelta(days=1)


def _period(start: date, end: date, cleans: Sequence[CleanRow], patrols: int) -> Period:
    columns = {
        "interrupted": [
            None if row.complete is None else int(row.complete != _COMPLETE)
            for row in cleans
        ],
        "area": [row.cleaned_area for row in cleans],
        "duration": [row.duration for row in cleans],
        "mop_washes": [row.mop_washes for row in cleans],
        "emptyings": [row.emptyings for row in cleans],
        "avoided": [row.avoid_count for row in cleans],
    }
    sums: dict[str, int | None] = {}
    partial: list[str] = []
    for name, values in columns.items():
        known = [value for value in values if value is not None]
        sums[name] = sum(known) if known or not values else None
        if known and len(known) < len(values):
            partial.append(name)
    area = sums["area"]
    return Period(
        start=start,
        end=end,
        cleans=len(cleans),
        interrupted=sums["interrupted"],
        area=None if area is None else round(area / _MM2_PER_M2, 1),
        duration=sums["duration"],
        mop_washes=sums["mop_washes"],
        emptyings=sums["emptyings"],
        avoided=sums["avoided"],
        patrols=patrols,
        partial=tuple(partial),
    )


def periods(
    rows: Iterable[CleanRow],
    zone: tzinfo,
    today: date,
    unit: Literal["week", "month"],
) -> tuple[Period, ...]:
    """Return the newest weeks or months, oldest first, up to the current one.

    None is left out between, and none is before the oldest clean: nothing is
    known of that time. The robot keeps patrols longer than cleans, so those before
    the day of the oldest clean do not count either.
    """
    days = [(counted_day(begin, zone, today), row) for begin, row in _dated(rows)]
    since = next((day for day, row in days if not is_patrol(row.clean_type)), None)
    if since is None:
        return ()
    cleans: dict[date, list[CleanRow]] = {}
    patrols: Counter[date] = Counter()
    for day, row in days:
        start = _start_of(day, unit)
        if not is_patrol(row.clean_type):
            cleans.setdefault(start, []).append(row)
        elif day >= since:
            patrols[start] += 1
    starts = [_start_of(today, unit)]
    while len(starts) < PERIODS and starts[-1] > since:
        starts.append(_start_of(starts[-1] - timedelta(days=1), unit))
    return tuple(
        _period(start, _end_of(start, unit), cleans.get(start, []), patrols[start])
        for start in reversed(starts)
    )


def patrols_of(rows: Iterable[CleanRow], zone: tzinfo, today: date) -> Patrols | None:
    """Return what all the patrols come to; ``None`` without one with a begin."""
    found = [(begin, row) for begin, row in _dated(rows) if is_patrol(row.clean_type)]
    if not found:
        return None
    known = [row.duration for _, row in found if row.duration is not None]
    return Patrols(
        count=len(found),
        duration=sum(known) if known else None,
        since=counted_day(found[0][0], zone, today),
        partial=len(known) < len(found),
    )


def _ranked(codes: Sequence[Collection[int]], unknown: int) -> Ranked | None:
    """Rank the codes by the number of cleans, each code once per clean."""
    if len(codes) < MIN_BASE:
        return None
    counts = Counter(code for found in codes for code in set(found) if code != unknown)
    top = sorted(counts.items(), key=lambda item: (-item[1], item[0]))[:TOP]
    unnamed = sum(unknown in found for found in codes)
    return Ranked(cleans=len(codes), top=tuple(top), unnamed=unnamed)


def ranked_obstacles(
    cleans: Iterable[CleanRow], zone: tzinfo, today: date
) -> Ranked | None:
    """Return the most frequent kinds of obstacle of the recent cleans.

    Codes of the same kind count as one, the lowest of them. An obstacle without a
    kind is not listed, but its clean counts to the base and as ``unnamed``.
    ``None`` when fewer than ``MIN_BASE`` cleans knew their obstacles.
    """
    recent = _recent(cleans, zone, today)
    return _ranked(
        [
            {_FIRST_OF_KIND.get(code, code) for code in row.obstacles}
            for row in recent
            if row.obstacles is not None
        ],
        UNKNOWN_OBSTACLE,
    )


def _errors_of(row: CleanRow) -> set[int] | None:
    """Return the errors that a clean's timeline and its record tell.

    ``None`` when neither says anything: a record without an error does not tell
    those that the clean went on after. An error step without a code is an unknown one.
    """
    own = {row.error} if row.error else set()
    if row.errors is None:
        return own or None
    return own | {code or UNKNOWN_ERROR for code in row.errors}


def ranked_errors(
    cleans: Iterable[CleanRow], zone: tzinfo, today: date
) -> Ranked | None:
    """Return the most frequent errors of the recent cleans, as the obstacles."""
    found = [_errors_of(row) for row in _recent(cleans, zone, today)]
    return _ranked([codes for codes in found if codes is not None], UNKNOWN_ERROR)


def pace(cleans: Sequence[CleanRow], zone: tzinfo, today: date) -> int | None:
    """Return the seconds of cleaning per day over the last ``PACE_DAYS``.

    Over the days since the oldest clean when there are fewer. ``None`` when that is
    too short a time or too few cleans, when the last one is long ago, when more than
    half of them lack their duration, or when the others took no time: never 0. With
    some durations missing it is a minimum, as the days count in full.
    """
    span = _recent(cleans, zone, today, PACE_DAYS)
    if len(span) < PACE_MIN_CLEANS or not _recent(span, zone, today, PACE_MIN_DAYS):
        return None
    since = counted_day(_dated(cleans)[0][0], zone, today)
    days = min((today - since).days + 1, PACE_DAYS)
    durations = [row.duration for row in span if row.duration is not None]
    if days < PACE_MIN_DAYS or 2 * len(durations) < len(span):
        return None
    return round(sum(durations) / days) or None


@dataclass(frozen=True)
class Visit:
    """One room cleaned in one clean; ``seconds`` when its time can be used."""

    begin: int
    seconds: int | None


@dataclass(frozen=True)
class RoomStats:
    """How often and when a room was cleaned.

    ``times`` and ``seconds`` (the median of a visit) are of the last
    ``RECENT_DAYS``, ``last`` is of all rows that count: those since the room was
    last split or merged (``restarted``), from the first sign of it on. ``since`` is
    the day they begin, ``None`` when it is not known: then a room without ``last``
    may have been cleaned.
    """

    room: int
    name: str | None
    since: date | None
    restarted: bool
    last: int | None
    times: int
    seconds: int | None
    cells: int | None


@dataclass(frozen=True)
class MapStats:
    """The rooms of one map, and the cleans that no room can be credited with.

    ``untold`` counts the recent cleans that do not tell their rooms: any room may
    have been cleaned at ``untold_last``.
    """

    map: int
    name: str
    current: bool
    untold: int
    untold_last: int | None
    zone_times: int
    zone_last: int | None
    rooms: tuple[RoomStats, ...]


@dataclass(frozen=True)
class KnownMap:
    """A map of the robot: the names of its rooms, and of the current one the cells."""

    map: int
    name: str
    current: bool
    rooms: dict[int, str]
    cells: dict[int, int] | None


def _has_map(row: CleanRow) -> bool:
    return row.map_flag is not None and 0 <= row.map_flag < NO_MAP


def _is_of_rooms(row: CleanRow) -> bool:
    """Whether the clean is of rooms or the whole home: no patrol and no zones."""
    return not is_patrol(row.clean_type) and row.clean_type != _ZONE_CLEAN


def visits(row: CleanRow) -> dict[int, Visit]:
    """Return the rooms that were cleaned in a clean, by room number.

    The room has to be finished, not skipped and not at once. A time longer than the
    whole clean is a wrong one and left out.

    Rows made before 0.21.0 count only the ends that the robot told itself. For them,
    a start is enough in a completed clean without any end of a room, and a time that
    misses a pass whose start is not known is left out.
    """
    if row.begin is None or not _has_map(row) or not _is_of_rooms(row):
        return {}
    runs = [run for run in row.rooms or () if run.room in ROOM_IDS]
    # Meant for rows made before 0.21.0.
    is_start_enough = row.complete == _COMPLETE and not any(
        run.finished for run in runs
    )
    found: dict[int, Visit] = {}
    for run in runs:
        seconds = run.seconds
        if run.skipped:
            continue
        if not run.finished:
            if is_start_enough and run.started:
                found[run.room] = Visit(row.begin, None)
            continue
        if run.finished > run.started:
            seconds = None
        if seconds is not None and seconds < VISIT_MIN_SECONDS:
            continue
        if seconds is not None and row.duration is not None and seconds > row.duration:
            seconds = None
        found[run.room] = Visit(row.begin, seconds)
    return found


def is_untold(row: CleanRow) -> bool:
    """Whether a clean covered some floor without telling which rooms of which map.

    One of zones tells its place by its map alone.
    """
    if is_patrol(row.clean_type):
        return False
    if row.cleaned_area is not None and row.cleaned_area <= 0:
        return False
    if not _has_map(row):
        return True
    return _is_of_rooms(row) and not any(
        run.room in ROOM_IDS for run in row.rooms or ()
    )


def _is_other_room(before: int, now: int) -> bool:
    """Whether a room's cells say that it was split or merged in between."""
    small, large = sorted((before, now))
    return large >= COMPARED_FROM_CELLS and small / large < SAME_ROOM_SHARE


@dataclass(frozen=True, slots=True)
class _Clean:
    """A clean of a map, with what all of its rooms need, worked out once."""

    begin: int
    day: date
    sizes: dict[int, int] | None
    visits: dict[int, Visit]


@dataclass
class _Kept:
    """The cleans that count for a room: those since it was last split or merged.

    ``unsure``: a visit left out may have been after that split.
    """

    cleans: list[_Clean]
    size: int | None = None
    restarted: bool = False
    unsure: bool = False


def _kept(cleans: Sequence[_Clean], room: int, grid: dict[int, int] | None) -> _Kept:
    """Return the cleans that count for a room of a map, given the map's cleans.

    They begin at the first sign of the room: its cells or a visit. Before that
    nothing says that there was such a room.
    The size of a room is compared in time, from the oldest clean. The grid of the
    current map is the last step. It does not tell the day of a split: no clean is left
    then, and so no day to count from.
    """
    kept = _Kept([])
    silent: list[_Clean] = []
    for clean in cleans:
        if clean.sizes is None:
            if not kept.cleans and room not in clean.visits:
                continue
            kept.cleans.append(clean)
            silent.append(clean)
            continue
        cells = clean.sizes.get(room)
        if cells is None:
            # What was before is another room, also when the number comes back.
            kept = _Kept([], restarted=True)
        else:
            if kept.size is not None and _is_other_room(kept.size, cells):
                # A visit of a clean without cells was before or after the split.
                unsure = any(room in item.visits for item in silent)
                kept = _Kept([], restarted=True, unsure=unsure)
            kept.size = cells
            kept.cleans.append(clean)
        silent = []
    if grid is None:
        return kept
    cells = grid.get(room)
    if cells is None:
        return _Kept([], restarted=True)
    if kept.size is not None and _is_other_room(kept.size, cells):
        kept = _Kept([], restarted=True)
    kept.size = cells
    return kept


def _room_stats(
    cleans: Sequence[_Clean], room: int, known: KnownMap, today: date
) -> RoomStats:
    kept = _kept(cleans, room, known.cells or None)
    visited = [clean for clean in kept.cleans if room in clean.visits]
    recent = [clean.visits[room] for clean in visited if _is_recent(clean.day, today)]
    times = [item.seconds for item in recent if item.seconds is not None]
    since = None
    if kept.cleans and (visited or not kept.unsure):
        since = kept.cleans[0].day
    return RoomStats(
        room=room,
        name=known.rooms.get(room),
        since=since,
        restarted=kept.restarted,
        last=visited[-1].visits[room].begin if visited else None,
        times=len(recent),
        seconds=round(median(times)) if len(times) >= MEDIAN_MIN_VISITS else None,
        cells=kept.size,
    )


def _of_map(rows: Iterable[CleanRow], zone: tzinfo, today: date) -> list[_Clean]:
    """Return the cleans of one map with what its rooms need, oldest first."""
    return [
        # A layer without any room says nothing about them, as none does.
        _Clean(
            begin, counted_day(begin, zone, today), row.map_rooms or None, visits(row)
        )
        for begin, row in _dated(rows)
    ]


def _untold(cleans: Iterable[CleanRow], map_flag: int) -> list[CleanRow]:
    """Return the cleans that may have been of any room of a map."""
    return [
        row
        for row in cleans
        if is_untold(row) and (row.map_flag == map_flag or not _has_map(row))
    ]


@dataclass(frozen=True)
class RoomPast:
    """What the cleans tell of the rooms of the current map, by room number.

    ``since``: the begin of the first clean that was of the room as it is now; one
    before it was of another room, split or merged since. It is 0 where nothing tells
    of a split. ``days``: the days on which the room was cleaned since then, each once,
    oldest first; ``ever``: the same also from before a split. ``untold``: the days of
    the cleans that may have been of any room.
    """

    since: dict[int, int]
    days: dict[int, tuple[date, ...]]
    ever: dict[int, tuple[date, ...]]
    untold: tuple[date, ...]


def _days_of(room: int, cleans: Iterable[_Clean]) -> tuple[date, ...]:
    """Return the days on which a room was cleaned, each once."""
    return tuple(dict.fromkeys(clean.day for clean in cleans if room in clean.visits))


def room_past(
    cleans: Iterable[CleanRow],
    map_flag: int,
    cells: dict[int, int],
    zone: tzinfo,
    today: date,
) -> RoomPast:
    """Return the past of the rooms of the current map, whose ``cells`` are given.

    By the rules of ``map_stats``, of what ``cleans_of`` returns.
    """
    ordered = list(cleans)
    of_map = _of_map((row for row in ordered if row.map_flag == map_flag), zone, today)
    untold = _of_map(_untold(ordered, map_flag), zone, today)
    since: dict[int, int] = {}
    days: dict[int, tuple[date, ...]] = {}
    for room in cells:
        kept = _kept(of_map, room, cells)
        if kept.cleans:
            since[room] = kept.cleans[0].begin if kept.restarted else 0
        else:
            # Only the grid shows this split, so it came after every clean.
            since[room] = of_map[-1].begin + 1 if kept.restarted else 0
        days[room] = _days_of(room, kept.cleans)
    return RoomPast(
        since,
        days,
        {room: _days_of(room, of_map) for room in cells},
        tuple(dict.fromkeys(clean.day for clean in untold)),
    )


def map_stats(
    cleans: Iterable[CleanRow], known: KnownMap, zone: tzinfo, today: date
) -> MapStats:
    """Return the figures of a map and of its rooms, by room number.

    ``cleans`` is what ``cleans_of`` returns. One without a known map counts as
    untold on every map.
    """
    ordered = list(cleans)
    rows = [row for row in ordered if row.map_flag == known.map]
    zones = [row for row in rows if row.clean_type == _ZONE_CLEAN]
    untold = _untold(ordered, known.map)
    of_map = _of_map(rows, zone, today)
    rooms = sorted({*known.rooms, *(known.cells or ())} & {*ROOM_IDS})
    return MapStats(
        map=known.map,
        name=known.name,
        current=known.current,
        untold=len(_recent(untold, zone, today)),
        untold_last=untold[-1].begin if untold else None,
        zone_times=len(_recent(zones, zone, today)),
        zone_last=zones[-1].begin if zones else None,
        rooms=tuple(_room_stats(of_map, room, known, today) for room in rooms),
    )


@dataclass(frozen=True)
class StatisticsView:
    """All the figures of a vacuum, as a client sees them on the day ``today``.

    ``since`` is the day of the oldest clean. Without a clean it is ``None`` and
    nothing else but the patrols is told. ``readable``: whether the rows could be
    read at all. ``zone`` is the time zone of every day here.
    """

    zone: tzinfo
    today: date
    readable: bool
    since: date | None = None
    weeks: tuple[Period, ...] = ()
    months: tuple[Period, ...] = ()
    maps: tuple[MapStats, ...] = ()
    obstacles: Ranked | None = None
    errors: Ranked | None = None
    pace: int | None = None
    patrols: Patrols | None = None


def statistics_view(
    rows: Sequence[CleanRow],
    maps: Iterable[KnownMap],
    zone: tzinfo,
    today: date,
    *,
    readable: bool,
) -> StatisticsView:
    """Return all the figures of the rows; ``maps`` in the order to show them."""
    cleans = cleans_of(rows)
    patrols = patrols_of(rows, zone, today)
    if not cleans:
        return StatisticsView(zone, today, readable, patrols=patrols)
    return StatisticsView(
        zone,
        today,
        readable,
        since=counted_day(_dated(cleans)[0][0], zone, today),
        weeks=periods(rows, zone, today, "week"),
        months=periods(rows, zone, today, "month"),
        maps=tuple(map_stats(cleans, known, zone, today) for known in maps),
        obstacles=ranked_obstacles(cleans, zone, today),
        errors=ranked_errors(cleans, zone, today),
        pace=pace(cleans, zone, today),
        patrols=patrols,
    )
