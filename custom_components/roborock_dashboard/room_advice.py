"""Settings to suggest for each room, out of what we hold: nothing is asked or sent.

The rule begins with the usual of the home, as the past cleans tell it, moves it by
one step for the kind of a room, cleans a room that is cleaned rarely in two passes,
and has the last word on water: a dry room stays dry, and much water goes on tiles
only. Each suggestion comes for three goals, which differ in the passes alone, with
the reasons that moved a value and the time that the room takes.

The usual never learns from the rule itself: a room does not vote for what the rule
decides for it, so a suggestion for the goal usual that was saved and cleaned with
comes out the same.

Pure functions, no Home Assistant; nothing here logs, and what the vacuum has not
told is ``None``.
"""

from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import Counter
from collections.abc import Collection, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import date, tzinfo
from statistics import median
from typing import Final, Literal

from roborock import VacuumModes, WaterModes

from .parsing import (
    CleanRecordDetail,
    CleanTimelineEvent,
    RoomPass,
    room_passes,
    skipped_rooms,
)
from .parsing.clean_modes import AppMode, CleanModeFeatures
from .parsing.room_settings import (
    RoomKey,
    RoomValues,
    room_defaults,
    room_modes,
    room_options,
)
from .statistics import day_of

type Goal = Literal["quick", "usual", "thorough"]
type RoomKind = Literal["bedroom", "hall", "dining", "kitchen", "bathroom"]
type Floor = Literal["wood", "tile"]
type ReasonCode = Literal["dry", "kind", "floor", "often", "usual", "basic"]
# The seconds of a room in one pass and in two.
type Seconds = tuple[int, int]

GOALS: Final[tuple[Goal, ...]] = ("quick", "usual", "thorough")

# The kinds of rooms that move a setting, by the code of the room's start (field 422);
# every other one, or none, is an ordinary room.
_KINDS: Final[dict[int, RoomKind]] = {
    1: "bedroom",
    2: "bedroom",
    3: "bedroom",
    8: "hall",
    13: "dining",
    14: "kitchen",
    15: "bathroom",
}
# By how many steps a kind moves the suction and the water.
_STEPS: Final[dict[RoomKind, tuple[int, int]]] = {
    "bedroom": (-1, -1),
    "hall": (1, 0),
    "dining": (1, 1),
    "kitchen": (1, 1),
    "bathroom": (0, 1),
}
_FLOORS: Final[dict[int, Floor]] = {3: "wood", 4: "tile"}

# The steps of the suction and of the water, low to high: never Max+ and never off.
_SUCTIONS: Final = (
    VacuumModes.QUIET.code,
    VacuumModes.BALANCED.code,
    VacuumModes.TURBO.code,
    VacuumModes.MAX.code,
)
_WATERS: Final = (WaterModes.LOW.code, WaterModes.MEDIUM.code, WaterModes.HIGH.code)
# The same on a vacuum with the water slider.
_SLIDER_WATERS: Final = (
    WaterModes.PURE_WATER_FLOW_SMALL.code,
    WaterModes.PURE_WATER_FLOW_MIDDLE.code,
    WaterModes.PURE_WATER_SUPER_BEGIN.code,
)
_SLIDER: Final = range(
    WaterModes.PURE_WATER_FLOW_START.code, WaterModes.PURE_WATER_FLOW_END.code + 1
)
_BALANCED: Final = _SUCTIONS.index(VacuumModes.BALANCED.code)
_LOW, _MEDIUM, _HIGH = range(3)
_NO_WATER: Final = WaterModes.OFF.code
# What the timeline leaves out of the code of a suction, a water and a route.
_SUCTION_BASE, _WATER_BASE, _ROUTE_BASE = 100, 200, 300

_BOTH: Final[AppMode] = "vac_and_mop"
_DRY: Final[AppMode] = "vacuum"
_THEN_MOP: Final[AppMode] = "vac_then_mop"

