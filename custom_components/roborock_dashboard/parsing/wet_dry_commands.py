"""What a request to the dock of a wet-dry vacuum (Roborock's A01 "Dyad" family)
sends, when it may go and what confirms it, compared with the app plugin.

This is all that is ever written to such a vacuum: ``build`` makes every message, out
of the data points in ``WRITABLE``. An action names the state that it needs
(``stop_self_clean``, not "stop"), so a tap on an old picture is refused instead of
doing another thing. That counts most for the stop, which is the same for the dock and
for a clean of the floor.

Where this differs from python-roborock 7.26.1, whose ``DyadApi`` has ``start_drying``,
``stop_drying``, ``reset_filter`` and ``reset_brush`` with the same data points:

- It has no pause and no self-clean, and its setters take any value; here only what
  the model offers goes.
- It sends ``START`` before ``WARM_LEVEL`` for a drying, the app the other way round,
  and so do we.
- It waits for an answer of the vacuum and takes any for a success. ``Command`` says
  what the vacuum has to tell instead (``confirmed``).

It goes once core ships a python-roborock with these rules. Known limits: only
the water, the intensity (smart and deep) and the start, the pause and the resume of a
self-clean were tried by command, on an F25 Ultra (a194). So the echo of a reset was
never seen.

Pure Python, no Home Assistant; nothing here sends or logs anything.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Final, Literal

from .wet_dry import Phase, WetDryDp, has_feature
from .wet_dry_models import BatteryLimits, WetDryFeatures, drying_choices
from .wet_dry_sessions import intensity_of

__all__ = [
    "WRITABLE",
    "Action",
    "Command",
    "CommandRefused",
    "DockState",
    "Refusal",
    "Request",
    "Setting",
    "battery_block",
    "build",
    "buttons",
    "can_reset",
    "confirmed",
    "editable_settings",
    "held_setting",
    "is_for_next_time",
    "program_choices",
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
]
type Setting = Literal["temperature", "intensity", "drying"]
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
]

# Every data point that may be written. A start, a stop and a pause are ``START``.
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
    }
)


@dataclass(frozen=True)
class DockState:
    """What the rules need to know of the vacuum, all as it last told."""

    features: WetDryFeatures
    # ``None`` when it is not of now.
    phase: Phase | None
    values: Mapping[WetDryDp, int]
    # The battery level has risen since ``START_ALLOWED`` came.
    battery_rose: bool


@dataclass(frozen=True)
class Request:
    """What the user asked for."""

    action: Action
    # Of ``set_program``: the setting, its new value and the one that the user saw.
    # An intensity is 1 standard, 2 deep or 3 smart, as in ``intensity_of``.
    setting: Setting | None = None
    value: int | None = None
    seen: int | None = None
    # Of ``reset_part``.
    part: Literal["filter", "brush"] | None = None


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
# a self-clean is for the next one, and ``START_ALLOWED`` says what may start.
_NEXT_TIME_BIT: Final = 6
_START_ALLOWED_BIT: Final = 10
# The bits of ``WetDryDp.START_ALLOWED``.
_ALLOWS: Final[Mapping[Action, int]] = MappingProxyType(
    {"start_self_clean": 1, "start_drying": 2}
)


def build(state: DockState, request: Request) -> Command:
    """The one message of a request, or ``CommandRefused`` with the first reason.

    In this order: what the model does not offer, the phase, a setting that is not the
    one the user saw, a change that would end the self-clean, the battery. A request of
    the card has its right and the setting that the user saw judged before this
    (``websocket_wet_dry.py``).
    """
    if state.features.basic:
        raise CommandRefused("not_offered")
    if request.action == "set_program":
        return _program(state, request)
    if request.action == "reset_part":
        return _reset(state, request)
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
    late one may be of another request. One known limit: when the held values are as
    asked already, any of ``echo`` that came for another reason confirms an intensity.
    """
    if command.phases:
        return phase in command.phases
    return any(dp in came for dp in command.echo) and all(
        dp in came if wanted is None else values.get(dp) == wanted
        for dp, wanted in command.echo.items()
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
    says_itself = has_feature(info, _START_ALLOWED_BIT)
    allowed = state.values.get(WetDryDp.START_ALLOWED)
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


def held_setting(state: DockState, setting: Setting) -> int | None:
    """The value of a setting of the dock as last told."""
    if setting == "intensity":
        return intensity_of(state.values)
    if setting == "temperature":
        return state.values.get(WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET)
    return state.values.get(WetDryDp.SILENT_DRY_DURATION)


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
    setting, value = request.setting, request.value
    if (
        setting is None
        # A true would pass for a 1.
        or type(value) is not int
        or value not in program_choices(state).get(setting, ())
    ):
        raise CommandRefused("not_offered")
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
