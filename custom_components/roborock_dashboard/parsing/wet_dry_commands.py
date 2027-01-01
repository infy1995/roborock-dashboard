"""What a request to a wet-dry vacuum (Roborock's A01 "Dyad" family) or its dock
sends, when it may go and what confirms it, compared with the app plugin.

This is all that is ever written to such a vacuum: ``build`` makes every message, out
of the data points in ``WRITABLE``. An action names the state that it needs
(``stop_self_clean``, not "stop"), so a tap on an old picture is refused instead of
doing another thing. That counts most for the stop, which is the same for the dock and
for a clean of the floor.

Besides the work of the dock there are the suction and the water of the cleaning mode
that is on, and the settings of what the vacuum does by itself. Their messages never
hold the start, a stop or the mode. The suction of most models is a pair of values and
the hours of the screen are three, always in one message. A value in it that the user
did not choose goes only when the vacuum has told it since the last gap.

Where this differs from python-roborock 7.41.0, whose ``DyadApi`` has ``start_drying``,
``stop_drying``, ``reset_filter`` and ``reset_brush`` with the same data points:

- It has no pause and no self-clean, and its setters take any value; here only what
  the model offers goes.
- It sends ``START`` before ``WARM_LEVEL`` for a drying, the app the other way round,
  and so do we.
- It waits for an answer of the vacuum and takes any for a success. ``Command`` says
  what the vacuum has to tell instead (``confirmed``).

It goes once core ships a python-roborock with these rules. Known limits: only
the water temperature, the intensity (smart and deep) and the start, the pause and the
resume of a self-clean were tried by command, on an F25 Ultra (a194). So the echo of a
reset was never seen. The suction, the water of a clean and the settings of the vacuum
count as tried on the simulated vacuum only. Whether switching on the self-clean when
docked starts one at once, on a vacuum that was docked without one, is not known.

Pure Python, no Home Assistant; nothing here sends or logs anything.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, replace
from types import MappingProxyType
from typing import Final, Literal

from .wet_dry import Phase, WetDryDp, has_feature
from .wet_dry_models import (
    SETTING_POINTS,
    BatteryLimits,
    CleanMode,
    SettingKey,
    WetDryFeatures,
    drying_choices,
)
from .wet_dry_sessions import intensity_of, suction_of

__all__ = [
    "WRITABLE",
    "Action",
    "Cleaning",
    "CleaningSetting",
    "Command",
    "CommandRefused",
    "DockState",
    "Period",
    "Refusal",
    "Request",
    "Setting",
    "SettingState",
    "Value",
    "battery_block",
    "build",
    "buttons",
    "can_reset",
    "can_set",
    "cleaning",
    "confirmed",
    "editable_settings",
    "held_setting",
    "is_for_next_time",
    "program_choices",
    "settings",
]

type Action = Literal[
    "start_self_clean",
    "pause_self_clean",
    "resume_self_clean",
    "stop_self_clean",
    "start_drying",
    "stop_drying",
    "set_program",
    "reset_part",
    "set_cleaning",
    "set_setting",
]
# A setting of the program of the dock.
type Setting = Literal["temperature", "intensity", "drying"]
# What can be chosen in a cleaning mode.
type CleaningSetting = Literal["suction", "water"]
type Refusal = Literal[
    # The vacuum does something else than the action needs, or we do not know what.
    "state_changed",
    # Below the limit of the model.
    "battery",
    # The vacuum itself says that it may not start yet.
    "battery_vacuum",
    "battery_unknown",
    "not_offered",
    # The setting is not the one that the user saw.
    "settings_changed",
    # The change would have to end the self-clean that runs.
    "next_time_only",
    # The vacuum has not told what the message or its check needs.
    "not_known",
]

# Every data point that may be written. A start, a stop and a pause are ``START``.
# Never the mode (``CLEAN_MODE``).
WRITABLE: Final = frozenset(
    {
        WetDryDp.START,
        WetDryDp.SELF_CLEAN_LEVEL,
        WetDryDp.WARM_LEVEL,
        WetDryDp.MESH_RESET,
        WetDryDp.BRUSH_RESET,
        WetDryDp.AUTO_SELF_CLEAN_SET_MODE,
        WetDryDp.SILENT_DRY_DURATION,
        WetDryDp.AUTO_SMART_SELF_CLEAN_SET,
        WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET,
        # The suction and the water of a cleaning mode.
        WetDryDp.SUCTION,
        WetDryDp.WATER_LEVEL,
        WetDryDp.BRUSH_SPEED,
        WetDryDp.WATER_MODE_SUCTION,
        WetDryDp.WATER_MODE_BRUSH_SPEED,
        # What the vacuum does by itself.
        WetDryDp.AUTO_SELF_CLEAN_SET,
        WetDryDp.AUTO_DRY,
        WetDryDp.VOLUME_SET,
        WetDryDp.STAND_LOCK_AUTO_RUN,
        WetDryDp.SILENT_MODE,
        WetDryDp.SILENT_MODE_START_TIME,
        WetDryDp.SILENT_MODE_END_TIME,
        WetDryDp.SET_CLEANSER_AMOUNT,
        WetDryDp.LIGHT_SET,
        WetDryDp.CLEAN_ASSIST_POWER_SET,
    }
)


@dataclass(frozen=True)
class Period:
    """The hours in which the screen turns off, and whether it does."""

    on: bool
    # Minutes of the day, 0-1439; it may go over midnight.
    start: int
    end: int


type Value = int | Period


@dataclass(frozen=True)
class DockState:
    """What the rules need to know of the vacuum, all as it last told."""

    features: WetDryFeatures
    # ``None`` when it is not of now.
    phase: Phase | None
    values: Mapping[WetDryDp, int]
    # The battery level has risen since ``BATTERY_THRESHOLD`` came.
    battery_rose: bool
    # The data points told since the last gap and since our last command with them;
    # the others of ``values`` may be old.
    told: frozenset[WetDryDp] = frozenset()


@dataclass(frozen=True)
class Request:
    """What the user asked for."""

    action: Action
    # Of ``set_program``, ``set_cleaning`` and ``set_setting``: the setting, its new
    # value and the one that the user saw. An intensity is 1 standard, 2 deep or 3
    # smart, as in ``intensity_of``; a suction or a water that is none of the choices
    # was seen as ``None``.
    setting: Setting | CleaningSetting | SettingKey | None = None
    value: Value | None = None
    seen: Value | None = None
    # Of ``reset_part``.
    part: Literal["filter", "brush"] | None = None
    # Of ``set_cleaning``: the code of the cleaning mode that the user saw.
    mode: int | None = None


@dataclass(frozen=True)
class Command:
    """One message, and what the vacuum has to tell for it to count as done.

    It has either ``phases`` or an ``echo``; ``confirmed`` judges both.
    """

    # In the order of the message.
    sends: Mapping[WetDryDp, int]
    # The phases in which this very message may go: one that still waits for the
    # connection as the vacuum leaves them must not go any more.
    during: frozenset[Phase]
    # Reaching one of them confirms. None is the phase that the request needed, so one
    # held from before the send never does.
    phases: frozenset[Phase]
    # Confirmed when at least one of these data points came after the send, and all are
    # as asked. ``None``: any value, but it must be this very data point that
    # came after the send.
    echo: Mapping[WetDryDp, int | None]
    # The dock still collects dirty water for a moment after it was confirmed.
    settles: bool
    # Those of ``echo`` that have to come after the send: a held value would prove
    # nothing, as it was another one or may be old.
    must_come: frozenset[WetDryDp] = frozenset()
    # It goes only while the vacuum is in this cleaning mode; ``None``: in any.
    mode: int | None = None


@dataclass(frozen=True)
class Cleaning:
    """What can be chosen in the cleaning mode that is on, as last told."""

    mode: CleanMode
    # ``None``: not known, or none of the choices; ``editable`` tells them apart.
    suction: int | None
    suction_choices: tuple[int, ...]
    # No choices in the sponge mode.
    water: int | None
    water_choices: tuple[int, ...]
    # What may be changed in what the vacuum does now, by what is held: ``build`` still
    # refuses it when the mode was not told since the last gap.
    editable: tuple[CleaningSetting, ...]


@dataclass(frozen=True)
class SettingState:
    """A setting of what the vacuum does by itself, as last told."""

    key: SettingKey
    # A code that is none of the choices is given as it is.
    value: Value | None
    # ``None``: a level (the volume, 0-100) or hours (the screen).
    choices: tuple[int, ...] | None
    # A value is held, for the hours all three and as we understand them. It may be
    # from before a gap; ``build`` then refuses a change of the hours.
    known: bool


class CommandRefused(Exception):
    """The request may not go; nothing is sent."""

    def __init__(self, reason: Refusal, needs: int | None = None) -> None:
        super().__init__(reason)
        self.reason: Final = reason
        # The battery level that the start needs, with ``battery``.
        self.needs: Final = needs


# ``WetDryDp.START``.
_STOP: Final = 0
_START: Final = 1
_PAUSE: Final = 2
# ``WetDryDp.WARM_LEVEL`` of every start of a drying, whatever its mode.
_WARM_LEVEL: Final = 1
# ``WetDryDp.MESH_RESET`` and ``BRUSH_RESET``.
_RESET: Final = 1

_SELF_CLEAN: Final = frozenset({Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED})
# A phase that we do not know confirms nothing.
_KNOWN: Final = frozenset(Phase) - {Phase.UNKNOWN}


@dataclass(frozen=True)
class _Step:
    """An action that starts, pauses, resumes or stops the work of the dock."""

    # The phases in which it goes.
    during: frozenset[Phase]
    sends: tuple[tuple[WetDryDp, int], ...]
    # The phases that confirm it.
    until: frozenset[Phase]
    settles: bool = False
    # Only on a model whose self-clean can be paused.
    pausing: bool = False


# In the order of the buttons.
_STEPS: Final[Mapping[Action, _Step]] = MappingProxyType(
    {
        # The held intensity goes before it (``_sends``).
        "start_self_clean": _Step(
            during=frozenset({Phase.DOCKED}),
            sends=((WetDryDp.START, _START),),
            until=frozenset({Phase.SELF_CLEANING}),
        ),
        "start_drying": _Step(
            during=frozenset({Phase.DOCKED}),
            sends=((WetDryDp.WARM_LEVEL, _WARM_LEVEL), (WetDryDp.START, _START)),
            until=frozenset({Phase.DRYING}),
        ),
        "pause_self_clean": _Step(
            during=frozenset({Phase.SELF_CLEANING}),
            sends=((WetDryDp.START, _PAUSE),),
            until=frozenset({Phase.SELF_CLEAN_PAUSED}),
            settles=True,
            pausing=True,
        ),
        "resume_self_clean": _Step(
            during=frozenset({Phase.SELF_CLEAN_PAUSED}),
            sends=((WetDryDp.START, _START),),
            until=frozenset({Phase.SELF_CLEANING}),
            pausing=True,
        ),
        "stop_self_clean": _Step(
            during=_SELF_CLEAN,
            sends=((WetDryDp.START, _STOP),),
            until=_KNOWN - _SELF_CLEAN,
            settles=True,
        ),
        "stop_drying": _Step(
            during=frozenset({Phase.DRYING}),
            sends=((WetDryDp.START, _STOP),),
            until=_KNOWN - {Phase.DRYING},
        ),
    }
)

_PROGRAM_PHASES: Final = _SELF_CLEAN | {Phase.DOCKED}
_PARTS: Final[Mapping[Literal["filter", "brush"], WetDryDp]] = MappingProxyType(
    {"filter": WetDryDp.MESH_RESET, "brush": WetDryDp.BRUSH_RESET}
)

# The intensities of ``intensity_of``. The level, which the vacuum keeps in two data
# points, is standard or deep; smart is standard with a flag of its own.
_STANDARD: Final = 1
_DEEP: Final = 2
_SMART: Final = 3
_LEVELS: Final = frozenset({_STANDARD, _DEEP})
# ``WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET``.
_STEAM: Final = 4
# A drying with a code up to this one is fast, for the battery limits.
_FAST_DRYING_MAX: Final = 15
# ``WetDryDp.AUTO_DRY``.
_ON_OFF: Final[Mapping[int, bool]] = MappingProxyType({0: False, 1: True})
# The bits of ``WetDryDp.FEATURE_INFO``: a change of the water or the intensity during
# a self-clean is for the next one, and ``BATTERY_THRESHOLD`` says what may start.
_NEXT_TIME_BIT: Final = 6
_BATTERY_THRESHOLD_BIT: Final = 10
# With this bit ``STAND_LOCK_AUTO_RUN`` is another setting than the start when unlocked.
_OTHER_UNLOCK_BIT: Final = 3
# The bits of ``WetDryDp.BATTERY_THRESHOLD``.
_ALLOWS: Final[Mapping[Action, int]] = MappingProxyType(
    {"start_self_clean": 1, "start_drying": 2}
)

_CLEANING_PHASES: Final = frozenset({Phase.DOCKED, Phase.OFF_DOCK})
# What can be chosen in each mode; the other modes are fixed.
_ADJUSTS: Final[Mapping[CleanMode, tuple[CleaningSetting, ...]]] = MappingProxyType(
    {CleanMode.AUTO: ("suction", "water"), CleanMode.SPONGE: ("suction",)}
)
# The suctions, each with the value that goes with it on a model that pairs them.
_SUCTIONS: Final[Mapping[int, int]] = MappingProxyType({2: 1, 3: 2, 4: 2})
_WATERS: Final = (2, 3, 4)
_CLEANING_CHOICES: Final[Mapping[CleaningSetting, tuple[int, ...]]] = MappingProxyType(
    {"suction": tuple(_SUCTIONS), "water": _WATERS}
)
_VOLUMES: Final = range(101)
_DAY_MINUTES: Final = range(24 * 60)


def build(state: DockState, request: Request) -> Command:
    """The one message of a request, or ``CommandRefused`` with the first reason.

    In this order: what the model does not offer, the phase, a setting that is not the
    one the user saw, a change that would end the self-clean, the battery. A request of
    the card has its right and, for the program, the value that the user saw judged
    before this (``websocket_wet_dry.py``). The order of ``set_cleaning`` and
    ``set_setting`` is theirs (``_cleaning``, ``_own_setting``).
    """
    if state.features.basic:
        raise CommandRefused("not_offered")
    if request.action == "set_program":
        return _program(state, request)
    if request.action == "reset_part":
        return _reset(state, request)
    if request.action == "set_cleaning":
        return _cleaning(state, request)
    if request.action == "set_setting":
        return _own_setting(state, request)
    step = _STEPS[request.action]
    if not _is_offered(state.features, step):
        raise CommandRefused("not_offered")
    _check_phase(state, step.during)
    if (block := battery_block(state, request.action)) is not None:
        raise CommandRefused(*block)
    return Command(
        sends=MappingProxyType(_sends(state, request.action, step)),
        during=step.during,
        phases=step.until,
        echo=MappingProxyType({}),
        settles=step.settles,
    )


def confirmed(
    command: Command,
    phase: Phase | None,
    values: Mapping[WetDryDp, int],
    came: Collection[WetDryDp],
) -> bool:
    """Whether the vacuum has told that it did what ``command`` asks.

    ``phase`` and ``values`` are as last told, ``came`` the data points received since
    the send. An action is judged by its phase alone: that ``START`` came back proves
    nothing. A setting may leave out what did not change, so one data point of ``echo``
    is enough when the held values are as asked. ``SELF_CLEAN_LEVEL`` is not one, as a
    late one may be of another request. What had to change has to come all the same
    (``must_come``), but not for an intensity. One known limit: when the held values are
    as asked already, any of ``echo`` that came for another reason confirms it.
    """
    if command.phases:
        return phase in command.phases
    return (
        any(dp in came for dp in command.echo)
        and command.must_come.issubset(came)
        and all(
            dp in came if wanted is None else values.get(dp) == wanted
            for dp, wanted in command.echo.items()
        )
    )


def battery_block(
    state: DockState, action: Action
) -> tuple[Refusal, int | None] | None:
    """Why the battery holds a start back; ``None`` when it does not.

    With ``battery`` comes the level that the start needs. Only the starts ask, and a
    drying only on a model that the app checks for one.
    """
    bit = _ALLOWS.get(action)
    limits = state.features.battery
    if bit is None or (
        limits is not None
        and action == "start_drying"
        and limits.for_drying(fast=None) == 0
    ):
        return None
    level = state.values.get(WetDryDp.POWER)
    info = state.values.get(WetDryDp.FEATURE_INFO)
    says_itself = has_feature(info, _BATTERY_THRESHOLD_BIT)
    allowed = state.values.get(WetDryDp.BATTERY_THRESHOLD)
    if limits is None or level is None or (says_itself and allowed is None):
        return "battery_unknown", None
    if says_itself and allowed is not None:
        if allowed & bit:
            return None
        # Nobody asks for it again, so an old no would hold the start back for good.
        if not state.battery_rose:
            return "battery_vacuum", None
    limit = _battery_limit(limits, action, state.values)
    return ("battery", limit) if level < limit else None


def _battery_limit(
    limits: BatteryLimits, action: Action, values: Mapping[WetDryDp, int]
) -> int:
    """The level that a start needs; what is not known counts as the highest."""
    code = values.get(WetDryDp.SILENT_DRY_DURATION)
    fast = None if code is None else code <= _FAST_DRYING_MAX
    if action == "start_drying":
        return limits.for_drying(fast=fast)
    temperature = values.get(WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET)
    return limits.for_self_clean(
        auto_dry=_ON_OFF.get(values.get(WetDryDp.AUTO_DRY, -1)),
        steam=None if temperature is None else temperature == _STEAM,
        fast=fast,
    )


def program_choices(state: DockState) -> dict[Setting, tuple[int, ...]]:
    """The values of each setting of the dock; one without a choice is left out."""
    features = state.features
    choices: dict[Setting, tuple[int, ...]] = {
        "temperature": features.temperatures,
        "intensity": features.intensities,
        "drying": drying_choices(
            features,
            dock_type=state.values.get(WetDryDp.DOCK_TYPE),
            feature_info=state.values.get(WetDryDp.FEATURE_INFO),
        ),
    }
    return {setting: values for setting, values in choices.items() if values}


def buttons(state: DockState) -> tuple[Action, ...]:
    """The actions that fit what the dock does now, also when the battery is low."""
    if state.features.basic:
        return ()
    return tuple(
        action
        for action, step in _STEPS.items()
        if state.phase in step.during and _is_offered(state.features, step)
    )


def editable_settings(state: DockState) -> tuple[Setting, ...]:
    """The settings of the dock that may be changed in what it does now."""
    return tuple(
        setting
        for setting in program_choices(state)
        if state.phase in _program_phases(state, setting)
    )


def is_for_next_time(state: DockState) -> bool:
    """Whether a change of the program does nothing for the self-clean that runs."""
    return state.phase in _SELF_CLEAN


def can_reset(state: DockState) -> bool:
    """Whether the counter of a part may be reset."""
    return not state.features.basic and state.phase in _KNOWN


def can_set(state: DockState) -> bool:
    """Whether the settings may be changed now; ``settings`` says which are known."""
    return not state.features.basic and state.phase in _KNOWN


def cleaning(state: DockState) -> Cleaning | None:
    """The suction and the water of the mode that is on; ``None`` when it has none."""
    if (mode := _adjusted_mode(state)) is None:
        return None
    adjusts = _ADJUSTS[mode]
    return Cleaning(
        mode=mode,
        suction=_held_level(state, mode, "suction"),
        suction_choices=_CLEANING_CHOICES["suction"],
        water=_held_level(state, mode, "water") if "water" in adjusts else None,
        water_choices=_CLEANING_CHOICES["water"] if "water" in adjusts else (),
        editable=tuple(
            setting
            for setting in adjusts
            if state.phase in _CLEANING_PHASES and _is_level_held(state, mode, setting)
        ),
    )


def settings(state: DockState) -> tuple[SettingState, ...]:
    """The settings that the model has, whatever the vacuum does now."""
    return tuple(_setting_state(state, key) for key in _setting_keys(state))


def held_setting(state: DockState, setting: Setting) -> int | None:
    """The value of a setting of the dock as last told."""
    if setting == "intensity":
        return intensity_of(state.values)
    if setting == "temperature":
        return state.values.get(WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET)
    return state.values.get(WetDryDp.SILENT_DRY_DURATION)


def _asked[S](offered: Iterable[S], request: Request) -> S:
    """The setting of the request, when it is one of these."""
    for setting in offered:
        if setting == request.setting:
            return setting
    raise CommandRefused("not_offered")


def _number_of(request: Request, choices: Collection[int]) -> int:
    """The new value of the request, when it is one of these."""
    value = request.value
    # A true would pass for a 1.
    if type(value) is not int or value not in choices:
        raise CommandRefused("not_offered")
    return value


def _is_offered(features: WetDryFeatures, step: _Step) -> bool:
    return features.pause or not step.pausing


def _check_phase(state: DockState, phases: frozenset[Phase]) -> None:
    if state.phase not in phases:
        raise CommandRefused("state_changed")


def _sends(state: DockState, action: Action, step: _Step) -> dict[WetDryDp, int]:
    """The message of a step; a self-clean goes with the intensity that is set."""
    sends: dict[WetDryDp, int] = {}
    if action == "start_self_clean":
        level = state.values.get(WetDryDp.AUTO_SELF_CLEAN_SET_MODE)
        # One that we do not know is left out: the vacuum then takes its own.
        if level in _LEVELS:
            sends[WetDryDp.SELF_CLEAN_LEVEL] = level
    sends.update(step.sends)
    return sends


def _program(state: DockState, request: Request) -> Command:
    """The change of one setting of the dock."""
    choices = program_choices(state)
    setting = _asked(choices, request)
    value = _number_of(request, choices[setting])
    _check_phase(state, _PROGRAM_PHASES)
    if request.seen != held_setting(state, setting):
        raise CommandRefused("settings_changed")
    during = _program_phases(state, setting)
    if state.phase not in during:
        raise CommandRefused("next_time_only")
    if setting == "temperature":
        return _setting(during, {WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET: value})
    if setting == "drying":
        return _setting(during, {WetDryDp.SILENT_DRY_DURATION: value})
    level = _DEEP if value == _DEEP else _STANDARD
    echo = {WetDryDp.AUTO_SELF_CLEAN_SET_MODE: level}
    if _SMART in state.features.intensities:
        echo[WetDryDp.AUTO_SMART_SELF_CLEAN_SET] = int(value == _SMART)
    # The level of a run (``SELF_CLEAN_LEVEL``) is sent, but not judged.
    return _setting(during, {WetDryDp.SELF_CLEAN_LEVEL: level, **echo}, echo)


def _program_phases(state: DockState, setting: Setting) -> frozenset[Phase]:
    """The phases in which a setting may be changed without ending a self-clean."""
    if setting == "drying" or has_feature(
        state.values.get(WetDryDp.FEATURE_INFO), _NEXT_TIME_BIT
    ):
        return _PROGRAM_PHASES
    return _PROGRAM_PHASES - _SELF_CLEAN


def _setting(
    during: frozenset[Phase],
    sends: Mapping[WetDryDp, int],
    echo: Mapping[WetDryDp, int] | None = None,
) -> Command:
    """A message whose values the vacuum has to tell back; ``echo``: only these."""
    return Command(
        sends=MappingProxyType(dict(sends)),
        during=during,
        phases=frozenset(),
        echo=MappingProxyType(dict(sends if echo is None else echo)),
        settles=False,
    )


def _reset(state: DockState, request: Request) -> Command:
    """The reset of the counter of a part; it does not matter what the vacuum does."""
    if request.part is None:
        raise CommandRefused("not_offered")
    _check_phase(state, _KNOWN)
    dp = _PARTS[request.part]
    return Command(
        sends=MappingProxyType({dp: _RESET}),
        during=_KNOWN,
        phases=frozenset(),
        echo=MappingProxyType({dp: None}),
        settles=False,
    )


def _change(
    state: DockState,
    during: frozenset[Phase],
    sends: Mapping[WetDryDp, int],
    mode: int | None = None,
) -> Command:
    """A message of which all that has to change must come back."""
    return replace(
        _setting(during, sends),
        must_come=frozenset(
            dp
            for dp, wanted in sends.items()
            if dp not in state.told or state.values.get(dp) != wanted
        ),
        mode=mode,
    )


def _adjusted_mode(state: DockState) -> CleanMode | None:
    """The mode that is on, when something can be chosen in it."""
    if not state.features.adjustable:
        return None
    code = state.values.get(WetDryDp.CLEAN_MODE)
    return next((mode for mode in _ADJUSTS if mode == code), None)


def _level_sends(
    features: WetDryFeatures, mode: CleanMode, setting: CleaningSetting, level: int
) -> dict[WetDryDp, int]:
    """The message of a suction or a water in this mode."""
    if setting == "water":
        return {WetDryDp.WATER_LEVEL: level}
    sends = {suction_of(mode): level}
    if features.paired_suction:
        brush = (
            WetDryDp.WATER_MODE_BRUSH_SPEED
            if mode is CleanMode.SPONGE
            else WetDryDp.BRUSH_SPEED
        )
        sends[brush] = _SUCTIONS[level]
    return sends


def _is_level_held(state: DockState, mode: CleanMode, setting: CleaningSetting) -> bool:
    """Whether the vacuum has told it, for a pair both values."""
    level = _CLEANING_CHOICES[setting][0]
    points = _level_sends(state.features, mode, setting, level)
    return points.keys() <= state.values.keys()


def _held_level(
    state: DockState, mode: CleanMode, setting: CleaningSetting
) -> int | None:
    """The choice that is held; ``None`` when it is none of them or not known."""
    for level in _CLEANING_CHOICES[setting]:
        sends = _level_sends(state.features, mode, setting, level)
        if all(state.values.get(dp) == value for dp, value in sends.items()):
            return level
    return None


def _cleaning(state: DockState, request: Request) -> Command:
    """The change of the suction or the water of the mode that the user saw.

    Refused in this order: a model without it, the phase, a mode that is not known, one
    that the user did not see, what the mode does not offer, a value that is not known,
    one that the user did not see.
    """
    if not state.features.adjustable:
        raise CommandRefused("not_offered")
    _check_phase(state, _CLEANING_PHASES)
    code = state.values.get(WetDryDp.CLEAN_MODE)
    # One from before a gap may be over: this would change what the user did not see.
    if code is None or not _is_new(state, (WetDryDp.CLEAN_MODE,)):
        raise CommandRefused("not_known")
    if request.mode != code:
        raise CommandRefused("settings_changed")
    if (mode := _adjusted_mode(state)) is None:
        raise CommandRefused("not_offered")
    setting = _asked(_ADJUSTS[mode], request)
    level = _number_of(request, _CLEANING_CHOICES[setting])
    if not _is_level_held(state, mode, setting):
        raise CommandRefused("not_known")
    if request.seen != _held_level(state, mode, setting):
        raise CommandRefused("settings_changed")
    sends = _level_sends(state.features, mode, setting, level)
    return _change(state, _CLEANING_PHASES, sends, mode=code)


def _setting_keys(state: DockState) -> tuple[SettingKey, ...]:
    """The settings of the model, by our table: an answer of the vacuum proves none."""
    other = has_feature(state.values.get(WetDryDp.FEATURE_INFO), _OTHER_UNLOCK_BIT)
    return tuple(
        key
        for key in state.features.settings
        if key != "start_unlocked" or other is False
    )


def _setting_state(state: DockState, key: SettingKey) -> SettingState:
    value: Value | None
    if key == "screen_off":
        value = _held_period(state)
    else:
        value = state.values.get(SETTING_POINTS[key][0])
    return SettingState(
        key, value, state.features.settings[key], known=value is not None
    )


def _is_new(state: DockState, points: Iterable[WetDryDp]) -> bool:
    """Whether these were told since the last gap and our last command with them.

    A message may hold a value that the user did not choose, or go by one, only when it
    is so: an old one could undo what was changed meanwhile, or be for another mode.
    """
    return state.told.issuperset(points)


def _held_period(state: DockState) -> Period | None:
    """The hours of the screen; ``None`` when one of the three is not known."""
    on, start, end = (state.values.get(dp) for dp in SETTING_POINTS["screen_off"])
    switch = None if on is None else _ON_OFF.get(on)
    if (
        switch is None
        or start is None
        or end is None
        or start not in _DAY_MINUTES
        or end not in _DAY_MINUTES
    ):
        return None
    return Period(on=switch, start=start, end=end)


def _own_setting(state: DockState, request: Request) -> Command:
    """The change of one setting of what the vacuum does by itself.

    Refused in this order: a setting that the model lacks, the phase, a value that is
    not known, a new value that is not offered, one that the user did not see. Last,
    switching the screen's hours off with other hours than those held.
    """
    key = _asked(_setting_keys(state), request)
    _check_phase(state, _KNOWN)
    held = _setting_state(state, key)
    if not held.known or (
        key == "screen_off" and not _is_new(state, SETTING_POINTS[key])
    ):
        raise CommandRefused("not_known")
    if key == "screen_off":
        values = _period_values(request.value)
    else:
        choices = _VOLUMES if held.choices is None else held.choices
        values = (_number_of(request, choices),)
    if request.seen != held.value:
        raise CommandRefused("settings_changed")
    sends = dict(zip(SETTING_POINTS[key], values, strict=True))
    # Switching the screen's hours off changes nothing else.
    if sends.get(WetDryDp.SILENT_MODE) == 0 and any(
        state.values[dp] != value
        for dp, value in sends.items()
        if dp is not WetDryDp.SILENT_MODE
    ):
        raise CommandRefused("not_offered")
    return _change(state, _KNOWN, sends)


def _period_values(value: Value | None) -> tuple[int, ...]:
    """The hours as the message has them, when they are hours that can be set."""
    if (
        not isinstance(value, Period)
        # A true would pass for a 1, and a 1 for a true.
        or type(value.on) is not bool
        or any(
            type(minute) is not int or minute not in _DAY_MINUTES
            for minute in (value.start, value.end)
        )
        or (value.on and value.start == value.end)
    ):
        raise CommandRefused("not_offered")
    return int(value.on), value.start, value.end