# In how many cleans a value has to be seen, and what share of the votes it needs.
_USUAL_CLEANS = 3
_USUAL_PERCENT = 60
# As many cleans of a room without water make it a dry one.
_DRY_CLEANS = 3
# When a room counts as cleaned rarely: the days looked at, how many of them it needs
# and over how long, and the mean gap from which two passes are worth it.
_OFTEN_WINDOW = 60
_OFTEN_VISITS = 3
_OFTEN_SPAN = 14
_OFTEN_GAP = 5
# The time of a room: what counts as cleaned, how many cleans tell it, how much longer
# two passes take than one, and how many thirds of the floor need a time of their own.
_VISIT_SECONDS = 30
_TIMED_CLEANS = 2
_TWO_PASSES = 1.6
_TIMED_THIRDS = 2

_COMPLETE = 1
# The passes a room can have: the first is of the goal quick, the last of thorough.
_PASSES: Final = (1, 2)


@dataclass(frozen=True, slots=True)
class _RoomClean:
    """What a clean tells of one room.

    ``kind``: the newest raw code of its kind. ``wet``: whether it had water, each
    answer of its passes once. ``items``: the passes that may vote. ``times``: the
    seconds by water and passes.
    """

    kind: int | None
    wet: frozenset[bool]
    items: tuple[RoomPass, ...]
    times: Mapping[tuple[bool, int], int]


def _room_clean(items: Sequence[RoomPass], *, is_skipped: bool) -> _RoomClean:
    kinds = [item.kind for item in items if item.kind is not None]
    seconds: dict[tuple[bool, int], list[int | None]] = {}
    for item in items:
        is_wet = _is_wet(item)
        if is_wet is not None and item.passes in _PASSES:
            seconds.setdefault((is_wet, item.passes), []).append(item.seconds)
    # The parts of a room that was left and gone on with are one time of it.
    sums = {
        key: sum(part for part in parts if part is not None)
        for key, parts in seconds.items()
        if None not in parts
    }
    is_whole = not is_skipped and all(item.finished for item in items)
    return _RoomClean(
        kind=kinds[-1] if kinds else None,
        wet=frozenset(
            is_wet for item in items if (is_wet := _is_wet(item)) is not None
        ),
        items=() if is_skipped else tuple(item for item in items if item.finished),
        times={
            key: total
            for key, total in sums.items()
            if is_whole and total >= _VISIT_SECONDS
        },
    )


@dataclass(frozen=True, slots=True)
class PastClean:
    """A clean of rooms or of the whole home, as its timeline tells it.

    ``skipped``: the rooms that were skipped in it, also after their pass had ended.
    ``rooms``: what it tells of each room, worked out once.
    """

    begin: int
    passes: tuple[RoomPass, ...]
    skipped: frozenset[int] = frozenset()
    rooms: Mapping[int, _RoomClean] = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        by_room: dict[int, list[RoomPass]] = {}
        for item in self.passes:
            by_room.setdefault(item.room, []).append(item)
        rooms = {
            room: _room_clean(items, is_skipped=room in self.skipped)
            for room, items in by_room.items()
        }
        object.__setattr__(self, "rooms", rooms)


@dataclass(frozen=True, slots=True)
class AdviceInput:
    """What the suggestion is worked out of, all of it of the current map.

    ``rooms``: each room and its cells. ``floors``: the raw codes the map tells.
    ``since``: the begin from which the cleans are of the room as it is now, not of one
    that was split or merged since; every clean counts without it. ``visit_days``: the
    days on which a room was cleaned. ``untold_days``: those of cleans that did not
    tell their rooms. All days are of ``zone``. ``own``: the settings of the rooms that
    have some. ``keeps_passes``: whether the vacuum keeps the passes of a room.
    """

    rooms: Mapping[int, int]
    floors: Mapping[int, int]
    cleans: Sequence[PastClean]
    since: Mapping[int, int]
    visit_days: Mapping[int, Sequence[date]]
    untold_days: Sequence[date]
    zone: tzinfo
    today: date
    own: Mapping[int, RoomValues]
    features: CleanModeFeatures
    keeps_passes: bool


