"""The cleaning settings of a V1 vacuum, as the Roborock app offers them.

Names, signatures and codes follow python-roborock (Apache-2.0), PRs 1055 and
1064; implemented independently from the app's setting rules.

Pure Python, no Home Assistant. Two parts:

- The public API that python-roborock gets with its pull requests 1055 and
  1064 (not yet in the release core ships): the same names, arguments, enums
  and codes, and the same behaviour. Only two names differ: the library's
  ``RoborockUnsupportedFeature`` is ``CleanModeUnsupported`` here, and the
  library's ``DeviceFeatures`` is ``CleanModeFeatures``, which holds only the
  features these rules read, under the library's names. Once core ships a
  python-roborock with them, this part goes and its callers import the library.
- Below it, the app's rules that the library does not model: vac then mop (the
  robot's ``seq_type``), the passes, what a mode button writes, and the settings
  the card shows. Those are ours and stay.

Compared with the app plugin. Nothing here sends or logs anything.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Final, Literal, TypeVar, cast

from roborock import CleaningMode, CleanRoutes, VacuumModes, WaterModes
from roborock.data.code_mappings import (
    SHORT_MODEL_TO_ENUM,
    RoborockModeEnum,
    RoborockProductNickname,
)
from roborock.roborock_typing import RoborockCommand

__all__ = [
    "APP_MODE_ORDER",
    "CUSTOM_MODE_UNSUPPORTED_MODELS",
    "SEQUENCE_COMMAND",
    "SEQ_TYPE_CLEAN_THEN_MOP",
    "SOFT_CLEAN_MODE_MODELS",
    "VAC_THEN_MOP",
    "AppMode",
    "CleanModeFeatures",
    "CleanModeUnsupported",
    "CleanRoutes",
    "CleanStatus",
    "CleaningMode",
    "CleaningSetting",
    "CleaningSettings",
    "MotorModeCommand",
    "SettingKey",
    "SettingRow",
    "VacuumModes",
    "WaterModes",
    "get_adjustable_settings",
    "get_app_mode",
    "get_app_modes",
    "get_clean_modes",
    "get_clean_routes",
    "get_cleaning_mode_codes",
    "get_cleaning_mode_options",
    "get_cleaning_settings",
    "get_current_cleaning_mode",
    "get_display_options",
    "get_fan_speed_name",
    "get_mode_button_codes",
    "get_mode_button_commands",
    "get_mode_options",
    "get_mop_only_vacuum_mode",
    "get_mop_route_name",
    "get_motor_mode_commands",
    "get_reported_special_mode",
    "get_setting_change_codes",
    "get_setting_options",
    "get_supported_settings",
    "get_water_mode_name",
    "get_water_modes",
    "has_smart_plan_code",
    "has_vac_then_mop",
    "is_mode_customized",
    "is_smart_mode_set",
    "is_unresolvable_water_level",
    "parse_clean_status",
    "product_nickname",
    "smart_plan_code",
]


class CleanModeUnsupported(Exception):
    """A mode or a value the model does not offer; nothing is sent.

    The library's ``RoborockUnsupportedFeature``.
    """


@dataclass(frozen=True)
class CleanModeFeatures:
    """The features of a model that its cleaning settings depend on.

    The fields of the library's ``DeviceFeatures`` that these rules read, under
    the same names, so that the library's object fits where this one goes.
    ``is_set_clean_motor_mode_supported`` (robot feature 118) is new in the
    library's pull request 1064. The last two are read only by our own rules.
    """

    is_support_water_mode: bool = False
    is_pure_clean_mop_supported: bool = False
    is_shake_mop_set_supported: bool = False
    is_set_clean_motor_mode_supported: bool = False
    is_clean_route_setting_supported: bool = False
    is_clean_route_fast_mode_supported: bool = False
    is_clean_efficiency_supported: bool = False
    is_careful_slow_mop_supported: bool = False
    is_corner_clean_mode_supported: bool = False
    is_clean_route_deep_slow_plus_supported: bool = False
    is_smart_clean_mode_set_supported: bool = False
    is_custom_mode_supported: bool = False
    is_soft_clean_mode_supported: bool = False
    is_max_plus_mode_supported: bool = False
    is_none_pure_clean_mop_with_max_plus: bool = False
    is_mop_shake_module_supported: bool = False
    is_custom_water_box_distance_supported: bool = False
    is_mop_shake_water_max_supported: bool = False
    is_water_slide_mode_supported: bool = False
    is_clean_count_setting_supported: bool = False
    is_clean_then_mop_mode_supported: bool = False


# The library's API, from here to "Ours" below: its names, signatures and
# codes, written from the app's setting rules.

_SLIDE_CODES: Final = range(221, 251)
# The water slider of the app (positions 1-30, sent as 220 + position) shown in
# named bands, each up to its last code.
_SLIDE_BANDS: Final[tuple[tuple[int, WaterModes], ...]] = (
    (223, WaterModes.PURE_WATER_FLOW_START),
    (227, WaterModes.PURE_WATER_FLOW_SMALL),
    (232, WaterModes.PURE_WATER_FLOW_GENTLE),
    (237, WaterModes.PURE_WATER_FLOW_MIDDLE),
    (242, WaterModes.PURE_WATER_FLOW_LARGE),
    (247, WaterModes.PURE_WATER_SUPER_BEGIN),
    (250, WaterModes.PURE_WATER_FLOW_END),
)
_SHORT_ROUTES: Final = frozenset({CleanRoutes.STANDARD.code, CleanRoutes.FAST.code})
_BALANCED: Final = VacuumModes.BALANCED.code
_STANDARD_ROUTE: Final = CleanRoutes.STANDARD.code

ModeEnumT = TypeVar("ModeEnumT", bound=RoborockModeEnum)


class CleaningSetting(StrEnum):
    """A cleaning setting that can be changed apart from the high-level mode."""

    FAN_SPEED = "fan_speed"
    WATER_MODE = "water_mode"
    MOP_ROUTE = "mop_route"


# The one value each setting shows in SmartPlan and in custom mode.
_SPECIAL_VALUES: Final[dict[CleaningSetting, dict[CleaningMode, RoborockModeEnum]]] = {
    CleaningSetting.FAN_SPEED: {
        CleaningMode.SMART_MODE: VacuumModes.SMART_MODE,
        CleaningMode.CUSTOM: VacuumModes.CUSTOMIZED,
    },
    CleaningSetting.WATER_MODE: {
        CleaningMode.SMART_MODE: WaterModes.SMART_MODE,
        CleaningMode.CUSTOM: WaterModes.CUSTOMIZED,
    },
    CleaningSetting.MOP_ROUTE: {
        CleaningMode.SMART_MODE: CleanRoutes.SMART_MODE,
        CleaningMode.CUSTOM: CleanRoutes.CUSTOMIZED,
    },
}


def _special_member(setting: CleaningSetting, code: int) -> RoborockModeEnum | None:
    """The SmartPlan or custom value of a setting that has this code."""
    return next((m for m in _SPECIAL_VALUES[setting].values() if m.code == code), None)


def _route_outside_mopping(features: CleanModeFeatures) -> bool:
    """Whether the route can be chosen in modes other than mopping only."""
    return (
        features.is_clean_route_fast_mode_supported
        and features.is_clean_route_setting_supported
    )


def _sends_route(features: CleanModeFeatures) -> bool:
    """Whether a route is sent with the other values at all."""
    return (
        features.is_clean_route_setting_supported
        and features.is_shake_mop_set_supported
    )


def _full_route_list(mode: CleaningMode | None, features: CleanModeFeatures) -> bool:
    """Whether the mode's tab lists every route of the model (else fast, standard)."""
    return (
        mode == CleaningMode.MOP
        or not features.is_pure_clean_mop_supported
        or features.is_none_pure_clean_mop_with_max_plus
        or features.is_clean_efficiency_supported
    )


