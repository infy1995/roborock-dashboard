"""The settings of a V1 vacuum and its dock, as the Roborock app offers them.

Pure Python, no Home Assistant; nothing here sends or logs anything. One table,
``DEVICE_SETTINGS``, says of each setting when a robot has it, where its value is
read, which values it takes and the commands that change it. The reads, the check
of a request, the commands and the rows of the card all come from it, so that a
new group of settings is new entries.

Values are the robot's own codes under python-roborock's names, and texts on the
wire (``"600"``). Compared with the app plugin. Where the app's rule for a model
is not certain, the setting shows its value without a choice.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any, Final, Literal, cast

from roborock.data.code_mappings import RoborockProductNickname
from roborock.data.v1.v1_code_mappings import RoborockDockTypeCode
from roborock.device_features import ProductFeatures
from roborock.roborock_typing import RoborockCommand

from .camera_status import (
    CAMERA_ROWS,
    MAX_WORD,
    CameraRow,
    camera_block,
    changed_word,
    is_on,
    may_become,
)
from .clean_modes import product_nickname

__all__ = [
    "CLEAN_DIRECTION_SETTING",
    "DEVICE_SETTINGS",
    "DND_ACTIONS",
    "OTHER_DRY_TIMES_MODELS",
    "PHOTO_CONSENT_PRODUCTS",
    "READ_FIELDS",
    "REMOVE_MOP_SETTING",
    "ROOM_WASH_MODELS",
    "SIDE_BRUSH_SETTING",
    "WIRES_SETTING",
    "DeviceAnswer",
    "DeviceBlock",
    "DeviceCommand",
    "DeviceFacts",
    "DeviceGroup",
    "DeviceParams",
    "DeviceSetting",
    "DeviceValues",
    "DndSetting",
    "DryerSetting",
    "ReadName",
    "RobotStatus",
    "blocked",
    "build_dnd_actions",
    "build_dryer",
    "dnd_keys",
    "get_device_settings",
    "groups_reading",
    "other_option",
    "parse_button_light",
    "parse_carpet_boost",
    "parse_carpet_clean_mode",
    "parse_cleaning_fluid",
    "parse_dnd",
    "parse_dryer",
    "parse_offline_map",
    "parse_robot_location",
    "parse_robot_status",
    "parse_setting_status",
    "parse_switch_status",
    "parse_voice_assistant",
    "parse_water_temperature",
    "period_params",
    "period_text",
    "robot_settings",
    "setting_groups",
    "vacuum_only_code",
    "volume_steps",
    "with_answers",
]

# The groups of settings; each is read on its own.
type DeviceGroup = Literal["dock", "carpet", "floor", "robot", "camera"]
# Why a setting the robot has cannot be changed now: the robot keeps no map, does not
# recognize obstacles, or has a clean on; for the camera also that it waits for a press
# of its buttons, or that an option is off which this one needs. No setting of the dock
# has such a reason.
type DeviceBlock = Literal[
    "map_not_saved",
    "recognition_off",
    "task_running",
    "app_only",
    "camera_busy",
    "pet_care_off",
    "photos_off",
]
# The reads of our own; core has the other values.
type ReadName = Literal[
    "wash_water_temperature",
    "cleaning_fluid",
    "dryer",
    "robot_location",
    "carpet_clean_mode",
    "switch_status",
    "carpet_boost",
    "carpet_deep_clean",
    "carpet_side_brush",
    "carpet_wires",
    "clean_direction",
    "remove_mop",
    "side_brush_reach",
    "mop_reach",
    "gap_clean",
    "heavy_dirt",
    "pet_things",
    "voice_assistant",
    "assistant_light",
    "button_light",
    "offline_map",
    "dnd",
]
type DeviceParams = dict[str, object] | list[object]
type DeviceCommand = tuple[str, DeviceParams]
# Where the answer of each read goes in ``DeviceValues``; the location is no value
# of a setting but a fact (``DeviceFacts.location``), which the source keeps.
READ_FIELDS: Final[Mapping[ReadName, str]] = {
    "wash_water_temperature": "water_temperature",
    "cleaning_fluid": "cleaning_fluid",
    "dryer": "dryer",
    "carpet_clean_mode": "carpet_clean_mode",
    "switch_status": "switch_status",
    "carpet_boost": "carpet_boost",
    "carpet_deep_clean": "carpet_deep_clean",
    "carpet_side_brush": "carpet_side_brush",
    "carpet_wires": "carpet_wires",
    "clean_direction": "clean_direction",
    "remove_mop": "remove_mop",
    "side_brush_reach": "side_brush_reach",
    "mop_reach": "mop_reach",
    "gap_clean": "gap_clean",
    "heavy_dirt": "heavy_dirt",
    "pet_things": "pet_things",
    "voice_assistant": "voice_assistant",
    "assistant_light": "assistant_light",
    "button_light": "button_light",
    "offline_map": "offline_map",
    "dnd": "dnd",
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
# The products on which the consent in the camera word is enough to turn photos on. On
# any other only the app turns them on: some (as a279, a296, a307, a328) have a second
# version of that consent, which the word does not tell, and the rest, with all that the
# library learns later, was not compared with the app plugin. Of these here seven were:
# BERYLLITE, CORALPROSAW, R50, VIVIANS, VIVIANSC, VIVIANSPRO and VIVIANSPROC. The
# others, known since python-roborock 7.26.1, stay as photos could be turned on there
# already.
PHOTO_CONSENT_PRODUCTS: Final = frozenset(
    {
        RoborockProductNickname.BERYLLITE,
        RoborockProductNickname.CORAL,
        RoborockProductNickname.CORALPRO,
        RoborockProductNickname.CORALPROSAW,
        RoborockProductNickname.PEARLPLUS,
        RoborockProductNickname.PEARLPLUSS,
        RoborockProductNickname.R50,
        RoborockProductNickname.TANOSSMAX,
        RoborockProductNickname.TANOSSPLUS,
        RoborockProductNickname.TANOSV,
        RoborockProductNickname.TOPAZSPLUS,
        RoborockProductNickname.TOPAZSV,
        RoborockProductNickname.ULTRON,
        RoborockProductNickname.ULTRONSC,
        RoborockProductNickname.ULTRONSPLUS,
        RoborockProductNickname.ULTRONSV,
        RoborockProductNickname.VERDELITE,
        RoborockProductNickname.VIVIAN,
        RoborockProductNickname.VIVIANS,
        RoborockProductNickname.VIVIANSC,
        RoborockProductNickname.VIVIANSPRO,
        RoborockProductNickname.VIVIANSPROC,
    }
)
# The app asks the camera word only of a robot with one of these.
_WORD_FEATURES: Final[frozenset[str]] = frozenset(
    {ProductFeatures.REALTIMEVIDEO, ProductFeatures.CAMERA_DUALLINE}
)
# Compared with the app plugin: the models that take code 1 of "vacuum only" in the
# German region, and those that take 3 in the US.
_VACUUM_ONLY_1_DE_MODELS: Final = frozenset(
    {
        "a14",
        "a15",
        "a23",
        "a24",
        "a26",
        "a27",
        "a29",
        "a30",
        "a46",
        "a47",
        "a62",
        "a66",
        "a76",
    }
)
_VACUUM_ONLY_3_US_MODELS: Final = frozenset(
    {"a26", "a27", "a50", "a51", "a64", "a65", "a68", "a69", "a70", "a74", "a75"}
)
# Compared with the app plugin: no carpet settings on these in the US, and no
# boost on carpets on those.
_NO_CARPETS_US_MODELS: Final = frozenset({"a37", "a38"})
_NO_CARPET_BOOST_MODELS: Final = frozenset({"t4", "s4"})

# The names of the settings that the robot keeps under one common command.
SIDE_BRUSH_SETTING: Final = "disable_sidebrush_lift_status"
WIRES_SETTING: Final = "nearbycarpet_detecting_wire_status"
CLEAN_DIRECTION_SETTING: Final = "clean_direction_status"
REMOVE_MOP_SETTING: Final = "enable_remove_mop_status"
# Not among the library's commands.
_SET_CARPET_FIRST: Final = "app_set_priority_carpet_cleaning_status"
_SET_VOICE_ASSISTANT: Final = "set_voice_service_switch"
# Bits of ``switch_status``.
_CARPET_FIRST_BIT: Final = 8
_MOP_AGAIN_BIT: Final = 16
_CROSS_CARPET_BIT: Final = 32
# The codes of ``carpet_clean_mode``; "vacuum only" has two, by the region and model.
VACUUM_ONLY: Final = "vacuum"
CROSS_ONLY: Final = "cross"
_CARPET_MODES: Final[Mapping[int, str]] = {
    0: "avoid",
    1: VACUUM_ONLY,
    2: "mop",
    3: VACUUM_ONLY,
}

ROOM: Final = "room"  # smart_wash 1: after each room
_WASH_INTERVALS: Final = (600, 900, 1200, 1500)
_DEFAULT_WASH_INTERVAL: Final = 1200
_WASH_MODES: Final = (10, 0, 1, 2)  # without the very deep 8 of older models
_DRY_TIMES: Final = (7200, 10800, 14400)
_DRY_SCHEDULED: Final = 2
_DRY_STATUSES: Final = (0, 1, _DRY_SCHEDULED)
_CRON: Final = re.compile(r"([0-5]?[0-9]) ([01]?[0-9]|2[0-3]) \* \* \*")
_TIME: Final = re.compile(r"([01][0-9]|2[0-3]):([0-5][0-9])")
_PERIOD: Final = re.compile(
    r"([01][0-9]|2[0-3]):([0-5][0-9])-([01][0-9]|2[0-3]):([0-5][0-9])"
)
_DAY_MINUTES: Final = 24 * 60
_OFF_PEAK_MINUTES: Final = 6 * 60  # the shortest the app takes

# The volumes of the robot, compared with the app plugin: from, to and including, of
# the models that do not take 10 to 100.
_VOLUME_STEP: Final = 5
_VOLUMES: Final[Mapping[str, tuple[int, int]]] = {
    **dict.fromkeys(("a26", "a27"), (5, 90)),
    **dict.fromkeys(("a14", "a15", "p6", "s5e", "a05"), (30, 100)),
    **dict.fromkeys(("t7", "a11"), (50, 90)),
    **dict.fromkeys(("t7p", "a09", "a10"), (20, 90)),
}
_OTHER_VOLUMES: Final = (10, 100)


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


# What do not disturb can suppress, by the robot's names: to go on with a clean after
# charging, the full voice, the lights, emptying the bin and drying the mop.
DND_ACTIONS: Final = ("resume", "vol", "led", "dust", "dry")


@dataclass(frozen=True)
class DndSetting:
    """Do not disturb, as ``get_dnd_timer`` answers it.

    ``enabled``: 0 or 1. ``period``: the hours (``22:00-07:00``), also while it is off;
    ``None`` when the robot has none. ``actions``: those of ``DND_ACTIONS`` it told, 1
    for one that is suppressed; empty for a robot without them.
    """

    enabled: int
    period: str | None
    actions: tuple[tuple[str, int], ...] = ()

    @property
    def hours(self) -> tuple[str, str] | None:
        """The start and the end while it is on; ``None`` while it is off."""
        if self.enabled != 1 or self.period is None:
            return None
        start, _dash, end = self.period.partition("-")
        return start, end


# The answer of a read of our own.
type DeviceAnswer = int | str | DryerSetting | DndSetting


@dataclass(frozen=True)
class DeviceFacts:
    """What the robot and its dock can do, as the library knows it; no request.

    The flags have the names of the library's features of the robot and of the
    dock. ``wash_towel_modes``: the library's list for the model, as codes.
    ``has_cleaning_fluid``: the dock reports the state of a cleaning solution.
    ``saves_map``: the robot keeps its map (``lab_status`` 1 or 3), ``None`` when it
    does not tell. ``recognizes_obstacles``: its obstacle recognition is on (bit 0 of
    ``camera_status``), ``None`` when it does not tell. ``camera``: the whole
    ``camera_status``, for the rows alone: a write is built from the word that its own
    request read. ``product_features``: the library's features of the product, none for
    a model it does not know. ``may_take_photos``: the consent to photos in the camera
    word counts for this robot: only on some products, and not on a vacuum that
    somebody else shared. ``location``: the region the robot was made for (``de``),
    the one fact from a read of our own; ``None`` until it was answered.
    ``has_dnd_list``: it keeps several periods of do
    not disturb, which other commands read and set. ``is_dock_known``: core reports a
    dock, the library knows it, and the features here are of that one; else a feature
    of the dock that is missing says nothing (the library then takes a plain charging
    dock).
    """

    model: str | None
    dock_type: int | None
    is_dock_known: bool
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
    saves_map: bool | None
    is_carpet_supported: bool
    is_carpet_custom_clean_supported: bool  # 49
    is_setting_carpet_first_supported: bool
    is_no_need_carpet_press_set_supported: bool  # 57
    is_carpet_deep_clean_supported: bool
    is_side_brush_lift_carpet_supported: bool  # 104
    is_carpet_shape_type_supported: bool  # 119
    is_detect_wire_carpet_supported: bool  # 105
    is_clean_direct_status_supported: bool  # 70
    is_auto_tear_down_mop_supported: bool  # 80
    is_right_brush_stretch_supported: bool  # 54
    is_corner_mop_stretch_supported: bool  # 40
    is_gap_deep_clean_supported: bool  # 63
    is_dirty_replenish_clean_supported: bool  # 34
    is_dirty_object_detect_supported: bool  # 56
    is_pet_supplies_deep_clean_supported: bool  # 43
    is_avoid_collision_mode_supported: bool  # 36
    is_two_gears_no_collision_supported: bool  # 118
    is_voice_control_supported: bool  # 37
    is_voice_control_led_supported: bool  # 58
    is_set_child_supported: bool
    is_led_status_switch_supported: bool
    is_flow_led_setting_supported: bool
    is_supported_valley_electricity: bool
    is_offline_map_supported: bool
    is_support_custom_dnd: bool
    has_dnd_list: bool
    is_ai_recognition_setting_supported: bool
    is_pet_snapshot_supported: bool  # 50
    product_features: frozenset[str]
    may_take_photos: bool
    camera: int | None = None
    recognizes_obstacles: bool | None = None
    location: str | None = None


@dataclass(frozen=True)
class RobotStatus:
    """The robot's own status right before a change that a clean holds back.

    ``in_cleaning``: the clean that is open (0: none). ``in_fresh_state``: 1 while the
    robot could begin a new task. ``camera_status``: the camera word. ``None`` for one
    it does not tell.
    """

    state: int
    in_cleaning: int | None
    in_fresh_state: int | None
    switch_status: int
    camera_status: int | None = None


@dataclass(frozen=True)
class DeviceValues:
    """The values of the settings, the robot's raw codes; ``None``: not known.

    ``off_peak_time``: the hours of the off-peak charging (``22:00-07:00``), known only
    while it is on.
    """

    smart_wash: int | None = None
    wash_interval: int | None = None
    wash_mode: int | None = None
    dust_switch: int | None = None
    dust_mode: int | None = None
    water_temperature: int | None = None
    cleaning_fluid: int | None = None
    dryer: DryerSetting | None = None
    carpet_clean_mode: int | None = None
    switch_status: int | None = None  # one number, a bit for each of its settings
    carpet_boost: int | None = None
    carpet_deep_clean: int | None = None
    carpet_side_brush: int | None = None
    carpet_wires: int | None = None
    clean_direction: int | None = None
    remove_mop: int | None = None
    side_brush_reach: int | None = None
    mop_reach: int | None = None
    gap_clean: int | None = None
    heavy_dirt: int | None = None
    pet_things: int | None = None
    collision: int | None = None
    volume: int | None = None
    voice_assistant: int | None = None
    assistant_light: int | None = None
    child_lock: int | None = None
    button_light: int | None = None
    status_light: int | None = None
    off_peak: int | None = None
    off_peak_time: str | None = None
    offline_map: int | None = None
    dnd: DndSetting | None = None


def with_answers(
    values: DeviceValues, answers: Mapping[ReadName, DeviceAnswer]
) -> DeviceValues:
    """The values with the answers of our own reads put in."""
    change: dict[str, Any] = {
        READ_FIELDS[name]: answer for name, answer in answers.items()
    }
    return replace(values, **change)


def _no_time(_values: DeviceValues) -> str | None:
    return None


def _always(_facts: DeviceFacts, _values: DeviceValues) -> bool:
    return True


def _core_has_it(_facts: DeviceFacts) -> tuple[ReadName, ...]:
    return ()


@dataclass(frozen=True)
class DeviceSetting:
    """One setting: when it is there, its values and its commands.

    ``reads``: the reads of our own its value comes from, none when core has it; of
    a fact that is read once, only while it is not known.
    ``commands``: the names of those that change it.
    ``options``: what may be chosen now, in the app's order; empty when the value
    is unknown or none of them, so that nothing the card cannot show is replaced (the
    volume is a number, shown whatever it is).
    ``build``: the commands for one of the options, in the order to send them, with
    the time of day (``07:05``) of a drying schedule or a period (``22:00-07:00``);
    ``ValueError`` when they cannot be built, also with the other form of time. It does
    not check the option: ask ``options`` first. ``sent``: the values the robot has once
    it took those commands. ``once``: it may not go out a second time. ``fresh``: its
    one read goes right before the write, into the values of ``build``, and has to give
    an answer of this kind.
    ``time``: the time of day (``07:05``) or the period it has, of a schedule also while
    another value is chosen. ``timed``: the option that is chosen with a time, and no
    other is; ``period``: that time is a period. ``read_back``: the reads of our own
    after a change, of which those the robot has go; ``None``: ``reads``. ``shown``:
    whether the card shows it now; a hidden row is still read, so that it has its value
    once it shows.
    ``idle_only``: not while a task runs, so the robot's own status is read right before
    the write, which does not go out a second time. ``needs``: what the robot must have
    on. ``off_only``: turning it on is tied to a consent, which stays in the app; no
    command that turns it on can be built. ``blocked`` judges these three.
    ``camera``: the option of the camera word it is; its ``build`` takes the word of
    ``DeviceFacts.camera``, which has to be the one that very request read.
    """

    group: DeviceGroup
    key: str
    reads: Callable[[DeviceFacts], tuple[ReadName, ...]]
    commands: frozenset[str]
    present: Callable[[DeviceFacts], bool]
    options: Callable[[DeviceFacts, DeviceValues], tuple[str, ...]]
    value: Callable[[DeviceFacts, DeviceValues], str | None]
    build: Callable[
        [str, str | None, DeviceFacts, DeviceValues], tuple[DeviceCommand, ...]
    ]
    sent: Callable[[DeviceValues, Sequence[DeviceCommand]], DeviceValues]
    once: bool = False
    fresh: type[DryerSetting | DndSetting] | None = None
    time: Callable[[DeviceValues], str | None] = _no_time
    timed: str | None = None
    period: bool = False
    read_back: tuple[ReadName, ...] | None = None
    shown: Callable[[DeviceFacts, DeviceValues], bool] = _always
    idle_only: bool = False
    needs: Literal["map", "recognition"] | None = None
    off_only: bool = False
    camera: CameraRow | None = None


def other_option(value: str | None) -> str | None:
    """Where a switch can go from its value; ``None`` for one that is no switch's."""
    return {"0": "1", "1": "0"}.get(value or "")