@dataclass(frozen=True, slots=True)
class Reason:
    """Why a room is suggested what it is.

    ``settings``: the values that this reason decided; none for ``dry``, ``usual`` and
    ``basic``, which speak of the whole room. ``days`` is of ``often``: the mean gap
    between the days on which the room was cleaned.
    """

    code: ReasonCode
    settings: Mapping[RoomKey, int] = field(default_factory=dict)
    days: int | None = None


@dataclass(frozen=True, slots=True)
class RoomAdvice:
    """What is suggested for one room; its time dry and wet, ``None`` when not known."""

    id: int
    kind: RoomKind | None
    floor: Floor | None
    goals: Mapping[Goal, tuple[RoomValues, tuple[Reason, ...]]]
    dry: Seconds | None
    wet: Seconds | None


@dataclass(frozen=True, slots=True)
class Advice:
    """The suggestion for all rooms; ``usual`` holds only what past cleans told."""

    usual: Mapping[RoomKey, int]
    rooms: tuple[RoomAdvice, ...]


def past_clean(
    record: CleanRecordDetail, timeline: Sequence[CleanTimelineEvent]
) -> PastClean:
    """Return a clean of the history as the suggestion reads it."""
    passes = room_passes(
        timeline, complete=record.complete == _COMPLETE, end=record.end
    )
    # Without a begin, which a kept record has, it is the oldest one.
    return PastClean(record.begin or 0, passes, frozenset(skipped_rooms(timeline)))


def room_advice(given: AdviceInput) -> Advice:
    """Return what is suggested for each room, by room number.

    Without any room on a vacuum whose rooms can have no settings.
    """
    if not room_modes(given.features):
        return Advice({}, ())
    cleans = sorted(given.cleans, key=lambda clean: clean.begin)
    rooms = [_room_of(room, cleans, given) for room in sorted(given.rooms)]
    usual = _usual(rooms, given)
    dry, wet = (_times(rooms, given.rooms, is_wet=is_wet) for is_wet in (False, True))
    return Advice(
        usual,
        tuple(
            RoomAdvice(
                id=room.id,
                kind=room.kind,
                floor=room.floor,
                goals={goal: _suggested(room, goal, usual, given) for goal in GOALS},
                dry=dry.get(room.id),
                wet=wet.get(room.id),
            )
            for room in rooms
        ),
    )


# What is known of a room


@dataclass(frozen=True, slots=True)
class _Room:
    """A room with what does not depend on the usual of the home.

    ``past``: the begin of each clean that was of it, oldest first, and what it tells.
    ``never_mopped``: we keep it dry, not its settings. ``gap``: the mean days between
    its cleans when they are few, else ``None``.
    """

    id: int
    kind: RoomKind | None
    floor: Floor | None
    mode: AppMode
    never_mopped: bool
    gap: int | None
    past: tuple[tuple[int, _RoomClean], ...]

    @property
    def is_dry(self) -> bool:
        return self.mode == _DRY

    @property
    def most_water(self) -> int:
        """The highest step of water its floor may get."""
        return _HIGH if self.floor == "tile" else _MEDIUM


def _room_of(room: int, cleans: Sequence[PastClean], given: AdviceInput) -> _Room:
    """Return what is known of a room, given all the cleans, oldest first."""
    since = given.since.get(room, 0)
    past = tuple(
        (clean.begin, told)
        for clean in cleans
        if clean.begin >= since and (told := clean.rooms.get(room)) is not None
    )
    kinds = (told.kind for _, told in reversed(past) if told.kind is not None)
    mode, never_mopped = _mode_of(given.own.get(room), past)
    return _Room(
        id=room,
        kind=_KINDS.get(next(kinds, 0)),
        floor=_FLOORS.get(given.floors.get(room, 0)),
        mode=mode,
        never_mopped=never_mopped,
        gap=_gap(given.visit_days.get(room, ()), given.untold_days, given.today),
        past=past,
    )