def _max_plus_offered(mode: CleaningMode | None, features: CleanModeFeatures) -> bool:
    """Whether Max+ (108) is offered in the mode."""
    if mode is None:
        return True
    if features.is_pure_clean_mop_supported:
        return mode == CleaningMode.VACUUM and features.is_max_plus_mode_supported
    return features.is_none_pure_clean_mop_with_max_plus


def get_clean_modes(features: CleanModeFeatures) -> list[VacuumModes]:
    """The suction levels the model offers."""
    extra: list[VacuumModes] = []
    if (
        features.is_max_plus_mode_supported
        or features.is_none_pure_clean_mop_with_max_plus
    ):
        extra.append(VacuumModes.MAX_PLUS)
    if features.is_soft_clean_mode_supported:
        extra.append(VacuumModes.GENTLE)
    base = [VacuumModes.QUIET, VacuumModes.BALANCED, VacuumModes.TURBO, VacuumModes.MAX]
    return base + extra


def get_clean_routes(features: CleanModeFeatures, region: str) -> list[CleanRoutes]:
    """The mop routes the model offers."""
    if not features.is_clean_route_setting_supported:
        return []
    if features.is_none_pure_clean_mop_with_max_plus:
        return [CleanRoutes.FAST, CleanRoutes.STANDARD]
    routes = [CleanRoutes.STANDARD]
    if not features.is_clean_efficiency_supported:
        routes.append(CleanRoutes.DEEP)
    if features.is_careful_slow_mop_supported:
        china = (
            region == "cn"
            and features.is_clean_route_deep_slow_plus_supported
            and not features.is_corner_clean_mode_supported
        )
        routes.append(CleanRoutes.DEEP_PLUS_CN if china else CleanRoutes.DEEP_PLUS)
    if features.is_clean_route_fast_mode_supported:
        routes.append(CleanRoutes.FAST)
    return routes


def get_water_modes(features: CleanModeFeatures) -> list[WaterModes]:
    """The water levels the model offers (on a slider model, its named bands)."""
    if features.is_water_slide_mode_supported:
        return [WaterModes.OFF, *(band for _, band in _SLIDE_BANDS)]
    shake_pad = features.is_mop_shake_module_supported
    levels = (
        (WaterModes.MILD, WaterModes.STANDARD, WaterModes.INTENSE)
        if shake_pad
        else (WaterModes.LOW, WaterModes.MEDIUM, WaterModes.HIGH)
    )
    modes = [WaterModes.OFF, *levels]
    if features.is_custom_water_box_distance_supported:
        modes.append(WaterModes.CUSTOM)
    if shake_pad and features.is_mop_shake_water_max_supported:
        modes.append(WaterModes.EXTREME)
    return modes


def get_adjustable_settings(
    mode: CleaningMode | None, features: CleanModeFeatures
) -> frozenset[CleaningSetting]:
    """The settings that can be changed in a cleaning mode.

    None (an unknown mode): only the suction of a model without a mop.
    SmartPlan and custom: none, they set everything themselves.
    """
    if mode is None:
        if features.is_support_water_mode:
            return frozenset()
        return frozenset({CleaningSetting.FAN_SPEED})
    if mode in (CleaningMode.SMART_MODE, CleaningMode.CUSTOM):
        return frozenset()
    found: set[CleaningSetting] = set()
    if mode != CleaningMode.MOP:
        found.add(CleaningSetting.FAN_SPEED)
    # With a mop-only tab, vacuum only has no water; without it every mode has.
    if features.is_support_water_mode and (
        mode != CleaningMode.VACUUM or not features.is_pure_clean_mop_supported
    ):
        found.add(CleaningSetting.WATER_MODE)
    if features.is_shake_mop_set_supported and (
        mode == CleaningMode.MOP or _route_outside_mopping(features)
    ):
        found.add(CleaningSetting.MOP_ROUTE)
    return frozenset(found)


