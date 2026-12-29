"""Which wet-dry vacuum (Roborock's A01 "Dyad" family) a model is, and what it has.

python-roborock 7.26.1, which core ships, does not tell the models of this family
apart, so this is our copy, compared with the app plugin. It goes once core ships a
python-roborock that knows these models. Only the F25 Ultra (a194) was tried on a
device.

The names of ``CleanMode`` are those the app shows: ``SPONGE`` and ``ECO`` are the
library's ``DyadCleanMode.dehydration`` and ``power_saving``; the values are the
same. The library has no groups or features of these models; ``WetDryGroup`` is
ours, named for what its vacuums can do.

A model is told by the end of its name (``a194``), as the prefix differs
(``roborock.wdv.`` or ``roborock.wetdryvac.``). One that is not in the table, or
that the app marks as not available, is basic: it has no modes, no programs and no
query of its own.

Pure Python, no Home Assistant; nothing here sends or logs anything.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from enum import IntEnum, StrEnum
from types import MappingProxyType
from typing import Final, Literal

__all__ = [
    "MODELS",
    "CleanMode",
    "DryingKind",
    "WetDryFeatures",
    "WetDryGroup",
    "WetDryModel",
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


@dataclass(frozen=True)
class WetDryModel:
    """A row of the table of models."""

    group: WetDryGroup
    # The app offers the model; one it does not offer is basic.
    available: bool = True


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
        "a150 a151 a173 a174 a238 a251 a252 a319 a320 a341 a342 "
        "a365 a366 a367 a368 a369 a370 a398 a399 a400",
    ),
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

_BASIC: Final = WetDryFeatures(
    basic=True,
    modes=(),
    adjustable=False,
    eco_suction=False,
    program=False,
    fast_estimate=False,
    turbo_drying=False,
    query=(),
)

# What every model is asked for, then what some are asked for besides.
_QUERY: Final = (201, 205, 206, 207, 212, 213, 223, 225, 235, 237)
# The smart self-clean and the water temperature.
_QUERY_PROGRAM: Final = (239, 242)
# The sponge's suction and the percent of a drying.
_QUERY_ADJUSTABLE: Final = (244, 247)
# The temperature and the drying of the current run.
_QUERY_CURRENT: Final = (271, 272)


def _features(
    modes: tuple[CleanMode, ...],
    *extra_query: tuple[int, ...],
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

_FEATURES: Final[Mapping[WetDryGroup, WetDryFeatures]] = {
    WetDryGroup.FIXED_MODES: _features(
        (CleanMode.AUTO, CleanMode.MAX, CleanMode.SPONGE, CleanMode.ECO)
    ),
    WetDryGroup.TURBO_DRYING: _features(
        (CleanMode.AUTO, CleanMode.MAX, CleanMode.ECO),
        _QUERY_PROGRAM,
        turbo_drying=True,
    ),
    WetDryGroup.ADJUSTABLE: _features(
        _ADJUSTABLE_MODES, _QUERY_PROGRAM, _QUERY_ADJUSTABLE, adjustable=True
    ),
    WetDryGroup.ADJUSTABLE_LIVE_RUN: _features(
        _ADJUSTABLE_MODES,
        _QUERY_PROGRAM,
        _QUERY_ADJUSTABLE,
        _QUERY_CURRENT,
        adjustable=True,
    ),
    WetDryGroup.HEATED: _features(
        _HEATED_MODES,
        *_HEATED_QUERY,
        adjustable=True,
        eco_suction=True,
        fast_estimate=True,
    ),
    WetDryGroup.HEATED_GENTLE: _features(
        _HEATED_MODES, *_HEATED_QUERY, adjustable=True, fast_estimate=True
    ),
}


def features_of(model: str) -> WetDryFeatures:
    """What the model has, by the end of its name; basic when we do not know it."""
    known = MODELS.get(model.rsplit(".", 1)[-1].lower())
    if known is None or not known.available:
        return _BASIC
    return _FEATURES[known.group]


type DryingKind = Literal["fast", "quiet", "turbo", "deep", "minutes"]

# The drying codes that name a mode; a number of minutes is in the range.
_DRY_SHORT: Final = 5
_DRY_TURBO_FAST: Final = 15
_DRY_QUIET: Final = 22
_DRY_DEEP: Final = 13
_DRY_MINUTES: Final = range(30, 361)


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