def blocked(
    setting: DeviceSetting,
    facts: DeviceFacts,
    *,
    option: str | None,
    task_running: bool,
) -> DeviceBlock | None:
    """Why a setting that the robot has cannot be changed now; ``None``: it can.

    The one rule for the row of the card and for the refusal of a change. What the
    robot does not tell of itself blocks nothing. ``option``: what it would become, the
    one asked for or for the row its ``other_option``; ``app_only`` belongs to turning
    it on alone. The options of the camera have a rule of their own (``camera_block``).
    """
    if setting.camera is not None:
        return _camera_blocked(
            setting.camera, facts, option=option, task_running=task_running
        )
    if setting.needs == "map" and facts.saves_map is False:
        return "map_not_saved"
    if setting.needs == "recognition" and facts.recognizes_obstacles is False:
        return "recognition_off"
    if setting.idle_only and task_running:
        return "task_running"
    if setting.off_only and option == "1":
        return "app_only"
    return None


def setting_groups() -> tuple[DeviceGroup, ...]:
    """The groups of the table, in its order."""
    return tuple(dict.fromkeys(setting.group for setting in DEVICE_SETTINGS))


def groups_reading(
    facts: DeviceFacts, names: Collection[ReadName]
) -> tuple[DeviceGroup, ...]:
    """The groups of the robot with a row that any of these reads is for."""
    return tuple(
        dict.fromkeys(
            setting.group
            for setting in robot_settings(facts)
            if any(name in names for name in setting.reads(facts))
        )
    )