def get_supported_settings(features: CleanModeFeatures) -> frozenset[CleaningSetting]:
    """The settings the model has in at least one mode."""
    if not features.is_support_water_mode:
        return frozenset({CleaningSetting.FAN_SPEED})
    found = {CleaningSetting.FAN_SPEED, CleaningSetting.WATER_MODE}
    if features.is_shake_mop_set_supported and (
        features.is_pure_clean_mop_supported or _route_outside_mopping(features)
    ):
        found.add(CleaningSetting.MOP_ROUTE)
    return frozenset(found)


def get_mode_options(
    setting: CleaningSetting,
    mode: CleaningMode | None,
    features: CleanModeFeatures,
    options: list[ModeEnumT],
) -> list[ModeEnumT]:
    """The values of a setting offered in a mode, out of the model's ``options``.

    Empty when the setting cannot be changed in the mode. Max+ only where the
    mode offers it, no water off with a mop-only tab, and fast and standard
    only where the tab has the short route list.
    """
    if setting not in get_adjustable_settings(mode, features):
        return []
    if setting == CleaningSetting.FAN_SPEED:
        max_plus = _max_plus_offered(mode, features)
        return [o for o in options if max_plus or o.code != VacuumModes.MAX_PLUS.code]
    if setting == CleaningSetting.WATER_MODE:
        no_off = features.is_pure_clean_mop_supported
        return [o for o in options if not (no_off and o.code == WaterModes.OFF.code)]
    full = _full_route_list(mode, features)
    return [o for o in options if full or o.code in _SHORT_ROUTES]


def get_display_options(
    setting: CleaningSetting,
    mode: CleaningMode | None,
    features: CleanModeFeatures,
    options: list[ModeEnumT],
    current_code: int | None,
) -> list[ModeEnumT]:
    """The values of a setting to show in the current mode.

    SmartPlan and custom show their own value; a setting that can be changed
    its values in the mode; one the mode sets itself only the current value;
    a setting the model lacks nothing.
    """
    if not options or setting not in get_supported_settings(features):
        return []
    if mode is not None and mode in _SPECIAL_VALUES[setting]:
        return [cast(ModeEnumT, _SPECIAL_VALUES[setting][mode])]
    if setting in get_adjustable_settings(mode, features):
        return get_mode_options(setting, mode, features, options)
    if current_code is None:
        return []
    member = _member_for_code(setting, current_code, features, options)
    return [] if member is None else [cast(ModeEnumT, member)]


def _member_for_code(
    setting: CleaningSetting,
    code: int,
    features: CleanModeFeatures,
    options: list[ModeEnumT],
) -> RoborockModeEnum | None:
    """The value a reported code stands for, as the name functions name it."""
    found: RoborockModeEnum | None
    if setting == CleaningSetting.WATER_MODE and features.is_water_slide_mode_supported:
        found = _slide_mode(code)
    else:
        found = next((o for o in options if o.code == code), None)
    if found is None:
        found = _special_member(setting, code)
    if found is None and setting == CleaningSetting.FAN_SPEED:
        found = _fan_105(features) if code == VacuumModes.OFF.code else None
    return found


def _fan_105(features: CleanModeFeatures) -> VacuumModes:
    """Code 105: mopping only on a model with that tab, gentle on the others."""
    return (
        VacuumModes.OFF if features.is_pure_clean_mop_supported else VacuumModes.GENTLE
    )


def get_fan_speed_name(code: int, features: CleanModeFeatures) -> str | None:
    """The name of a suction code, or None."""
    member: RoborockModeEnum | None = next(
        (m for m in get_clean_modes(features) if m.code == code), None
    )
    if member is None:
        member = _special_member(CleaningSetting.FAN_SPEED, code)
    if member is None and code == VacuumModes.OFF.code:
        member = _fan_105(features)
    return None if member is None else member.value


def get_water_mode_name(code: int, features: CleanModeFeatures) -> str | None:
    """The name of a water code (a slider band on a slider model), or None."""
    member: RoborockModeEnum | None
    if features.is_water_slide_mode_supported:
        member = _slide_mode(code)
    else:
        member = next((m for m in get_water_modes(features) if m.code == code), None)
    if member is None:
        member = _special_member(CleaningSetting.WATER_MODE, code)
    return None if member is None else member.display_name


def get_mop_route_name(
    code: int, features: CleanModeFeatures, region: str
) -> str | None:
    """The name of a route code, or None."""
    member: RoborockModeEnum | None = next(
        (r for r in get_clean_routes(features, region) if r.code == code), None
    )
    if member is None:
        member = _special_member(CleaningSetting.MOP_ROUTE, code)
    return None if member is None else member.display_name


def _slide_mode(code: int) -> WaterModes | None:
    """The water value of a code of a slider model: off, smart water or a band."""
    if code == WaterModes.OFF.code:
        return WaterModes.OFF
    if code == WaterModes.SMART_WATER.code:
        return WaterModes.SMART_WATER
    if code not in _SLIDE_CODES:
        return None
    return next(band for last, band in _SLIDE_BANDS if code <= last)


def get_cleaning_mode_options(features: CleanModeFeatures) -> list[CleaningMode]:
    """The high-level modes the model offers; none without a mop."""
    if not features.is_support_water_mode:
        return []
    optional = (
        (CleaningMode.MOP, features.is_pure_clean_mop_supported),
        (CleaningMode.CUSTOM, features.is_custom_mode_supported),
        (CleaningMode.SMART_MODE, features.is_smart_clean_mode_set_supported),
    )
    return [CleaningMode.VACUUM, CleaningMode.VAC_AND_MOP] + [
        mode for mode, offered in optional if offered
    ]


def get_mop_only_vacuum_mode(features: CleanModeFeatures) -> VacuumModes:
    """The suction value of mopping only (105); only on a model with that tab."""
    if not features.is_pure_clean_mop_supported:
        raise CleanModeUnsupported("Mop-only cleaning is not supported")
    return VacuumModes.OFF


