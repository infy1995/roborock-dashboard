"""The settings of a V1 vacuum's dock, as the Roborock app offers them.

Pure Python, no Home Assistant; nothing here sends or logs anything. One table,
``DEVICE_SETTINGS``, says of each setting when a robot has it, where its value is
read, which values it takes and the command that changes it. The reads, the check
of a request, the command and the rows of the card all come from it, so that a
new group of settings is new entries.

Values are the robot's own codes under python-roborock's names, and texts on the
wire (``"600"``). Compared with the app plugin. Where the app's rule for a model
is not certain, the setting shows its value without a choice.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from typing import Any, Final, Literal, cast

from roborock.data.code_mappings import RoborockProductNickname
from roborock.data.v1.v1_code_mappings import RoborockDockTypeCode
from roborock.roborock_typing import RoborockCommand

from .clean_modes import product_nickname

__all__ = [
    "DEVICE_SETTINGS",
    "OTHER_DRY_TIMES_MODELS",
    "READ_FIELDS",
    "ROOM_WASH_MODELS",
    "DeviceFacts",
    "DeviceSetting",
    "DeviceValues",
    "DryerSetting",
    "ReadName",
    "build_dryer",
    "get_device_settings",
    "parse_cleaning_fluid",
    "parse_dryer",
    "parse_water_temperature",
    "with_answers",
]

# The reads of our own; core has the other values.
type ReadName = Literal["wash_water_temperature", "cleaning_fluid", "dryer"]
type DeviceCommand = tuple[str, dict[str, object]]
# Where the answer of each read goes in ``DeviceValues``.
READ_FIELDS: Final[Mapping[ReadName, str]] = {
    "wash_water_temperature": "water_temperature",
    "cleaning_fluid": "cleaning_fluid",
    "dryer": "dryer",
}

# Compared with the app plugin. A model that is not listed takes the careful
# side: "after each room" only with map saving, the drying time without a choice.
ROOM_WASH_MODELS: Final = frozenset(
    {
        "a97",
        "a144",
        "a159",
        "a168",
        "a170",
        "a179",
        "a185",
        "a187",
        "a226",
        "a245",
        "a279",
        "a288",
        "a294",
        "a296",
        "a298",
        "a307",
        "a326",
        "a328",
    }
)
# Compared with the app plugin.
OTHER_DRY_TIMES_MODELS: Final = frozenset({"a168", "a245", "a307", "a328"})

ROOM: Final = "room"  # smart_wash 1: after each room
_WASH_INTERVALS: Final = (600, 900, 1200, 1500)
_DEFAULT_WASH_INTERVAL: Final = 1200
_WASH_MODES: Final = (10, 0, 1, 2)  # without the very deep 8 of older models
_DRY_TIMES: Final = (7200, 10800, 14400)
_DRY_SCHEDULED: Final = 2
_DRY_STATUSES: Final = (0, 1, _DRY_SCHEDULED)
_CRON: Final = re.compile(r"([0-5]?[0-9]) ([01]?[0-9]|2[0-3]) \* \* \*")
_TIME: Final = re.compile(r"([01][0-9]|2[0-3]):([0-5][0-9])")


@dataclass(frozen=True)
class DryerSetting:
    """The drying of the mop, as ``app_get_dryer_setting`` answers it.

    ``status``: 0 by hand, 1 after washing, 2 at a set time. ``dry_time``: the
    seconds of ``on``. ``cron``: the stored schedule, also while it is not used;
    ``None`` when the robot has none.
    """

    status: int
    dry_time: int
    cron: str | None = None

    @property
    def at(self) -> str | None:
        """The time of day of the schedule (``07:05``).

        ``None`` without a schedule and for one that is not once a day.
        """
        match = None if self.cron is None else _CRON.fullmatch(self.cron)
        if match is None:
            return None
        return f"{int(match[2]):02}:{int(match[1]):02}"

    @property
    def has_other_schedule(self) -> bool:
        """Whether the robot keeps a schedule that is not one time a day."""
        return bool(self.cron) and self.at is None


@dataclass(frozen=True)
class DeviceFacts:
    """What the robot and its dock can do, as the library knows it; no request.

    The flags have the names of the library's features of the robot and of the
    dock. ``wash_towel_modes``: the library's list for the model, as codes.
    ``has_cleaning_fluid``: the dock reports the state of a cleaning solution.
    ``saves_map``: the robot keeps its map (``lab_status`` 1 or 3).
    """

    model: str | None
    dock_type: int | None
    is_washable: bool
    is_collectable: bool
    is_dryable: bool
    is_simple_wash_mode_supported: bool
    is_high_tmp_water_supported: bool
    is_steam_wash_supported: bool
    is_clean_fluid_auto_delivery_supported: bool
    is_hot_wash_towel_supported: bool  # robot feature 41
    is_auto_collection_2_supported: bool  # 53
    is_dry_interval_timer_supported: bool  # 83
    is_clean_fluid_delivery_supported: bool  # 112
    is_dust_collection_setting_supported: bool
    is_collect_dust_mode_supported: bool
    is_supported_drying: bool
    wash_towel_modes: tuple[int, ...]
    has_cleaning_fluid: bool
    saves_map: bool


@dataclass(frozen=True)
class DeviceValues:
    """The values of the settings, the robot's raw codes; ``None``: not known."""

    smart_wash: int | None = None
    wash_interval: int | None = None
    wash_mode: int | None = None
    dust_switch: int | None = None
    dust_mode: int | None = None
    water_temperature: int | None = None
    cleaning_fluid: int | None = None
    dryer: DryerSetting | None = None


