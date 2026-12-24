"""The settings of each room of a V1 vacuum, used in the mode Customize.

The robot keeps them as one table with an entry per room that has settings of its
own, read with ``get_customize_clean_mode`` and written whole with
``set_customize_clean_mode``.
So a change takes the table as the robot gave it and replaces the entries of the
changed rooms only; the others go back as read, also the fields we do not know
and rooms that are not on the current map. A start of chosen rooms in that mode
carries the settings of each (``room_start``), one of zones a set for them all
(``zone_start``).

Which modes and values a room may have are the rules of ``clean_modes.py``.
Compared with the app plugin. Pure Python, no Home Assistant; nothing here sends
or logs anything, and no error holds what the robot answered.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Final, cast

from roborock import CleanRoutes, VacuumModes, WaterModes

from .clean_modes import (
    SEQ_TYPE_CLEAN_THEN_MOP,
    VAC_THEN_MOP,
    AppMode,
    CleanModeFeatures,
    CleanModeUnsupported,
    SettingKey,
    get_app_mode,
    get_app_modes,
    get_mode_button_codes,
    get_setting_options,
    has_vac_then_mop,
)

__all__ = [
    "RoomEntry",
    "RoomKey",
    "RoomTable",
    "RoomValues",
    "changed_table",
    "check_values",
    "holds_changes",
    "parse_room_settings",
    "room_defaults",
    "room_modes",
    "room_options",
    "room_start",
    "segment_of",
    "table_version",
    "values_of",
    "zone_corners",
    "zone_start",
]

# One entry as the robot gave it, with the fields we do not know.
type RoomEntry = Mapping[str, object]
type RoomTable = tuple[RoomEntry, ...]
type RoomKey = SettingKey

# The modes that set everything themselves: no room can have them.
_WHOLE_MODES: Final = frozenset({"custom", "smart_mode"})
# Their codes stand for the mode and are no setting of a room.
_MODE_CODES: Final[dict[str, frozenset[int]]] = {
    "fan_power": frozenset({VacuumModes.CUSTOMIZED.code, VacuumModes.SMART_MODE.code}),
    "water_box_mode": frozenset(
        {WaterModes.CUSTOMIZED.code, WaterModes.SMART_MODE.code}
    ),
    "mop_mode": frozenset({CleanRoutes.CUSTOMIZED.code, CleanRoutes.SMART_MODE.code}),
}
_VERSION_DIGITS: Final = 16
# What an entry stands for without these fields.
_LEFT_OUT: Final[dict[str, object]] = {"repeat": 1, "seq_type": 0}


@dataclass(frozen=True)
class RoomValues:
    """The settings of a room, or of the zones, as the card shows and sends them.

    ``mode`` is None when the codes are of no mode we know, ``route`` when the
    robot has no routes.
    """

    mode: AppMode | None
    fan: int
    water: int
    route: int | None
    passes: int


def _is_int(value: object) -> bool:
    """Whether a value is an integer; True and False are none."""
    return type(value) is int


def parse_room_settings(response: object, *, routes: bool) -> RoomTable:
    """The table of the robot's answer, each entry as read.

    ``routes``: whether the robot has routes; then every entry has one. An empty
    table is valid. The table holds the entries of the answer itself, not copies:
    neither may be changed after. ``ValueError`` for any other answer than a list of
    rooms, each once, with settings of a room.
    """
    if not isinstance(response, list) or not all(
        isinstance(entry, dict) for entry in response
    ):
        raise ValueError("not a list of rooms")
    required = ["segment", "fan_power", "water_box_mode"]
    if routes:
        required.append("mop_mode")
    seen: set[int] = set()
    for entry in response:
        for field in required:
            if not _is_int(entry.get(field)):
                raise ValueError(f"a bad {field} of a room")
        for field in ("repeat", "seq_type"):
            if field in entry and not _is_int(entry[field]):
                raise ValueError(f"a bad {field} of a room")
        for field, codes in _MODE_CODES.items():
            if _is_int(entry.get(field)) and entry[field] in codes:
                raise ValueError(f"the code of a mode as {field} of a room")
        segment = entry["segment"]
        if segment < 1:
            raise ValueError("a bad segment of a room")
        if segment in seen:
            raise ValueError("a room twice")
        seen.add(segment)
    return tuple(response)


def table_version(table: RoomTable) -> str:
    """A short hash of the table that follows every field of every room.

    Not the order of the entries: a write moves the changed ones to the end.
    """
    entries = [dict(entry) for entry in sorted(table, key=segment_of)]
    text = json.dumps(entries, sort_keys=True)
    return hashlib.sha256(text.encode()).hexdigest()[:_VERSION_DIGITS]


def segment_of(entry: RoomEntry) -> int:
    """The room of an entry."""
    return cast(int, entry["segment"])  # checked by the parser, as the others


def values_of(entry: RoomEntry, features: CleanModeFeatures) -> RoomValues:
    """The settings of an entry; one pass when the robot names none."""
    fan = cast(int, entry["fan_power"])
    water = cast(int, entry["water_box_mode"])
    route = (
        cast(int, entry["mop_mode"])
        if features.is_clean_route_setting_supported
        else None
    )
    full = {**_LEFT_OUT, **entry}
    sequence = cast(int, full["seq_type"])
    return RoomValues(
        mode=get_app_mode(fan, water, route, sequence, features),
        fan=fan,
        water=water,
        route=route,
        passes=cast(int, full["repeat"]),
    )


def room_modes(features: CleanModeFeatures) -> tuple[AppMode, ...]:
    """The modes a room may have, in the order of the app's tabs."""
    return tuple(mode for mode in get_app_modes(features) if mode not in _WHOLE_MODES)