def _mode_defaults(
    mode: CleaningMode, features: CleanModeFeatures
) -> tuple[VacuumModes, WaterModes, CleanRoutes]:
    """The suction, water and route a mode is set with when nothing is kept."""
    if mode == CleaningMode.SMART_MODE:
        return VacuumModes.SMART_MODE, WaterModes.SMART_MODE, CleanRoutes.SMART_MODE
    if mode == CleaningMode.CUSTOM:
        return VacuumModes.CUSTOMIZED, WaterModes.CUSTOMIZED, CleanRoutes.CUSTOMIZED
    if mode == CleaningMode.VACUUM:
        return VacuumModes.BALANCED, WaterModes.OFF, CleanRoutes.STANDARD
    # Mopping: the middle of the slider, which does not take 202.
    water = (
        WaterModes.PURE_WATER_FLOW_MIDDLE
        if features.is_water_slide_mode_supported
        else WaterModes.STANDARD
    )
    fan = (
        get_mop_only_vacuum_mode(features)
        if mode == CleaningMode.MOP
        else VacuumModes.BALANCED
    )
    return fan, water, CleanRoutes.STANDARD


type MotorModeCommand = tuple[RoborockCommand, list[int] | list[dict[str, int]]]

# Which mode owns a special route; another mode resets it.
_ROUTE_OWNER: Final = {
    CleanRoutes.SMART_MODE.code: CleaningMode.SMART_MODE,
    CleanRoutes.CUSTOMIZED.code: CleaningMode.CUSTOM,
}


def get_cleaning_mode_codes(
    mode: CleaningMode,
    features: CleanModeFeatures,
    current_mop_mode: int | None,
) -> tuple[int, int, int | None]:
    """The (fan_power, water_box_mode, mop_mode) that switch to a mode.

    The route is the mode's where a route is sent; elsewhere None, unless the
    current route is SmartPlan's or custom's and the mode is another: then
    standard, so that the robot no longer reads as in that mode.
    """
    if mode not in get_cleaning_mode_options(features):
        raise CleanModeUnsupported(f"Cleaning mode {mode.value!r} is not supported")
    fan, water, route = _mode_defaults(mode, features)
    if _sends_route(features):
        return fan.code, water.code, route.code
    owner = _ROUTE_OWNER.get(current_mop_mode) if current_mop_mode is not None else None
    reset = owner is not None and owner != mode
    return fan.code, water.code, _STANDARD_ROUTE if reset else None


def get_motor_mode_commands(
    fan_power: int,
    water_box_mode: int | None,
    mop_mode: int | None,
    features: CleanModeFeatures,
) -> list[MotorModeCommand]:
    """The commands, in order, that set the values on the model.

    Without a mop only the suction; with the shake mop one command with all;
    with robot feature 118 one command for suction and water; otherwise one
    each. A route that is not None goes last, in its own command, where the
    first command does not carry it.
    """
    if water_box_mode is None or not features.is_support_water_mode:
        return [(RoborockCommand.SET_CUSTOM_MODE, [fan_power])]
    pair = {"fan_power": fan_power, "water_box_mode": water_box_mode}
    if features.is_shake_mop_set_supported:
        route = {} if mop_mode is None else {"mop_mode": mop_mode}
        return [(RoborockCommand.SET_CLEAN_MOTOR_MODE, [pair | route])]
    commands: list[MotorModeCommand] = (
        [(RoborockCommand.SET_CLEAN_MOTOR_MODE, [pair])]
        if features.is_set_clean_motor_mode_supported
        else [
            (RoborockCommand.SET_CUSTOM_MODE, [fan_power]),
            (RoborockCommand.SET_WATER_BOX_CUSTOM_MODE, [water_box_mode]),
        ]
    )
    if mop_mode is not None:
        commands.append((RoborockCommand.SET_MOP_MODE, [mop_mode]))
    return commands


def _all_options(
    setting: CleaningSetting, features: CleanModeFeatures, region: str
) -> list[RoborockModeEnum]:
    """Every value of a setting the model has."""
    found: list[RoborockModeEnum]
    if setting == CleaningSetting.FAN_SPEED:
        found = list(get_clean_modes(features))
    elif setting == CleaningSetting.WATER_MODE:
        found = list(get_water_modes(features))
    else:
        found = list(get_clean_routes(features, region))
    return found


def _offered_codes(
    setting: CleaningSetting,
    mode: CleaningMode | None,
    features: CleanModeFeatures,
    region: str,
) -> set[int]:
    """The codes of a setting offered in a mode."""
    options = _all_options(setting, features, region)
    return {o.code for o in get_mode_options(setting, mode, features, options)}


def _tab_routes(
    mode: CleaningMode | None, features: CleanModeFeatures, region: str
) -> set[int]:
    """The route codes the mode's tab lists, whether it can change them or not."""
    if not _full_route_list(mode, features):
        return set(_SHORT_ROUTES)
    return {r.code for r in get_clean_routes(features, region)}


def get_setting_change_codes(  # noqa: PLR0913 - the library's signature
    setting: CleaningSetting,
    code: int,
    mode: CleaningMode | None,
    features: CleanModeFeatures,
    region: str,
    *,
    fan_power: int,
    water_box_mode: int | None,
    mop_mode: int | None,
) -> tuple[int, int | None, int | None]:
    """The (fan_power, water_box_mode, mop_mode) that change one setting.

    ``CleanModeUnsupported`` unless the setting can be changed in the mode and
    the code is one of its values there (any slider position on a slider
    model). The others keep their codes, except a suction the mode does not
    offer (balanced) and a route its tab does not list (standard); mopping only
    keeps 105. The route is None where none is sent.
    """
    if setting not in get_adjustable_settings(mode, features):
        raise CleanModeUnsupported(
            f"The {setting.value} cannot be changed in the current cleaning mode"
        )
    allowed = _offered_codes(setting, mode, features, region)
    if setting == CleaningSetting.WATER_MODE and features.is_water_slide_mode_supported:
        allowed |= set(_SLIDE_CODES)
    if code not in allowed:
        raise CleanModeUnsupported(
            f"The {setting.value} code {code} is not supported in the current mode"
        )
    fans = _offered_codes(CleaningSetting.FAN_SPEED, mode, features, region)
    fan = _BALANCED if fans and fan_power not in fans else fan_power
    route = mop_mode
    if route is not None and route not in _tab_routes(mode, features, region):
        route = _STANDARD_ROUTE
    water = water_box_mode
    if setting == CleaningSetting.FAN_SPEED:
        fan = code
    elif setting == CleaningSetting.WATER_MODE:
        water = code
    else:
        route = code
    if mode == CleaningMode.MOP:
        fan = get_mop_only_vacuum_mode(features).code
    return fan, water, route if _sends_route(features) else None