def robot_settings(facts: DeviceFacts) -> tuple[DeviceSetting, ...]:
    """The settings the robot has, also those hidden now: what is read for them."""
    return tuple(setting for setting in DEVICE_SETTINGS if setting.present(facts))


def get_device_settings(
    facts: DeviceFacts, values: DeviceValues
) -> tuple[DeviceSetting, ...]:
    """The settings to show, in the card's order.

    Those the robot has and that are not hidden; one whose value core should have
    but does not is left out, one of our own reads stays while it is not read.
    """
    return tuple(
        setting
        for setting in robot_settings(facts)
        if setting.shown(facts, values)
        and (setting.reads(facts) or setting.value(facts, values) is not None)
    )


def _short_model(facts: DeviceFacts) -> str | None:
    return None if facts.model is None else facts.model.rsplit(".", 1)[-1]


def _text(code: int | None) -> str | None:
    return None if code is None else str(code)


def _choice(value: str | None, offered: list[str]) -> tuple[str, ...]:
    """The offered values, or none when the current one is not among them."""
    return tuple(offered) if value in offered else ()


def _one_number(items: object) -> int | None:
    """The number of a list with nothing else (``[50]``), else ``None``."""
    if isinstance(items, list) and len(items) == 1 and type(items[0]) is int:
        return items[0]
    return None