def _mode_of(
    own: RoomValues | None, past: Sequence[tuple[int, _RoomClean]]
) -> tuple[AppMode, bool]:
    """Return the mode of a room, and whether it is dry because it never was mopped."""
    if own is not None:
        # Without water it is only vacuumed, whatever the mode is called.
        if own.mode == _DRY or own.water == _NO_WATER:
            return _DRY, False
        if own.mode == _THEN_MOP:
            return _THEN_MOP, False
        if own.mode == "mop":
            return _BOTH, False
    never = not any(True in told.wet for _, told in past)
    if never and sum(False in told.wet for _, told in past) >= _DRY_CLEANS:
        return _DRY, True
    return _BOTH, False


def _is_wet(item: RoomPass) -> bool | None:
    """Whether a pass had water, ``None`` when it does not tell."""
    return None if item.water is None else item.water + _WATER_BASE != _NO_WATER


def _gap(visits: Collection[date], untold: Collection[date], today: date) -> int | None:
    """Return the mean days between the cleans of a room that is cleaned rarely.

    ``None`` for one that is cleaned more often, and when too little is known: too few
    days, too short a time, or a clean in it that may have been of this room too.
    """
    days = sorted({day for day in visits if 0 <= (today - day).days < _OFTEN_WINDOW})
    if not days:
        return None
    first, last = days[0], days[-1]
    span, gaps = (last - first).days, len(days) - 1
    if not _is_rare(len(days), span) or any(first < day < last for day in untold):
        return None
    # Half a day up: ``round`` would take 6.5 for 6.
    return (2 * span + gaps) // (2 * gaps)


def _is_rare(days: int, span: int) -> bool:
    """Whether so many days with a clean, over a span of days, are few."""
    return (
        days >= _OFTEN_VISITS
        and span >= _OFTEN_SPAN
        and span >= _OFTEN_GAP * (days - 1)
    )


def _was_rare(visits: Sequence[int], day: int) -> bool:
    """Whether a room may have been told to be cleaned rarely when it was cleaned.

    ``visits``: the days of its cleans, sorted; ``day``: the one to judge. The clean had
    settings that were saved on any day since the clean before it, and the days that
    count then get fewer as time goes by; or later on its own day.
    """
    end = bisect_left(visits, day)
    if not end:
        return False
    oldest = bisect_right(visits, day - _OFTEN_WINDOW)
    first = bisect_right(visits, visits[end - 1] - _OFTEN_WINDOW)
    if any(
        _is_rare(end - start, visits[end - 1] - visits[start])
        for start in range(first, min(oldest, end - 1) + 1)
    ):
        return True
    return oldest < end and _is_rare(end - oldest + 1, day - visits[oldest])


# The usual of the home


def _usual(rooms: Sequence[_Room], given: AdviceInput) -> dict[RoomKey, int]:
    """Return the settings that the home is usually cleaned with, each on its own.

    Only of the ordinary rooms. A setting without a value that is frequent enough is
    left out.
    """
    votes: dict[RoomKey, Counter[int]] = {
        key: Counter() for key in ("fan", "water", "route", "passes")
    }
    cleans: dict[tuple[RoomKey, int], set[int]] = {}
    # The votes of rooms for as much water as their floor may get.
    capped = 0
    for room in rooms:
        if room.kind is not None:
            continue
        most = _waters(given.features)[room.most_water]
        for (begin, vote), count in _room_votes(room, given).items():
            key, code = vote
            votes[key][code] += count
            cleans.setdefault(vote, set()).add(begin)
            if key == "water" and code == most and room.most_water < _HIGH:
                capped += count
    found: dict[RoomKey, int] = {}
    for key, counts in votes.items():
        # The highest first: only one value can have the votes, but for the water.
        for value in sorted(counts, reverse=True):
            total = counts.total()
            if key == "water" and value == _waters(given.features)[_HIGH]:
                # Those rooms say "medium at least", which is not against much water.
                total -= capped
            is_often = 100 * counts[value] >= _USUAL_PERCENT * total
            if is_often and len(cleans[key, value]) >= _USUAL_CLEANS:
                found[key] = value
                break
    return found