def _fan_member(
    value: int | VacuumModes | None, features: CleanModeFeatures
) -> VacuumModes | None:
    if value is None or isinstance(value, VacuumModes):
        return value
    if value == VacuumModes.OFF.code:
        return _fan_105(features)
    return VacuumModes.from_code_optional(value)


def _water_member(
    value: int | WaterModes | None, features: CleanModeFeatures
) -> WaterModes | None:
    if value is None or isinstance(value, WaterModes):
        return value
    if features.is_water_slide_mode_supported and (found := _slide_mode(value)):
        return found
    return WaterModes.from_code_optional(value)


def _route_member(value: int | CleanRoutes | None) -> CleanRoutes | None:
    if value is None or isinstance(value, CleanRoutes):
        return value
    return CleanRoutes.from_code_optional(int(value))


def _special_mode(
    fan: VacuumModes | None, water: WaterModes | None, route: CleanRoutes | None
) -> CleaningMode | None:
    """Custom, then SmartPlan, when any value is theirs."""
    if is_mode_customized(fan, water, route):
        return CleaningMode.CUSTOM
    if is_smart_mode_set(water, fan, route):
        return CleaningMode.SMART_MODE
    return None


def get_current_cleaning_mode(
    clean_mode: int | VacuumModes | None,
    water_mode: int | WaterModes | None,
    mop_mode: int | CleanRoutes | None,
    features: CleanModeFeatures,
) -> CleaningMode | None:
    """The high-level mode of the values; None if unknown or not offered."""
    if not features.is_support_water_mode:
        return None
    fan = _fan_member(clean_mode, features)
    water = _water_member(water_mode, features)
    if fan is None or water is None:
        return None
    mode = _special_mode(fan, water, _route_member(mop_mode))
    if mode is None:
        if water is WaterModes.OFF:
            mode = CleaningMode.VACUUM
        elif fan is VacuumModes.OFF:
            # 105 reads as mopping only only on a model with that tab.
            mode = CleaningMode.MOP
        else:
            mode = CleaningMode.VAC_AND_MOP
    return mode if mode in get_cleaning_mode_options(features) else None


def get_reported_special_mode(
    clean_mode: int | VacuumModes | None,
    water_mode: int | WaterModes | None,
    mop_mode: int | CleanRoutes | None,
    features: CleanModeFeatures,
) -> CleaningMode | None:
    """CUSTOM or SMART_MODE when the robot's values are theirs, whatever the flags.

    A model without a mop reports its suction only.
    """
    fan = _fan_member(clean_mode, features)
    if not features.is_support_water_mode:
        return _special_mode(fan, None, None)
    return _special_mode(
        fan, _water_member(water_mode, features), _route_member(mop_mode)
    )


def is_mode_customized(
    clean_mode: VacuumModes | None,
    water_mode: WaterModes | None,
    mop_mode: CleanRoutes | None,
) -> bool:
    """Whether any value is custom mode's."""
    pairs = (
        (clean_mode, VacuumModes.CUSTOMIZED),
        (water_mode, WaterModes.CUSTOMIZED),
        (mop_mode, CleanRoutes.CUSTOMIZED),
    )
    return any(value is member for value, member in pairs)


def is_smart_mode_set(
    water_mode: WaterModes | None,
    clean_mode: VacuumModes | None,
    mop_mode: CleanRoutes | None,
) -> bool:
    """Whether any value is SmartPlan's."""
    pairs = (
        (water_mode, WaterModes.SMART_MODE),
        (clean_mode, VacuumModes.SMART_MODE),
        (mop_mode, CleanRoutes.SMART_MODE),
    )
    return any(value is member for value, member in pairs)


# The model lists of the library's pull request 1055, which the release core
# ships does not have yet (it lists only Tanos for both): the models without the
# custom mode, and those with the gentle (105) suction.
CUSTOM_MODE_UNSUPPORTED_MODELS: Final = frozenset(
    {
        RoborockProductNickname.TANOS,
        RoborockProductNickname.RUBYPLUS,
        RoborockProductNickname.RUBYSC,
        RoborockProductNickname.RUBYSE,
    }
)
SOFT_CLEAN_MODE_MODELS: Final = frozenset(
    {
        RoborockProductNickname.TANOSV,
        RoborockProductNickname.TANOSE,
        RoborockProductNickname.TANOS,
        RoborockProductNickname.RUBYSC,
        RoborockProductNickname.RUBYSLITE,
        RoborockProductNickname.RUBYSE,
    }
)


def product_nickname(model: str | None) -> RoborockProductNickname | None:
    """The library's nickname of a product model (``roborock.vacuum.a144``).

    ``None`` for a model the library does not list (it would take it for a
    Pearl Plus) or without one.
    """
    if not model:
        return None
    return SHORT_MODEL_TO_ENUM.get(model.rsplit(".", 1)[-1])


# Ours: the app's rules that the library does not model. Vac then mop is no
# ``CleaningMode``: it is the robot's cleaning sequence (``seq_type`` of its
# status, 1), with the settings of vac and mop and one pass.

VAC_THEN_MOP: Final = "vac_then_mop"
# The robot's cleaning sequence "vacuum, then mop", as python-roborock names it
# for a room's settings.
SEQ_TYPE_CLEAN_THEN_MOP: Final = 1
# The command that enters or leaves vac then mop, with the values of the mode.
SEQUENCE_COMMAND: Final = "app_set_clean_sequence_type"

