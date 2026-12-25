"""What the schedules of a V1 vacuum mean: when they run, what they clean, their edits.

Also what is written to save one, and how the entry the robot then has compares with it.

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
from collections.abc import Sequence
from dataclasses import asdict, dataclass, replace
from datetime import date, datetime, time, timedelta, tzinfo
from typing import Final, Literal, cast

from .clean_modes import (
    SEQ_TYPE_CLEAN_THEN_MOP,
    VAC_THEN_MOP,
    AppMode,
    CleanModeFeatures,
    get_app_mode,
    get_app_modes,
    get_mode_button_codes,
    has_vac_then_mop,
)
from .room_settings import RoomValues, check_values, room_defaults, room_modes
from .timers import CleanTimer, UnreadTimer

__all__ = [
    "CleanPlan",
    "Difference",
    "Once",
    "ScheduleEdit",
    "ScheduleKind",
    "ScheduleShape",
    "SentSchedule",
    "TurnOnBlock",
    "UnsureSave",
    "Weekly",
    "When",
    "change_of",
    "cron_of",
    "difference",
    "edit_of",
    "in_full",
    "is_stray",
    "kind_of",
    "made_of",
    "next_run",
    "offered",
    "once_on",
    "parse_cron",
    "plan_of",
    "same_content",
    "schedule_defaults",
    "schedule_modes",
    "schedule_params",
    "schedule_version",
    "segments_text",
    "set_timer_params",
    "settles",
    "turn_on_block",
    "zones_differ",
]

# How many days after today a next run is looked for, and two zones are compared.
_DAYS_AHEAD: Final = 7
# One that runs once has no year: a date up to so many days ahead is still to come, any
# other one has passed. Saved right before midnight it may be the day after tomorrow.
_ONCE_DAYS_AHEAD: Final = 2
_MAX_ROOM: Final = 32
_VERSION_DIGITS: Final = 16

_TIME: Final = r"([0-9]{1,2}) ([0-9]{1,2})"
_WEEKLY: Final = re.compile(rf"{_TIME} \* \* ([0-6](?:,[0-6])*)")
_ONCE: Final = re.compile(rf"{_TIME} ([0-9]{{1,2}}) ([0-9]{{1,2}}) \*")
_ROOMS: Final = re.compile(r"[1-9][0-9]?(?:,[1-9][0-9]?)*")
_WHOLE_HOME: Final = frozenset({"0", "ok"})
# What an entry without the parameter does: one pass, no sequence. A map that the robot
# does not tell is none we could name, so it is no difference.
_LEFT_OUT: Final[dict[str, int]] = {"repeat": 1, "seq_type": 0}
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

    Looked for until the same weekday of the next week; a date counts only within
    ``_ONCE_DAYS_AHEAD``.
    Whether the schedule is on, and what it starts, is the caller's to check.
    """
    ahead = _DAYS_AHEAD if isinstance(when, Weekly) else _ONCE_DAYS_AHEAD
    for days in range(ahead + 1):
        day = now.date() + timedelta(days=days)
        run = datetime.combine(day, when.at)
        if run > now and _runs_on(when, day):
            return run
    return None


def once_on(at: time, asked: date, now: datetime, *, margin: timedelta) -> Once | None:
    """The time that runs once on the date asked for; ``None``: not to be saved so.

    ``now`` is the wall time of the vacuum. That date has to be the first one on which
    its clock shows the time at least ``margin`` from now: the robot keeps no year, so
    one whose time has passed would start a year later.
    """
    run = datetime.combine(now.date(), at)
    while run - now < margin:
        run += timedelta(days=1)
    return Once(at, asked.month, asked.day) if run.date() == asked else None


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
        "repeat": params.get("repeat", _LEFT_OUT["repeat"]),
        "seq_type": params.get("seq_type", _LEFT_OUT["seq_type"]),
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


def _whole_values(mode: AppMode, features: CleanModeFeatures) -> RoomValues | None:
    """The values of SmartPlan or custom, which set everything themselves; one pass.

    ``None`` on a robot without the mode, and on one with routes but without the shake
    mop: that has a code of such a mode for suction and water only.
    """
    if mode not in get_app_modes(features):
        return None
    fan, water, route = get_mode_button_codes(
        mode, features, "", current=(None, None, None)
    )
    if route is None and features.is_clean_route_setting_supported:
        return None
    return RoomValues(mode=mode, fan=fan, water=water, route=route, passes=1)


