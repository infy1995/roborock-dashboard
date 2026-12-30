"""The values a wet-dry vacuum (Roborock's A01 "Dyad" family) sends, what phase it
is in, and how much of a part is left, compared with the app plugin.

Where this differs from python-roborock 7.26.1:

- The library's ``RoborockDyadDataProtocol`` has no ``SELF_CLEAN_PROGRESS`` (251)
  and no ``START_ALLOWED`` (276). The other members of ``WetDryDp`` have its names,
  and ``WetDryDp`` holds only those we use.
- ``Phase`` groups the codes of the status and names them by what the vacuum does,
  not as ``RoborockDyadStateCode`` does (``charging`` is ``docked``, ``reserving``
  is ``scheduled``, ``dusting_mode`` is ``handheld``). The library has no 11 (a
  drying here) and no 15 (``combo``).
- Values stay the raw integers: the library's converter turns them into names,
  and ``MESH_LEFT`` and ``BRUSH_LEFT``, which count minutes used, into seconds
  left. ``percent_left`` gives the share of the life of a part that is left.

Pure Python, no Home Assistant; nothing here sends or logs anything.
"""

from __future__ import annotations

from collections.abc import Mapping
from enum import IntEnum, StrEnum
from typing import Final

__all__ = [
    "PART_LIFE_MINUTES",
    "Phase",
    "WetDryDp",
    "clean_values",
    "has_feature",
    "percent_left",
    "phase_of",
    "shows_percent",
]


class WetDryDp(IntEnum):
    """The data points we use, by their numbers."""

    START = 200
    STATUS = 201
    SELF_CLEAN_LEVEL = 203
    WARM_LEVEL = 204
    CLEAN_MODE = 205
    SUCTION = 206
    WATER_LEVEL = 207
    BRUSH_SPEED = 208
    POWER = 209
    AUTO_SELF_CLEAN_SET = 212
    AUTO_DRY = 213
    MESH_LEFT = 214
    BRUSH_LEFT = 215
    ERROR = 216
    MESH_RESET = 218
    BRUSH_RESET = 219
    VOLUME_SET = 221
    STAND_LOCK_AUTO_RUN = 222
    AUTO_SELF_CLEAN_SET_MODE = 223
    SILENT_DRY_DURATION = 225
    SILENT_MODE = 226
    SILENT_MODE_START_TIME = 227
    SILENT_MODE_END_TIME = 228
    FEATURE_INFO = 235
    DRY_COUNTDOWN = 237
    SET_CLEANSER_AMOUNT = 238
    AUTO_SMART_SELF_CLEAN_SET = 239
    LIGHT_SET = 240
    CLEAN_ASSIST_POWER_SET = 241
    SELF_CLEAN_WATER_TEMP_LEVEL_SET = 242
    DOCK_TYPE = 243
    WATER_MODE_SUCTION = 244
    WATER_MODE_BRUSH_SPEED = 245
    DRYING_RATE = 247
    SELF_CLEAN_PROGRESS = 251
    SELF_CLEAN_CUR_TEMP = 271
    DRY_CUR_MODE = 272
    START_ALLOWED = 276


class Phase(StrEnum):
    """What the vacuum does, by its status (``WetDryDp.STATUS``)."""

    DOCKED = "docked"
    CLEANING = "cleaning"
    OFF_DOCK = "off_dock"
    SELF_CLEANING = "self_cleaning"
    SELF_CLEAN_PAUSED = "self_clean_paused"
    DRYING = "drying"
    SCHEDULED = "scheduled"
    HANDHELD = "handheld"
    COMBO = "combo"
    UNKNOWN = "unknown"


_PHASES: Final[Mapping[int, Phase]] = {
    1: Phase.CLEANING,
    2: Phase.OFF_DOCK,
    3: Phase.DOCKED,
    **dict.fromkeys((4, 5, 6, 7, 8), Phase.SELF_CLEANING),
    **dict.fromkeys((9, 10, 11), Phase.DRYING),
    12: Phase.SCHEDULED,
    13: Phase.SELF_CLEAN_PAUSED,
    14: Phase.HANDHELD,
    15: Phase.COMBO,
}

_DATA_POINTS: Final[Mapping[int, WetDryDp]] = {dp.value: dp for dp in WetDryDp}
# No value of the vacuum is near this long, and ``int`` refuses very long strings.
_MAX_DIGITS: Final = 18

# The life of the filter and of the brush, in minutes of use.
PART_LIFE_MINUTES: Final = 6000
# The bit of ``WetDryDp.FEATURE_INFO``: the vacuum tells the percent of a drying.
_PERCENT_BIT: Final = 1


def phase_of(code: int) -> Phase:
    """The phase of a status code; ``UNKNOWN`` for one we do not know."""
    return _PHASES.get(code, Phase.UNKNOWN)


def _number(value: object) -> int | None:
    """An integer or a string of decimal digits, not too long; else ``None``."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return int(value) if abs(value) < 10**_MAX_DIGITS else None
    if (
        isinstance(value, str)
        and len(value) <= _MAX_DIGITS
        and value.isascii()
        and value.isdigit()
    ):
        return int(value)
    return None


def clean_values(datapoints: Mapping[int, object]) -> dict[WetDryDp, int]:
    """The known data points of a message; a bad value drops only itself."""
    values: dict[WetDryDp, int] = {}
    for key, value in datapoints.items():
        dp = _DATA_POINTS.get(key)
        number = _number(value)
        if dp is not None and number is not None:
            values[dp] = number
    return values


def percent_left(used_minutes: int) -> int:
    """How much of a part's life is left, rounded up, from 0 to 100."""
    left = PART_LIFE_MINUTES - used_minutes
    return max(0, min(100, -(-left * 100 // PART_LIFE_MINUTES)))


def has_feature(feature_info: int | None, bit: int) -> bool | None:
    """Whether a bit of ``WetDryDp.FEATURE_INFO`` is set; ``None`` while unknown."""
    if feature_info is None:
        return None
    return bool(feature_info & 1 << bit)


def shows_percent(feature_info: int | None) -> bool | None:
    """Whether the vacuum tells the percent of a drying; ``None`` while unknown."""
    return has_feature(feature_info, _PERCENT_BIT)
