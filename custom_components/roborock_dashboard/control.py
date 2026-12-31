"""The control command: what the integration may write to a vacuum, and how.

The second path of the writes (ARCHITECTURE.md, "Writes to the vacuum"): a
signed-in user's request (the card's ``roborock_dashboard/control``), or for three
settings of the dock a call of an action on their entities (``select.py``), also by an
automation, is checked against the allowlist ``RULES``, each of whose rows names its
action, the
robot commands it may send and the builder that checks the request and makes
them. Anything else is answered ``not_allowed`` and sends nothing. This module
validates and builds; the manager's control slot decides when, and
``source.py`` sends. It has no Home Assistant I/O of its own.

Each row comes with its own pull request, the owner's yes on it, and its pins
in ``tests/integration/test_control.py`` and ``tests/sim/commands.py``. The rows
now: ``set_setting`` (the cleaning settings and the passes, as the Roborock app
sends them; the rules are those of ``parsing/clean_modes.py``), ``rooms``
(a clean of the chosen rooms of the current map, as the app starts it),
``zones`` (a clean of zones drawn on the current map, as the app starts it),
``reset_part`` (a part's counter starts again, as the app resets it),
``order`` (the cleaning order of the rooms of the current map, as the app
stores it), ``set_room_settings`` (the settings of some rooms, sent with those of
all others, as the robot takes only the whole table), ``reset_room_settings`` (those of
all rooms are deleted), ``custom_rooms`` (a clean of
chosen rooms, each with its own settings, as the app starts it in Customize),
``custom_zones`` (the same of drawn zones, with one set of settings for them all),
``whole_home`` (a clean of the whole home, as the app starts it),
``skip`` (the robot leaves the place it cleans, as the app skips it),
``add_area`` (one more area for the clean that runs, as the app adds it),
``back_to_clean`` (a robot on its way to the dock, or one that stayed on it in the
middle of a clean, goes on with that clean, as the app's button does), ``clean_tray``
and ``drain_tank`` (the dock cleans its tray,
or drains the robot's own tank, as the app starts them), ``switch_schedule`` and
``delete_schedule`` (a schedule that the robot keeps is turned on or off, or deleted, as
the app does it), ``save_schedule`` (one is made or changed, as the app stores it, and
turned off again when the robot stored another time or place) and ``set_device_setting``
(a setting of the vacuum or its dock, as the
app sends it: a row for each, ``DEVICE_RULES``, made from the table of
``parsing/device_settings.py``).
"""

from __future__ import annotations

import asyncio
import contextlib
import copy
import logging
import math
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field, replace
from datetime import date, datetime, time, timedelta
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Final, Literal, cast

from roborock import RoborockInCleaning, RoborockStateCode

from .activity import (
    answers_task,
    is_clean_open,
    is_cleaning,
    read_attr,
)
from .const import (
    CAMERA_READ_BACK_SECONDS,
    MAX_ORDER_ROOMS,
    MAX_ROOM_ID,
    MAX_SCHEDULES,
    MAX_ZONES,
    MIN_ZONE_MM,
    SCHEDULE_CONTROL_SECONDS,
    SCHEDULE_ID_DIGITS,
    SCHEDULE_MARGIN_SECONDS,
    SCHEDULE_OFF_SECONDS,
    SCHEDULE_READ_BACK_LATE_SECONDS,
    SCHEDULE_READ_BACK_SECONDS,
    SEND_ONCE_SECONDS,
    SEQUENCE_FRESH_SECONDS,
)
from .live import cleaning_values
from .manager import ControlSlotRefusal
from .parsing import (
    CLEANING_STATES,
    DEVICE_SETTINGS,
    MM_PER_CELL,
    ROOM_LETTERS,
    DeviceAnswer,
    DeviceFacts,
    DeviceSetting,
    DeviceValues,
    DndSetting,
    DryerSetting,
    ReadName,
    RobotStatus,
    blocked,
    cell_letters,
    get_device_settings,
    with_answers,
)
from .parsing.camera_status import CameraRow, changed_word, is_on
from .parsing.clean_modes import (
    APP_MODE_ORDER,
    SEQ_TYPE_CLEAN_THEN_MOP,
    SEQUENCE_COMMAND,
    VAC_THEN_MOP,
    AppMode,
    CleaningMode,
    CleanStatus,
    SettingKey,
    get_app_mode,
    get_app_modes,
    get_mode_button_codes,
    get_mode_button_commands,
    get_reported_special_mode,
    get_setting_options,
    has_vac_then_mop,
    is_unresolvable_water_level,
)
from .parsing.device_settings import DeviceBlock
from .parsing.dock_task import DockActionRefusal, DockTask, action_refusal
from .parsing.room_settings import (
    RoomTable,
    RoomValues,
    changed_table,
    check_values,
    holds_changes,
    room_start,
    segment_of,
    table_version,
    values_of,
    zone_corners,
    zone_start,
)
from .parsing.schedules import (
    CleanPlan,
    Difference,
    Once,
    ScheduleShape,
    SentSchedule,
    TurnOnBlock,
    UnsureSave,
    Weekly,
    When,
    change_of,
    cron_of,
    edit_of,
    in_full,
    is_stray,
    kind_of,
    made_of,
    offered,
    once_on,
    parse_cron,
    plan_of,
    same_content,
    schedule_params,
    schedule_version,
    set_timer_params,
    turn_on_block,
)
from .parsing.timers import MAX_ID_LENGTH, CleanTimer, UnreadTimer
from .source import ControlAnswerError, ControlFeatures, ControlTimeout
from .util import short_id

if TYPE_CHECKING:
    from .manager import RoomSettingsAnswer, ShownCodes, VacuumManager
    from .parsing import MapRooms

__all__ = [
    "ACTIONS",
    "COMMANDS",
    "DEVICE_RULES",
    "PART_FIELDS",
    "RULES",
    "SETTING_KEYS",
    "CommandRule",
    "ControlCode",
    "ControlContext",
    "ControlFeatures",
    "ControlRefused",
    "ControlResult",
    "RefusalReason",
    "SequenceNeeded",
    "async_control",
    "rule_of",
]

_LOGGER = logging.getLogger(__name__)

# The actions a client may ask for; each has its schema in ``websocket.py``.
ACTIONS: Final = (
    "set_setting",
    "rooms",
    "zones",
    "reset_part",
    "order",
    "set_room_settings",
    "reset_room_settings",
    "custom_rooms",
    "custom_zones",
    "whole_home",
    "skip",
    "add_area",
    "back_to_clean",
    "set_device_setting",
    "clean_tray",
    "drain_tank",
    "switch_schedule",
    "delete_schedule",
    "save_schedule",
)
# The settings of ``set_setting``, named as on both sides.
SETTING_KEYS: Final = ("mode", "fan", "water", "route", "passes")
# The parts of ``reset_part``, named as the card names them, and the robot's
# counter of each (the library's consumables).
PART_FIELDS: Final[Mapping[str, str]] = MappingProxyType(
    {
        "filter": "filter_work_time",
        "main_brush": "main_brush_work_time",
        "side_brush": "side_brush_work_time",
        "sensor": "sensor_dirty_time",
        "strainer": "strainer_work_times",
        "dock_brush": "cleaning_brush_work_times",
    }
)

# The answer of a control. ``timeout``: it may have been carried out, also after
# a failure of the library (delivery unknown); never retried. ``partial``: the
# first of two or three commands went through, a later one did not (the answer
# names both sides). ``failed``: the robot's error answer. ``saved_differently``: the
# robot stored a schedule otherwise than asked (the answer says how).
type ControlCode = Literal[
    "ok",
    "not_allowed",
    "refused",
    "busy",
    "unavailable",
    "timeout",
    "partial",
    "failed",
    "saved_differently",
]
# Why a request was refused; only with ``refused``. ``admins_only`` is the websocket's
# (``ws_control``) and the selects' (``select.py``), before any rule is asked, as the
# rules know no user; but what a
# schedule starts only the robot's answer tells, so its row raises it too, by a flag of
# the request that the websocket adds.
type RefusalReason = Literal[
    "map_changed",
    "not_offered",
    "custom_per_room",
    "robot_busy",
    "too_many",
    "too_small",
    "outside_map",
    "place_changed",
    "nothing_to_resume",
    "not_docked",
    "dock_busy",
    "dirty_tank",
    "map_not_saved",
    "recognition_off",
    "task_running",
    "settings_changed",
    "not_custom",
    "app_only",
    "camera_busy",
    "pet_care_off",
    "photos_off",
    "admins_only",
    "time_passed",
]

# The settings a ``partial`` answer names: those of a cleaning mode (the card's
# ``ControlSetting``), and the one setting of ``DEVICE_RULES`` with two commands.
type PartialSetting = Literal["fan", "water", "route", "carpet_mode"]
type Params = list[object] | dict[str, object]
type RobotCommand = tuple[str, Params]
# A read of the robot before a build, for the request it is made for.
type ReadBefore = Callable[[VacuumManager, Mapping[str, object]], Awaitable[object]]


@dataclass(frozen=True)
class ControlContext:
    """What a rule checks a request against: the robot as it is known now.

    ``status`` is core's status trait, ``known`` its suction, water, route and
    passes with what our last controls set and core does not show yet
    (``VacuumManager.known_codes``; ``None``: core's status alone), ``maybe``
    the same with what the robot may have instead, after a command without an
    answer (``None``: nothing is unsure),
    ``smart_plan`` whether the robot is in SmartPlan, or may be
    (``VacuumManager.may_be_in_smart_plan``), ``map_flag`` the current map (``None``
    without one), ``sequence`` the robot's cleaning sequence (``seq_type``) if
    it was read a moment ago, else ``None``, and ``answer`` our own
    ``get_status`` of a moment ago, while no control sent anything since and
    no core update came. ``rooms``: the rooms of the current map as of core's
    last update (those the card was given), ``None`` without them.
    ``start_watched``: a start of ours (a clean of rooms, zones or the whole home)
    went through and neither core nor the robot's state shows its clean yet.
    ``dock_watched``: an action of the dock was sent and core does not show it yet.
    ``consumables``: the counters of the parts that core holds, by the robot's
    field; ``None`` for one the robot does not report.
    ``place``: where the last live read found the robot, a room or an added area.
    ``device_facts`` and ``device``, for a setting of ``DEVICE_RULES`` only: what the
    vacuum and its dock can do, and the values with what our last controls set
    (``VacuumManager.known_device_values``). ``fresh``: the setting that the read of
    this very request answered, by the name of the read; never one of an earlier
    request. ``task_running``, for the same rows: whether a
    clean runs or begins, by what is known (``VacuumManager.task_running``);
    ``robot``: the robot's own status as the read of this very request answered it.
    ``table``: the settings of each room, only as the read of this very request
    answered them, never from memory. ``location``: the robot's region, if it is known.
    ``camera_word``: the camera word that both reads of this very request gave; ``None``
    without them, and then no word is written, whatever ``device_facts`` knows.
    ``schedule``: the schedule of the request, only as the read of this very request
    found it. ``schedules_on_robot``: whether the robot itself keeps its schedules,
    ``None`` until it told. ``patrols``: the ids of the patrols in the list as last
    read. ``unsure_saves``: the saves of a schedule that no read confirmed yet, by id.
    """

    features: ControlFeatures
    status: object
    map_flag: int | None
    sequence: int | None = None
    answer: CleanStatus | None = None
    rooms: MapRooms | None = None
    start_watched: bool = False
    dock_watched: bool = False
    known: ShownCodes | None = None
    maybe: ShownCodes | None = None
    smart_plan: bool = False
    consumables: Mapping[str, int | None] = field(default_factory=dict)
    place: int | None = None
    device_facts: DeviceFacts | None = None
    device: DeviceValues = field(default_factory=DeviceValues)
    fresh: Mapping[ReadName, DeviceAnswer] = field(default_factory=dict)
    task_running: bool = False
    robot: RobotStatus | None = None
    table: RoomTable | None = None
    location: str | None = None
    camera_word: int | None = None
    schedule: _ReadSchedule | None = None
    schedules_on_robot: bool | None = None
    patrols: frozenset[str] = frozenset()
    unsure_saves: Mapping[str, UnsureSave] = field(default_factory=dict)

    @property
    def codes(self) -> tuple[int | None, int | None, int | None]:
        """Suction, water and route: our own answer of a moment ago, else known.

        The one source of these for the checks and the builders of the rows.
        """
        answer = self.answer
        if answer is not None:
            return answer.fan_power, answer.water_box_mode, answer.mop_mode
        return self._known[:3]

    @property
    def passes(self) -> int | None:
        """The passes the robot keeps, by the same sources."""
        answer = self.answer
        if answer is not None and answer.repeat is not None:
            return answer.repeat
        return self._known[3]

    @property
    def _known(self) -> ShownCodes:
        return cleaning_values(self.status) if self.known is None else self.known


@dataclass(frozen=True)
class CommandRule:
    """One row of the allowlist.

    ``sends``: the robot commands the row may send; a build that makes any
    other is not sent. ``build`` checks the request against the context and
    returns the commands in order, or raises ``ControlRefused``, or
    ``SequenceNeeded`` when it needs the robot's cleaning sequence read first.
    ``describe``: how the built commands go, for the debug log (counts only,
    no value of the request); ``None`` logs nothing.
    ``cleaning``: whether the row may change the cleaning settings. One that
    may not (``reset_part``, say) leaves what is known of them alone.
    ``before``: a read of the robot that must succeed before the build; without
    an answer the request is ``unavailable`` and nothing goes. A status it gives
    is the context's ``answer``, whatever its age, a setting of the vacuum its
    ``fresh``, the status before a setting its ``robot``, the settings of each room its
    ``table``, a schedule its ``schedule``.
    ``check``: what core's status or the request itself refuses already, before
    that read is made; ``build`` checks it again after it.
    ``once``: carried out twice the command would do more than asked, so it is
    given up before the library sends it again (``Source.async_send``).
    ``follow``: one live read follows a command that may have been carried out
    (``VacuumManager.note_action``). ``read_back_unsent``: whether core is asked
    for its read-back also when nothing is to be sent, by core's status and the
    answer of the read before: only while the first still shows what the second
    denies, so that refused requests do not bring core's poll forward.
    ``read_back_unanswered``: core is asked for it also when the command got no
    answer, so that the card soon shows whether the robot began.
    ``waits``: while another control holds the slot, the request may wait for it
    within its 5 s instead of being ``busy`` at once. Only for a setting, which
    done later still does what the user chose; a start or an action does not.
    ``device``: the setting of the vacuum or its dock the row changes. The manager is
    told what became of it, and one that core does not have is read back by us.
    ``dock``: the job of the dock the row starts. The manager watches it from right
    before it is sent (``VacuumManager.note_dock_action``).
    ``table``: the row goes by the settings of each room, which ``before`` reads. Each
    answer of it carries them when they are known after it
    (``ControlResult.room_settings``).
    ``schedule``: the row changes a schedule that the robot keeps. What ``before`` and
    the read-back find is told to the manager, and the read-back decides
    (``_async_run_schedule``, ``_async_run_save``).
    """

    action: str
    sends: frozenset[str]
    build: Callable[[ControlContext, Mapping[str, object]], list[RobotCommand]]
    describe: Callable[[list[RobotCommand]], str] | None = None
    cleaning: bool = True
    check: Callable[[ControlContext, Mapping[str, object]], object] | None = None
    before: ReadBefore | None = None
    once: bool = False
    follow: bool = False
    read_back_unsent: Callable[[object, CleanStatus], bool] | None = None
    read_back_unanswered: bool = False
    waits: bool = False
    device: DeviceSetting | None = None
    dock: DockTask | None = None
    table: bool = False
    schedule: bool = False


@dataclass(frozen=True)
class _ReadTable:
    """The settings of each room as a row's ``before`` read them."""

    table: RoomTable


@dataclass(frozen=True)
class _ReadFresh:
    """A setting of the vacuum as a row's ``before`` read it."""

    name: ReadName
    answer: DeviceAnswer


@dataclass(frozen=True)
class _ReadCamera:
    """The robot's status and its camera word, which both reads gave alike."""

    status: RobotStatus
    word: int