def with_answers(
    values: DeviceValues, answers: Mapping[ReadName, int | DryerSetting]
) -> DeviceValues:
    """The values with the answers of our own reads put in."""
    change: dict[str, Any] = {
        READ_FIELDS[name]: answer for name, answer in answers.items()
    }
    return replace(values, **change)


def _no_time(_values: DeviceValues) -> str | None:
    return None


@dataclass(frozen=True)
class DeviceSetting:
    """One setting: when it is there, its values and its command.

    ``read``: the read of our own its value comes from, ``None`` when core has it.
    ``command``: the one command that changes it.
    ``options``: what may be chosen now, in the app's order; empty when the value
    is unknown or none of them, so that nothing the card cannot show is replaced.
    ``build``: the command for one of the options, with the time of day (``07:05``)
    of a drying schedule; ``ValueError`` when it cannot be built. It does not check
    the option: ask ``options`` first. ``sent``: the values the robot has once it
    took those parameters. ``once``: it may not go out a second time. ``fresh``:
    its read goes right before the write, into the values of ``build``. ``time``:
    the time of day it keeps (``07:05``), also while another value is chosen.
    ``timed``: the option that is chosen with a time of day, and no other is.
    """

    group: Literal["dock"]
    key: str
    read: ReadName | None
    command: str
    present: Callable[[DeviceFacts], bool]
    options: Callable[[DeviceFacts, DeviceValues], tuple[str, ...]]
    value: Callable[[DeviceValues], str | None]
    build: Callable[[str, str | None, DeviceValues], DeviceCommand]
    sent: Callable[[DeviceValues, dict[str, object]], DeviceValues]
    once: bool = False
    fresh: bool = False
    time: Callable[[DeviceValues], str | None] = _no_time
    timed: str | None = None


def get_device_settings(
    facts: DeviceFacts, values: DeviceValues
) -> tuple[DeviceSetting, ...]:
    """The settings to show, in the card's order.

    Those the robot has; one whose value core should have but does not is left
    out, one of our own reads stays while it is not read.
    """
    return tuple(
        setting
        for setting in DEVICE_SETTINGS
        if setting.present(facts)
        and (setting.read is not None or setting.value(values) is not None)
    )


def _short_model(facts: DeviceFacts) -> str | None:
    return None if facts.model is None else facts.model.rsplit(".", 1)[-1]


def _text(code: int | None) -> str | None:
    return None if code is None else str(code)


def _choice(value: str | None, offered: list[str]) -> tuple[str, ...]:
    """The offered values, or none when the current one is not among them."""
    return tuple(offered) if value in offered else ()


