"""Settings to suggest for each room, out of what we hold: nothing is asked or sent.

The rule begins with the usual of the home, as the past cleans tell it, moves it by
one step for the kind of a room, cleans a room that is cleaned rarely in two passes,
and has the last word on water: a dry room stays dry, and much water goes on tiles
only. Each suggestion comes for three goals, which differ in the passes alone, with
the reasons that moved a value and the time that the room takes.

The rule does not feed on itself: a suggestion for the goal usual that was saved comes
out the same, however often the home is cleaned with it. So a room does not vote for
what the rule decides for it. Where the past cleans held do not tell a setting, it is
what the settings of the ordinary rooms agree on. A room keeps its own settings once all
its cleans have left the history. Every room does once those of all ordinary rooms have.

Pure functions, no Home Assistant; nothing here logs, and what the vacuum has not
told is ``None``.
"""

from __future__ import annotations

from bisect import bisect_right
from collections import Counter
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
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
type ReasonCode = Literal["dry", "kind", "floor", "often", "own", "usual", "basic"]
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
# The settings that every room gets from the home, a dry one only the first.
_BY_HOME: Final[tuple[RoomKey, ...]] = ("fan", "water", "route")
# The vote of passes that may be of the rule itself: for no number, but against each.
_UNSURE = 0


@dataclass(frozen=True, slots=True)
class _RoomClean:
    """What a clean tells of one room.

    ``kind``: the newest raw code of its kind. ``wet``: whether it had water, each
    answer of its passes once, but for one that was skipped before it was cleaned.
    ``items``: the passes that may vote. ``times``: the seconds by water and passes.
    """

    kind: int | None
    wet: frozenset[bool]
    items: tuple[RoomPass, ...]
    times: Mapping[tuple[bool, int], int]


