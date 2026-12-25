"""Settings to suggest for each room, out of what we hold: nothing is asked or sent.

The rule begins with the usual of the home, as the past cleans tell it, moves it by
one step for the kind of a room, cleans a room that is cleaned rarely in two passes,
and has the last word on water: a dry room stays dry, and much water goes on tiles
only. Each suggestion comes for three goals, which differ in the passes alone, with
the reasons that moved a value and the time that the room takes.

The usual never learns from the rule itself: a room does not vote for what the rule
decides for it, so a suggestion that was saved and cleaned with comes out the same.

Pure functions, no Home Assistant; nothing here logs, and what the vacuum has not
told is ``None``.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import date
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
class PastClean:
    """A clean of rooms or of the whole home, as its timeline tells it.

    ``skipped``: the rooms that were skipped in it, also after their pass had ended.
    """

    begin: int
    passes: tuple[RoomPass, ...]
    skipped: frozenset[int] = frozenset()


@dataclass(frozen=True, slots=True)
class AdviceInput:
    """What the suggestion is worked out of, all of it of the current map.

    ``rooms``: each room and its cells. ``floors``: the raw codes the map tells.
    ``visit_days``: the days on which a room was cleaned. ``untold_days``: those of
    cleans that did not tell their rooms. ``own``: the settings of the rooms that have
    some. ``keeps_passes``: whether the vacuum keeps the passes of a room.
    """

    rooms: Mapping[int, int]
    floors: Mapping[int, int]
    cleans: Sequence[PastClean]
    visit_days: Mapping[int, Sequence[date]]
    untold_days: Sequence[date]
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
    rooms = {room: _room_of(room, given) for room in sorted(given.rooms)}
    usual = _usual(rooms, given)
    dry, wet = _times(given, is_wet=False), _times(given, is_wet=True)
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
            for room in rooms.values()
        ),
    )


# What is known of a room


@dataclass(frozen=True, slots=True)
class _Room:
    """A room with what does not depend on the usual of the home.

    ``never_mopped``: we keep it dry, not its settings. ``gap``: the mean days between
    its cleans when they are few, else ``None``.
    """

    id: int
    kind: RoomKind | None
    floor: Floor | None
    mode: AppMode
    never_mopped: bool
    gap: int | None

    @property
    def is_dry(self) -> bool:
        return self.mode == _DRY

    @property
    def most_water(self) -> int:
        """The highest step of water its floor may get."""
        return _HIGH if self.floor == "tile" else _MEDIUM


def _room_of(room: int, given: AdviceInput) -> _Room:
    kinds = [
        item.kind
        for clean in sorted(given.cleans, key=lambda clean: clean.begin)
        for item in clean.passes
        if item.room == room and item.kind is not None
    ]
    mode, never_mopped = _mode_of(room, given)
    return _Room(
        id=room,
        kind=_KINDS.get(kinds[-1]) if kinds else None,
        floor=_FLOORS.get(given.floors.get(room, 0)),
        mode=mode,
        never_mopped=never_mopped,
        gap=_gap(given.visit_days.get(room, ()), given.untold_days, given.today),
    )


def _mode_of(room: int, given: AdviceInput) -> tuple[AppMode, bool]:
    """Return the mode of a room, and whether it is dry because it never was mopped."""
    own = given.own.get(room)
    if own is not None:
        if own.mode in (_DRY, _THEN_MOP):
            return own.mode, False
        if own.mode == "mop":
            return _BOTH, False
        if own.mode is None and own.water == _NO_WATER:
            return _DRY, False
    told = [
        {_is_wet(item) for item in clean.passes if item.room == room} - {None}
        for clean in given.cleans
    ]
    never = not any(True in clean for clean in told)
    if never and sum(clean == {False} for clean in told) >= _DRY_CLEANS:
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
    if len(days) < _OFTEN_VISITS:
        return None
    first, last = days[0], days[-1]
    span = (last - first).days
    if span < _OFTEN_SPAN or any(first < day < last for day in untold):
        return None
    gaps = len(days) - 1
    # Half a day up: ``round`` would take 6.5 for 6.
    return (2 * span + gaps) // (2 * gaps) if span >= _OFTEN_GAP * gaps else None


# The usual of the home


def _usual(rooms: Mapping[int, _Room], given: AdviceInput) -> dict[RoomKey, int]:
    """Return the settings that the home is usually cleaned with, each on its own.

    Only of the ordinary rooms. A setting without a value that is frequent enough is
    left out.
    """
    votes: dict[RoomKey, list[int]] = {
        "fan": [],
        "water": [],
        "route": [],
        "passes": [],
    }
    cleans: dict[tuple[RoomKey, int], set[int]] = {}
    for number, clean in enumerate(given.cleans):
        for item in clean.passes:
            room = rooms.get(item.room)
            if room is None or room.kind is not None:
                continue
            if not item.finished or item.room in clean.skipped:
                continue
            for key, value in _votes(item, room, given).items():
                votes[key].append(value)
                cleans.setdefault((key, value), set()).add(number)
    found: dict[RoomKey, int] = {}
    for key, values in votes.items():
        for value, count in Counter(values).most_common(1):
            is_often = 100 * count >= _USUAL_PERCENT * len(values)
            if is_often and len(cleans[key, value]) >= _USUAL_CLEANS:
                found[key] = value
    return found


def _votes(item: RoomPass, room: _Room, given: AdviceInput) -> dict[RoomKey, int]:
    """Return the settings that a pass speaks for, as codes the rule can suggest."""
    features = given.features
    found: dict[RoomKey, int] = {}
    if item.fan is not None:
        fan = item.fan + _SUCTION_BASE
        if fan in room_options("fan", room.mode, features):
            # Max+ is suggested as Max.
            fan = VacuumModes.MAX.code if fan == VacuumModes.MAX_PLUS.code else fan
            if fan in _SUCTIONS:
                found["fan"] = fan
    # Whether a room can be given one pass and two; else the rule decides them.
    has_passes = len(room_options("passes", room.mode, features)) > 1
    is_free = given.keeps_passes and has_passes and room.gap is None
    if is_free and item.passes in _PASSES:
        found["passes"] = item.passes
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


def _times(given: AdviceInput, *, is_wet: bool) -> dict[int, Seconds]:
    """Return the time of each room, with water or without.

    A room without a time of its own gets the pace of the others. Empty when those
    that have one are less than two thirds of the floor.
    """
    own = {
        room: times
        for room in given.rooms
        if (times := _own_times(room, given.cleans, is_wet=is_wet)) is not None
    }
    timed = sum(given.rooms[room] for room in own)
    if not own or 3 * timed < _TIMED_THIRDS * sum(given.rooms.values()):
        return {}
    once, twice = (sum(times[i] for times in own.values()) / timed for i in (0, 1))
    return {
        room: _whole(own.get(room, (once * cells, twice * cells)))
        for room, cells in given.rooms.items()
    }


def _whole(times: tuple[float, float]) -> Seconds:
    return round(times[0]), round(times[1])


def _own_times(
    room: int, cleans: Sequence[PastClean], *, is_wet: bool
) -> tuple[float, float] | None:
    """Return the usual seconds of a room in one pass and in two.

    One of them is worked out of the other when only that is known.
    """
    seen: dict[int, list[int]] = {passes: [] for passes in _PASSES}
    for clean in cleans:
        items = [item for item in clean.passes if item.room == room]
        if room in clean.skipped or not all(item.finished for item in items):
            continue
        for passes, times in seen.items():
            parts = [
                item.seconds
                for item in items
                if item.passes == passes and _is_wet(item) is is_wet
            ]
            seconds = [part for part in parts if part is not None]
            # The parts of a room that was left and gone on with are one time of it.
            if len(seconds) == len(parts) and sum(seconds) >= _VISIT_SECONDS:
                times.append(sum(seconds))
    once, twice = (
        median(times) if len(times) >= _TIMED_CLEANS else None
        for times in seen.values()
    )
    if once is not None:
        return once, once * _TWO_PASSES if twice is None else twice
    return None if twice is None else (twice / _TWO_PASSES, twice)