# When the mop is washed.


def _smart_wash_value(values: DeviceValues) -> str | None:
    if values.smart_wash is None:
        return None
    if values.smart_wash == 1:
        return ROOM
    if values.smart_wash == 0:
        return _text(values.wash_interval)
    return f"mode_{values.smart_wash}"


def _smart_wash_options(facts: DeviceFacts, values: DeviceValues) -> tuple[str, ...]:
    offered = [str(seconds) for seconds in _WASH_INTERVALS]
    if facts.saves_map or _short_model(facts) in ROOM_WASH_MODELS:
        offered.insert(0, ROOM)
    return _choice(_smart_wash_value(values), offered)


def _build_smart_wash(
    option: str, _time: str | None, values: DeviceValues
) -> DeviceCommand:
    if option == ROOM:
        # The command carries both: the interval goes back as the robot has it.
        kept = values.wash_interval
        smart, interval = 1, _DEFAULT_WASH_INTERVAL if kept is None else kept
    else:
        smart, interval = 0, int(option)
    return (
        RoborockCommand.SET_SMART_WASH_PARAMS.value,
        {"smart_wash": smart, "wash_interval": interval},
    )


def _smart_wash_sent(values: DeviceValues, params: dict[str, object]) -> DeviceValues:
    return replace(
        values,
        smart_wash=cast(int, params["smart_wash"]),
        wash_interval=cast(int, params["wash_interval"]),
    )


# The settings with one code.


def _code_setting(  # noqa: PLR0913 - one argument per column of the table
    key: str,
    field: str,
    command: RoborockCommand,
    param: str,
    *,
    present: Callable[[DeviceFacts], bool],
    offered: Callable[[DeviceFacts], list[int]],
    read: ReadName | None = None,
) -> DeviceSetting:
    """A setting that is one code: ``field`` of the values, ``param`` when sent."""

    def value(values: DeviceValues) -> str | None:
        return _text(getattr(values, field))

    def options(facts: DeviceFacts, values: DeviceValues) -> tuple[str, ...]:
        return _choice(value(values), [str(code) for code in offered(facts)])

    def build(option: str, _time: str | None, _values: DeviceValues) -> DeviceCommand:
        return command.value, {param: int(option)}

    def sent(values: DeviceValues, params: dict[str, object]) -> DeviceValues:
        change: dict[str, Any] = {field: params[param]}
        return replace(values, **change)

    return DeviceSetting(
        "dock", key, read, command.value, present, options, value, build, sent
    )


def _wash_modes(facts: DeviceFacts) -> list[int]:
    if facts.is_simple_wash_mode_supported:
        return []
    return [code for code in _WASH_MODES if code in facts.wash_towel_modes]


def _has_water_temperature(facts: DeviceFacts) -> bool:
    # Compared with the app plugin; the library's own flag misses docks that heat.
    if product_nickname(facts.model) is RoborockProductNickname.PEARLELITE:
        heats = facts.dock_type == RoborockDockTypeCode.shell_2e_lite_dock
    else:
        heats = facts.dock_type != RoborockDockTypeCode.shell_e_dock
    return facts.is_washable and facts.is_hot_wash_towel_supported and heats


def _water_temperatures(facts: DeviceFacts) -> list[int]:
    if facts.is_steam_wash_supported:
        return []
    return [0, 2] if facts.is_high_tmp_water_supported else [0, 1, 2]


def _has_cleaning_fluid(facts: DeviceFacts) -> bool:
    delivers = (
        facts.is_clean_fluid_delivery_supported
        or facts.is_clean_fluid_auto_delivery_supported
    )
    return (
        delivers
        and facts.has_cleaning_fluid
        and facts.dock_type != RoborockDockTypeCode.shell_4s_dock
    )


def _has_dust_modes(facts: DeviceFacts) -> bool:
    return (
        facts.is_collectable
        and facts.is_dust_collection_setting_supported
        and facts.is_collect_dust_mode_supported
    )


# Drying: one command carries when and how long.