def _values_edit(plan: CleanPlan, features: CleanModeFeatures) -> ScheduleEdit:
    """How far the settings of an entry let it be edited."""
    values = plan.values
    mode = values.mode
    if mode not in ("smart_mode", "custom"):
        return "all" if check_values(values, None, features) else "none"
    # One code of such a mode names it, so the others are compared as well.
    if plan.rooms or values != _whole_values(mode, features):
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


# What is written


@dataclass(frozen=True)
class ScheduleShape:
    """What the robot takes in a schedule, by its features."""

    modes: CleanModeFeatures
    # Whether a schedule names its map (``is_multi_map_segment_timer_supported``).
    maps: bool


# The time and the parameters of a save.
type SentSchedule = tuple[str, dict[str, object]]
# ``time_or_place``: it would start at another time or clean another place.
type Difference = Literal["time_or_place", "settings"]


def cron_of(when: When) -> str:
    """The time of a schedule as the robot takes it, the days rising.

    ``ValueError`` for one that ``parse_cron`` could not read again.
    """
    clock = f"{when.at.minute} {when.at.hour}"
    if isinstance(when, Weekly):
        cron = f"{clock} * * {','.join(str(day) for day in sorted(when.days))}"
    else:
        cron = f"{clock} {when.day} {when.month} *"
    if parse_cron(cron) is None:
        raise ValueError("no time of a schedule")
    return cron


def segments_text(rooms: Sequence[int] | None) -> str:
    """The place of a schedule as the robot takes it; ``None``: the whole home.

    ``ValueError`` for anything but different rooms, so that no rooms, or a room 0,
    never become the whole home.
    """
    if rooms is None:
        return "0"
    text = ",".join(str(room) for room in rooms)
    if _parse_rooms(text) != tuple(rooms):
        raise ValueError("no rooms of a schedule")
    return text


def schedule_modes(features: CleanModeFeatures) -> tuple[AppMode, ...]:
    """The modes a new schedule may have, in the order of the app's tabs.

    Those of a room, and SmartPlan, which only the whole home can have.
    """
    modes = set(room_modes(features))
    if _whole_values("smart_mode", features) is not None:
        modes.add("smart_mode")
    return tuple(mode for mode in get_app_modes(features) if mode in modes)


def schedule_defaults(mode: AppMode, features: CleanModeFeatures) -> RoomValues:
    """The settings a new schedule starts with in one of its modes.

    ``CleanModeUnsupported`` for a mode it cannot have.
    """
    whole = _whole_values(mode, features) if mode == "smart_mode" else None
    return room_defaults(mode, features) if whole is None else whole


def offered(
    values: RoomValues,
    rooms: Sequence[int] | None,
    features: CleanModeFeatures,
    *,
    before: CleanPlan | None,
) -> bool:
    """Whether a schedule may be saved with these settings; the rooms are not checked.

    ``before`` is the plan of the entry that is edited. The mode custom is not offered
    anew: an entry of the whole home that has it may only keep it. So are more passes
    than one on a robot that does not keep them as a setting.
    """
    mode = values.mode
    if mode not in ("smart_mode", "custom"):
        kept = before is not None and before.values.passes == values.passes
        return check_values(values, None, features) and (
            values.passes == 1 or features.is_clean_count_setting_supported or kept
        )
    if rooms is not None or values != _whole_values(mode, features):
        return False
    return mode == "smart_mode" or (
        before is not None and not before.rooms and before.values == values
    )


def schedule_params(
    rooms: Sequence[int] | None,
    map_flag: int | None,
    values: RoomValues,
    shape: ScheduleShape,
) -> dict[str, object]:
    """The parameters of a schedule; ``rooms`` is ``None`` for the whole home.

    ``map_flag`` is the map of the rooms; the whole home goes for any map. The values
    are those ``offered`` let through. ``ValueError`` for what is no rooms, and for
    rooms without a map on a robot that takes one: it could clean them on another.
    """
    params: dict[str, object] = {
        "segments": segments_text(rooms),
        "repeat": values.passes,
        "fan_power": values.fan,
        "water_box_mode": values.water,
        "clean_mop": 1,
    }
    if has_vac_then_mop(shape.modes):
        params["seq_type"] = (
            SEQ_TYPE_CLEAN_THEN_MOP if values.mode == VAC_THEN_MOP else 0
        )
    if shape.maps:
        if rooms is not None and (map_flag is None or map_flag < 0):
            raise ValueError("no map of the rooms of a schedule")
        params["map_index"] = -1 if rooms is None else map_flag
    if shape.modes.is_clean_route_setting_supported:
        params["mop_mode"] = values.route
    return params