# A period of the day, as the row and the request have it: ``22:00-07:00``.


def period_params(period: str | None, *, at_least: int = 1) -> list[object]:
    """Start and end of a period as the robot takes them: hour, minute, hour, minute.

    ``ValueError`` for no period, and for one shorter than ``at_least`` minutes; an
    end before the start is the next day, and equal ends are no period.
    """
    match = _PERIOD.fullmatch(period or "")
    if match is None:
        raise ValueError("no period")
    sh, sm, eh, em = (int(part) for part in match.groups())
    if (eh * 60 + em - sh * 60 - sm) % _DAY_MINUTES < at_least:
        raise ValueError("too short")
    return [sh, sm, eh, em]


def period_text(sh: object, sm: object, eh: object, em: object) -> str | None:
    """The period of the robot's four numbers (``22:00-07:00``).

    ``None`` unless all four are times of day and the ends differ.
    """
    parts = (sh, sm, eh, em)
    if any(type(part) is not int for part in parts):
        return None
    text = "{:02}:{:02}-{:02}:{:02}".format(*parts)
    try:
        period_params(text)
    except ValueError:
        return None
    return text


# When the mop is washed.


def _smart_wash_value(_facts: DeviceFacts, values: DeviceValues) -> str | None:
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
    return _choice(_smart_wash_value(facts, values), offered)


def _build_smart_wash(
    option: str, _time: str | None, _facts: DeviceFacts, values: DeviceValues
) -> tuple[DeviceCommand, ...]:
    if option == ROOM:
        # The command carries both: the interval goes back as the robot has it.
        kept = values.wash_interval
        smart, interval = 1, _DEFAULT_WASH_INTERVAL if kept is None else kept
    else:
        smart, interval = 0, int(option)
    params: DeviceParams = {"smart_wash": smart, "wash_interval": interval}
    return ((RoborockCommand.SET_SMART_WASH_PARAMS.value, params),)


def _smart_wash_sent(
    values: DeviceValues, commands: Sequence[DeviceCommand]
) -> DeviceValues:
    [(_, sent)] = commands
    params = _answer(sent)
    return replace(
        values,
        smart_wash=cast(int, params["smart_wash"]),
        wash_interval=cast(int, params["wash_interval"]),
    )


# The settings with one code.


def _code_setting(  # noqa: PLR0913 - one argument per column of the table
    group: DeviceGroup,
    key: str,
    field: str,
    command: str,
    params: Callable[[int], DeviceParams],
    *,
    present: Callable[[DeviceFacts], bool],
    offered: Callable[[DeviceFacts], list[int]],
    read: ReadName | None = None,
    shown: Callable[[DeviceFacts, DeviceValues], bool] = _always,
    idle_only: bool = False,
    needs: Literal["map", "recognition"] | None = None,
    any_value: bool = False,
    off_only: bool = False,
) -> DeviceSetting:
    """A setting that is one code: ``field`` of the values, in ``params`` when sent.

    ``params``: an object, or a list with one, in which the code is the only number, or
    a list with the code alone. ``any_value``: it can be changed also from a value that
    is not offered.
    """

    def value(_facts: DeviceFacts, values: DeviceValues) -> str | None:
        return _text(getattr(values, field))

    def options(facts: DeviceFacts, values: DeviceValues) -> tuple[str, ...]:
        current, codes = value(facts, values), [str(code) for code in offered(facts)]
        if any_value and current is not None:
            return tuple(codes)
        return _choice(current, codes)

    def build(
        option: str, _time: str | None, _facts: DeviceFacts, _values: DeviceValues
    ) -> tuple[DeviceCommand, ...]:
        if off_only and option != "0":
            raise ValueError("only to be turned off")
        return ((command, params(int(option))),)

    def sent(values: DeviceValues, commands: Sequence[DeviceCommand]) -> DeviceValues:
        [(_, taken)] = commands
        code = _one_number(taken)
        if code is None:
            [code] = [item for item in _answer(taken).values() if type(item) is int]
        change: dict[str, Any] = {field: code}
        return replace(values, **change)

    return DeviceSetting(
        group=group,
        key=key,
        reads=_core_has_it if read is None else lambda _facts: (read,),
        commands=frozenset({command}),
        present=present,
        options=options,
        value=value,
        build=build,
        sent=sent,
        shown=shown,
        idle_only=idle_only,
        needs=needs,
        off_only=off_only,
    )


# The settings that are one bit of ``switch_status``.


def _with_switch(values: DeviceValues, bit: int, on: object) -> DeviceValues:
    """The values with one bit of ``switch_status`` changed, the others as known."""
    known = values.switch_status
    if known is None:
        return values
    return replace(values, switch_status=known | bit if on else known & ~bit)


def _switch_setting(  # noqa: PLR0913 - one argument per column of the table
    group: DeviceGroup,
    key: str,
    bit: int,
    command: str,
    *,
    present: Callable[[DeviceFacts], bool],
    shown: Callable[[DeviceFacts, DeviceValues], bool] = _always,
    needs: Literal["map", "recognition"] | None = None,
) -> DeviceSetting:
    """A setting that is on or off by one bit; a clean holds all of these back.

    So the robot's status is read right before a change, and the other bits, which
    belong to other settings, are those of that answer.
    """

    def value(_facts: DeviceFacts, values: DeviceValues) -> str | None:
        if values.switch_status is None:
            return None
        return "1" if values.switch_status & bit else "0"

    def sent(values: DeviceValues, commands: Sequence[DeviceCommand]) -> DeviceValues:
        [(_, taken)] = commands
        return _with_switch(values, bit, _answer(taken)["status"])

    return DeviceSetting(
        group=group,
        key=key,
        reads=lambda _facts: ("switch_status",),
        commands=frozenset({command}),
        present=present,
        options=lambda facts, values: _choice(value(facts, values), ["0", "1"]),
        value=value,
        build=lambda option, _time, _facts, _values: (
            (command, {"status": int(option)}),
        ),
        sent=sent,
        shown=shown,
        idle_only=True,
        needs=needs,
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


def _dry_status_value(_facts: DeviceFacts, values: DeviceValues) -> str | None:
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
    option: str, time: str | None, _facts: DeviceFacts, values: DeviceValues
) -> tuple[DeviceCommand, ...]:
    status = int(option)
    at = time if status == _DRY_SCHEDULED else None
    return (build_dryer(_dryer_of(values), status=status, at=at),)


def _dry_time_value(_facts: DeviceFacts, values: DeviceValues) -> str | None:
    return None if values.dryer is None else str(values.dryer.dry_time)