def build_dryer(
    read: DryerSetting,
    *,
    status: int | None = None,
    dry_time: int | None = None,
    at: str | None = None,
) -> DeviceCommand:
    """Change one half of the drying and send the other back as it was read.

    The schedule goes along only if the robot has one or ``at`` (``07:05``) sets
    it. ``ValueError`` when a schedule that is not one time a day would be
    overwritten or switched on, or when there is none to switch on.
    """
    cron = read.cron
    if at is not None:
        match = _TIME.fullmatch(at)
        if match is None:
            raise ValueError("no time of day")
        if read.has_other_schedule:
            raise ValueError("the stored schedule is not one time a day")
        cron = f"{int(match[2])} {int(match[1])} * * *"
    elif status == _DRY_SCHEDULED and read.at is None:
        raise ValueError("no schedule of one time a day")
    params: dict[str, object] = {
        "on": {"dry_time": read.dry_time if dry_time is None else dry_time},
        "status": read.status if status is None else status,
    }
    if cron is not None:
        params["cron"] = cron
    return RoborockCommand.APP_SET_DRYER_SETTING.value, params


def _dryer_of(values: DeviceValues) -> DryerSetting:
    if values.dryer is None:
        raise ValueError("the drying setting is not read")
    return values.dryer


def _has_drying(facts: DeviceFacts) -> bool:
    # The library leaves drying out of these two docks; the robot says if it has it.
    may_dry = (RoborockDockTypeCode.o2_dock, RoborockDockTypeCode.o3_dock)
    return facts.is_dryable or (
        facts.dock_type in may_dry and facts.is_supported_drying
    )


def _dry_status_value(values: DeviceValues) -> str | None:
    return None if values.dryer is None else str(values.dryer.status)


def _dry_status_time(values: DeviceValues) -> str | None:
    return None if values.dryer is None else values.dryer.at


def _dry_status_options(facts: DeviceFacts, values: DeviceValues) -> tuple[str, ...]:
    dryer = values.dryer
    if dryer is None or (dryer.status == _DRY_SCHEDULED and dryer.at is None):
        return ()
    offered = ["0", "1"]
    # A schedule the card cannot show is never overwritten.
    if facts.is_dry_interval_timer_supported and not dryer.has_other_schedule:
        offered.append(str(_DRY_SCHEDULED))
    return _choice(str(dryer.status), offered)


def _build_dry_status(
    option: str, time: str | None, values: DeviceValues
) -> DeviceCommand:
    status = int(option)
    at = time if status == _DRY_SCHEDULED else None
    return build_dryer(_dryer_of(values), status=status, at=at)


def _dry_time_value(values: DeviceValues) -> str | None:
    return None if values.dryer is None else str(values.dryer.dry_time)


def _dry_time_options(facts: DeviceFacts, values: DeviceValues) -> tuple[str, ...]:
    if _short_model(facts) not in ROOM_WASH_MODELS - OTHER_DRY_TIMES_MODELS:
        return ()
    return _choice(_dry_time_value(values), [str(seconds) for seconds in _DRY_TIMES])


def _build_dry_time(
    option: str, _time: str | None, values: DeviceValues
) -> DeviceCommand:
    return build_dryer(_dryer_of(values), dry_time=int(option))


def _dryer_sent(values: DeviceValues, params: dict[str, object]) -> DeviceValues:
    on = cast(Mapping[str, int], params["on"])
    return replace(
        values,
        dryer=DryerSetting(
            status=cast(int, params["status"]),
            dry_time=on["dry_time"],
            cron=cast(str | None, params.get("cron")),
        ),
    )