def _room_clean(items: Sequence[RoomPass], *, is_skipped: bool) -> _RoomClean:
    """Return what the passes of a room tell; of a skipped one little is cleaned."""
    kinds = [item.kind for item in items if item.kind is not None]
    cleaned = [
        item
        for item in items
        if not is_skipped or (item.finished and (item.seconds or 0) >= _VISIT_SECONDS)
    ]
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
            is_wet for item in cleaned if (is_wet := _is_wet(item)) is not None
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
    days on which a room was cleaned since then, ``ever_days`` also before.
    ``untold_days``: those of cleans that did not tell their rooms. All days are of
    ``zone``. ``own``: the settings of the rooms that have some. ``keeps_passes``:
    whether the vacuum keeps the passes of a room.
    """

    rooms: Mapping[int, int]
    floors: Mapping[int, int]
    cleans: Sequence[PastClean]
    since: Mapping[int, int]
    visit_days: Mapping[int, Sequence[date]]
    ever_days: Mapping[int, Sequence[date]]
    untold_days: Sequence[date]
    zone: tzinfo
    today: date
    own: Mapping[int, RoomValues]
    features: CleanModeFeatures
    keeps_passes: bool


@dataclass(frozen=True, slots=True)
class Reason:
    """Why a room is suggested what it is.

    ``settings``: the values that this reason decided, of ``usual`` those that are as
    the past cleans tell, of ``own`` those that the room has; none for ``dry`` and
    ``basic``. ``days`` is of ``often``: the
    mean gap between the days on which the room was cleaned.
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
    home = _home_of(rooms, given)
    dry, wet = (_times(rooms, given.rooms, is_wet=is_wet) for is_wet in (False, True))
    return Advice(
        home.usual,
        tuple(
            RoomAdvice(
                id=room.id,
                kind=room.kind,
                floor=room.floor,
                goals={goal: _suggested(room, goal, home, given) for goal in GOALS},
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
    ``is_forgotten``: it was cleaned, but by none of the cleans held, so its kind is not
    known. ``never_mopped``: we keep it dry, not its settings. ``gap``: the mean days
    between its cleans when they are few, else ``None``.
    """

    id: int
    kind: RoomKind | None
    floor: Floor | None
    mode: AppMode
    never_mopped: bool
    gap: int | None
    past: tuple[tuple[int, _RoomClean], ...]
    is_forgotten: bool

    @property
    def is_dry(self) -> bool:
        return self.mode == _DRY

    @property
    def most_water(self) -> int:
        """The highest step of water its floor may get."""
        return _HIGH if self.is_tile else _MEDIUM

    @property
    def is_tile(self) -> bool:
        return self.floor == "tile"


def _room_of(room: int, cleans: Sequence[PastClean], given: AdviceInput) -> _Room:
    """Return what is known of a room, given all the cleans, oldest first."""
    since = given.since.get(room, 0)
    past = tuple(
        (clean.begin, told)
        for clean in cleans
        if clean.begin >= since and (told := clean.rooms.get(room)) is not None
    )
    kinds = (told.kind for _, told in reversed(past) if told.kind is not None)
    # What was never mopped stays dry also when it was split or merged since.
    ever = [told for clean in cleans if (told := clean.rooms.get(room)) is not None]
    days = len(set(given.ever_days.get(room, ())))
    is_never = _is_never_mopped(ever, days) or _is_never_mopped(
        [told for _, told in past]
    )
    mode, never_mopped = _mode_of(given.own.get(room), is_never_mopped=is_never)
    return _Room(
        id=room,
        kind=_KINDS.get(next(kinds, 0)),
        floor=_FLOORS.get(given.floors.get(room, 0)),
        mode=mode,
        never_mopped=never_mopped,
        gap=_gap(given.visit_days.get(room, ()), given.untold_days, given.today),
        past=past,
        is_forgotten=not past and bool(given.visit_days.get(room)),
    )


def _is_never_mopped(past: Sequence[_RoomClean], days: int = 0) -> bool:
    """Whether the cleans that tell the water of a room, some at least, had none.

    ``days``: on how many it was cleaned, also by cleans that are not held any more. Of
    a room that is cleaned rarely only few are.
    """
    dry = sum(False in told.wet for told in past)
    return (
        dry > 0
        and max(dry, days) >= _DRY_CLEANS
        and not any(True in told.wet for told in past)
    )


def _mode_of(own: RoomValues | None, *, is_never_mopped: bool) -> tuple[AppMode, bool]:
    """Return the mode of a room, and whether it is dry because it never was mopped."""
    if own is not None:
        # Without water it is only vacuumed, whatever the mode is called.
        if own.mode == _DRY or own.water == _NO_WATER:
            return _DRY, False
        if own.mode == _THEN_MOP:
            return _THEN_MOP, False
    return (_DRY, True) if is_never_mopped else (_BOTH, False)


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


def _first_rare(visits: Collection[date]) -> date | None:
    """Return the first day on which a room may have counted as cleaned rarely.

    Looks at each time between two cleans, in which the oldest days cease to count.
    """
    days = sorted({day.toordinal() for day in visits})
    for end in range(_OFTEN_VISITS, len(days) + 1):
        last = days[end - 1]
        until = days[min(end, len(days) - 1)]
        start = bisect_right(days, last - _OFTEN_WINDOW)
        while end - start >= _OFTEN_VISITS:
            if _is_rare(end - start, last - days[start]):
                return date.fromordinal(last)
            if days[start] > until - _OFTEN_WINDOW:
                break
            start += 1
    return None


# The usual of the home

# A setting with one of its values.
type _Vote = tuple[RoomKey, int]
# The passes that had it, each by the begin of its clean.
type _Votes = dict[_Vote, list[int]]


@dataclass(frozen=True, slots=True)
class _Home:
    """The settings from which each room begins.

    ``usual``: those that the past cleans told. ``water``: by whether the floor is of
    tiles; ``told_water``: where it is what the past cleans told, of such rooms or, for
    want of that, of the others. ``basic``: the settings that are the defaults, as
    neither the past cleans nor the settings of the rooms tell them. ``ordinary``: the
    rooms that a clean held tells to be ordinary. ``forgotten``: those that may have
    been.
    """

    usual: Mapping[RoomKey, int]
    fan: int
    route: int | None
    water: Mapping[bool, int]
    told_water: Mapping[bool, int]
    basic: Collection[RoomKey]
    ordinary: Sequence[_Room]
    forgotten: Sequence[_Room]

    def is_lost(self, key: RoomKey, room: _Room) -> bool:
        """Whether only rooms that are forgotten could tell the usual of a setting.

        The water of a floor only its own rooms tell for sure, but one that is
        forgotten may have told that of the other floor too.
        """
        if key == "fan":
            return bool(self.forgotten) and not self.ordinary
        return any(not other.is_dry for other in self.forgotten) and not any(
            not other.is_dry and (key != "water" or other.is_tile is room.is_tile)
            for other in self.ordinary
        )


def _home_of(rooms: Sequence[_Room], given: AdviceInput) -> _Home:
    """Return what the ordinary rooms tell of the settings of the home.

    A setting is what the past cleans tell, else what the settings of the rooms agree
    on, else the basic one. The water is judged apart for tiles and for other floors,
    as only tiles get much; one of them that tells nothing gets that of the other.
    """
    ordinary = [room for room in rooms if room.kind is None]
    votes = {room.id: _room_votes(room, given) for room in ordinary}
    usual = _frequent(votes.values())
    agreed = _agreed(ordinary, given)
    told_water: dict[bool, int] = {}
    known_water: dict[bool, int] = {}
    for is_tile in (True, False):
        alike = [room for room in ordinary if room.is_tile is is_tile]
        told = _frequent(votes[room.id] for room in alike)
        if "water" in told:
            told_water[is_tile] = told["water"]
        known = _agreed(alike, given) | told
        if "water" in known:
            known_water[is_tile] = known["water"]
    for is_tile in (True, False):
        other = told_water.get(not is_tile)
        if is_tile not in known_water and other is not None:
            told_water[is_tile] = other
    medium = _waters(given.features)[_MEDIUM]
    return _Home(
        usual=usual,
        fan=(agreed | usual).get("fan", _SUCTIONS[_BALANCED]),
        route=(agreed | usual).get("route"),
        water={
            is_tile: known_water.get(is_tile, known_water.get(not is_tile, medium))
            for is_tile in (True, False)
        },
        told_water=told_water,
        basic=[
            key
            for key in _BY_HOME
            if not (known_water if key == "water" else key in agreed | usual)
        ],
        ordinary=[room for room in ordinary if room.past],
        forgotten=[room for room in ordinary if room.is_forgotten],
    )


def _frequent(rooms: Iterable[_Votes]) -> dict[RoomKey, int]:
    """Return the value of each setting that most passes had, when it is frequent."""
    passes: dict[RoomKey, Counter[int]] = {}
    cleans: dict[_Vote, set[int]] = {}
    for room in rooms:
        for vote, begins in room.items():
            key, value = vote
            passes.setdefault(key, Counter())[value] += len(begins)
            cleans.setdefault(vote, set()).update(begins)
    found: dict[RoomKey, int] = {}
    for key, counts in passes.items():
        [(value, count)] = counts.most_common(1)
        is_often = 100 * count >= _USUAL_PERCENT * counts.total()
        if value != _UNSURE and is_often and len(cleans[key, value]) >= _USUAL_CLEANS:
            found[key] = value
    return found


def _agreed(rooms: Sequence[_Room], given: AdviceInput) -> dict[RoomKey, int]:
    """Return what the settings of the rooms agree on, but for the passes.

    Only of rooms that a clean tells of: of another one we do not know the kind.
    """
    found: dict[RoomKey, set[int]] = {}
    for room in rooms:
        if not room.past:
            continue
        for key, value in _own_spoken(room, given).items():
            found.setdefault(key, set()).add(value)
    return {key: min(values) for key, values in found.items() if len(values) == 1}


def _own_spoken(room: _Room, given: AdviceInput) -> dict[RoomKey, int]:
    """Return what the settings that a room has speak for, but the passes."""
    own = given.own.get(room.id)
    if own is None:
        return {}
    return _spoken(own.fan, own.water, own.route, room, given)


def _room_votes(room: _Room, given: AdviceInput) -> _Votes:
    """Return the settings that the passes of a room speak for."""
    # Whether a room can be given one pass and two; else the rule decides them.
    has_passes = given.keeps_passes and _has_two(room, given)
    rare = [
        day
        for days in (given.visit_days, given.ever_days)
        if (day := _first_rare(days.get(room.id, ()))) is not None
    ]
    # Most passes are alike, so each kind of pass is worked out once.
    known: dict[tuple[int | None, ...], dict[RoomKey, int]] = {}
    found: _Votes = {}
    for begin, told in room.past:
        for item in told.items:
            like = (item.fan, item.water, item.route)
            if (settings := known.get(like)) is None:
                settings = known[like] = _spoken(
                    None if item.fan is None else item.fan + _SUCTION_BASE,
                    None if item.water is None else item.water + _WATER_BASE,
                    None if item.route is None else item.route + _ROUTE_BASE,
                    room,
                    given,
                )
            for vote in settings.items():
                found.setdefault(vote, []).append(begin)
            if not has_passes or item.passes not in _PASSES:
                continue
            passes = item.passes
            if passes == _PASSES[-1] and rare:
                # Since the room was first cleaned rarely they may be of the rule.
                is_sure = day_of(begin, given.zone) < min(rare)
                passes = passes if is_sure else _UNSURE
            found.setdefault(("passes", passes), []).append(begin)
    return found


def _has_two(room: _Room, given: AdviceInput) -> bool:
    """Whether a room can have two passes in its mode."""
    return _PASSES[-1] in room_options("passes", room.mode, given.features)


def _spoken(
    fan: int | None,
    water: int | None,
    route: int | None,
    room: _Room,
    given: AdviceInput,
) -> dict[RoomKey, int]:
    """Return what the settings of a room or a pass speak for, but the passes."""
    features = given.features
    found: dict[RoomKey, int] = {}
    if fan in room_options("fan", room.mode, features):
        # Max+ is suggested as Max.
        fan = VacuumModes.MAX.code if fan == VacuumModes.MAX_PLUS.code else fan
        if fan in _SUCTIONS:
            found["fan"] = fan
    if room.is_dry or water is None or water == _NO_WATER:
        return found
    step = _water_step(water)
    if step is not None:
        found["water"] = _waters(features)[min(step, room.most_water)]
    if route is not None and route in room_options("route", room.mode, features):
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
    room: _Room, goal: Goal, home: _Home, given: AdviceInput
) -> tuple[RoomValues, tuple[Reason, ...]]:
    """Return the settings of a room for a goal, and what decided them."""
    basic = room_defaults(room.mode, given.features)
    fan_by, water_by = (0, 0) if room.kind is None else _STEPS[room.kind]
    by_kind: dict[RoomKey, int] = {}
    reasons: list[Reason] = []
    if room.never_mopped:
        reasons.append(Reason("dry"))

    start = _SUCTIONS.index(home.fan)
    fan_step = _moved(start, fan_by, _SUCTIONS)
    fan = _SUCTIONS[fan_step]
    if fan_step != start:
        by_kind["fan"] = fan

    water, route, is_capped = basic.water, basic.route, False
    if not room.is_dry:
        waters = _waters(given.features)
        most = room.most_water
        start = waters.index(home.water[room.is_tile])
        wanted = _moved(min(start, most), water_by, waters)
        water_step = min(wanted, most)
        water = waters[water_step]
        is_capped = water_step == most and max(start, wanted) > most
        if not is_capped and water_step != start:
            by_kind["water"] = water
        route = home.route if home.route is not None else basic.route

    passes, passes_reason = _suggested_passes(room, goal, home, given)
    ruled = RoomValues(room.mode, fan, water, route, passes)
    kept = _kept(room, ruled, home, given)
    fan, water = kept.get("fan", fan), kept.get("water", water)
    route = kept.get("route", route)
    stored = given.own.get(room.id)
    if stored is not None and "water" in kept:
        is_capped = (_water_step(stored.water) or 0) > room.most_water
    by_kind = {key: value for key, value in by_kind.items() if key not in kept}
    if by_kind:
        reasons.append(Reason("kind", by_kind))
    if is_capped:
        reasons.append(Reason("floor", {"water": water}))
    if passes_reason == "often":
        reasons.append(Reason("often", {"passes": passes}, room.gap))
    values = RoomValues(room.mode, fan, water, route, passes)
    if passes_reason == "own":
        kept["passes"] = passes
    if not reasons:
        return values, tuple(_unmoved(values, kept, room, home, given))
    # Beside a reason that moved a setting only what is kept against the rule is told.
    if own := _as_stored(values, kept, stored):
        reasons.append(Reason("own", own))
    return values, tuple(reasons)


def _unmoved(
    values: RoomValues,
    kept: Mapping[RoomKey, int],
    room: _Room,
    home: _Home,
    given: AdviceInput,
) -> list[Reason]:
    """Return where the settings of a room come from when nothing moved one.

    None for what only the settings of other rooms agree on.
    """
    told = _as_usual(values, room, home, given)
    told = {key: value for key, value in told.items() if key not in kept}
    rest = [
        key
        for key in (_BY_HOME[:1] if room.is_dry else _BY_HOME)
        if key not in told
        and key not in kept
        and room_options(key, room.mode, given.features)
    ]
    own = _as_stored(values, (*kept, *rest), given.own.get(room.id))
    reasons = [Reason("own", own)] if own else []
    if told:
        reasons.append(Reason("usual", told))
    elif any(key in home.basic and key not in own for key in rest):
        reasons.append(Reason("basic"))
    return reasons


def _as_stored(
    values: RoomValues, keys: Iterable[RoomKey], stored: RoomValues | None
) -> dict[RoomKey, int]:
    """Return the settings of a room, of those asked, that are as it has them.

    Not what is only the nearest to its own that is suggested, as Max for Max+.
    """
    return {
        key: value
        for key in keys
        if stored is not None
        and (value := getattr(values, key)) is not None
        and getattr(stored, key) == value
    }


def _kept(
    room: _Room, ruled: RoomValues, home: _Home, given: AdviceInput
) -> dict[RoomKey, int]:
    """Return what a room keeps of its settings, but the passes, against the rule.

    They may be a suggestion that was saved. So a room keeps them when all its cleans
    have left the history, and with them its kind; and any room keeps what only rooms
    could tell whose cleans have.
    """
    return {
        key: value
        for key, value in _own_spoken(room, given).items()
        if value != getattr(ruled, key)
        and (room.is_forgotten or home.is_lost(key, room))
    }


def _suggested_passes(
    room: _Room, goal: Goal, home: _Home, given: AdviceInput
) -> tuple[int, Literal["often", "own"] | None]:
    """Return the passes of a room, and why when they are not as usual.

    A room keeps those of its own settings: nothing tells whether two were a choice or
    a suggestion that was saved.
    """
    least, most = _PASSES
    if not given.keeps_passes or not _has_two(room, given):
        return least, None
    if goal != "usual":
        return (least if goal == "quick" else most), None
    usual = home.usual.get("passes")
    own = given.own.get(room.id)
    passes = least if usual is None else usual
    if own is not None and own.passes in _PASSES:
        passes = own.passes
    if room.gap is not None and not usual == passes == most:
        return most, "often"
    is_own = own is not None and own.passes == passes != usual
    return passes, "own" if is_own else None


def _as_usual(
    values: RoomValues, room: _Room, home: _Home, given: AdviceInput
) -> dict[RoomKey, int]:
    """Return the settings of a room that are as the past cleans told them.

    Only those it can have: a dry room has neither the water nor the route of others.
    """
    usual = home.usual
    told: dict[RoomKey, int | None] = {"fan": usual.get("fan")}
    if not room.is_dry:
        told |= {
            "water": home.told_water.get(room.is_tile),
            "route": usual.get("route"),
        }
    if given.keeps_passes and _has_two(room, given):
        told["passes"] = usual.get("passes")
    return {
        key: value
        for key, value in told.items()
        if value is not None and getattr(values, key) == value
    }


# The time of a room


def _times(
    rooms: Sequence[_Room], cells: Mapping[int, int], *, is_wet: bool
) -> dict[int, Seconds]:
    """Return the time of each room, with water or without.

    A room without a time of its own gets the pace of the others, but none when those
    that have one are less than two thirds of the floor.
    """
    own = {
        room.id: times
        for room in rooms
        if (times := _own_times(room, is_wet=is_wet)) is not None
    }
    timed = sum(cells[room] for room in own)
    if not own or 3 * timed < _TIMED_THIRDS * sum(cells.values()):
        return {room: _whole(times) for room, times in own.items()}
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