def _dry_time_options(facts: DeviceFacts, values: DeviceValues) -> tuple[str, ...]:
    if _short_model(facts) not in ROOM_WASH_MODELS - OTHER_DRY_TIMES_MODELS:
        return ()
    offered = [str(seconds) for seconds in _DRY_TIMES]
    return _choice(_dry_time_value(facts, values), offered)


def _build_dry_time(
    option: str, _time: str | None, _facts: DeviceFacts, values: DeviceValues
) -> tuple[DeviceCommand, ...]:
    return (build_dryer(_dryer_of(values), dry_time=int(option)),)


def _dryer_sent(
    values: DeviceValues, commands: Sequence[DeviceCommand]
) -> DeviceValues:
    [(_, sent)] = commands
    params = _answer(sent)
    on = cast(Mapping[str, int], params["on"])
    return replace(
        values,
        dryer=DryerSetting(
            status=cast(int, params["status"]),
            dry_time=on["dry_time"],
            cron=cast(str | None, params.get("cron")),
        ),
    )


# What the robot does on carpets.


def _has_carpet_mode(facts: DeviceFacts) -> bool:
    # Shown until the location is known.
    without = _short_model(facts) in _NO_CARPETS_US_MODELS and facts.location == "us"
    return facts.is_carpet_supported and not without


def vacuum_only_code(facts: DeviceFacts) -> int | None:
    """The code of "vacuum only" for the robot's region and model.

    Compared with the app plugin. ``None`` when the app does not offer it, and while
    the location is not known.
    """
    model = _short_model(facts)
    if facts.location is None:
        return None
    if facts.location == "de" and model not in _VACUUM_ONLY_1_DE_MODELS:
        return 3 if facts.is_carpet_deep_clean_supported else None
    if facts.location == "us" and model in _VACUUM_ONLY_3_US_MODELS:
        return 3
    return 1


def _carpet_mode_reads(facts: DeviceFacts) -> tuple[ReadName, ...]:
    names: list[ReadName] = ["carpet_clean_mode"]
    if facts.location is None:
        # First, as it decides whether the robot has the rows. Once for good.
        names.insert(0, "robot_location")
    if facts.is_carpet_custom_clean_supported:
        names.append("switch_status")
    return tuple(names)


def _carpet_mode_value(facts: DeviceFacts, values: DeviceValues) -> str | None:
    mode, switches = values.carpet_clean_mode, values.switch_status
    if facts.location is None or mode is None:
        return None
    if facts.is_carpet_custom_clean_supported:
        if switches is None:
            return None
        if switches & _CROSS_CARPET_BIT:
            return CROSS_ONLY
    return _CARPET_MODES.get(mode, f"mode_{mode}")


def _carpet_mode_options(facts: DeviceFacts, values: DeviceValues) -> tuple[str, ...]:
    # Without a code to go back to "vacuum only", a robot that has it has no choice.
    offered = [] if vacuum_only_code(facts) is None else [VACUUM_ONLY]
    offered.append("mop")
    if facts.is_carpet_custom_clean_supported:
        offered.append(CROSS_ONLY)
    offered.append("avoid")
    return _choice(_carpet_mode_value(facts, values), offered)


def _build_carpet_mode(
    option: str, _time: str | None, facts: DeviceFacts, _values: DeviceValues
) -> tuple[DeviceCommand, ...]:
    def cross(on: int) -> DeviceCommand:
        command = RoborockCommand.APP_SET_CROSS_CARPET_CLEANING_STATUS
        return command.value, {"status": on}

    if option == CROSS_ONLY:
        return (cross(1),)
    code = {"mop": 2, "avoid": 0, VACUUM_ONLY: vacuum_only_code(facts)}.get(option)
    if code is None:
        raise ValueError("no code of this mode")
    params: DeviceParams = {"carpet_clean_mode": code}
    mode = (RoborockCommand.SET_CARPET_CLEAN_MODE.value, params)
    return (mode, cross(0)) if facts.is_carpet_custom_clean_supported else (mode,)


def _carpet_mode_sent(
    values: DeviceValues, commands: Sequence[DeviceCommand]
) -> DeviceValues:
    for name, sent in commands:
        params = _answer(sent)
        if name == RoborockCommand.SET_CARPET_CLEAN_MODE.value:
            code = cast(int, params["carpet_clean_mode"])
            values = replace(values, carpet_clean_mode=code)
        else:
            values = _with_switch(values, _CROSS_CARPET_BIT, params["status"])
    return values


def _only_vacuums(facts: DeviceFacts, values: DeviceValues) -> bool:
    return _carpet_mode_value(facts, values) == VACUUM_ONLY


# The robot's own settings.


def volume_steps(model: str | None) -> range:
    """The volumes of a model by its short name (``a144``), both ends in."""
    first, last = _VOLUMES.get(model or "", _OTHER_VOLUMES)
    return range(first, last + 1, _VOLUME_STEP)


def _off_peak_value(_facts: DeviceFacts, values: DeviceValues) -> str | None:
    return _text(values.off_peak)


def _build_off_peak(
    option: str, time: str | None, _facts: DeviceFacts, _values: DeviceValues
) -> tuple[DeviceCommand, ...]:
    if option == "0":
        return ((RoborockCommand.CLOSE_VALLEY_ELECTRICITY_TIMER.value, []),)
    params = period_params(time, at_least=_OFF_PEAK_MINUTES)
    return ((RoborockCommand.SET_VALLEY_ELECTRICITY_TIMER.value, params),)


def _off_peak_sent(
    values: DeviceValues, commands: Sequence[DeviceCommand]
) -> DeviceValues:
    [(_, params)] = commands
    if not params:
        return replace(values, off_peak=0, off_peak_time=None)
    return replace(values, off_peak=1, off_peak_time=period_text(*params))


# Do not disturb: when, and what is suppressed then.


def dnd_keys(facts: DeviceFacts) -> tuple[str, ...]:
    """What do not disturb can suppress on this robot.

    To empty the bin or to dry the mop only with a dock that does so.
    """
    has = {"dust": facts.is_collectable, "dry": _has_drying(facts)}
    return tuple(key for key in DND_ACTIONS if has.get(key, True))


def _dnd_params(dnd: DndSetting, facts: DeviceFacts) -> dict[str, object]:
    """All the actions of this robot as it told them, which every change sends.

    ``ValueError`` when one is missing, or when it told one of a dock that is not
    known: left out, the robot might begin to empty or dry at night again. Only a known
    dock without the job leaves its action out.
    """
    known, keys = dict(dnd.actions), dnd_keys(facts)
    if any(name not in known for name in keys):
        raise ValueError("not every action known")
    if not facts.is_dock_known and any(name not in keys for name in known):
        raise ValueError("an action of a dock that is not known")
    return {name: known[name] for name in keys}


def build_dnd_actions(
    key: str, option: str, dnd: DndSetting, facts: DeviceFacts
) -> DeviceCommand:
    """Change one of the suppressed actions and send the others back as read.

    The command replaces them all: ``ValueError`` as ``_dnd_params``. 1 is suppressed.
    """
    params = _dnd_params(dnd, facts) | {key: int(option)}
    return RoborockCommand.SET_DND_TIMER_ACTIONS.value, params


def _dnd_value(_facts: DeviceFacts, values: DeviceValues) -> str | None:
    return None if values.dnd is None else str(values.dnd.enabled)