# In the card's order.
DEVICE_SETTINGS: Final[tuple[DeviceSetting, ...]] = (
    DeviceSetting(
        group="dock",
        key="smart_wash",
        read=None,
        command=RoborockCommand.SET_SMART_WASH_PARAMS.value,
        present=lambda facts: facts.is_washable,
        options=_smart_wash_options,
        value=_smart_wash_value,
        build=_build_smart_wash,
        sent=_smart_wash_sent,
    ),
    _code_setting(
        "wash_towel_mode",
        "wash_mode",
        RoborockCommand.SET_WASH_TOWEL_MODE,
        "wash_mode",
        present=lambda facts: facts.is_washable,
        offered=_wash_modes,
    ),
    _code_setting(
        "wash_water_temperature",
        "water_temperature",
        RoborockCommand.SET_WASH_WATER_TEMPERATURE,
        "values",  # the answer of the read says wash_water_temperature
        present=_has_water_temperature,
        offered=_water_temperatures,
        read="wash_water_temperature",
    ),
    _code_setting(
        "cleaning_fluid",
        "cleaning_fluid",
        RoborockCommand.SET_AUTO_DELIVERY_CLEANING_FLUID,
        "status",
        present=_has_cleaning_fluid,
        offered=lambda facts: (
            [0, 1, 3] if facts.is_clean_fluid_delivery_supported else [0, 1]
        ),
        read="cleaning_fluid",
    ),
    _code_setting(
        "dust_collection_switch",
        "dust_switch",
        RoborockCommand.SET_DUST_COLLECTION_SWITCH_STATUS,
        "status",
        present=lambda facts: facts.is_collectable,
        offered=lambda facts: (
            [0, 1, 2] if facts.is_auto_collection_2_supported else [0, 1]
        ),
    ),
    _code_setting(
        "dust_collection_mode",
        "dust_mode",
        RoborockCommand.SET_DUST_COLLECTION_MODE,
        "mode",
        present=_has_dust_modes,
        offered=lambda _facts: [0, 1, 2, 4],
    ),
    DeviceSetting(
        group="dock",
        key="dry_status",
        read="dryer",
        command=RoborockCommand.APP_SET_DRYER_SETTING.value,
        present=_has_drying,
        options=_dry_status_options,
        value=_dry_status_value,
        build=_build_dry_status,
        sent=_dryer_sent,
        once=True,
        fresh=True,
        time=_dry_status_time,
        timed=str(_DRY_SCHEDULED),
    ),
    DeviceSetting(
        group="dock",
        key="dry_time",
        read="dryer",
        command=RoborockCommand.APP_SET_DRYER_SETTING.value,
        present=_has_drying,
        options=_dry_time_options,
        value=_dry_time_value,
        build=_build_dry_time,
        sent=_dryer_sent,
        once=True,
        fresh=True,
    ),
)


# The answers of the reads: an object, or a list with one. The errors hold
# nothing of the answer. ``type`` rather than ``isinstance``: a boolean is no code.


def _answer(response: object) -> dict[str, object]:
    """The one object of an answer, empty when it has none."""
    if isinstance(response, list) and len(response) == 1:
        response = response[0]
    return response if isinstance(response, dict) else {}


def _parse_code(response: object, key: str, what: str) -> int:
    code = _answer(response).get(key)
    if type(code) is not int:
        raise ValueError(f"no {what}")
    return code


def parse_water_temperature(response: object) -> int:
    """The code of a ``get_wash_water_temperature`` answer, else ``ValueError``."""
    return _parse_code(response, "wash_water_temperature", "water temperature")


def parse_cleaning_fluid(response: object) -> int:
    """The code of a ``get_auto_delivery_cleaning_fluid`` answer.

    ``ValueError`` without one.
    """
    return _parse_code(response, "status", "cleaning fluid setting")


def parse_dryer(response: object) -> DryerSetting:
    """The drying setting of an ``app_get_dryer_setting`` answer.

    ``ValueError`` unless it is complete, as a change sends all of it back: a
    known status, a positive drying time, and a schedule that is a text (with
    status 2 there has to be one).
    """
    answer = _answer(response)
    status, on, cron = answer.get("status"), answer.get("on"), answer.get("cron")
    dry_time = on.get("dry_time") if isinstance(on, dict) else None
    if (
        type(status) is not int
        or status not in _DRY_STATUSES
        or type(dry_time) is not int
        or dry_time <= 0
        or not (isinstance(cron, str) or (cron is None and status != _DRY_SCHEDULED))
    ):
        raise ValueError("no complete drying setting")
    return DryerSetting(status=status, dry_time=dry_time, cron=cron)