@dataclass(frozen=True)
class _ReadSchedule:
    """A schedule as a row's ``before`` read it; ``None``: the robot does not have it.

    ``ids``: those of the list, when it was read. ``now``: the wall time of the vacuum,
    when the build needs it; ``None`` also for a zone that nobody knows. ``now_failed``:
    its zone was not answered, which only the build tells, as not every one needs it.
    """

    timer: CleanTimer | UnreadTimer | None
    ids: tuple[str, ...] | None = None
    now: datetime | None = None
    now_failed: bool = False


# What a read of a control found of a schedule.
type _Found = CleanTimer | UnreadTimer | Literal["gone"]

# What a read of a control gave that its context takes.
type _ReadAnswer = (
    CleanStatus | _ReadFresh | RobotStatus | _ReadTable | _ReadCamera | _ReadSchedule
)


class CameraWordsDiffer(Exception):
    """The two reads before a change gave two camera words: one of them is old."""


class ControlRefused(Exception):
    """A rule refused a request; nothing is sent.

    ``detail``: which check refused it, for the debug log only (no value of
    the request).
    """

    def __init__(self, reason: RefusalReason, detail: str | None = None) -> None:
        super().__init__(reason)
        self.reason: RefusalReason = reason
        self.detail = detail


class SequenceNeeded(Exception):
    """A rule needs the robot's cleaning sequence, which is not known now."""


class WaterNeeded(SequenceNeeded):
    """A rule needs the robot's water: core's status holds an old level.

    The same read as for the sequence (our own ``get_status``). Goes with
    ``is_unresolvable_water_level`` when core ships python-roborock 7.29.1.
    """


class NotRead(Exception):
    """A rule needs something that the read of this request did not get."""


class AlreadySet(Exception):
    """The robot already is as the request asks: nothing is sent."""


# The states in which the app offers no change of a setting: the robot updates,
# builds a map, is in error, offline, shutting down, locked, on patrol, driven by
# hand or by remote, going to a spot, in a voice call, stopping the air drying or
# in its egg state; and while it is being located (``is_locating``, below). An
# unknown state is refused too: a code the library does not know is ``unknown``.
# The library of Home Assistant 2027.1 has names for four such codes, and they stay
# refused: the robot dances, tidies up, or its arm is steered or drawn in.
_BUSY_STATES: Final = frozenset(
    {
        "unknown",
        "error",
        "shutting_down",
        "updating",
        "remote_control_active",
        "manual_mode",
        "patrol",
        "going_to_target",
        "in_call",
        "mapping",
        "device_offline",
        "locked",
        "air_drying_stopping",
        "egg_attack",
        "dancing_mode",
        "sorting_items",
        "remote_control_to_pick_up",
        "retracting_the_arm",
    }
)
# The command of each single setting, as the app sends it on the Saros 10R
# (the owner-approved rule: one setting with its own command, on every model).
_SINGLE_COMMANDS: Final[dict[str, str]] = {
    "fan": "set_custom_mode",
    "water": "set_water_box_custom_mode",
    "route": "set_mop_mode",
}
PASSES_COMMAND: Final = "set_clean_repeat_times"


def _code(option: object) -> int:
    """A code or a pass count of a request: digits only, as the card sends it."""
    if not (isinstance(option, str) and option.isascii() and option.isdecimal()):
        raise ControlRefused("not_offered")
    if len(option) > 1 and option.startswith("0"):
        raise ControlRefused("not_offered")
    return int(option)


def _last(data: Mapping[str, object]) -> tuple[int | None, int | None, int | None]:
    """The last values the card kept for a mode button, by setting."""
    last = data.get("last")
    if not isinstance(last, Mapping):
        return None, None, None

    def value(key: str) -> int | None:
        found = last.get(key)
        return found if type(found) is int else None

    return value("fan"), value("water"), value("route")


def _state_name(context: ControlContext) -> str | None:
    """The robot's state in core's status: a name of the library's, or ``None``."""
    state = read_attr(read_attr(context.status, "state"), "name")
    return state if isinstance(state, str) else None


def _is_located(context: ControlContext) -> bool:
    """Whether the robot is being located: by our own fresh answer, else by core's."""
    answer = context.answer
    if answer is not None and answer.is_locating is not None:
        return answer.is_locating == 1
    return bool(read_attr(context.status, "is_locating") == 1)


def _state_refused(state: str | None) -> ControlRefused:
    """``robot_busy`` for a state, told by its name only."""
    return ControlRefused(
        "robot_busy", "no state" if state is None else f"state {state}"
    )


def _check_request(context: ControlContext, setting: str, option: object) -> int:
    """The checks that need no robot; the code of a single setting (0 for a mode).

    ``robot_busy`` in a state the app offers no change in or without values in
    core's status, also while the robot is being located (by our own fresh
    answer where it holds the flag, else by core's status), ``not_offered``
    for an option that is no code, a mode the model lacks or passes that the
    robot does not keep.
    """
    features = context.features.clean_modes
    state = _state_name(context)
    if (
        state is None
        or state in _BUSY_STATES
        or _is_located(context)
        or cleaning_values(context.status)[0] is None
    ):
        raise ControlRefused("robot_busy")
    if setting == "mode":
        if option not in APP_MODE_ORDER or option not in get_app_modes(features):
            raise ControlRefused("not_offered")
        return 0
    code = _code(option)
    if setting == "passes" and not features.is_clean_count_setting_supported:
        # The robot does not keep the passes: the card sends them with a clean.
        raise ControlRefused("not_offered")
    return code