def _build_dnd(
    option: str, time: str | None, _facts: DeviceFacts, _values: DeviceValues
) -> tuple[DeviceCommand, ...]:
    if option == "0":
        return ((RoborockCommand.CLOSE_DND_TIMER.value, []),)
    return ((RoborockCommand.SET_DND_TIMER.value, period_params(time)),)


def _dnd_sent(values: DeviceValues, commands: Sequence[DeviceCommand]) -> DeviceValues:
    """The robot keeps the hours when it is turned off, and always the actions."""
    [(name, params)] = commands
    known = values.dnd or DndSetting(enabled=0, period=None)
    if name == RoborockCommand.SET_DND_TIMER.value:
        known = replace(known, enabled=1, period=period_text(*params))
    elif name == RoborockCommand.CLOSE_DND_TIMER.value:
        known = replace(known, enabled=0)
    else:
        taken = cast(dict[str, int], params)
        known = replace(known, actions=tuple(taken.items()))
    return replace(values, dnd=known)


def _dnd_action_setting(key: str) -> DeviceSetting:
    """One of the actions; the command carries all, so they are read right before it."""

    def value(_facts: DeviceFacts, values: DeviceValues) -> str | None:
        return None if values.dnd is None else _text(dict(values.dnd.actions).get(key))

    def options(facts: DeviceFacts, values: DeviceValues) -> tuple[str, ...]:
        if values.dnd is None:
            return ()
        try:
            _dnd_params(values.dnd, facts)
        except ValueError:
            return ()
        return ("0", "1")

    def shown(facts: DeviceFacts, values: DeviceValues) -> bool:
        on = values.dnd is not None and values.dnd.enabled == 1
        return on and value(facts, values) is not None

    def build(
        option: str, _time: str | None, facts: DeviceFacts, values: DeviceValues
    ) -> tuple[DeviceCommand, ...]:
        if values.dnd is None:
            raise ValueError("do not disturb is not read")
        return (build_dnd_actions(key, option, values.dnd, facts),)

    return DeviceSetting(
        group="robot",
        key=f"dnd_{key}",
        reads=lambda _facts: ("dnd",),
        commands=frozenset({RoborockCommand.SET_DND_TIMER_ACTIONS.value}),
        present=lambda facts: (
            facts.is_support_custom_dnd
            and not facts.has_dnd_list
            and key in dnd_keys(facts)
        ),
        options=options,
        value=value,
        build=build,
        sent=_dnd_sent,
        once=True,
        fresh=DndSetting,
        shown=shown,
    )


# The options of the camera: bits of one word, which core has; it is written whole.


def _camera_is_read_only(facts: DeviceFacts) -> bool:
    """Whether the camera word is shown but never written.

    One that is no word as we know it, or of a robot whose app does not ask for it.
    """
    word = facts.camera
    return (
        word is None
        or not 0 <= word <= MAX_WORD
        or not facts.product_features & _WORD_FEATURES
    )


def _camera_blocked(
    row: CameraRow, facts: DeviceFacts, *, option: str | None, task_running: bool
) -> DeviceBlock | None:
    """``blocked`` for an option of the camera; one that is only shown has no reason."""
    word = facts.camera
    if word is None or _camera_is_read_only(facts):
        return None
    return camera_block(
        row,
        word,
        on=not is_on(row, word) if option is None else option == "1",
        task_running=task_running,
        may_take_photos=facts.may_take_photos,
    )


# When a robot has each option.
_CAMERA_PRESENT: Final[Mapping[str, Callable[[DeviceFacts], bool]]] = {
    "obstacle_recognition": lambda facts: facts.is_ai_recognition_setting_supported,
    "pet_care": lambda facts: (
        ProductFeatures.AIRECOGNITION_PET in facts.product_features
    ),
    "fill_light": lambda facts: ProductFeatures.CAMERA_RGB in facts.product_features,
    "obstacle_photos": lambda facts: (
        ProductFeatures.REALTIMEVIDEO in facts.product_features
    ),
    "pet_photos": lambda facts: (
        facts.is_pet_snapshot_supported
        and {ProductFeatures.REALTIMEVIDEO, ProductFeatures.AIRECOGNITION_PET}
        <= facts.product_features
    ),
}


def _camera_setting(row: CameraRow) -> DeviceSetting:
    """One option of the camera; core has the word it is shown from."""

    def value(facts: DeviceFacts, _values: DeviceValues) -> str | None:
        if facts.camera is None:
            return None
        return "1" if is_on(row, facts.camera) else "0"

    def options(facts: DeviceFacts, _values: DeviceValues) -> tuple[str, ...]:
        return () if _camera_is_read_only(facts) else ("0", "1")

    def build(
        option: str, _time: str | None, facts: DeviceFacts, _values: DeviceValues
    ) -> tuple[DeviceCommand, ...]:
        word, on = facts.camera, option == "1"
        if word is None:
            raise ValueError("the camera word is not read")
        new = changed_word(row, word, on=on)
        if not may_become(row, word, new, on=on):
            raise ValueError("the camera word may not become this")
        return ((RoborockCommand.SET_CAMERA_STATUS.value, [new]),)

    return DeviceSetting(
        group="camera",
        key=row.key,
        reads=_core_has_it,
        commands=frozenset({RoborockCommand.SET_CAMERA_STATUS.value}),
        present=_CAMERA_PRESENT[row.key],
        options=options,
        value=value,
        build=build,
        # The word is no value of the settings: the source holds what was written.
        sent=lambda values, _commands: values,
        once=True,
        idle_only=row.idle_only,
        camera=row,
    )