type AppMode = Literal[
    "custom", "smart_mode", "vac_then_mop", "vacuum", "mop", "vac_and_mop"
]
# The modes in the order of the app's tabs: SmartPlan, Vac followed by Mop,
# Vac & Mop, Mop, Vacuum, Customize. The card shows them in this order.
APP_MODE_ORDER: Final[tuple[AppMode, ...]] = (
    "smart_mode",
    "vac_then_mop",
    "vac_and_mop",
    "mop",
    "vacuum",
    "custom",
)
_REGULAR: Final = frozenset({"vac_then_mop", "vacuum", "mop", "vac_and_mop"})

type SettingKey = Literal["fan", "water", "route", "passes"]
SETTING_ORDER: Final[tuple[SettingKey, ...]] = ("fan", "water", "route", "passes")
_SETTINGS: Final[dict[SettingKey, CleaningSetting]] = {
    "fan": CleaningSetting.FAN_SPEED,
    "water": CleaningSetting.WATER_MODE,
    "route": CleaningSetting.MOP_ROUTE,
}
# The passes the app offers: one or two, and one only in vac then mop.
_PASSES: Final = (1, 2)


def _rules_mode(mode: AppMode | None) -> CleaningMode | None:
    """The library's mode whose rules a mode of the app follows."""
    if mode is None:
        return None
    if mode == VAC_THEN_MOP:
        return CleaningMode.VAC_AND_MOP
    return CleaningMode(mode)


def has_smart_plan_code(
    fan: int | None, water: int | None, route: int | None, *, has_water: bool
) -> bool:
    """Whether these codes may be those of SmartPlan.

    One of SmartPlan's for the suction or the water is enough, also beside one of
    custom mode, which ``get_reported_special_mode`` tells first. The route counts only
    where the suction or the water is not known: the robot pushes those two but not the
    route, so beside two others an old route says that SmartPlan was just left.
    ``has_water``: whether the model has a water setting; else the suction decides.
    """
    if fan == VacuumModes.SMART_MODE.code:
        return True
    if has_water and water == WaterModes.SMART_MODE.code:
        return True
    known = fan is not None and (water is not None or not has_water)
    return not known and route == CleanRoutes.SMART_MODE.code


def smart_plan_code(key: str) -> int | None:
    """SmartPlan's code of a setting of the cleaning; ``None`` for the passes."""
    codes = {
        "fan": VacuumModes.SMART_MODE.code,
        "water": WaterModes.SMART_MODE.code,
        "route": CleanRoutes.SMART_MODE.code,
    }
    return codes.get(key)


def has_vac_then_mop(features: CleanModeFeatures) -> bool:
    """Whether the app shows the vac then mop tab for the model.

    The one gate for the cleaning sequence: only then is ``seq_type`` read.
    """
    return features.is_clean_then_mop_mode_supported and features.is_support_water_mode


def get_app_modes(features: CleanModeFeatures) -> list[AppMode]:
    """The modes the app offers the model, in the order of the app's tabs."""
    offered: set[str] = {mode.value for mode in get_cleaning_mode_options(features)}
    if has_vac_then_mop(features):
        offered.add(VAC_THEN_MOP)
    return [mode for mode in APP_MODE_ORDER if mode in offered]


def get_app_mode(
    fan_power: int | None,
    water_box_mode: int | None,
    mop_mode: int | None,
    seq_type: int | None,
    features: CleanModeFeatures,
) -> AppMode | None:
    """The mode the app shows for the robot's values; None when not known.

    As the app decides: custom and SmartPlan by their codes, then vac then mop
    by the cleaning sequence, then the library's classification. On a model
    with vac then mop, an unknown sequence leaves every other mode unknown.
    """
    special = get_reported_special_mode(fan_power, water_box_mode, mop_mode, features)
    if special is not None:
        return special.value
    if has_vac_then_mop(features):
        if seq_type is None:
            return None
        if seq_type == SEQ_TYPE_CLEAN_THEN_MOP:
            return VAC_THEN_MOP
    mode = get_current_cleaning_mode(fan_power, water_box_mode, mop_mode, features)
    return None if mode is None else mode.value


# What the app lists first, where the library lists it last: Fast of the routes, and
# Gentle of the suction levels. The rest keeps the library's order, which is
# the app's (compared with the app plugin).
_APP_FIRST: Final[dict[str, int]] = {
    "route": CleanRoutes.FAST.code,
    "fan": VacuumModes.GENTLE.code,
}


def _in_app_order(key: SettingKey, codes: list[int]) -> list[int]:
    """The codes in the order the app lists them."""
    first = _APP_FIRST.get(key)
    if first is None or first not in codes:
        return codes
    return [first, *(code for code in codes if code != first)]


def get_setting_options(
    key: SettingKey, mode: AppMode | None, features: CleanModeFeatures, region: str
) -> list[int]:
    """The codes (or passes) the app offers for one setting in a mode, in order.

    The library's values of the mode; on a water slide model every position of
    the slider. The custom water flow (207) is left out: the app sets it with a
    button of its own, which is not copied.
    """
    if key == "passes":
        if mode == VAC_THEN_MOP:
            return [1]
        if mode in _REGULAR or (mode is None and not features.is_support_water_mode):
            return list(_PASSES)
        return []
    setting = _SETTINGS[key]
    options = get_mode_options(
        setting,
        _rules_mode(mode),
        features,
        _all_options(setting, features, region),
    )
    codes = [option.code for option in options]
    if setting == CleaningSetting.WATER_MODE:
        codes = [code for code in codes if code != WaterModes.CUSTOM.code]
        if codes and features.is_water_slide_mode_supported:
            codes = [code for code in codes if code not in _SLIDE_CODES]
            codes.extend(_SLIDE_CODES)
    return _in_app_order(key, codes)