def room_options(
    key: RoomKey, mode: AppMode, features: CleanModeFeatures
) -> tuple[int, ...]:
    """The values of one setting offered in a mode; empty when the mode sets it."""
    return tuple(get_setting_options(key, mode, features, ""))


def room_defaults(mode: AppMode, features: CleanModeFeatures) -> RoomValues:
    """The settings a room gets in a mode when nothing is kept.

    The route is standard on every robot with routes, also on one whose mode
    buttons send none (without the shake mop): the robot refuses an entry
    without it. ``CleanModeUnsupported`` for a mode a room cannot have.
    """
    if mode not in room_modes(features):
        raise CleanModeUnsupported(f"A room cannot have the mode {mode!r}")
    fan, water, _ = get_mode_button_codes(
        mode, features, "", current=(None, None, None)
    )
    route = (
        CleanRoutes.STANDARD.code if features.is_clean_route_setting_supported else None
    )
    return RoomValues(mode=mode, fan=fan, water=water, route=route, passes=1)


def _by_key(values: RoomValues) -> dict[RoomKey, int | None]:
    return {
        "fan": values.fan,
        "water": values.water,
        "route": values.route,
        "passes": values.passes,
    }


def check_values(
    values: RoomValues, before: RoomValues | None, features: CleanModeFeatures
) -> bool:
    """Whether a room may be given these settings.

    Each value is one the mode offers, or the mode's own where it offers no
    choice, or the one the room has already (``before``) in the same mode.
    """
    mode = values.mode
    if mode is None or mode not in room_modes(features):
        return False
    defaults = _by_key(room_defaults(mode, features))
    kept = _by_key(before) if before is not None and before.mode == mode else {}
    return all(
        value in (room_options(key, mode, features) or (defaults[key],))
        or (key in kept and value == kept[key])
        for key, value in _by_key(values).items()
    )


def _written(
    segment: int, values: RoomValues, features: CleanModeFeatures, *, passes: bool
) -> dict[str, object]:
    """The fields a change writes into the entry of a room."""
    fields: dict[str, object] = {
        "segment": segment,
        "fan_power": values.fan,
        "water_box_mode": values.water,
    }
    if features.is_clean_route_setting_supported:
        fields["mop_mode"] = values.route
    if passes:
        fields["repeat"] = values.passes
    if has_vac_then_mop(features):
        fields["seq_type"] = (
            SEQ_TYPE_CLEAN_THEN_MOP if values.mode == VAC_THEN_MOP else 0
        )
    return fields