def _room_votes(
    room: _Room, given: AdviceInput
) -> Counter[tuple[int, tuple[RoomKey, int]]]:
    """Count the settings that a room speaks for, by the begin of the clean."""
    # Whether a room can be given one pass and two; else the rule decides them.
    has_passes = len(room_options("passes", room.mode, given.features)) > 1
    is_free = given.keeps_passes and has_passes
    raised = _raised(room, given) if is_free else frozenset()
    # Most passes are alike, so each kind of pass is worked out once.
    known: dict[tuple[int | None, ...], dict[RoomKey, int]] = {}
    found: Counter[tuple[int, tuple[RoomKey, int]]] = Counter()
    for begin, told in room.past:
        for item in told.items:
            like = (item.fan, item.water, item.route)
            if (settings := known.get(like)) is None:
                settings = known[like] = _votes(item, room, given.features)
            for value in settings.items():
                found[begin, value] += 1
            if is_free and item.passes in _PASSES and begin not in raised:
                found[begin, ("passes", item.passes)] += 1
    return found


def _raised(room: _Room, given: AdviceInput) -> frozenset[int]:
    """Return the begins of the cleans whose passes the rule may have decided.

    Those in which the room was cleaned rarely, as of that clean and not of today, and
    the ones after them for as long as the room keeps the two passes it had then.
    A clean that did not tell its rooms makes no difference here.
    """
    visits = sorted({day.toordinal() for day in given.visit_days.get(room.id, ())})
    if len(visits) < _OFTEN_VISITS - 1:
        return frozenset()
    found = set()
    is_kept = False
    for begin, told in room.past:
        if not told.items:
            continue
        has_two = any(item.passes == _PASSES[-1] for item in told.items)
        is_rare = _was_rare(visits, day_of(begin, given.zone).toordinal())
        is_kept = has_two and (is_rare or is_kept)
        if is_rare or is_kept:
            found.add(begin)
    return frozenset(found)


def _votes(
    item: RoomPass, room: _Room, features: CleanModeFeatures
) -> dict[RoomKey, int]:
    """Return what a pass speaks for but the passes, as codes the rule can suggest."""
    found: dict[RoomKey, int] = {}
    if item.fan is not None:
        fan = item.fan + _SUCTION_BASE
        if fan in room_options("fan", room.mode, features):
            # Max+ is suggested as Max.
            fan = VacuumModes.MAX.code if fan == VacuumModes.MAX_PLUS.code else fan
            if fan in _SUCTIONS:
                found["fan"] = fan
    if room.is_dry or not _is_wet(item):
        return found
    step = _water_step((item.water or 0) + _WATER_BASE)
    if step is not None:
        found["water"] = _waters(features)[min(step, room.most_water)]
    if item.route is not None:
        route = item.route + _ROUTE_BASE
        if route in room_options("route", room.mode, features):
            found["route"] = route
    return found


def _waters(features: CleanModeFeatures) -> tuple[int, ...]:
    return _SLIDER_WATERS if features.is_water_slide_mode_supported else _WATERS


def _water_step(code: int) -> int | None:
    """Return which step of water a code is nearest to, ``None`` for no amount.

    A vacuum with the slider reports the named levels too.
    """
    if code in _WATERS:
        return _WATERS.index(code)
    if code == WaterModes.EXTREME.code:
        return _HIGH
    if code not in _SLIDER:
        return None
    return min(range(3), key=lambda step: abs(_SLIDER_WATERS[step] - code))


# What is suggested


