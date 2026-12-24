"""What the schedules of a V1 vacuum mean: when they run, what they clean, their edits.

``timers.py`` has them as the robot answers them. Every time here is a naive wall time
of the vacuum, which is what its schedules are in. An entry that is not understood in
full may be turned off or deleted, never edited: an edit writes the whole entry anew
and would lose what we do not know. Compared with the app plugin. Pure Python, no Home
Assistant; nothing here sends or logs anything.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import asdict, dataclass
from datetime import date, datetime, time, timedelta, tzinfo
from typing import Final, Literal, cast

from .clean_modes import (
    VAC_THEN_MOP,
    CleanModeFeatures,
    get_app_mode,
    get_app_modes,
    get_mode_button_codes,
)
from .room_settings import RoomValues, check_values
from .timers import CleanTimer

__all__ = [
    "CleanPlan",
    "Once",
    "ScheduleEdit",
    "ScheduleKind",
    "TurnOnBlock",
    "Weekly",
    "When",
    "edit_of",
    "kind_of",
    "next_run",
    "parse_cron",
    "plan_of",
    "schedule_version",
    "turn_on_block",
    "zones_differ",
]

# How many days after today a next run is looked for, and two zones are compared.
_DAYS_AHEAD: Final = 7
_MAX_ROOM: Final = 32
_VERSION_DIGITS: Final = 16

_TIME: Final = r"([0-9]{1,2}) ([0-9]{1,2})"
_WEEKLY: Final = re.compile(rf"{_TIME} \* \* ([0-6](?:,[0-6])*)")
_ONCE: Final = re.compile(rf"{_TIME} ([0-9]{{1,2}}) ([0-9]{{1,2}}) \*")
_ROOMS: Final = re.compile(r"[1-9][0-9]?(?:,[1-9][0-9]?)*")
_WHOLE_HOME: Final = frozenset({"0", "ok"})
# The parameters an edit writes again, and ``clean_order_mode``, which the robot adds.
_KNOWN_KEYS: Final = frozenset(
    {
        "segments",
        "repeat",
        "fan_power",
        "water_box_mode",
        "mop_mode",
        "seq_type",
        "map_index",
        "clean_mop",
        "clean_order_mode",
    }
)


@dataclass(frozen=True)
class Weekly:
    """A time on some days of the week."""

    at: time
    # 0 = Sunday, rising, never empty.
    days: tuple[int, ...]


@dataclass(frozen=True)
class Once:
    """A time on one date; the robot keeps no year."""

    at: time
    month: int
    day: int


type When = Weekly | Once
type ScheduleKind = Literal["clean", "patrol", "other"]
# ``time``: only when it runs.
type ScheduleEdit = Literal["all", "time", "none"]
# Why a schedule cannot be turned on: the robot does not accept it any more, a room of
# it is gone from the map, or one that runs once has no zone we know or no time left.
type TurnOnBlock = Literal["disable", "rooms_gone", "zone_unknown", "time_passed"]


@dataclass(frozen=True)
class CleanPlan:
    """What a schedule cleans, and how."""

    # In the order of the entry; none: the whole home.
    rooms: tuple[int, ...]
    # The map of the rooms; ``None``: the whole home, or not told.
    map: int | None
    # One pass and no sequence where the entry has none.
    values: RoomValues


def _is_int(value: object) -> bool:
    """Whether a value is an integer; True and False are none."""
    return type(value) is int


def parse_cron(cron: str) -> When | None:
    """When a schedule runs; ``None`` for a time we do not know how to read."""
    try:
        if found := _WEEKLY.fullmatch(cron):
            days = [int(day) for day in found[3].split(",")]
            if len(set(days)) != len(days):
                return None
            return Weekly(time(int(found[2]), int(found[1])), tuple(sorted(days)))
        if found := _ONCE.fullmatch(cron):
            # A leap year, so that 29 February is a date.
            on = date(2000, int(found[4]), int(found[3]))
            return Once(time(int(found[2]), int(found[1])), on.month, on.day)
    except ValueError:  # no such time or date
        pass
    return None


def _runs_on(when: When, day: date) -> bool:
    if isinstance(when, Weekly):
        return day.isoweekday() % 7 in when.days
    return (day.month, day.day) == (when.month, when.day)


def next_run(when: When, now: datetime) -> datetime | None:
    """The first run after ``now``, both wall times of the vacuum without a zone.

    Looked for until the same weekday of the next week. A date counts only when it is
    today or tomorrow: it has no year, so one further off may as well be a past one.
    Whether the schedule is on, and what it starts, is the caller's to check.
    """
    ahead = _DAYS_AHEAD if isinstance(when, Weekly) else 1
    for days in range(ahead + 1):
        day = now.date() + timedelta(days=days)
        run = datetime.combine(day, when.at)
        if run > now and _runs_on(when, day):
            return run
    return None


def kind_of(timer: CleanTimer) -> ScheduleKind:
    """What a schedule starts."""
    if timer.method == "start_clean":
        return "clean"
    return "patrol" if timer.method == "start_patrol" else "other"


def _parse_rooms(segments: object) -> tuple[int, ...] | None:
    """The rooms of an entry, none for the whole home; ``None``: not understood."""
    if not isinstance(segments, str):
        return None
    if segments in _WHOLE_HOME:
        return ()
    if not _ROOMS.fullmatch(segments):
        return None
    rooms = tuple(int(room) for room in segments.split(","))
    if max(rooms) > _MAX_ROOM or len(set(rooms)) != len(rooms):
        return None
    return rooms


def plan_of(timer: CleanTimer, features: CleanModeFeatures) -> CleanPlan | None:
    """What a schedule cleans; ``None`` when it is no clean or not understood.

    The mode of the values is ``None`` for codes of no mode we know.
    """
    params = timer.params
    if kind_of(timer) != "clean" or not isinstance(params, dict):
        return None
    rooms = _parse_rooms(params.get("segments"))
    routes = features.is_clean_route_setting_supported
    codes = {
        "fan_power": params.get("fan_power"),
        "water_box_mode": params.get("water_box_mode"),
        "repeat": params.get("repeat", 1),
        "seq_type": params.get("seq_type", 0),
    }
    if routes:
        codes["mop_mode"] = params.get("mop_mode")
    if rooms is None or not all(_is_int(code) for code in codes.values()):
        return None
    fan, water = codes["fan_power"], codes["water_box_mode"]
    route = codes.get("mop_mode")
    flag = params.get("map_index")
    return CleanPlan(
        rooms=rooms,
        map=flag if rooms and type(flag) is int and flag >= 0 else None,
        values=RoomValues(
            mode=get_app_mode(fan, water, route, codes["seq_type"], features),
            fan=fan,
            water=water,
            route=route,
            passes=codes["repeat"],
        ),
    )


def _is_known(
    params: dict[str, object], plan: CleanPlan, features: CleanModeFeatures
) -> bool:
    """Whether an entry holds nothing that an edit would lose or change unseen.

    ``plan`` is that of the entry, so its codes are integers. An edit writes the whole
    home for any map (-1).
    """
    routes = features.is_clean_route_setting_supported
    sequence = 1 if plan.values.mode == VAC_THEN_MOP else 0
    flag = params.get("map_index", -1)
    return (
        params.keys() <= _KNOWN_KEYS
        and all(
            _is_int(params.get(key, value)) and params.get(key, value) == value
            for key, value in (("clean_mop", 1), ("clean_order_mode", 0))
        )
        and params.get("seq_type", 0) == sequence
        and _is_int(flag)
        and (bool(plan.rooms) or flag == -1)
        and (routes or "mop_mode" not in params)
    )


def _values_edit(plan: CleanPlan, features: CleanModeFeatures) -> ScheduleEdit:
    """How far the settings of an entry let it be edited."""
    values = plan.values
    mode = values.mode
    if mode not in ("smart_mode", "custom"):
        return "all" if check_values(values, None, features) else "none"
    # One code of such a mode names it, so the others are compared as well. An edit
    # writes it with one pass. A robot with routes but without the shake mop has a code
    # of such a mode for suction and water only, so there none is exact.
    exact = mode in get_app_modes(features) and (
        values.fan,
        values.water,
        values.route,
    ) == get_mode_button_codes(mode, features, "", current=(None, None, None))
    if plan.rooms or not exact or values.passes != 1:
        return "none"
    return "all" if mode == "smart_mode" else "time"


def edit_of(
    timer: CleanTimer,
    plan: CleanPlan | None,
    features: CleanModeFeatures,
    *,
    current_map: int | None,
) -> ScheduleEdit:
    """How far a schedule may be edited; ``plan`` is its ``plan_of``.

    Rooms can be chosen on the current map only. The robot disables an entry after a
    change of its maps, so a disabled one names an old map and gets new rooms. Whether
    the rooms are still on the map does not count here.
    """
    if plan is None or parse_cron(timer.cron) is None:
        return "none"
    # A plan is made of a dict only.
    if not _is_known(cast(dict[str, object], timer.params), plan, features):
        return "none"
    if (
        plan.rooms
        and timer.status != "disable"
        and (plan.map is None or plan.map != current_map)
    ):
        return "none"
    return _values_edit(plan, features)


def turn_on_block(  # noqa: PLR0913 - each is a fact of its own
    timer: CleanTimer,
    plan: CleanPlan | None,
    *,
    current_map: int | None,
    rooms: frozenset[int] | None,
    now: datetime | None,
    margin: timedelta,
) -> TurnOnBlock | None:
    """Why a schedule cannot be turned on, the first reason that applies.

    ``plan`` is its ``plan_of``, ``rooms`` those of the current map, ``None`` when they
    are not known, ``now`` the wall time of the vacuum, ``None`` without its zone. One
    that runs once has to run at least ``margin`` from now: the robot keeps no year, so
    one whose time has passed would start a year later.
    """
    if timer.status == "disable":
        return "disable"
    if (
        plan is not None
        and rooms is not None
        and plan.map is not None
        and plan.map == current_map
        and not rooms.issuperset(plan.rooms)
    ):
        return "rooms_gone"
    when = parse_cron(timer.cron)
    if not isinstance(when, Once):
        return None
    if now is None:
        return "zone_unknown"
    run = next_run(when, now)
    return "time_passed" if run is None or run - now < margin else None


def schedule_version(timer: CleanTimer) -> str:
    """A short hash of an entry that follows every field, also whether it is on."""
    text = json.dumps(asdict(timer), sort_keys=True)
    return hashlib.sha256(text.encode()).hexdigest()[:_VERSION_DIGITS]


def zones_differ(one: tzinfo, other: tzinfo, now: datetime) -> bool:
    """Whether the clocks of two zones differ now or at noon of one of the next 7 days.

    ``now`` has a zone. Zones of other names with the same clock do not differ.
    """
    today = now.astimezone(one).date()
    noons = [
        datetime.combine(today + timedelta(days=days), time(12), one)
        for days in range(1, _DAYS_AHEAD + 1)
    ]
    return any(
        moment.astimezone(one).utcoffset() != moment.astimezone(other).utcoffset()
        for moment in (now, *noons)
    )