def changed_table(
    table: RoomTable,
    changes: Mapping[int, RoomValues],
    features: CleanModeFeatures,
    *,
    passes: bool,
) -> list[dict[str, object]]:
    """The whole table to write, with the settings of the changed rooms.

    The other entries first, as read and in their order, then the changed rooms
    by id, each with the unknown fields it had. ``passes``: whether the robot
    keeps the passes of a room. The values are those ``check_values`` let through.
    """
    old = {segment_of(entry): entry for entry in table}
    kept = [dict(entry) for entry in table if segment_of(entry) not in changes]
    return kept + [
        {
            **old.get(segment, {}),
            **_written(segment, changes[segment], features, passes=passes),
        }
        for segment in sorted(changes)
    ]


def holds_changes(
    table: RoomTable,
    changes: Mapping[int, RoomValues],
    features: CleanModeFeatures,
    *,
    passes: bool,
) -> bool:
    """Whether every changed room has the fields that ``changed_table`` writes.

    A field the robot leaves out counts as ``values_of`` reads it: one pass, and no
    sequence.
    """
    entries = {segment_of(entry): {**_LEFT_OUT, **entry} for entry in table}
    return all(
        segment in entries
        and _written(segment, values, features, passes=passes).items()
        <= entries[segment].items()
        for segment, values in changes.items()
    )


# A zone in the robot's mm: x1, y1, x2, y2, the lower left corner first.
type ZoneBox = tuple[int, int, int, int]

# The number of the first zone of a start; the robot reports it like a room's.
_FIRST_ZONE: Final = 41
# What the app sends for each place of a start, whatever the dock is set to.
_PLACE: Final[dict[str, object]] = {"need_wash": 1, "wash_mode": 2}


def _own_values(values: RoomValues, features: CleanModeFeatures) -> dict[str, object]:
    """The settings of a place that the robot keeps none for, as a start sends them."""
    fields = {**_LEFT_OUT, **_written(0, values, features, passes=True)}
    del fields["segment"]
    return {**fields, "mop_type": -1, "mop_power": -1}


def _start(
    places: list[dict[str, object]], *, order_mode: int, repeat: int
) -> dict[str, object]:
    """The parameters of a new clean of places with settings of their own."""
    return {
        "auto_dustCollection": 1,
        "auto_dry": 1,
        "is_new_clean": 1,
        "clean_order_mode": order_mode,
        "repeat": repeat,
        "data": places,
    }


def room_start(
    table: RoomTable,
    segments: Iterable[int],
    features: CleanModeFeatures,
    *,
    order_mode: int,
    repeat: int,
) -> dict[str, object]:
    """The parameters of a clean of rooms, each with its own settings, in this order.

    A room of the table goes with its entry as read, also the fields we do not know;
    another with the defaults of vacuuming and mopping. ``order_mode``: 0 in the US,
    else 1. ``repeat``: the passes of the robot itself; each room has its own.
    """
    entries = {segment_of(entry): entry for entry in table}
    without = _own_values(room_defaults("vac_and_mop", features), features)
    places = []
    for segment in segments:
        own = dict(entries.get(segment, without))
        own.pop("segment", None)
        places.append({**own, "id": segment, **_PLACE})
    return _start(places, order_mode=order_mode, repeat=repeat)


def zone_corners(box: ZoneBox) -> list[int]:
    """The corners of a zone as the robot takes them: upper left, then clockwise.

    The robot's y grows upwards.
    """
    x1, y1, x2, y2 = box
    return [x1, y2, x2, y2, x2, y1, x1, y1]


def zone_start(
    boxes: Iterable[ZoneBox],
    values: RoomValues,
    features: CleanModeFeatures,
    *,
    order_mode: int,
    repeat: int,
) -> dict[str, object]:
    """The parameters of a clean of zones, all with the same settings of their own.

    The values are those ``check_values`` let through; ``order_mode`` and ``repeat``
    as in ``room_start``.
    """
    own = _own_values(values, features)
    places: list[dict[str, object]] = [
        {"zones": zone_corners(box), "id": number, **_PLACE, **own}
        for number, box in enumerate(boxes, _FIRST_ZONE)
    ]
    return _start(places, order_mode=order_mode, repeat=repeat)