# In the card's order.
DEVICE_SETTINGS: Final[tuple[DeviceSetting, ...]] = (
    DeviceSetting(
        group="dock",
        key="smart_wash",
        reads=_core_has_it,
        commands=frozenset({RoborockCommand.SET_SMART_WASH_PARAMS.value}),
        present=lambda facts: facts.is_washable,
        options=_smart_wash_options,
        value=_smart_wash_value,
        build=_build_smart_wash,
        sent=_smart_wash_sent,
    ),
    _code_setting(
        "dock",
        "wash_towel_mode",
        "wash_mode",
        RoborockCommand.SET_WASH_TOWEL_MODE.value,
        lambda code: {"wash_mode": code},
        present=lambda facts: facts.is_washable,
        offered=_wash_modes,
    ),
    _code_setting(
        "dock",
        "wash_water_temperature",
        "water_temperature",
        RoborockCommand.SET_WASH_WATER_TEMPERATURE.value,
        # The answer of the read says wash_water_temperature.
        lambda code: {"values": code},
        present=_has_water_temperature,
        offered=_water_temperatures,
        read="wash_water_temperature",
    ),
    _code_setting(
        "dock",
        "cleaning_fluid",
        "cleaning_fluid",
        RoborockCommand.SET_AUTO_DELIVERY_CLEANING_FLUID.value,
        lambda code: {"status": code},
        present=_has_cleaning_fluid,
        offered=lambda facts: (
            [0, 1, 3] if facts.is_clean_fluid_delivery_supported else [0, 1]
        ),
        read="cleaning_fluid",
    ),
    _code_setting(
        "dock",
        "dust_collection_switch",
        "dust_switch",
        RoborockCommand.SET_DUST_COLLECTION_SWITCH_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: facts.is_collectable,
        offered=lambda facts: (
            [0, 1, 2] if facts.is_auto_collection_2_supported else [0, 1]
        ),
    ),
    _code_setting(
        "dock",
        "dust_collection_mode",
        "dust_mode",
        RoborockCommand.SET_DUST_COLLECTION_MODE.value,
        lambda code: {"mode": code},
        present=_has_dust_modes,
        offered=lambda _facts: [0, 1, 2, 4],
    ),
    DeviceSetting(
        group="dock",
        key="dry_status",
        reads=lambda _facts: ("dryer",),
        commands=frozenset({RoborockCommand.APP_SET_DRYER_SETTING.value}),
        present=_has_drying,
        options=_dry_status_options,
        value=_dry_status_value,
        build=_build_dry_status,
        sent=_dryer_sent,
        once=True,
        fresh=DryerSetting,
        time=_dry_status_time,
        timed=str(_DRY_SCHEDULED),
    ),
    DeviceSetting(
        group="dock",
        key="dry_time",
        reads=lambda _facts: ("dryer",),
        commands=frozenset({RoborockCommand.APP_SET_DRYER_SETTING.value}),
        present=_has_drying,
        options=_dry_time_options,
        value=_dry_time_value,
        build=_build_dry_time,
        sent=_dryer_sent,
        once=True,
        fresh=DryerSetting,
    ),
    DeviceSetting(
        group="carpet",
        key="carpet_mode",
        reads=_carpet_mode_reads,
        commands=frozenset(
            {
                RoborockCommand.SET_CARPET_CLEAN_MODE.value,
                RoborockCommand.APP_SET_CROSS_CARPET_CLEANING_STATUS.value,
            }
        ),
        present=_has_carpet_mode,
        options=_carpet_mode_options,
        value=_carpet_mode_value,
        build=_build_carpet_mode,
        sent=_carpet_mode_sent,
        # Another mode may turn the other options of the carpets off.
        read_back=(
            "carpet_clean_mode",
            "switch_status",
            "carpet_side_brush",
            "carpet_wires",
        ),
        idle_only=True,
        needs="map",
    ),
    _switch_setting(
        "carpet",
        "carpet_first",
        _CARPET_FIRST_BIT,
        _SET_CARPET_FIRST,
        present=lambda facts: (
            _has_carpet_mode(facts) and facts.is_setting_carpet_first_supported
        ),
        shown=_only_vacuums,
        needs="map",
    ),
    _code_setting(
        "carpet",
        "carpet_boost",
        "carpet_boost",
        RoborockCommand.SET_CARPET_MODE.value,
        lambda code: [{"enable": code}],
        present=lambda facts: (
            _has_carpet_mode(facts)
            and _short_model(facts) not in _NO_CARPET_BOOST_MODELS
        ),
        offered=lambda facts: (
            [0, 1] if facts.is_no_need_carpet_press_set_supported else []
        ),
        read="carpet_boost",
        shown=_only_vacuums,
        idle_only=True,
        needs="map",
    ),
    _code_setting(
        "carpet",
        "carpet_deep_clean",
        "carpet_deep_clean",
        RoborockCommand.APP_SET_CARPET_DEEP_CLEAN_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: (
            _has_carpet_mode(facts) and facts.is_carpet_deep_clean_supported
        ),
        offered=lambda _facts: [0, 1],
        read="carpet_deep_clean",
        shown=_only_vacuums,
        idle_only=True,
        needs="map",
    ),
    _code_setting(
        "carpet",
        "carpet_side_brush",
        "carpet_side_brush",
        RoborockCommand.APP_SET_ROBOT_SETTING.value,
        # 1: the brush stays down on carpets.
        lambda code: {"name": SIDE_BRUSH_SETTING, "status": code},
        present=lambda facts: (
            _has_carpet_mode(facts)
            and facts.is_side_brush_lift_carpet_supported
            and not facts.is_carpet_shape_type_supported
        ),
        offered=lambda _facts: [0, 1],
        read="carpet_side_brush",
        shown=_only_vacuums,
        idle_only=True,
        needs="map",
    ),
    _code_setting(
        "carpet",
        "carpet_wires",
        "carpet_wires",
        RoborockCommand.APP_SET_ROBOT_SETTING.value,
        lambda code: {"name": WIRES_SETTING, "status": code},
        present=lambda facts: (
            _has_carpet_mode(facts) and facts.is_detect_wire_carpet_supported
        ),
        offered=lambda _facts: [0, 1],
        read="carpet_wires",
        shown=_only_vacuums,
        idle_only=True,
        needs="map",
    ),
    _code_setting(
        "floor",
        "clean_direction",
        "clean_direction",
        RoborockCommand.APP_SET_ROBOT_SETTING.value,
        lambda code: {"name": CLEAN_DIRECTION_SETTING, "status": code},
        present=lambda facts: facts.is_clean_direct_status_supported,
        offered=lambda _facts: [0, 1, 2],
        read="clean_direction",
    ),
    _code_setting(
        "floor",
        "remove_mop",
        "remove_mop",
        RoborockCommand.APP_SET_ROBOT_SETTING.value,
        lambda code: {"name": REMOVE_MOP_SETTING, "status": code},
        present=lambda facts: facts.is_auto_tear_down_mop_supported,
        offered=lambda _facts: [0, 1],
        read="remove_mop",
    ),
    _code_setting(
        "floor",
        "side_brush_reach",
        "side_brush_reach",
        RoborockCommand.SET_RIGHT_BRUSH_STRETCH_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: facts.is_right_brush_stretch_supported,
        offered=lambda _facts: [0, 1],
        read="side_brush_reach",
    ),
    _code_setting(
        "floor",
        "mop_reach",
        "mop_reach",
        RoborockCommand.SET_STRETCH_TAG_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: facts.is_corner_mop_stretch_supported,
        offered=lambda _facts: [0, 1],
        read="mop_reach",
    ),
    _code_setting(
        "floor",
        "gap_clean",
        "gap_clean",
        RoborockCommand.SET_GAP_DEEP_CLEAN_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: facts.is_gap_deep_clean_supported,
        offered=lambda _facts: [0, 1],
        read="gap_clean",
        idle_only=True,
    ),
    _switch_setting(
        "floor",
        "mop_again",
        _MOP_AGAIN_BIT,
        RoborockCommand.APP_SET_DIRTY_REPLENISH_CLEAN_STATUS.value,
        present=lambda facts: facts.is_dirty_replenish_clean_supported,
    ),
    _code_setting(
        "floor",
        "heavy_dirt",
        "heavy_dirt",
        RoborockCommand.SET_DIRTY_OBJECT_DETECT_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: facts.is_dirty_object_detect_supported,
        offered=lambda _facts: [0, 1],
        read="heavy_dirt",
        idle_only=True,
    ),
    _code_setting(
        "floor",
        "pet_things",
        "pet_things",
        RoborockCommand.SET_PET_SUPPLIES_DEEP_CLEAN_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: facts.is_pet_supplies_deep_clean_supported,
        offered=lambda _facts: [0, 1],
        read="pet_things",
        idle_only=True,
    ),
    _code_setting(
        "floor",
        "collision",
        "collision",
        RoborockCommand.SET_COLLISION_AVOID_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: facts.is_avoid_collision_mode_supported,
        offered=lambda facts: (
            [1, 2] if facts.is_two_gears_no_collision_supported else [0, 1, 2]
        ),
        needs="recognition",
    ),
    _code_setting(
        "robot",
        "volume",
        "volume",
        RoborockCommand.CHANGE_SOUND_VOLUME.value,
        lambda code: [code],
        present=lambda _facts: True,
        offered=lambda facts: list(volume_steps(_short_model(facts))),
        # Core takes every volume from 0 to 100.
        any_value=True,
    ),
    _code_setting(
        "robot",
        "voice_assistant",
        "voice_assistant",
        _SET_VOICE_ASSISTANT,
        lambda code: {"data": code},
        present=lambda facts: facts.is_voice_control_supported,
        offered=lambda _facts: [0, 1],
        read="voice_assistant",
        # In the app turning it on comes with a consent to collect voice data.
        off_only=True,
    ),
    _code_setting(
        "robot",
        "assistant_light",
        "assistant_light",
        RoborockCommand.SET_AP_MIC_LED_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: facts.is_voice_control_led_supported,
        offered=lambda _facts: [0, 1],
        read="assistant_light",
    ),
    _code_setting(
        "robot",
        "child_lock",
        "child_lock",
        RoborockCommand.SET_CHILD_LOCK_STATUS.value,
        lambda code: {"lock_status": code},
        present=lambda facts: facts.is_set_child_supported,
        offered=lambda _facts: [0, 1],
    ),
    _code_setting(
        "robot",
        "button_light",
        "button_light",
        RoborockCommand.SET_LED_STATUS.value,
        lambda code: [code],
        present=lambda facts: facts.is_led_status_switch_supported,
        offered=lambda _facts: [0, 1],
        # Core has a value of it that it never reads.
        read="button_light",
    ),
    _code_setting(
        "robot",
        "status_light",
        "status_light",
        RoborockCommand.SET_FLOW_LED_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: facts.is_flow_led_setting_supported,
        offered=lambda _facts: [0, 1],
    ),
    DeviceSetting(
        group="robot",
        key="off_peak",
        reads=_core_has_it,
        commands=frozenset(
            {
                RoborockCommand.SET_VALLEY_ELECTRICITY_TIMER.value,
                RoborockCommand.CLOSE_VALLEY_ELECTRICITY_TIMER.value,
            }
        ),
        present=lambda facts: facts.is_supported_valley_electricity,
        options=lambda facts, values: _choice(
            _off_peak_value(facts, values), ["0", "1"]
        ),
        value=_off_peak_value,
        build=_build_off_peak,
        sent=_off_peak_sent,
        time=lambda values: values.off_peak_time if values.off_peak == 1 else None,
        timed="1",
        period=True,
    ),
    _code_setting(
        "robot",
        "offline_map",
        "offline_map",
        RoborockCommand.SET_OFFLINE_MAP_STATUS.value,
        lambda code: {"status": code},
        present=lambda facts: facts.is_offline_map_supported,
        offered=lambda _facts: [0, 1],
        read="offline_map",
    ),
    DeviceSetting(
        group="robot",
        key="dnd",
        reads=lambda _facts: ("dnd",),
        commands=frozenset(
            {
                RoborockCommand.SET_DND_TIMER.value,
                RoborockCommand.CLOSE_DND_TIMER.value,
            }
        ),
        present=lambda facts: not facts.has_dnd_list,
        options=lambda facts, values: _choice(_dnd_value(facts, values), ["0", "1"]),
        value=_dnd_value,
        build=_build_dnd,
        sent=_dnd_sent,
        time=lambda values: None if values.dnd is None else values.dnd.period,
        timed="1",
        period=True,
    ),
    *(_dnd_action_setting(key) for key in ("vol", "led", "dust", "dry", "resume")),
    *(_camera_setting(row) for row in CAMERA_ROWS),
)