def _moved(step: int, by: int, steps: Sequence[int]) -> int:
    return max(0, min(step + by, len(steps) - 1))


def _suggested(
    room: _Room, goal: Goal, usual: Mapping[RoomKey, int], given: AdviceInput
) -> tuple[RoomValues, tuple[Reason, ...]]:
    """Return the settings of a room for a goal, and what decided them."""
    basic = room_defaults(room.mode, given.features)
    fan_by, water_by = (0, 0) if room.kind is None else _STEPS[room.kind]
    by_kind: dict[RoomKey, int] = {}
    reasons: list[Reason] = []
    if room.never_mopped:
        reasons.append(Reason("dry"))

    start = _SUCTIONS.index(usual["fan"]) if "fan" in usual else _BALANCED
    fan_step = _moved(start, fan_by, _SUCTIONS)
    fan = _SUCTIONS[fan_step]
    if fan_step != start:
        by_kind["fan"] = fan

    water, route, is_capped = basic.water, basic.route, False
    if not room.is_dry:
        waters = _waters(given.features)
        start = waters.index(usual["water"]) if "water" in usual else _MEDIUM
        wanted = _moved(start, water_by, waters)
        water_step = min(wanted, room.most_water)
        water, is_capped = waters[water_step], water_step < wanted
        if not is_capped and water_step != start:
            by_kind["water"] = water
        route = usual.get("route", basic.route)

    least, most = _PASSES
    passes = usual.get("passes", basic.passes)
    if goal != "usual":
        passes = least if goal == "quick" else most
    # Two passes only where the mode has them and the vacuum keeps them.
    offered = room_options("passes", room.mode, given.features)
    is_raised = False
    if not given.keeps_passes or most not in offered:
        passes = least
    elif goal == "usual" and room.gap is not None and passes < most:
        passes, is_raised = most, True

    if by_kind:
        reasons.append(Reason("kind", by_kind))
    if is_capped:
        reasons.append(Reason("floor", {"water": water}))
    if is_raised:
        reasons.append(Reason("often", {"passes": passes}, room.gap))
    values = RoomValues(room.mode, fan, water, route, passes)
    if not reasons:
        # A dry room takes neither its water nor its route from the usual.
        taken = usual.keys() - ({"water", "route"} if room.is_dry else set())
        shown = asdict(values)
        is_usual = any(shown[key] == usual[key] for key in taken)
        reasons.append(Reason("usual" if is_usual else "basic"))
    return values, tuple(reasons)


# The time of a room


def _times(
    rooms: Sequence[_Room], cells: Mapping[int, int], *, is_wet: bool
) -> dict[int, Seconds]:
    """Return the time of each room, with water or without.

    A room without a time of its own gets the pace of the others. Empty when those
    that have one are less than two thirds of the floor.
    """
    own = {
        room.id: times
        for room in rooms
        if (times := _own_times(room, is_wet=is_wet)) is not None
    }
    timed = sum(cells[room] for room in own)
    if not own or 3 * timed < _TIMED_THIRDS * sum(cells.values()):
        return {}
    once, twice = (sum(times[i] for times in own.values()) / timed for i in (0, 1))
    return {
        room: _whole(own.get(room, (once * size, twice * size)))
        for room, size in cells.items()
    }


def _whole(times: tuple[float, float]) -> Seconds:
    return round(times[0]), round(times[1])


def _own_times(room: _Room, *, is_wet: bool) -> tuple[float, float] | None:
    """Return the usual seconds of a room in one pass and in two.

    One of them is worked out of the other when only that is known.
    """
    once, twice = (
        median(times) if len(times) >= _TIMED_CLEANS else None
        for times in (
            [told.times[key] for _, told in room.past if key in told.times]
            for key in ((is_wet, passes) for passes in _PASSES)
        )
    )
    if once is not None:
        return once, once * _TWO_PASSES if twice is None else twice
    return None if twice is None else (twice / _TWO_PASSES, twice)