def _build_set_setting(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The commands of a cleaning setting, as the Roborock app sends them.

    On every model, by its own rules: refused while the robot is in a state
    the app offers no change in, or has no values (``robot_busy``), and for an
    option that the current mode does not offer (``not_offered``). Allowed
    during a clean, a pause and the dock's work. What needs no robot is checked
    before the cleaning sequence is asked for. The values are those of our own
    ``get_status`` when it was just asked, else core's with what our last
    controls set (``ControlContext.codes``); a mode button reads the
    robot first while that water is an old level (``WaterNeeded``). The vac
    then mop button sends nothing (``AlreadySet``) only when that answer shows
    the robot in vac then mop; any other mode button always sends, also the
    mode the robot seems to be in (the same values again change nothing).
    """
    features = context.features.clean_modes
    setting = cast(str, data["setting"])
    option = data["option"]
    code = _check_request(context, setting, option)
    fan, water, route = context.codes
    sequence = context.sequence
    if has_vac_then_mop(features) and sequence is None:
        raise SequenceNeeded
    answer = context.answer
    if (
        setting == "mode"
        and answer is None
        and is_unresolvable_water_level(water, features)
    ):
        # Core's status holds an old level the robot pushed, not its water: a
        # mode button would keep the wrong step (a single setting does not use
        # the water, and the mode is told the same). Read the robot first.
        raise WaterNeeded
    if fan is None:
        raise ControlRefused("robot_busy")
    mode = get_app_mode(fan, water, route, sequence, features)
    if setting == "mode":
        target = cast(AppMode, option)  # one of the model's, checked above
        if target == VAC_THEN_MOP == mode and answer is not None:
            # The robot's own answer, never core's status alone, which may
            # still show the robot from before a send of ours.
            raise AlreadySet
        # Offered, with the sequence known: the rules raise nothing here.
        codes = get_mode_button_codes(
            target, features, "", current=(fan, water, route), last=_last(data)
        )
        built = get_mode_button_commands(target, codes, sequence, features)
        return [(name, params) for name, params in built]
    key = cast(SettingKey, setting)
    if code not in get_setting_options(key, mode, features, ""):
        raise ControlRefused("not_offered")
    if key == "passes":
        return [(PASSES_COMMAND, {"repeat": code})]
    return [(_SINGLE_COMMANDS[key], [code])]


# The commands of the settings: what the robot then keeps as its values.
_SETTING_COMMANDS: Final = frozenset(
    {
        "set_custom_mode",
        "set_water_box_custom_mode",
        "set_mop_mode",
        "set_clean_motor_mode",
        SEQUENCE_COMMAND,
        PASSES_COMMAND,
    }
)
ROOMS_COMMAND: Final = "app_segment_clean"
# The actions that start a clean: one command each, so either ``ok`` or nothing.
_STARTS: Final = frozenset(
    {"rooms", "zones", "custom_rooms", "custom_zones", "whole_home"}
)
# The states a room or zone clean may start in, as the app's home screen starts one:
# idle, or on the dock charging or charged. Any other (a clean, a pause, the
# way home, the dock's work, an update, building a map, an error, an unknown
# state) is ``robot_busy``: the app would end or replace what runs.
_ROOMS_STATES: Final = frozenset({"idle", "charging", "charging_complete"})
# The whole home starts also from the robot's sleep off its dock (the library's
# ``charger_disconnected``), where core's start of the whole home worked too.
_WHOLE_HOME_STATES: Final = _ROOMS_STATES | {"charger_disconnected"}
# The most passes a room or zone clean takes, as the app sends them: the robot's own
# passes setting (1 or 2) on a model that keeps it, else the app's cycle
# button (1 to 3).
_ROOMS_MAX_REPEAT_STORED: Final = 2
_ROOMS_MAX_REPEAT: Final = 3
# Why a request is refused while an action of the dock is watched, for the log.
_DOCK_WATCHED: Final = "an action of the dock is being watched"


def _check_waiting_robot(context: ControlContext, states: frozenset[str]) -> None:
    """Refuse a control unless the robot waits in one of ``states``.

    ``robot_busy`` in any other state, while a clean is open (also docked in
    the middle of one), while a start of ours is watched (the robot may still
    be on its dock, preparing), or while being located.
    """
    state = _state_name(context)
    if state not in states:
        raise _state_refused(state)
    if is_clean_open(context.status):
        raise ControlRefused("robot_busy", "a clean is open")
    if context.start_watched:
        raise ControlRefused("robot_busy", "a start is being watched")
    if _is_located(context):
        raise ControlRefused("robot_busy", "being located")


def _check_start(context: ControlContext, states: frozenset[str]) -> None:
    """Refuse a start unless the robot waits (``_check_waiting_robot``).

    Also ``robot_busy`` while an action of the dock is watched: the robot may have
    begun it, and core does not show it yet.
    """
    _check_waiting_robot(context, states)
    if context.dock_watched:
        raise ControlRefused("robot_busy", _DOCK_WATCHED)


def _check_rooms_robot(context: ControlContext) -> None:
    """Refuse a room or zone clean unless the robot waits idle or on its dock.

    ``robot_busy`` as in ``_check_start``, or without a suction in core's status or
    our own answer.
    """
    _check_start(context, _ROOMS_STATES)
    if context.codes[0] is None:
        raise ControlRefused("robot_busy", "no suction")


def _rooms_of_request(
    context: ControlContext, data: Mapping[str, object]
) -> tuple[list[int], int]:
    """The room ids, as chosen (tap order), and the passes of a room clean.

    ``map_changed`` unless the request names the current map, the rooms of that
    map are known and the request was chosen on their grid (its
    ``map_rooms_version``: the rooms of the same floor may have been divided or
    merged in the app since); ``not_offered`` for an id that is no room of it, a room
    twice, more than ``MAX_ROOM_ID`` rooms, passes out of 1 to 2 on a model
    that keeps its passes and 1 to 3 on another, or more than one pass on a
    robot that takes no passes with its rooms (no feature 114) or in vac then
    mop (by the cleaning sequence when it is known already; nothing is read
    for it).
    """
    rooms = _current_rooms(context, data)
    segments = _segments_of_request(rooms, data, least=1, most=MAX_ROOM_ID)
    repeat = _passes_of_request(context, data)
    if repeat != 1 and not context.features.segment_clean_options:
        # The bare list carries no passes: the robot would clean once.
        raise ControlRefused("not_offered", "passes without feature 114")
    _check_one_pass_in_vac_then_mop(context, repeat)
    return segments, repeat


def _segments_of_request(
    rooms: MapRooms, data: Mapping[str, object], *, least: int, most: int
) -> list[int]:
    """The room ids of a request, in its order: rooms of the map, each once.

    ``not_offered`` for anything else, or fewer than ``least`` or more than
    ``most`` of them.
    """
    segments = data.get("segments")
    known = {label.id for label in rooms.labels}
    if (
        not isinstance(segments, list)
        or not least <= len(segments) <= most
        or any(type(room) is not int for room in segments)
        or len(set(segments)) != len(segments)
    ):
        raise ControlRefused("not_offered", "not a list of rooms")
    if any(room not in known for room in segments):
        raise ControlRefused("not_offered", "a room not on the map")
    return cast(list[int], segments)


def _current_rooms(context: ControlContext, data: Mapping[str, object]) -> MapRooms:
    """The rooms of the map the request was made on, if they are the current ones.

    ``map_changed`` unless the request names the current map, the rooms of that
    map are known and the request was made on their grid (its
    ``map_rooms_version``: the rooms of the same floor may have been divided or
    merged in the app since, and the frame changes with the grid).
    """
    rooms = _rooms_of_current_map(context, data)
    if data.get("map_rooms_version") != rooms.version:
        # The same map, but its rooms (or frame) changed since the card's grid.
        raise ControlRefused("map_changed", "an older grid of the map")
    return rooms


def _rooms_of_current_map(
    context: ControlContext, data: Mapping[str, object]
) -> MapRooms:
    """The rooms of the current map, if the request names it; any grid of it."""
    flag = data.get("map")
    rooms = context.rooms
    if type(flag) is not int or flag != context.map_flag:
        raise ControlRefused("map_changed", "not the current map")
    if rooms is None or rooms.map != flag:
        raise ControlRefused("map_changed", "no rooms of the current map")
    return rooms


def _passes_of_request(context: ControlContext, data: Mapping[str, object]) -> int:
    """The passes of a room or zone clean, as the app sends them.

    ``not_offered`` out of 1 to 2 on a model that keeps its passes (the
    robot's own setting) and out of 1 to 3 on another (the app's cycle button).
    """
    repeat = data.get("repeat")
    most = (
        _ROOMS_MAX_REPEAT_STORED
        if context.features.clean_modes.is_clean_count_setting_supported
        else _ROOMS_MAX_REPEAT
    )
    if type(repeat) is not int or not 1 <= repeat <= most:
        raise ControlRefused("not_offered", "passes out of range")
    return repeat


def _check_one_pass_in_vac_then_mop(context: ControlContext, repeat: int) -> None:
    """Vac then mop takes one pass, as in the app (``not_offered``).

    By the cleaning sequence when it is known already; nothing is read for it.
    """
    if repeat != 1 and context.sequence == SEQ_TYPE_CLEAN_THEN_MOP:
        raise ControlRefused("not_offered", "one pass in vac then mop")


def _custom_readings(context: ControlContext) -> list[bool]:
    """Whether the robot is in custom mode, by each way its values may be now.

    Any of its values that is custom's makes it custom mode. By our own answer when
    it was just asked, else by core's status with what our last controls set, and
    where that is not sure also by what the robot may have instead.
    """
    candidates = [context.codes]
    if context.answer is None and context.maybe is not None:
        candidates.append(context.maybe[:3])
    features = context.features.clean_modes
    return [
        get_reported_special_mode(*codes, features) is CleaningMode.CUSTOM
        for codes in candidates
    ]


def _is_custom(context: ControlContext) -> bool:
    """Whether the robot is in custom mode, or may be."""
    return any(_custom_readings(context))


def _is_surely_custom(context: ControlContext) -> bool:
    """Whether the robot is in custom mode by all that is known."""
    return all(_custom_readings(context))


def _build_rooms(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command of a clean of the chosen rooms, as the app's home screen sends it.

    With robot feature 114 one entry with the room ids as chosen (the order of
    the taps, which does not count, as in the app), the passes, no extra mop
    pass (``clean_mop`` 0) and ``clean_order_mode`` 0; without it the bare list
    of ids. Refused while the robot is not idle or on its dock
    (``robot_busy``), for a map that is not the current one (``map_changed``),
    for rooms or passes it cannot take (``not_offered``), and in custom mode
    on a robot with the exact custom mode (``custom_per_room``), where the app
    cleans each room with its own settings by another command.
    """
    _check_rooms_robot(context)
    segments, repeat = _rooms_of_request(context, data)
    if context.features.is_exact_custom_mode_supported and _is_custom(context):
        raise ControlRefused("custom_per_room")
    if not context.features.segment_clean_options:
        return [(ROOMS_COMMAND, list(segments))]
    entry: dict[str, object] = {
        "clean_mop": 0,
        "segments": list(segments),
        "repeat": repeat,
        "clean_order_mode": 0,
    }
    return [(ROOMS_COMMAND, [entry])]


def _describe_rooms(commands: list[RobotCommand]) -> str:
    """How a room clean goes: the count of rooms and passes, never the ids."""
    [(_, params)] = commands  # the one command of ``_build_rooms``
    match params:
        case [{"segments": list() as segments, "repeat": repeat}]:
            return f"{len(segments)} room(s), {repeat} pass(es) (feature 114)"
        case _:
            return f"{len(params)} room(s), as the bare list (no feature 114)"


ZONES_COMMAND: Final = "app_zoned_clean"
# A zone as the robot takes it: x1, y1, x2, y2 in mm (x1 < x2, y1 < y2), and
# the passes.
type RobotZone = list[int]
# A zone, or the picture, in the robot's cells: x1, y1, x2, y2.
type Box = tuple[int, int, int, int]


def _is_fraction(value: object) -> bool:
    """A place on the picture: a number (not a bool) from 0 to 1."""
    return (
        type(value) in {int, float}
        and math.isfinite(cast(float, value))
        and 0 <= cast(float, value) <= 1
    )


def _to_cells(mm: float) -> int:
    """Round a place in mm to whole 50 mm cells, as the app's map plugin computes it.

    That plugin rounds the place in cells half away from zero (JavaScript's
    ``toFixed``) and takes that times 50. It is the older map plugin's formula,
    not checked against what the Saros app sends.
    """
    cells = mm / MM_PER_CELL
    return int(math.copysign(math.floor(abs(cells) + 0.5), cells))


def _zone_cells(rooms: MapRooms, zone: list[float]) -> Box:
    """A zone drawn on the picture in the robot's cells: x1, y1, x2, y2.

    The corners in any order. The frame of ``map_rooms`` gives the place of a
    cell (the library's ``to_img``: a cell's lower edge in the robot's y is the
    top edge of its pixel row), while a zone's edges are the edges of cells: as
    the app's map plugin computes them (``top + height - y`` in cells), one
    cell higher in y than the frame's place. Each edge is rounded
    to whole cells; the robot's y grows upwards, the picture's downwards.
    """
    x1, y1, x2, y2 = zone
    frame = rooms.frame
    (ax, ay), (bx, by) = frame.to_mm(x1, y1), frame.to_mm(x2, y2)
    xs = sorted((_to_cells(ax), _to_cells(bx)))
    ys = sorted((_to_cells(ay + MM_PER_CELL), _to_cells(by + MM_PER_CELL)))
    return xs[0], ys[0], xs[1], ys[1]


def _covers_a_room(width: int, letters: str, picture: Box, box: Box) -> bool:
    """Whether a zone holds at least one cell of a room.

    ``picture`` and ``box`` in the robot's cells (``_zone_cells``), ``letters``
    the cells of the grid, ``width`` wide, top row first.
    """
    left, _, _, top = picture
    x1, y1, x2, y2 = box
    # The rows of the picture the zone covers, top first.
    for row in range(top - y2, top - y1):
        start = row * width + x1 - left
        if letters[start : start + x2 - x1].strip(ROOM_LETTERS[0]):
            return True
    return False


def _drawn_zones(data: Mapping[str, object]) -> list[list[float]]:
    """The zones of a request, as drawn on the picture.

    ``not_offered`` for no list of zones of four places from 0 to 1, ``too_many``
    for more than ``MAX_ZONES``.
    """
    zones = data.get("zones")
    if not isinstance(zones, list) or not zones:
        raise ControlRefused("not_offered", "not a list of zones")
    if len(zones) > MAX_ZONES:
        raise ControlRefused("too_many", f"more than {MAX_ZONES} zones")
    if any(
        not isinstance(zone, list)
        or len(zone) != 4  # noqa: PLR2004 - the four places of a zone
        or not all(_is_fraction(place) for place in zone)
        for zone in zones
    ):
        raise ControlRefused("not_offered", "not a list of zones")
    return cast(list[list[float]], zones)


def _zone_boxes(rooms: MapRooms, zones: list[list[float]]) -> list[Box]:
    """Drawn zones in the robot's cells, if each may be cleaned.

    ``too_small`` for a side under ``MIN_ZONE_MM`` after the rounding;
    ``outside_map`` for a zone that holds no cell of a room, on a map that has
    rooms (the places from 0 to 1 keep it on the picture).
    """
    # The picture in cells: its left, bottom, right and top edges.
    picture = _zone_cells(rooms, [0.0, 0.0, 1.0, 1.0])
    letters = cell_letters(rooms.cells)
    boxes = [_zone_cells(rooms, zone) for zone in zones]
    for box in boxes:
        x1, y1, x2, y2 = box
        if min(x2 - x1, y2 - y1) * MM_PER_CELL < MIN_ZONE_MM:
            raise ControlRefused("too_small", f"a side under {MIN_ZONE_MM} mm")
        # Places from 0 to 1 keep it on the picture; it must hold a room too.
        if rooms.labels and not _covers_a_room(rooms.width, letters, picture, box):
            raise ControlRefused("outside_map", "a zone on no room")
    return boxes


def _build_zones(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command of a clean of drawn zones, as the app's home screen sends it.

    ``app_zoned_clean`` with one entry for each zone: its corners in the
    robot's mm (multiples of 50, the lower left first) and the passes.
    Refused as a room clean is while the robot is not idle or on its dock
    (``robot_busy``), for a map or grid that is not the current one
    (``map_changed``), in custom mode on a robot with the exact custom mode
    (``custom_per_room``: the app then cleans each zone with its own settings
    by another command, ``custom_zones``), for passes the app would not send
    (``not_offered``), and for zones the robot should not get (see
    ``_drawn_zones`` and ``_zone_boxes``).
    """
    _check_rooms_robot(context)
    rooms = _current_rooms(context, data)
    zones = _drawn_zones(data)
    repeat = _passes_of_request(context, data)
    _check_one_pass_in_vac_then_mop(context, repeat)
    boxes = _zone_boxes(rooms, zones)
    if context.features.is_exact_custom_mode_supported and _is_custom(context):
        raise ControlRefused("custom_per_room")
    entries: list[object] = [
        [*(cells * MM_PER_CELL for cells in box), repeat] for box in boxes
    ]
    return [(ZONES_COMMAND, entries)]


def _describe_zones(commands: list[RobotCommand]) -> str:
    """How a zone clean goes: the count of zones and passes, never a place."""
    [(_, params)] = commands  # the one command of ``_build_zones``
    zones = cast(list[RobotZone], params)
    return f"{len(zones)} zone(s), {zones[0][4]} pass(es)"


RESET_COMMAND: Final = "reset_consumable"


def _build_reset_part(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command that starts a part's counter again, as the app sends it.

    Refused (``not_offered``) for a part whose counter core does not give. The
    robot's state is not checked, as the app does not; the card asks the user
    first, since a reset cannot be undone.
    """
    counter = PART_FIELDS[cast(str, data["part"])]
    if context.consumables.get(counter) is None:
        raise ControlRefused("not_offered", "no counter")
    return [(RESET_COMMAND, [counter])]


def _describe_reset_part(commands: list[RobotCommand]) -> str:
    """Which counter starts again: a name of the library's, no value."""
    [(_, params)] = commands  # the one command of ``_build_reset_part``
    [counter] = cast(list[str], params)
    return f"counter {counter}"


ORDER_COMMAND: Final = "set_clean_sequence"


def _build_order(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command that stores the cleaning order of the rooms, as the app sends it.

    The room ids in their order, an empty list for no order. Refused without
    robot feature 123 (``not_offered``), while the robot is not idle or on its
    dock (``robot_busy``: it refuses an order on its way there itself), for a
    map or grid that is not the current one (``map_changed``), and for more
    than ``MAX_ORDER_ROOMS`` rooms, a room twice or one that is no room of the
    map (``not_offered``).

    The robot usually does not confirm it over the local connection, so it goes over
    the cloud at once
    (``Source.async_send``). After any answer but ``ok`` the order is not known and
    the next read asks the robot.
    """
    if not context.features.is_order_clean_supported:
        raise ControlRefused("not_offered", "no feature 123")
    _check_waiting_robot(context, _ROOMS_STATES)
    rooms = _current_rooms(context, data)
    segments = _segments_of_request(rooms, data, least=0, most=MAX_ORDER_ROOMS)
    return [(ORDER_COMMAND, list(segments))]


def _describe_order(commands: list[RobotCommand]) -> str:
    """How many rooms the order names (0 clears it), never which."""
    [(_, params)] = commands  # the one command of ``_build_order``
    return f"{len(params)} room(s) in order"


ROOM_SETTINGS_COMMAND: Final = "set_customize_clean_mode"
# The most rooms with settings of their own on a robot without feature 77.
_MAX_OWN_ROOMS: Final = 16


def free_rooms(table: RoomTable, features: ControlFeatures) -> int | None:
    """How many more rooms may get settings of their own; ``None`` without a limit."""
    if features.is_max_zone_opened_supported:
        return None
    return max(0, _MAX_OWN_ROOMS - len(table))


def _values_of_request(given: Mapping[str, object]) -> RoomValues:
    """The settings of a room or of the zones, as a request gives them."""
    return RoomValues(
        mode=cast(AppMode, given["mode"]),  # judged by ``check_values``
        fan=cast(int, given["fan"]),
        water=cast(int, given["water"]),
        route=cast(int | None, given["route"]),
        passes=cast(int, given["passes"]),
    )


def _room_changes(data: Mapping[str, object]) -> dict[int, RoomValues]:
    """The settings a request gives, by room."""
    rooms = cast(list[dict[str, object]], data["rooms"])
    return {cast(int, room["id"]): _values_of_request(room) for room in rooms}


def _check_room_table(context: ControlContext, data: Mapping[str, object]) -> MapRooms:
    """What refuses any write of the settings of rooms; the rooms of the map.

    ``not_offered`` for a robot without such settings, ``robot_busy`` unless it waits
    idle or on its dock without an open clean, ``map_changed`` for a map or grid that
    is not the current one.
    """
    if not context.features.room_settings:
        raise ControlRefused("not_offered", "no settings of each room")
    _check_waiting_robot(context, _ROOMS_STATES)
    return _current_rooms(context, data)


def _check_room_settings(context: ControlContext, data: Mapping[str, object]) -> None:
    """What refuses a change of the settings of rooms without asking the robot.

    Also ``not_offered`` for rooms that are not on the map, each once, and
    ``not_custom`` unless the robot is surely in custom mode, the one where the user
    sees them, and by nothing known in SmartPlan, whose table is not the user's. The
    values are judged with the table read.
    """
    rooms = _check_room_table(context, data)
    ids = [room["id"] for room in cast(list[dict[str, object]], data["rooms"])]
    _segments_of_request(rooms, {"segments": ids}, least=1, most=MAX_ROOM_ID)
    if not _is_surely_custom(context):
        raise ControlRefused("not_custom", "not surely in custom mode")
    if context.smart_plan:
        raise ControlRefused("not_custom", "maybe in SmartPlan")


def _table_of_request(context: ControlContext, data: Mapping[str, object]) -> RoomTable:
    """The table read for this very request, if it is the one the user saw.

    ``settings_changed`` for another one, whatever the integration remembers.
    """
    table = context.table
    if table is None:  # the row's read always gives one
        raise ControlRefused("settings_changed", "no table")
    if table_version(table) != data["settings_version"]:
        raise ControlRefused("settings_changed", "another table")
    return table


def _build_room_settings(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command that writes the settings of each room (compared with the app plugin).

    The robot replaces its whole table, so it is built only from the table read for
    this very request, and only when that is the one the user saw
    (``settings_changed``): an answer that is empty or short for a moment, or of
    another floor, would else delete the settings of the other rooms. Those go back
    as read. ``not_offered`` for a value the mode does not offer and the room does not
    have, ``too_many`` for more rooms than the robot keeps. The mode is judged again
    here (``not_custom``), as it may have changed during the read, and stays.
    """
    _check_room_settings(context, data)
    table = _table_of_request(context, data)
    modes = context.features.clean_modes
    passes = context.features.is_custom_clean_mode_count_supported
    changes = _room_changes(data)
    own = {segment_of(entry): values_of(entry, modes) for entry in table}
    for room, values in changes.items():
        before = own.get(room)
        kept = 1 if before is None else before.passes
        if not check_values(values, before, modes) or (
            # The robot keeps no passes of a room: there is nothing to choose.
            not passes and values.passes not in {1, kept}
        ):
            raise ControlRefused("not_offered", "a value the mode does not offer")
    written = changed_table(table, changes, modes, passes=passes)
    if (
        len(written) > _MAX_OWN_ROOMS
        and not context.features.is_max_zone_opened_supported
    ):
        raise ControlRefused("too_many", f"more than {_MAX_OWN_ROOMS} rooms")
    return [(ROOM_SETTINGS_COMMAND, cast(list[object], written))]


def _describe_room_settings(commands: list[RobotCommand]) -> str:
    """How many rooms the table holds, never which."""
    [(_, params)] = commands  # the one command of either row of the table
    return f"a table of {len(params)} room(s)"


def _check_reset_rooms(context: ControlContext, data: Mapping[str, object]) -> None:
    """What refuses to delete the settings of all rooms without asking the robot.

    Also ``not_offered`` while the robot is in custom mode, or may be: it would clean
    by settings that are gone. The user leaves that mode first, by a control of its
    own that core's status may not show yet, so what it set counts. In SmartPlan, or
    maybe, the table read is not the user's, so nobody could tell what is deleted.
    """
    _check_room_table(context, data)
    if _is_custom(context):
        raise ControlRefused("not_offered", "in custom mode")
    if context.smart_plan:
        raise ControlRefused("not_offered", "maybe in SmartPlan")


def _build_reset_rooms(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command that deletes the settings of all rooms: a table of none.

    Compared with the app plugin. Built only from the table read for this very
    request: nothing goes when it is empty already (``AlreadySet``), nor when it is not
    the one the user saw (``settings_changed``), as that one was not confirmed.
    """
    _check_reset_rooms(context, data)
    if context.table is not None and not context.table:
        raise AlreadySet
    _table_of_request(context, data)
    return [(ROOM_SETTINGS_COMMAND, [])]


async def _async_read_table(
    manager: VacuumManager, _data: Mapping[str, object]
) -> _ReadTable:
    return _ReadTable(await manager.async_read_room_table())


CUSTOM_ROOMS_COMMAND: Final = "app_segment_clean_subdivision"
# The region whose robots the app gives another order mode.
_US: Final = "us"


def _check_custom_start(context: ControlContext) -> None:
    """Refuse a start with settings of its own unless the robot is ready for one.

    ``robot_busy`` as for a plain clean of rooms, ``not_offered`` for a robot without
    such a start, and ``not_custom`` unless the robot is surely in custom mode: in
    another one the user sees, and expects, the settings of that mode.
    """
    _check_rooms_robot(context)
    if not context.features.custom_start:
        raise ControlRefused("not_offered", "no start with settings of each room")
    if not _is_surely_custom(context):
        raise ControlRefused("not_custom")


def _custom_start_modes(context: ControlContext) -> tuple[int, int]:
    """The order mode and the outer passes of a start with settings of its own.

    As the app sends them: 0 only in the US, so 1 while the region is not known;
    the robot's own passes where it keeps them. The places have their own.
    """
    stored = context.features.clean_modes.is_clean_count_setting_supported
    return int(context.location != _US), (stored and context.passes) or 1


def _check_custom_rooms(
    context: ControlContext, data: Mapping[str, object]
) -> list[int]:
    """The rooms of a start with their own settings, checked without the robot."""
    _check_custom_start(context)
    rooms = _current_rooms(context, data)
    return _segments_of_request(rooms, data, least=1, most=MAX_ROOM_ID)


def _build_custom_rooms(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command of a clean of rooms in custom mode (compared with the app plugin).

    One object, not in a list, with the rooms in the order of the request, each with
    its settings from the table read for this very request (``settings_changed`` when
    it is not the one the user saw). The one pass of vac then mop is a rule of the
    settings of the whole home, not of these.
    """
    segments = _check_custom_rooms(context, data)
    table = _table_of_request(context, data)
    order_mode, repeat = _custom_start_modes(context)
    modes = context.features.clean_modes
    params = room_start(table, segments, modes, order_mode=order_mode, repeat=repeat)
    return [(CUSTOM_ROOMS_COMMAND, params)]


CUSTOM_ZONES_COMMAND: Final = "app_zoned_clean_subdivision"


def _build_custom_zones(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command of a clean of drawn zones in custom mode, as the app sends it.

    The zones are judged as those of a plain clean, and all go with the one set of
    settings of the request (``not_offered`` for a value its mode does not offer).
    The robot keeps no settings of zones, so nothing is read.
    """
    _check_custom_start(context)
    rooms = _current_rooms(context, data)
    zones = _drawn_zones(data)
    values = _values_of_request(cast(Mapping[str, object], data["settings"]))
    modes = context.features.clean_modes
    if not check_values(values, None, modes) or (
        # The robot has no passes of a place: there is nothing to choose.
        values.passes != 1 and not context.features.is_custom_clean_mode_count_supported
    ):
        raise ControlRefused("not_offered", "a value the mode does not offer")
    boxes = [
        (x1 * MM_PER_CELL, y1 * MM_PER_CELL, x2 * MM_PER_CELL, y2 * MM_PER_CELL)
        for x1, y1, x2, y2 in _zone_boxes(rooms, zones)
    ]
    order_mode, repeat = _custom_start_modes(context)
    params = zone_start(boxes, values, modes, order_mode=order_mode, repeat=repeat)
    return [(CUSTOM_ZONES_COMMAND, params)]


def _describe_custom_start(commands: list[RobotCommand]) -> str:
    """How many rooms or zones go, never which."""
    [(name, params)] = commands  # the one command of either start
    start = cast(dict[str, object], params)
    count, mode = len(cast(list[object], start["data"])), start["clean_order_mode"]
    places = "room(s)" if name == CUSTOM_ROOMS_COMMAND else "zone(s)"
    return f"{count} {places} with their own settings, order mode {mode}"


WHOLE_HOME_COMMAND: Final = "app_start"


def _build_whole_home(
    context: ControlContext, _data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command of a clean of the whole home, as the app starts it.

    ``app_start`` with no extra mop pass, in every mode, custom too. The robot
    goes on with an open clean on the same command, so it is refused
    (``robot_busy``) while one is open, and unless the robot waits: idle, on its
    dock or asleep off it, with no action of the dock just sent.
    """
    _check_start(context, _WHOLE_HOME_STATES)
    return [(WHOLE_HOME_COMMAND, [{"clean_mop": 0}])]


def _check_running_clean(context: ControlContext, *, supported: bool) -> None:
    """Refuse an action of a clean unless the robot has it and cleans now.

    ``not_offered`` without its feature; ``robot_busy`` in any state that is no
    cleaning (a pause, the way to the dock and its work too), without an open
    clean, or while being located.
    """
    if not supported:
        raise ControlRefused("not_offered", "no such feature")
    if not is_cleaning(context.status):
        raise _state_refused(_state_name(context))
    if not is_clean_open(context.status):
        raise ControlRefused("robot_busy", "no clean is open")
    if _is_located(context):
        raise ControlRefused("robot_busy", "being located")


SKIP_COMMAND: Final = "app_skip_current_cleaning_area"


def _check_skip(context: ControlContext) -> None:
    _check_running_clean(
        context, supported=context.features.is_dynamically_skip_clean_zone_supported
    )


def _build_skip(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command that ends the place the robot cleans, as the app sends it.

    It names no place: the robot leaves the one it is at when it arrives. So the
    row reads the live timeline first (``before``) and refuses
    (``place_changed``) unless the robot is still at the place the user saw.
    """
    _check_skip(context)
    if context.place is None:
        raise ControlRefused("place_changed", "no place is known")
    if data.get("place") != context.place:
        raise ControlRefused("place_changed", "the robot is at another place")
    return [(SKIP_COMMAND, {"source": 2})]


ADD_AREA_COMMAND: Final = "app_start_replenish_clean_area"


def _build_add_area(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command that adds one area to the clean that runs, as the app sends it.

    The area comes in the robot's mm, whole cells (the websocket checks it), and
    goes as its four corners. It must be on the current map (``map_changed``);
    not on the grid it was drawn on, which changes while the robot cleans.
    ``too_small`` for a side under ``MIN_ZONE_MM``; ``outside_map`` past the edge
    of the picture, or on no room of a map that has rooms.
    """
    _check_running_clean(
        context, supported=context.features.is_dynamically_add_clean_zones_supported
    )
    rooms = _rooms_of_current_map(context, data)
    x1, y1, x2, y2 = cast(list[int], data["area"])
    if min(x2 - x1, y2 - y1) < MIN_ZONE_MM:
        raise ControlRefused("too_small", f"a side under {MIN_ZONE_MM} mm")
    picture = _zone_cells(rooms, [0.0, 0.0, 1.0, 1.0])
    left, bottom, right, top = picture
    box = (
        x1 // MM_PER_CELL,
        y1 // MM_PER_CELL,
        x2 // MM_PER_CELL,
        y2 // MM_PER_CELL,
    )
    # Before the cells are looked at: ``_covers_a_room`` slices by offsets.
    if not (left <= box[0] and bottom <= box[1] and box[2] <= right and box[3] <= top):
        raise ControlRefused("outside_map", "an area past the edge of the map")
    if rooms.labels and not _covers_a_room(
        rooms.width, cell_letters(rooms.cells), picture, box
    ):
        raise ControlRefused("outside_map", "an area on no room")
    corners = zone_corners((x1, y1, x2, y2))
    return [(ADD_AREA_COMMAND, {"zones": [corners], "source": 2})]


RESUME_ROOMS_COMMAND: Final = "resume_segment_clean"
RESUME_ZONES_COMMAND: Final = "resume_zoned_clean"
# What the app sends where the robot stayed on its dock with a clean open.
RESUME_COMMAND: Final = "app_resume"
# The robot's raw states (``CleanStatus.state``) on its way to the dock:
# returning, docking, going to wash the mop. The app takes the pause on that way
# (``in_returning``) for it too. None of them is one of ``CLEANING_STATES``.
_ON_THE_WAY_CODES: Final = frozenset(
    {
        RoborockStateCode.returning_home.value,
        RoborockStateCode.docking.value,
        RoborockStateCode.going_to_wash_the_mop.value,
    }
)
# The raw states of a robot that rests on its dock: charging, a charging problem, full.
_ON_THE_DOCK_CODES: Final = frozenset(
    {
        RoborockStateCode.charging.value,
        RoborockStateCode.charging_problem.value,
        RoborockStateCode.charging_complete.value,
    }
)
# What goes on with the open clean, by its raw kind (``CleanStatus.in_cleaning``).
_RESUMES: Final[Mapping[int, RobotCommand]] = MappingProxyType(
    {
        RoborockInCleaning.global_clean_not_complete.value: (
            WHOLE_HOME_COMMAND,
            [{"clean_mop": 0}],
        ),
        RoborockInCleaning.zone_clean_not_complete.value: (RESUME_ZONES_COMMAND, []),
        RoborockInCleaning.segment_clean_not_complete.value: (
            RESUME_ROOMS_COMMAND,
            [],
        ),
    }
)
_RESUMED: Final[Mapping[str, str]] = MappingProxyType(
    {
        WHOLE_HOME_COMMAND: "a whole home clean",
        RESUME_ZONES_COMMAND: "a clean of zones",
        RESUME_ROOMS_COMMAND: "a clean of rooms",
        RESUME_COMMAND: "a clean that stayed on the dock",
    }
)


def _on_the_way(state: object, in_returning: object) -> bool:
    """Whether a robot is on its way to the dock, also paused on that way."""
    if state == RoborockStateCode.paused.value:
        return in_returning == 1
    return state in _ON_THE_WAY_CODES


def _stayed_on_the_dock(state: object, in_returning: object) -> bool:
    """Whether a robot rests on its dock and still counts as on its way there.

    With a clean open it waits so, as after emptying the bin in the middle of it:
    core's start would send it to the dock and end the clean.
    """
    return state in _ON_THE_DOCK_CODES and in_returning == 1


def _core_shows_old_way_back(status: object, answer: CleanStatus) -> bool:
    """Whether core's status still shows what the robot's own answer denies.

    That is a way to the dock, a stay on it or an open clean, for which the card
    offers to go back to the clean: core's read-back then takes the offer away.
    """
    shown = read_attr(status, "state"), read_attr(status, "in_returning")
    told = answer.state, answer.in_returning
    old_way = (_on_the_way(*shown) and not _on_the_way(*told)) or (
        _stayed_on_the_dock(*shown) and not _stayed_on_the_dock(*told)
    )
    old_clean = (
        read_attr(status, "in_cleaning") in _RESUMES
        and answer.in_cleaning not in _RESUMES
    )
    return old_way or old_clean


def _build_back_to_clean(
    context: ControlContext, _data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command that goes on with the open clean of a robot on its way back.

    By the kind of the clean while it is on its way; ``app_resume`` once it stayed on
    its dock, still counting as returning, as the app sends it there.

    Built from the robot's own answer to this very request (``before``), never
    from core's status: without an open clean the command of the whole home would
    start a new one (``nothing_to_resume``). A clean that runs already gets
    nothing (``AlreadySet``); any other state is ``robot_busy``, as is a robot
    that is being located by that answer.
    """
    answer = context.answer
    if answer is None:  # the row's read always gives one
        raise ControlRefused("robot_busy", "no status")
    if answer.state in CLEANING_STATES:
        raise AlreadySet
    if answer.is_locating == 1:
        raise ControlRefused("robot_busy", "being located")
    stayed = _stayed_on_the_dock(answer.state, answer.in_returning)
    if not stayed and not _on_the_way(answer.state, answer.in_returning):
        raise ControlRefused("robot_busy", "not on its way to the dock")
    resumed = _RESUMES.get(-1 if answer.in_cleaning is None else answer.in_cleaning)
    if resumed is None:
        raise ControlRefused("nothing_to_resume", "no clean is open")
    if stayed:
        return [(RESUME_COMMAND, {})]
    name, params = resumed
    return [(name, copy.deepcopy(params))]


def _describe_back_to_clean(commands: list[RobotCommand]) -> str:
    """Which kind of clean goes on."""
    [(name, _)] = commands  # the one command of ``_build_back_to_clean``
    return f"goes on with {_RESUMED[name]}"


# The actions of the dock: jobs it does at once, without a clean.

# What each sends, without parameters (compared with the app plugin).
_DOCK_COMMANDS: Final[Mapping[DockTask, str]] = MappingProxyType(
    {
        "clean_tray": "app_amethyst_self_check",
        "drain_tank": "app_empty_inbuilt_water_tank",
    }
)


def _check_dock_action(context: ControlContext, task: DockTask) -> None:
    """What refuses an action of the dock without asking the robot.

    ``not_offered`` without the function; ``robot_busy`` while a start of ours is
    watched, during an update and while the robot is offline; ``dock_busy`` while an
    action is watched. Nothing else of core's status counts, which may be older than
    the robot: the robot's own answer decides (``_build_dock_action``).
    """
    if task not in context.features.dock_tasks:
        raise ControlRefused("not_offered", "no such feature")
    if context.start_watched:
        raise ControlRefused("robot_busy", "a start is being watched")
    if context.dock_watched:
        raise ControlRefused("dock_busy", _DOCK_WATCHED)
    state = _state_name(context)
    if state in _NO_DEVICE_STATES:
        raise _state_refused(state)


def _build_dock_action(context: ControlContext, task: DockTask) -> list[RobotCommand]:
    """The command of an action of the dock, judged by the robot's own answer.

    That is the ``get_status`` read for this very request (``before``), never core's
    status. What needs no answer is checked again, as the read took a while.
    """
    _check_dock_action(context, task)
    answer = context.answer
    if answer is None or answer.state is None:  # the row's read always gives one
        raise ControlRefused("not_docked", "no status")
    reason = action_refusal(
        task,
        answer.state,
        answer.in_cleaning,
        answer.dss,
        watched=context.dock_watched,
    )
    if reason is not None:
        raise ControlRefused(reason, _unmet(reason, answer))
    return [(_DOCK_COMMANDS[task], [])]


def _unmet(reason: DockActionRefusal, answer: CleanStatus) -> str:
    """What of the robot's answer refused an action of the dock, for the log."""
    if reason == "dirty_tank":
        if answer.dss is None:
            return "no status of the dock"
        return "the dirty water tank is full or missing"
    if reason == "not_docked" and answer.in_cleaning != 0:
        return "a clean is open" if answer.in_cleaning is not None else "no clean told"
    return f"state {RoborockStateCode(cast(int, answer.state)).name}"


async def _async_read_robot(
    manager: VacuumManager, _data: Mapping[str, object]
) -> CleanStatus:
    """Read the robot's status before an action of the dock; it must tell its state."""
    answer = await manager.async_read_clean_status()
    if answer.state is None:
        raise ValueError("no state in the answer")
    return answer


def _dock_action_rule(task: DockTask) -> CommandRule:
    """The row of an action of the dock.

    Sent once: carried out twice it would start again. The robot's status is read
    right before it, every time.
    """
    return CommandRule(
        action=task,
        sends=frozenset({_DOCK_COMMANDS[task]}),
        build=lambda context, _data: _build_dock_action(context, task),
        describe=lambda _commands: "the robot waits on its dock",
        cleaning=False,
        check=lambda context, _data: _check_dock_action(context, task),
        before=_async_read_robot,
        once=True,
        dock=task,
    )


# The settings of the vacuum and its dock.

# The states in which the robot takes none of them. A setting of the dock is not held
# back by a clean, an error or the dock's work (compared with the app plugin).
_NO_DEVICE_STATES: Final = frozenset({"updating", "device_offline"})


def _async_read_status(
    manager: VacuumManager, _data: Mapping[str, object]
) -> Awaitable[RobotStatus]:
    return manager.async_read_robot_status()


async def _async_read_camera(
    manager: VacuumManager, _data: Mapping[str, object]
) -> _ReadCamera:
    """Read the camera word twice, by two commands: only one both gave is built on.

    The word is written whole, with live video and the consents in it, so an old one
    would bring back what was changed in the app.
    """
    status = await manager.async_read_robot_status(once=True)
    word = await manager.async_read_camera_status()
    if status.camera_status != word:
        raise CameraWordsDiffer
    manager.note_camera_status(word)
    return _ReadCamera(status, word)


def _camera_facts(context: ControlContext) -> DeviceFacts:
    """The facts a camera word is built from: only the word this request read.

    ``ControlRefused`` without one, though core's or the held one may be known.
    """
    word = context.camera_word
    if word is None or context.device_facts is None:
        raise ControlRefused("not_offered", "camera not read")
    return replace(context.device_facts, camera=word)


def _why_blocked(
    setting: DeviceSetting, context: ControlContext, facts: DeviceFacts, option: str
) -> DeviceBlock | None:
    """Why this option of the row may not go now, by all that is known of a clean."""
    answered = context.robot is not None and answers_task(context.robot)
    running = context.task_running or answered
    if setting.camera is not None and setting.camera.photos and option == "0":
        if context.camera_word is None:
            return None  # the build is judged again, by the robot's answers
        running = answered
    return blocked(setting, facts, option=option, task_running=running)


def _read_before(setting: DeviceSetting) -> ReadBefore | None:
    """What is read right before each write of the row, if anything."""

    async def read(
        manager: VacuumManager, _data: Mapping[str, object]
    ) -> _ReadFresh | None:
        [name] = setting.reads(manager.source.device_facts())
        answer = await manager.async_read_device_setting(name)
        kind = cast(type[DryerSetting | DndSetting], setting.fresh)
        return _ReadFresh(name, answer) if isinstance(answer, kind) else None

    if setting.camera is not None:
        return _async_read_camera
    if setting.idle_only:
        return _async_read_status
    return read if setting.fresh else None


def _device_rule(setting: DeviceSetting) -> CommandRule:
    """The row of one setting of the vacuum or its dock, from its entry in the table.

    Allowed in every state but an update and without a connection, as in the app;
    ``not_offered`` for a row, an option or a time of day the robot does not have.
    Drying and what do not disturb suppresses are read first, every time (``fresh``):
    their commands carry more than the user changed, and the rest goes back as the robot
    has it now. Without an answer to that very read nothing goes, whatever an earlier
    one told.

    A setting that a clean holds back (``idle_only``) is judged twice by the one rule
    of its row (``blocked``): before anything is asked, and in the build, by the robot's
    own status read right before the write and by what became known meanwhile. Nothing
    is waited for after that but the send, which goes once, as a late second one could
    fall into a clean. The second command of a row follows the first at once, without
    another read or judgement.

    An option of the camera is a part of one word, which two reads right before it have
    to give alike (``_async_read_camera``). Turning photos off is judged by these alone,
    as what core tells may be a minute old and would keep them on. When these reads show
    the option as asked already, nothing holds it back: ``AlreadySet``.
    """
    camera = setting.camera

    def check(context: ControlContext, data: Mapping[str, object]) -> None:
        facts = context.device_facts
        values = with_answers(context.device, context.fresh)
        if facts is None or setting not in get_device_settings(facts, values):
            raise ControlRefused("not_offered", "no such row")
        state = _state_name(context)
        if state is None or state in _NO_DEVICE_STATES:
            raise _state_refused(state)
        option, word = cast(str, data["option"]), context.camera_word
        if (
            camera is not None
            and word is not None
            and option in setting.options(facts, values)
            and changed_word(camera, word, on=option == "1") == word
        ):
            raise AlreadySet
        why = _why_blocked(setting, context, facts, option)
        if why is not None:
            only_answered = why == "task_running" and not context.task_running
            raise ControlRefused(
                why, "the robot's own status" if only_answered else None
            )
        timed = data["option"] == setting.timed
        if timed and data.get("time") is None:
            raise ControlRefused("not_offered", "no time of day")
        if not timed and "time" in data:
            raise ControlRefused("not_offered", "a time of day")
        if timed and ("-" in cast(str, data["time"])) is not setting.period:
            raise ControlRefused("not_offered", "the other form of time")
        if (setting.idle_only or camera is not None) and data[
            "option"
        ] not in setting.options(facts, values):
            # Known without the read that the build waits for.
            raise ControlRefused("not_offered", "no such option")

    def build(
        context: ControlContext, data: Mapping[str, object]
    ) -> list[RobotCommand]:
        check(context, data)
        option, time = cast(str, data["option"]), cast(str | None, data.get("time"))
        facts = cast(DeviceFacts, context.device_facts)  # checked above
        if setting.fresh and any(
            name not in context.fresh for name in setting.reads(facts)
        ):
            # What is known came from an earlier read: the robot may have another now.
            raise ControlRefused("not_offered", "not read")
        values = with_answers(context.device, context.fresh)
        if option not in setting.options(facts, values):
            raise ControlRefused("not_offered", "no such option")
        if camera is not None:
            facts = _camera_facts(context)
        try:
            commands = setting.build(option, time, facts, values)
        except ValueError:
            raise ControlRefused("not_offered", "not to be built") from None
        return list(commands)

    return CommandRule(
        action="set_device_setting",
        sends=setting.commands,
        build=build,
        describe=lambda _commands: f"building {setting.key}",
        cleaning=False,
        check=check,
        before=_read_before(setting),
        once=setting.once or setting.idle_only,
        waits=True,
        device=setting,
    )


# The schedules that the robot keeps.

SWITCH_TIMER: Final = "upd_timer"
DELETE_TIMER: Final = "del_timer"
# Why one cannot be turned on, for the log; ``time_passed`` has a reason of its own.
_NOT_TURNED_ON: Final[Mapping[TurnOnBlock, str]] = MappingProxyType(
    {
        "disable": "the robot does not accept it any more",
        "rooms_gone": "a room is gone from the map",
        "zone_unknown": "zone not known",
    }
)


async def _async_read_schedule(
    manager: VacuumManager, data: Mapping[str, object]
) -> _ReadSchedule:
    """Read the schedule of a request, and the time where turning it on needs it."""
    timer, ids = await manager.async_find_timer(cast(str, data["schedule"]))
    if not (
        data.get("on") is True
        and isinstance(timer, CleanTimer)
        and timer.status == "off"
        and isinstance(parse_cron(timer.cron), Once)
    ):
        return _ReadSchedule(timer, ids)
    return await _async_with_now(manager, _ReadSchedule(timer, ids))


async def _async_with_now(manager: VacuumManager, read: _ReadSchedule) -> _ReadSchedule:
    """The same with the wall time of the vacuum, for one that runs once."""
    try:
        return replace(read, now=await manager.async_robot_now())
    except Exception as err:
        _LOGGER.debug(
            "Schedules of %s: zone not read: %s",
            short_id(manager.duid),
            type(err).__name__,
        )
        return replace(read, now_failed=True)


def _check_schedule(context: ControlContext, data: Mapping[str, object]) -> str:
    """The id of a request for a schedule, unless the robot takes no change of one.

    ``robot_busy`` during an update, without a connection and in no known state; a clean
    holds nothing back. ``not_offered`` unless the robot has a list of its schedules and
    told that it keeps them itself.
    """
    state = _state_name(context)
    if state is None or state in _NO_DEVICE_STATES:
        raise _state_refused(state)
    if (
        not context.features.is_support_fetch_timer_summary
        or context.schedules_on_robot is not True
    ):
        raise ControlRefused("not_offered", "no schedules on the robot")
    timer_id = data.get("schedule")
    if not (isinstance(timer_id, str) and 1 <= len(timer_id) <= MAX_ID_LENGTH):
        raise ControlRefused("not_offered", "no id")
    return timer_id


def _schedule_of_request(
    context: ControlContext, data: Mapping[str, object]
) -> tuple[str, _ReadSchedule]:
    """The id of a request and what the read of this very request found of it."""
    timer_id = _check_schedule(context, data)
    if context.schedule is None:
        raise NotRead
    return timer_id, context.schedule


def _check_turning_on(
    context: ControlContext,
    data: Mapping[str, object],
    timer: CleanTimer,
    read: _ReadSchedule,
) -> None:
    """Refuse to turn on what the robot would not start, or would not start as told."""
    if read.now_failed:
        raise NotRead
    rooms = context.rooms
    if rooms is not None and rooms.map != context.map_flag:
        rooms = None  # those of the map before it
    why = turn_on_block(
        timer,
        plan_of(timer, context.features.clean_modes),
        current_map=context.map_flag,
        rooms=None if rooms is None else frozenset(label.id for label in rooms.labels),
        now=read.now,
        margin=timedelta(seconds=SCHEDULE_MARGIN_SECONDS),
    )
    if why == "time_passed":
        raise ControlRefused("time_passed")
    if why is not None:
        raise ControlRefused("not_offered", _NOT_TURNED_ON[why])
    if kind_of(timer) != "clean" and data.get("may_turn_on_other") is not True:
        raise ControlRefused("admins_only", "it starts no clean")


def _build_switch_schedule(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command that turns a schedule on or off, as the app sends it.

    Turned off is what must not start, whatever it became since the user saw it. Turned
    on is only what the user saw (its ``version``), else ``settings_changed``.
    """
    timer_id, read = _schedule_of_request(context, data)
    timer, turns_on = read.timer, data["on"] is True
    if timer is None:
        raise ControlRefused("settings_changed", "it is gone")
    if isinstance(timer, UnreadTimer):
        raise ControlRefused("not_offered", "not understood")
    if turns_on and data.get("version") != schedule_version(timer):
        raise ControlRefused("settings_changed", "another version")
    if (timer.status == "on") is turns_on:
        raise AlreadySet
    if turns_on:
        _check_turning_on(context, data, timer, read)
    return [(SWITCH_TIMER, [timer_id, "on" if turns_on else "off"])]


def _build_delete_schedule(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command that deletes a schedule, whatever it is, as the app sends it."""
    timer_id, read = _schedule_of_request(context, data)
    if read.timer is None:
        raise AlreadySet
    return [(DELETE_TIMER, [timer_id])]


SAVE_TIMER: Final = "set_timer"


@dataclass(frozen=True)
class _Save:
    """The schedule a request wants saved; ``rooms`` is ``None`` for the whole home.

    ``asked``: the date the user saw, of one that runs once.
    """

    id: str
    when: When
    asked: date | None
    rooms: tuple[int, ...] | None
    values: RoomValues
    params: dict[str, object]

    @property
    def sent(self) -> SentSchedule:
        return cron_of(self.when), self.params


async def _async_read_before_save(
    manager: VacuumManager, data: Mapping[str, object]
) -> _ReadSchedule:
    """Read the schedule that is edited; for a new one the list, and its id if there.

    For one that runs once the time after that, so that it is of right before the write.
    """
    timer_id = cast(str, data["schedule"])
    timer, ids = None, None
    if data["version"] is None:
        ids = await manager.async_timer_ids()
    if ids is None or timer_id in ids:
        timer, later = await manager.async_find_timer(timer_id)
        ids = ids if later is None else later
    read = _ReadSchedule(timer, ids)
    return read if data.get("date") is None else await _async_with_now(manager, read)


def _when_of_request(data: Mapping[str, object]) -> tuple[When, date | None]:
    """When a save is to run, and the date it names where it runs once.

    ``ValueError`` for what is no time or date, and without one of the two or with both.
    """
    hour, minute = map(int, cast(str, data["time"]).split(":"))
    at, days, text = time(hour, minute), data.get("days"), data.get("date")
    if (days is None) is (text is None):
        raise ValueError("not one of days and date")
    if text is None:
        return Weekly(at, tuple(cast(list[int], days))), None
    asked = date.fromisoformat(cast(str, text))
    if asked.isoformat() != text:  # another way to write one, as 2026-W52-5
        raise ValueError("no date of a schedule")
    return Once(at, asked.month, asked.day), asked


def _place_of_save(
    context: ControlContext, place: Mapping[str, object]
) -> tuple[tuple[int, ...] | None, int | None]:
    """The rooms of a save, none twice, and their map; ``None``: the whole home.

    ``map_changed`` and ``not_offered`` as for a clean of rooms.
    """
    if place.get("kind") == "whole_home":
        return None, None
    if not context.features.is_multi_map_segment_timer_supported:
        # It would clean the rooms of these numbers on whatever map it is.
        raise ControlRefused("not_offered", "no rooms in a schedule")
    rooms = _current_rooms(context, place)
    segments = _segments_of_request(rooms, place, least=1, most=MAX_ROOM_ID)
    return tuple(segments), rooms.map


def _save_of_request(context: ControlContext, data: Mapping[str, object]) -> _Save:
    """What a request wants saved, unless it is refused without asking the robot.

    The mode custom and the passes are judged only with the entry read
    (``_build_save_schedule``): one that has them may keep them.
    """
    timer_id = _check_schedule(context, data)
    features = context.features
    if not features.segment_clean_options:
        raise ControlRefused("not_offered", "without feature 114")
    if data["version"] is None and not (
        len(timer_id) == SCHEDULE_ID_DIGITS
        and timer_id.isascii()
        and timer_id.isdigit()
    ):
        raise ControlRefused("not_offered", "no id of a new schedule")
    rooms, map_flag = _place_of_save(context, cast(Mapping[str, object], data["place"]))
    values = _values_of_request(cast(Mapping[str, object], data["values"]))
    modes = features.clean_modes
    has_all = CleanPlan(rooms or (), map_flag, values)
    if values.mode != "custom" and not offered(values, rooms, modes, before=has_all):
        raise ControlRefused("not_offered", "a value the mode does not offer")
    shape = ScheduleShape(modes, maps=features.is_multi_map_segment_timer_supported)
    try:
        when, asked = _when_of_request(data)
        cron_of(when)
        params = schedule_params(rooms, map_flag, values, shape)
    except ValueError:
        raise ControlRefused("not_offered", "not to be built") from None
    return _Save(timer_id, when, asked, rooms, values, params)


def _is_stray_of_earlier(
    context: ControlContext,
    save: _Save,
    found: CleanTimer | UnreadTimer,
    seen: object,
) -> bool:
    """Whether an earlier save of ours was stored otherwise and may start by itself.

    ``seen``: the version the request names. An entry of that version the user saw, and
    may have changed in the app; one that is as the request wants it is no stray either.
    """
    earlier = context.unsure_saves.get(save.id)
    if earlier is None:
        return False
    if isinstance(found, CleanTimer) and (
        schedule_version(found) == seen or change_of(save.sent, found) is None
    ):
        return False
    return is_stray(earlier, found)


def _check_new(context: ControlContext, save: _Save, read: _ReadSchedule) -> None:
    """Refuse a new schedule whose id is taken, or one more than the robot has."""
    timer = read.timer
    if timer is not None:
        if isinstance(timer, CleanTimer) and change_of(save.sent, timer) is None:
            # The same request again, after a lost answer. One that is off is turned on,
            # but not when somebody put something into it that we do not know.
            if timer.status != "off":
                raise AlreadySet
            modes = context.features.clean_modes
            plan = plan_of(timer, modes)
            if edit_of(timer, plan, modes, current_map=context.map_flag) != "none":
                return
        raise ControlRefused("settings_changed", "the id is taken")
    others = set(read.ids or ()) - context.patrols
    if len(others) >= MAX_SCHEDULES:
        raise ControlRefused("too_many")


def _check_edit(
    context: ControlContext,
    save: _Save,
    timer: CleanTimer | UnreadTimer | None,
    seen: object,
) -> CleanPlan | None:
    """The plan of the entry that is edited, unless this edit of it is refused.

    Only the entry the user saw, and only one we understand in full: the save replaces
    all of it.
    """
    if timer is None:
        raise ControlRefused("settings_changed", "it is gone")
    if isinstance(timer, UnreadTimer):
        raise ControlRefused("not_offered", "not understood")
    if schedule_version(timer) != seen:
        raise ControlRefused("settings_changed", "another version")
    modes = context.features.clean_modes
    plan = plan_of(timer, modes)
    edit = edit_of(timer, plan, modes, current_map=context.map_flag)
    if plan is None or edit == "none":
        raise ControlRefused("not_offered", "not to be edited")
    if edit == "time" and (save.rooms or (), save.values) != (plan.rooms, plan.values):
        raise ControlRefused("not_offered", "only its time")
    return plan


def _check_date(save: _Save, read: _ReadSchedule) -> None:
    """Refuse one that runs once unless its time comes next on the date the user saw."""
    if save.asked is None:
        return
    if read.now_failed:
        raise NotRead
    if read.now is None:
        raise ControlRefused("not_offered", _NOT_TURNED_ON["zone_unknown"])
    margin = timedelta(seconds=SCHEDULE_MARGIN_SECONDS)
    if once_on(save.when.at, save.asked, read.now, margin=margin) is None:
        raise ControlRefused("time_passed")


def _build_save_schedule(
    context: ControlContext, data: Mapping[str, object]
) -> list[RobotCommand]:
    """The command that stores a schedule, as the app sends it.

    Or the one that turns off what the robot made of an earlier save: that goes first,
    and this request then saves nothing. An entry that is as asked already is not stored
    again, only turned on; but one the user edits that the robot does not accept any
    more is. One that runs once is stored or turned on only while its time is to come.
    """
    save, read = _save_of_request(context, data), context.schedule
    if read is None:
        raise NotRead
    timer, seen = read.timer, data["version"]
    if timer is not None and _is_stray_of_earlier(context, save, timer, seen):
        return [(SWITCH_TIMER, [save.id, "off"])]
    before = None
    if seen is None:
        _check_new(context, save, read)
    else:
        before = _check_edit(context, save, timer, seen)
    modes = context.features.clean_modes
    if not offered(save.values, save.rooms, modes, before=before):
        raise ControlRefused("not_offered", "a value the mode does not offer")
    # Of one that is as asked but for that.
    status = None
    if isinstance(timer, CleanTimer) and change_of(save.sent, timer) is None:
        status = timer.status
    if status == "on":
        raise AlreadySet
    _check_date(save, read)
    if status == "off":
        return [(SWITCH_TIMER, [save.id, "on"])]
    return [(SAVE_TIMER, set_timer_params(save.id, save.when, save.params))]


# The allowlist, by action; the settings of the vacuum have rows of their own.
COMMANDS: Final[Mapping[str, CommandRule]] = MappingProxyType(
    {
        "set_setting": CommandRule(
            action="set_setting",
            sends=_SETTING_COMMANDS,
            build=_build_set_setting,
            waits=True,
        ),
        "rooms": CommandRule(
            action="rooms",
            sends=frozenset({ROOMS_COMMAND}),
            build=_build_rooms,
            describe=_describe_rooms,
        ),
        "zones": CommandRule(
            action="zones",
            sends=frozenset({ZONES_COMMAND}),
            build=_build_zones,
            describe=_describe_zones,
        ),
        "reset_part": CommandRule(
            action="reset_part",
            sends=frozenset({RESET_COMMAND}),
            build=_build_reset_part,
            describe=_describe_reset_part,
            cleaning=False,
        ),
        "order": CommandRule(
            action="order",
            sends=frozenset({ORDER_COMMAND}),
            build=_build_order,
            describe=_describe_order,
            cleaning=False,
        ),
        "set_room_settings": CommandRule(
            action="set_room_settings",
            sends=frozenset({ROOM_SETTINGS_COMMAND}),
            build=_build_room_settings,
            describe=_describe_room_settings,
            cleaning=False,
            check=_check_room_settings,
            before=_async_read_table,
            waits=True,
            table=True,
        ),
        "reset_room_settings": CommandRule(
            action="reset_room_settings",
            sends=frozenset({ROOM_SETTINGS_COMMAND}),
            build=_build_reset_rooms,
            describe=_describe_room_settings,
            cleaning=False,
            check=_check_reset_rooms,
            before=_async_read_table,
            # A late second send would delete what was set in the app meanwhile. It goes
            # over MQTT alone, so not at all where that has no connection.
            once=True,
            table=True,
        ),
        "custom_rooms": CommandRule(
            action="custom_rooms",
            sends=frozenset({CUSTOM_ROOMS_COMMAND}),
            build=_build_custom_rooms,
            describe=_describe_custom_start,
            cleaning=False,
            check=_check_custom_rooms,
            before=_async_read_table,
            once=True,
            read_back_unanswered=True,
            table=True,
        ),
        "custom_zones": CommandRule(
            action="custom_zones",
            sends=frozenset({CUSTOM_ZONES_COMMAND}),
            build=_build_custom_zones,
            describe=_describe_custom_start,
            cleaning=False,
            once=True,
            read_back_unanswered=True,
        ),
        "whole_home": CommandRule(
            action="whole_home",
            sends=frozenset({WHOLE_HOME_COMMAND}),
            build=_build_whole_home,
            describe=lambda _commands: "the whole home",
            cleaning=False,
            once=True,
        ),
        "skip": CommandRule(
            action="skip",
            sends=frozenset({SKIP_COMMAND}),
            build=_build_skip,
            describe=lambda _commands: "skip",
            cleaning=False,
            check=lambda context, _data: _check_skip(context),
            before=lambda manager, _data: manager.async_read_live_for_control(),
            once=True,
            follow=True,
        ),
        "add_area": CommandRule(
            action="add_area",
            sends=frozenset({ADD_AREA_COMMAND}),
            build=_build_add_area,
            describe=lambda _commands: "1 area",
            cleaning=False,
            once=True,
            follow=True,
        ),
        "back_to_clean": CommandRule(
            action="back_to_clean",
            sends=frozenset(_RESUMED),
            build=_build_back_to_clean,
            describe=_describe_back_to_clean,
            cleaning=False,
            before=lambda manager, _data: manager.async_read_clean_status(),
            once=True,
            follow=True,
            read_back_unsent=_core_shows_old_way_back,
        ),
        "clean_tray": _dock_action_rule("clean_tray"),
        "drain_tank": _dock_action_rule("drain_tank"),
        "switch_schedule": CommandRule(
            action="switch_schedule",
            sends=frozenset({SWITCH_TIMER}),
            build=_build_switch_schedule,
            cleaning=False,
            check=_check_schedule,
            before=_async_read_schedule,
            once=True,
            schedule=True,
        ),
        "delete_schedule": CommandRule(
            action="delete_schedule",
            sends=frozenset({DELETE_TIMER}),
            build=_build_delete_schedule,
            cleaning=False,
            check=_check_schedule,
            before=_async_read_schedule,
            once=True,
            schedule=True,
        ),
        "save_schedule": CommandRule(
            action="save_schedule",
            sends=frozenset({SAVE_TIMER, SWITCH_TIMER}),
            build=_build_save_schedule,
            cleaning=False,
            check=_save_of_request,
            before=_async_read_before_save,
            once=True,
            schedule=True,
        ),
    }
)
# The rows of ``set_device_setting``, by the group and the name of the setting.
DEVICE_RULES: Final[Mapping[tuple[str, str], CommandRule]] = MappingProxyType(
    {(setting.group, setting.key): _device_rule(setting) for setting in DEVICE_SETTINGS}
)
# The whole allowlist.
RULES: Final = (*COMMANDS.values(), *DEVICE_RULES.values())


def rule_of(action: str, data: Mapping[str, object]) -> CommandRule | None:
    """The row of the allowlist a request asks for, if there is one."""
    if action == "set_device_setting":
        key = cast(str, data.get("group")), cast(str, data.get("setting"))
        return DEVICE_RULES.get(key)
    return COMMANDS.get(action)


@dataclass(frozen=True)
class ControlResult:
    """The answer of a control; ``reason`` only with ``refused``.

    ``room_settings``: for a row that goes by the settings of each room
    (``CommandRule.table``), those known after it, for whatever code; ``None`` when
    they are not. The websocket adds them to the ``payload``.
    ``differs``: how the entry differs from the one asked for, only with
    ``saved_differently``. ``found``: for ``save_schedule``, whatever the code, what
    this control read last of the entry; ``None``: nothing. The websocket adds it to the
    ``payload``, as the user of the connection is shown it.
    """

    code: ControlCode
    reason: RefusalReason | None = None
    applied: tuple[PartialSetting, ...] = ()
    unconfirmed: tuple[PartialSetting, ...] = ()
    room_settings: RoomSettingsAnswer | None = None
    differs: Difference | None = None
    found: _Found | None = None

    def payload(self) -> dict[str, object]:
        """The answer as the websocket sends it.

        ``applied`` and ``unconfirmed`` only with ``partial``: the settings
        whose command went through, and those whose command was not confirmed
        (it may still have been carried out) or was not sent.
        """
        if self.code == "partial":
            return {
                "code": self.code,
                "applied": list(self.applied),
                "unconfirmed": list(self.unconfirmed),
            }
        if self.differs is not None:
            return {"code": self.code, "differs": self.differs}
        if self.reason is None:
            return {"code": self.code}
        return {"code": self.code, "reason": self.reason}


@dataclass
class _Progress:
    """How far a control got: whether a command was handed to the source.

    ``began``: when it got the slot, on the event loop's clock. ``found``: what it read
    last of a schedule; ``ids``: those of the list, when a read-back asked for it.
    """

    sent: bool = False
    began: float = 0.0
    found: _Found | None = None
    ids: tuple[str, ...] | None = None


async def async_control(
    manager: VacuumManager, action: str, data: Mapping[str, object]
) -> ControlResult:
    """Answer a user's control: checked, built and sent in the control slot.

    An action that is not in the allowlist is ``not_allowed`` at once and takes
    no slot. Never raises.
    """
    short = short_id(manager.duid)
    rule = rule_of(action, data)
    if rule is None:
        _LOGGER.debug("Control %s of %s: not allowed", action, short)
        return ControlResult("not_allowed")
    result = await _async_answer(manager, rule, data)
    if rule.table and (known := manager.room_settings_answer()).kept is not None:
        return replace(result, room_settings=known)
    return result


async def _async_answer(
    manager: VacuumManager, rule: CommandRule, data: Mapping[str, object]
) -> ControlResult:
    """Run a rule; what became of it, with what a save read of its schedule."""
    progress = _Progress()
    result = await _async_answer_in_slot(manager, rule, data, progress)
    if rule.action != "save_schedule":
        return result
    return replace(result, found=progress.found)


async def _async_answer_in_slot(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    progress: _Progress,
) -> ControlResult:
    """Run a rule in the control slot; what became of it, never an error."""
    action = rule.action
    short = short_id(manager.duid)
    try:
        answer = await manager.async_control(
            lambda: _async_run(manager, rule, data, progress), waits=rule.waits
        )
    except Exception as err:
        # Never raised into the websocket: what went out may have been done.
        code: ControlCode = "timeout" if progress.sent else "unavailable"
        _LOGGER.debug(
            "Control %s of %s: %s (an error: %s)",
            action,
            short,
            code,
            type(err).__name__,
        )
        return ControlResult(code)
    if not isinstance(answer, ControlSlotRefusal):
        return answer
    if answer.code == "unavailable" and progress.sent:
        # Stopped after a command went out: it may have been carried out.
        _LOGGER.debug(
            "Control %s of %s: timeout (stopped after sending)", action, short
        )
        return ControlResult("timeout")
    _LOGGER.debug(
        "Control %s of %s: %s (%s)", action, short, answer.code, answer.reason
    )
    return ControlResult(answer.code)


def _consumables(manager: VacuumManager) -> dict[str, int | None]:
    """The counters of the parts as core holds them; ``None`` for one it lacks."""
    trait = read_attr(manager.coordinator.properties_api, "consumables")
    counters = {name: read_attr(trait, name) for name in PART_FIELDS.values()}
    return {
        name: value if type(value) is int else None for name, value in counters.items()
    }


def _context(
    manager: VacuumManager,
    answer: _ReadAnswer | None = None,
    *,
    device: bool = False,
) -> ControlContext:
    """Read what the rules check, from what core and the library hold; no request.

    ``answer``: what a read of this control gave, the row's own before the build
    or the one the build asked for. It counts however long it took: what the
    manager keeps of it for the next controls may be too old already. ``device``:
    for a row of ``DEVICE_RULES``; no other depends on what the dock tells.
    """
    source = manager.source
    fresh = {answer.name: answer.answer} if isinstance(answer, _ReadFresh) else {}
    robot = answer if isinstance(answer, RobotStatus) else None
    facts = source.device_facts() if device else None
    camera_word = None
    if facts is not None and isinstance(answer, _ReadCamera):
        robot, camera_word = answer.status, answer.word
        facts = replace(facts, camera=camera_word)
    table = answer.table if isinstance(answer, _ReadTable) else None
    schedule = answer if isinstance(answer, _ReadSchedule) else None
    answer = answer if isinstance(answer, CleanStatus) else None
    sequence = None if answer is None else answer.seq_type
    return ControlContext(
        features=source.features(),
        status=manager.coordinator.properties_api.status,
        map_flag=source.current_map_flag(),
        sequence=manager.clean_sequence if sequence is None else sequence,
        answer=manager.clean_status if answer is None else answer,
        rooms=manager.map_rooms,
        start_watched=manager.start_watched,
        dock_watched=manager.dock_watched(),
        known=manager.known_codes(),
        maybe=manager.known_codes(unsure=True),
        smart_plan=manager.may_be_in_smart_plan(),
        consumables=_consumables(manager),
        place=manager.live.room_id,
        device_facts=facts,
        device=manager.known_device_values() if device else DeviceValues(),
        fresh=fresh,
        task_running=device and manager.task_running,
        robot=robot,
        table=table,
        location=source.location(),
        camera_word=camera_word,
        schedule=schedule,
        schedules_on_robot=source.schedules_on_robot(),
        patrols=manager.schedule_patrols,
        unsure_saves=manager.unsure_saves,
    )


async def _async_run(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    progress: _Progress,
) -> ControlResult:
    """Build the commands of a rule and send them, one after the other.

    The first that fails ends it: nothing is retried, and nothing after it is
    sent. A control that sent something asks core for one read-back. A row that
    is no cleaning setting (``CommandRule.cleaning``) changes nothing of what is
    known of the settings.
    """
    progress.began = asyncio.get_running_loop().time()
    action = rule.action
    short = short_id(manager.duid)
    commands = await _async_prepare(manager, rule, data, progress)
    if isinstance(commands, ControlResult):
        return commands
    done = 0
    if rule.cleaning:
        manager.forget_clean_values()
    if action == "order":
        # From here on the robot may hold either order, until it confirms.
        _note_order(manager, data, None)
    if rule.device is not None:
        run = _async_run_device if rule.device.camera is None else _async_run_camera
        return await run(manager, rule, rule.device, commands, progress)
    if action in {"set_room_settings", "reset_room_settings"} or rule.schedule:
        return await _READS_BACK[action](manager, rule, data, commands, progress)
    # Core's codes just before each command that went through.
    befores: list[dict[str, int | None]] = []
    for name, params in commands:
        if rule.dock is not None:
            # Before it goes: core may show the action while the answer is awaited.
            manager.note_dock_action(rule.dock)
        progress.sent = True
        before = manager.core_setting_codes()
        outcome = await _async_send(manager, action, name, params, once=rule.once)
        if outcome is not None:
            break
        befores.append(before)
        done += 1
    else:
        if rule.cleaning:
            _note_control(manager, commands, befores)
        _note_done(manager, rule, data, commands)
        _read_back(manager, action)
        _LOGGER.debug("Control %s of %s: ok", action, short)
        return ControlResult("ok")
    if rule.cleaning:
        _note_control(manager, commands, befores, unanswered=outcome == "timeout")
    _note_not_done(manager, rule, outcome)
    if done == 0:
        return ControlResult(outcome)
    _read_back(manager, action)
    _log_partial(manager, action, done, len(commands), outcome)
    applied = _settings_of(commands[:done])
    return ControlResult(
        "partial",
        applied=applied,
        unconfirmed=tuple(
            key for key in _settings_of(commands[done:]) if key not in applied
        ),
    )


def _log_partial(
    manager: VacuumManager, action: str, done: int, count: int, outcome: str
) -> None:
    _LOGGER.debug(
        "Control %s of %s: partial (%d of %d sent, then %s)",
        action,
        short_id(manager.duid),
        done,
        count,
        outcome,
    )


async def _async_run_device(
    manager: VacuumManager,
    rule: CommandRule,
    setting: DeviceSetting,
    commands: list[RobotCommand],
    progress: _Progress,
) -> ControlResult:
    """Send the commands of a setting of the vacuum and tell the manager of it.

    One after the other, in this one control; the first that does not go through ends
    it. One read-back: core's of its own values, after success, as for the cleaning
    settings; of the others one series of our own reads (``read_back``), also without
    success, since the robot may have taken the value. A change that went through only
    in part is not noted: until the read-back the row keeps the value it had.
    """
    before = manager.device_values_before(setting)
    progress.sent = True
    done = 0
    outcome: Literal["timeout", "failed"] | None = None
    for name, params in commands:
        outcome = await _async_send(manager, rule.action, name, params, once=rule.once)
        if outcome is not None:
            break
        done += 1
    if outcome is None:
        manager.note_device_values(setting, commands, before)
    elif outcome == "timeout":
        manager.note_device_unanswered(setting, commands, before)
    if before.read_back:
        manager.request_device_reads(before.read_back)
        _LOGGER.debug(
            "Control %s of %s: read back asked", rule.action, short_id(manager.duid)
        )
    elif outcome is None:
        _read_back(manager, rule.action)
    if outcome is not None and done == 0:
        return ControlResult(outcome)
    if outcome is not None:
        _log_partial(manager, rule.action, done, len(commands), outcome)
        return ControlResult(
            "partial", unconfirmed=(cast(PartialSetting, setting.key),)
        )
    _LOGGER.debug("Control %s of %s: ok", rule.action, short_id(manager.duid))
    return ControlResult("ok")


async def _async_run_camera(
    manager: VacuumManager,
    rule: CommandRule,
    setting: DeviceSetting,
    commands: list[RobotCommand],
    progress: _Progress,
) -> ControlResult:
    """Write the camera word once and read it back in this one control.

    The read decides, whatever the robot answered; without one the answer to the write
    counts. Another option that reads back not as sent was changed elsewhere meanwhile:
    it is logged and never repaired, as a second write would undo it. When neither tells
    what the robot has, the word read before the write is held no longer: it would hide
    a core that has the new one already. A stop in between changes none of this: a word
    the robot confirmed is held, also through a reload.
    """
    [(name, params)] = commands  # the one command of ``_camera_setting``
    word = cast(int, cast(list[object], params)[0])
    row = cast(CameraRow, setting.camera)
    short = short_id(manager.duid)
    progress.sent = True
    found: int | None = None
    now: int | None = None  # what the robot has now, as far as it told
    try:
        outcome = await _async_send(manager, rule.action, name, params, once=True)
        now = word if outcome is None else None
        await asyncio.sleep(CAMERA_READ_BACK_SECONDS)
        with contextlib.suppress(Exception):  # its type is in the log of the read
            now = found = await manager.async_read_camera_status()
    finally:
        if now is None:
            manager.release_camera_status()
        else:
            manager.note_camera_status(now)
    code: ControlCode = outcome or "ok"
    if found is None:
        told = "not read back"
    else:
        own = row.mask if is_on(row, word) else row.mask | row.with_off
        if (found ^ word) & own:
            code, told = "timeout", "read back without the change"
        else:
            code, told = "ok", "read back as asked"
        if (found ^ word) & ~own:
            _LOGGER.debug(
                "Control %s of %s: other options read back not as sent",
                rule.action,
                short,
            )
    _read_back(manager, rule.action)
    _LOGGER.debug("Control %s of %s: %s (%s)", rule.action, short, code, told)
    return ControlResult(code)


async def _async_write_table(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    commands: list[RobotCommand],
    progress: _Progress,
) -> tuple[Literal["timeout", "failed"] | None, RoomTable | None]:
    """Write the settings of each room and read them back, in this one control.

    What became of the write (``None``: the robot said ok) and the table read after
    it, ``None`` without a read of the map of the request.
    """
    [(name, params)] = commands  # the one command of either row of the table
    manager.forget_room_settings()
    progress.sent = True
    outcome = await _async_send(manager, rule.action, name, params, once=rule.once)
    return outcome, await _async_read_back_table(manager, data)


async def _async_run_table(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    commands: list[RobotCommand],
    progress: _Progress,
) -> ControlResult:
    """Write the settings of some rooms, with those of all others.

    The read after it decides: with the change there it is ``ok`` whatever the
    robot answered, as it may confirm a write late or not at all, and ``timeout`` when
    the robot said ``ok`` without it. Without a read of the map of the request the
    answer to the write counts.
    """
    [(_, params)] = commands  # the one command of ``_build_room_settings``
    short = short_id(manager.duid)
    features, changes = manager.source.features(), _room_changes(data)
    outcome, table = await _async_write_table(manager, rule, data, commands, progress)
    code: ControlCode = outcome or "ok"
    if table is None:
        found = "not read back"
    else:
        if holds_changes(
            table,
            changes,
            features.clean_modes,
            passes=features.is_custom_clean_mode_count_supported,
        ):
            code, found = "ok", "read back as asked"
        else:
            code, found = outcome or "timeout", "read back without the change"
        written = cast(list[dict[str, object]], params)
        if others := _others_changed(written, table, changes):
            _LOGGER.debug(
                "Control %s of %s: %d other room(s) read back not as sent",
                rule.action,
                short,
                others,
            )
    _LOGGER.debug("Control %s of %s: %s (%s)", rule.action, short, code, found)
    return ControlResult(code)


async def _async_run_reset_rooms(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    commands: list[RobotCommand],
    progress: _Progress,
) -> ControlResult:
    """Delete the settings of all rooms.

    ``ok`` only when the table read after it is empty, whatever the robot answered: its
    word alone proves nothing, also not where that read failed or is of another map.
    """
    outcome, table = await _async_write_table(manager, rule, data, commands, progress)
    code: ControlCode = outcome or "timeout"
    if table is None:
        found = "not read back"
    elif table:
        found = "read back with settings"
    else:
        code, found = "ok", "read back empty"
    _LOGGER.debug(
        "Control %s of %s: %s (%s)", rule.action, short_id(manager.duid), code, found
    )
    return ControlResult(code)


async def _async_run_schedule(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    commands: list[RobotCommand],
    progress: _Progress,
) -> ControlResult:
    """Change a schedule once and read it back, in this one control.

    The read decides: with the change there it is ``ok`` whatever the robot answered.
    Without it the answer to the write counts, but an ``ok`` proves nothing, so it is a
    ``timeout``, and so is a change that was not read back. What was found is told to
    the manager, and a change that was not seen puts the list in doubt.
    """
    [(name, params)] = commands
    timer_id = cast(str, data["schedule"])

    async def find() -> _Found:
        timer, ids = await manager.async_find_timer(timer_id, end=end)
        if ids is not None:
            manager.note_timer(timer_id, timer)
            manager.note_timer_ids(ids)
        return timer or "gone"

    async def is_there() -> bool:
        # The list, as it is the one read whose answer without the id is known.
        ids = await manager.async_timer_ids()
        if timer_id not in ids:
            manager.note_timer(timer_id, None)
        manager.note_timer_ids(ids)
        return timer_id in ids

    def is_switched(found: _Found) -> bool:
        wanted = cast(list[object], params)[1]
        return isinstance(found, CleanTimer) and found.status == wanted

    progress.sent = True
    outcome = await _async_send(manager, rule.action, name, params, once=rule.once)
    silent, end = outcome == "timeout", progress.began + SCHEDULE_CONTROL_SECONDS
    done: bool | None = None
    if name == DELETE_TIMER:
        there = await _async_read_until(
            manager, is_there, lambda found: not found, silent=silent, end=end
        )
        done = None if there is None else not there
    elif (
        found := await _async_read_until(
            manager, find, is_switched, silent=silent, end=end
        )
    ) is not None:
        done = is_switched(found)
        manager.note_timer(timer_id, None if found == "gone" else found)
    code: ControlCode
    if done:
        code, told = "ok", "read back as asked"
    elif done is None:
        code, told = "timeout", "not read back"
    else:
        code, told = outcome or "timeout", "read back without the change"
    if code != "ok":
        manager.doubt_schedules()
    elif params != [timer_id, "off"]:
        # Deleted, or turned on by a user who wants it as it is.
        manager.forget_save(timer_id)
    _LOGGER.debug(
        "Control %s of %s: %s (%s)", rule.action, short_id(manager.duid), code, told
    )
    return ControlResult(code)


def _became(
    save: UnsureSave, found: _Found, *, went: bool = True
) -> Difference | Literal["saved", "unseen"]:
    """What the robot made of a save, by the last read after it.

    ``unseen``: the entry of before is still there, or none. Only one that was not on
    and now is shows that the save arrived with the old content. Never raises: what
    cannot be compared may start at any time and place. ``went``: whether the save was
    sent at all; else the robot left nothing out of it.
    """
    if found == "gone":
        return "unseen"
    try:
        if isinstance(found, UnreadTimer):
            return "time_or_place"
        before = save.before
        differs = made_of(save, found) if went else change_of(save.sent, found)
        if differs is None:
            return "saved"
        if before is None or not same_content(found, before):
            return differs
        came_on = found.status == "on" and before.status != "on"
        return differs if came_on else "unseen"
    except Exception:
        return "time_or_place"


@dataclass
class _SaveRun:
    """The steps of one save of a schedule: read it, switch it, tell how it ended.

    ``after``: what was read last of it since a command went; ``None``: nothing.
    ``outcome``: of the last command, as of ``_async_send``.
    """

    manager: VacuumManager
    rule: CommandRule
    timer_id: str
    progress: _Progress
    after: _Found | None = None
    outcome: Literal["timeout", "failed"] | None = None

    async def send(self, name: str, params: Params) -> None:
        self.progress.sent = True
        self.outcome = await _async_send(
            self.manager, self.rule.action, name, params, once=self.rule.once
        )

    async def read_until(
        self, settled: Callable[[_Found], bool], end: float
    ) -> _Found | None:
        """Read the entry back after the last command."""
        return await _async_read_until(
            self.manager,
            lambda: self.find(end),
            settled,
            silent=self.outcome == "timeout",
            end=end,
        )

    async def find(self, end: float) -> _Found:
        """Read the entry; nothing is noted yet, as it may have to be turned off."""
        timer, ids = await self.manager.async_find_timer(self.timer_id, end=end)
        found: _Found = timer or "gone"
        self.progress.found = self.after = found
        # A list from before an entry that shows only now is no list of today.
        self.progress.ids = ids
        return found

    async def switch(self, status: Literal["on", "off"], end: float) -> bool:
        """Turn the entry on or off, once; whether the read after it shows that."""

        def is_so(found: _Found) -> bool:
            if isinstance(found, CleanTimer):
                return (found.status == "on") is (status == "on")
            return found == "gone" and status == "off"

        await self.send(SWITCH_TIMER, [self.timer_id, status])
        found = await self.read_until(is_so, end)
        return found is not None and is_so(found)

    async def turn_off(self) -> bool:
        """Turn off what may start where nobody expects it, in a time of its own."""
        end = asyncio.get_running_loop().time() + SCHEDULE_OFF_SECONDS
        off = await self.switch("off", end)
        if off:
            self.manager.forget_save(self.timer_id)
        return off

    def ended(self, result: ControlResult, told: str, *, sure: bool) -> ControlResult:
        """Note what was found, and log how it ended; ``sure``: the read showed it.

        Only what was read since: the entry of before tells nothing of a save.
        """
        manager, found = self.manager, self.after
        if found is not None:
            manager.note_timer(self.timer_id, None if found == "gone" else found)
        if self.progress.ids is not None:
            manager.note_timer_ids(self.progress.ids)
        if not sure:
            manager.doubt_schedules()
        _LOGGER.debug(
            "Control %s of %s: %s (%s)",
            self.rule.action,
            short_id(manager.duid),
            result.code,
            told,
        )
        return result


# How the turning off of a wrong schedule ended, for the log.
_OFF_TOLD: Final[Mapping[bool, str]] = MappingProxyType(
    {True: "turned off", False: "not turned off"}
)
_STORED_ELSEWHERE: Final = ControlResult("saved_differently", differs="time_or_place")


async def _async_run_save(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    commands: list[RobotCommand],
    progress: _Progress,
) -> ControlResult:
    """Store a schedule once, read it back, and turn a wrong one off, in this control.

    The read decides, as in ``_async_run_schedule``. One stored for another time or
    place could start where nobody expects it, so it is turned off: whatever the time,
    before anything is noted or logged about it, and whatever went wrong meanwhile. A
    save that nothing confirmed is remembered for the next one (``note_save``).
    """
    [(name, params)] = commands
    run = _SaveRun(manager, rule, cast(str, data["schedule"]), progress)
    end = progress.began + SCHEDULE_CONTROL_SECONDS
    if params == [run.timer_id, "on"]:
        return await _async_only_turn_on(run, cast(CleanTimer, progress.found), end)
    if name == SWITCH_TIMER:
        off = await run.turn_off()
        told = f"an earlier save was stored differently, {_OFF_TOLD[off]}"
        return run.ended(_STORED_ELSEWHERE, told, sure=off)

    [[_, [cron, [_, sent]]]] = cast(list[Any], params)
    before = progress.found if isinstance(progress.found, CleanTimer) else None
    save = UnsureSave((cron, sent), before)
    manager.note_save(run.timer_id, save)
    await run.send(name, params)

    def is_seen(found: _Found) -> bool:
        # The status alone tells nothing: somebody may have changed that of the old one.
        # Nor does the very entry of before, also when it is as asked.
        if not isinstance(found, CleanTimer):
            return found != "gone"
        if found == before:
            return False
        return (
            made_of(save, found) is None
            or before is None
            or not same_content(found, before)
        )

    found = await run.read_until(is_seen, end)
    became = None if found is None else _became(save, found)
    if became != "saved":
        return await _async_not_as_asked(run, became)
    if cast(CleanTimer, found).status != "off":
        return run.ended(ControlResult("ok"), "saved as asked", sure=True)
    return await _async_turn_on_saved(run, save, end)


async def _async_turn_on_saved(
    run: _SaveRun, save: UnsureSave, end: float
) -> ControlResult:
    """Turn on an entry that was stored as asked, but off."""
    on = False
    if asyncio.get_running_loop().time() < end:
        on = await run.switch("on", end)
        # The entry may have become another one since it was read as asked.
        became = _became(save, cast(_Found, run.after))
        if became != "saved":
            return await _async_not_as_asked(run, became)
    told = "saved but off, turned on" if on else "saved but off, not turned on"
    return run.ended(ControlResult("ok"), told, sure=on)


async def _async_not_as_asked(
    run: _SaveRun, became: Difference | Literal["unseen"] | None
) -> ControlResult:
    """End a save whose entry is not read back as asked, also after it was turned on.

    One that is on at another time or place is turned off, as the last command; nothing
    else is sent. ``None``: it was not read back.
    """
    if became is None:
        return run.ended(ControlResult("timeout"), "not read back", sure=False)
    if became == "unseen":
        code = run.outcome or "timeout"
        told = "read back without the change"
        return run.ended(ControlResult(code), told, sure=False)
    if became == "settings":
        result = ControlResult("saved_differently", differs="settings")
        return run.ended(result, "saved differently (settings)", sure=True)
    # One in a shape we do not know may be on.
    may_start = not isinstance(run.after, CleanTimer) or run.after.status == "on"
    off = may_start and await run.turn_off()
    told = f"saved differently (time or place), {_OFF_TOLD[off]}"
    return run.ended(_STORED_ELSEWHERE, told, sure=off or not may_start)


async def _async_only_turn_on(
    run: _SaveRun, before: CleanTimer, end: float
) -> ControlResult:
    """Turn on an entry that is as asked but for that; nothing is stored again.

    ``ok`` only when it is read back on, as for ``switch_schedule``, and still as asked.
    An earlier save of it is then forgotten.
    """
    on = await run.switch("on", end)
    if run.after is None:
        return await _async_not_as_asked(run, None)
    asked = before.cron, cast(dict[str, object], in_full(before).params)
    became = _became(UnsureSave(asked, before), run.after, went=False)
    if became != "saved":
        return await _async_not_as_asked(run, became)
    if not on:
        return await _async_not_as_asked(run, "unseen")
    run.manager.forget_save(run.timer_id)
    return run.ended(ControlResult("ok"), "as asked already, turned on", sure=True)


# The rows whose own read-back decides, and how each of them runs.
_READS_BACK: Final = MappingProxyType(
    {
        "set_room_settings": _async_run_table,
        "reset_room_settings": _async_run_reset_rooms,
        "switch_schedule": _async_run_schedule,
        "delete_schedule": _async_run_schedule,
        "save_schedule": _async_run_save,
    }
)


async def _async_read_until[T](
    manager: VacuumManager,
    read: Callable[[], Awaitable[T]],
    settled: Callable[[T], bool],
    *,
    silent: bool,
    end: float,
) -> T | None:
    """Our read-back: after 1 s (5 s after silence), once more 5 s later unless settled.

    The last answer; ``None``: neither read was answered. No request starts after
    ``end`` (the loop's clock). An error in ``settled`` counts as settled: what cannot
    be compared is the caller's to judge.
    """
    loop = asyncio.get_running_loop()
    first = SCHEDULE_READ_BACK_LATE_SECONDS if silent else SCHEDULE_READ_BACK_SECONDS
    found: T | None = None
    for delay in (first, SCHEDULE_READ_BACK_LATE_SECONDS):
        if loop.time() + delay >= end:
            break
        await asyncio.sleep(delay)
        try:
            found = await read()
        except Exception as err:
            _LOGGER.debug(
                "Schedules of %s: not read back: %s",
                short_id(manager.duid),
                type(err).__name__,
            )
            continue
        try:
            if settled(found):
                break
        except Exception:
            break
    return found


async def _async_read_back_table(
    manager: VacuumManager, data: Mapping[str, object]
) -> RoomTable | None:
    """The settings of each room after a write; ``None`` without those of its map.

    The current map may have changed since the request: the same room number of
    another floor, or of rooms divided anew, tells nothing of the write. After a read
    that failed a client's next one asks the robot, without the ten seconds.
    """
    try:
        await manager.async_read_room_table()
    except Exception:  # its type is in the log of the read
        manager.forget_room_settings()
        return None
    kept = manager.room_settings_answer().kept
    asked = data["map"], data["map_rooms_version"]
    if kept is None or (kept.map, kept.version) != asked:
        return None
    return kept.value


def _others_changed(
    written: list[dict[str, object]], table: RoomTable, changes: Mapping[int, object]
) -> int:
    """How many rooms that were not changed the robot has otherwise than sent."""
    sent = {segment_of(entry): entry for entry in written}
    found = {segment_of(entry): entry for entry in table}
    others = (sent.keys() | found.keys()) - changes.keys()
    return sum(sent.get(room) != found.get(room) for room in others)


def _note_done(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    commands: list[RobotCommand],
) -> None:
    """Tell the manager what a control that went through changed on the robot."""
    if rule.action == "order":
        [(_, stored)] = commands
        _note_order(manager, data, tuple(cast(list[int], stored)))
    if rule.action in _STARTS:
        # Before the read-back, which still shows the robot on its dock.
        manager.note_start()
    if rule.follow:
        manager.note_action()


def _note_not_done(
    manager: VacuumManager, rule: CommandRule, outcome: Literal["timeout", "failed"]
) -> None:
    """Tell the manager, and core where it helps, of a command that failed."""
    if rule.follow and outcome == "timeout":
        # It may have been carried out: the robot tells where it goes.
        manager.note_action()
    if rule.read_back_unanswered and outcome == "timeout":
        _read_back(manager, rule.action)
    if rule.dock is not None and outcome == "failed":
        # The robot's own refusal; without an answer the action stays watched.
        manager.drop_dock_action()


def _note_order(
    manager: VacuumManager,
    data: Mapping[str, object],
    segments: tuple[int, ...] | None,
) -> None:
    """Tell the manager the order the robot took, or that it is not known now."""
    manager.note_clean_order(
        cast(int, data["map"]), cast(str, data["map_rooms_version"]), segments
    )


# What a command writes, by the parameter that carries it or by its own name.
_PARAM_KEYS: Final[dict[str, PartialSetting]] = {
    "fan_power": "fan",
    "water_box_mode": "water",
    "mop_mode": "route",
}
_COMMAND_KEYS: Final[dict[str, PartialSetting]] = {
    "set_custom_mode": "fan",
    "set_water_box_custom_mode": "water",
    "set_mop_mode": "route",
}


def _settings_of(commands: list[RobotCommand]) -> tuple[PartialSetting, ...]:
    """The settings the commands write, in the card's order, none twice.

    Read from the parameters a command carries (a motor mode command holds
    suction and water, and a route only when it has one), never from the
    command's name alone.
    """
    found: set[PartialSetting] = set()
    for name, params in commands:
        if name not in _SETTING_COMMANDS:
            continue
        if name in _COMMAND_KEYS:
            found.add(_COMMAND_KEYS[name])
            continue
        for item in params if isinstance(params, list) else [params]:
            if isinstance(item, dict):
                found.update(key for param, key in _PARAM_KEYS.items() if param in item)
    return tuple(key for key in _PARAM_KEYS.values() if key in found)


def _sent_values(commands: list[RobotCommand]) -> dict[str, int]:
    """The codes that commands the robot took set: fan, water, route, passes.

    From the parameters as ``_settings_of`` reads them; a single setting's
    command carries its code first, the passes come as ``repeat``. Only the
    commands of the settings: the passes of a room clean are that clean's,
    not the robot's setting.
    """
    values: dict[str, int] = {}
    for name, params in commands:
        if name not in _SETTING_COMMANDS:
            continue
        single = _COMMAND_KEYS.get(name)
        for item in params if isinstance(params, list) else [params]:
            if single is not None and type(item) is int:
                values[single] = item
            elif isinstance(item, dict):
                for param, key in (*_PARAM_KEYS.items(), ("repeat", "passes")):
                    if type(item.get(param)) is int:
                        values[key] = item[param]
    return values


async def _async_prepare(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    progress: _Progress,
) -> list[RobotCommand] | ControlResult:
    """The commands of a rule, after the read it needs first, if it needs one."""
    answer: _ReadAnswer | None = None
    if rule.before is not None:
        read = await _async_before(manager, rule, rule.before, data)
        if isinstance(read, ControlResult):
            return read
        answer = read
    if isinstance(answer, _ReadSchedule):
        # Now, as a refusal and a request that is done already end in the build.
        # The schedule first: one that is gone is then no difference of the list.
        progress.found = answer.timer or "gone"
        manager.note_timer(cast(str, data["schedule"]), answer.timer)
        if answer.ids is not None:
            manager.note_timer_ids(answer.ids)
    built = await _async_build(manager, rule, data, answer)
    if (
        rule.action == "save_schedule"
        and isinstance(built, ControlResult)
        and built.code == "ok"
    ):
        # The entry is as asked: what became of an earlier save matters no more.
        manager.forget_save(cast(str, data["schedule"]))
    if (
        isinstance(built, ControlResult)
        and rule.read_back_unsent is not None
        and isinstance(answer, CleanStatus)
        and rule.read_back_unsent(manager.coordinator.properties_api.status, answer)
    ):
        # The robot is not as core's status still tells the card.
        _read_back(manager, rule.action)
    return built


async def _async_before(
    manager: VacuumManager,
    rule: CommandRule,
    read: ReadBefore,
    data: Mapping[str, object],
) -> _ReadAnswer | ControlResult | None:
    """Make the read a row needs before its build, or say why nothing goes.

    Not made when core's status refuses the request already (``check``). The
    status, the setting, the settings of the rooms or the schedule it gave, ``None``
    for a read of another kind that succeeded.
    """
    action = rule.action
    short = short_id(manager.duid)
    if rule.check is not None and (
        refused := _checked(manager, rule, rule.check, data)
    ):
        return refused
    failed: str | None = None
    try:
        found = await read(manager, data)
    except Exception as err:
        failed = f"the read before it failed: {type(err).__name__}"
    else:
        if found is False:
            failed = "the read before it failed"
        elif not manager.core_available:
            # Core's update failed while the robot was asked: nothing goes.
            failed = "last core update failed"
    if failed is not None:
        _LOGGER.debug("Control %s of %s: unavailable (%s)", action, short, failed)
        return ControlResult("unavailable")
    kinds = (
        CleanStatus,
        _ReadFresh,
        RobotStatus,
        _ReadTable,
        _ReadCamera,
        _ReadSchedule,
    )
    return found if isinstance(found, kinds) else None


def _checked(
    manager: VacuumManager,
    rule: CommandRule,
    check: Callable[[ControlContext, Mapping[str, object]], object],
    data: Mapping[str, object],
) -> ControlResult | None:
    """Run a row's check before its read; why it refuses, or ``None``."""
    short = short_id(manager.duid)
    try:
        check(_context(manager, device=rule.device is not None), data)
    except ControlRefused as err:
        return _refused(rule.action, short, err)
    except Exception as err:
        _LOGGER.debug(
            "Control %s of %s: unavailable (features not read: %s)",
            rule.action,
            short,
            type(err).__name__,
        )
        return ControlResult("unavailable")
    return None


def _refused(action: str, short: str, err: ControlRefused) -> ControlResult:
    """Log why a rule refused a request; its answer."""
    if err.detail is None:
        _LOGGER.debug("Control %s of %s: refused (%s)", action, short, err.reason)
    else:
        _LOGGER.debug(
            "Control %s of %s: refused (%s: %s)", action, short, err.reason, err.detail
        )
    return ControlResult("refused", err.reason)


async def _async_build(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    answer: _ReadAnswer | None = None,
) -> list[RobotCommand] | ControlResult:
    """The commands of a rule, reading the cleaning sequence first if it needs it.

    At most one ``get_status`` a vacuum within ``SEQUENCE_FRESH_SECONDS``,
    answered or not.
    """
    action = rule.action
    short = short_id(manager.duid)
    commands = _build(manager, rule, data, answer)
    if isinstance(commands, str):
        # Read the cleaning sequence (one ``get_status``), then build again.
        if manager.status_asked_recently:
            _LOGGER.debug(
                "Control %s of %s: busy (%s)",
                action,
                short,
                _ASKED_RECENTLY[commands] % SEQUENCE_FRESH_SECONDS,
            )
            return ControlResult("busy")
        try:
            answer = await manager.async_read_clean_status()
        except Exception:
            _LOGGER.debug(
                "Control %s of %s: unavailable (cleaning sequence not read)",
                action,
                short,
            )
            return ControlResult("unavailable")
        if not manager.core_available:
            # Core's update failed while the robot was asked: nothing goes.
            _LOGGER.debug(
                "Control %s of %s: unavailable (last core update failed)",
                action,
                short,
            )
            return ControlResult("unavailable")
        commands = _build(manager, rule, data, answer)
        if isinstance(commands, str):
            _LOGGER.debug(
                "Control %s of %s: refused (robot_busy: no cleaning sequence)",
                action,
                short,
            )
            return ControlResult("refused", "robot_busy")
    return commands


def _note_control(
    manager: VacuumManager,
    commands: list[RobotCommand],
    befores: list[dict[str, int | None]],
    *,
    unanswered: bool = False,
) -> None:
    """Show what the commands that went through set, in one push.

    ``unanswered``: the command after them got no answer and may have been
    carried out, so what was known of its settings is not sure any more.
    ``befores`` holds core's codes just before each of them went. The values
    and the sequence are noted first, then the card's settings are built once,
    so that no state between them goes out.
    """
    sent: dict[str, int] = {}
    before: dict[str, int | None] = {}
    for command, core in zip(commands, befores, strict=False):
        for key, code in _sent_values([command]).items():
            sent[key] = code
            before[key] = core[key]
    manager.note_sent_values(sent, before)
    if unanswered:
        manager.note_unanswered(_sent_values([commands[len(befores)]]))
    _note_sequence(manager, commands, len(befores))
    manager.refresh_cleaning()


def _note_sequence(
    manager: VacuumManager, commands: list[RobotCommand], done: int
) -> None:
    """Tell the manager what a control did to the robot's cleaning sequence.

    The sequence command that went through set it; one without an answer or
    with an error may or may not have: it is unknown until it is read again.
    """
    for index, (name, params) in enumerate(commands):
        if name != SEQUENCE_COMMAND:
            continue
        seq_type = params.get("type") if isinstance(params, dict) else None
        known = seq_type if isinstance(seq_type, int) and index < done else None
        manager.note_clean_sequence(known)


def _build(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    answer: _ReadAnswer | None = None,
) -> list[RobotCommand] | ControlResult | ReadFirst:
    """The commands of a rule, or why nothing goes; never raises.

    A ``ReadFirst``: the rule needs our own ``get_status`` read first.
    """
    action = rule.action
    short = short_id(manager.duid)
    try:
        context = _context(manager, answer, device=rule.device is not None)
    except Exception as err:
        _LOGGER.debug(
            "Control %s of %s: unavailable (features not read: %s)",
            action,
            short,
            type(err).__name__,
        )
        return ControlResult("unavailable")
    built = _built(rule, context, data, short)
    if built is _READ_FIRST:
        return "sequence"
    if built is _READ_WATER_FIRST:
        return "water"
    if isinstance(built, ControlResult):
        return built
    commands = _well_formed(built, rule.sends)
    if commands is None:
        # A row may send only what it names; a build that makes nothing, more
        # or something that is no command is a mistake of the row: nothing goes.
        _LOGGER.debug(
            "Control %s of %s: not allowed (built outside its rule)", action, short
        )
        return ControlResult("not_allowed")
    if rule.describe is not None:
        _LOGGER.debug("Control %s of %s: %s", action, short, rule.describe(commands))
    return commands


# A build that needs the cleaning sequence read first, or the robot's water.
_READ_FIRST: Final = object()
_READ_WATER_FIRST: Final = object()
# Why a control needs our own ``get_status`` first.
type ReadFirst = Literal["sequence", "water"]
# Why it is not asked again yet, by that need.
_ASKED_RECENTLY: Final[dict[str, str]] = {
    "sequence": "cleaning sequence asked less than %s s ago, no sequence known",
    "water": "robot's status asked less than %s s ago, core's water is an old level",
}


def _built(  # noqa: PLR0911 - one return per outcome
    rule: CommandRule,
    context: ControlContext,
    data: Mapping[str, object],
    short: str,
) -> object:
    """What a rule's build gives, or why nothing goes; ``_READ_FIRST``."""
    action = rule.action
    try:
        return rule.build(context, data)
    except ControlRefused as err:
        return _refused(action, short, err)
    except WaterNeeded:
        _LOGGER.debug(
            "Control %s of %s: reads the robot's status first (core's water is "
            "an old level)",
            action,
            short,
        )
        return _READ_WATER_FIRST
    except SequenceNeeded:
        _LOGGER.debug(
            "Control %s of %s: reads the cleaning sequence first", action, short
        )
        return _READ_FIRST
    except AlreadySet:
        # As the app: the robot is as asked already (in the mode, or cleaning).
        # Nothing goes. A read-back only by the row's ``read_back_unsent``.
        _LOGGER.debug("Control %s of %s: ok (already so, nothing sent)", action, short)
        return ControlResult("ok")
    except NotRead:
        _LOGGER.debug(
            "Control %s of %s: unavailable (not all was read before it)", action, short
        )
        return ControlResult("unavailable")
    except Exception as err:
        # A mistake of the row: nothing goes. The type only, no request data.
        _LOGGER.debug(
            "Control %s of %s: not allowed (build failed: %s)",
            action,
            short,
            type(err).__name__,
        )
        return ControlResult("not_allowed")


def _well_formed(built: object, sends: frozenset[str]) -> list[RobotCommand] | None:
    """The commands of a build, if it is a list of what its row may send."""
    if not isinstance(built, list) or not built:
        return None
    commands: list[RobotCommand] = []
    for item in built:
        if not (isinstance(item, tuple) and len(item) == 2):  # noqa: PLR2004 - a pair
            return None
        name, params = item
        if not (isinstance(name, str) and name in sends):
            return None
        if not isinstance(params, (list, dict)):
            return None
        commands.append((name, params))
    return commands


def _read_back(manager: VacuumManager, action: str) -> None:
    """Ask core for one read-back; a failure changes no answer."""
    short = short_id(manager.duid)
    try:
        manager.request_refresh()
    except Exception as err:
        _LOGGER.debug(
            "Control %s of %s: read back not asked: %s",
            action,
            short,
            type(err).__name__,
        )
        return
    _LOGGER.debug("Control %s of %s: read back asked", action, short)


async def _async_send(
    manager: VacuumManager, action: str, name: str, params: Params, *, once: bool
) -> Literal["timeout", "failed"] | None:
    """Send one command; ``None`` once it went through, else what became of it."""
    short = short_id(manager.duid)
    try:
        await manager.source.async_send(name, params, once=once)
    except ControlTimeout:
        why = "the robot did not answer"
        if once:
            why += f" in {SEND_ONCE_SECONDS} s, given up before a second send"
    except ControlAnswerError as err:
        # The type of the error only, never what the robot sent.
        _LOGGER.debug("Control %s of %s: failed (%s)", action, short, err)
        return "failed"
    except Exception as err:
        # A failure of the library or the connection: delivery unknown.
        why = f"the request failed: {type(err).__name__}"
    else:
        _LOGGER.debug("Control %s of %s: sent (%s)", action, short, name)
        return None
    _LOGGER.debug("Control %s of %s: timeout (%s)", action, short, why)
    return "timeout"