# The answers of the reads: an object, or a list with one. The errors hold
# nothing of the answer. ``type`` rather than ``isinstance``: a boolean is no code.


def _answer(response: object) -> dict[str, object]:
    """The one object of an answer or of parameters, empty when it has none."""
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


def parse_robot_location(response: object) -> str:
    """The robot's region in an ``app_get_init_status`` answer, in lower case.

    Nothing else of the answer is taken. ``ValueError`` without one.
    """
    info = _answer(response).get("local_info")
    location = info.get("location") if isinstance(info, dict) else None
    if not isinstance(location, str) or not location:
        raise ValueError("no location")
    return location.lower()


def parse_carpet_clean_mode(response: object) -> int:
    """The code of a ``get_carpet_clean_mode`` answer, else ``ValueError``."""
    return _parse_code(response, "carpet_clean_mode", "carpet mode")


def parse_robot_status(response: object) -> RobotStatus:
    """What a change needs of a whole status; switches it leaves out are 0.

    ``ValueError`` for an answer without a ``state``, which is no whole status.
    """
    answer = _answer(response)

    def code(name: str) -> int | None:
        value = answer.get(name)
        return value if type(value) is int else None

    state, switches = code("state"), answer.get("switch_status", 0)
    if state is None or type(switches) is not int:
        raise ValueError("no whole status")
    return RobotStatus(
        state=state,
        in_cleaning=code("in_cleaning"),
        in_fresh_state=code("in_fresh_state"),
        switch_status=switches,
        camera_status=code("camera_status"),
    )


def parse_switch_status(response: object) -> int:
    """The number of the switches in a whole status, else ``ValueError``."""
    return parse_robot_status(response).switch_status


def parse_carpet_boost(response: object) -> int:
    """The code of a ``get_carpet_mode`` answer, else ``ValueError``."""
    return _parse_code(response, "enable", "carpet boost")


def parse_setting_status(response: object) -> int:
    """The ``status`` that the read of one setting answers, else ``ValueError``."""
    return _parse_code(response, "status", "status of a setting")


def parse_voice_assistant(response: object) -> int:
    """The code of a ``get_voice_service_switch`` answer, else ``ValueError``."""
    return _parse_code(response, "data", "voice assistant setting")


def parse_button_light(response: object) -> int:
    """The one number of a ``get_led_status`` answer, else ``ValueError``."""
    code = _one_number(response)
    if code is None:
        raise ValueError("no button light setting")
    return code


def parse_offline_map(response: object) -> int:
    """Bit 0 of a ``get_offline_map_status`` answer, else ``ValueError``.

    The other bits of the number are of other settings.
    """
    return _parse_code(response, "common_switch_status", "offline map setting") & 1


def parse_dnd(response: object) -> DndSetting:
    """Do not disturb in a ``get_dnd_timer`` answer.

    ``ValueError`` unless it says whether it is on. An action with another value than 0
    or 1 counts as not told, and hours that are no period as none.
    """
    answer = _answer(response)
    enabled = answer.get("enabled")
    if type(enabled) is not int or enabled not in {0, 1}:
        raise ValueError("no do not disturb setting")
    told = answer.get("actions")
    actions: dict[str, object] = told if isinstance(told, dict) else {}
    return DndSetting(
        enabled=enabled,
        period=period_text(
            answer.get("start_hour"),
            answer.get("start_minute"),
            answer.get("end_hour"),
            answer.get("end_minute"),
        ),
        actions=tuple(
            (key, code)
            for key in DND_ACTIONS
            if type(code := actions.get(key)) is int and code in {0, 1}
        ),
    )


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
