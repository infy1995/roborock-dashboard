"""Per-vacuum manager attached to a core Roborock V1 coordinator."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections import Counter
from collections.abc import (
    Awaitable,
    Callable,
    Collection,
    Coroutine,
    Mapping,
    Sequence,
)
from dataclasses import asdict, dataclass, field, replace
from datetime import datetime, timedelta
from functools import partial
from typing import Any, Final, Literal
from zoneinfo import ZoneInfo

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import CALLBACK_TYPE, HassJob, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity_platform import async_get_platforms
from homeassistant.helpers.event import async_call_later
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey
from roborock import RoborockCleanType, RoborockInCleaning, RoborockStateCode
from roborock.exceptions import RoborockException

from .activity import (
    CleanActivity,
    DockMapRefresh,
    SavedMapRefresh,
    begin_matches,
    is_clean_open,
    is_cleaning,
    is_on_patrol,
    read_attr,
    tells_task,
)
from .clean_rows import CleanRow, CleanRowStore, build_row, layer_row
from .const import (
    ACTION_READ_DELAY_SECONDS,
    CONTROL_SPACING_SECONDS,
    CONTROL_WAIT_SECONDS,
    DEVICE_FRESH_SECONDS,
    DEVICE_GIVE_WAY_SECONDS,
    DEVICE_HOLD_SECONDS,
    DEVICE_SERIES_SECONDS,
    DOCK_MAP_DELAY_SECONDS,
    DOCK_WATCH_SECONDS,
    DOMAIN,
    HISTORY_YIELD_SECONDS,
    LAYER_READ_TIMEOUTS,
    LIVE_INTERVAL_SECONDS,
    LIVE_STATE_SPACING_SECONDS,
    MAP_READ_FRESH_SECONDS,
    PAST_MAP_TIMEOUTS_TO_THE_BACK,
    PATROL_MAP_SECONDS,
    PATROL_MAP_TIMEOUTS,
    ROBOROCK_DOMAIN,
    SAVED_MAP_DELAY_SECONDS,
    SCHEDULE_TURN_SECONDS,
    SEQUENCE_FRESH_SECONDS,
    STATE_REFRESH_SPACING_SECONDS,
    THROTTLE_SLACK_SECONDS,
    WASH_INTERVAL_UNSURE_SECONDS,
)
from .history import CleanHistory
from .layer_store import LayerStore
from .live import (
    ActionFeatures,
    DeviceRow,
    DeviceRowStatus,
    DockAction,
    HandledEvents,
    LiveClean,
    ScheduleEntry,
    ScheduleView,
    cleaning_values,
    current_room,
    dock_action_codes,
    dock_work_codes,
    status_fields,
)
from .map_bound import Kept, MapBound, MapChangedError
from .map_view import MapDrawingNone, MapJob, MapView, RecordOf, record_view
from .notes import StatusNotes, status_notes, status_number
from .options import (
    keep_past_maps,
    photo_days,
    retention,
    save_photos,
)
from .parsing import (
    READ_FIELDS,
    CleanRecordDetail,
    CleanTimeline,
    CleanTimelineEvent,
    DeviceAnswer,
    DeviceCommand,
    DeviceFacts,
    DeviceGroup,
    DeviceSetting,
    DeviceValues,
    DndSetting,
    MapDrawing,
    MapLimits,
    MapObstacle,
    MapObstacles,
    MapRooms,
    MapRoomsError,
    ObstaclePhotoRef,
    PastMap,
    PastMapUnavailable,
    PatrolPoint,
    ReadName,
    RobotStatus,
    blocked,
    get_device_settings,
    groups_reading,
    other_option,
    photo_uid,
    read_floors,
    read_map_limits,
    read_selected_rooms,
    robot_settings,
    setting_groups,
    with_answers,
)
from .parsing.clean_modes import (
    CleaningSettings,
    CleanModeFeatures,
    CleanStatus,
    WaterModes,
    get_cleaning_settings,
    has_smart_plan_code,
    has_vac_then_mop,
    is_unresolvable_water_level,
    smart_plan_code,
)
from .parsing.dock_task import (
    DOCK_WORK_STATES,
    WASHING_STATES,
    DockTask,
    action_refusal,
    dock_task,
    has_wash_step,
)
from .parsing.map_rooms import cells_by_room
from .parsing.room_settings import RoomTable, segment_of, values_of
from .parsing.schedules import UnsureSave, settles
from .parsing.timers import CleanTimer, UnreadTimer
from .past_map_store import PastMapStore, StoredMap
from .patrol_photos import PatrolPhotoAnswer, PatrolPhotos, patrol_photo_uid
from .periods import has_day
from .photo_store import PhotoStore, vacuum_hash
from .photos import PatrolPhotoError, PhotoAnswer, PhotoCollector, PhotoError, unix_now
from .request_pause import retry_delay
from .room_advice import Advice, AdviceInput, PastClean, past_clean, room_advice
from .schedules import ScheduleBook, ScheduleFacts, SchedulePanel
from .source import (
    NO_MAP,
    CleanDataSource,
    ControlFeatures,
    MapRotated,
    PastMapsRefused,
    PastMapsUnsupported,
    RawCommandSource,
    RobotRun,
    RobotTimeout,
    robot_answered,
)
from .statistics import (
    KnownMap,
    StatisticsView,
    cleans_of,
    room_past,
    statistics_view,
)
from .util import short_id

_LOGGER = logging.getLogger(__name__)

# Why nothing is requested for a client that wants the history only.
_NOT_TO_FETCH = "the client asked for no request"
# The state name of a code the library does not know: not a new state.
_UNKNOWN_STATE = RoborockStateCode.unknown.name

# A read due after an action of the user: the one that follows it, or the one
# more when that brought no place.
type ActionRead = Literal["first", "again"]
type LiveListener = Callable[[LiveClean, tuple[CleanTimelineEvent, ...]], None]
# Suction, water, route and passes codes, as ``cleaning_values`` reads them.
type ShownCodes = tuple[int | None, int | None, int | None, int | None]
# How many successful core updates after a control keep the values it set where
# core still shows the old ones: the robot's push of another setting comes
# first; the next, normally core's read-back (debounced: up to 10 s later),
# shows core's codes (with no push before it, the read-back keeps them and
# core's next poll, 30 s to 1 min later, shows them). A count, not a timer; one
# a model gets without our answer.
HELD_CORE_UPDATES: Final = 1
# What the log says when a start of ours changes (``CleanActivity.start_change``);
# a dropped one is logged with what it restores.
_START_LINES: Final = {
    "begun": "Clean of %s begun from our start: %s",
    "taken": "Clean of %s from our start goes on: %s",
    "forgotten": "Clean of %s: our start not watched any more: %s",
}
# Where each setting a control sets is in ``ShownCodes``.
_SHOWN_INDEX: Final = {"fan": 0, "water": 1, "route": 2, "passes": 3}


@dataclass
class _HeldCode:
    """A code a control set, until core shows what the robot has.

    ``before``: core's code just before the command. ``updates``: core's
    successful updates since the last control. ``unsure``: a later command of the
    setting got no answer, so the robot may have this code or another.
    """

    sent: int
    before: int | None
    updates: int = 0
    unsure: bool = False


class RecordNotListed(LookupError):
    """The record is not cached and the robot does not list its id."""


# What the photo request of a vacuum is for; the capture question counts as the first.
type PhotoKind = Literal["obstacle photo", "patrol photo"]


@dataclass(frozen=True)
class _BeforeClean:
    """What a clean's begin replaced; taken back when a watched start is dropped.

    ``begin``: the begin known as the previous clean's; ``seen``: the events
    handled when the clean began; the live steps shown then; and the map refresh
    after the previous clean (armed, docked).
    """

    begin: int | None = None
    seen: tuple[int | None, int] = (None, 0)
    timeline: CleanTimeline = field(default_factory=lambda: CleanTimeline(None, []))
    last_event: CleanTimelineEvent | None = None
    room_id: int | None = None
    dock_map: tuple[bool, tuple[float, datetime] | None] = (False, None)


# What a user who opens a past clean gets of its map.
type PastMapStatus = Literal["ready", "pending", "unavailable", "busy"]

# The one reason of an answer that the card is told: the option is off.
REASON_SAVING_OFF = "saving off"

# Why a request of ours waits, or one on demand is told ``busy``: core's map is
# being refreshed after a clean or after a save of the map.
REASON_DOCK_MAP = "current map refresh in flight"

# Why a request of ours waits, or one on demand is told ``busy``: core's own
# refresh of the vacuum runs, asked by us when the dock is done after a clean.
REASON_CORE_REFRESH = "core's refresh in flight"

# The requests of ours that hold the vacuum's one request slot on their own
# (``VacuumManager._own_requests``): a live read, the refresh of the current map,
# core's refresh when the dock is done, and a history request that a control
# abandoned, until it really ends. The history, photo and past map requests are
# checked by each gate on its own, since some of them yield.
type OwnRequest = Literal[
    "live read", "current map", "core refresh", "abandoned history"
]

# What a gate of the history, a tap, the map refresh after a clean and core's
# refresh say while one of them is in flight.
_OWN_REQUEST_BUSY: Final[dict[OwnRequest, str]] = {
    "live read": "timeline request in flight",
    "current map": REASON_DOCK_MAP,
    "core refresh": REASON_CORE_REFRESH,
    "abandoned history": "abandoned history request in flight",
}


@dataclass(frozen=True)
class _MapRefreshReason:
    """Why core is asked to refresh its current map, in the words of the log."""

    after: str
    # What the seconds of the log count from.
    since: str


_AFTER_CLEAN = _MapRefreshReason("the clean", "charging was first seen")
_AFTER_SAVE = _MapRefreshReason("a save of the map", "the last save was told")

# The dock work after a clean, by the names of core's states, after which
# charging is the dock done (``VacuumManager._observe_dock_done``). Returning
# home and docking are no dock work: charging after them is the robot arriving.
_DOCK_WORK_STATES: Final = frozenset(
    {
        "washing_the_mop",
        "washing_the_mop_2",
        "emptying_the_bin",
        "back_to_dock_washing_duster",
        "detaching_the_mop",
    }
)
_ON_DOCK_STATE_NAMES: Final = frozenset({"charging", "charging_complete"})

# Why reads of ours wait, or a request on demand is refused: a control holds
# the vacuum.
REASON_CONTROL = "control in flight"


@dataclass(frozen=True)
class ControlSlotRefusal:
    """Why a control did not run: the slot was busy, or the vacuum is not there.

    ``reason`` is for the log; never an id.
    """

    code: Literal["busy", "unavailable"]
    reason: str


# The answer of a read of the cleaning sequence for the card: ``ok`` (read),
# ``fresh`` (read a moment ago), ``not_needed`` (the model has no vac then mop),
# ``busy`` and ``unavailable`` as for a control, ``timeout`` and ``failed``
# (no answer, or the robot's error answer).
type SequenceRead = Literal[
    "ok", "fresh", "not_needed", "busy", "unavailable", "timeout", "failed"
]

# The answer of a read of the cleaning order for the card: ``ok`` (read, now or a
# moment ago, or stored by a control since), ``unsupported`` (the robot keeps no
# order), ``busy`` (the slot, or asked a moment ago without an order to give),
# ``timeout`` and ``failed`` (no answer, or an error or unreadable one) and
# ``unavailable`` (no vacuum, no rooms of its map, they changed meanwhile, or the
# robot's order names none of them).
type CleanOrderCode = Literal[
    "ok", "unsupported", "busy", "timeout", "failed", "unavailable"
]


@dataclass(frozen=True)
class CleanOrderAnswer:
    """The cleaning order of the rooms of one map; only ``ok`` has one.

    ``segments``: the room ids in their order, empty when the robot keeps none.
    ``map_rooms_version``: the version of the map's rooms they belong to.
    """

    code: CleanOrderCode
    map: int | None = None
    segments: tuple[int, ...] | None = None
    map_rooms_version: str | None = None


@dataclass(frozen=True)
class _MapOfNow:
    """Which map counts as of a core update (``VacuumManager._follow_map_flag``)."""

    flag: int | None = None
    # Whether it is only the last one told, kept for its looks on patrol and for a
    # while after it: nothing may be placed on it.
    kept: bool = False
    # The type of the error, when it cannot be told.
    error: str | None = None


type RoomSettingsCode = CleanOrderCode


@dataclass(frozen=True)
class RoomSettingsAnswer:
    """The settings of each room of one map, by the codes of the cleaning order.

    ``kept``: the robot's whole table with the map it was read for, only with
    ``ok``; an empty one when no room has settings of its own.
    """

    code: RoomSettingsCode
    kept: Kept[RoomTable] | None = None


# The answer of a refresh of core's state for the card: ``ok`` (core's refresh
# ran), ``busy`` (one runs, or was asked less than
# ``STATE_REFRESH_SPACING_SECONDS`` ago) and ``unavailable``.
type StateRefresh = Literal["ok", "busy", "unavailable"]


# The answer to a client that asks for a group of settings, given before the
# reads: ``ok`` (they start, run already or are fresh), ``busy`` (that row was
# asked less than ``DEVICE_FRESH_SECONDS`` ago), ``not_offered`` (the robot has no
# such row) and ``unavailable``.
type DeviceReadCode = Literal["ok", "busy", "not_offered", "unavailable"]

# The kind of job that reads one setting of the vacuum in the control slot. A user's
# control and a live read that is due go before it.
DEVICE_READ: Final = "setting read"
# The card's other reads in the control slot, and all of them: they wait for each
# other instead of being told ``busy``.
SEQUENCE_READ: Final = "cleaning sequence read"
ORDER_READ: Final = "cleaning order read"
ROOM_SETTINGS_READ: Final = "room settings read"
SCHEDULE_READ: Final = "schedule read"
CARD_READS: Final = frozenset(
    {DEVICE_READ, SEQUENCE_READ, ORDER_READ, ROOM_SETTINGS_READ, SCHEDULE_READ}
)

# The answer to a client that asks for the schedules, given before the reads: ``ok``
# (they start, run already or are answered from memory), ``busy`` (not read, and asked
# a moment ago), ``not_offered`` (the robot has no list of them) and ``unavailable``.
type ScheduleReadCode = Literal["ok", "busy", "not_offered", "unavailable"]


class SchedulesNotRead(Exception):
    """The series of reads of the schedules ended before it read all; says why."""


# What was learned of each robot in this run of Home Assistant, by vacuum hash.
ROBOT_RUNS: HassKey[dict[str, RobotRun]] = HassKey(f"{DOMAIN}_robot_runs")


@dataclass(frozen=True)
class _SentDeviceValues:
    """What a control sent of a setting of the vacuum that core has.

    ``sent``: its codes, by their field of ``DeviceValues``. ``old``: the codes of
    these fields that are no news from core: those before the command, and those of
    the changes before it that core had not shown. ``until``:
    when its time is over (``time.monotonic()``); who asks for it says when that is
    judged.
    """

    sent: Mapping[str, int | str | None]
    old: tuple[Mapping[str, int | str | None], ...]
    until: float

    def no_news(self, core: DeviceValues, names: Collection[str]) -> bool:
        """Whether core shows nothing new of these fields yet."""
        shown = {name: getattr(core, name) for name in names}
        return any(
            all(old[name] == code for name, code in shown.items()) for old in self.old
        )

    @property
    def in_time(self) -> bool:
        return time.monotonic() < self.until


@dataclass(frozen=True)
class DeviceValuesBefore:
    """What was known of a setting of the vacuum just before a command changes it.

    Taken then, as core may show an earlier change of ours while the command is in
    flight, which ends that change and is no news for this one. ``core``: core's
    values. ``reads``: the reads of our own its value comes from, none when core has
    it; ``read_back``: those that go after the change. ``held``: the earlier change of
    the setting that core had not shown. ``unanswered``: the change of the wash
    interval that got no answer.
    """

    core: DeviceValues
    reads: tuple[ReadName, ...]
    read_back: tuple[ReadName, ...]
    held: _SentDeviceValues | None
    unanswered: _SentDeviceValues | None


def _all_groups() -> str:
    """The groups of settings, for a line of the log about all of them."""
    return ", ".join(setting_groups())


# The one value a change of another setting sends along: the wash interval.
_KEPT_INTERVAL: Final = "wash_interval"


@dataclass
class _DockWatch:
    """An action of the dock that was sent and that core does not show yet.

    ``sent``: when it went (``time.monotonic()``). ``state``: core's state then.
    ``news``: whether a washing state of core's is of this action: not while core may
    still show an older one.
    """

    sent: float
    state: int | None
    news: bool


def device_model(coordinator: Any) -> str | None:
    """The product model core registered the vacuum with, if it has one."""
    # Home Assistant's device info is a dataclass: its attribute, not a key.
    model = getattr(getattr(coordinator, "device_info", None), "model", None)
    return model if isinstance(model, str) and model else None


@dataclass(frozen=True)
class PastMapAnswer:
    """Where the map of a past clean stands: kept, to be fetched, or not to come.

    ``ready``: the map is kept. ``pending``: none is kept and nothing was asked
    (the client asked for no request, or the integration may fetch it later).
    ``unavailable``: none is kept and none is fetched now: given up, stopped or
    not supported in this run, the robot does not list the clean (also when its
    list cannot be read), or the map was left unstored. Some of these change, so
    a client asks again after the next push.
    ``busy``: a request would go out, but not now.
    """

    status: PastMapStatus
    # Why, for the log and the websocket's message; never an id.
    reason: str | None = field(default=None, compare=False)


class VacuumManager:
    """Owns the clean history of one vacuum, read from a core coordinator."""

    def __init__(  # noqa: PLR0913, PLR0915 - one statement per piece of the manager's state, each explained where it is set; one argument per store of the vacuum's files
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        coordinator: Any,
        photo_store: PhotoStore | None = None,
        past_map_store: PastMapStore | None = None,
        *,
        layer_store: LayerStore | None = None,
    ) -> None:
        """``photo_store``, ``past_map_store``, ``layer_store``: the vacuum's, loaded.

        Without one the manager makes its own and loads it when it starts.
        """
        self.hass = hass
        self.entry = entry
        self.coordinator = coordinator
        self.duid: str = coordinator.duid
        self._run = hass.data.setdefault(ROBOT_RUNS, {}).setdefault(
            vacuum_hash(self.duid), RobotRun()
        )
        self.source: CleanDataSource = RawCommandSource(
            coordinator.properties_api,
            device_model(coordinator),
            self._run,
            read_attr(read_attr(coordinator, "device"), "device_info"),
            self._later,
        )
        self.history = CleanHistory(hass, self.duid, self.source, self.retention)
        self._past_maps_loaded = past_map_store is not None
        self.past_maps = past_map_store or PastMapStore(hass, vacuum_hash(self.duid))
        # A kept map changes what a payload of the history shows of its record.
        self._unsubscribe_maps: Callable[[], None] | None = self.past_maps.add_listener(
            self.history.async_notify_change
        )
        # The layers (route, grid, mopped) kept beside each kept picture, and the
        # short hash their log lines name the vacuum by, as the store does.
        self._layers_loaded = layer_store is not None
        self.layers = layer_store or LayerStore(hass, vacuum_hash(self.duid))
        self._layers_name = vacuum_hash(self.duid)[:6]
        # One row of figures per finished clean, kept for good, and the sync that
        # keeps it up (see ``_request_rows_sync``).
        self.clean_rows = CleanRowStore(hass, vacuum_hash(self.duid))
        self._rows_name = vacuum_hash(self.duid)[:6]
        self._rows_started = False
        self._rows_running = False
        self._rows_again = False
        self._rows_task: asyncio.Task[None] | None = None
        # Records whose layer file the rows read in this run, and whether the
        # unreadable file was logged.
        self._rows_layers_done: set[int] = set()
        self._rows_unreadable_logged = False
        # The records whose row or layer file failed in the last sync that said so.
        self._rows_skipped: frozenset[int] = frozenset()
        # What the suggested settings need of the final records, by record id.
        self._advice_cleans: dict[int, PastClean] = {}
        self._unsubscribe_rows: list[Callable[[], None]] = [
            self.history.add_change_listener(self._drop_advice_cleans),
            self.history.add_change_listener(self._request_rows_sync),
            self.history.add_final_listener(self._request_rows_sync),
        ]
        self._photos_loaded = photo_store is not None
        self.photos = PhotoCollector(
            self.duid,
            self.source,
            photo_store or PhotoStore(hass, vacuum_hash(self.duid)),
            lambda: save_photos(self.entry.options),
            lambda: photo_days(self.entry.options),
        )
        self.patrol_photos = PatrolPhotos(self.duid, self.photos)
        self._activity = CleanActivity()
        # The robot's cleaning sequence (``seq_type``), from our own status read
        # or a control that changed it; when it was last read
        # (``time.monotonic()``); what was last logged of the settings.
        self._clean_sequence: int | None = None
        self._sequence_read: float | None = None
        # When our own ``get_status`` was last asked, answered or not, and the
        # cleaning values of its answer until a control may have changed them.
        self._status_asked: float | None = None
        # The cleaning order of the rooms, as read or as a control stored it, and the
        # settings of each room as read; in memory only.
        short = short_id(self.duid)
        self._order: MapBound[tuple[int, ...]] = MapBound(
            f"Cleaning order of {short}", self._order_rooms
        )
        self._room_settings: MapBound[RoomTable] = MapBound(
            f"Room settings of {short}", self._order_rooms, self._smart_plan_reason
        )
        self._control_features_logged: ActionFeatures | None = None
        # The refresh of core's state a client asked for: when it was last asked
        # (``time.monotonic()``, answered or not) and whether one runs.
        self._state_refresh_asked: float | None = None
        self._state_refresh_running = False
        # Core's refresh that we ask for when the dock is done after a clean:
        # whether it is due (until it starts or is dropped), whether this clean
        # already had one (once per clean, whatever came of it), the request
        # while it runs (in the one request slot of this vacuum) and why it last
        # waited (logged on change).
        self._core_refresh_due = False
        self._core_refresh_spent = False
        self._core_refresh_task: asyncio.Task[None] | None = None
        self._core_refresh_waits: str | None = None
        self._status_values: CleanStatus | None = None
        # Display only, never what a control decides from (``known_codes``): the
        # suction, water, route and passes codes the card shows, from our own
        # answer or core's last successful update, whichever came last
        # (``None``: core's now).
        self._shown_codes: ShownCodes | None = None
        self._water_untrusted: str | None = None
        # The codes a control just set, by index of ``ShownCodes``
        # (``note_sent_values``): at most ``HELD_CORE_UPDATES`` successful core
        # updates keep each, so a value the robot did not take shows for a
        # moment only.
        self._held: dict[int, _HeldCode] = {}
        # SmartPlan's codes of a command of ours without an answer: the robot may be
        # in SmartPlan (``may_be_in_smart_plan``). They end as those held do;
        # our own answer sets them anew.
        self._maybe_smart: dict[int, _HeldCode] = {}
        self._cleaning_logged: tuple[str | None, bool] | str | None = None
        self._rooms_passes_logged: bool | None = None
        self._withheld_logged = False
        self._unknown_errors_logged: tuple[str, ...] = ()
        self._dock_tray_logged: bool | None = None
        # What the notes of Now were last logged with, or the error that hid them.
        self._notes_logged: tuple[object, ...] | str = (None, None, ())
        # What the dock does (``_follow_dock_task``): whether the robot was last
        # seen washing (``None`` before the first look), how often it was seen to
        # stop (so that a refresh knows whether it did meanwhile) and the
        # ``wash_status`` of a job that is over, while core still holds that
        # number; the task last logged.
        self._washing: bool | None = None
        self._washes_ended = 0
        self._old_wash_status: int | None = None
        self._dock_task_logged: DockTask | None = None
        # An action of the dock that was sent, until core shows it or it is late
        # (``note_dock_action``), and the actions last logged.
        self._dock_watch: _DockWatch | None = None
        self._dock_actions_logged: tuple[DockAction, ...] | None = None
        # Core's data as of its last update, and whether that update brought new
        # data: core's coordinator hands out a new object after a poll that went
        # through and after a push, and the same one after a failure it hides.
        self._core_data: object = None
        self._core_data_new = False
        self.live = LiveClean(
            **self._status_fields(), supports_live=self.source.supports_live
        )
        self._listeners: list[LiveListener] = []
        self._availability_listeners: list[Callable[[bool], None]] = []
        # ``core_available`` as last seen, so that the entities hear of a change
        # only; taken again at the start.
        self._was_available = self.core_available
        self._unsubscribe_updates: Callable[[], None] | None = None
        self._unsubscribe_map_saves: Callable[[], None] | None = None
        self._stopped = False
        # Set with it: ends at once a control's wait for the spacing.
        self._stopping = asyncio.Event()
        # The one refresh in flight, if any (a request per vacuum at a time).
        self._task: asyncio.Task[None] | None = None
        # Whether that refresh is the closing read of a clean or its tail.
        self._refresh_final = False
        # A read due because core showed a new state of the robot during a
        # clean or its dock tail; it skips the interval (``_schedule``).
        self._state_read_pending = False
        # Whether the refresh in flight took that read (given back if it is
        # abandoned), the robot's state when the last read started (a read of
        # the same state is spaced), and why a due state read last waited.
        self._refresh_state_read = False
        self._read_state: str | None = None
        self._state_read_waits: str | None = None
        # The read after an action of the user (``note_action``): its one wait
        # while it lasts, whether it is due and which one, whether the refresh in
        # flight took it (given back if it is abandoned), when the last first one
        # started while one more may follow it, and why a due one last waited.
        self._action_task: asyncio.Task[None] | None = None
        self._action_due: ActionRead | None = None
        self._refresh_action: ActionRead | None = None
        self._action_read_at: float | None = None
        self._action_waits: str | None = None
        # The history request in flight, if any; never alongside a refresh.
        self._history_task: asyncio.Task[Any] | None = None
        # When the history request in flight started (``time.monotonic()``),
        # and whether a user asked for it (else it is the background fill).
        self._history_started = 0.0
        self._history_on_demand = False
        # The history request a due live read was last logged as waiting for.
        self._waited_for: asyncio.Task[Any] | None = None
        # The obstacle photo request in flight, if any; never alongside another
        # request.
        self._photo_task: asyncio.Task[None] | None = None
        # The uid of the photo it asks for; ``None`` for the capture question.
        self._photo_uid: str | None = None
        # What it asks for, for the log and the diagnostics.
        self._photo_kind: PhotoKind = "obstacle photo"
        # The photo request a due live read was last logged as waiting for.
        self._waited_for_photo: asyncio.Task[None] | None = None
        # Whether a photo request was sent since the last core update (no past
        # map goes in that update).
        self._photo_sent = False
        # Whether a photo request got no answer since the last core update: the
        # next photo waits for the next one.
        self._photo_unanswered = False
        # Whether starting what follows a photo, or a photo, failed since the
        # last core update: no photo counts as startable until the next one, so
        # that a photo that cannot start holds neither the history nor the maps.
        self._photo_failed = False
        # The error of the last check for a due photo, logged on change.
        self._photo_check_error: str | None = None
        # The past map request in flight, if any; never alongside another
        # request, and when it started (``time.monotonic()``) and for which
        # record.
        self._map_task: asyncio.Task[None] | None = None
        self._map_started = 0.0
        self._map_record: int | None = None
        # The past map request a due live read was last logged as waiting for.
        self._waited_for_map: asyncio.Task[None] | None = None
        # Records whose map is not asked again in this run, and why: kept in the
        # run, so that a reload does not forget them.
        self._maps_given_up = self.photos.maps_given_up
        # What the layers of past cleans showed in this run (kept over a reload):
        # whether they stopped, and the back-reads asked again or timed out.
        self._layer_run = self.photos.layer_run
        # How many kept maps still lacked their layers when last logged.
        self._layers_to_read_logged: int | None = None
        # Why the map of a record was left unstored by the request that got it.
        self._maps_unkept: dict[int, str] = {}
        # Records whose last map request got no answer, and why: asked again.
        self._maps_silent: dict[int, str] = {}
        # Records whose request made before their second read brought no map:
        # it gives nothing up; kept only for that request's answer.
        self._maps_early_failed: set[int] = set()
        # What was last logged as not asked in the background, by reason (on change).
        self._maps_skip_logged: dict[str, tuple[int, int, int]] = {}
        # Whether "switched off" was logged for the option as it stands.
        self._maps_off_logged = False
        # The deletion of expired photos, while it runs.
        self._expire_task: asyncio.Task[None] | None = None
        # The one refresh of core's current map after a clean and the one after the
        # vacuum saved its map (memory only: a reload in between forgets them), the
        # request of either while it runs (in the one request slot of this vacuum)
        # and why it last waited (logged on change).
        self._dock_map = DockMapRefresh()
        self._saved_map = SavedMapRefresh()
        self._dock_map_task: asyncio.Task[None] | None = None
        self._dock_map_waits: tuple[_MapRefreshReason, str] | None = None
        # The control slot: taken as a user's control arrives, before it waits
        # for a read in flight, so that no read of ours starts until it ends.
        self._control_pending = False
        # The one control that waits for the slot while a job holds it: resolved
        # with ``True`` as the slot is handed to it (from then on it owns the
        # slot, whatever its wait does), with ``False`` on a stop.
        self._control_waiter: asyncio.Future[bool] | None = None
        # The control's own job once it runs (its commands), and when the last
        # control ended (``time.monotonic()``), for the spacing of controls.
        self._control_task: asyncio.Task[Any] | None = None
        self._control_ended: float | None = None
        # The background history request a control abandoned, until it ends: its
        # own request may outlive the control's wait, and holds the vacuum's
        # request slot as long.
        self._abandoned_task: asyncio.Task[Any] | None = None
        # What holds the slot: a control, or a read for the card (which is not
        # spaced and abandons nothing).
        self._control_kind = "control"
        # Set each time the slot is freed (not when it is handed over), for those
        # that wait for that without a place of their own.
        self._control_free = asyncio.Event()
        # The settings that core does not have (memory only: a reload
        # forgets them): the last answer of each read, the reads that failed or
        # found no turn, and when each last ended (``time.monotonic()``).
        self._device_answers: dict[ReadName, DeviceAnswer] = {}
        # Do not disturb as a control changed it, or as read since, until core's next
        # new data: its hours are newer than core's, also when a read-back failed.
        self._dnd_held: DndSetting | None = None
        self._device_unread: set[ReadName] = set()
        # The last read of the robot's region was asked by the settings of the rooms,
        # and no client asked for the carpets since: its failure is none of theirs.
        self._location_for_rooms = False
        self._device_read_ended: dict[ReadName, float] = {}
        # The reads asked for and not ended, in their order, each with the time it
        # is given up (the event loop's clock), and the one task that works them
        # off. While there are any, no background photo, record or map starts.
        self._device_queue: dict[ReadName, float] = {}
        self._device_read_task: asyncio.Task[None] | None = None
        # The groups a client asked for whole, each with those of its reads that
        # did not end yet (never none), and when the last such series of a group ended.
        self._device_series: dict[DeviceGroup, set[ReadName]] = {}
        self._device_series_ended: dict[DeviceGroup, float] = {}
        # What our controls set of the values core has, by the setting, while core
        # still shows the old ones; and the last change of the wash interval that
        # got no answer.
        self._device_sent: dict[str, _SentDeviceValues] = {}
        self._device_unanswered: _SentDeviceValues | None = None
        # The rows last logged, by group, or the type of the error that hid them.
        self._device_rows_logged: dict[DeviceGroup, tuple[str, ...]] | str = {}
        # The schedules of the vacuum as last read (memory only), the one series of
        # reads of them while it runs, and the type of the error that keeps the card
        # from what is known of them.
        self._schedule_book = ScheduleBook()
        self._schedule_task: asyncio.Task[ZoneInfo | Literal["app"] | None] | None = (
            None
        )
        self._schedule_view_error: str | None = None
        # Set when an attempt starts, so failed attempts are throttled too.
        self._last_refresh: float | None = None
        # The time of the last read that set the rhythm of the interval reads: any
        # but a state read made before the interval was over (the first read of a
        # clean also then); and the value before the read in flight, given back if
        # it is abandoned.
        self._last_interval_read: float | None = None
        self._interval_read_before: float | None = None
        # Whether the last live read that ended failed: the next read of the
        # interval then waits twice as long, so that core's update between
        # is free for photos and records.
        self._read_failed = False
        # Whether the timeline request in flight delivered a timeline.
        self._delivered = False
        # Whether the last live read came to the end of this clean's timeline.
        self._read_to_end = False
        # Whether the history sent its request since the last core update.
        self._history_sent = False
        # Whether an answer with the previous timeline was logged for this clean.
        self._noted_old_timeline = False
        # The begin of the clean in progress, from its own live timeline: ids
        # from it up belong to that clean and are not requested. ``None`` while
        # unknown, and without a clean.
        self._clean_begin: int | None = None
        # The last begin of a live timeline not taken, as a finished clean's.
        self._refused_begin: int | None = None
        # The begin of the live timeline known when this clean started (the
        # previous clean's); a begin up to it is not this clean's.
        self._begin_before_clean: int | None = None
        # What the last clean's begin replaced, for a watched start of ours that
        # is dropped.
        self._before_begin = _BeforeClean()
        # After such a drop, until the next clean: whether the steps it restored
        # are shown, and their begin (``None`` for no steps). A read that
        # answers another timeline (the one the robot began for the dropped
        # start) is not shown in their place; whether that was logged.
        self._restored = False
        self._restored_begin: int | None = None
        self._restored_logged = False
        # Ids whose history request yielded to a live read: the history leaves
        # them out in the background until the robot is idle, so a routine does
        # not ask the same long timeline again in every clean.
        self._yielded: set[int] = set()
        self._handled = HandledEvents()
        self._rooms_error: str | None = None
        # What was last logged about the map entity: the error type of a failed
        # read, or the entity and what was said of it.
        self._map_entity_logged: tuple[str | None, str | None] | str | None = None
        # The flag of the current map as core told it last, in memory only: the
        # picture of that map stays while the robot patrols and tells no flag, and
        # for a while after it: when it was last seen on patrol
        # (``time.monotonic()``), until it tells a flag again.
        self._last_map_flag: int | None = None
        self._patrol_seen: float | None = None
        # Whether the map entity as last read is that kept one.
        self._map_before_patrol = False
        # The obstacles as last read, with the flag of their map, and what was last
        # logged about them.
        self._obstacles: tuple[int | None, MapObstacles | None] = (None, None)
        self._obstacles_logged: str | None = None
        # The rooms of the current map, read again only for other bytes of the map
        # or another map: what was read and from which (map flag, response).
        self._map_rooms: MapRooms | None = None
        self._map_rooms_key: tuple[int | None, object | None] | None = None
        self._map_rooms_logged: str | None = None
        # The rooms of the task (block 11) in the same bytes as those rooms;
        # ``None`` for a block that cannot be read.
        self._selected_rooms: frozenset[int] | None = frozenset()
        # The raw code of the floor of each room, from the same bytes.
        self._floors: dict[int, int] = {}
        self._task_rooms_logged: str | None = None
        # The no-go zones, the no-mop zones and the walls in the same bytes; ``None``
        # when they are not known.
        self._map_limits: MapLimits | None = None
        self._map_limits_logged: str | None = None
        # The whole map for the card to draw with what goes on it, and what was read
        # last of a map that the robot told: its flag, the bytes and what came of them.
        self._map_view = MapView()
        self._told_drawing: (
            tuple[int, object | None, MapDrawing | MapDrawingNone] | None
        ) = None
        self._map_view_logged: str | None = None
        _LOGGER.debug("Manager created for vacuum %s", short_id(self.duid))
        _LOGGER.debug(
            "Vacuum %s reports a count of dust emptyings: %s",
            short_id(self.duid),
            self.source.supports_dust_count,
        )
        _LOGGER.debug(
            "Vacuum %s reports history timelines: %s",
            short_id(self.duid),
            self.source.supports_history,
        )

    @property
    def retention(self) -> int:
        """Number of past cleans the history keeps, from the options."""
        return retention(self.entry.options)

    def _status_fields(self) -> dict[str, Any]:
        """Read the live fields of core's status trait, with the observed activity.

        Logged on change: whose error the library does not know.
        """
        activity = self._activity
        fields = status_fields(
            self.coordinator.properties_api.status,
            activity.was_active,
            activity.unconfirmed,
        )
        unknown = fields["unknown_errors"]
        if unknown != self._unknown_errors_logged:
            self._unknown_errors_logged = unknown
            _LOGGER.debug(
                "Errors of %s the library does not know: %s",
                short_id(self.duid),
                ", ".join(unknown) or "none",
            )
        return fields | {
            "cleaning": self._cleaning(),
            "dock_task": self._follow_dock_task(),
        }

    def _follow_dock_task(self) -> DockTask | None:
        """What the dock does, by core's status now; no request.

        The robot's ``wash_status`` comes only with core's polls, the state also
        with a push, and a poll cannot be told from a push. So a number that core
        holds while the robot does not wash is of a job that is over: it is
        remembered, and while core still holds it, it names nothing, as a job that
        began since may be another one. Another number while it washes is news. The
        same number of a second job of the kind counts after a refresh of ours
        (``_trust_wash_status``). Logged on change.
        """
        state, wash_status = dock_work_codes(self.coordinator.properties_api.status)
        short = short_id(self.duid)
        if self._old_wash_status not in (None, wash_status):
            self._old_wash_status = None
            _LOGGER.debug("Dock work of %s: core has a new wash status", short)
        washing = state in WASHING_STATES
        if self._washing is not False and not washing:
            self._washes_ended += 1
        if not washing and has_wash_step(wash_status) and self._old_wash_status is None:
            self._old_wash_status = wash_status
            _LOGGER.debug(
                "Dock work of %s: the wash status is of a job that is over", short
            )
        self._washing = washing
        task = (
            None if self._old_wash_status is not None else dock_task(state, wash_status)
        )
        if task != self._dock_task_logged:
            self._dock_task_logged = task
            _LOGGER.debug("Dock work of %s: %s", short, task or "none of its own")
        return task

    def _trust_wash_status(self, washes_ended: int | None) -> None:
        """Take core's ``wash_status`` as this job's after a refresh of ours.

        Only one that began while the robot was washing (``washes_ended``: how
        often it had stopped by then, ``None`` when it was not washing), did not
        see it stop since, and brought core's data: core hides a failure of its
        poll for a while, and its number is then an old one.
        """
        if self._stopped or washes_ended is None or self._old_wash_status is None:
            return
        why = None
        if not self._core_data_new:
            why = "core's refresh failed"
        elif not self._washing or washes_ended != self._washes_ended:
            why = "the robot stopped washing meanwhile"
        if why is not None:
            _LOGGER.debug(
                "Dock work of %s: the refresh does not tell it (%s)",
                short_id(self.duid),
                why,
            )
            return
        self._old_wash_status = None
        _LOGGER.debug(
            "Dock work of %s: the wash status is of this work, core read it again",
            short_id(self.duid),
        )
        task = self._follow_dock_task()
        if task != self.live.dock_task:
            self.live = replace(self.live, dock_task=task)
            self._notify(())

    def note_dock_action(self, task: DockTask) -> None:
        """An action of the dock is about to be sent: watch until core shows it.

        Called right before the command goes, as core may show the action while the
        robot's answer is still awaited; kept after success and after no answer (it
        may have been carried out), taken back only after the robot's own refusal
        (``drop_dock_action``). Meanwhile no second action and no clean of ours is
        started. Memory only: a reload forgets it.
        """
        state, _wash_status = dock_work_codes(self.coordinator.properties_api.status)
        self._dock_watch = _DockWatch(
            sent=time.monotonic(), state=state, news=state not in DOCK_WORK_STATES
        )
        _LOGGER.debug("Dock action of %s watched: %s", short_id(self.duid), task)
        self._refresh_dock_actions()

    def drop_dock_action(self) -> None:
        """The robot refused the action: nothing is watched."""
        if self._dock_watch is not None:
            self._end_dock_watch("not watched: the robot refused it")
            self._refresh_dock_actions()

    def dock_watched(self) -> bool:
        """Whether an action of the dock is watched, judged now, for a request.

        One that is late ends here too, without an update of core's.
        """
        if self._dock_watch_late():
            self._refresh_dock_actions()
        return self._dock_watch is not None

    def _end_dock_watch(self, why: str) -> None:
        self._dock_watch = None
        _LOGGER.debug("Dock action of %s %s", short_id(self.duid), why)

    def _dock_watch_late(self) -> bool:
        """End a watch that lasted ``DOCK_WATCH_SECONDS``; whether it did."""
        watch = self._dock_watch
        if watch is None or time.monotonic() - watch.sent < DOCK_WATCH_SECONDS:
            return False
        self._end_dock_watch(f"not shown in {DOCK_WATCH_SECONDS} s")
        return True

    def _follow_dock_watch(self) -> None:
        """Core updated: end the watch when core shows the action, or when late.

        A washing state shows it, unless core showed dock work as the action went:
        that state is from before it, and an update of another field repeats it. Then
        core has to show another state first. Emptying the bin or the way to a wash
        is no sign of the action, nor is a state that is missing or not known.
        """
        watch = self._dock_watch
        if watch is None:
            return
        state, _wash_status = dock_work_codes(self.coordinator.properties_api.status)
        if state in WASHING_STATES and watch.news:
            self._end_dock_watch("shown by the robot")
        elif not self._dock_watch_late() and state not in (
            None,
            int(RoborockStateCode.unknown),
            watch.state,
            *WASHING_STATES,
        ):
            watch.news = True

    def _dock_actions(self) -> tuple[DockAction, ...]:
        """The jobs of the dock this robot can be told to do; no request.

        Each with why not now, by core's status and the watch. What was told before
        stays when the features cannot be read. Logged on change.
        """
        try:
            tasks = self.source.features().dock_tasks
        except Exception:  # logged with the cleaning settings, which read them too
            return self.live.dock_actions
        state, in_cleaning, dss = dock_action_codes(
            self.coordinator.properties_api.status
        )
        watched = self._dock_watch is not None
        found = tuple(
            DockAction(
                task, action_refusal(task, state, in_cleaning, dss, watched=watched)
            )
            for task in tasks
        )
        if found != self._dock_actions_logged:
            self._dock_actions_logged = found
            _LOGGER.debug(
                "Dock actions of %s: %s",
                short_id(self.duid),
                ", ".join(f"{one.key} ({one.blocked or 'free'})" for one in found)
                or "none",
            )
        return found

    def _refresh_dock_actions(self) -> None:
        """Tell the clients of a change of the dock's actions, if any."""
        if self._stopped:
            return
        actions = self._dock_actions()
        if actions != self.live.dock_actions:
            self.live = replace(self.live, dock_actions=actions)
            self._notify(())

    def _dock_tray(self) -> bool:
        """Whether the dock has a cleaning tray, per the library's dock features.

        No request. Logged on change: the dock is known only after core's first
        update, so the first answer may be a later one.
        """
        tray = self.source.dock_has_tray
        if tray != self._dock_tray_logged:
            self._dock_tray_logged = tray
            _LOGGER.debug(
                "Dock of %s has a cleaning tray: %s", short_id(self.duid), tray
            )
        return tray

    def _notes(self) -> StatusNotes:
        """What Now says that is no fault, from what core holds; no request.

        What was told before stays when it cannot be read. Logged on change, with the
        robot's own numbers: how it counts them is known from few robots. The seconds of
        a pause count down, so only that there are some is a change. While core does not
        reach the vacuum its status is an old one: nothing is promised from it.
        """
        status = self.coordinator.properties_api.status
        short = short_id(self.duid)
        held = self._dnd_held
        dnd = self._device_answers.get("dnd", held)
        resume = (
            dict(dnd.actions).get("resume") if isinstance(dnd, DndSetting) else None
        )
        reached = self.core_available
        try:
            notes = status_notes(
                status,
                clean_open=reached and is_clean_open(status),
                quiet=self.source.quiet_hours() if held is None else held.hours,
                resume_suppressed=None if resume is None else resume == 1,
                has_dnd_list=self.source.device_facts().has_dnd_list,
                reports_map=self.source.reports_unsaved_map,
                has_map=self.source.current_map_flag() is not None,
                waits_off_peak=reached and self.source.waits_off_peak(),
                off_peak_time=self.source.core_device_values().off_peak_time,
            )
        except Exception as err:  # as in a core update: log, never raise
            error = type(err).__name__
            if self._notes_logged != error:
                self._notes_logged = error
                _LOGGER.debug("Notes of %s not known: %s", short, error)
            return self.live.notes
        seconds = status_number(status, "kct")
        reason = status_number(status, "unsave_map_reason")
        logged = (bool(seconds), reason, notes.names())
        if logged != self._notes_logged:
            self._notes_logged = logged
            _LOGGER.debug(
                "Notes of %s: %s (kct %s, map reason %s)",
                short,
                ", ".join(notes.names()) or "none",
                seconds,
                reason,
            )
        return notes

    def _control_features(self) -> ActionFeatures:
        """Which actions of the card this robot has, from the library's features.

        No request. What was told before stays when they cannot be read.
        """
        try:
            features = self.source.features()
        except Exception:  # logged with the cleaning settings, which read them too
            return self.live.control_features
        found = ActionFeatures(
            order=features.is_order_clean_supported,
            skip=features.is_dynamically_skip_clean_zone_supported,
            add_area=features.is_dynamically_add_clean_zones_supported,
            room_settings=features.room_settings,
            custom_start=features.custom_start,
        )
        logged, self._control_features_logged = self._control_features_logged, found
        if logged is None or found.order != logged.order:
            _LOGGER.debug(
                "Cleaning order of %s supported: %s", short_id(self.duid), found.order
            )
        if logged is None or (found.skip, found.add_area) != (
            logged.skip,
            logged.add_area,
        ):
            _LOGGER.debug(
                "Actions during a clean of %s: skip %s, add an area %s",
                short_id(self.duid),
                found.skip,
                found.add_area,
            )
        if logged is None or (found.room_settings, found.custom_start) != (
            logged.room_settings,
            logged.custom_start,
        ):
            _LOGGER.debug(
                "Settings of each room of %s: %s, rooms started with them: %s",
                short_id(self.duid),
                found.room_settings,
                found.custom_start,
            )
        return found

    def _cleaning(self) -> CleaningSettings | None:
        """The cleaning settings as the card shows them.

        No request: the features as the library read them, the values shown
        (``_take_shown_codes``: our own last answer or core's last successful
        update, whichever came last; before either, core's status now) and the
        cleaning sequence last read. Display only: a control decides from its
        own source. Logged on change: the mode. Never the values.
        """
        short = short_id(self.duid)
        try:
            features = self.source.features()
            fan, water, route, repeat = self._shown_values()
            shown = get_cleaning_settings(
                features.clean_modes,
                "",
                fan_power=fan,
                water_box_mode=water,
                mop_mode=route,
                repeat=repeat,
                seq_type=self._clean_sequence,
            )
        except Exception as err:  # as in a core update: log, never raise
            error = type(err).__name__
            if self._cleaning_logged != error:
                self._cleaning_logged = error
                _LOGGER.debug("Cleaning settings of %s not read: %s", short, error)
            return None
        logged = None if shown is None else (shown.mode, bool(shown.settings))
        if logged != self._cleaning_logged:
            self._cleaning_logged = logged
            if shown is None:
                _LOGGER.debug("Cleaning settings of %s: none in the status", short)
            else:
                _LOGGER.debug(
                    "Cleaning settings of %s: mode %s%s",
                    short,
                    shown.mode or "not known",
                    ", rows shown for display only"
                    if shown.mode is None and shown.settings
                    else "",
                )
        if shown is None:
            return None
        take_passes = features.segment_clean_options
        if take_passes != self._rooms_passes_logged:
            self._rooms_passes_logged = take_passes
            _LOGGER.debug("Room cleans of %s take passes: %s", short, take_passes)
        withheld = self.may_be_in_smart_plan()
        if withheld != self._withheld_logged:
            self._withheld_logged = withheld
            _LOGGER.debug("Room settings of %s withheld: %s", short, withheld)
        return replace(
            shown, rooms_take_passes=take_passes, room_settings_withheld=withheld
        )

    def _shown_values(self) -> ShownCodes:
        """The codes the card shows; before any source was taken, core's now."""
        if self._shown_codes is not None:
            return self._shown_codes
        return self._trusted_codes(
            cleaning_values(self.coordinator.properties_api.status), "core's status"
        )

    def _take_shown_codes(
        self, codes: ShownCodes, source: str, *, answer: bool = False
    ) -> None:
        """Take the codes the card shows from a newer source; display only.

        A value a control just set (``note_sent_values``) is held per setting:
        our own answer ends every hold; core's update ends the hold of a setting
        whose code changed since the send, and keeps the sent code where core
        still shows an old one (``_is_old_code``; another setting was pushed), for
        at most ``HELD_CORE_UPDATES`` successful core updates after the send:
        the next one, normally core's read-back (core's next poll when no push
        came before it), shows core's codes.
        """
        # Our answer, or core's read-back has had its turn: the robot's own.
        self._held = self._still_held(self._held, codes, answer=answer)
        self._maybe_smart = (
            self._told_smart_plan(codes)
            if answer
            else self._still_held(self._maybe_smart, codes, answer=False)
        )
        self._shown_codes = self._trusted_codes(self._with_held(codes), source)

    def _told_smart_plan(self, codes: ShownCodes) -> dict[int, _HeldCode]:
        """SmartPlan's suction and water of our own answer, to be kept for a while.

        Core's next update may still be older than that answer.
        """
        core = cleaning_values(self.coordinator.properties_api.status)
        return {
            index: _HeldCode(code, core[index])
            for key in ("fan", "water")
            if (code := codes[index := _SHOWN_INDEX[key]]) is not None
            and code == smart_plan_code(key)
        }

    def _still_held(
        self, codes_held: dict[int, _HeldCode], codes: ShownCodes, *, answer: bool
    ) -> dict[int, _HeldCode]:
        """Those of the held codes that a newer source did not end."""
        for held in codes_held.values():
            held.updates += 1
        return {
            index: held
            for index, held in codes_held.items()
            if not answer
            and held.updates <= HELD_CORE_UPDATES
            and self._is_old_code(index, codes[index], held)
        }

    def _is_old_code(self, index: int, code: int | None, held: _HeldCode) -> bool:
        """Whether core's code is no news since the command that set ``held``.

        The code from before it, or an old water level that the robot pushes
        after a change of the water (``is_unresolvable_water_level``); not after
        the water was turned off, which has no level: then it is on again.
        """
        if code == held.before:
            return True
        if index != _SHOWN_INDEX["water"] or held.sent == WaterModes.OFF.code:
            return False
        features = self._clean_mode_features()
        return features is not None and is_unresolvable_water_level(code, features)

    def _with_held(self, codes: ShownCodes, *, unsure: bool = False) -> ShownCodes:
        """Core's codes, with the one a control set where core's is an old one.

        Those that are not sure only with ``unsure``.
        """
        taken = list(codes)
        for index, held in self._held.items():
            if (unsure or not held.unsure) and self._is_old_code(
                index, taken[index], held
            ):
                taken[index] = held.sent
        return (taken[0], taken[1], taken[2], taken[3])

    def known_codes(self, *, unsure: bool = False) -> ShownCodes:
        """The codes a control is checked against: what the robot has, as known now.

        Core's status now, with the codes our last controls set and the robot
        took, as long as they are held (``_take_shown_codes``) and core shows
        no newer one. A held code that is not sure (``note_unanswered``) counts
        only with ``unsure``: what the robot may have instead. No request.
        """
        return self._with_held(
            cleaning_values(self.coordinator.properties_api.status), unsure=unsure
        )

    def may_be_in_smart_plan(self) -> bool:
        """Whether the robot is in SmartPlan, or may be, by anything known of it.

        The suction or the water decides, sure or not, also beside custom mode's
        (``has_smart_plan_code``), as does a command to SmartPlan that got no answer.
        The robot then answers a plan of its own for the settings of each room.
        """
        now = self.known_codes()
        maybe = list(now)
        for index, held in self._maybe_smart.items():
            if self._is_old_code(index, now[index], held):
                maybe[index] = held.sent
        known = [
            now[:3],
            self.known_codes(unsure=True)[:3],
            (maybe[0], maybe[1], maybe[2]),
        ]
        if (answer := self.clean_status) is not None:
            known.append((answer.fan_power, answer.water_box_mode, answer.mop_mode))
        features = self._clean_mode_features()
        has_water = features is None or features.is_support_water_mode
        return any(has_smart_plan_code(*codes, has_water=has_water) for codes in known)

    def _smart_plan_reason(self) -> str | None:
        """Why the settings of each room are not the user's own now, if so."""
        return "the robot may be in SmartPlan" if self.may_be_in_smart_plan() else None

    def note_unanswered(self, sent: Mapping[str, int]) -> None:
        """A command that sets these got no answer: the robot may have done it.

        What an earlier control set there is not sure any more, until core shows
        a newer code or its update has had its turn, counted from now. The card
        shows core's code meanwhile. The caller then calls ``refresh_cleaning``.
        Where it was SmartPlan's, the robot may be in it now, for as long, whatever
        was set before (``may_be_in_smart_plan``).
        """
        shown = list(self._shown_values())
        core = cleaning_values(self.coordinator.properties_api.status)
        for key, code in sent.items():
            if code == smart_plan_code(key):
                index = _SHOWN_INDEX[key]
                self._maybe_smart[index] = _HeldCode(code, core[index])
        unsure = [key for key in sent if _SHOWN_INDEX[key] in self._held]
        if not unsure:
            return
        for key in unsure:
            index = _SHOWN_INDEX[key]
            held = self._held[index]
            held.unsure, held.updates = True, 0
            shown[index] = core[index]
        self._shown_codes = self._trusted_codes(
            (shown[0], shown[1], shown[2], shown[3]), "core's status"
        )
        _LOGGER.debug(
            "Cleaning settings of %s: a command got no answer, not sure of %s",
            short_id(self.duid),
            ", ".join(sorted(unsure)),
        )

    def _clean_mode_features(self) -> CleanModeFeatures | None:
        """The model's setting rules; ``None`` when they cannot be read."""
        try:
            return self.source.features().clean_modes
        except Exception:  # as in a core update: log, never raise
            return None  # the settings log their own failure

    def _trusted_codes(self, codes: ShownCodes, source: str) -> ShownCodes:
        """The codes of a source as the card may show them.

        A water code that a slider model cannot name (an old level it pushes
        after a change: ``is_unresolvable_water_level``) is not the robot's
        water: the water shown before stays, or none is shown when none was
        seen or it was off (a pushed level says the water is on now). Without
        the model's features the rule cannot be told, so no water is taken
        (the settings show nothing then, and log it). Logged on change.
        """
        fan, water, route, repeat = codes
        untrusted: str | None = None
        features = self._clean_mode_features()
        if features is None:
            water = None
        elif is_unresolvable_water_level(water, features):
            before = None if self._shown_codes is None else self._shown_codes[1]
            if before in (None, WaterModes.OFF.code):
                water, untrusted = None, "not known"
            else:
                water, untrusted = before, "the water shown before is kept"
        if untrusted != self._water_untrusted:
            self._water_untrusted = untrusted
            if untrusted is not None:
                _LOGGER.debug(
                    "Water of %s in %s is an old level the slider cannot name: %s",
                    short_id(self.duid),
                    source,
                    untrusted,
                )
        return (fan, water, route, repeat)

    def core_setting_codes(self) -> dict[str, int | None]:
        """Core's codes now, by the setting a control sets; no request."""
        codes = cleaning_values(self.coordinator.properties_api.status)
        return dict(zip(_SHOWN_INDEX, codes, strict=True))

    def note_sent_values(
        self, sent: Mapping[str, int], before: Mapping[str, int | None]
    ) -> None:
        """Show what a control's commands set, as the robot took them.

        ``before`` holds core's code of each setting just before its command
        went. The next control is checked against them too (``known_codes``).
        Each code is
        held until our own answer, or until core shows a new code of that
        setting (``_take_shown_codes``), so a push of another setting or an old
        water level keeps the value just set. A setting whose code core already
        showed changed since its command went (neither the code from before nor
        the one sent, and not an old water level) keeps core's newer one. The
        caller then calls ``refresh_cleaning``, so that one push carries the
        final state.
        """
        if not sent:
            return
        shown = list(self._shown_values())
        core = cleaning_values(self.coordinator.properties_api.status)
        features = self._clean_mode_features()
        for held in (*self._held.values(), *self._maybe_smart.values()):
            # The read-back comes after this control now: core may not have read
            # what the ones before it set (a route is never pushed).
            held.updates = 0
        taken: list[str] = []
        newer: list[str] = []
        for key, code in sent.items():
            index = _SHOWN_INDEX[key]
            self._maybe_smart.pop(index, None)
            if core[index] not in (before[key], code) and not (
                index == _SHOWN_INDEX["water"]
                and features is not None
                and is_unresolvable_water_level(core[index], features)
            ):
                # Core showed a newer code after its command went (also a
                # single setting, before the command's answer).
                self._held.pop(index, None)
                newer.append(key)
                continue
            shown[index] = code
            self._held[index] = _HeldCode(code, before[key])
            taken.append(key)
        self._shown_codes = (shown[0], shown[1], shown[2], shown[3])
        if taken:
            _LOGGER.debug(
                "Cleaning settings of %s: showing what the control set (%s)",
                short_id(self.duid),
                ", ".join(sorted(taken)),
            )
        if newer:
            _LOGGER.debug(
                "Cleaning settings of %s: core showed a newer value during the "
                "control, kept (%s)",
                short_id(self.duid),
                ", ".join(sorted(newer)),
            )

    def refresh_cleaning(self) -> None:
        """Build the settings again; the card hears of a change only."""
        self._refresh_cleaning()

    def _refresh_cleaning(self) -> None:
        """Build the settings again; the card hears of a change only."""
        self._room_settings.forget_withheld()
        cleaning = self._cleaning()
        if cleaning != self.live.cleaning:
            self.live = replace(self.live, cleaning=cleaning)
            self._notify(())

    @property
    def clean_sequence(self) -> int | None:
        """The cleaning sequence if read within ``SEQUENCE_FRESH_SECONDS``."""
        read = self._sequence_read
        if read is None or time.monotonic() - read >= SEQUENCE_FRESH_SECONDS:
            return None
        return self._clean_sequence

    @property
    def clean_status(self) -> CleanStatus | None:
        """The cleaning values of our own ``get_status`` asked a moment ago.

        Within ``SEQUENCE_FRESH_SECONDS``, and only until a control sends
        something or core's next successful update; else ``None``.
        """
        if not self.status_asked_recently:
            return None
        return self._status_values

    @property
    def status_asked_recently(self) -> bool:
        """Whether our own ``get_status`` went within ``SEQUENCE_FRESH_SECONDS``.

        Answered or not: it is asked at most once a vacuum in that time.
        """
        asked = self._status_asked
        return asked is not None and time.monotonic() - asked < SEQUENCE_FRESH_SECONDS

    def forget_clean_values(self) -> None:
        """A control sends something: the values of the last answer may be old."""
        self._status_values = None

    def note_clean_sequence(
        self, seq_type: int | None, asked: float | None = None
    ) -> None:
        """Take the cleaning sequence: read from the robot, or set by a control.

        ``None`` makes it unknown (no ``seq_type`` in the answer, or a control
        that may or may not have changed it). ``asked``: when the read was
        asked, so that the sequence stops counting with the values of the same
        answer; ``None``, for a command of ours, is now. The card hears of a
        change of its settings.
        """
        self._clean_sequence = seq_type
        self._sequence_read = (
            None if seq_type is None else time.monotonic() if asked is None else asked
        )
        self._refresh_cleaning()

    async def async_read_clean_status(self) -> CleanStatus:
        """Read the cleaning sequence and values with our own ``get_status``.

        For a caller in the control slot only, and not within
        ``SEQUENCE_FRESH_SECONDS`` of the previous one (the caller checks
        ``status_asked_recently``), except for ``back_to_clean`` and the actions of
        the dock, ``clean_tray`` and ``drain_tank``, which need the robot's answer of
        this moment. The time of the attempt is kept whatever
        comes of it. Raises what the source raises.
        """
        short = short_id(self.duid)
        self._status_asked = asked = time.monotonic()
        self._status_values = None
        try:
            answer = await self.source.clean_status()
        except Exception as err:
            _LOGGER.debug(
                "Cleaning sequence of %s not read: %s", short, type(err).__name__
            )
            raise
        _LOGGER.debug(
            "Cleaning sequence of %s read: %s",
            short,
            "none in the answer" if answer.seq_type is None else answer.seq_type,
        )
        self._status_values = answer
        self._take_shown_codes(
            (
                answer.fan_power,
                answer.water_box_mode,
                answer.mop_mode,
                answer.repeat if answer.repeat is not None else self._shown_values()[3],
            ),
            "the status answer",
            answer=True,
        )
        self.note_clean_sequence(answer.seq_type, asked)
        return answer

    def _cleaning_read_answer(self, short: str) -> SequenceRead | None:
        """The answer of a card's read that asks the robot nothing, if any.

        ``unavailable`` without features or after a failed core update,
        ``not_needed`` without vac then mop, ``fresh`` within the 10 s.
        """
        try:
            features = self.source.features()
        except Exception as err:
            _LOGGER.debug(
                "Cleaning sequence of %s not asked: features not read: %s",
                short,
                type(err).__name__,
            )
            return "unavailable"
        if not has_vac_then_mop(features.clean_modes):
            return "not_needed"
        if not self.core_available:
            _LOGGER.debug(
                "Cleaning sequence of %s not asked: last core update failed", short
            )
            return "unavailable"
        if self.clean_sequence is not None or self.status_asked_recently:
            if self.clean_sequence is None:
                _LOGGER.debug(
                    "Cleaning sequence of %s not asked: asked less than %ss ago",
                    short,
                    SEQUENCE_FRESH_SECONDS,
                )
            return "fresh"
        return None

    async def async_read_cleaning(self) -> SequenceRead:
        """Read the cleaning sequence for the card, on a client's request.

        Only for a model with vac then mop, and not within
        ``SEQUENCE_FRESH_SECONDS`` of the previous ``get_status``, answered or
        not (then ``fresh``): one ``get_status``, in the control slot (so
        that no other request of ours is in flight), without the spacing of
        controls and without abandoning a history request. Never raises.
        """
        short = short_id(self.duid)
        if (answered := self._cleaning_read_answer(short)) is not None:
            return answered

        async def read() -> SequenceRead:
            # Again: another client may have read it while this one waited.
            if (answered := self._cleaning_read_answer(short)) is not None:
                return answered
            try:
                await self.async_read_clean_status()
            except RobotTimeout:
                return "timeout"
            except Exception:
                return "failed"
            return "ok"

        try:
            answer = await self.async_control(read, kind=SEQUENCE_READ)
        except Exception as err:
            _LOGGER.debug(
                "Cleaning sequence of %s not read: %s", short, type(err).__name__
            )
            return "unavailable"
        if isinstance(answer, ControlSlotRefusal):
            _LOGGER.debug("Cleaning sequence of %s not asked: %s", short, answer.reason)
            return answer.code
        return answer

    def _order_rooms(self) -> MapRooms | None:
        """The rooms an order and their settings belong to: core's current map's."""
        rooms = self._map_rooms
        if rooms is None or rooms.map != self.source.current_map_flag():
            return None
        return rooms

    def note_clean_order(
        self, map_flag: int, version: str, segments: tuple[int, ...] | None
    ) -> None:
        """Take the cleaning order a control stored; ``None``: it is not known.

        ``map_flag`` and ``version`` are those of the request (``MapBound.note``).
        """
        self._order.note(map_flag, version, segments)
        if segments is not None and self._order.known() is not None:
            _LOGGER.debug(
                "%s kept as stored: %d room(s)", self._order.name, len(segments)
            )

    def _map_read_answer[T](
        self, bound: MapBound[T], supported: Callable[[ControlFeatures], bool]
    ) -> Kept[T] | CleanOrderCode | None:
        """The answer to a client's read that asks the robot nothing, if any.

        One without a value is logged with why nothing is asked.
        """
        code: CleanOrderCode = "unavailable"
        try:
            has = supported(self.source.features())
        except Exception as err:
            reason = f"features not read: {type(err).__name__}"
        else:
            if not has:
                code, reason = "unsupported", "not supported"
            elif not self.core_available:
                reason = "last core update failed"
            elif self._order_rooms() is None:
                reason = "no rooms of the current map"
            elif (why := bound.withheld()) is not None:
                reason = why
            else:
                recent = bound.recent()
                if not isinstance(recent, str):
                    return recent
                code = recent
                reason = f"asked less than {MAP_READ_FRESH_SECONDS}s ago"
        _LOGGER.debug("%s not asked: %s", bound.name, reason)
        return code

    async def _read_map_bound[T](
        self,
        bound: MapBound[T],
        supported: Callable[[ControlFeatures], bool],
        read: Callable[[], Awaitable[Kept[T]]],
        *,
        kind: str,
    ) -> Kept[T] | CleanOrderCode:
        """Read a value of the current map for the card, on a client's request.

        One request in the control slot, as ``async_read_cleaning`` reads: not
        spaced from a control, no history request abandoned. At most one within
        ``MAP_READ_FRESH_SECONDS``, answered or not; within them the value comes
        from memory, for the map and the version of its rooms it was read for
        only. Never raises.
        """
        if (known := self._map_read_answer(bound, supported)) is not None:
            return known

        async def job() -> Kept[T] | CleanOrderCode:
            # Again: while this one waited another client may have read it, or the
            # map may have gone.
            if (known := self._map_read_answer(bound, supported)) is not None:
                return known
            try:
                return await read()
            except RobotTimeout:  # each told by the ``MapBound``
                return "timeout"
            except MapChangedError:
                return "unavailable"
            except Exception:
                return "failed"

        try:
            answer = await self.async_control(job, kind=kind)
        except Exception as err:
            _LOGGER.debug("%s not read: %s", bound.name, type(err).__name__)
            return "unavailable"
        if isinstance(answer, ControlSlotRefusal):
            _LOGGER.debug("%s not asked: %s", bound.name, answer.reason)
            return answer.code
        return answer

    async def async_read_clean_order(self) -> CleanOrderAnswer:
        """Read the cleaning order of the rooms for the card, ``get_clean_sequence``.

        On a client's request, by the rules of ``_read_map_bound``.
        """
        answer = await self._read_map_bound(
            self._order,
            lambda features: features.is_order_clean_supported,
            lambda: self._order.ask(self.source.clean_order, self._fit_order),
            kind=ORDER_READ,
        )
        if isinstance(answer, str):
            return CleanOrderAnswer(answer)
        return CleanOrderAnswer("ok", answer.map, answer.value, answer.version)

    def _fit_order(self, order: list[int], rooms: MapRooms) -> tuple[int, ...]:
        """The order without what is no room of the map, each room once."""
        on_map = {label.id for label in rooms.labels}
        found = dict.fromkeys(order)  # each room once, in their order
        segments = tuple(room for room in found if room in on_map)
        if found and not segments:
            # Another map than core knows, or rooms that are gone: not no order.
            raise MapChangedError(f"none of its {len(found)} room(s) on the map")
        _LOGGER.debug(
            "%s read: %d room(s), %d not on the map left out",
            self._order.name,
            len(segments),
            len(found) - len(segments),
        )
        return segments

    async def async_read_room_settings(self) -> RoomSettingsAnswer:
        """Read the settings of each room for the card.

        On a client's request, by the rules of ``_read_map_bound``. Not while the robot
        may be in SmartPlan (``may_be_in_smart_plan``).
        """
        answer = await self._read_map_bound(
            self._room_settings,
            lambda features: features.room_settings,
            self._ask_room_settings,
            kind=ROOM_SETTINGS_READ,
        )
        if isinstance(answer, str):
            return RoomSettingsAnswer(answer)
        return RoomSettingsAnswer("ok", answer)

    async def async_read_room_table(self) -> RoomTable:
        """Read the settings of each room for a control, right before or after it.

        In the control slot only, and without the ten seconds of a client's read,
        whose answer it is from then on. Raises what ``MapBound.ask`` raises.
        """
        return (await self._ask_room_settings()).value

    def room_settings_answer(self) -> RoomSettingsAnswer:
        """The settings of each room of the current map from memory; no request."""
        kept = self._room_settings.known()
        if kept is None:
            return RoomSettingsAnswer("unavailable")
        return RoomSettingsAnswer("ok", kept)

    def forget_room_settings(self) -> None:
        """A control is about to write them: from here on the robot may hold either."""
        self._room_settings.forget()

    async def _ask_room_settings(self) -> Kept[RoomTable]:
        """One ``get_customize_clean_mode``; the region is asked after the first."""
        _LOGGER.debug("%s asked", self._room_settings.name)
        kept = await self._room_settings.ask(
            self.source.room_settings, self._fit_room_settings
        )
        self._ask_location()
        return kept

    def _fit_room_settings(self, table: RoomTable, rooms: MapRooms) -> RoomTable:
        """The whole table, also the rooms that are not on this map."""
        on_map = {label.id for label in rooms.labels}
        own = sum(segment_of(entry) in on_map for entry in table)
        if table and not own:
            # Another map than core knows, or rooms that are gone: not no settings.
            raise MapChangedError(f"none of its {len(table)} room(s) on the map")
        _LOGGER.debug(
            "%s read: %d room(s) of the map, %d not on it",
            self._room_settings.name,
            own,
            len(table) - own,
        )
        return table

    def _ask_location(self) -> None:
        """Have the robot's region read, once per run of Home Assistant.

        A start of rooms with their own settings needs it, so only for a robot that
        takes one, after the first settings of its rooms that were read. In the
        series of the settings of the vacuum; nothing waits for it. Only a read that
        was sent counts, whoever asked for it (``async_read_device_setting``).
        """
        if (
            self._stopped
            or self._run.location_asked
            or "robot_location" in self._device_queue
            or self.source.location()
        ):
            return
        try:
            wanted = self.source.features().custom_start
        except Exception:  # asked after a later read
            return
        if not wanted:
            return
        _LOGGER.debug("%s: the robot's region is asked once", self._room_settings.name)
        self._location_for_rooms = True
        self.request_device_reads(["robot_location"])

    def _device_settings(
        self,
    ) -> tuple[tuple[DeviceSetting, ...], DeviceFacts, DeviceValues]:
        """The settings of the vacuum to show, with what they are judged by.

        No request: core's values, with what our controls set and core does not
        show yet, and the last answers of our own reads. Raises what the source
        raises.
        """
        facts, values = self.source.device_facts(), self._device_values()
        return get_device_settings(facts, values), facts, values

    def _device_values(self, *, unanswered: bool = False) -> DeviceValues:
        """The values of the vacuum's settings as known now; no request.

        ``unanswered``: with the wash interval of a change that got no answer.
        """
        core = self.source.core_device_values()
        known: dict[str, Any] = {}
        for change in self._device_sent.values():
            # Its time is judged at core's updates only, as the rows are: a change
            # is built from what the card shows.
            if change.no_news(core, change.sent):
                known |= change.sent
        last = self._device_unanswered
        if (
            unanswered
            and last is not None
            and last.in_time
            and last.no_news(core, (_KEPT_INTERVAL,))
        ):
            known[_KEPT_INTERVAL] = last.sent[_KEPT_INTERVAL]
        return with_answers(replace(core, **known), self._device_answers)

    def known_device_values(self) -> DeviceValues:
        """The values a change of a setting of the vacuum is built from; no request.

        Those the card shows, except the wash interval after a change of it without
        an answer: what was sent then, so that "after each room" keeps an interval
        the user chose or the robot had.
        """
        return self._device_values(unanswered=True)

    def _follow_device_values(self) -> None:
        """Core updated: forget for good what it shows newer values of; or late."""
        if not self._device_sent and self._device_unanswered is None:
            return
        try:
            core = self.source.core_device_values()
        except Exception:  # the rows log it, which read them too
            return
        self._device_sent = {
            key: change
            for key, change in self._device_sent.items()
            if change.in_time and change.no_news(core, change.sent)
        }
        last = self._device_unanswered
        if last is not None and not (
            last.in_time and last.no_news(core, (_KEPT_INTERVAL,))
        ):
            self._device_unanswered = None

    def _follow_camera_status(self) -> None:
        """Core updated: end the hold of the camera's options when it is over.

        On every vacuum and before whatever goes by them: the rows, the photos.
        """
        if not self.coordinator.last_update_success:
            return
        try:
            why = self.source.follow_camera_status()
        except Exception as err:  # never raise into core
            why = f"not known: {type(err).__name__}"
        if why is not None:
            self._log_device("camera", f"the read options are no longer held: {why}")

    def note_camera_status(self, word: int) -> None:
        """The robot told its camera word: all that goes by it shows it at once.

        The rows, the fewer collisions, the Photos tab and the photos in the
        background; until core has it too (``hold_camera_status``).
        """
        held = self.source.hold_camera_status(word)
        self._log_device(
            "camera",
            "the read options are held until core shows them"
            if held
            else "core shows the options as read",
        )
        if not self._stopped:
            self.photos.observe_core_status()
            self._refresh_device_settings()

    def release_camera_status(self) -> None:
        """Nobody knows what the robot has after a write: core's word counts again."""
        if not self.source.release_camera_status():
            return
        self._log_device(
            "camera", "the read options are no longer held: a change was not confirmed"
        )
        if not self._stopped:
            self.photos.observe_core_status()
            self._refresh_device_settings()

    def device_values_before(self, setting: DeviceSetting) -> DeviceValuesBefore:
        """What a control notes with its change; to be taken right before the send."""
        reads = setting.reads(self.source.device_facts())
        names = reads if setting.read_back is None else setting.read_back
        has = self._device_names()
        return DeviceValuesBefore(
            core=self.source.core_device_values(),
            reads=reads,
            read_back=tuple(name for name in names if name in has),
            held=self._device_sent.get(setting.key),
            unanswered=self._device_unanswered,
        )

    @staticmethod
    def _sent_device_values(
        setting: DeviceSetting,
        commands: Sequence[DeviceCommand],
        before: DeviceValuesBefore,
        seconds: float,
    ) -> _SentDeviceValues:
        """What the commands of a setting of core's carried, over the changes before.

        From no values at all: each one there is after them counts as sent.
        """
        only = setting.sent(DeviceValues(), commands)
        sent: dict[str, int | str | None] = {
            name: code for name, code in asdict(only).items() if code is not None
        }
        if "off_peak" in sent:
            # Off has no hours; core's old ones are then told from newer ones.
            sent.setdefault("off_peak_time", None)
        old: list[Mapping[str, int | str | None]] = [
            {name: getattr(before.core, name) for name in sent}
        ]
        earlier = [before.held]
        if _KEPT_INTERVAL in sent:
            earlier.append(before.unanswered)
        for change in earlier:
            if change is not None:
                old += [*change.old, change.sent]
        return _SentDeviceValues(sent, tuple(old), time.monotonic() + seconds)

    def _core_was_newer(
        self, change: _SentDeviceValues, names: Collection[str]
    ) -> bool:
        """Whether core showed something new of these fields during the command.

        Then nothing is held: core may go back to the value before the command.
        """
        try:
            core = self.source.core_device_values()
        except Exception:  # the rows log it, which read them too
            return False
        return not change.no_news(core, names)

    def note_device_values(
        self,
        setting: DeviceSetting,
        commands: Sequence[DeviceCommand],
        before: DeviceValuesBefore,
    ) -> None:
        """A control changed a setting of the vacuum: show what it sent.

        ``before``: from ``device_values_before``. A value of core's stays
        until core shows one that is new, or until its first update after
        ``DEVICE_HOLD_SECONDS``; one of our own reads until its read-back
        (``request_device_reads``). Such a change may be a part of an answer, so it
        is put into the values known now.
        """
        if before.reads:
            known = with_answers(before.core, self._device_answers)
            sent = setting.sent(known, commands)
            for name in before.reads:
                if (answer := getattr(sent, READ_FIELDS[name])) is not None:
                    self._device_answers[name] = answer
                    self._device_unread.discard(name)
                    if isinstance(answer, DndSetting):
                        self._dnd_held = answer
        else:
            change = self._sent_device_values(
                setting, commands, before, DEVICE_HOLD_SECONDS
            )
            if _KEPT_INTERVAL in change.sent:
                self._device_unanswered = None
            if self._core_was_newer(change, change.sent):
                self._device_sent.pop(setting.key, None)
                self._log_device(
                    setting.group, f"core showed a newer value ({setting.key})"
                )
                self._refresh_device_settings()
                return
            self._device_sent[setting.key] = change
        self._log_device(setting.group, f"showing what the control set ({setting.key})")
        self._refresh_device_settings()

    def note_device_unanswered(
        self,
        setting: DeviceSetting,
        commands: Sequence[DeviceCommand],
        before: DeviceValuesBefore,
    ) -> None:
        """A change of a setting of the vacuum got no answer: the robot may have it.

        Not shown. Only the wash interval counts for the next change, which sends
        it along: until core shows a new one, a change of it goes through, or
        ``WASH_INTERVAL_UNSURE_SECONDS`` passed.
        """
        if before.reads:
            return
        change = self._sent_device_values(
            setting, commands, before, WASH_INTERVAL_UNSURE_SECONDS
        )
        if _KEPT_INTERVAL not in change.sent:
            return
        if self._core_was_newer(change, (_KEPT_INTERVAL,)):
            self._device_unanswered = None
            self._log_device(
                setting.group, f"core showed a newer value ({setting.key})"
            )
            return
        self._device_unanswered = change
        self._log_device(
            setting.group,
            f"{setting.key} without an answer, its interval is kept for the next "
            "change",
        )

    def request_device_reads(self, names: Collection[ReadName]) -> None:
        """Read settings of the vacuum back after a control, each once, in turn."""
        if not self._stopped:
            self._queue_device_reads(names)

    def _device_names(self) -> list[ReadName]:
        """The reads whose rows the robot has now, hidden ones too, in table order."""
        facts = self.source.device_facts()
        return list(
            dict.fromkeys(
                name
                for setting in robot_settings(facts)
                for name in setting.reads(facts)
            )
        )

    def _device_status(
        self, reads: Collection[ReadName], value: str | None
    ) -> DeviceRowStatus:
        """Where a row of these reads stands; a known value stays while read again."""
        if value is not None or not reads:
            return "ready"
        if any(name in self._device_queue for name in reads):
            return "reading"
        if any(name in self._device_unread for name in reads):
            return "unread"
        return "unasked"

    def _device_rows(self) -> tuple[DeviceRow, ...]:
        """The settings of the vacuum as the card shows them; no request.

        What was told before stays when they cannot be read. Logged on change:
        which rows there are, never their values.
        """
        try:
            settings, facts, values = self._device_settings()
            running = self.task_running
            rows = []
            for setting in settings:
                value = setting.value(facts, values)
                rows.append(
                    DeviceRow(
                        group=setting.group,
                        key=setting.key,
                        status=self._device_status(setting.reads(facts), value),
                        value=value,
                        options=setting.options(facts, values),
                        time=setting.time(values),
                        blocked=blocked(
                            setting,
                            facts,
                            option=other_option(value),
                            task_running=running,
                        ),
                    )
                )
        except Exception as err:  # as in a core update: log, never raise
            error = type(err).__name__
            if self._device_rows_logged != error:
                self._device_rows_logged = error
                self._log_device(_all_groups(), f"rows not known: {error}")
            return self.live.device_settings
        logged = self._device_rows_logged
        before = logged if isinstance(logged, dict) else {}
        self._device_rows_logged = keys = {
            group: tuple(row.key for row in rows if row.group == group)
            for group in setting_groups()
        }
        for group, found in keys.items():
            if found != before.get(group):
                self._log_device(group, f"rows {', '.join(found) or 'none'}")
        return tuple(rows)

    def _refresh_device_settings(self) -> None:
        """Tell the clients of a change of the vacuum's settings, if any."""
        if self._stopped:
            return
        # What do not disturb holds back comes with the same answers.
        rows, notes = self._device_rows(), self._notes()
        if rows != self.live.device_settings or notes != self.live.notes:
            self.live = replace(self.live, device_settings=rows, notes=notes)
            self._notify(())

    def device_read_counts(self) -> dict[str, int]:
        """How many of our own reads of the settings have a value or failed."""
        names = self._device_names()
        return {
            "read": sum(name in self._device_answers for name in names),
            "unread": sum(name in self._device_unread for name in names),
        }

    def _log_device(self, groups: str, what: str) -> None:
        _LOGGER.debug("Settings (%s) of %s: %s", groups, short_id(self.duid), what)

    def _log_reads(self, names: Collection[ReadName], what: str) -> None:
        """Log what became of these reads, with the groups they are for."""
        self._log_device(self._read_groups(names), what)

    def _read_groups(self, names: Collection[ReadName]) -> str:
        """The groups these reads are for, else all; for the log."""
        try:
            groups = ", ".join(groups_reading(self.source.device_facts(), names))
        except Exception:  # the rows log it, which read them too
            groups = ""
        return groups or _all_groups()

    @callback
    def async_read_device_settings(
        self, group: DeviceGroup, row: str | None = None
    ) -> DeviceReadCode:
        """Start the reads of a group's settings core does not have, for a client.

        Answered before them. The rows and the values come with the live payload.
        Without ``row`` every read whose row the robot has goes, once within
        ``DEVICE_FRESH_SECONDS`` of the end of the group's last series; a client that
        asks while one runs joins it, and a read that another group asked for counts
        for this one too. With ``row`` only the reads of that row without an answer
        go, at most once within the same time of their own end. Never raises.
        """
        if (refusal := self._control_refusal()) is not None:
            self._log_device(group, f"not asked: {refusal.reason}")
            return "unavailable"
        try:
            facts = self.source.device_facts()
            asked = [
                setting
                for setting in robot_settings(facts)
                if setting.group == group and (row is None or setting.key == row)
            ]
            reads = [name for setting in asked for name in setting.reads(facts)]
        except Exception as err:
            self._log_device(group, f"not asked: rows not known: {type(err).__name__}")
            return "unavailable"
        if not asked:
            self._log_device(group, "not asked: the robot has no such row")
            return "not_offered"
        names = list(dict.fromkeys(reads))
        if "robot_location" in names:
            self._location_for_rooms = False
        wanted = self._device_reads_wanted(names, None if row is not None else group)
        if isinstance(wanted, tuple):
            code, reason = wanted
            self._log_device(group, f"not asked: {reason}")
            return code
        if row is None and wanted:
            self._device_series[group] = set(wanted)
        if new := [name for name in wanted if name not in self._device_queue]:
            self._queue_device_reads(new, group)
        elif any(name in self._device_queue for name in names):
            self._log_device(group, "its reads are asked already")
        else:
            self._log_device(group, "not asked: nothing to read")
        return "ok"

    def _device_reads_wanted(
        self, names: Collection[ReadName], group: DeviceGroup | None
    ) -> list[ReadName] | tuple[DeviceReadCode, str]:
        """Which of these reads are to end for a client, or why none is, and its answer.

        ``group``: the group whose reads they all are, with those that wait already;
        ``None``: the reads of one row, without them.
        """
        recent = {n for n in names if self._fresh(self._device_read_ended.get(n))}
        if group is None:
            missing = [
                name
                for name in names
                if name not in self._device_queue and name not in self._device_answers
            ]
            wanted = [name for name in missing if name not in recent]
            if missing and not wanted:
                return "busy", f"asked less than {DEVICE_FRESH_SECONDS}s ago"
            return wanted
        if group in self._device_series:
            return "ok", "a series runs"
        wanted = [n for n in names if n in self._device_queue or n not in recent]
        if self._fresh(self._device_series_ended.get(group)) or (names and not wanted):
            return "ok", f"read less than {DEVICE_FRESH_SECONDS}s ago"
        return wanted

    @staticmethod
    def _fresh(ended: float | None) -> bool:
        """Whether a read or a series of reads that ended then is a moment ago."""
        return ended is not None and time.monotonic() - ended < DEVICE_FRESH_SECONDS

    def _queue_device_reads(
        self, names: Collection[ReadName], group: DeviceGroup | None = None
    ) -> None:
        """Have these settings read, each once, without a limit of its own.

        The limits are the caller's (``async_read_device_settings``). ``group``: the
        one a client asked for, for the log.
        """
        end = asyncio.get_running_loop().time() + DEVICE_SERIES_SECONDS
        self._device_queue.update(dict.fromkeys(names, end))
        if group is None:
            self._log_reads(names, f"reading {len(names)}")
        else:
            self._log_device(group, f"reading {len(names)}")
        self._refresh_device_settings()
        if self._device_read_task is None:
            self._start_device_reads()

    def _start_device_reads(self) -> None:
        reads = self._read_devices()
        try:
            # Not eagerly: the client is answered before the first read.
            task = self.entry.async_create_background_task(
                self.hass,
                reads,
                f"{DOMAIN} settings {short_id(self.duid)}",
                eager_start=False,
            )
        except Exception as err:
            reads.close()
            self._device_series.clear()  # nothing was asked: no ten seconds
            self._drop_device_reads(
                list(self._device_queue), f"not started: {type(err).__name__}"
            )
            return
        self._device_read_task = task
        task.add_done_callback(self._device_reads_done)

    def _device_reads_done(self, task: asyncio.Task[None]) -> None:
        if self._device_read_task is not task:
            return  # core lost the vacuum: ended already
        self._device_read_task = None
        if self._stopped:
            return
        error = None if task.cancelled() else task.exception()
        if self._device_queue:
            if not task.cancelled() and error is None:
                self._start_device_reads()  # asked for as the task was ending
            else:
                self._drop_device_reads(
                    list(self._device_queue),
                    "cancelled" if error is None else type(error).__name__,
                )
        if self._series_first is None and not self._control_pending:
            self._control_done()  # the photos and records that the reads held back

    @property
    def _series_first(self) -> Literal["settings first", "schedules first"] | None:
        """The reads for a client that the background waits for, if any.

        A photo, a record or a map after each of them would keep the card waiting
        for its values.
        """
        if self._device_queue:
            return "settings first"
        return None if self._schedule_task is None else "schedules first"

    def _leave_device_queue(self, name: ReadName) -> None:
        """A read ended or does not go; with the last one of a group its series ends."""
        self._device_queue.pop(name, None)
        for group, waits in list(self._device_series.items()):
            waits.discard(name)
            if not waits:
                del self._device_series[group]
                self._device_series_ended[group] = time.monotonic()

    def _only_for_rooms(self, name: ReadName) -> bool:
        """Whether no row of the vacuum's settings asked for this read."""
        return name == "robot_location" and self._location_for_rooms

    def _note_not_read(self, name: ReadName) -> None:
        """A read failed or did not go: the rows that asked for it are not read."""
        self._device_answers.pop(name, None)
        if not self._only_for_rooms(name):
            self._device_unread.add(name)

    def _drop_device_reads(self, names: Collection[ReadName], reason: str) -> None:
        """These reads do not go: their rows are not read, whatever they had."""
        for name in names:
            self._leave_device_queue(name)
            self._note_not_read(name)
        self._log_reads(names, f"not asked: {reason}")
        self._refresh_device_settings()

    async def _read_devices(self) -> None:
        """Work the asked reads of the settings off, one by one.

        Each takes the control slot and gives it back, so that a user's command, a
        due live read and the card's other reads, whichever waits for it, go before
        the next one. A read without a turn by its time is given up, and all of them
        once core lost the vacuum.
        """
        tried: ReadName | None = None  # gave way to a live read that did not start
        while self._device_queue:
            name = next(iter(self._device_queue))
            end = self._device_queue[name]
            in_time = await self._device_turn(name, end)
            if self._device_queue.get(name) != end:
                continue  # a control read it meanwhile, and may have asked again
            if not in_time:
                self._drop_device_reads([name], "no turn in time")
                continue
            # A fact without a row of its own may be asked by the room settings.
            if name in READ_FIELDS and name not in self._device_names():
                self._drop_device_reads([name], "the robot has no such row now")
                continue
            if name == "robot_location" and self.source.location():
                # The read of where the robot keeps its schedules told it.
                self._drop_device_reads([name], "region known meanwhile")
                continue
            # The slot is free and nothing is in flight: it goes at once.
            done = await self.async_control(
                partial(self._read_device_in_turn, name, again=name == tried),
                kind=DEVICE_READ,
            )
            tried = None
            if isinstance(done, ControlSlotRefusal):
                self._drop_device_reads(list(self._device_queue), done.reason)
                return
            if not done and not self._control_pending and not self._control_waits_for():
                # The live read it gave way to did not start: no loop without a pause.
                tried = name
                await asyncio.sleep(DEVICE_GIVE_WAY_SECONDS)

    async def _device_turn(self, name: ReadName, end: float) -> bool:
        """Wait until a read of the settings may go; False when out of time."""
        turn = await self._read_turn(
            end, lambda what: self._log_reads([name], f"{name} {what}")
        )
        return turn is not None

    async def _read_turn(
        self, end: float, say: Callable[[str], None], *, slot_counts: bool = True
    ) -> float | None:
        """Wait until a read of a series may go; ``None`` when out of time.

        It holds nothing and abandons nothing while it waits, for the control slot
        and for every request of ours in flight: a control or a due live read that
        comes meanwhile goes first, and may abandon the request as it does without
        a series. Only background photos, records and maps wait for the whole
        series, as a chain of them would never let a read in. A lost core and a stop
        cancel it. The caller takes the slot at once, before anything else runs.
        ``end``: on the event loop's clock; returned, and later by the time that
        others held the control slot unless ``slot_counts``. ``say`` logs what it
        waits for.
        """
        loop = asyncio.get_running_loop()
        told: str | None = None
        while (left := end - loop.time()) > 0:
            pending = self._control_waits_for()
            if not self._control_pending and not pending:
                return end
            if (reason := self.job_in_flight) != told:
                told = reason
                say(f"waits ({reason})")
            if not self._control_pending:
                await asyncio.wait(set(pending.values()), timeout=left)
            elif slot_counts:
                await self._control_freed(end)
            else:
                since = loop.time()
                await self._control_freed(None)
                end += loop.time() - since
        return None

    def _gives_way(self, say: Callable[[str], None] | None) -> bool:
        """Whether a read of a series sends nothing now: a due live read goes first.

        That one starts as the slot is given back. ``say`` logs it; ``None``: it was
        told a moment ago.
        """
        if not self._live_read_due(time.monotonic()):
            return False
        if say is not None:
            say("waits (a live read goes first)")
        return True

    async def _read_device_in_turn(self, name: ReadName, *, again: bool) -> bool:
        """One read of the series, in the control slot; False when it gave way.

        ``again``: it gave way a moment ago, which is told once.
        """

        def say(what: str) -> None:
            self._log_reads([name], f"{name} {what}")

        if self._gives_way(None if again else say):
            return False
        with contextlib.suppress(Exception):  # logged, and its rows are not read
            await self.async_read_device_setting(name)
        return True

    def _lose_device_reads(self) -> None:
        """Core lost the vacuum: every series ends now, its rows not read.

        A read in flight keeps the slot until it ended, and its answer is kept.
        """
        task = self._device_read_task
        if task is None:
            return
        # At once, so that a tap on a row asks for it as soon as the vacuum is back; a
        # group is asked again only `DEVICE_FRESH_SECONDS` after this end.
        self._device_read_task = None
        task.cancel()
        self._drop_device_reads(list(self._device_queue), "last core update failed")

    async def async_read_device_setting(self, name: ReadName) -> DeviceAnswer:
        """Read one setting of the vacuum and keep the answer, for its rows too.

        For a job in the control slot only. A read that failed forgets the value
        before it, as the robot may have another one. Raises what the source
        raises.
        """
        # Before it: no row names a fact any more once it is known.
        groups = self._read_groups([name])
        if name == "robot_location":
            self._run.location_asked = True
        try:
            answer = await self.source.async_read_device(name)
        except Exception as err:
            self._note_not_read(name)
            self._log_device(groups, f"{name} not read: {type(err).__name__}")
            raise
        else:
            if name in READ_FIELDS:  # else a fact, which the source keeps
                self._device_answers[name] = answer
            if self._dnd_held is not None and isinstance(answer, DndSetting):
                self._dnd_held = answer
            self._device_unread.discard(name)
            self._log_device(groups, f"{name} read")
            return answer
        finally:
            self._leave_device_queue(name)
            if not self._only_for_rooms(name):  # else the carpets may still ask at once
                self._device_read_ended[name] = time.monotonic()
            self._refresh_device_settings()

    async def async_read_camera_status(self) -> int:
        """Read the camera word, for a control in the slot only; raises on failure.

        Nothing is kept of it: ``note_camera_status`` does.
        """
        try:
            word = await self.source.async_camera_status()
        except Exception as err:
            self._log_device("camera", f"options not read: {type(err).__name__}")
            raise
        self._log_device("camera", "options read")
        return word

    async def async_read_robot_status(self, *, once: bool = False) -> RobotStatus:
        """Read the robot's own status right before a change that a clean holds back.

        For a control in the slot only. Core may learn of a clean begun elsewhere
        half a minute late. The switches it tells are the newest there are: they
        count as the read of ``switch_status``, so that a change of one bit is built
        from the others of this very answer. A failure forgets nothing and is raised.
        ``once``: for an option of the camera; not asked again over the cloud.
        """
        status = await self.source.async_robot_status(once=once)
        name: ReadName = "switch_status"
        groups = "camera" if once else self._read_groups([name])
        self._log_device(groups, "the robot's status read before a change")
        if name in self._device_names():
            self._device_answers[name] = status.switch_status
            self._device_unread.discard(name)
            self._device_read_ended[name] = time.monotonic()
            self._leave_device_queue(name)
            self._refresh_device_settings()
        return status

    def _log_schedules(self, what: str) -> None:
        """Log about the schedules: never an id, a time, a room or a zone of one."""
        _LOGGER.debug("Schedules of %s: %s", short_id(self.duid), what)

    def _schedule_view(self) -> ScheduleView | None:
        """The schedules as the card shows them; ``None`` for a robot without a list.

        No request. Takes note of the time first, which may turn what was read into
        ``unasked``. What was told before stays when it fails, but never a list after a
        series that did not read all.
        """
        book = self._schedule_book
        try:
            features = self.source.features()
            if not features.is_support_fetch_timer_summary:
                return None
            utc, available = dt_util.utcnow(), self.core_available
            # Not while core lost the vacuum: a client that asks then is refused, and
            # nothing would tell it to ask again.
            if available and (doubt := book.observe(book.wall(utc), time.monotonic())):
                self._log_schedules(f"asked anew at the next request: {doubt}")
            view = book.view(self._schedule_facts(features, utc))
        except Exception as err:  # as in a core update: log, never raise
            error = type(err).__name__
            if self._schedule_view_error != error:
                self._schedule_view_error = error
                self._log_schedules(f"not known: {error}")
            if book.status == "unread":
                return ScheduleView("unread")
            return self.live.schedules
        self._schedule_view_error = None
        return view

    def _schedule_facts(
        self, features: ControlFeatures, utc: datetime
    ) -> ScheduleFacts:
        """What the book needs to show a schedule; no request."""
        rooms = self._order_rooms()
        return ScheduleFacts(
            utc=utc,
            home_zone=dt_util.get_default_time_zone(),
            features=features.clean_modes,
            current_map=self.source.current_map_flag(),
            rooms=None
            if rooms is None
            else frozenset(label.id for label in rooms.labels),
            names_of=self.source.rooms_of_map,
            map_name=self.source.map_name,
            hides_next=self.task_running or not self.core_available,
        )

    def schedule_entry(self, timer: CleanTimer | UnreadTimer) -> ScheduleEntry | None:
        """One schedule that a control read, as the card shows it.

        Also while the list is not known. ``None`` when it cannot be worked out: what
        became of the control is told all the same.
        """
        try:
            facts = self._schedule_facts(self.source.features(), dt_util.utcnow())
            return self._schedule_book.entry(timer, facts)
        except Exception as err:
            self._log_schedules(f"one not known: {type(err).__name__}")
            return None

    def _refresh_schedules(self) -> None:
        """Tell the clients of a change of the schedules, if any."""
        if self._stopped:
            return
        view = self._schedule_view()
        if view != self.live.schedules:
            self.live = replace(self.live, schedules=view)
            self._notify(())

    @callback
    def async_read_schedules(self, panel: SchedulePanel) -> ScheduleReadCode:
        """Start the reads of the vacuum's schedules, for a client.

        Answered before them; the schedules come with the live payload. How often the
        robot is asked, ``ScheduleBook.may_ask`` tells; a client that asks while a
        series runs joins it. Never raises.
        """
        if (refusal := self._control_refusal()) is not None:
            self._log_schedules(f"not asked: {refusal.reason}")
            return "unavailable"
        try:
            offered = self.source.features().is_support_fetch_timer_summary
        except Exception as err:
            self._log_schedules(f"not asked: features not read: {type(err).__name__}")
            return "unavailable"
        if not offered:
            self._log_schedules("not asked: the robot has no list of them")
            return "not_offered"
        if self._schedule_task is not None:
            self._log_schedules("not asked: a series runs")
            return "ok"
        book = self._schedule_book
        if not book.may_ask(panel, time.monotonic()):
            self._log_schedules("not asked: asked a moment ago")
            return "busy" if book.status == "unread" else "ok"
        self._log_schedules(f"asked ({panel})")
        if self.source.schedules_on_robot() is False:
            self._schedules_in_app()  # known in this run: nothing to read
        else:
            self._start_schedule_reads()
        return "ok"

    def _start_schedule_reads(self) -> None:
        reads = self._read_schedules()
        try:
            # Not eagerly: the client is answered before the first read.
            task = self.entry.async_create_background_task(
                self.hass,
                reads,
                f"{DOMAIN} schedules {short_id(self.duid)}",
                eager_start=False,
            )
        except Exception as err:
            reads.close()
            self._schedules_failed(f"not started: {type(err).__name__}")
            return
        self._schedule_task = task
        task.add_done_callback(self._schedule_reads_done)
        self._schedule_book.begin(self._schedule_book.wall(dt_util.utcnow()))
        self._log_schedules("reading")
        self._refresh_schedules()

    async def async_find_timer(
        self, timer_id: str, *, end: float | None = None
    ) -> tuple[CleanTimer | UnreadTimer | None, tuple[str, ...] | None]:
        """Read one schedule for a control in the slot; ``None``: the robot has none.

        With it the ids of the list, when that was read too. The list is not asked for
        from ``end`` on (the loop's clock).

        How a robot answers for an id it does not have is not known: after an error of
        its own the list tells whether it has it, and else the error is raised. As the
        other reads of a control, each request is given up after ``SEND_ONCE_SECONDS``.
        The caller notes what was found (``note_timer``, then ``note_timer_ids``). A
        list that has the id is noted here, as only the error goes back; but not in a
        read-back (``end``), whose later read or silence tells more.
        """
        try:
            return await self.source.async_timer(timer_id, once=True), None
        except RoborockException as err:
            if not robot_answered(err):
                raise
            if end is not None and self.hass.loop.time() >= end:
                raise  # too late for one more request
            self._log_schedules("one detail refused, the list is asked")
            ids = await self.async_timer_ids()
            if timer_id not in ids:
                return None, ids
            if end is None:
                self.note_timer_ids(ids)
            raise

    async def async_timer_ids(self) -> tuple[str, ...]:
        """Read the ids of the schedules, for a control in the slot only."""
        return await self.source.async_timer_ids(once=True)

    async def async_robot_now(self) -> datetime | None:
        """The wall time of the vacuum, its zone read now, for a control in the slot.

        ``None`` for a zone that Home Assistant does not know. Another one than the
        clients are shown is a doubt: they name dates by it.
        """
        name = await self.source.async_timezone(once=True)
        zone = await dt_util.async_get_time_zone(name)
        if not self._schedule_book.is_in(zone):
            self._doubt_schedules("another zone than known")
        if zone is None:
            self._log_schedules("zone not known to Home Assistant")
            return None
        return dt_util.utcnow().astimezone(zone).replace(tzinfo=None)

    def note_timer(self, timer_id: str, timer: CleanTimer | UnreadTimer | None) -> None:
        """Take one schedule as a control read it; ``None``: the robot has it no more.

        The clients are told, and a series that runs reads on from it.
        """
        if timer is None:
            self._schedule_book.gone(timer_id)
        else:
            self._schedule_book.note(timer)
        self._settle_save(timer)
        self._refresh_schedules()

    def note_timer_ids(self, ids: tuple[str, ...]) -> None:
        """Take the ids as a control read them; others than known are a doubt."""
        if not self._schedule_book.holds(ids):
            self._doubt_schedules("another list than known")

    @property
    def schedule_patrols(self) -> frozenset[str]:
        """The ids of the patrols among the schedules, as last read."""
        return self._schedule_book.patrols()

    @property
    def unsure_saves(self) -> Mapping[str, UnsureSave]:
        """The saves of a schedule that no read confirmed yet, by its id."""
        return self._run.unsure_saves

    def note_save(self, timer_id: str, save: UnsureSave) -> None:
        """A save goes now: until a read settles it the robot may hold anything."""
        self._run.unsure_saves[timer_id] = save

    def forget_save(self, timer_id: str) -> None:
        """What became of a save of this one does not matter any more."""
        self._run.unsure_saves.pop(timer_id, None)

    def _settle_save(self, timer: CleanTimer | UnreadTimer | None) -> None:
        """Forget a save whose end this read shows; an id that is gone shows none."""
        if timer is None:
            return
        save = self._run.unsure_saves.get(timer.id)
        if save is not None and settles(save, timer):
            self.forget_save(timer.id)

    def doubt_schedules(self) -> None:
        """A change of a schedule without a known end: a client is to ask anew."""
        self._doubt_schedules("a change without an answer")

    def _doubt_schedules(self, why: str) -> None:
        if self._schedule_book.status in ("unread", "app"):
            return  # there is no list to doubt
        self._schedule_book.doubt()
        self._log_schedules(f"asked anew at the next request: {why}")
        self._refresh_schedules()

    async def _read_schedules(self) -> ZoneInfo | Literal["app"] | None:
        """Read all schedules, one request after another; the zone of their times.

        Any schedule or the list that cannot be read ends it with an error: a part of
        the list is never taken for all of it. ``app``: the robot keeps none itself.
        """
        source = self.source
        if source.schedules_on_robot() is None:
            await self._ask_schedules(self._read_robot_init)
        if (on_robot := source.schedules_on_robot()) is None:
            raise SchedulesNotRead("featureset not told")
        if not on_robot:
            return "app"
        zone = await self._read_robot_zone()
        book = self._schedule_book

        # Each answer is taken while its read still holds the slot, so that it and what
        # a control notes come into the book in the order the robot told them.
        async def read_ids() -> tuple[str, ...]:
            ids = await source.async_timer_ids()
            book.expect(ids)
            return ids

        async def read_timer(timer_id: str) -> None:
            if book.is_gone(timer_id):
                return  # a control deleted it, or found that it is gone
            timer = await source.async_timer(timer_id)
            book.add(timer_id, timer)
            self._settle_save(timer)

        for timer_id in await self._ask_schedules(read_ids):
            await self._ask_schedules_twice(partial(read_timer, timer_id), "one detail")
        return zone

    async def _ask_schedules_twice[T](
        self, read: Callable[[], Awaitable[T]], what: str
    ) -> T:
        """One request of the series, once more when it got no answer."""
        try:
            return await self._ask_schedules(read)
        except RobotTimeout:
            self._log_schedules(f"{what} without an answer, asked again")
        return await self._ask_schedules(read)

    async def _read_robot_init(self) -> None:
        if self.source.schedules_on_robot() is not None:
            return  # a read of the robot's region told it while this one waited
        # The same request tells the robot's region: the settings of the rooms do not
        # send it again (``_ask_location``).
        self._run.location_asked = True
        await self.source.async_robot_init()

    async def _read_robot_zone(self) -> ZoneInfo | None:
        """The zone of the schedules; ``None`` when it is not told or not known."""
        try:
            name = await self._ask_schedules_twice(
                self.source.async_timezone, "the zone"
            )
        except SchedulesNotRead:
            raise
        except Exception as err:
            self._log_schedules(f"zone not read: {type(err).__name__}")
            return None
        if (zone := await dt_util.async_get_time_zone(name)) is None:
            self._log_schedules("zone not known to Home Assistant")
        return zone

    async def _ask_schedules[T](self, read: Callable[[], Awaitable[T]]) -> T:
        """One request of the series, in its turn in the control slot.

        As for the settings, a control, a due live read and the card's other reads go
        first, but the time that a control takes is not held against it. Raises what
        the read raises, and ``SchedulesNotRead`` when it did not go.
        """
        loop = asyncio.get_running_loop()
        end = loop.time() + SCHEDULE_TURN_SECONDS
        say: Callable[[str], None] | None = self._log_schedules

        async def in_turn() -> tuple[T] | Exception | None:
            if self._gives_way(say):
                return None
            # The error goes back as a value: when the series was ended meanwhile,
            # nobody is there to take it.
            try:
                return (await read(),)
            except Exception as err:
                return err

        while True:
            turn = await self._read_turn(end, self._log_schedules, slot_counts=False)
            if turn is None:
                raise SchedulesNotRead("no turn in time")
            end = turn
            # The slot is free and nothing is in flight: it goes at once.
            done = await self.async_control(in_turn, kind=SCHEDULE_READ)
            if isinstance(done, ControlSlotRefusal):
                raise SchedulesNotRead(done.reason)
            if isinstance(done, Exception):
                raise done
            if done is not None:
                return done[0]
            say = self._log_schedules
            if not self._control_pending and not self._control_waits_for():
                # The live read it gave way to did not start: no loop without a pause.
                say = None
                await asyncio.sleep(DEVICE_GIVE_WAY_SECONDS)

    def _schedule_reads_done(
        self, task: asyncio.Task[ZoneInfo | Literal["app"] | None]
    ) -> None:
        """Take what the series read, or that it did not read all."""
        if self._schedule_task is not task:
            return  # core lost the vacuum: ended already
        # Before anything is told: a client that hears of it may ask at once.
        self._schedule_task = None
        if self._stopped:
            return
        if task.cancelled():
            self._schedules_failed("cancelled")
        elif (error := task.exception()) is not None:
            told = isinstance(error, SchedulesNotRead)
            self._schedules_failed(str(error) if told else type(error).__name__)
        elif (zone := task.result()) == "app":
            self._schedules_in_app()
        else:
            self._schedule_book.read(zone, time.monotonic())
            self._refresh_schedules()
            self._log_schedules_read()
        if self._series_first is None and not self._control_pending:
            self._control_done()  # the photos and records that the reads held back

    def _log_schedules_read(self) -> None:
        """Log how many schedules of each kind there are."""
        view = self.live.schedules
        if view is None or self._schedule_view_error is not None:
            return  # what the clients have is older; logged by its error
        kinds = [entry.kind for entry in view.entries]
        self._log_schedules(
            f"read: {len(kinds)} entries ({kinds.count('clean')} cleans, "
            f"{kinds.count('patrol')} patrol, {kinds.count('other')} other; "
            f"{sum(entry.edit == 'none' for entry in view.entries)} not editable)"
        )

    def _schedules_in_app(self) -> None:
        self._schedule_book.in_app(time.monotonic())
        self._log_schedules("kept in the app")
        self._refresh_schedules()

    def _schedules_failed(self, reason: str) -> None:
        """The schedules were not read in full: they are told as not read."""
        self._schedule_book.failed(time.monotonic())
        self._log_schedules(f"not read: {reason}")
        self._refresh_schedules()

    def _lose_schedule_reads(self) -> None:
        """Core lost the vacuum: the series ends now.

        A read in flight keeps the slot until it ended; its answer is not taken.
        """
        task, self._schedule_task = self._schedule_task, None
        if task is None:
            return
        task.cancel()
        self._schedules_failed("last core update failed")

    def _state_refresh_block(self) -> tuple[StateRefresh, str] | None:
        """Why core's refresh may not run now, with its answer; else None.

        The one set of gates of a client's refresh and of ours when the dock is
        done. The spacing counts from the last one that ran, answered or not: a
        timestamp, not a timer.
        """
        if self._stopped:
            return "unavailable", "stopping"
        if not self.core_available:
            return "unavailable", "core's last update failed"
        if not self._core_holds_every_map():
            # Core's refresh may read the map at a change of state, and its
            # ``update_map`` would then discover the home again and switch the
            # robot's maps one after the other (``load_multi_map``, a write).
            return "unavailable", "core does not hold every map"
        if self._state_refresh_running:
            return "busy", "one runs"
        if (
            self._state_refresh_asked is not None
            and (ago := time.monotonic() - self._state_refresh_asked)
            < STATE_REFRESH_SPACING_SECONDS
        ):
            return "busy", f"asked {int(ago)} s ago"
        return None

    def _state_refresh_refusal(self, short: str) -> StateRefresh | None:
        """Why a client's refresh of core's state is not run, as its answer; else None.

        Logged with its reason.
        """
        if (block := self._state_refresh_block()) is None:
            return None
        reason, why = block
        _LOGGER.debug("State refresh of %s: not asked (%s)", short, why)
        return reason

    def _core_holds_every_map(self) -> bool:
        """Whether core holds every map of the robot; False when that cannot be read."""
        try:
            return self.source.core_holds_every_map()
        except Exception:
            return False

    async def async_refresh_state(self) -> StateRefresh:
        """Run core's own refresh of the vacuum once, on a client's request.

        Core's poll brought forward (``async_refresh``, as core's entities do
        after a command): it reads the robot through core's own objects and
        takes no slot of ours. It is read-only only while core holds every map
        of the robot (else core's map refresh at a change of state could switch
        the maps), so without that it is ``unavailable``. At most one per vacuum
        every ``STATE_REFRESH_SPACING_SECONDS``, answered or not, counted
        together with the one we ask for when the dock is done after a clean
        (``_schedule_core_refresh``). Core's refresh logs its failures itself;
        nothing is raised.
        """
        short = short_id(self.duid)
        if (refused := self._state_refresh_refusal(short)) is not None:
            return refused
        self._take_state_refresh()
        return await self._run_core_refresh(short)

    def _take_state_refresh(self) -> None:
        """Core's refresh passed its gates: it runs, and the spacing counts from now."""
        self._state_refresh_asked = time.monotonic()
        self._state_refresh_running = True

    async def _run_core_refresh(self, short: str) -> StateRefresh:
        """Run core's own refresh once, taken (``_take_state_refresh``); never raises.

        Core reschedules its own next poll from the end of this one (its
        ``_async_refresh``), so this brings that poll forward instead of adding
        one.
        """
        before = self._state_name()
        self._follow_dock_task()
        washes_ended = self._washes_ended if self._washing else None
        self._core_data = read_attr(self.coordinator, "data")
        self._core_data_new = False
        try:
            await self.coordinator.async_refresh()
        except Exception as err:  # core logs its own failures; never raise
            _LOGGER.debug("State refresh of %s failed: %s", short, type(err).__name__)
            return "unavailable"
        finally:
            self._state_refresh_running = False
        _LOGGER.debug(
            "State refresh of %s: core's state %s -> %s",
            short,
            before,
            self._state_name(),
        )
        self._trust_wash_status(washes_ended)
        return "ok"

    def _state_name(self) -> str | None:
        """The name of core's state of the vacuum, for the log."""
        status = self.coordinator.properties_api.status
        state: str | None = status_fields(status, False, False)["state"]
        return state

    def _observe_clean(self, now: float) -> bool:
        """Let the activity take the status; log what concerns a clean's start.

        Returns whether a clean is in progress.
        """
        status = self.coordinator.properties_api.status
        activity = self._activity
        was_active, unconfirmed = activity.was_active, activity.unconfirmed
        left_over = activity.left_over
        active = activity.observe(status, now)
        state = status_fields(status, active, activity.unconfirmed)["state"]
        short = short_id(self.duid)
        kind, detail = activity.start_change or ("", "")
        if (line := _START_LINES.get(kind)) is not None:
            _LOGGER.debug(line, short, detail)
        if activity.unconfirmed and not was_active:
            if kind != "begun":
                _LOGGER.debug("Clean of %s seen from the state: %s", short, state)
        elif unconfirmed and not activity.unconfirmed:
            if active:
                _LOGGER.debug("Clean of %s confirmed by core", short)
            elif kind != "dropped":  # logged with what it restores
                _LOGGER.debug(
                    "Clean of %s seen from the state dropped unconfirmed: %s",
                    short,
                    state,
                )
        if activity.left_over and not left_over:
            _LOGGER.debug(
                "State of %s still reads %s after the clean; no new clean from it",
                short,
                state,
            )
        return active

    def _read_room_names(self) -> dict[int, str]:
        """Read room names from the source, logging on change or error."""
        try:
            rooms = self.source.room_names()
        except Exception as err:
            err_name = type(err).__name__
            if err_name != self._rooms_error:
                self._rooms_error = err_name
                _LOGGER.debug(
                    "Room names of %s unavailable: %s", short_id(self.duid), err_name
                )
            return self.live.rooms
        self._rooms_error = None
        if rooms != self.live.rooms:
            _LOGGER.debug("Room names of %s: %d", short_id(self.duid), len(rooms))
        return rooms

    def record_rooms(self, record_id: int, record: CleanRecordDetail) -> dict[int, str]:
        """Return the room names of the map a record was made on, if known.

        Never those of the current map instead: the clean may be of another one.
        """
        if record.map_flag is None:
            return {}
        try:
            return self.source.rooms_of_map(record.map_flag)
        except Exception as err:
            _LOGGER.debug(
                "Room names for record %s of %s unavailable: %s",
                record_id,
                short_id(self.duid),
                type(err).__name__,
            )
            return {}

    def record_live_steps(
        self, record_id: int, record: CleanRecordDetail
    ) -> list[CleanTimelineEvent] | None:
        """Return the live steps if they are those of a record; log the answer.

        For the clean that just ended, whose past timeline is not read while the
        dock works. ``None`` if the live timeline in memory is not of this clean.
        Nothing is stored.
        """
        timeline = self.live.timeline
        # The id of a record is the time its clean began.
        begin = record.begin or record_id
        if reason := self._activity.not_the_steps_of(timeline, begin):
            _LOGGER.debug(
                "Live steps not served for record %s of %s: %s",
                record_id,
                short_id(self.duid),
                reason,
            )
            return None
        _LOGGER.debug(
            "Record %s of %s served with the live steps: %d events",
            record_id,
            short_id(self.duid),
            len(timeline.events),
        )
        return timeline.events

    def _map_entity(  # noqa: PLR0911 - one return per reason
        self, map_flag: int | None
    ) -> tuple[str | None, str | None]:
        """Find core's image entity of a map.

        Returns ``(entity_id, None)`` or ``(None, reason)``. Core names the
        entity by the map's name (``<duid slug>_map_<name>``), so the entity
        found that way is confirmed by the ``map_flag`` that core's own
        entity object holds: a map renamed, or two maps of one name, must never
        give the picture of another floor. It only reads, and the source has no
        ``hass``, which is why the lookup lives here. The ``unique_id`` scheme is
        core's: this is the one place to change if core moves to the map flag.
        Raises if something cannot be read.
        """
        if type(map_flag) is not int or map_flag < 0 or map_flag == NO_MAP:
            return None, "no map"
        name = self.source.map_name(map_flag)
        if name is None:
            return None, "unknown map"
        slug = getattr(self.coordinator, "duid_slug", None)
        if not isinstance(slug, str) or not slug:
            return None, "no duid slug"
        registry = er.async_get(self.hass)
        entity_id = registry.async_get_entity_id(
            "image", ROBOROCK_DOMAIN, f"{slug}_map_{name}"
        )
        if entity_id is None:
            return None, "not registered"
        if registry.entities[entity_id].disabled:
            return None, "disabled"
        # A user may have several Roborock entries: look in all image platforms.
        entity = next(
            (
                platform.entities[entity_id]
                for platform in async_get_platforms(self.hass, ROBOROCK_DOMAIN)
                if platform.domain == "image" and entity_id in platform.entities
            ),
            None,
        )
        if entity is None:
            return None, "not loaded"
        if getattr(entity, "map_flag", None) != map_flag:
            return None, "other map"
        return entity_id, None

    def _follow_map_flag(self) -> _MapOfNow:
        """Return which map counts now; once per core update, for all that shows it.

        On patrol the robot does not tell which map it is on: then, and after it until
        the robot tells a map, at most ``PATROL_MAP_SECONDS``, it is the last one it
        told, for its picture and its drawing only. Everything else (the rooms, the
        obstacles, the controls) goes on seeing no current map.
        """
        try:
            flag = self.source.current_map_flag()
            now = time.monotonic()
            if is_on_patrol(self.coordinator.properties_api.status):
                self._patrol_seen = now
            elif flag is not None:
                self._patrol_seen = None
        except Exception as err:
            return _MapOfNow(error=type(err).__name__)
        if flag is not None:
            self._last_map_flag = flag
            return _MapOfNow(flag)
        seen = self._patrol_seen
        if seen is not None and now - seen < PATROL_MAP_SECONDS:
            return _MapOfNow(self._last_map_flag, kept=True)
        return _MapOfNow()

    def _read_map_entity(self, of_now: _MapOfNow) -> str | None:
        """Read the entity of the map that counts now, logging on change or error.

        A failure gives None: a map is never guessed, and it must not stop the
        status update. ``_map_before_patrol`` says that it is that of a map which is
        only kept from before a patrol.
        """
        short = short_id(self.duid)
        self._map_before_patrol = False
        err_name = of_now.error
        entity_id: str | None = None
        reason: str | None = None
        if err_name is None:
            try:
                entity_id, reason = self._map_entity(of_now.flag)
            except Exception as err:
                err_name = type(err).__name__
        if err_name is not None:
            if err_name != self._map_entity_logged:
                self._map_entity_logged = err_name
                _LOGGER.debug("Map entity of %s unavailable: %s", short, err_name)
            return None
        if entity_id is not None:
            reason = "found"
            if of_now.kept:
                reason += ", the map from before the patrol"
            self._map_before_patrol = of_now.kept
        if (entity_id, reason) != self._map_entity_logged:
            self._map_entity_logged = (entity_id, reason)
            _LOGGER.debug("Map entity of %s: %s", short, reason)
        return entity_id

    def _read_obstacles(self, of_now: _MapOfNow) -> tuple[MapObstacles | None, bool]:
        """Read the obstacles of the current map, and whether that went; logs on change.

        Also without core's entity of the map, as the card draws them on its own
        drawing too; never on a map that is only kept from before a patrol. A failure
        keeps the old ones, but never those of another map; their places are fractions
        of the picture of then, which this update may have made larger.
        """
        flag = None if of_now.kept else of_now.flag
        found: MapObstacles | None = None
        if flag is None:
            note = "none, no current map"
        else:
            try:
                found = self.source.map_obstacles()
            except MapRotated:
                note = "none, rotated map"
            except Exception as err:
                self._log_obstacles(f"unavailable: {type(err).__name__}")
                known_of, known = self._obstacles
                return known if known_of == flag else None, False
            else:
                if found is None:
                    note = "none, no map data"
                else:
                    photos = sum(item.uid is not None for item in found.obstacles)
                    skipped = found.skipped
                    note = (
                        f"{len(found.obstacles)}, {photos} with a photo, left out: "
                        f"{skipped.ignored} ignored, {skipped.near_dock} near the "
                        f"dock (within {skipped.dock_radius}), "
                        f"{skipped.outside} outside the picture, "
                        f"{skipped.duplicate} duplicate"
                    )
        self._obstacles = (flag, found)
        self._log_obstacles(note)
        return found, True

    def _log_obstacles(self, note: str) -> None:
        if note != self._obstacles_logged:
            self._obstacles_logged = note
            _LOGGER.debug("Obstacles of %s: %s", short_id(self.duid), note)

    @property
    def map_rooms(self) -> MapRooms | None:
        """The rooms of the current map as of the last update, if there are any."""
        return self._map_rooms

    def _read_map_rooms(self) -> MapRooms | None:
        """Read the rooms of the current map, logging on change.

        Sends nothing: it reads the bytes core already holds, and only again
        when the map flag or the current map's bytes (by identity) is another one.
        ``None`` for a
        rotated map, without bytes or when they cannot be read.
        """
        found: MapRooms | None = None
        try:
            # The library builds a new content wrapper on every refresh but keeps
            # the bytes object while the map stays the same, so the bytes decide.
            raw = self.source.map_rooms_origin()[1]
            key = (self.source.current_map_flag(), raw)
            seen = self._map_rooms_key
            if seen is not None and seen[0] == key[0] and seen[1] is key[1]:
                return self._map_rooms
            found = self.source.map_rooms()
        except MapRotated:
            why = "rotated map"
        except MapRoomsError as err:
            why = err.reason
        except Exception as err:
            why = f"unavailable: {type(err).__name__}"
            self._map_rooms, self._map_rooms_key = None, None
            self._selected_rooms, self._floors = frozenset(), {}
            self._log_map_rooms(f"none ({why})")
            self._read_map_limits(None, None, why)
            return None
        else:
            why = "no map bytes"
        self._map_rooms, self._map_rooms_key = found, key
        self._selected_rooms, self._floors = frozenset(), {}
        if found is not None and isinstance(raw, bytes):
            # The task's rooms and the floors come from the very bytes of the grid, so
            # they belong to its map.
            self._floors = read_floors(raw)
            try:
                self._selected_rooms = read_selected_rooms(raw)
            except MapRoomsError:
                self._selected_rooms = None
        self._log_map_rooms(f"version {found.version}" if found else f"none ({why})")
        self._read_map_limits(raw, found, why)
        return found

    def _read_map_limits(
        self, raw: object, map_rooms: MapRooms | None, why: str
    ) -> None:
        """Read the no-go zones, the no-mop zones and the walls of the current map.

        From the very bytes of its rooms, whose frame places them; ``why`` there are
        no rooms. What cannot be read is not known, each kind on its own, and changes
        nothing of the rooms.
        """
        found: MapLimits | None = None
        if map_rooms is not None and isinstance(raw, bytes):
            try:
                found = read_map_limits(raw, map_rooms.frame)
            except MapRoomsError as err:
                why = err.reason
        self._map_limits = found
        if found is None:
            note = f"not known ({why})"
        else:
            note = ", ".join(
                f"{kind} not known" if shapes is None else f"{len(shapes)} {kind}"
                for kind, shapes in (
                    ("no-go zones", found.no_go),
                    ("no-mop zones", found.no_mop),
                    ("walls", found.walls),
                )
            )
            if found.unknown:
                note += f" ({', '.join(found.unknown)})"
        if note != self._map_limits_logged:
            self._map_limits_logged = note
            _LOGGER.debug("Map limits of %s: %s", short_id(self.duid), note)

    @property
    def map_view(self) -> MapView:
        """The whole map and what goes on it, all of one of core's updates."""
        return self._map_view

    def map_drawing(self) -> MapDrawing | MapDrawingNone:
        """The whole map for the card to draw, as of core's last update."""
        return self._map_view.drawing

    def _read_map(self) -> dict[str, Any]:
        """Read all of the map that a core update may change: fields of ``LiveClean``.

        Sends nothing. The view for the command ``map_drawing`` is replaced at the end,
        in one go: a failure before it leaves the whole old one, and one after it, in
        the rest of the update, the whole new one.
        """
        of_now = self._follow_map_flag()
        map_entity = self._read_map_entity(of_now)
        obstacles, are_new = self._read_obstacles(of_now)
        map_rooms = self._read_map_rooms()
        task_rooms = self._task_rooms(map_rooms)
        # Kept ones are of an earlier picture, so not of this drawing.
        pins = obstacles if are_new else None
        self._read_map_view(of_now, map_rooms, pins, task_rooms)
        return {
            "map_entity": map_entity,
            "map_before_patrol": self._map_before_patrol,
            "obstacles": obstacles,
            "map_rooms_version": map_rooms.version if map_rooms else None,
            "task_rooms": task_rooms,
            "map_limits": self._map_limits,
            "map_drawing": self._map_view.drawn,
        }

    def _read_map_view(
        self,
        of_now: _MapOfNow,
        rooms: MapRooms | None,
        obstacles: MapObstacles | None,
        task_rooms: tuple[int, ...] | None,
    ) -> None:
        """Replace the view of the map, logging on change.

        The same drawing stays the same object, so that what is packed of it is packed
        once, also when something else of the view changes. A failure to read it gives
        none and is tried again.
        """
        found = self._find_map_drawing(of_now)
        old = self._map_view.drawing
        if isinstance(found, MapDrawingNone):
            view = MapView(found)
        else:
            if isinstance(old, MapDrawing) and old.version == found.version:
                found = old
            view = (
                MapView(found, held=True)
                if of_now.kept
                else MapView.of(found, rooms, obstacles, task_rooms, self._map_job())
            )
        self._map_view = view
        note = self._map_view_note(view)
        if note != self._map_view_logged:
            self._map_view_logged = note
            _LOGGER.debug("map drawing of %s: %s", short_id(self.duid), note)

    def _map_job(self) -> MapJob | None:
        """Return the job whose zones or target the map has, by core's status.

        They stay in the bytes after it. A clean of zones counts also while it is paused
        or the robot recharges during it, as in ``_task_rooms``.
        """
        status = self.coordinator.properties_api.status
        in_cleaning = read_attr(status, "in_cleaning")
        if in_cleaning == RoborockInCleaning.zone_clean_not_complete:
            return "zones"
        if read_attr(status, "state") == RoborockStateCode.going_to_target:
            return "target"
        return None

    def _find_map_drawing(self, of_now: _MapOfNow) -> MapDrawing | MapDrawingNone:
        """Return the drawing of the map that counts now; see ``_read_map_view``.

        The bytes of a map are read once, as those of its rooms. Of a map that is only
        kept from before a patrol it is the last drawing, held.
        """
        if of_now.error is not None:
            return MapDrawingNone("unreadable", of_now.error)
        if of_now.flag is None:
            return MapDrawingNone("no_map")
        told = self._told_drawing
        if told is not None and told[0] != of_now.flag:
            told = None
        if of_now.kept:
            if told is None:
                return MapDrawingNone("no_map")
            return told[2].held() if isinstance(told[2], MapDrawing) else told[2]
        return self._find_told_drawing(of_now.flag, told)

    def _find_told_drawing(
        self,
        flag: int,
        told: tuple[int, object | None, MapDrawing | MapDrawingNone] | None,
    ) -> MapDrawing | MapDrawingNone:
        """Return the drawing of the current map; ``told`` is the last read of it."""
        raw: object | None = None
        found: MapDrawing | MapDrawingNone
        try:
            raw = self.source.map_rooms_origin()[1]
            if told is not None and told[1] is raw:
                return told[2]
            drawing = self.source.map_drawing()
            if drawing is None:
                # Core holds no bytes of it, maybe only for now: the drawing read before
                # is still that of this map, for a patrol.
                return MapDrawingNone("no_map")
            found = drawing
        except MapRotated:
            found = MapDrawingNone("rotated")
        except MapRoomsError as err:
            found = MapDrawingNone(
                "no_grid" if err.reason == "no grid" else "unreadable"
            )
        except Exception as err:
            return MapDrawingNone("unreadable", type(err).__name__)
        self._told_drawing = (flag, raw, found)
        return found

    @staticmethod
    def _map_view_note(view: MapView) -> str:
        """Return what the log says of a view: counts and reasons, never a place."""
        found = view.drawing
        if isinstance(found, MapDrawingNone):
            error = "" if found.error is None else f": {found.error}"
            return f"none ({found.reason}{error})"
        points = "no" if found.route is None else len(found.route)
        note = f"version {view.version}, {found.room_count} rooms, {points} points"
        if view.held:
            return f"{note}, held from before the patrol"
        if view.task_zones is not None:
            note += f", {len(view.task_zones)} zones of the clean"
        if view.target is not None:
            note += ", on the way to a place"
        if missing := found.missing_blocks:
            note += f", blocks missing {' '.join(map(str, missing))}"
        for problem in found.odd_blocks:
            note += f", block {problem.type}: {problem.reason}"
        if unknown := found.unknown_cells:
            cells = " ".join(f"{kind}x{count}" for kind, count in unknown.items())
            note += f", unknown cells kind {cells}"
        return note

    def _known_maps(self) -> list[KnownMap]:
        """The maps core knows, the current one first and with its cells."""
        source, grid = self.source, self._map_rooms
        current = source.current_map_flag()
        flags = sorted(source.known_map_flags(), key=lambda flag: flag != current)
        return [
            KnownMap(
                map=flag,
                name=source.map_name(flag) or f"Map {flag}",
                current=flag == current,
                rooms=source.rooms_of_map(flag),
                cells=(
                    cells_by_room(grid)
                    if grid is not None and flag == current == grid.map
                    else None
                ),
            )
            for flag in flags
        ]

    def statistics(self) -> StatisticsView:
        """Work the figures of all the kept rows out anew; sends nothing.

        The days are those of Home Assistant's time zone. Raises when core's maps
        cannot be read.
        """
        rows = self.clean_rows
        view = statistics_view(
            rows.rows(),
            self._known_maps(),
            dt_util.get_default_time_zone(),
            dt_util.now().date(),
            readable=rows.readable,
        )
        _LOGGER.debug(
            "Statistics of %s: worked out of %d rows, %d weeks, %d months",
            short_id(self.duid),
            rows.count,
            len(view.weeks),
            len(view.months),
        )
        return view

    def room_advice(self, features: ControlFeatures) -> Advice | None:
        """Work out settings to suggest for each room of the current map.

        Out of what is in memory: the held cleans, the kept rows, core's map and the
        settings of the rooms as last read; sends nothing. ``None`` when the rooms or
        their settings are not known for the map of now, and while a clean is open.
        """
        short = short_id(self.duid)
        grid, kept = self._map_rooms, self.room_settings_answer().kept
        status = self.coordinator.properties_api.status
        if grid is None or self.source.current_map_flag() != grid.map:
            reason = "no rooms of the current map"
        elif kept is None:
            reason = self._room_settings.withheld() or "no settings read for its rooms"
        elif is_clean_open(status) or is_cleaning(status):
            reason = "a clean is open"
        else:
            cells = cells_by_room(grid)
            zone, today = dt_util.get_default_time_zone(), dt_util.now().date()
            past = room_past(
                cleans_of(self.clean_rows.rows()), grid.map, cells, zone, today
            )
            given = AdviceInput(
                rooms=cells,
                floors=self._floors,
                cleans=self._past_cleans(grid.map),
                since=past.since,
                visit_days=past.days,
                ever_days=past.ever,
                untold_days=past.untold,
                zone=zone,
                today=today,
                own={
                    segment_of(entry): values_of(entry, features.clean_modes)
                    for entry in kept.value
                },
                features=features.clean_modes,
                keeps_passes=features.is_custom_clean_mode_count_supported,
            )
            advice = room_advice(given)
            used = Counter(
                item.code for room in advice.rooms for item in room.goals["usual"][1]
            )
            _LOGGER.debug(
                "Room advice of %s: %d rooms, %d cleans, %d usual settings, reasons %s",
                short,
                len(advice.rooms),
                len(given.cleans),
                len(advice.usual),
                ", ".join(f"{code} {count}" for code, count in sorted(used.items()))
                or "none",
            )
            return advice
        _LOGGER.debug("Room advice of %s: none (%s)", short, reason)
        return None

    def _past_cleans(self, map_flag: int) -> list[PastClean]:
        """The held cleans of rooms or the whole home of a map, read for good.

        What the rule needs of one is worked out once and kept by its record's id: a
        final record and its timeline do not change.
        """
        found = []
        for entry in self.history.entries():
            record = entry.record
            if (
                entry.is_patrol
                or record.clean_type is RoborockCleanType.draw_zone
                or record.map_flag != map_flag
                or not has_day(record.begin)
                or not self.history.is_final(entry.record_id)
            ):
                continue
            clean = self._advice_cleans.get(entry.record_id)
            if clean is None:
                timeline = self.history.timeline(entry.record_id)
                if timeline is None:
                    continue
                clean = past_clean(record, timeline)
                self._advice_cleans[entry.record_id] = clean
            found.append(clean)
        return found

    @callback
    def _drop_advice_cleans(self) -> None:
        """Forget what was kept of records that the history dropped."""
        for record_id in list(self._advice_cleans):
            if self.history.get(record_id) is None:
                del self._advice_cleans[record_id]

    def _task_rooms(self, map_rooms: MapRooms | None) -> tuple[int, ...] | None:
        """Return the rooms of the room clean that runs, on the current map's grid.

        Block 11 of the bytes the grid came from, only while core's status says
        a room clean runs (``in_cleaning`` 3, also paused or recharging during
        it): a set, given sorted, without the rooms the grid lacks. ``None``
        otherwise, also for none of the grid's rooms. Sends nothing.
        """
        in_cleaning = read_attr(self.coordinator.properties_api.status, "in_cleaning")
        selected = self._selected_rooms
        rooms: tuple[int, ...] | None = None
        if in_cleaning != RoborockInCleaning.segment_clean_not_complete:
            note = f"none (in_cleaning {getattr(in_cleaning, 'name', in_cleaning)})"
        elif map_rooms is None:
            note = "none (no rooms of the map)"
        elif selected is None:
            note = "none (block 11 unreadable)"
        else:
            grid = {label.id for label in map_rooms.labels}
            rooms = tuple(sorted(selected & grid)) or None
            note = f"{len(rooms or ())} of {len(selected)} in block 11"
        if note != self._task_rooms_logged:
            self._task_rooms_logged = note
            _LOGGER.debug("Task rooms of %s: %s", short_id(self.duid), note)
        return rooms

    def _log_map_rooms(self, note: str) -> None:
        if note != self._map_rooms_logged:
            self._map_rooms_logged = note
            _LOGGER.debug("map_rooms of %s: %s", short_id(self.duid), note)

    def record_map_entity(
        self, record_id: int, record: CleanRecordDetail
    ) -> str | None:
        """Return the entity of the map a record was made on, if there is one.

        Never the entity of the current map instead: the clean may be of another.
        """
        if record.map_flag is None:
            return None
        try:
            entity_id, reason = self._map_entity(record.map_flag)
        except Exception as err:
            entity_id, reason = None, type(err).__name__
        # A record of no map (a flag that means none) is nothing to explain.
        if entity_id is None and reason != "no map":
            _LOGGER.debug(
                "Map entity for record %s of %s unavailable: %s",
                record_id,
                short_id(self.duid),
                reason,
            )
        return entity_id

    def add_live_listener(self, listener: LiveListener) -> Callable[[], None]:
        """Call ``listener(live, new_events)`` after each live refresh.

        A status change alone also notifies, with no new events.

        Returns a function that removes the listener again.
        """
        self._listeners.append(listener)

        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    @property
    def core_available(self) -> bool:
        """Whether the vacuum is available in Home Assistant.

        Core's own entities of the vacuum are available exactly when its
        coordinator's last update succeeded; ours follow the same flag, and no
        live read starts without it. Only a failure counts, as for the other
        gates: an odd value never holds back what the history still reads.
        """
        return read_attr(self.coordinator, "last_update_success") is not False

    @property
    def entities_available(self) -> bool:
        """Whether the vacuum's entities are available.

        That is ``core_available`` as last seen: when the manager was made, at
        its start and on each core update. Core's entities write their state
        only when the coordinator calls its listeners, and so do the
        availability hooks. The flag can change without such a call (a failed
        refresh that overlapped a device push), so the entities follow what was
        seen: every state they write agrees with the last one written, and a
        record held during an outage is always fired by the change that ends it.
        """
        return self._was_available

    def add_availability_listener(
        self, listener: Callable[[bool], None]
    ) -> Callable[[], None]:
        """Call ``listener(available)`` when ``core_available`` changes.

        Only on a change, seen on a core update. Returns a function that removes
        the listener again.
        """
        self._availability_listeners.append(listener)

        def remove() -> None:
            if listener in self._availability_listeners:
                self._availability_listeners.remove(listener)

        return remove

    def _log_availability(self, available: bool) -> None:
        if available:
            _LOGGER.debug(
                "Vacuum %s available again: entities available, live reads resumed",
                short_id(self.duid),
            )
        else:
            _LOGGER.debug(
                "Vacuum %s unavailable: entities unavailable, live reads paused",
                short_id(self.duid),
            )

    def _follow_availability(self) -> None:
        """Tell the entities of a change of ``core_available``, if any."""
        available = self.core_available
        if available == self._was_available:
            return
        self._was_available = available
        self._log_availability(available)
        if not available:
            self._read_failed = False
            self._abandon_live_read()
            self._lose_device_reads()
            self._lose_schedule_reads()
        for listener in tuple(self._availability_listeners):
            try:
                listener(available)
            except Exception:
                _LOGGER.exception("An availability listener failed")

    async def async_start(self) -> None:
        """Load the history, then subscribe to core's updates.

        The timeline baseline of a running clean is taken in the background. The
        coordinator calls its listeners after every poll and for every device
        push; the status trait itself only reports pushes.
        """
        if self._stopped:
            return
        await self.history.async_load()
        if self._stopped:
            return
        await self._async_load_map_stores()
        if self._stopped:
            return
        await self._async_prune_past_maps()
        if self._stopped:
            return
        if not self._photos_loaded:
            await self.photos.store.async_load()
            if self._stopped:
                return
        await self.photos.async_expire(unix_now())
        if self._stopped:
            return
        # Taken before the first update, so that it is no change; logged only
        # when the vacuum starts unavailable.
        self._was_available = self.core_available
        if not self._was_available:
            self._log_availability(False)
        self._unsubscribe_updates = self.coordinator.async_add_listener(self._on_update)
        self._unsubscribe_map_saves = self.source.watch_map_saves(self._note_map_save)
        supports_live = self.source.supports_live
        rooms = self._read_room_names()
        map_fields = self._read_map()
        self._observe_clean(time.monotonic())
        if self._activity.unconfirmed:
            # The robot may still answer with the timeline of the previous clean.
            self._activity.start_clean(self._handled.seen)
        self.live = replace(
            self.live,
            **self._status_fields(),
            supports_live=supports_live,
            rooms=rooms,
            **map_fields,
            dock_tray=self._dock_tray(),
            control_features=self._control_features(),
            device_settings=self._device_rows(),
            dock_actions=self._dock_actions(),
            schedules=self._schedule_view(),
            notes=self._notes(),
        )
        # Sends nothing: what core's status says about the photos is known before
        # the first update, so no question goes and the tab is right after a reload.
        self.photos.observe_core_status()
        _LOGGER.debug("Manager for %s started", short_id(self.duid))
        self._rows_started = True
        self._request_rows_sync()
        if self.live.active:
            self._handled.baseline_pending = True
            self._schedule()

    @callback
    def _request_rows_sync(self) -> None:
        """Bring the rows up to date in the background; never raises.

        One sync runs at a time: a request while it runs makes it run once more
        when it ends. A kept map reaches it through the history's change
        listeners (the store tells the history), a record turning final through
        its final listeners. A task that cannot be started is
        logged by its error type and left for the next request.
        """
        if self._stopped or not self._rows_started:
            return
        if self._rows_running:
            self._rows_again = True
            return
        self._rows_running = True
        run = self._run_rows_sync()
        try:
            task = self.entry.async_create_background_task(
                self.hass, run, f"{DOMAIN} clean rows {self._rows_name}"
            )
        except Exception as err:
            run.close()
            self._rows_running = False
            _LOGGER.debug(
                "Clean rows %s: sync not started: %s",
                self._rows_name,
                type(err).__name__,
            )
            return
        self._rows_task = task
        task.add_done_callback(self._rows_done)

    async def _run_rows_sync(self) -> None:
        """Sync the rows, again for each request that came while it ran."""
        try:
            while True:
                self._rows_again = False
                await self._async_sync_rows()
                if self._stopped or not self._rows_again:
                    return
        finally:
            self._rows_running = False

    def _rows_done(self, task: asyncio.Task[None]) -> None:
        # The task may end before it is stored (it is started eagerly), or never
        # start (cancelled): either way nothing runs any more.
        if self._rows_task is task:
            self._rows_task = None
            self._rows_running = False

    async def _async_sync_rows(self) -> None:
        """Build the rows of the final records from what is held; never raises.

        Sends nothing to the robot. The rows are built and stored first, from
        one look at the history with no wait in between, so that a record the
        history drops while a layer file is read still gets its row; the cells
        of the layer files are filled in after. A layer file is read at most
        once per record in a run, only for a record whose row is kept. A record
        whose row or layer file fails is skipped and the others go on; the
        skipped records are logged by the errors' types when they change. Any
        other failure ends the sync, logged by its type. The history's own
        length and the option to keep maps do not matter: rows of records that
        left the history stay in the store. The listeners of the store are told once,
        at the end, when any row changed.
        """
        rows = self.clean_rows
        if not rows.readable:
            if not self._rows_unreadable_logged:
                self._rows_unreadable_logged = True
                _LOGGER.debug(
                    "Clean rows %s: file not readable, not written", self._rows_name
                )
            return
        skipped: dict[int, str] = {}
        built: list[CleanRow] = []
        try:
            final = [
                entry.record_id
                for entry in self.history.entries()
                if self.history.is_final(entry.record_id)
            ]
        except Exception as err:
            _LOGGER.debug(
                "Clean rows %s: sync stopped: %s", self._rows_name, type(err).__name__
            )
            return
        for record_id in final:
            try:
                record = self.history.get(record_id)
                if record is None:
                    continue
                built.append(
                    build_row(
                        record_id,
                        record,
                        self.history.timeline(record_id),
                        # A patrol cleans nothing: its map gives no figures.
                        None
                        if self.history.is_patrol(record_id)
                        else self.past_maps.get(record_id),
                        None,
                    )
                )
            except Exception as err:
                skipped[record_id] = type(err).__name__
        added = filled = 0
        try:
            added, filled = rows.upsert(built)
            for record_id in final:
                # A record without a kept row (its row failed) is not marked
                # done: its cells are filled in once it has one.
                if (
                    record_id in self._rows_layers_done
                    or rows.get(record_id) is None
                    or self.history.is_patrol(record_id)
                    or not self.layers.has(record_id)
                ):
                    continue
                self._rows_layers_done.add(record_id)
                cells = await self._async_layer_row(record_id, skipped)
                if cells is not None:
                    filled += rows.upsert([cells])[1]
        except Exception as err:
            _LOGGER.debug(
                "Clean rows %s: sync stopped: %s", self._rows_name, type(err).__name__
            )
        else:
            self._log_rows_skipped(skipped)
        if added or filled:
            _LOGGER.debug(
                "Clean rows %s: %d added, %d filled in, %d now",
                self._rows_name,
                added,
                filled,
                rows.count,
            )
            rows.notify()

    async def _async_layer_row(
        self, record_id: int, skipped: dict[int, str]
    ) -> CleanRow | None:
        """Return the row with the cells of a record's layer file, if any.

        A failure is noted in ``skipped``. Only a row that is kept is filled in,
        also when its record left the history while the file was read.
        """
        try:
            layers = await self.layers.async_read(record_id)
            if layers is None or self.clean_rows.get(record_id) is None:
                return None
            return layer_row(record_id, layers)
        except Exception as err:
            skipped[record_id] = type(err).__name__
            return None

    def _log_rows_skipped(self, skipped: dict[int, str]) -> None:
        """Say which kinds of failure skipped records, when the records change."""
        ids = frozenset(skipped)
        if ids == self._rows_skipped:
            return
        self._rows_skipped = ids
        if not ids:
            return
        _LOGGER.debug(
            "Clean rows %s: %d %s skipped: %s",
            self._rows_name,
            len(ids),
            "record" if len(ids) == 1 else "records",
            ", ".join(sorted(set(skipped.values()))),
        )

    async def _async_load_map_stores(self) -> None:
        """Load the past map, layer and rows stores; a stop ends it.

        The setup gives the first two when it has loaded them.
        """
        stores: tuple[tuple[bool, PastMapStore | LayerStore], ...] = (
            (self._past_maps_loaded, self.past_maps),
            (self._layers_loaded, self.layers),
        )
        for loaded, store in stores:
            if not loaded:
                await store.async_load()
                if self._stopped:
                    return
        if not self._stopped:
            await self.clean_rows.async_load()

    async def _async_prune_past_maps(self) -> None:
        """Keep the maps and layers of the records the history holds, and no other.

        Only for a history and a map index that were both read whole: a doubt
        about either never deletes a map or a layer file. A history without any
        record is a doubt too (a file Home Assistant moved aside reads as none).
        """
        short = short_id(self.duid)
        if not self.history.readable:
            _LOGGER.debug(
                "Past maps of %s left as they are: the history is not readable", short
            )
        elif not self.past_maps.readable:
            _LOGGER.debug(
                "Past maps of %s left as they are: the map index is not readable",
                short,
            )
        elif keep := {entry.record_id for entry in self.history.entries()}:
            await self.past_maps.async_prune(keep)
            await self.layers.async_prune(keep)
        elif self.past_maps.count:
            # Home Assistant moves an unreadable history aside, which reads as
            # no history at all: that must not delete every map.
            _LOGGER.debug(
                "Past maps of %s left as they are: the history holds no records "
                "(%d maps)",
                short,
                self.past_maps.count,
            )

    def _core_status_is_newest(self) -> None:
        """After a successful core update its status is the newest source.

        The values of our own answer give way to it, for a control and on the
        card (where a plain water level of a slider model does not count); the
        sequence and the time of the last read stay. New data also ends the time in
        which our own hours of do not disturb count.
        """
        if self.coordinator.last_update_success:
            if self._core_data_new:
                self._dnd_held = None
            self._status_values = None
            self._take_shown_codes(
                cleaning_values(self.coordinator.properties_api.status),
                "core's status",
            )

    @callback
    def _on_update(self) -> None:
        """Track the status after a core update (runs on the event loop)."""
        if self._stopped:
            return
        data = read_attr(self.coordinator, "data")
        self._core_data, self._core_data_new = data, data is not self._core_data
        self._core_status_is_newest()
        self._room_settings.forget_withheld()
        self._follow_device_values()
        self._follow_camera_status()
        # Here too, so that nothing that fails below hides the end of a wash.
        self._follow_dock_task()
        self._follow_dock_watch()
        self._history_sent = False
        self._photo_sent = False
        self._photo_unanswered = False
        self._photo_failed = False
        try:
            # First, so that nothing that fails below keeps it from the entities.
            self._follow_availability()
            # What may fail is read before the activity moves on.
            source_fields: dict[str, Any] = {
                "supports_live": self.source.supports_live,
                "rooms": self._read_room_names(),
                **self._read_map(),
                "dock_tray": self._dock_tray(),
                "control_features": self._control_features(),
                "dock_actions": self._dock_actions(),
                "notes": self._notes(),
            }
            now = time.monotonic()
            activity = self._activity
            active = self._follow_clean(now)
            # The settings and the schedules only now: a clean that began or ended
            # decides what of them is blocked, and whether a next clean is told.
            fields = {
                **self._status_fields(),
                **source_fields,
                "device_settings": self._device_rows(),
                "schedules": self._schedule_view(),
            }
            if not active and not activity.in_tail:
                self._forget_yielded()
            if not activity.in_tail:
                self._disarm_dock_map("the dock tail ended")
            self._observe_dock(now)
            self._observe_state(fields["state"], active or activity.in_tail)
            self._observe_dock_done(fields["state"], active)
            changed = any(
                getattr(self.live, key) != value for key, value in fields.items()
            )
            self.live = replace(self.live, **fields)
            if changed:
                self._notify(())
            self._follow_action_read(now)
            self._schedule()
            # After a live read that is due, before photos and the history:
            # core's refresh when the dock is done, then the map refresh.
            self._schedule_core_refresh()
            self._schedule_dock_map()
            self.history.async_observe()
            # A new map from the robot may end a pause of the photo requests; the
            # status says whether the robot takes photos (no request).
            self._observe_photos()
            # Photos before the history: the robot serves only those of its
            # newest clean, while records stay readable.
            try:
                self._schedule_photos()
            except Exception as err:  # the history and the maps go on
                self._photo_failed = True
                _LOGGER.debug(
                    "Obstacle photo request of %s after a core update skipped: %s",
                    short_id(self.duid),
                    type(err).__name__,
                )
            self._schedule_history()
            self._schedule_past_maps()
            self._start_expire()
        except Exception as err:  # never raise into core
            _LOGGER.debug(
                "Status update of %s ignored: %s",
                short_id(self.duid),
                type(err).__name__,
            )

    def _later(self, seconds: float, action: Callable[[], None]) -> CALLBACK_TYPE:
        """Run an action once after so many seconds, also after a stop of this vacuum.

        Only for what ends by itself and touches nothing of the vacuum.
        """

        @callback
        def run(_now: datetime) -> None:
            action()

        job = HassJob(run, f"{DOMAIN} later", cancel_on_shutdown=True)
        return async_call_later(self.hass, seconds, job)

    def _observe_photos(self) -> None:
        """Let the photos look at a core update; sends nothing."""
        self.patrol_photos.drop_old()
        self.photos.observe_core_map()
        self.photos.observe_core_status()

    def _follow_clean(self, now: float) -> bool:
        """Let a core update begin, end or drop a clean, or follow its tail.

        Returns whether a clean is in progress.
        """
        activity = self._activity
        was_active = activity.was_active
        active = self._observe_clean(now)
        status = self.coordinator.properties_api.status
        if active and not was_active:
            self._begin_clean()
        elif (dropped := activity.dropped_start) is not None:
            # Nothing of a clean happened: no end, no tail, no map refresh.
            self._restore_before_start(dropped)
            activity.follow_tail(status, now)
        elif was_active and not active:
            activity.end_clean(now)
            self._drop_action_read("the clean ended")
            self._forget_clean_begin()
            self._drop_core_refresh("core ended the clean")
            self._dock_map.arm()
        elif activity.in_tail:
            activity.follow_tail(status, now)
        return active

    def _begin_clean(self) -> None:
        """A new clean began (seen on a core update)."""
        # A new clean must not inherit the previous clean's events, so abandon
        # a read that would still deliver them. A history request goes on: it
        # is for a finished clean.
        self._cancel_refresh()
        seen = self._handled.seen
        self._restored = False
        self._before_begin = _BeforeClean(
            begin=self._begin_before_clean,
            seen=seen,
            timeline=self.live.timeline,
            last_event=self.live.last_event,
            room_id=self.live.room_id,
            dock_map=self._dock_map.state(),
        )
        self._activity.start_clean(seen)
        self._noted_old_timeline = False
        self._forget_clean_begin()
        self._begin_before_clean = seen[0]
        self.live = replace(
            self.live,
            timeline=CleanTimeline(None, []),
            last_event=None,
            room_id=None,
        )
        self._handled.baseline_pending = False
        self._last_interval_read = None
        self._read_failed = False
        self._state_read_pending = False
        self._drop_action_read("a new clean began")
        self._disarm_dock_map("a new clean began")
        self._drop_core_refresh("a new clean began")
        self._core_refresh_spent = False

    def note_start(self) -> None:
        """A start of ours went through: watch the robot's next state.

        The read-back that follows still shows the robot on its dock; the clean
        begins at the robot's first new state (``CleanActivity``), judged at
        core's updates. Core's updates may come while the command goes: one that
        showed the clean already leaves nothing to watch, and one that showed
        the preparation begins the clean now. Memory only: a reload forgets it.
        """
        now = time.monotonic()
        short = short_id(self.duid)
        activity = self._activity
        if not activity.start_requested(now):
            _LOGGER.debug(
                "Clean of %s: start sent by a control; the clean already shows",
                short,
            )
            self._refresh_task_views()
            return
        _LOGGER.debug(
            "Clean of %s: start sent by a control; watched from the robot's next state",
            short,
        )
        if not activity.begins_at(self.coordinator.properties_api.status):
            # It holds back the settings that wait for the end of a clean at once, and
            # no next clean is told.
            self._refresh_task_views()
            return
        try:
            # As at a core update: the begin, its fields and its read.
            self._follow_clean(now)
            self.live = replace(
                self.live,
                **self._status_fields(),
                device_settings=self._device_rows(),
                schedules=self._schedule_view(),
            )
            self._state_read_pending = True
            self._notify(())
            self._schedule()
        except Exception as err:  # a control's answer never fails on it
            _LOGGER.debug(
                "Clean of %s from our start not begun at once: %s",
                short,
                type(err).__name__,
            )
            self._refresh_task_views()

    def _refresh_task_views(self) -> None:
        """Tell the clients in one push what goes by ``task_running``, if it changed."""
        if self._stopped:
            return
        live = self.live
        rows, view = self._device_rows(), self._schedule_view()
        if (rows, view) != (live.device_settings, live.schedules):
            self.live = replace(live, device_settings=rows, schedules=view)
            self._notify(())

    @property
    def start_watched(self) -> bool:
        """Whether a start of ours is watched: core and the state do not show it yet."""
        return self._activity.start_pending(time.monotonic())

    @property
    def task_running(self) -> bool:
        """Whether a clean runs or begins, by all that is known here; no request.

        A start of ours that nothing shows yet, the clean that is followed (also over
        a pause, and one seen from the state only), and what core's status tells: any
        one of them, as core's own fields may be as old as its last poll.
        """
        return (
            self.start_watched
            or self._activity.was_active
            or tells_task(self.coordinator.properties_api.status)
        )

    def _restore_before_start(self, reason: str) -> None:
        """A clean begun from our start was dropped: show what was shown before.

        The previous clean's steps, its tail and its map refresh after the clean
        (with its own docked time) come back. The events handled stay handled:
        those of the previous steps and those of the timeline the robot began
        for the dropped start, which is no finished clean's at the next begin.
        """
        before = self._before_begin
        self._activity.restore()
        self._forget_clean_begin()
        self._begin_before_clean = before.begin
        self._handled.put_back(before.seen)
        self._restored = True
        self._restored_begin = before.timeline.begin
        self._restored_logged = False
        self._dock_map.restore(before.dock_map)
        self.live = replace(
            self.live,
            timeline=before.timeline,
            last_event=before.last_event,
            room_id=before.room_id,
        )
        _LOGGER.debug(
            "Clean of %s from our start dropped: %s; previous steps restored",
            short_id(self.duid),
            reason,
        )

    def _observe_state(self, state: str | None, watched: bool) -> None:
        """A new state of the robot during a clean or its tail makes a read due.

        ``watched`` is whether a clean runs or its tail; without either nothing
        is due. Only a change from one known state to another counts: no state
        (core has none) or ``unknown`` is not a change, nor is a battery-only
        update.
        """
        if not watched:
            self._state_read_pending = False
            return
        old = self.live.state
        if state == old or _UNKNOWN_STATE in (state, old) or None in (state, old):
            return
        self._state_read_pending = True
        self._state_read_waits = None
        _LOGGER.debug(
            "Live timeline of %s due: state %s -> %s", short_id(self.duid), old, state
        )

    def note_action(self) -> None:
        """An action of the user went: one live read follows it.

        ``ACTION_READ_DELAY_SECONDS`` later, once, past the interval and the
        spacing (``_schedule``). If no place is known after it while the clean
        runs, one more goes (``_follow_action_read``). A further action replaces
        what still waits; the end of the clean, a new one and a stop drop it. The
        one wait of a user's action, never a repeating timer. Never raises.
        """
        self._forget_action_read()
        if self._stopped or not self.source.supports_live:
            return
        wait = self._read_after_action()
        try:
            self._action_task = self.entry.async_create_background_task(
                self.hass, wait, f"{DOMAIN} read after action {short_id(self.duid)}"
            )
        except Exception as err:  # a control's answer never fails on it
            wait.close()
            self._log_action_read(f"not started: {type(err).__name__}")

    async def _read_after_action(self) -> None:
        """Wait once, then make the read due; never raises."""
        await asyncio.sleep(ACTION_READ_DELAY_SECONDS)
        self._action_task = None
        if not (self.live.active or self._activity.in_tail):
            self._log_action_read("dropped: no clean")
            return
        self._action_due = "first"
        _LOGGER.debug("Live timeline of %s due: after an action", short_id(self.duid))
        try:
            self._schedule()
        except Exception as err:  # as in a core update: log, never raise
            self._log_action_read(f"skipped: {type(err).__name__}")

    def _follow_action_read(self, now: float) -> None:
        """Make one more read due when the one after an action brought no place.

        The robot may still be on its way between two places. Judged at core's
        updates, from ``LIVE_STATE_SPACING_SECONDS`` after that read on: core's
        read-back right after the action does not use it up.
        """
        if self._action_read_at is None or self._task is not None:
            return
        if not self.live.active or self.live.room_id is not None:
            self._action_read_at = None
        elif now - self._action_read_at >= LIVE_STATE_SPACING_SECONDS:
            self._action_read_at = None
            self._action_due = "again"
            self._action_waits = None
            _LOGGER.debug(
                "Live timeline of %s due once more after an action: the place is "
                "not known",
                short_id(self.duid),
            )

    def _forget_action_read(self) -> bool:
        """End the wait and what is due after an action; whether one still was."""
        task, self._action_task = self._action_task, None
        if task is not None:
            task.cancel()
        waited = task is not None or self._action_due is not None
        self._action_due = None
        self._action_read_at = None
        self._action_waits = None
        return waited

    def _drop_action_read(self, reason: str) -> None:
        if self._forget_action_read():
            self._log_action_read(f"dropped: {reason}")

    def _log_action_read(self, what: str) -> None:
        _LOGGER.debug(
            "Live timeline of %s: the read after an action %s",
            short_id(self.duid),
            what,
        )

    def _observe_dock_done(self, state: str | None, active: bool) -> None:
        """Make core's refresh due when the dock is done while core's clean is open.

        The robot sits on its dock (charging) right after dock work (washing
        the mop, emptying the bin) while core still reports the clean: the
        robot has likely closed it already, and core's next poll would show
        that only later. Once per clean, whatever comes of it; charging after
        returning home or docking is no trigger. Judged at core's updates.
        """
        if (
            self._core_refresh_spent
            or not active
            or self._activity.unconfirmed
            or self.live.state not in _DOCK_WORK_STATES
            or state not in _ON_DOCK_STATE_NAMES
        ):
            return
        self._core_refresh_spent = True
        self._core_refresh_due = True
        self._core_refresh_waits = None
        _LOGGER.debug(
            "State refresh of %s after dock work due: %s -> %s",
            short_id(self.duid),
            self.live.state,
            state,
        )

    def _drop_core_refresh(self, reason: str) -> None:
        """Forget core's refresh when the dock is done, if it was still to come."""
        if self._core_refresh_due:
            self._core_refresh_due = False
            self._core_refresh_waits = None
            _LOGGER.debug(
                "State refresh of %s after dock work dropped: %s",
                short_id(self.duid),
                reason,
            )

    def _core_refresh_blocker(self) -> str | None:
        """Which request of this vacuum core's refresh waits for, if any.

        It abandons nothing: it waits for a control, a request of ours in
        flight and the client's refresh, and goes as that request ends (its done
        callback) or at a later update.
        """
        if self._control_pending:
            return REASON_CONTROL
        requests = (
            *(
                (_OWN_REQUEST_BUSY[kind], task)
                for kind, task in self._own_requests()
                if kind != "core refresh"
            ),
            ("history request in flight", self._history_task),
            (f"{self._photo_kind} request in flight", self._photo_task),
            ("past map request in flight", self._map_task),
        )
        return next((why for why, task in requests if task is not None), None)

    def _schedule_core_refresh(self) -> None:
        """Start core's refresh when the dock is done, if it is due; never raises.

        Called on core updates (after a live read that is due, before the map
        refresh after a clean) and as a request of ours ends.
        """
        try:
            self._start_core_refresh()
        except Exception as err:  # as in a core update: log, never raise
            self._core_refresh_due = False
            _LOGGER.debug(
                "State refresh of %s after dock work not started: %s",
                short_id(self.duid),
                type(err).__name__,
            )

    def _core_refresh_wait(self, waits: str) -> None:
        if waits != self._core_refresh_waits:
            self._core_refresh_waits = waits
            _LOGGER.debug(
                "State refresh of %s after dock work waits (%s)",
                short_id(self.duid),
                waits,
            )

    def _start_core_refresh(self) -> None:
        if (
            not self._core_refresh_due
            or self._stopped
            or self._core_refresh_task is not None
        ):
            return
        if (waits := self._core_refresh_blocker()) is not None:
            self._core_refresh_wait(waits)
            return
        if (block := self._state_refresh_block()) is not None:
            reason, why = block
            if reason == "busy":
                # Within the spacing of another, or the client's runs: due
                # until a core update or a request's end past it.
                self._core_refresh_wait(
                    "one runs"
                    if why == "one runs"
                    else f"within {STATE_REFRESH_SPACING_SECONDS} s of the last one"
                )
                return
            self._core_refresh_due = False
            self._core_refresh_waits = None
            _LOGGER.debug(
                "State refresh of %s after dock work not asked (%s)",
                short_id(self.duid),
                why,
            )
            return
        self._core_refresh_due = False
        self._core_refresh_waits = None
        short = short_id(self.duid)
        run = self._refresh_core(short, self._state_refresh_asked)
        try:
            # Not eager: the slot is taken before any of core's code runs, so
            # that every gate sees it in the core update the refresh sets off.
            task = self.entry.async_create_background_task(
                self.hass,
                run,
                f"{DOMAIN} core refresh {short}",
                eager_start=False,
            )
        except BaseException:
            run.close()
            raise
        # Taken now, not as the task starts: a client's refresh in between is busy.
        self._take_state_refresh()
        self._core_refresh_task = task
        task.add_done_callback(self._core_refresh_done)

    async def _refresh_core(self, short: str, asked_before: float | None) -> None:
        """Run core's refresh after dock work; its log says what core showed.

        The task is not started eagerly, so a core update may close the clean
        before it starts: then core already showed the end, and nothing is
        asked. The running flag and the spacing it took are given back
        (``asked_before``), so a client's refresh is not held back by it; the
        once per clean stays spent (that clean is over).
        """
        activity = self._activity
        if self._stopped or not activity.was_active or activity.unconfirmed:
            self._state_refresh_running = False
            self._state_refresh_asked = asked_before
            _LOGGER.debug(
                "State refresh of %s after dock work dropped: %s",
                short,
                "stopping" if self._stopped else "core ended the clean",
            )
            return
        _LOGGER.debug("State refresh of %s after dock work asked", short)
        await self._run_core_refresh(short)

    def _core_refresh_done(self, task: asyncio.Task[None]) -> None:
        if task.cancelled():
            # Never started, so ``_run_core_refresh`` did not give it back.
            self._state_refresh_running = False
        if self._core_refresh_task is not task:
            return  # stopping: async_stop took it
        self._core_refresh_task = None
        # A live read that waited goes first, then the map refresh after the
        # clean, a photo and the history; the past maps wait for the next update.
        try:
            self._schedule()
            self._schedule_dock_map()
            try:
                self._schedule_photos()
            except Exception as err:  # the history goes on
                self._photo_failed = True
                _LOGGER.debug(
                    "Obstacle photo request of %s after core's refresh skipped: %s",
                    short_id(self.duid),
                    type(err).__name__,
                )
            self._schedule_history()
        except Exception as err:  # as in a core update: log, never raise
            _LOGGER.debug(
                "Requests of %s after core's refresh skipped: %s",
                short_id(self.duid),
                type(err).__name__,
            )

    async def async_refresh_live(self, force: bool = False) -> None:
        """Refresh the live timeline now, if the throttle and state allow it.

        The state allows it during a clean and in the tail after it. ``force``
        skips the throttle and the state check, not the one-request limit, the
        support check or the vacuum's availability: nothing is read while the
        vacuum is unavailable.
        """
        await self._wait_for(self._schedule(force))

    async def _wait_for(self, task: asyncio.Task[None] | None) -> None:
        if task is None:
            return
        try:
            await asyncio.wait({task})
        except asyncio.CancelledError:
            task.cancel()
            raise

    def _schedule(self, force: bool = False) -> asyncio.Task[None] | None:
        """Decide synchronously whether to refresh and start at most one task."""
        # A control holds the vacuum: what is due stays due (also the throttle
        # slot and the closing read), and starts when the control ends. So does
        # the map refresh after a clean, which nothing abandons (it lasts a few
        # seconds, and cancelling it would cut into core's own code).
        if self._stopped or not self.source.supports_live:
            return None
        holder = self._slot_holder()
        if holder is not None:
            self._note_reads_wait(holder)
            return None
        # Like core's entities, the robot is likely unreachable. Before the
        # throttle slot and the closing read are taken: a closing read stays due
        # until the vacuum is back. Logged once, on the change of availability.
        if not self.core_available:
            return None
        state_read = self._state_read_pending
        action_read = self._action_due is not None
        now = time.monotonic()
        if not (force or self._live_read_due(now)):
            return None
        # Before the throttle slot and the closing read are taken: a read that
        # waits is still due when the history or photo request ends. A state
        # read waits as well: it is never forced.
        if not force:
            waits = (
                "the history request"
                if self._waits_for_history(now)
                else "the obstacle photo request"
                if self._waits_for_photo()
                else "the past map request"
                if self._waits_for_map(now)
                else None
            )
            if waits is not None:
                self._note_reads_wait(waits)
                return None
        # One request per vacuum at a time: a forced read abandons it, and so
        # does one that the history or map request yielded to. A photo is only
        # abandoned by a forced read: otherwise it got its answer, and what it
        # still writes to the store goes on beside the read.
        self._cancel_history("timeline read")
        if force:
            self._cancel_photo("timeline read")
        self._cancel_map("timeline read")
        extra = state_read or action_read
        return self._start_live_read(now, rhythm=not extra or self._interval_over(now))

    def _live_read_due(self, now: float) -> bool:
        """Whether a live read may go now, apart from what holds the slot.

        The closing one always; otherwise during a clean and in the tail after
        it, past the throttle, which a read after an action of the user does not
        wait for.
        """
        if not self.source.supports_live or not self.core_available:
            return False
        return self._activity.final_pending or (
            (self.live.active or self._activity.in_tail)
            and (
                self._action_due is not None
                or not self._throttled(now, self._state_read_pending)
            )
        )

    def _start_live_read(self, now: float, *, rhythm: bool) -> asyncio.Task[None]:
        """Start one live read as the refresh in flight, with its bookkeeping.

        It takes every read that is due (the closing one, a state read, the one
        after an action), so that whatever abandons it gives them back. ``rhythm``:
        whether it sets the rhythm of the interval reads. The caller made sure
        that no other request of ours is in flight.
        """
        action = self._action_due
        self._last_refresh = now
        self._interval_read_before = self._last_interval_read
        if rhythm:
            self._last_interval_read = now
        self._refresh_final = self._activity.final_pending
        self._refresh_state_read = self._state_read_pending
        self._refresh_action = action
        self._read_state = self.live.state
        self._activity.final_pending = False
        self._state_read_pending = False
        self._state_read_waits = None
        self._action_due = None
        self._action_waits = None
        if action == "first":
            self._action_read_at = now
        elif (
            self._action_read_at is not None
            and now - self._action_read_at >= LIVE_STATE_SPACING_SECONDS
        ):
            self._action_read_at = None  # this read is the one more
        self._delivered = False
        self._read_to_end = False
        task = self.entry.async_create_background_task(
            self.hass, self._refresh(), f"{DOMAIN} live timeline {short_id(self.duid)}"
        )
        # Home Assistant starts tasks eagerly, so one may already be done here
        # (a source that never suspends); its listeners then ran before this
        # point, and the in-flight slot is simply never taken.
        if not task.done():
            self._task = task
            task.add_done_callback(self._refresh_done)
        return task

    async def async_read_live_for_control(self) -> bool:
        """Read the live timeline now, for a job in the control slot only.

        Whether the robot answered this very read to its end, with the timeline
        of this clean, and it was not abandoned (a new clean, an outage or a stop
        abandon it as any live read): only then the place in ``live`` is the
        robot's of this moment. An answer cut short is shown all the same.

        The control holds the slot, so nothing of ours is in flight. It leaves the
        rhythm of the interval reads alone.
        """
        if self._stopped or not self.source.supports_live or not self.core_available:
            return False
        task = self._start_live_read(time.monotonic(), rhythm=False)
        await self._wait_for(task)
        if task.cancelled() or not self._delivered:
            return False
        if not self._read_to_end:
            _LOGGER.debug(
                "Live timeline of %s: the read before a control was not complete",
                short_id(self.duid),
            )
        return self._read_to_end

    def _own_requests(self) -> list[tuple[OwnRequest, asyncio.Task[Any]]]:
        """The requests of ours in flight that hold the vacuum's request slot.

        A live read, the refresh of the current map (after a clean or a save of the
        map), core's refresh when the dock is done and a history request a control
        abandoned: every gate of a request of this vacuum (live reads, the history,
        photos, taps, past maps, controls, the diagnostics and the stop) takes them
        from here, so that none of them misses one.
        """
        requests: tuple[tuple[OwnRequest, asyncio.Task[Any] | None], ...] = (
            ("live read", self._task),
            ("current map", self._dock_map_task),
            ("core refresh", self._core_refresh_task),
            ("abandoned history", self._abandoned_task),
        )
        return [(kind, task) for kind, task in requests if task is not None]

    def _own_request_busy(self) -> str | None:
        """Why another request waits for one of ours in flight, if one is."""
        return next((_OWN_REQUEST_BUSY[kind] for kind, _ in self._own_requests()), None)

    def _slot_holder(self) -> str | None:
        """What holds the vacuum's request slot against a live read, if anything."""
        if self._control_pending:
            return "a control"
        holders: dict[OwnRequest, str] = {
            "live read": "the read in flight",
            "current map": "the current map refresh",
            "core refresh": "core's refresh",
            "abandoned history": "the abandoned history request",
        }
        return next((holders[kind] for kind, _ in self._own_requests()), None)

    def _interval_over(self, now: float) -> bool:
        """Whether the read of the rhythm is due (a little early still counts)."""
        last = self._last_interval_read
        return last is None or now - last >= (
            LIVE_INTERVAL_SECONDS - THROTTLE_SLACK_SECONDS
        )

    def _throttled(self, now: float, state_read: bool) -> bool:
        """Whether a live read that is not forced or closing must wait.

        A read that is not for a new state waits until the interval has passed
        since the last read that set the rhythm (a core update a little early
        still counts), and at least the spacing after any read; after a read that
        failed also until twice the interval since that one. A state read goes
        at once for a state other than the one of the previous read, and
        otherwise at least the spacing after it.
        """
        last = self._last_refresh
        if last is None:
            return False
        elapsed = now - last
        if not state_read:
            failed_wait = 2 * LIVE_INTERVAL_SECONDS - THROTTLE_SLACK_SECONDS
            return (
                elapsed < LIVE_STATE_SPACING_SECONDS
                or not self._interval_over(now)
                or (self._read_failed and elapsed < failed_wait)
            )
        if self.live.state != self._read_state:
            return False
        if elapsed < LIVE_STATE_SPACING_SECONDS:
            self._note_state_read_waits("the spacing after a read of this state")
            return True
        return False

    def _note_reads_wait(self, reason: str) -> None:
        """Log why a due state read or read after an action waits, on change."""
        self._note_state_read_waits(reason)
        if self._action_due is not None and self._action_waits != reason:
            self._action_waits = reason
            self._log_action_read(f"waits ({reason})")

    def _note_state_read_waits(self, reason: str) -> None:
        """Log why a due state read waits, once per reason and state."""
        if not self._state_read_pending or self._state_read_waits == reason:
            return
        self._state_read_waits = reason
        _LOGGER.debug(
            "Live timeline of %s: the state read waits (%s)",
            short_id(self.duid),
            reason,
        )

    def _waits_for_history(self, now: float) -> bool:
        """Whether a due live read waits for the history request in flight.

        It waits while the request is at most ``HISTORY_YIELD_SECONDS`` old,
        judged on core updates and when the request ends; no timer. An older
        request yields: its id is left out in the background until the robot
        is idle, and the caller abandons it.
        """
        task = self._history_task
        if task is None or task.done():
            return False  # a finished one only awaits its done callback
        short = short_id(self.duid)
        kind = self.history.request_kind
        if now - self._history_started <= HISTORY_YIELD_SECONDS:
            if self._waited_for is not task:
                self._waited_for = task
                _LOGGER.debug(
                    "Live timeline of %s waits for the %s request", short, kind
                )
            return True
        record_id = self.history.request_id
        if record_id is not None:
            self._yielded.add(record_id)
        _LOGGER.debug(
            "History of %s: the %s request of %s yielded to the live timeline",
            short,
            kind,
            record_id,
        )
        return False

    def _waits_for_photo(self) -> bool:
        """Whether a due live read waits for the photo request in flight.

        It waits for the robot's answer however long the request takes, and
        never abandons it: the library ends each request after its own timeout,
        and a photo not fetched now may be lost. Once the robot answered, the
        task only writes to the store, which may stall: no read waits for that.
        """
        task = self._photo_task
        # ``last_answered`` is this task's: Home Assistant starts tasks eagerly,
        # so the job has reset it before the task takes the slot.
        if task is None or task.done() or self.photos.last_answered:
            return False
        if self._waited_for_photo is not task:
            self._waited_for_photo = task
            _LOGGER.debug(
                "Live timeline of %s waits for the %s request",
                short_id(self.duid),
                self._photo_kind,
            )
        return True

    def _waits_for_map(self, now: float) -> bool:
        """Whether a due live read waits for the past map request in flight.

        As for the history: while it is at most ``HISTORY_YIELD_SECONDS``
        old; an older one yields and is abandoned, which counts as nothing.
        """
        task = self._map_task
        if task is None or task.done():
            return False
        short = short_id(self.duid)
        if now - self._map_started <= HISTORY_YIELD_SECONDS:
            if self._waited_for_map is not task:
                self._waited_for_map = task
                _LOGGER.debug(
                    "Live timeline of %s waits for the past map request", short
                )
            return True
        _LOGGER.debug("Past map of %s yielded to the live timeline", short)
        return False

    @property
    def job_in_flight(self) -> str | None:
        """The kind of request or job of this vacuum under way, for diagnostics.

        Only the kind: never the record or the photo it is for. A control comes
        first, also while it waits for a read in flight.
        """
        if self._control_pending:
            return self._control_kind
        # The capture question holds the photo slot without a photo uid.
        photo = "capture question" if self._photo_uid is None else self._photo_kind
        history = "history on demand" if self._history_on_demand else "history"
        own: dict[OwnRequest, str] = {
            "live read": "live timeline",
            "current map": "current map",
            "core refresh": "core refresh",
            "abandoned history": "abandoned history",
        }
        jobs = (
            *((own[kind], task) for kind, task in self._own_requests()),
            (history, self._history_task),
            (photo, self._photo_task),
            ("past map", self._map_task),
            ("photo expiry", self._expire_task),
        )
        return next((name for name, task in jobs if task is not None), None)

    @property
    def _maps_stopped(self) -> bool:
        """Whether the maps of this vacuum are stopped for the run (no past maps)."""
        return self.photos.maps_stopped

    def _forget_yielded(self) -> None:
        """The robot is idle: the ids that yielded may be asked again."""
        if self._yielded:
            _LOGGER.debug(
                "History of %s: idle again; %d records that yielded are asked again",
                short_id(self.duid),
                len(self._yielded),
            )
            self._yielded.clear()

    def _cancel_refresh(self) -> None:
        """Abandon the request in flight; its result is never stored."""
        task, self._task = self._task, None
        if task is not None:
            task.cancel()

    def _abandon_live_read(self) -> None:
        """The vacuum went unavailable: abandon the live read in flight, if any.

        None of its steps count as handled, so they come with the first read
        after the vacuum is back. A closing read and a state read stay due, and
        the throttle slot is given back, so that read is not held back on the
        return.
        """
        # A read that already finished is left to its done callback.
        if self._task is None or self._task.done():
            return
        self._cancel_refresh()
        self._last_refresh = None
        self._last_interval_read = self._interval_read_before
        if self._refresh_final:
            self._activity.final_pending = True
        if self._refresh_state_read:
            self._state_read_pending = True
        if self._refresh_action is not None:
            self._action_due = self._refresh_action
            self._action_read_at = None
        due = [
            name
            for name, taken in (
                ("the closing read", self._refresh_final),
                ("the state read", self._refresh_state_read),
                ("the read after an action", self._refresh_action is not None),
            )
            if taken
        ]
        _LOGGER.debug(
            "Live timeline read of %s abandoned: vacuum unavailable%s",
            short_id(self.duid),
            " (" + " and ".join(due) + (" stay due)" if len(due) > 1 else " stays due)")
            if due
            else "",
        )

    def _refresh_done(self, task: asyncio.Task[None]) -> None:
        # Not current once abandoned, even if the request had already finished.
        current = self._task is task
        if current:
            self._task = None
        delivered = current and self._delivered
        if (
            self._activity.final_pending
            or self._state_read_pending
            or self._action_due is not None
        ) and not self._stopped:
            # The clean or its tail ended, core showed a new state, or the wait
            # after an action was over, while this request was running: read now
            # instead of waiting for another update (``_schedule`` decides whether
            # a state read may go yet).
            self._schedule()
        if delivered:
            # Core's refresh when the dock is done and the map refresh after a
            # clean that waited for this read go first, before a photo or a
            # record.
            self._schedule_core_refresh()
            self._schedule_dock_map()
            # The robot just answered: a photo or a record that may be read now
            # need not wait for the next update; photos first. After a failed
            # read they wait for it: the robot just did not answer. (A read that
            # finishes at once has no such callback; the update that started it
            # asks afterwards.)
            try:
                self._schedule_photos()
            except Exception as err:  # as in a core update: log, never raise
                self._photo_failed = True
                _LOGGER.debug(
                    "Obstacle photo request of %s after the timeline read skipped: %s",
                    short_id(self.duid),
                    type(err).__name__,
                )
            try:
                self._schedule_history()
            except Exception as err:  # as in a core update: log, never raise
                _LOGGER.debug(
                    "Record fetch of %s after the timeline read skipped: %s",
                    short_id(self.duid),
                    type(err).__name__,
                )

    def _record_blocker(self) -> str | None:  # noqa: PLR0911 - one return per reason
        """Why the history may send no request to the robot now, if anything.

        Not during a clean whose begin is not known yet (so no id can be told
        older than it), nor in the tail after a clean until the timeline reported
        the end of the task, not while another request is in flight, and not when
        core's last update failed. During a clean with a known begin only older
        ids may be asked; ``_history_limits`` says which.
        """
        if self._stopped:
            return "stopping"
        # Also a record on demand and a user's past map open, which go through here.
        if self._control_pending:
            return REASON_CONTROL
        if self._activity.was_active and self._clean_begin is None:
            return "clean begin unknown"
        if self._activity.waits_for_dock:
            return "dock tail"
        if (busy := self._own_request_busy()) is not None:
            return busy
        if self._history_task is not None:
            return f"{self.history.request_kind} request in flight"
        if read_attr(self.coordinator, "last_update_success") is False:
            # The robot is likely unreachable; do not spend one of the attempts.
            return "last core update failed"
        return None

    def _schedule_history(self) -> None:
        """Let the history send one request, if one is due and the robot is free.

        Called on core updates and after a timeline read, at most one request (a
        record or a past timeline) per update. While the tail lasts, what is
        fetched is early: the history reads such a record again later, and no
        past timeline yet.
        """
        early = self._activity.in_tail
        before, skip = self._history_limits()
        if (reason := self._record_blocker()) is not None:
            self.history.async_note_wait(reason, early, before)
        elif self._photo_task is not None:
            self.history.async_note_wait(
                f"{self._photo_kind} request in flight", early, before
            )
        elif self._map_task is not None:
            self.history.async_note_wait("past map request in flight", early, before)
        elif (first := self._series_first) is not None:
            self.history.async_note_wait(first, early, before)
        elif self._photo_could_start():
            self.history.async_note_wait("obstacle photos first", early, before)
        elif self._history_sent:
            self.history.async_note_wait(
                "one record request per core update", early, before
            )
        elif self.history.async_next_due(early, before, skip) is not None:
            self._history_sent = True
            self._start_history(self.history.async_fetch_next(early, before, skip))

    def _history_limits(self) -> tuple[int | None, frozenset[int]]:
        """Return the ids the history leaves out: from ``before`` up, and ``skip``.

        ``before`` is the begin of the clean in progress (a record id equals the
        begin of its clean), ``None`` without a clean.
        """
        return self._clean_begin, frozenset(self._yielded)

    def _in_progress(self, record_id: int) -> str | None:
        """Why an id may not be asked: it is that of the clean in progress."""
        before = self._history_limits()[0]
        if before is not None and record_id >= before:
            return "the clean in progress"
        return None

    async def async_get_record(
        self, record_id: int, fetch: bool = True
    ) -> CleanRecordDetail | None:
        """Return a record asked for by a user: cached, else read from the robot.

        With ``fetch``, what is missing is read from the robot: the record, or the
        timeline of a cached one. A request is sent under the same conditions as
        those of the history fill and counts as the one request of this vacuum, so
        a live read it yields to, a forced one or a stop abandons it. A cached record is
        returned whatever becomes of its timeline. None if the record cannot be
        had now. Raises ``RecordNotListed`` for an id that is neither cached nor
        listed. The id of the clean in progress is never requested. A record or
        timeline given up is asked too, once per call, without its long wait.
        """
        short = short_id(self.duid)
        if (record := self.history.get(record_id)) is not None:
            # An open may ask a given-up timeline; a re-read does not mention it.
            if (
                self.history.timeline_askable(record_id)
                if fetch
                else self.history.wants_timeline(record_id)
            ):
                # No past timeline while the dock works, though a record may be.
                reason = (
                    (self._on_demand_blocker(record_id) or self._dock_work())
                    if fetch
                    else _NOT_TO_FETCH
                )
                if reason is None:
                    _LOGGER.debug(
                        "Timeline of record %s of %s asked on demand", record_id, short
                    )
                    return await self._ensure_record(record_id)
                _LOGGER.debug(
                    "Timeline of record %s of %s not requested: %s",
                    record_id,
                    short,
                    reason,
                )
            _LOGGER.debug("Record %s of %s served from the history", record_id, short)
            return record
        if not self.history.is_listed(record_id):
            _LOGGER.debug("Record %s of %s not listed by the robot", record_id, short)
            raise RecordNotListed
        reason = self._on_demand_blocker(record_id) if fetch else _NOT_TO_FETCH
        if reason is not None:
            _LOGGER.debug("Record %s of %s not requested: %s", record_id, short, reason)
            return None
        _LOGGER.debug("Record %s of %s asked on demand", record_id, short)
        return await self._ensure_record(record_id)

    def _on_demand_blocker(self, record_id: int) -> str | None:
        """Why a request for this id, asked on demand, may not be sent now.

        Checked before any request: ``async_ensure`` takes no ``before`` or
        ``skip``. ``skip`` does not apply on demand: a user may ask for any id
        older than the clean in progress. The retry delay is checked here too,
        so that an open the history would refuse abandons no other request.
        """
        return (
            self._in_progress(record_id)
            or self._record_blocker()
            or self._retry_wait(record_id)
        )

    def _retry_wait(self, record_id: int) -> str | None:
        if self.history.waits_for_retry(record_id):
            return "waiting for retry"
        return None

    def _dock_work(self) -> str | None:
        return "the dock still works" if self._activity.in_tail else None

    async def _ensure_record(self, record_id: int) -> CleanRecordDetail | None:
        """Run the history job for a record asked for on demand."""
        if self._map_task is not None:
            # A past map request is never abandoned: wait for it (this caller
            # going away leaves it running), again while another one took its
            # place in the meantime, then look again.
            _LOGGER.debug(
                "Record %s of %s waits for the past map request",
                record_id,
                short_id(self.duid),
            )
            while (map_task := self._map_task) is not None and not map_task.done():
                await asyncio.wait({map_task})
            if (reason := self._on_demand_blocker(record_id)) is not None:
                _LOGGER.debug(
                    "Record %s of %s not requested: %s",
                    record_id,
                    short_id(self.duid),
                    reason,
                )
                if (
                    self._history_task is not None
                    and self.history.request_id == record_id
                ):
                    # The history just started this very record: take its result.
                    await asyncio.wait({self._history_task})
                return self.history.get(record_id)
        # What a user asked for goes before a photo.
        self._cancel_photo("record on demand")
        task = self._start_history(
            self.history.async_ensure(record_id, early=self._activity.in_tail),
            on_demand=True,
        )
        # Waiting this way, a caller that goes away leaves the request running,
        # and an abandoned request does not cancel the caller.
        await asyncio.wait({task})
        # The record may have arrived before its timeline read was abandoned.
        return self.history.get(record_id) if task.cancelled() else task.result()

    def _start_history[T](
        self, request: Coroutine[Any, Any, T], on_demand: bool = False
    ) -> asyncio.Task[T]:
        """Start the one history request of this vacuum.

        ``on_demand``: a user asked for it; a tap does not abandon it.
        """
        task = self.entry.async_create_background_task(
            self.hass, request, f"{DOMAIN} clean history {short_id(self.duid)}"
        )
        if not task.done():
            self._history_task = task
            self._history_started = time.monotonic()
            self._history_on_demand = on_demand
            task.add_done_callback(self._history_done)
        return task

    def _cancel_history(self, reason: str) -> None:
        """Abandon the history request in flight; it is asked again."""
        task, self._history_task = self._history_task, None
        self._history_on_demand = False
        self._waited_for = None
        if task is not None:
            _LOGGER.debug(
                "Abandoning the %s request of %s: %s",
                self.history.request_kind,
                short_id(self.duid),
                reason,
            )
            task.cancel()

    def _history_done(self, task: asyncio.Task[Any]) -> None:
        if self._history_task is not task:
            return  # abandoned: whoever abandoned it goes on
        self._history_task = None
        self._history_on_demand = False
        self._waited_for = None
        if self._stopped or task.cancelled():
            return  # nothing is due: a cancelled request is asked again later
        # A live read that waited for this request starts now, also the closing
        # read of a tail; ``_schedule`` checks whether one is due.
        try:
            self._schedule()
        except Exception as err:  # as in a core update: log, never raise
            _LOGGER.debug(
                "Live timeline read of %s after the history request skipped: %s",
                short_id(self.duid),
                type(err).__name__,
            )
        self._schedule_core_refresh()  # their turn, before photos; never raise
        self._schedule_dock_map()
        # A photo that waited for this request goes now, not at the next update.
        try:
            self._schedule_photos()
        except Exception as err:  # as in a core update: log, never raise
            self._photo_failed = True
            _LOGGER.debug(
                "Obstacle photo request of %s after the history request skipped: %s",
                short_id(self.duid),
                type(err).__name__,
            )

    def _photo_gates_open(self) -> bool:
        """Whether this vacuum may send a photo request now, the run's job aside."""
        return not (
            self._stopped
            or self._control_pending
            or self._series_first is not None
            or self._own_requests()
            or self._history_task is not None
            or self._photo_task is not None
            or self._map_task is not None
            or self._photo_unanswered
            or self._photo_failed
            or read_attr(self.coordinator, "last_update_success") is False
        )

    def _photo_could_start(self) -> bool:
        """Whether a due photo could start now: the history and the maps wait.

        Not while another vacuum holds the run's photo job or waits longer for
        it. An error counts as no photo, so that it holds nothing back.
        """
        try:
            due = (
                self._photo_gates_open()
                and self.photos.would_grant()
                and self.photos.has_job()
            )
        except Exception as err:  # as in a core update: log, never raise
            if (error := type(err).__name__) != self._photo_check_error:
                self._photo_check_error = error
                _LOGGER.debug(
                    "Obstacle photo check of %s failed: %s", short_id(self.duid), error
                )
            return False
        self._photo_check_error = None
        return due

    def _schedule_photos(self, chained: bool = False) -> None:
        """Let the collector send one photo request, if the robot is free.

        Only when no other request of this vacuum is in flight, core's last
        update did not fail and no photo went unanswered since it; also during a
        clean and in the tail after it. ``chained``: the photo request before it
        just got its answer.
        """
        if not self._photo_gates_open():
            return
        if (job := self.photos.next_job()) is None:
            return
        ref = job[1]
        started = self._start_photo(
            lambda: self.photos.async_run(job),
            None if ref is None else photo_uid(ref.photo_id),
            tap=False,
        )
        if chained and ref is not None and started is not None:
            _LOGGER.debug(
                "Obstacle photo of %s: the next one goes at once", short_id(self.duid)
            )

    def _start_photo(
        self,
        job: Callable[[], Coroutine[Any, Any, None]],
        uid: str | None,
        *,
        tap: bool,
        kind: PhotoKind = "obstacle photo",
    ) -> asyncio.Task[None] | None:
        """Start the one photo request of this vacuum: a collector job or a tap.

        Only with the one photo job of the run for all vacuums, which a tap
        does not queue for, so a refused tap holds no other vacuum up. The
        claim is released however the task ends, also cancelled before it ran.
        ``None`` when refused; the task also when it finished at once, which
        then never took the slot. One that finished at once because the
        library has another photo channel sent nothing, so it counts as no
        request of the update and abandons no history request.
        """
        if (claim := self.photos.claim(queue=not tap)) is None:
            return None
        run = job()
        try:
            task = self.entry.async_create_background_task(
                self.hass, run, f"{DOMAIN} {kind} {short_id(self.duid)}"
            )
        except BaseException:
            run.close()
            self.photos.release(claim)
            raise
        # Before ``_photo_done``, which is added below: callbacks run in this
        # order, and the next photo can only take the job once it is free.
        task.add_done_callback(lambda _: self.photos.release(claim))
        if task.done() and not self.photos.supported:
            _LOGGER.debug(
                "Obstacle photo request of %s not sent: library has another "
                "photo channel",
                short_id(self.duid),
            )
            return task
        # Only for a request that exists.
        self._photo_sent = True
        if tap:
            # A user waits: a background history request gives way, as it does
            # to a live read.
            self._cancel_history(f"{kind} tap")
        if not task.done():
            self._photo_task = task
            self._photo_uid = uid
            self._photo_kind = kind
            task.add_done_callback(self._photo_done)
        elif not self.photos.last_answered:
            # Failed before it suspended, so ``_photo_done`` will not see it.
            self._note_unanswered()
        return task

    async def async_obstacle_photo(self, uid: str) -> PhotoAnswer:
        """Return where the photo of an obstacle on the map is, for a tap.

        A saved one with its file, or one held in memory, answers at once.
        Else the robot is asked for that one photo, if no other request of
        this vacuum is in flight (a background history request gives way) and
        the run's photo job is free; nothing is queued. A tap on the photo
        that is being asked waits for it. Neither id is logged.
        """
        if (answer := self._photo_at_hand(uid)) is not None:
            return answer
        if isinstance(target := self._tap_target(uid), PhotoAnswer):
            return target
        if (task := self._photo_task) is not None and self._photo_uid == uid:
            _LOGGER.debug(
                "Obstacle photo tap of %s: waits for the same photo",
                short_id(self.duid),
            )
            return await self._tap_answer(uid, task)
        if (refusal := self._tap_blocker(self.photos.tap_blocker())) is not None:
            return self._tap_refused(*refusal)
        return await self._tap_ask(uid, target)

    def _tap_target(self, uid: str) -> ObstaclePhotoRef | PhotoAnswer:
        """The photo of the current map a tap is for, or why it is not asked."""
        if self._stopped:
            return self._tap_refused("unavailable", "stopping")
        try:
            ref = self.photos.find(uid) or self._shown_photo(uid)
        except Exception as err:
            return self._tap_refused(
                "unavailable", f"the map cannot be read: {type(err).__name__}"
            )
        if ref is None:
            return self._tap_refused("not_found", "not on the current map")
        if self.photos.given_up(uid):
            return self._tap_refused("no_photo", "given up")
        return ref

    def _shown_photo(self, uid: str) -> ObstaclePhotoRef | None:
        """The photo of an obstacle the live payload shows, by its uid.

        A map without the list with photos has the plain list shown, whose
        entries may name a photo too; the collector reads only the former.
        """
        found = self.live.obstacles
        return next(
            (
                ObstaclePhotoRef(item.photo_id, item.code, item.accuracy)
                for item in (found.obstacles if found else ())
                if item.uid == uid and item.photo_id is not None
            ),
            None,
        )

    async def _tap_ask(self, uid: str, ref: ObstaclePhotoRef) -> PhotoAnswer:
        """Ask the robot for the photo of a tap, if the run's photo job is free."""
        try:
            started = self._start_photo(
                lambda: self.photos.async_tap(ref), uid, tap=True
            )
        except Exception as err:
            return self._tap_refused(
                "unavailable", f"not started: {type(err).__name__}"
            )
        if started is None:
            return self._tap_refused("busy", self._turn_reason())
        _LOGGER.debug(
            "Obstacle photo tap of %s: asked from the robot, code %s",
            short_id(self.duid),
            ref.code,
        )
        return await self._tap_answer(uid, started)

    def _tap_blocker(self, unable: str | None) -> tuple[PhotoError, str] | None:
        """Why a tap may send no request now, if anything.

        ``unable``: why this robot cannot be asked for such photos at all.
        """
        if read_attr(self.coordinator, "last_update_success") is False:
            return "unavailable", "last core update failed"
        if unable is not None:
            return "unavailable", unable
        if (reason := self._tap_busy()) is not None:
            return "busy", reason
        # During a pause only as its probe.
        if (reason := self.photos.pause_blocker()) is not None:
            return "busy", reason
        return None

    def _tap_busy(self) -> str | None:  # noqa: PLR0911 - one return per reason
        """Which request of this vacuum a tap may not abandon, if any."""
        if self._control_pending:
            return REASON_CONTROL
        if (busy := self._own_request_busy()) is not None:
            return busy
        if self._history_task is not None:
            if self._waited_for is self._history_task:
                # Abandoning the fill would start the read's wait anew, for us.
                return "a live read waits"
            if self._history_on_demand:
                return f"{self.history.request_kind} request asked on demand in flight"
        if self._photo_task is not None:
            return f"{self._photo_kind} request in flight"
        if self._map_task is not None:
            return "past map request in flight"
        return None

    async def _tap_answer(self, uid: str, task: asyncio.Task[None]) -> PhotoAnswer:
        """Wait for the photo request of a tap and say what it left.

        ``asyncio.wait`` leaves the task running when this caller goes away (a
        closed websocket): another card may wait for the same photo.
        """
        await asyncio.wait({task})
        if (answer := self._photo_at_hand(uid)) is not None:
            return answer
        if self._stopped:
            return self._tap_refused("unavailable", "stopping")
        if task.cancelled():
            return self._tap_refused("busy", "abandoned for another request")
        if not self.photos.supported:
            # Found by this request, which then sent nothing.
            return self._tap_refused("unavailable", "library has another photo channel")
        if (why := self.photos.unanswered(uid)) is not None:
            # Asked again later, and at once by another tap.
            return self._tap_refused("busy", why)
        return self._tap_refused("no_photo", "the robot gave none")

    def _turn_reason(self) -> str:
        """Why a tap did not get the run's photo job, for which it does not queue.

        Either a request is in flight, or nothing is but another vacuum waits for its
        turn (at most ``PHOTO_TURN_SECONDS``).
        """
        if self.photos.run_held:
            return "the photo request of another vacuum"
        return "another vacuum's turn"

    def _photo_at_hand(self, uid: str) -> PhotoAnswer | None:
        """The answer to a tap from a saved picture or one in memory, if any."""
        if self.photos.store.path(uid) is not None:
            note = "the saved photo"
        elif self.photos.held(uid) is not None:
            note = "the photo in memory"
        else:
            return None
        _LOGGER.debug(
            "Obstacle photo tap of %s: answered from %s", short_id(self.duid), note
        )
        return PhotoAnswer()

    def _tap_refused(self, error: PhotoError, reason: str) -> PhotoAnswer:
        _LOGGER.debug(
            "Obstacle photo tap of %s: %s, %s",
            short_id(self.duid),
            error.replace("_", " "),
            reason,
        )
        return PhotoAnswer(error=error, reason=reason)

    async def async_patrol_photos(  # noqa: PLR0911 - one return per reason
        self, record_id: int, place: int
    ) -> PatrolPhotoAnswer:
        """Return the photos that a recorded patrol took at one place, for a tap.

        ``place``: the number of the place in the ``photos`` of its map. Those in memory
        answer at once. Else the robot is asked, once, under the gates of a tap on an
        obstacle (``async_obstacle_photo``); a tap for the place that is being asked
        waits for it. Never raises, and logs neither the patrol nor the place.
        """
        if self._stopped:
            return self._patrol_refused("unavailable", "stopping")
        if (point := self._patrol_point(record_id, place)) is None:
            return self._patrol_refused("not_found", "no such place with photos")
        if uids := self.patrol_photos.uids(record_id, place):
            _LOGGER.debug(
                "Patrol photos of %s: answered from memory", short_id(self.duid)
            )
            return PatrolPhotoAnswer(uids=uids)
        uid = patrol_photo_uid(record_id, place, 0)
        if (task := self._photo_task) is not None and self._photo_uid == uid:
            _LOGGER.debug(
                "Patrol photos of %s: waits for the same ones", short_id(self.duid)
            )
            return await self._patrol_answer(record_id, place, task)
        unable = (
            None
            if self.source.supports_patrol_photos
            else "robot has no photos of patrols"
        )
        if (refusal := self._tap_blocker(unable)) is not None:
            return self._patrol_refused(*refusal)
        try:
            started = self._start_photo(
                lambda: self.patrol_photos.async_fetch(record_id, place, point),
                uid,
                tap=True,
                kind="patrol photo",
            )
        except Exception as err:
            return self._patrol_refused(
                "unavailable", f"not started: {type(err).__name__}"
            )
        if started is None:
            return self._patrol_refused("busy", self._turn_reason())
        _LOGGER.debug("Patrol photos of %s: asked from the robot", short_id(self.duid))
        return await self._patrol_answer(record_id, place, started)

    def _patrol_point(self, record_id: int, place: int) -> PatrolPoint | None:
        """The place of a patrol with photos; ``None`` once its record is gone."""
        stored = self.past_maps.get(record_id)
        if (
            stored is None
            or not self.history.is_patrol(record_id)
            or not 0 <= place < len(stored.points)
        ):
            return None
        return stored.points[place]

    async def _patrol_answer(
        self, record_id: int, place: int, task: asyncio.Task[None]
    ) -> PatrolPhotoAnswer:
        """Wait for the request of a place and say what it left (as ``_tap_answer``)."""
        await asyncio.wait({task})
        if self._stopped:
            return self._patrol_refused("unavailable", "stopping")
        if uids := self.patrol_photos.uids(record_id, place):
            return PatrolPhotoAnswer(uids=uids)
        if task.cancelled():
            return self._patrol_refused("busy", "abandoned for another request")
        return self._patrol_refused(*self.patrol_photos.refused(place))

    def _patrol_refused(
        self, error: PatrolPhotoError, reason: str
    ) -> PatrolPhotoAnswer:
        _LOGGER.debug(
            "Patrol photos of %s: %s, %s",
            short_id(self.duid),
            error.replace("_", " "),
            reason,
        )
        return PatrolPhotoAnswer(error=error, reason=reason)

    def held_photo(self, uid: str) -> bytes | None:
        """Return a picture that a tap left in memory: of an obstacle or a patrol.

        Those of a patrol go with its record.
        """
        record_id = self.patrol_photos.record_id
        if record_id is not None and self.history.get(record_id) is None:
            self.patrol_photos.clear()
        return self.photos.held(uid) or self.patrol_photos.held(uid)

    def _cancel_photo(self, reason: str) -> None:
        """Abandon the photo request in flight; nothing of it is counted."""
        task, self._photo_task = self._photo_task, None
        self._photo_uid = None
        self._waited_for_photo = None
        if task is not None:
            _LOGGER.debug(
                "Abandoning the %s request of %s: %s",
                self._photo_kind,
                short_id(self.duid),
                reason,
            )
            task.cancel()

    def _photo_done(self, task: asyncio.Task[None]) -> None:
        if self._photo_task is not task or self._stopped:
            return  # abandoned (whoever abandoned it goes on), or stopping
        self._photo_task = None
        self._photo_uid = None
        self._waited_for_photo = None
        # A live read that waited goes first; then the next photo, at once if
        # this one was answered, else with the next update; then the history.
        # A due core refresh or map refresh after a clean goes before the next
        # photo.
        try:
            self._schedule()
            self._schedule_core_refresh()
            self._schedule_dock_map()
            try:
                if self.photos.last_answered:
                    self._schedule_photos(chained=True)
                elif self.photos.supported:
                    self._note_unanswered()
            except Exception as err:  # the history goes on
                self._photo_failed = True
                _LOGGER.debug(
                    "Obstacle photo request of %s after a photo request skipped: %s",
                    short_id(self.duid),
                    type(err).__name__,
                )
            self._schedule_history()
        except Exception as err:  # as in a core update: log, never raise
            self._photo_failed = True
            _LOGGER.debug(
                "Requests of %s after a photo request skipped: %s",
                short_id(self.duid),
                type(err).__name__,
            )

    def _note_unanswered(self) -> None:
        """A photo request got no answer: the next waits for core's next update."""
        if not self._photo_unanswered:
            self._photo_unanswered = True
            _LOGGER.debug(
                "Obstacle photos of %s wait for core's next update: the robot did "
                "not answer",
                short_id(self.duid),
            )

    def _maps_on(self) -> bool:
        """Whether the option keeps maps; logs once when it is off."""
        if keep_past_maps(self.entry.options):
            self._maps_off_logged = False
            return True
        if not self._maps_off_logged:
            self._maps_off_logged = True
            _LOGGER.debug("Past maps of %s: switched off", short_id(self.duid))
        return False

    def _schedule_past_maps(self) -> None:
        """Let the manager fetch one map of the history, if nothing else is due.

        The last background job: at most one request per core update, only when
        no other request of this vacuum is in flight, nothing else is due, no
        clean, dock work or patrol is going on and core's last update did not fail. A
        job never abandons another request.
        """
        if self._stopped or not self._maps_on():
            return
        if (
            self._control_pending
            or self._series_first is not None
            or self._own_requests()
            or self._history_task is not None
            or self._photo_task is not None
            or self._map_task is not None
            or self._photo_sent
            or self._history_sent
            or self._activity.was_active
            or self._activity.in_tail
            or self._activity.waits_for_dock
            or self._maps_stopped
            or self._photo_could_start()
            or is_on_patrol(self.coordinator.properties_api.status)
            or read_attr(self.coordinator, "last_update_success") is False
        ):
            return
        record_id = self._next_past_map()
        # With no map due, the layers of a map kept without them (once).
        back_read = record_id is None
        if back_read:
            record_id = self._next_layer_read()
        if record_id is None or not self._maps_ready():
            return
        # Nothing else is due: the map is the last job.
        if self.history.async_next_due(False, None, frozenset(self._yielded)):
            return
        if back_read:
            self._start_layer_read(record_id, self._begin_of(record_id))
        else:
            self._start_past_map(record_id, self._begin_of(record_id))

    def _maps_ready(self) -> bool:
        """Whether maps may be asked and kept now, apart from the vacuum's state."""
        return (
            self.source.supports_past_maps
            and self.past_maps.readable
            and self.history.readable
            and self.photos.may_send()
        )

    def _next_past_map(self) -> int | None:
        """The record that is due a map: held, final, none kept, not given up.

        The cleans go before the patrols, and the newest first.
        A record whose request got no answer waits for its time to be asked
        again (``retry_delay``), except for the probe of a pause; one without
        an answer twice goes behind all others, also a clean behind the patrols, so
        that it is not the probe of every step of a pause.
        """
        pause = self.photos.pause
        now = time.monotonic()
        retries = pause.map_retries
        read = self.history.read_listed()
        listed = set(read or ())
        if (
            self.source.supports_past_maps
            and self.past_maps.readable
            and self.history.readable
        ):
            # An empty list is no list unless the robot's summary says it has
            # no cleans (as at the history's first fill).
            unknown = read is None or (not read and not self.history._lists_no_cleans())
            self._log_map_skips(None if unknown else listed)
        return min(
            (
                record_id
                for record_id in self.history.map_candidates()
                if self._map_given_up(record_id) is None
                and self.past_maps.get(record_id) is None
                and record_id in listed
                and (pause.paused or now >= retries.get(record_id, (0, now))[1])
            ),
            # ``min`` keeps the order of equals: the newest first.
            key=lambda record_id: (
                retries.get(record_id, (0, now))[0] >= PAST_MAP_TIMEOUTS_TO_THE_BACK,
                self.history.is_patrol(record_id),
            ),
            default=None,
        )

    def _next_layer_read(self) -> int | None:
        """The newest clean whose kept map lacks its layers, if one is due.

        Held, read for good, listed by the robot, a kept map and no layer file,
        while the layer folder is readable and the layers are not stopped. A
        record that got no answer waits for its time to be asked again, except
        for the probe of a pause. The option is checked by the caller.
        """
        if not self.layers.readable or self.layers_stopped or self.back_reads_stopped:
            return None
        listed = set(self.history.read_listed() or ())
        due = [
            record_id
            for record_id in self.history.layer_candidates()
            if record_id in listed
            and self.past_maps.get(record_id) is not None
            and not self.layers.has(record_id)
        ]
        if len(due) != self._layers_to_read_logged and (
            due or self._layers_to_read_logged is not None
        ):
            _LOGGER.debug(
                "Layers %s: %d records still to read", self._layers_name, len(due)
            )
        self._layers_to_read_logged = len(due)
        paused = self.photos.pause.paused
        now = time.monotonic()
        retries = self._layer_run.retries
        return next(
            (
                record_id
                for record_id in due
                if paused or now >= retries.get(record_id, (0, now))[1]
            ),
            None,
        )

    def _log_map_skips(self, listed: set[int] | None) -> None:
        """Log one line per reason why maps are not asked in the background.

        Only held records without a kept map that are not given up (their give
        up is logged already). A line has the count and the newest and oldest
        id of a reason and is logged again only when these change, so that a
        large history does not flood the log. ``listed`` is ``None`` when the
        robot's list cannot be told (logged by the history): no record is then
        called unlisted.
        """
        reasons = self.history.map_skipped()
        for record_id in self.history.map_candidates():
            if listed is not None and record_id not in listed:
                reasons[record_id] = "not listed by the robot"
        by_reason: dict[str, list[int]] = {}
        for record_id, why in sorted(reasons.items(), reverse=True):
            if self._map_given_up(record_id) is None and (
                self.past_maps.get(record_id) is None
            ):
                by_reason.setdefault(why, []).append(record_id)
        summary = {why: (len(ids), ids[0], ids[-1]) for why, ids in by_reason.items()}
        for why, (count, newest, oldest) in summary.items():
            if self._maps_skip_logged.get(why) != (count, newest, oldest):
                _LOGGER.debug(
                    "Past maps of %s: %d records not fetched in the background: "
                    "%s (newest %s, oldest %s)",
                    short_id(self.duid),
                    count,
                    why,
                    newest,
                    oldest,
                )
        self._maps_skip_logged = summary

    def _map_again(self, record_id: int, why: str) -> None:
        """No answer: the record is asked again after the pause's steps."""
        retries = self.photos.pause.map_retries
        count = retries.get(record_id, (0, 0.0))[0] + 1
        delay = retry_delay(count)
        retries[record_id] = (count, time.monotonic() + delay)
        self._maps_silent[record_id] = why
        _LOGGER.debug(
            "Past map of %s: record %s not answered (%d): %s, asked again in %s",
            short_id(self.duid),
            record_id,
            count,
            why,
            f"{round(delay / 60)} min",
        )

    def _start_past_map(self, record_id: int, begin: int) -> asyncio.Task[None] | None:
        """Start the one past map request of this vacuum.

        It is ``early`` if the record is not read for good when it starts: its
        clean ended, but its second read is still to come. Only with the one
        photo or map job of the run for all vacuums, which it does not queue
        for. The claim is released however the task ends. ``None`` when refused;
        the task also when it finished at once, which then never took the slot.
        """
        early = not self.history.is_final(record_id)
        return self._start_map_job(
            record_id, lambda: self._fetch_past_map(record_id, begin, early), "past map"
        )

    def _start_layer_read(
        self, record_id: int, begin: int
    ) -> asyncio.Task[None] | None:
        """Start the back-read of a record's layers, in the past map's slot.

        Everything that looks at the past map request sees it as one: a live
        read waits for it and then abandons it, an open is told ``busy``.
        """
        return self._start_map_job(
            record_id, lambda: self._fetch_layers(record_id, begin), "layers"
        )

    def _start_map_job(
        self,
        record_id: int,
        job: Callable[[], Coroutine[Any, Any, None]],
        name: str,
    ) -> asyncio.Task[None] | None:
        """Start a request of the past map slot; see ``_start_past_map``."""
        if (claim := self.photos.claim(queue=False)) is None:
            return None
        run = job()
        try:
            task = self.entry.async_create_background_task(
                self.hass, run, f"{DOMAIN} {name} {short_id(self.duid)}"
            )
        except BaseException:
            run.close()
            self.photos.release(claim)
            raise
        task.add_done_callback(lambda _: self.photos.release(claim))
        if not task.done():
            self._map_task = task
            self._map_record = record_id
            self._map_started = time.monotonic()
            task.add_done_callback(self._map_done)
        else:
            # Home Assistant starts tasks eagerly: one that ended before it
            # suspended (whether it does depends on the store's writes) still
            # lets what waited for it go, from the loop as after any other.
            task.add_done_callback(lambda _: self._after_map())
        return task

    def _log_map_request(self, record_id: int, early: bool) -> None:
        """Log the request of a map, and why it goes now where that is not plain."""
        short = short_id(self.duid)
        _LOGGER.debug("Past map of %s: fetching record %s", short, record_id)
        if record_id in self._maps_given_up:
            _LOGGER.debug(
                "Past map of %s: record %s asked once more, as MQTT works again",
                short,
                record_id,
            )
        if early:
            _LOGGER.debug(
                "Past map of %s: record %s asked before its second read",
                short,
                record_id,
            )

    async def _fetch_past_map(self, record_id: int, begin: int, early: bool) -> None:
        """Read the map of a clean or patrol and keep it; never raises.

        A cancelled job counts nothing; a write of the store that began goes on
        to its end (the store sees to that). Silence or a failure of an
        ``early`` request says nothing yet: nothing of it is counted, given up
        or asked again, and only a robot without the command stops the maps.
        """
        self._log_map_request(record_id, early)
        self._maps_early_failed.discard(record_id)
        self._maps_unkept.pop(record_id, None)
        self._maps_silent.pop(record_id, None)
        patrol = self.history.is_patrol(record_id)
        pause = self.photos.pause
        proofs = pause.proofs
        probe = self.photos.start_request("past map")
        try:
            found = await self.source.record_map(begin, patrol=patrol)
        except asyncio.CancelledError:
            self.photos.give_back(probe)
            raise
        except RobotTimeout:
            if early:
                self.photos.note_no_outcome(probe)
                self._no_early_map(record_id, "the robot did not answer")
            else:
                self._map_timed_out(record_id, proofs, probe, patrol=patrol)
            return
        except PastMapUnavailable as err:
            # An answer is final: this record has no map (also an error answer).
            self.photos.note_answer(proof=False)
            self._give_up_map(record_id, f"no map: {err.reason}", early)
            return
        except PastMapsRefused:
            self.photos.note_answer(proof=False)
            self._stop_maps("the robot does not know the command")
            return
        except PastMapsUnsupported:
            self.photos.give_back(probe)  # nothing was sent
            self._give_up_map(record_id, "not supported", early)
            return
        except Exception as err:
            # A failure of the library or the connection, no answer: only the
            # robot's answer is final, so the record stays a candidate (after
            # two such ends behind the others); it counts nothing towards the
            # pause, and a probe starts its step again.
            self.photos.note_no_outcome(probe)
            why = f"the request failed: {type(err).__name__}"
            if early:
                self._no_early_map(record_id, why)
            else:
                self._map_again(record_id, why)
            return
        self.photos.note_answer(proof=False)
        if not patrol:  # it proves nothing of the maps of cleans
            pause.maps_received = True
        pause.map_retries.pop(record_id, None)
        await self._keep_past_map(record_id, found, early, patrol=patrol)

    def _map_timed_out(
        self, record_id: int, proofs: int, probe: bool, *, patrol: bool
    ) -> None:
        """A map request timed out: asked again, or no map is taken to be there.

        ``proofs``: the vacuum's signs that MQTT works when the request started.
        A sign after the previous timeout (of the record, or of any map of the
        vacuum) and before this request says that MQTT worked while the robot
        kept silent about the map: a vacuum that has past maps (one kept, or
        one received in this run) gives up the record, one without any stops
        its maps for the run. Neither counts towards the pause; as a probe it
        ends without an outcome for the pause (its step starts again).
        Otherwise the record is asked again (``_map_again``) and the timeout
        counts towards the pause.

        A patrol says nothing of the maps of cleans, nor they of its own: its
        timeout ends at most its own record, on a sign after its previous one or
        at the third (which counts, without a sign, and is not the end when a sign
        follows, ``_map_given_up``), and never stops the maps.
        """
        pause = self.photos.pause
        previous = pause.map_timeouts.get(record_id)
        vacuum_previous = pause.map_timeout_proofs
        timeouts = 1 if previous is None else previous[0] + 1
        pause.map_timeouts[record_id] = (timeouts, pause.proofs)
        signed = previous is not None and proofs > previous[1]
        if patrol:
            if signed:
                self.photos.note_no_outcome(probe)
            if signed or timeouts >= PATROL_MAP_TIMEOUTS:
                self._give_up_map(record_id, "the robot did not answer")
            else:
                self._map_again(record_id, "the robot did not answer")
            if not signed:
                if timeouts >= PATROL_MAP_TIMEOUTS:
                    pause.unproven_patrols.add(record_id)
                self.photos.note_timeout()
            return
        pause.map_timeout_proofs = pause.proofs
        if pause.maps_received or self._holds_map_of_a_clean():
            if signed:
                self.photos.note_no_outcome(probe)
                self._give_up_map(record_id, "the robot did not answer")
                return
        elif vacuum_previous is not None and proofs > vacuum_previous:
            self.photos.note_no_outcome(probe)
            self._stop_maps("map requests time out while the robot answers others")
            return
        self._map_again(record_id, "the robot did not answer")
        self.photos.note_timeout()

    def _holds_map_of_a_clean(self) -> bool:
        return any(
            self.past_maps.get(record_id) is not None
            for record_id in self.history.layer_candidates()
        )

    async def _fetch_layers(self, record_id: int, begin: int) -> None:
        """Read the layers of a record whose map is kept without them; never raises.

        Any final answer leaves a file (a map's layers, or none), so the record
        is not asked again, also after a restart. The kept picture is never
        touched, whatever the answer. Nothing here gives up or stops a past map.
        """
        _LOGGER.debug("Layers %s: back-read of record %s", self._layers_name, record_id)
        pause = self.photos.pause
        proofs = pause.proofs
        probe = self.photos.start_request("layers")
        try:
            layers = await self.source.record_layers(begin)
        except asyncio.CancelledError:
            self.photos.give_back(probe)
            raise
        except RobotTimeout:
            await self._layers_timed_out(record_id, proofs, probe)
            return
        except PastMapUnavailable as err:
            # An answer is final: an error, an empty or an unreadable map.
            self.photos.note_answer(proof=False)
            await self._layers_without_data(record_id, f"no map: {err.reason}")
            return
        except PastMapsRefused:
            self.photos.note_answer(proof=False)
            self._stop_back_reads("the robot does not know the command")
            return
        except PastMapsUnsupported:
            self.photos.give_back(probe)  # nothing was sent
            self._stop_back_reads("not supported")
            return
        except Exception as err:
            # A failure of the library or the connection, no answer: asked again,
            # counting nothing towards the pause; a probe starts its step again.
            self.photos.note_no_outcome(probe)
            self._layers_again(record_id, f"the request failed: {type(err).__name__}")
            return
        self.photos.note_answer(proof=False)
        pause.maps_received = True
        if layers is None:
            # The answer is final also when it could not be cut.
            await self._layers_without_data(record_id, "not cut")
            return
        self._forget_layer_read(record_id)
        await self._write_layers(record_id, layers)

    async def _layers_timed_out(self, record_id: int, proofs: int, probe: bool) -> None:
        """A back-read timed out: asked again, or the record ends without data.

        ``proofs``: the vacuum's signs that MQTT works when the request started.
        A sign after this record's previous timeout, or a third timeout of it,
        ends it without data and without an outcome for the pause. Otherwise it
        is asked again and the timeout counts towards the pause. The timeouts of
        the past maps are not touched.
        """
        timeouts = self._layer_run.timeouts
        previous = timeouts.get(record_id)
        count = 1 if previous is None else previous[0] + 1
        timeouts[record_id] = (count, self.photos.pause.proofs)
        if count >= LAYER_READ_TIMEOUTS or (
            previous is not None and proofs > previous[1]
        ):
            self.photos.note_no_outcome(probe)
            await self._layers_without_data(record_id, "the robot did not answer")
            return
        self._layers_again(record_id, "the robot did not answer")
        self.photos.note_timeout()

    def _layers_again(self, record_id: int, why: str) -> None:
        """No answer: the back-read is asked again after the pause's steps."""
        retries = self._layer_run.retries
        count = retries.get(record_id, (0, 0.0))[0] + 1
        delay = retry_delay(count)
        retries[record_id] = (count, time.monotonic() + delay)
        _LOGGER.debug(
            "Layers %s: back-read of record %s not answered (%d): %s, asked again "
            "in %s",
            self._layers_name,
            record_id,
            count,
            why,
            f"{round(delay / 60)} min",
        )

    async def _layers_without_data(self, record_id: int, why: str) -> None:
        """A back-read ends for good without layers: a file without data."""
        _LOGGER.debug(
            "Layers %s: back-read of record %s ends without data: %s",
            self._layers_name,
            record_id,
            why,
        )
        self._forget_layer_read(record_id)
        await self._write_layers(record_id, b"")

    def _forget_layer_read(self, record_id: int) -> None:
        self._layer_run.retries.pop(record_id, None)
        self._layer_run.timeouts.pop(record_id, None)

    def _stop_maps(self, reason: str) -> None:
        self.photos.stop_maps()
        _LOGGER.debug(
            "Past maps of %s: stopped for this run: %s", short_id(self.duid), reason
        )

    def _no_early_map(self, record_id: int, why: str) -> None:
        """A request made before the second read brought no map to keep."""
        self._maps_early_failed.add(record_id)
        _LOGGER.debug(
            "Past map of %s: no map of record %s before its second read: %s",
            short_id(self.duid),
            record_id,
            why,
        )

    def _map_given_up(self, record_id: int) -> str | None:
        """Why the map of this record is given up now, if it is.

        A patrol given up without a sign that MQTT works is not after the next
        sign: one more request, which gives it up for the run if it is silent.
        """
        pause = self.photos.pause
        if (
            record_id in pause.unproven_patrols
            and pause.proofs > pause.map_timeouts[record_id][1]
        ):
            return None
        return self._maps_given_up.get(record_id)

    def _give_up_map(self, record_id: int, reason: str, early: bool = False) -> None:
        if early:
            self._no_early_map(record_id, reason)
            return
        self._maps_given_up[record_id] = reason
        self.photos.pause.unproven_patrols.discard(record_id)
        self.photos.pause.map_retries.pop(record_id, None)
        _LOGGER.debug(
            "Past map of %s: given up record %s: %s",
            short_id(self.duid),
            record_id,
            reason,
        )

    def _map_unwanted(self, record_id: int, early: bool) -> bool:
        """Whether the record wants no map now; why is noted and logged."""
        if self._stopped:
            return True
        if self.history.get(record_id) is None:
            why = "not stored: no longer in the history"
        elif not early and not self.history.is_final(record_id):
            # Made while the dock still worked: the clean is not over for it.
            why = "not stored: not read for good yet"
        else:
            return False
        self._maps_unkept[record_id] = why
        _LOGGER.debug(
            "Past map of %s: record %s %s", short_id(self.duid), record_id, why
        )
        return True

    async def _keep_past_map(
        self, record_id: int, found: PastMap, early: bool, *, patrol: bool
    ) -> None:
        """Keep a map that came, if its record still wants it.

        Of a patrol without the pins: they are what the robot still knew of the cleans
        before it. Its file is for the drawing of its map alone.

        The layers go first, so that they are there when a client reads ``ready``, and
        a request cut off between the two loses none: without its picture the map is
        asked again. A file whose picture never came is no kept map, and goes with
        its record.

        ``early``: the request was made after the clean ended, so its map is
        that of the whole clean, also if a new clean started meanwhile.
        """
        if self._map_unwanted(record_id, early):
            return
        # A rotated map of a patrol cannot be drawn, and its file is for nothing else.
        if found.layers is not None and not (patrol and found.obstacles is None):
            await self._write_layers(record_id, found.layers)
            # The record may have left the history meanwhile.
            if self._map_unwanted(record_id, early):
                return
        short = short_id(self.duid)
        obstacles = None if patrol else found.obstacles
        try:
            kept = await self.past_maps.async_add(
                record_id, found.png, obstacles, unix_now(), found.patrol_points
            )
        except Exception as err:
            self._give_up_map(record_id, f"not stored: {type(err).__name__}", early)
            return
        if not kept:
            self._give_up_map(record_id, "not stored: refused or known before", early)
            return
        _LOGGER.debug("Past map of %s: stored (%d bytes)", short, len(found.png))
        if patrol:
            _LOGGER.debug("Past map of %s: stored without pins, a patrol", short)
            _LOGGER.debug(
                "Patrol photos of %s: %d places with photos on its map",
                short,
                len(found.patrol_points),
            )
            # It is never read back: without its file it stays a picture for good, and a
            # rotated map cannot be drawn anyway.
            why = "rotated map" if found.obstacles is None else found.layers_error
            if found.layers is None or found.obstacles is None:
                _LOGGER.debug(
                    "Layers %s: none of a patrol, which stays a picture (%s)",
                    self._layers_name,
                    why or "no layers in the answer",
                )
            return
        if found.obstacles is None:
            _LOGGER.debug("Past map of %s: stored without pins, rotated map", short)
        if found.layers is None:
            # The record is then one for the back-read.
            _LOGGER.debug(
                "Layers %s: not cut (%s)",
                self._layers_name,
                found.layers_error or "no layers in the answer",
            )

    @property
    def layers_stopped(self) -> bool:
        """Whether layers are neither written nor read back until a restart.

        A write failed. The back-reads alone stop on ``back_reads_stopped``.
        """
        return self._layer_run.stopped

    @property
    def back_reads_stopped(self) -> bool:
        """Whether the back-reads stopped until a restart; writes go on."""
        return self._layer_run.reads_stopped

    def _stop_layers(self, line: str, reason: str) -> None:
        """No more layer writes or back-reads in this run (also over a reload)."""
        self._layer_run.stopped = True
        _LOGGER.debug(line, self._layers_name, reason)

    def _stop_back_reads(self, reason: str) -> None:
        """No more back-reads in this run (also over a reload); writes go on."""
        self._layer_run.reads_stopped = True
        _LOGGER.debug("Layers %s: back-read stopped: %s", self._layers_name, reason)

    async def _write_layers(self, record_id: int, layers: bytes) -> None:
        """Keep the layers of a record the history still holds; never raises.

        A write that fails stops the layers until a restart; the picture and
        the past maps are not touched.
        """
        if self._stopped or self.layers_stopped or self.history.get(record_id) is None:
            return
        try:
            written = await self.layers.async_write(record_id, layers)
        except Exception as err:
            self._stop_layers(
                "Layers %s: writes stopped until a restart: %s", type(err).__name__
            )
            return
        if written:
            self._request_rows_sync()

    def _cancel_map(self, reason: str) -> None:
        """Abandon the past map request in flight; nothing of it is counted."""
        task, self._map_task = self._map_task, None
        self._map_record = None
        self._waited_for_map = None
        if task is not None:
            _LOGGER.debug(
                "Abandoning the past map request of %s: %s",
                short_id(self.duid),
                reason,
            )
            task.cancel()

    def _map_done(self, task: asyncio.Task[None]) -> None:
        if self._map_task is not task or self._stopped:
            return  # abandoned (whoever abandoned it goes on), or stopping
        self._map_task = None
        self._map_record = None
        self._waited_for_map = None
        self._after_map()

    def _after_map(self) -> None:
        """Start what waited for a past map request that ended; never raises.

        A live read, the map refresh after a clean, a photo or a history request
        that waited starts now; the next map waits for the next update.
        """
        if self._stopped:
            return
        try:
            self._schedule()
            self._schedule_core_refresh()
            self._schedule_dock_map()
            try:
                self._schedule_photos()
            except Exception as err:  # the history goes on
                self._photo_failed = True
                _LOGGER.debug(
                    "Obstacle photo request of %s after the past map request "
                    "skipped: %s",
                    short_id(self.duid),
                    type(err).__name__,
                )
            self._schedule_history()
        except Exception as err:  # as in a core update: log, never raise
            self._photo_failed = True
            _LOGGER.debug(
                "Requests of %s after the past map request skipped: %s",
                short_id(self.duid),
                type(err).__name__,
            )

    def past_map_state(self, record_id: int) -> PastMapAnswer | StoredMap:
        """Say where the map of a past clean or patrol stands now; nothing is asked.

        The kept map, if the history still holds the record (a map is served only
        with its record) and its file is there; that of a patrol without pins.
        Otherwise ``pending`` while the integration may still fetch it, or
        ``unavailable`` with the reason (only ``saving off`` is for the card). For a
        payload, which never sends a request.
        """
        if self._stopped:
            return PastMapAnswer("unavailable", "stopping")
        if self.history.get(record_id) is None:
            return PastMapAnswer("unavailable", "not in the history")
        if (stored := self._map_to_show(record_id)) is not None:
            return stored
        if (reason := self._map_unavailable(record_id)) is not None:
            return PastMapAnswer("unavailable", reason)
        return PastMapAnswer("pending")

    def _map_to_show(self, record_id: int) -> StoredMap | None:
        """The kept map; of a patrol without the pins that a past version kept.

        Its places with photos only for a robot that can be asked for them.
        """
        stored = self.past_maps.get(record_id)
        if stored is not None and self.history.is_patrol(record_id):
            points = stored.points if self.source.supports_patrol_photos else ()
            return replace(stored, obstacles=None, points=points)
        return stored

    async def async_record_drawing(self, record_id: int) -> MapView:
        """Return the kept map of a record to be drawn, or why there is none.

        Out of the file that is kept beside its picture, so nothing is ever asked of the
        robot, whatever the options. Never raises.
        """
        view = await self._async_record_view(record_id)
        _LOGGER.debug(
            "Record drawing of %s: %s",
            short_id(self.duid),
            self._map_view_note(view),
        )
        return view

    async def _async_record_view(self, record_id: int) -> MapView:
        record = self.history.get(record_id)
        stored = self._map_to_show(record_id)
        if record is None or stored is None or not self.layers.has(record_id):
            return MapView(MapDrawingNone("no_data"))
        is_patrol = self.history.is_patrol(record_id)
        if stored.obstacles is None and not is_patrol:
            # Only a rotated map of a clean is kept without them.
            return MapView(MapDrawingNone("rotated"))
        items = [] if stored.obstacles is None else stored.obstacles["items"]
        data = await self.layers.async_read_bytes(record_id)
        if data is None:
            return MapView(MapDrawingNone("unreadable"))
        kind = record.clean_type
        return await self.hass.async_add_executor_job(
            record_view,
            data,
            RecordOf(
                flag=record.map_flag or 0,
                is_patrol=is_patrol,
                of_zones=kind is RoborockCleanType.draw_zone,
                of_rooms=kind is RoborockCleanType.select_zone,
                pins=tuple(
                    MapObstacle(
                        None,
                        None,
                        item["key"],
                        item["code"],
                        item["accuracy"],
                        item["x"],
                        item["y"],
                    )
                    for item in items
                ),
            ),
        )

    async def async_past_map(  # noqa: PLR0911 - one return per reason
        self, record_id: int, fetch: bool = True
    ) -> PastMapAnswer:
        """Say where the map of a past clean or patrol stands; ``fetch`` asks for it.

        A kept map answers at once, whatever the option. Otherwise the robot is
        asked only for a record the history holds and the robot lists, with the
        option on, when nothing else of this vacuum is in flight (a past map
        request for the same record is waited for, any other request is not
        abandoned), the run's photo or map job is free and the record is read
        for good or its clean has ended (``why_not_ended``), then also while the
        dock works (never so for a patrol, nor while the robot patrols). Such a
        request is the one request of this vacuum. Never raises.
        """
        answer = self._past_map_answer(record_id, fetch)
        if isinstance(answer, PastMapAnswer):
            return answer
        if answer is None:
            started = self._start_past_map(record_id, self._begin_of(record_id))
            if started is None:
                return self._map_refused("busy", "another photo or map request runs")
            _LOGGER.debug(
                "Past map of %s: record %s asked on demand",
                short_id(self.duid),
                record_id,
            )
            answer = started
        # Waiting this way, a caller that goes away leaves the request running.
        await asyncio.wait({answer})
        if self.past_maps.get(record_id) is not None:
            return PastMapAnswer("ready")
        if self._stopped:
            return self._map_refused("unavailable", "stopping")
        if (why := self._map_given_up(record_id)) is not None:
            return self._map_refused("unavailable", f"given up: {why}")
        if (why := self._maps_unkept.get(record_id)) is not None:
            return self._map_refused("unavailable", why)
        if self._maps_stopped:
            # This request stopped them (unknown_method, or silence on a sign).
            return self._map_refused("unavailable", "maps stopped for this run")
        if (why := self._maps_silent.get(record_id)) is not None:
            return self._map_refused("busy", why)
        if record_id in self._maps_early_failed:
            return self._map_refused("busy", "no map before the record's second read")
        return self._map_refused("busy", "the request was abandoned")

    def _begin_of(self, record_id: int) -> int:
        record = self.history.get(record_id)
        return record.begin if record is not None and record.begin else record_id

    def _past_map_answer(  # noqa: PLR0911 - one return per reason
        self, record_id: int, fetch: bool
    ) -> PastMapAnswer | asyncio.Task[None] | None:
        """The answer that needs no request, or the job to wait for, or ``None``.

        ``None``: nothing stands in the way and a request is to be started.
        """
        if self._stopped:
            return self._map_refused("unavailable", "stopping")
        if self.history.get(record_id) is None:
            return self._map_refused("unavailable", "not in the history")
        if self._map_to_show(record_id) is not None:
            return PastMapAnswer("ready")
        if (refusal := self._map_unavailable(record_id)) is not None:
            return self._map_refused("unavailable", refusal)
        if not fetch:
            return PastMapAnswer("pending")
        if (task := self._map_task) is not None and self._map_record == record_id:
            _LOGGER.debug(
                "Past map of %s: record %s waits for the same request",
                short_id(self.duid),
                record_id,
            )
            return task
        if (refusal := self._map_busy(record_id)) is not None:
            return self._map_refused("busy", refusal)
        return None

    def _map_unavailable(self, record_id: int) -> str | None:  # noqa: PLR0911 - one return per reason
        """Why no map of this record will be fetched in this run, if anything."""
        if not self._maps_on():
            return REASON_SAVING_OFF
        if not self.source.supports_past_maps:
            return "robot or library has no past maps"
        if (why := self._map_given_up(record_id)) is not None:
            return f"given up: {why}"
        if self._maps_stopped:
            return "maps stopped for this run"
        if not self.history.readable:
            return "history not readable"
        if not self.past_maps.readable:
            return "map index unreadable"
        # An id the robot does not list makes it time out: never asked.
        if not self.history.is_listed(record_id):
            return "not listed by the robot"
        return None

    def _map_busy(self, record_id: int) -> str | None:  # noqa: PLR0911 - one return per reason
        """Why a request for this record may not go out now, if anything."""
        if (reason := self._on_demand_blocker(record_id)) is not None:
            return reason
        if self._photo_task is not None:
            return f"{self._photo_kind} request in flight"
        if self._map_task is not None:
            return "past map request for another record in flight"
        final = self.history.is_final(record_id)
        if self.history.is_patrol(record_id):
            if is_on_patrol(self.coordinator.properties_api.status):
                return "the robot is on patrol"
            if not final:
                return "a patrol that is not read for good yet"
        if not final and (
            why := self._activity.why_not_ended(
                self.live.timeline, self._begin_of(record_id)
            )
        ):
            return f"the record is read again after the dock work: {why}"
        # During a pause only as its probe.
        return self.photos.pause_blocker()

    def _map_refused(self, status: PastMapStatus, reason: str) -> PastMapAnswer:
        _LOGGER.debug("Past map of %s: not requested: %s", short_id(self.duid), reason)
        return PastMapAnswer(status, reason)

    async def async_control[T](
        self,
        job: Callable[[], Coroutine[Any, Any, T]],
        *,
        kind: str = "control",
        waits: bool = False,
    ) -> T | ControlSlotRefusal:
        """Run a user's control in the control slot of this vacuum.

        One control at a time. While another holds the slot, one that may wait
        (``waits``) takes the one waiting place and is handed the slot as that
        one ends; any other is ``busy``. A read for the card in the slot is
        waited for by every control. The slot is
        taken as the control arrives, before any wait: from then on no read of
        ours starts. The control then waits until ``CONTROL_SPACING_SECONDS``
        passed since the last one ended. A background history
        request is abandoned, and the control waits for it to end; a live read,
        the map refresh after a clean, a photo (background or tap), a past map
        or a record on demand is waited for, all within one budget of
        ``CONTROL_WAIT_SECONDS`` from the arrival, the wait for the slot and the
        spacing included (a wait on the user's request, not a timer), else the
        answer is ``busy``; a spacing once begun is kept in full. A stop or core's
        loss of the vacuum meanwhile sends nothing, and the job checks the
        robot's state itself, so after the wait. The pause of
        photo and map requests does not hold a control back, and nothing of a
        control counts in it: the job sends through the source, never through
        the photo collector. A caller
        that goes away while the job runs leaves it running; a stop cancels it.

        ``kind``: another job than a control (the card's read of the cleaning
        sequence) holds the slot the same way, but is not spaced from a control,
        does not space the next one, abandons no history request and never waits
        for the slot, except that the card's reads (``CARD_READS``) wait for each
        other, within the same time and without the waiting place.
        """
        control = kind == "control"
        end = asyncio.get_running_loop().time() + CONTROL_WAIT_SECONDS
        if (refusal := await self._control_take(kind, waits, end)) is not None:
            return refusal
        # From here on the slot is ours, until ``_control_release``.
        try:
            if control and not self._history_on_demand:
                self._abandon_history()
            reason = await self._control_wait(end, spaced=control)
        except BaseException:
            self._control_release()
            raise
        if not self._stopped and not self.core_available:
            # Core lost the vacuum while the control waited: nothing is sent.
            self._control_release()
            return ControlSlotRefusal("unavailable", "last core update failed")
        if reason is not None:
            self._control_release()
            code: Literal["busy", "unavailable"] = (
                "unavailable" if self._stopped else "busy"
            )
            return ControlSlotRefusal(code, reason)
        run = job()
        try:
            task = self.entry.async_create_background_task(
                self.hass, run, f"{DOMAIN} control {short_id(self.duid)}"
            )
        except Exception as err:
            run.close()
            self._control_release()
            return ControlSlotRefusal(
                "unavailable", f"not started: {type(err).__name__}"
            )
        if task.done():
            self._control_release()
        else:
            self._control_task = task
            task.add_done_callback(self._control_finished)
        # Waiting this way, a caller that goes away leaves the control running.
        await asyncio.wait({task})
        if task.cancelled():
            return ControlSlotRefusal("unavailable", "stopping")
        return task.result()

    def _control_refusal(self) -> ControlSlotRefusal | None:
        """Why a control may not take the slot now, if anything."""
        if self._stopped:
            return ControlSlotRefusal("unavailable", "stopping")
        if not self.core_available:
            return ControlSlotRefusal("unavailable", "last core update failed")
        return None

    async def _control_take(
        self, kind: str, waits: bool, end: float
    ) -> ControlSlotRefusal | None:
        """Take the slot at once, or in turn where the job may wait; else why not."""
        if (refusal := self._control_refusal()) is not None:
            return refusal
        if (
            self._control_pending
            and self._control_kind in CARD_READS
            and kind in CARD_READS
            and not await self._control_freed(end)
        ):
            # Another job may have it by now than the one that was waited for.
            return ControlSlotRefusal("busy", f"{self._control_kind} in flight")
        # A stop or a lost core during that wait is told by the caller's checks.
        if not self._control_pending:
            self._control_pending = True
            self._control_kind = kind
            return None
        if kind == "control" and (waits or self._control_kind != "control"):
            return await self._control_turn(end)
        return ControlSlotRefusal("busy", "another control in flight")

    async def _control_freed(self, end: float | None) -> bool:
        """Wait until nothing holds the control slot; False when out of time.

        Takes no waiting place: a control that waits is handed the slot first, and
        this goes on waiting. ``end``: on the event loop's clock, ``None``: however
        long it takes. The caller takes the slot at once, before anything else runs.
        """
        while self._control_pending:
            self._control_free.clear()
            try:
                async with asyncio.timeout_at(end):
                    await self._control_free.wait()
            except TimeoutError:
                return not self._control_pending
        return True

    async def _control_turn(self, end: float) -> ControlSlotRefusal | None:
        """Wait in the one waiting place until the slot is handed over.

        ``None``: this control owns the slot now. ``end``: when it gives up, on
        the event loop's clock. Whether it owns the slot is told by its future,
        never by how the wait ended: the slot may be handed over in the same
        turn of the loop as the timeout or the cancel.
        """
        if self._control_waiter is not None:
            return ControlSlotRefusal("busy", "another control waits")
        loop = asyncio.get_running_loop()
        waiter: asyncio.Future[bool] = loop.create_future()
        self._control_waiter = waiter
        holder = self._control_kind
        what = "another control" if holder == "control" else holder
        _LOGGER.debug("Control of %s waits for %s", short_id(self.duid), what)
        try:
            await asyncio.wait({waiter}, timeout=end - loop.time())
        except BaseException:
            if self._control_handed(waiter):
                self._control_release(ran=False)
            raise
        if self._control_handed(waiter):
            return None
        # Stopping or core lost, else out of time.
        return self._control_refusal() or ControlSlotRefusal(
            "busy", f"{what} in flight"
        )

    def _control_handed(self, waiter: asyncio.Future[bool]) -> bool:
        """Whether the slot was handed to this waiter; if not, it waits no more."""
        if waiter.done():
            return waiter.result()
        self._control_waiter = None
        return False

    def _abandon_history(self) -> None:
        """Abandon the background history request for a control, if one runs.

        It holds the vacuum's request slot until its own request ended, also
        when the control gave up waiting for it: nothing of ours starts beside it.
        """
        task = self._history_task
        if task is None:
            return
        self._abandoned_task = task
        self._cancel_history("control")
        task.add_done_callback(self._abandoned_done)

    def _abandoned_done(self, task: asyncio.Task[Any]) -> None:
        if self._abandoned_task is task:
            self._abandoned_task = None
        if self._stopped or self._control_pending:
            return  # the control that abandoned it, or the next one, goes on
        _LOGGER.debug("Abandoned history request of %s ended", short_id(self.duid))
        self._control_done()  # what waited for it goes now

    def _control_waits_for(self) -> dict[str, asyncio.Task[Any]]:
        """The requests in flight that a control waits for, by kind."""
        own: dict[OwnRequest, str] = {
            "live read": "live timeline read",
            "current map": "current map refresh",
            "core refresh": "core refresh",
            "abandoned history": "abandoned history request",
        }
        reads: tuple[tuple[str, asyncio.Task[Any] | None], ...] = (
            *((own[kind], task) for kind, task in self._own_requests()),
            ("record on demand", self._history_task),
            (f"{self._photo_kind} request", self._photo_task),
            ("past map request", self._map_task),
        )
        return {
            kind: task for kind, task in reads if task is not None and not task.done()
        }

    async def _control_wait(self, end: float, *, spaced: bool = True) -> str | None:
        """Wait for the spacing (``spaced``), then for the reads in flight.

        ``None`` once the control may go, else why not: the first kind still in
        flight at ``end``, the end of the control's one budget, or ``stopping``.
        Measured on the event loop's clock, not the manager's.
        """
        loop = asyncio.get_running_loop()
        if spaced:
            await self._control_space()
        while not self._stopped and (pending := self._control_waits_for()):
            left = end - loop.time()
            if left <= 0:
                return f"{next(iter(pending))} in flight"
            await asyncio.wait(set(pending.values()), timeout=left)
        return "stopping" if self._stopped else None

    async def _control_space(self) -> None:
        """Wait for the rest of the spacing after the last control, or a stop."""
        if self._control_ended is None:
            return
        rest = self._control_ended + CONTROL_SPACING_SECONDS - time.monotonic()
        if rest <= 0:
            return
        _LOGGER.debug(
            "Control of %s waits %.1f s after the last one", short_id(self.duid), rest
        )
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout(rest):
                await self._stopping.wait()

    def _control_finished(self, task: asyncio.Task[Any]) -> None:
        if self._control_task is task:
            self._control_task = None
        self._control_release()

    def _control_release(self, *, ran: bool = True) -> None:
        """Give the slot to the control that waits, else free it (once per control).

        Handed over it is never free in between, so that no request of ours slips
        in. Freed, what waited for it starts now. ``ran``: whether the spacing of
        the next control counts from now; not from a control that went away as it
        was handed the slot.
        """
        if ran and self._control_kind == "control":
            self._control_ended = time.monotonic()
        self._control_kind = "control"  # only a control waits
        waiter, self._control_waiter = self._control_waiter, None
        if waiter is not None and not waiter.done():
            waiter.set_result(True)
            return
        self._control_pending = False
        self._control_free.set()
        if not self._stopped:
            self._control_done()

    def _control_done(self) -> None:
        """A due live read (or the closing read), map refresh, photo and history go on.

        At once, not with the next core update, in that order and under their
        own gates; past maps wait for it.
        """
        try:
            self._schedule()
        except Exception as err:  # as in a core update: log, never raise
            _LOGGER.debug(
                "Live timeline read of %s after the control skipped: %s",
                short_id(self.duid),
                type(err).__name__,
            )
        self._schedule_core_refresh()  # never raises
        self._schedule_dock_map()  # never raises
        try:
            self._schedule_photos()
        except Exception as err:  # as in a core update: log, never raise
            self._photo_failed = True
            _LOGGER.debug(
                "Obstacle photo request of %s after the control skipped: %s",
                short_id(self.duid),
                type(err).__name__,
            )
        try:
            self._schedule_history()
        except Exception as err:  # as in a core update: log, never raise
            _LOGGER.debug(
                "History request of %s after the control skipped: %s",
                short_id(self.duid),
                type(err).__name__,
            )

    def _observe_dock(self, now: float) -> None:
        """Note the first status on the dock after a clean (logged once)."""
        if self._dock_map.observe(
            self.coordinator.properties_api.status, now, dt_util.utcnow()
        ):
            _LOGGER.debug(
                "Map of %s: charging after the clean; refresh due in %d s",
                short_id(self.duid),
                DOCK_MAP_DELAY_SECONDS,
            )

    def _disarm_dock_map(self, reason: str) -> None:
        """Forget the map refresh after a clean, if it was still to come."""
        if self._dock_map.disarm():
            self._dock_map_waits = None
            self._log_map_skipped(_AFTER_CLEAN, reason)

    def _dock_map_blocker(self) -> str | None:
        """Which request of this vacuum the map refresh waits for, if any.

        It abandons nothing: it waits for a control, a live read, core's
        refresh when the dock is done, a history, photo or past map request,
        and goes as that request ends (its done
        callback) or at a later update. The pause of photo and map requests
        does not hold it.
        """
        if self._control_pending:
            return REASON_CONTROL
        requests = (
            *(
                (_OWN_REQUEST_BUSY[kind], task)
                for kind, task in self._own_requests()
                if kind != "current map"
            ),
            ("history request in flight", self._history_task),
            (f"{self._photo_kind} request in flight", self._photo_task),
            ("past map request in flight", self._map_task),
        )
        return next((why for why, task in requests if task is not None), None)

    @callback
    def _note_map_save(self) -> None:
        """The vacuum told that its map was saved (a push; sends nothing)."""
        if self._stopped:
            return
        if self._saved_map.note(time.monotonic()):
            _LOGGER.debug(
                "Map of %s: the vacuum saved its map; refresh due %d s after the "
                "last save",
                short_id(self.duid),
                SAVED_MAP_DELAY_SECONDS,
            )

    def _saved_map_due(self, now: float) -> float | None:
        """When the map was last saved, if the refresh after that is due.

        While a clean is open or the robot patrols it is dropped: core reads the
        map itself then, and once more after it.
        """
        saved = self._saved_map
        if saved.saved is None:
            return None
        if self._activity.was_active:
            reason = "a clean is open"
        elif is_on_patrol(self.coordinator.properties_api.status):
            reason = "the robot is on patrol"
        else:
            return saved.saved if saved.due(now) else None
        saved.disarm()
        self._dock_map_waits = None
        self._log_map_skipped(_AFTER_SAVE, reason)
        return None

    def _saved_map_blocker(self) -> str | None:
        """What the refresh after a save waits for, besides other requests."""
        if self._dock_map.armed:
            return "the refresh after the clean goes first"
        # It stays due: the zones drawn meanwhile are shown once it is back.
        return None if self.core_available else "the vacuum is unavailable"

    def _log_map_skipped(self, why: _MapRefreshReason, reason: str) -> None:
        _LOGGER.debug(
            "Map of %s: refresh after %s skipped: %s",
            short_id(self.duid),
            why.after,
            reason,
        )

    def _dock_map_skip(self, docked: datetime | None) -> str | None:
        """Why the due map refresh is not asked at all, if it is not.

        ``docked``: when the robot was first seen on the dock (UTC). Core's
        ``last_home_update`` is read here, before the request starts: the
        request sets it itself. ``None`` for a refresh after a save of the map:
        that time is the end of a read, which may have begun before the save.
        """
        if not self.core_available:
            return "the vacuum is unavailable"
        last = read_attr(self.coordinator, "last_home_update")
        if (
            docked is not None
            and isinstance(last, datetime)
            and last > docked + timedelta(seconds=DOCK_MAP_DELAY_SECONDS)
        ):
            return "core read it"
        # Else core's ``update_map`` could discover the home again, which
        # switches the robot's maps one after the other (``load_multi_map``).
        if not self.source.core_holds_every_map():
            return "core does not hold every map"
        return None

    def _schedule_dock_map(self) -> None:
        """Start the map refresh after a clean or a save, if due; never raises.

        Called on core updates (after a live read that is due) and at the end
        of a request of ours, before photos and the history. The one after a clean
        goes first.
        """
        if self._stopped or self._dock_map_task is not None:
            return
        now = time.monotonic()
        docked = self._dock_map.docked if self._dock_map.due(now) else None
        why = _AFTER_SAVE if docked is None else _AFTER_CLEAN
        try:
            if docked is not None:
                self._start_dock_map(why, now, *docked)
            elif (saved := self._saved_map_due(now)) is not None:
                self._start_dock_map(why, now, saved)
        except Exception as err:  # as in a core update: log, never raise
            _LOGGER.debug(
                "Map of %s: refresh after %s not started: %s",
                short_id(self.duid),
                why.after,
                type(err).__name__,
            )

    def _start_dock_map(
        self,
        why: _MapRefreshReason,
        now: float,
        since: float,
        docked: datetime | None = None,
    ) -> None:
        """Start the refresh that is due, unless it must wait or is not asked.

        ``since``: when the robot docked after the clean or last saved the map, on
        the monotonic clock; ``docked``: the first of these in UTC.
        """
        waits = self._dock_map_blocker()
        if waits is None and why is _AFTER_SAVE:
            waits = self._saved_map_blocker()
        if waits is not None:
            if (why, waits) != self._dock_map_waits:
                self._dock_map_waits = (why, waits)
                _LOGGER.debug(
                    "Map of %s: refresh after %s waits: %s",
                    short_id(self.duid),
                    why.after,
                    waits,
                )
            return
        # Once per clean or series of saves, whatever comes of it; first, so that
        # the core update the request itself sets off does not start it again.
        (self._dock_map if why is _AFTER_CLEAN else self._saved_map).disarm()
        self._dock_map_waits = None
        if (reason := self._dock_map_skip(docked)) is not None:
            self._log_map_skipped(why, reason)
            return
        if why is _AFTER_SAVE:
            self._saved_map.began(now)
        elif self._saved_map.covered_by(now):
            self._log_map_skipped(_AFTER_SAVE, "the refresh after the clean reads it")
        run = self._refresh_dock_map(why, since)
        try:
            # Not eager: the slot is taken before any of core's code runs, so
            # that every gate sees it in the core update the request sets off.
            task = self.entry.async_create_background_task(
                self.hass,
                run,
                f"{DOMAIN} current map {short_id(self.duid)}",
                eager_start=False,
            )
        except BaseException:
            run.close()
            raise
        self._dock_map_task = task
        task.add_done_callback(self._dock_map_done)

    async def _refresh_dock_map(self, why: _MapRefreshReason, since: float) -> None:
        """Ask core for one refresh of its current map; never raises.

        Core's own ``update_map`` (the map list, the current map and its
        rooms, all reads), as core's refresh at a change of state does. The
        update of core's home trait it sets off runs ``_on_update`` inside
        this request: its new map counts as one of core's. Not asked again
        after a failure, and nothing of it counts for the photo and map pause.
        """
        short = short_id(self.duid)
        seconds = round(time.monotonic() - since)
        _LOGGER.debug(
            "Map of %s: refresh after %s asked, %d s after %s",
            short,
            why.after,
            seconds,
            why.since,
        )
        try:
            await self.coordinator.update_map()
        except Exception as err:
            _LOGGER.debug(
                "Map of %s: refresh after %s failed: %s",
                short,
                why.after,
                type(err).__name__,
            )
            return
        _LOGGER.debug(
            "Map of %s refreshed after %s, %d s after %s",
            short,
            why.after,
            seconds,
            why.since,
        )

    def _dock_map_done(self, task: asyncio.Task[None]) -> None:
        if self._dock_map_task is not task:
            return  # stopping: async_stop took it before it set anything else
        self._dock_map_task = None
        # A live read that waited goes first, then core's refresh when the dock
        # is done, a photo and the history; the past maps wait for the next
        # update.
        try:
            self._schedule()
            self._schedule_core_refresh()
            # A save that was told while this one ran, if it is due already.
            self._schedule_dock_map()
            try:
                self._schedule_photos()
            except Exception as err:  # the history goes on
                self._photo_failed = True
                _LOGGER.debug(
                    "Obstacle photo request of %s after the map refresh skipped: %s",
                    short_id(self.duid),
                    type(err).__name__,
                )
            self._schedule_history()
        except Exception as err:  # as in a core update: log, never raise
            _LOGGER.debug(
                "Requests of %s after the map refresh skipped: %s",
                short_id(self.duid),
                type(err).__name__,
            )

    def request_refresh(self) -> None:
        """Ask core to read the vacuum again, once, after a control went through.

        Core's own refresh, in the background; a failure is logged by its type.
        """

        async def refresh() -> None:
            try:
                await self.coordinator.async_request_refresh()
            except Exception as err:
                _LOGGER.debug(
                    "Read back of %s after the control failed: %s",
                    short_id(self.duid),
                    type(err).__name__,
                )

        self.entry.async_create_background_task(
            self.hass, refresh(), f"{DOMAIN} control read back {short_id(self.duid)}"
        )

    def _start_expire(self) -> None:
        """Delete the expired photos in the background, unless that runs."""
        if self._expire_task is not None:
            return
        self._expire_task = self.entry.async_create_background_task(
            self.hass,
            self.photos.async_expire(unix_now()),
            f"{DOMAIN} photo expiry {short_id(self.duid)}",
        )
        self._expire_task.add_done_callback(self._expire_done)

    def _expire_done(self, task: asyncio.Task[None]) -> None:
        if self._expire_task is task:
            self._expire_task = None

    async def _refresh(self) -> None:
        """Fetch the live timeline and publish it; failures keep the old state."""
        previous = self.live.timeline
        # Only a read made after the end of a clean can tell that it finished.
        in_tail = self._activity.in_tail
        # A timeline without a begin is empty: ask from scratch.
        current = previous if previous.begin is not None else None
        try:
            timeline = await self.source.live_timeline(current)
        except Exception as err:
            _LOGGER.debug(
                "Live timeline refresh of %s failed: %s",
                short_id(self.duid),
                type(err).__name__,
            )
            if not self._read_failed:
                _LOGGER.debug(
                    "Live timeline of %s: after a failed read the next one of the "
                    "interval waits %d s",
                    short_id(self.duid),
                    2 * LIVE_INTERVAL_SECONDS,
                )
            self._read_failed = True
            return
        self._delivered = True
        self._read_failed = False
        if self._restored and timeline.begin != self._restored_begin:
            # The steps a dropped start of ours restored stay until a clean.
            if not self._restored_logged:
                self._restored_logged = True
                _LOGGER.debug(
                    "Timeline of %s is not the one restored after the dropped "
                    "start; ignored",
                    short_id(self.duid),
                )
            return
        # First: an old timeline recognised here must not open the gate.
        old = self._activity.take_from_before(timeline)
        if in_tail and (note := self._activity.check_task_end(timeline)):
            _LOGGER.debug("History gate of %s %s", short_id(self.duid), note)
        if old:
            self._handled.keep_old(timeline)
            if not self._noted_old_timeline:
                self._noted_old_timeline = True
                _LOGGER.debug(
                    "Timeline of %s is still the one from before this clean; ignored",
                    short_id(self.duid),
                )
            return
        self._take_clean_begin(timeline.begin)
        fired = self._handled.take_new(timeline)
        self.live = replace(
            self.live,
            **self._status_fields(),
            supports_live=self.source.supports_live,
            rooms=self._read_room_names(),
            timeline=timeline,
            last_event=timeline.events[-1] if timeline.events else None,
            room_id=current_room(timeline),
        )
        self._read_to_end = timeline.complete
        _LOGGER.debug(
            "Live timeline of %s: %d events, %d new",
            short_id(self.duid),
            len(timeline.events),
            len(fired),
        )
        self._notify(fired)

    def _take_clean_begin(self, begin: int | None) -> None:
        """Note the begin of this clean's live timeline as the history limit.

        Only during a clean, and never a begin whose clean the robot lists or the
        history holds (its record's id lies 0 to ``RECORD_BEGIN_SKEW_SECONDS``
        after it), nor one up to the begin of the live
        timeline known when this clean started: that clean is finished, so the
        robot answered with its timeline still. The limit only goes up, so a
        late answer of an earlier clean does not lower it; in a routine the next
        clean may start with no idle update between them.
        """
        if (
            begin is None
            or not self._activity.was_active
            or (self._clean_begin is not None and begin <= self._clean_begin)
        ):
            return
        previous = self._begin_before_clean
        if (previous is not None and begin <= previous) or self._finished_clean_known(
            begin
        ):
            if begin != self._refused_begin:
                self._refused_begin = begin
                _LOGGER.debug(
                    "Live timeline of %s begins at %s, a finished clean; "
                    "the history waits",
                    short_id(self.duid),
                    begin,
                )
            return
        self._clean_begin = begin
        _LOGGER.debug(
            "History of %s: records from %s on belong to the clean in progress",
            short_id(self.duid),
            begin,
        )

    def _finished_clean_known(self, live_begin: int) -> bool:
        """Whether the history holds or the robot lists the clean of a live begin.

        Its record may begin a moment after the live timeline (``begin_matches``,
        a second on a Saros), so every id listed or held is matched by that rule.
        """
        known = {
            *self.history.listed_ids(),
            *(e.record_id for e in self.history.entries()),
        }
        return any(begin_matches(live_begin, record_id) for record_id in known)

    def _forget_clean_begin(self) -> None:
        """A clean started or ended: the begin of the clean in progress is unknown."""
        self._clean_begin = None
        self._refused_begin = None

    def _notify(self, fired: tuple[CleanTimelineEvent, ...]) -> None:
        for listener in tuple(self._listeners):
            try:
                listener(self.live, fired)
            except Exception:
                _LOGGER.exception("A live clean listener failed")

    async def async_stop(self) -> None:
        """Stop collecting. Safe to call more than once or before the start ends."""
        self._stopped = True
        self._stopping.set()
        if self._control_waiter is not None and not self._control_waiter.done():
            self._control_waiter.set_result(False)  # it answers at once
        self._activity.stop()
        self._dock_map.disarm()
        self._saved_map.disarm()
        self._core_refresh_due = False
        action = self._action_task
        self._forget_action_read()
        unsubscribe, self._unsubscribe_updates = self._unsubscribe_updates, None
        if unsubscribe is not None:
            unsubscribe()
        unwatch, self._unsubscribe_map_saves = self._unsubscribe_map_saves, None
        if unwatch is not None:
            unwatch()
        expire, self._expire_task = self._expire_task, None
        rows, self._rows_task = self._rows_task, None
        device_reads, schedule_reads = self._device_read_task, self._schedule_task
        self._device_queue, self._device_series = {}, {}
        for unsubscribe_rows in self._unsubscribe_rows:
            unsubscribe_rows()
        self._unsubscribe_rows = []
        own = dict(self._own_requests())
        dock_map, self._dock_map_task = self._dock_map_task, None
        # Core's refresh is waited for, not cancelled: a cancel inside core's
        # ``_async_refresh`` would mark core's vacuum as failed until its next
        # poll. It ends within core's own request timeouts.
        self._core_refresh_task = None
        tasks: set[asyncio.Task[Any]] = {
            task
            for task in (
                *own.values(),
                self._history_task,
                self._photo_task,
                self._map_task,
                expire,
                rows,
                action,
                device_reads,
                schedule_reads,
            )
            if task
        }
        if dock_map is not None:
            dock_map.cancel()
        self._cancel_refresh()
        self._cancel_history("stop")
        self._cancel_photo("stop")
        self._cancel_map("stop")
        # A control's command that is not sent yet is dropped; one that was sent
        # is not waited for (its answer would change nothing here).
        control, self._control_task = self._control_task, None
        for job in (control, expire, rows, device_reads, schedule_reads):
            if job is not None:
                job.cancel()
        self.photos.clear_held()
        self.patrol_photos.clear()
        if tasks:
            await asyncio.wait(tasks)
        # The store outlives this manager: nothing of it may call a stopped one.
        unsubscribe_maps, self._unsubscribe_maps = self._unsubscribe_maps, None
        if unsubscribe_maps is not None:
            unsubscribe_maps()
        # A photo write outlives its cancelled job; it ends before this returns.
        await self.photos.store.async_flush()
        await self.past_maps.async_flush()
        await self.layers.async_flush()
        await self.clean_rows.async_flush()
        await self.history.async_stop()
        _LOGGER.debug("Manager for %s stopped", short_id(self.duid))


def async_get_managers(hass: HomeAssistant) -> list[VacuumManager]:
    """Return the managers of all loaded entries of this integration."""
    return [
        manager
        for entry in hass.config_entries.async_loaded_entries(DOMAIN)
        for manager in entry.runtime_data
    ]