def set_timer_params(
    timer_id: str, when: When, params: dict[str, object]
) -> list[object]:
    """The parameters of ``set_timer`` for one schedule."""
    return [[timer_id, [cron_of(when), ["start_clean", params]]]]


# What the robot made of it


@dataclass(frozen=True)
class UnsureSave:
    """A save of ours that nothing confirmed yet."""

    sent: SentSchedule
    # The entry it was to replace.
    before: CleanTimer | None


def _came_back(sent: dict[str, object], has: dict[str, object], key: str) -> bool:
    """Whether a number is as sent; one not sent, or left out by the robot, is."""
    if key not in sent or key not in has:
        return True
    return _is_int(has[key]) and has[key] == sent[key]


def difference(sent: SentSchedule, found: CleanTimer) -> Difference | None:
    """How the entry the robot has differs from what we sent, the worse one first.

    Of an entry that our save may have made; else see ``change_of``. Only what we sent
    is compared: the robot adds parameters and leaves some out. The time and the rooms
    have to be there, and what we cannot read counts as another one. The order of the
    days and of the rooms does not count, nor does the status.
    """
    cron, params = sent
    has = found.params
    when = parse_cron(found.cron)
    if kind_of(found) != "clean" or not isinstance(has, dict):
        return "time_or_place"
    if when is None or when != parse_cron(cron):
        return "time_or_place"
    rooms = _parse_rooms(has.get("segments"))
    asked = _parse_rooms(params["segments"])
    if rooms is None or asked is None or set(rooms) != set(asked):
        return "time_or_place"
    if not _came_back(params, has, "map_index"):
        return "time_or_place"
    numbers = params.keys() - {"segments"}
    return None if all(_came_back(params, has, key) for key in numbers) else "settings"


def same_content(one: CleanTimer, other: CleanTimer) -> bool:
    """Whether two entries start the same at the same time, whether on or not."""
    return (one.cron, one.method, one.params) == (
        other.cron,
        other.method,
        other.params,
    )


def in_full(timer: CleanTimer) -> CleanTimer:
    """An entry with what it does where it has no such parameter, as ``plan_of``."""
    if not isinstance(timer.params, dict):
        return timer
    return replace(timer, params={**_LEFT_OUT, **timer.params})


def change_of(asked: SentSchedule, timer: CleanTimer) -> Difference | None:
    """What a save would change of an entry that is not of that save.

    As ``difference``, but what the entry lacks was not left out of our save: it stands
    for what the entry does without it.
    """
    return difference(asked, in_full(timer))


def made_of(save: UnsureSave, found: CleanTimer) -> Difference | None:
    """What the robot made of a save; the content of before is not taken for ours."""
    if save.before is not None and same_content(found, save.before):
        return change_of(save.sent, found)
    return difference(save.sent, found)


def is_stray(save: UnsureSave, found: CleanTimer | UnreadTimer) -> bool:
    """Whether the robot made something else of a save of ours and may start it.

    An entry that was on and has its old content is none: the save did not arrive, and
    that entry is the user's own. One that was not on and now is shows that the save
    arrived, so its old content is what the robot made of it.
    """
    if isinstance(found, UnreadTimer):
        return True
    before = save.before
    if before is not None and before.status == "on" and same_content(found, before):
        return False
    return found.status == "on" and made_of(save, found) == "time_or_place"


def settles(save: UnsureSave, found: CleanTimer | UnreadTimer) -> bool:
    """Whether a read of the entry ends the doubt about a save of ours.

    Not with the content of before, as the save may still arrive, but for one that asked
    for that very content and changed whether it is on; nor while it is a stray, which
    the next save is to turn off.
    """
    if isinstance(found, UnreadTimer) or found == save.before:
        return False
    differs = made_of(save, found)
    if differs is None:
        return True
    if save.before is not None and same_content(found, save.before):
        return False
    return differs == "settings" or found.status != "on"
