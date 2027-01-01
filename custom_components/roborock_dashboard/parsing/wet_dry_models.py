"""Which wet-dry vacuum (Roborock's A01 "Dyad" family) a model is, and what it has.

python-roborock 7.41.0, which core ships, does not tell the models of this family
apart, so this is our copy, compared with the app plugin. It goes once core ships a
python-roborock that knows these models. Only the F25 Ultra (a194) was tried on a
device.

The names of ``CleanMode`` are those the app shows: ``SPONGE`` and ``ECO`` are the
library's ``DyadCleanMode.dehydration`` and ``power_saving``; the values are the
same. The library has no groups or features of these models; ``WetDryGroup`` is
ours, named for what its vacuums can do.

What the dock can be told to do is here too: whether a self-clean can be paused,
the water temperatures and intensities of the program, the drying modes and times,
and the battery levels the app asks for before a start. So are the settings of
what the vacuum does by itself, and whether its suction goes with a second value.

A model is told by the end of its name (``a194``), as the prefix differs
(``roborock.wdv.`` or ``roborock.wetdryvac.``). One that is not in the table, or
that the app marks as not available, is basic: it has no modes, no programs, no
settings and no query of its own.

Pure Python, no Home Assistant; nothing here sends or logs anything.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, replace
from enum import IntEnum, StrEnum
from types import MappingProxyType
from typing import Final, Literal

from .wet_dry import WetDryDp, has_feature

__all__ = [
    "MODELS",
    "SETTING_POINTS",
    "BatteryLimits",
    "CleanMode",
    "DryingKind",
    "SettingKey",
    "WetDryFeatures",
    "WetDryGroup",
    "WetDryModel",
    "drying_choices",
    "drying_name",
    "features_of",
]


class WetDryGroup(StrEnum):
    """Models with the same features."""

    # Four modes with fixed settings.
    FIXED_MODES = "fixed_modes"
    # Fixed modes without the sponge one, and a turbo drying.
    TURBO_DRYING = "turbo_drying"
    # Suction and water can be chosen.
    ADJUSTABLE = "adjustable"
    # The same, but a drying takes a chosen time and the warm water has three steps.
    TIMED_DRYING = "timed_drying"
    # The same, and the temperature and drying of the current run are reported.
    ADJUSTABLE_LIVE_RUN = "adjustable_live_run"
    # Steam and hot-water modes; suction 2 is "eco".
    HEATED = "heated"
    # The same, but suction 2 is "gentle".
    HEATED_GENTLE = "heated_gentle"


class CleanMode(IntEnum):
    """A cleaning mode, by the code the vacuum uses (DP 205)."""

    AUTO = 1
    MAX = 2
    SPONGE = 3
    ECO = 4
    HOT_WATER = 5
    STEAM = 6


# A setting of what the vacuum does by itself.
type SettingKey = Literal[
    "self_clean_docked",
    "auto_dry",
    "solution",
    "wheel_assist",
    "dirt_light",
    "start_unlocked",
    "volume",
    "screen_off",
]


@dataclass(frozen=True)
class WetDryModel:
    """A row of the table of models."""

    group: WetDryGroup
    # The app offers the model; one it does not offer is basic.
    available: bool = True


@dataclass(frozen=True)
class BatteryLimits:
    """The lowest battery level, in percent, for a start on the dock; 0: not checked.

    A drying is fast with a code up to 15 (DP 225); the caller tells which it is.
    What is not known counts as the value with the higher limit.
    """

    self_clean: int
    # With the steam temperature.
    steam: int = 0
    # With auto drying, which then dries quietly or fast.
    auto_quiet: int = 0
    auto_fast: int = 0
    steam_auto_fast: int = 0
    dry_quiet: int = 0
    dry_fast: int = 0

    def for_self_clean(
        self, *, auto_dry: bool | None, steam: bool | None, fast: bool | None
    ) -> int:
        """The limit of a self-clean: the highest of those that apply."""
        auto = auto_dry is not False
        hot = steam is not False
        quick = fast is not False
        return max(
            self.self_clean,
            self.steam if hot else 0,
            self.auto_quiet if auto and fast is not True else 0,
            self.auto_fast if auto and quick else 0,
            self.steam_auto_fast if hot and auto and quick else 0,
        )

    def for_drying(self, *, fast: bool | None) -> int:
        """The limit of a drying."""
        if fast is None:
            return max(self.dry_quiet, self.dry_fast)
        return self.dry_fast if fast else self.dry_quiet


@dataclass(frozen=True)
class WetDryFeatures:
    """What a model has, for reading it and for showing it."""

    # An unknown model, or one the app marks as not available.
    basic: bool
    # In the app's order; none when basic.
    modes: tuple[CleanMode, ...]
    # Suction and water can be chosen.
    adjustable: bool
    # Suction 2 is called "eco", else "gentle".
    eco_suction: bool
    # The settings of self-clean and drying are shown.
    program: bool
    # A fast drying takes about 3 s per 1 %.
    fast_estimate: bool
    # Drying code 5 is "turbo" and 15 "fast"; else 5 is "fast".
    turbo_drying: bool
    # The data points of the one query; none when basic.
    query: tuple[int, ...]
    # A self-clean can be paused and resumed.
    pause: bool
    # The codes of the water temperature of a self-clean (DP 242); none: not set.
    temperatures: tuple[int, ...]
    # The intensities of a self-clean, "smart" (3) first.
    intensities: tuple[int, ...]
    # The drying modes and times (DP 225); none where they go by the type of the
    # dock (``turbo_drying``). ``drying_choices`` tells which are offered.
    dryings: tuple[int, ...]
    # The battery levels for a start; ``None`` when basic.
    battery: BatteryLimits | None
    # A suction goes with a second value: DP 206 with 208, and 244 with 245.
    paired_suction: bool
    # The data points of the longer query: those of ``query`` and of the settings
    # and the paired suction; none when basic.
    first_query: tuple[int, ...]
    # The settings the model has, in the order they are shown, each with its
    # choices; ``None``: a level or hours. None when basic.
    settings: Mapping[SettingKey, tuple[int, ...] | None]


# (group, available, suffixes of the models)
_ROWS: Final[tuple[tuple[WetDryGroup, bool, str], ...]] = (
    (
        WetDryGroup.FIXED_MODES,
        True,
        "a55 a56 a61 a80 a81 a82 a83 a99 a107 a108",
    ),
    (WetDryGroup.TURBO_DRYING, True, "a109 a110 a111 a132 a137 a138"),
    (WetDryGroup.TURBO_DRYING, False, "a112 a113 a145"),
    (
        WetDryGroup.ADJUSTABLE,
        True,
        "a150 a151 a173 a174 a238 a251 a252 a319 a320 a341 a342 a398 a399 a400",
    ),
    (WetDryGroup.TIMED_DRYING, True, "a365 a366 a367 a368 a369 a370"),
    (
        WetDryGroup.ADJUSTABLE,
        False,
        "a152 a163 a165 a171 a175 a177 a200 a253 a280 a283 a309 a310 "
        "a313 a314 a315 a316 a317 a318 a323 a343 a344",
    ),
    (WetDryGroup.ADJUSTABLE_LIVE_RUN, True, "a259 a260"),
    (
        WetDryGroup.HEATED,
        True,
        "a193 a194 a256 a257 a299 a300 a321 a322 a356 a357 a362 a393 a396 a397",
    ),
    (WetDryGroup.HEATED, False, "a263 a264 a285 a286 a289 a301 a363 a364"),
    (WetDryGroup.HEATED_GENTLE, True, "a202"),
)

# By the suffix of the model's name, in lower case.
MODELS: Final[Mapping[str, WetDryModel]] = MappingProxyType(
    {
        suffix: WetDryModel(group, available)
        for group, available, suffixes in _ROWS
        for suffix in suffixes.split()
    }
)

# The battery limits of the models that differ from those of their group.
_BATTERY_ROWS: Final[tuple[tuple[BatteryLimits, str], ...]] = (
    # Dagger.
    (BatteryLimits(20), "a109 a110 a111 a132"),
    (
        BatteryLimits(15, auto_quiet=25, auto_fast=25, dry_quiet=15, dry_fast=20),
        "a319 a320",
    ),
    (BatteryLimits(10, steam=15, dry_quiet=10, dry_fast=10), "a194"),
    (
        BatteryLimits(10, auto_quiet=15, auto_fast=20, dry_quiet=5, dry_fast=5),
        "a256 a257",
    ),
    (
        BatteryLimits(
            10,
            steam=15,
            auto_quiet=15,
            auto_fast=20,
            steam_auto_fast=25,
            dry_quiet=5,
            dry_fast=10,
        ),
        "a321 a322 a396",
    ),
    (
        BatteryLimits(
            10,
            steam=15,
            auto_quiet=15,
            auto_fast=20,
            steam_auto_fast=25,
            dry_quiet=5,
            dry_fast=5,
        ),
        "a356 a357 a393",
    ),
)
_BATTERY: Final[Mapping[str, BatteryLimits]] = MappingProxyType(
    {
        suffix: limits
        for limits, suffixes in _BATTERY_ROWS
        for suffix in suffixes.split()
    }
)

# The choices of every setting, in the order they are shown; ``None``: a level
# (the volume) or hours (the screen).
_CHOICES: Final[Mapping[SettingKey, tuple[int, ...] | None]] = MappingProxyType(
    {
        "self_clean_docked": (0, 1),
        "auto_dry": (0, 1),
        "solution": (0, 1, 2, 3),
        "wheel_assist": (1, 2, 3),
        "dirt_light": (0, 1),
        "start_unlocked": (0, 1),
        "volume": None,
        "screen_off": None,
    }
)
# The light with a third choice, of the models that have suction 2 as "gentle".
_THREE_WAY_LIGHT: Final = (0, 1, 2)
# The data points of each setting, in the order of its message.
SETTING_POINTS: Final[Mapping[SettingKey, tuple[WetDryDp, ...]]] = MappingProxyType(
    {
        "self_clean_docked": (WetDryDp.AUTO_SELF_CLEAN_SET,),
        "auto_dry": (WetDryDp.AUTO_DRY,),
        "solution": (WetDryDp.SET_CLEANSER_AMOUNT,),
        "wheel_assist": (WetDryDp.CLEAN_ASSIST_POWER_SET,),
        "dirt_light": (WetDryDp.LIGHT_SET,),
        "start_unlocked": (WetDryDp.STAND_LOCK_AUTO_RUN,),
        "volume": (WetDryDp.VOLUME_SET,),
        "screen_off": (
            WetDryDp.SILENT_MODE,
            WetDryDp.SILENT_MODE_START_TIME,
            WetDryDp.SILENT_MODE_END_TIME,
        ),
    }
)
# What a paired suction goes with.
_PAIRED_POINTS: Final = (WetDryDp.BRUSH_SPEED, WetDryDp.WATER_MODE_BRUSH_SPEED)

# The models that differ from their group: the settings they do not have.
_WITHOUT_ROWS: Final[tuple[tuple[tuple[SettingKey, ...], str], ...]] = (
    (("auto_dry",), "a150 a151 a173 a174 a238"),
    (("solution",), "a99 a108"),
    (("wheel_assist", "dirt_light"), "a109 a132"),
)
# Those with a paired suction in a group that has none.
_PAIRED_ROWS: Final = "a150 a151 a173 a174 a238 a319 a320 a341 a342"

_BASIC: Final = WetDryFeatures(
    basic=True,
    modes=(),
    adjustable=False,
    eco_suction=False,
    program=False,
    fast_estimate=False,
    turbo_drying=False,
    query=(),
    pause=False,
    temperatures=(),
    intensities=(),
    dryings=(),
    battery=None,
    paired_suction=False,
    first_query=(),
    settings=MappingProxyType({}),
)

# What every model is asked for, then what some are asked for besides.
_QUERY: Final = (201, 205, 206, 207, 212, 213, 223, 225, 235, 237)
# The smart self-clean and the water temperature.
_QUERY_PROGRAM: Final = (239, 242)
# The sponge's suction and the percent of a drying.
_QUERY_ADJUSTABLE: Final = (244, 247)
# The temperature and the drying of the current run.
_QUERY_CURRENT: Final = (271, 272)
# The type of the dock, which decides the drying modes and times.
_QUERY_DOCK: Final = (243,)

# Intensities: 3 is "smart", 1 standard, 2 deep.
_INTENSITIES: Final = (3, 1, 2)
# The drying modes: fast (5) and quiet (22).
_DRYING_MODES: Final = (5, 22)


def _features(  # noqa: PLR0913 - one keyword per feature that the groups differ in
    modes: tuple[CleanMode, ...],
    *extra_query: tuple[int, ...],
    battery: BatteryLimits,
    settings: tuple[SettingKey, ...],
    paired_suction: bool = False,
    temperatures: tuple[int, ...] = (),
    intensities: tuple[int, ...] = _INTENSITIES,
    dryings: tuple[int, ...] = _DRYING_MODES,
    pause: bool = True,
    adjustable: bool = False,
    eco_suction: bool = False,
    fast_estimate: bool = False,
    turbo_drying: bool = False,
) -> WetDryFeatures:
    return WetDryFeatures(
        basic=False,
        modes=modes,
        adjustable=adjustable,
        eco_suction=eco_suction,
        program=True,
        fast_estimate=fast_estimate,
        turbo_drying=turbo_drying,
        query=tuple(sorted(sum(extra_query, _QUERY))),
        pause=pause,
        temperatures=temperatures,
        intensities=intensities,
        dryings=dryings,
        battery=battery,
        paired_suction=paired_suction,
        # Worked out for each model, as some differ from their group.
        first_query=(),
        settings={key: _CHOICES[key] for key in _CHOICES if key in settings},
    )


_ADJUSTABLE_MODES: Final = (
    CleanMode.AUTO,
    CleanMode.MAX,
    CleanMode.ECO,
    CleanMode.SPONGE,
)
_HEATED_MODES: Final = (
    CleanMode.AUTO,
    CleanMode.STEAM,
    CleanMode.HOT_WATER,
    CleanMode.SPONGE,
)
_HEATED_QUERY: Final = (_QUERY_PROGRAM, _QUERY_ADJUSTABLE, _QUERY_CURRENT)

_FIXED_SETTINGS: Final[tuple[SettingKey, ...]] = (
    "self_clean_docked",
    "auto_dry",
    "solution",
    "start_unlocked",
    "volume",
    "screen_off",
)
_TURBO_SETTINGS: Final[tuple[SettingKey, ...]] = (
    "self_clean_docked",
    "auto_dry",
    "wheel_assist",
    "dirt_light",
    "start_unlocked",
    "volume",
)
_ADJUSTABLE_SETTINGS: Final[tuple[SettingKey, ...]] = (
    "self_clean_docked",
    "auto_dry",
    "solution",
    "wheel_assist",
    "volume",
)
_HEATED_SETTINGS: Final[tuple[SettingKey, ...]] = (
    *_ADJUSTABLE_SETTINGS,
    "dirt_light",
)

_FEATURES: Final[Mapping[WetDryGroup, WetDryFeatures]] = {
    WetDryGroup.FIXED_MODES: _features(
        (CleanMode.AUTO, CleanMode.MAX, CleanMode.SPONGE, CleanMode.ECO),
        battery=BatteryLimits(10),
        settings=_FIXED_SETTINGS,
        intensities=(1, 2),
        dryings=(60, 120, 180, 240, 300, 360),
    ),
    WetDryGroup.TURBO_DRYING: _features(
        (CleanMode.AUTO, CleanMode.MAX, CleanMode.ECO),
        _QUERY_PROGRAM,
        _QUERY_DOCK,
        battery=BatteryLimits(10),
        settings=_TURBO_SETTINGS,
        temperatures=(1, 2, 3),
        dryings=(),
        pause=False,
        turbo_drying=True,
    ),
    WetDryGroup.ADJUSTABLE: _features(
        _ADJUSTABLE_MODES,
        _QUERY_PROGRAM,
        _QUERY_ADJUSTABLE,
        battery=BatteryLimits(15, dry_quiet=15, dry_fast=15),
        settings=_ADJUSTABLE_SETTINGS,
        temperatures=(1, 3),
        adjustable=True,
    ),
    WetDryGroup.TIMED_DRYING: _features(
        _ADJUSTABLE_MODES,
        _QUERY_PROGRAM,
        _QUERY_ADJUSTABLE,
        battery=BatteryLimits(10),
        temperatures=(1, 2, 3),
        settings=_ADJUSTABLE_SETTINGS,
        dryings=(30, 60, 90),
        adjustable=True,
    ),
    WetDryGroup.ADJUSTABLE_LIVE_RUN: _features(
        _ADJUSTABLE_MODES,
        _QUERY_PROGRAM,
        _QUERY_ADJUSTABLE,
        _QUERY_CURRENT,
        battery=BatteryLimits(
            10, auto_quiet=15, auto_fast=20, dry_quiet=10, dry_fast=10
        ),
        settings=_ADJUSTABLE_SETTINGS,
        paired_suction=True,
        temperatures=(1, 3),
        adjustable=True,
    ),
    WetDryGroup.HEATED: _features(
        _HEATED_MODES,
        *_HEATED_QUERY,
        battery=BatteryLimits(10, dry_quiet=5, dry_fast=5),
        settings=_HEATED_SETTINGS,
        paired_suction=True,
        temperatures=(3, 4),
        adjustable=True,
        eco_suction=True,
        fast_estimate=True,
    ),
    WetDryGroup.HEATED_GENTLE: _features(
        _HEATED_MODES,
        *_HEATED_QUERY,
        battery=BatteryLimits(10, dry_quiet=5, dry_fast=5),
        settings=_HEATED_SETTINGS,
        paired_suction=True,
        temperatures=(1, 3),
        adjustable=True,
        fast_estimate=True,
    ),
}


def _of_model(suffix: str, group: WetDryGroup) -> WetDryFeatures:
    """The features of the group, with what this model differs in."""
    features = _FEATURES[group]
    without = {
        key
        for keys, suffixes in _WITHOUT_ROWS
        if suffix in suffixes.split()
        for key in keys
    }
    settings = {
        key: choices for key, choices in features.settings.items() if key not in without
    }
    if group is WetDryGroup.HEATED_GENTLE:
        settings["dirt_light"] = _THREE_WAY_LIGHT
    paired = features.paired_suction or suffix in _PAIRED_ROWS.split()
    points = [point for key in settings for point in SETTING_POINTS[key]]
    if paired:
        points.extend(_PAIRED_POINTS)
    return replace(
        features,
        battery=_BATTERY.get(suffix, features.battery),
        paired_suction=paired,
        first_query=tuple(sorted({*features.query, *map(int, points)})),
        settings=MappingProxyType(settings),
    )


# The features of each model that the app offers.
_OF_MODEL: Final[Mapping[str, WetDryFeatures]] = MappingProxyType(
    {
        suffix: _of_model(suffix, model.group)
        for suffix, model in MODELS.items()
        if model.available
    }
)


def features_of(model: str) -> WetDryFeatures:
    """What the model has, by the end of its name; basic when we do not know it."""
    suffix = model.rsplit(".", 1)[-1].lower()
    return _OF_MODEL.get(suffix, _BASIC)


type DryingKind = Literal["fast", "quiet", "turbo", "deep", "minutes"]

# The drying codes that name a mode; a number of minutes is in the range.
_DRY_SHORT: Final = 5
_DRY_TURBO_FAST: Final = 15
_DRY_QUIET: Final = 22
_DRY_DEEP: Final = 13
_DRY_MINUTES: Final = range(30, 361)


# The dock types (DP 243) of a model with a turbo drying.
_DOCK_NORMAL: Final = 1
_DOCK_TURBO: Final = 2
# The bit of DP 235 that adds the deep drying to a turbo dock.
_DEEP_BIT: Final = 0


def drying_choices(
    features: WetDryFeatures, *, dock_type: int | None, feature_info: int | None
) -> tuple[int, ...]:
    """The drying modes and times (DP 225) to choose from, in the app's order.

    With a turbo drying they go by the dock; none while its type is not known.
    """
    if not features.turbo_drying:
        return features.dryings
    if dock_type == _DOCK_NORMAL:
        return (30, 60, 90)
    if dock_type != _DOCK_TURBO:
        return ()
    if has_feature(feature_info, _DEEP_BIT):
        return (_DRY_SHORT, _DRY_DEEP, _DRY_TURBO_FAST)
    return (_DRY_SHORT, _DRY_TURBO_FAST)


def drying_name(
    features: WetDryFeatures, code: int
) -> tuple[DryingKind, int | None] | None:
    """How a drying mode or time (DP 225 and 272) is called; ``None`` if unknown.

    The number goes with ``"minutes"`` only.
    """
    if code == _DRY_SHORT:
        return ("turbo" if features.turbo_drying else "fast"), None
    if code == _DRY_TURBO_FAST and features.turbo_drying:
        return "fast", None
    if code == _DRY_QUIET:
        return "quiet", None
    if code == _DRY_DEEP:
        return "deep", None
    if code in _DRY_MINUTES:
        return "minutes", code
    return None