# What a mode button takes over from the last values (the card's memory, as the
# app's) or the current ones: a value in a set below gives way to the mode's
# default, as does one the mode does not offer.
_FAN_RESET: Final[dict[str, frozenset[int]]] = {
    "vacuum": frozenset({105, 106, 110}),
    "vac_and_mop": frozenset({105, 106, 108, 110}),
}
_WATER_RESET: Final = frozenset({200, 204, 209})
# The app's levels on a model with the water slider: a mode button carries the
# slider step it stands for.
_SLIDER_OF_LEVEL: Final = {201: 225, 202: 235, 203: 245, 208: 250}
_ROUTE_RESET: Final[dict[str, frozenset[int]]] = {
    "mop": frozenset({302, 306}),
    "vac_and_mop": frozenset({301, 302, 303, 305, 306}),
}


def _kept(
    candidate: int | None, reset: frozenset[int], offered: list[int], default: int
) -> int:
    """The value a mode button writes for one setting."""
    if candidate is None or candidate in reset or candidate not in offered:
        return default
    return candidate


def get_mode_button_codes(
    mode: AppMode,
    features: CleanModeFeatures,
    region: str,
    *,
    current: tuple[int | None, int | None, int | None],
    last: tuple[int | None, int | None, int | None] = (None, None, None),
) -> tuple[int, int, int | None]:
    """The (fan_power, water_box_mode, mop_mode) a mode button of the app writes.

    SmartPlan and custom write their own codes (the library's). The other modes
    take each value from ``last`` (fan, water, route), else from ``current``,
    unless the mode resets it (the app's rules) or does not offer it: then the
    mode's default (102, the model's mopping water, 300). Mopping only writes
    105, vacuum only water 200. The route is None where the library sends none.
    ``CleanModeUnsupported`` for a mode the model does not offer.
    """
    if mode not in get_app_modes(features):
        raise CleanModeUnsupported(f"Cleaning mode {mode!r} is not supported")
    current_route = current[2]
    if mode not in _REGULAR:
        return get_cleaning_mode_codes(CleaningMode(mode), features, current_route)
    rules = cast(CleaningMode, _rules_mode(mode))  # a regular mode has one
    fan_default, water_default, route_default = _mode_defaults(rules, features)
    tab = "vac_and_mop" if mode == VAC_THEN_MOP else mode
    pick = [last[i] if last[i] is not None else current[i] for i in range(3)]
    fan = (
        fan_default.code
        if mode == "mop"
        else _kept(
            pick[0],
            _FAN_RESET[tab],
            get_setting_options("fan", mode, features, region),
            fan_default.code,
        )
    )
    water_pick = pick[1]
    if features.is_water_slide_mode_supported and water_pick is not None:
        water_pick = _SLIDER_OF_LEVEL.get(water_pick, water_pick)
    if mode == "vacuum":
        water = water_default.code
    elif (
        water_pick == WaterModes.CUSTOM.code
        and features.is_custom_water_box_distance_supported
    ):
        # The custom water flow has its own button in the app; a mode keeps it.
        water = water_pick
    else:
        water = _kept(
            water_pick,
            _WATER_RESET,
            get_setting_options("water", mode, features, region),
            water_default.code,
        )
    route: int | None
    if not (
        features.is_clean_route_setting_supported
        and features.is_shake_mop_set_supported
    ):
        route = (
            CleanRoutes.STANDARD.code
            if current_route
            in (CleanRoutes.SMART_MODE.code, CleanRoutes.CUSTOMIZED.code)
            else None
        )
    else:
        # The tab's routes that the model offers: a last route of another model
        # or of a feature this one lacks (fast) gives way to the default.
        model_routes = {route.code for route in get_clean_routes(features, region)}
        route = _kept(
            pick[2],
            _ROUTE_RESET["mop" if mode == "mop" else "vac_and_mop"],
            sorted(_tab_routes(rules, features, region) & model_routes),
            route_default.code,
        )
    return fan, water, route


def get_mode_button_commands(
    mode: AppMode,
    codes: tuple[int, int, int | None],
    seq_type: int | None,
    features: CleanModeFeatures,
) -> list[tuple[str, list[object] | dict[str, object]]]:
    """The commands a mode button of the app sends, in order.

    Entering or leaving vac then mop sends only the sequence command with the
    mode's values (and one pass when entering); any other mode button the
    library's commands of the model. ``CleanModeUnsupported`` when the model
    has vac then mop and its sequence is not known.
    """
    fan_power, water_box_mode, mop_mode = codes
    if has_vac_then_mop(features):
        if seq_type is None:
            raise CleanModeUnsupported("The cleaning sequence is not known")
        entering = mode == VAC_THEN_MOP
        if entering != (seq_type == SEQ_TYPE_CLEAN_THEN_MOP):
            params: dict[str, object] = {
                "type": SEQ_TYPE_CLEAN_THEN_MOP if entering else 0,
                "fan_power": fan_power,
                "water_box_mode": water_box_mode,
            }
            if mop_mode is not None:
                params["mop_mode"] = mop_mode
            if entering:
                params["repeat"] = 1
            return [(SEQUENCE_COMMAND, params)]
    commands: list[tuple[str, list[object] | dict[str, object]]] = []
    for command, values in get_motor_mode_commands(
        fan_power, water_box_mode, mop_mode, features
    ):
        items: list[object] = list(values)
        commands.append((str(command.value), items))
    return commands


@dataclass(frozen=True)
class SettingRow:
    """One row of the settings the app shows: its value now and the choices."""

    key: SettingKey
    current: int | None
    options: tuple[int, ...]


@dataclass(frozen=True)
class CleaningSettings:
    """The cleaning settings of the robot as the app shows them.

    ``mode`` is None when it is not known (see ``get_app_mode``); SmartPlan and
    custom have no rows. ``modes`` are the model's modes in the order of the
    app's tabs. While ``mode`` is None on a robot with vac then mop and values
    that are Vac & Mop's, the rows are those of Vac & Mop, for display only
    (``get_setting_options``, which a control is checked against, stays empty
    for an unknown mode); the passes row then has no options. Any other unknown
    mode has no rows. ``passes_stored``: the robot keeps
    the passes (else the card keeps them for the next room or zone clean).
    ``editable``: whether a setting may be changed from the card at all; on
    every model, by its own rules. ``rooms_take_passes``: a clean of chosen
    rooms carries passes (robot feature 114); not one of the settings, set by
    the caller, which knows the robot's features. ``room_settings_withheld``: the
    robot is or may be in SmartPlan, where it does not tell the user's settings of
    each room; set by the caller too, as ``mode`` can say custom meanwhile.
    """

    mode: AppMode | None
    modes: tuple[AppMode, ...]
    settings: tuple[SettingRow, ...]
    passes_stored: bool
    editable: bool = True
    rooms_take_passes: bool = False
    room_settings_withheld: bool = False


def _shown_while_unknown(
    fan_power: int | None,
    water_box_mode: int | None,
    mop_mode: int | None,
    features: CleanModeFeatures,
) -> bool:
    """Whether the rows of Vac & Mop show while the mode is not known.

    On a robot with vac then mop, when its values are those of Vac & Mop: the
    robot is in it or in vac then mop (its sequence is not read), and the rows
    are the same either way.
    """
    return (
        has_vac_then_mop(features)
        and get_current_cleaning_mode(fan_power, water_box_mode, mop_mode, features)
        is CleaningMode.VAC_AND_MOP
    )


def get_cleaning_settings(  # noqa: PLR0913 - the robot's values, by name
    features: CleanModeFeatures,
    region: str,
    *,
    fan_power: int | None,
    water_box_mode: int | None,
    mop_mode: int | None,
    repeat: int | None,
    seq_type: int | None,
) -> CleaningSettings | None:
    """The settings the app shows for the robot's values; None before they are read."""
    if fan_power is None:
        return None
    mode = get_app_mode(fan_power, water_box_mode, mop_mode, seq_type, features)
    stored = features.is_clean_count_setting_supported
    values: dict[SettingKey, int | None] = {
        "fan": fan_power,
        "water": water_box_mode,
        "route": mop_mode,
        "passes": repeat if stored else None,
    }
    if mode is None and _shown_while_unknown(
        fan_power, water_box_mode, mop_mode, features
    ):
        # Display only: a control is still checked by ``get_setting_options``,
        # which offers nothing in an unknown mode.
        # As below: a row without options is dropped, except the passes, which
        # show their value and cannot be changed yet.
        rows = tuple(
            SettingRow(
                key,
                values[key],
                () if key == "passes" else tuple(shown_options),
            )
            for key in SETTING_ORDER
            if (
                shown_options := get_setting_options(
                    key, "vac_and_mop", features, region
                )
            )
            or key == "passes"
        )
    else:
        rows = tuple(
            SettingRow(key, values[key], tuple(options))
            for key in SETTING_ORDER
            if (options := get_setting_options(key, mode, features, region))
        )
    return CleaningSettings(
        mode=mode,
        modes=tuple(get_app_modes(features)),
        settings=rows,
        passes_stored=stored,
    )


# Non-slider codes that a slider model reports as its water (custom, smart mode).
_WATER_MODE_CODES_KEPT: Final = frozenset(
    {WaterModes.CUSTOMIZED.code, WaterModes.SMART_MODE.code}
)


def is_unresolvable_water_level(code: int | None, features: CleanModeFeatures) -> bool:
    """Whether a water code of core's status is one a slider model cannot name.

    A slider model pushes the old levels (201-203, 208) after a change, while
    its ``get_status`` returns slider codes (200, 221-250): the pushed code is
    not its water. Kept: off, smart water, smart mode, custom and the slider,
    and the custom water flow (207) where the model has it. The rule of
    python-roborock 7.29.1 (its pull request 1067), which drops such a push;
    this goes when core ships it.
    """
    if code is None or not features.is_water_slide_mode_supported:
        return False
    if code in _WATER_MODE_CODES_KEPT or _slide_mode(code) is not None:
        return False
    return not (
        code == WaterModes.CUSTOM.code
        and features.is_custom_water_box_distance_supported
    )


@dataclass(frozen=True)
class CleanStatus:
    """What we use of one ``get_status`` answer; ``None`` where missing.

    ``is_locating``: whether the robot is being located (no change then).
    ``state``, ``in_cleaning`` and ``in_returning``: the robot's raw codes of its
    state, of the clean that is open (0 none, 1 whole home, 2 zones, 3 rooms) and
    whether it is on its way to the dock (1). ``wash_status`` and ``dss``: the job
    of the dock and the state of its tanks (``parsing/dock_task.py``).
    """

    seq_type: int | None = None
    fan_power: int | None = None
    water_box_mode: int | None = None
    mop_mode: int | None = None
    repeat: int | None = None
    is_locating: int | None = None
    state: int | None = None
    in_cleaning: int | None = None
    in_returning: int | None = None
    wash_status: int | None = None
    dss: int | None = None


def parse_clean_status(response: object) -> CleanStatus:
    """The cleaning sequence and values of the robot's ``get_status`` answer.

    The answer is a status object, or a list that holds one. A field that is no
    integer is ``None``; nothing else of the answer is kept.
    """
    if isinstance(response, list) and response:
        response = response[0]
    if not isinstance(response, dict):
        return CleanStatus()

    def code(name: str) -> int | None:
        value = response.get(name)
        return value if type(value) is int else None

    return CleanStatus(
        seq_type=code("seq_type"),
        fan_power=code("fan_power"),
        water_box_mode=code("water_box_mode"),
        mop_mode=code("mop_mode"),
        repeat=code("repeat"),
        is_locating=code("is_locating"),
        state=code("state"),
        in_cleaning=code("in_cleaning"),
        in_returning=code("in_returning"),
        wash_status=code("wash_status"),
        dss=code("dss"),
    )
