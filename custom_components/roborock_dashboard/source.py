"""Seam between the integration and where clean data comes from."""

import asyncio
import json
import logging
import re
import time
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field, fields, replace
from datetime import datetime
from functools import partial
from typing import Any, Final, Protocol

from roborock.data.v1.v1_code_mappings import RoborockDockState, RoborockDockTypeCode
from roborock.device_features import PRODUCT_FEATURE_MAP
from roborock.devices.rpc.v1_channel import (
    BlobRpcChannel,
    RpcChannel,
    RpcStrategy,
)
from roborock.devices.traits.v1.obstacle_photos import parse_photo_data
from roborock.exceptions import (
    RoborockConnectionException,
    RoborockException,
    RoborockTimeout,
    RoborockUnsupportedFeature,
)
from roborock.protocols.a01_protocol import (
    decode_rpc_response as decode_a01_response,
)
from roborock.protocols.a01_protocol import encode_mqtt_payload
from roborock.protocols.v1_protocol import (
    BlobResponse,
    RequestMessage,
    ResponseMessage,
    SecurityData,
    V1RpcChannel,
    decode_rpc_response,
)
from roborock.roborock_message import (
    RoborockDataProtocol,
    RoborockDyadDataProtocol,
    RoborockMessage,
    RoborockMessageProtocol,
)
from roborock.roborock_typing import RoborockCommand
from roborock.util import RoborockLoggerAdapter

from .activity import read_attr
from .const import CAMERA_HOLD_SECONDS, SEND_ONCE_SECONDS
from .parsing import (
    BlobRefused,
    CleanRecordDetail,
    CleanTimeline,
    CleanTimelineEvent,
    CleanTimelineEventType,
    CleanTimelineParseError,
    MapDrawing,
    MapFileParseError,
    MapObstacles,
    MapRooms,
    ObstaclePhotoRef,
    PastMap,
    PastMapUnavailable,
    PatrolPoint,
    TimelinePage,
    create_blob_response_decoder,
    cut_layers,
    is_rotated_map,
    map_obstacles,
    obstacle_photo_refs,
    parse_record_response,
    parse_timeline_page,
    past_map_from_content,
    read_map_drawing,
    read_map_rooms,
    read_patrol_points,
    split_patrol_photos,
    without_clean_marks,
)
from .parsing.camera_status import parse_camera_status
from .parsing.clean_modes import (
    CUSTOM_MODE_UNSUPPORTED_MODELS,
    SOFT_CLEAN_MODE_MODELS,
    CleanModeFeatures,
    CleanStatus,
    get_app_modes,
    parse_clean_status,
    product_nickname,
)
from .parsing.device_settings import (
    CLEAN_DIRECTION_SETTING,
    NO_PHOTO_CONSENT_MODELS,
    REMOVE_MOP_SETTING,
    SIDE_BRUSH_SETTING,
    WIRES_SETTING,
    DeviceAnswer,
    DeviceFacts,
    DeviceParams,
    DeviceValues,
    ReadName,
    RobotStatus,
    parse_button_light,
    parse_carpet_boost,
    parse_carpet_clean_mode,
    parse_cleaning_fluid,
    parse_dnd,
    parse_dryer,
    parse_offline_map,
    parse_robot_location,
    parse_robot_status,
    parse_setting_status,
    parse_switch_status,
    parse_voice_assistant,
    parse_water_temperature,
    period_text,
)
from .parsing.dock_task import DockTask
from .parsing.room_settings import RoomTable, parse_room_settings
from .parsing.schedules import UnsureSave
from .parsing.timers import (
    CleanTimer,
    UnreadTimer,
    parse_robot_init,
    parse_timer_detail,
    parse_timer_summary,
    parse_timezone,
)
from .parsing.wet_dry import PART_LIFE_MINUTES, WetDryDp
from .parsing.wet_dry_commands import WRITABLE
from .quiet_replies import Later, QuietReplies, reply_id
from .util import short_id

_LOGGER = logging.getLogger(__name__)

LARGE_PHOTO_TYPE = 0  # The app's large view; the library only asks for the small one.
# Bit 10 of the status's camera_status: the app's obstacle photo setting.
OBSTACLE_PHOTOS_BIT = 1 << 10
# Bit 0 of it: whether the robot recognizes obstacles at all.
RECOGNITION_BIT = 1
# Bit of the feature text: several periods of do not disturb. No field of the library
# has it, so it is taken from the account's copy of the text.
DND_LIST_BIT = 140
# What the vacuum pushes in ``ADDITIONAL_PROPS`` when its map was saved: after a change
# of the zones or walls in the app, but also as the drying starts. Seen in the logs of
# a Saros; the other values there tell that it cleans, returns, patrols or rests.
MAP_SAVED = 4
# The notice whether the vacuum itself is connected: plain JSON, and no member of the
# library's ``RoborockMessageProtocol``.
ONLINE_PROTOCOL: Final = 500
# The data points above it are details of the network and the account of a wet-dry
# vacuum: never asked, passed on or logged. With one exception, only read and never
# logged: the schedule that the app keeps on the vacuum.
MAX_WET_DRY_DP: Final = 9999
WET_DRY_SCHEDULE_DP: Final = int(RoborockDyadDataProtocol.SCHEDULE_TASK)
LIVE_COMMAND = "get_rt_clean_detail"
MAX_PAGES = 20
NO_MAP = 63  # The map flag of "no map".
# Not among the library's commands. The small photos: the large ones were not tried.
PATROL_PHOTO_COMMAND = "get_patrol_photo"
SMALL_PHOTO_TYPE = 1
RECORD_COMMAND = "get_clean_record"
TIMELINE_COMMAND = "get_clean_detail"
# The writes that the vacuum usually does not answer over the local connection, but does
# over the cloud: asked the library's usual way, over the local one first, such a write
# takes over 10 s and goes out twice.
_MQTT_COMMANDS: Final = frozenset({"set_clean_sequence", "set_customize_clean_mode"})
# The settings that core does not read, and the robot's location: the command, its
# parameters and the parser of the answer. A text: not among the library's commands.
DEVICE_READS: Final[
    dict[
        ReadName,
        tuple[
            RoborockCommand | str,
            DeviceParams | None,
            Callable[[object], DeviceAnswer],
        ],
    ]
] = {
    "wash_water_temperature": (
        RoborockCommand.GET_WASH_WATER_TEMPERATURE,
        None,
        parse_water_temperature,
    ),
    "cleaning_fluid": (
        RoborockCommand.GET_AUTO_DELIVERY_CLEANING_FLUID,
        None,
        parse_cleaning_fluid,
    ),
    "dryer": (RoborockCommand.APP_GET_DRYER_SETTING, None, parse_dryer),
    "robot_location": (RoborockCommand.APP_GET_INIT_STATUS, [], parse_robot_location),
    "carpet_clean_mode": (
        RoborockCommand.GET_CARPET_CLEAN_MODE,
        [],
        parse_carpet_clean_mode,
    ),
    "switch_status": (RoborockCommand.GET_PROP, ["get_status"], parse_switch_status),
    "carpet_boost": (RoborockCommand.GET_CARPET_MODE, [], parse_carpet_boost),
    "carpet_deep_clean": (
        RoborockCommand.APP_GET_CARPET_DEEP_CLEAN_STATUS,
        {},
        parse_setting_status,
    ),
    "carpet_side_brush": (
        RoborockCommand.APP_GET_ROBOT_SETTING,
        {"name": SIDE_BRUSH_SETTING},
        parse_setting_status,
    ),
    "carpet_wires": (
        RoborockCommand.APP_GET_ROBOT_SETTING,
        {"name": WIRES_SETTING},
        parse_setting_status,
    ),
    "clean_direction": (
        RoborockCommand.APP_GET_ROBOT_SETTING,
        {"name": CLEAN_DIRECTION_SETTING},
        parse_setting_status,
    ),
    "remove_mop": (
        RoborockCommand.APP_GET_ROBOT_SETTING,
        {"name": REMOVE_MOP_SETTING},
        parse_setting_status,
    ),
    "side_brush_reach": (
        RoborockCommand.GET_RIGHT_BRUSH_STRETCH_STATUS,
        {},
        parse_setting_status,
    ),
    "mop_reach": (
        RoborockCommand.GET_STRETCH_TAG_STATUS,
        {},
        parse_setting_status,
    ),
    "gap_clean": (
        RoborockCommand.GET_GAP_DEEP_CLEAN_STATUS,
        {},
        parse_setting_status,
    ),
    "heavy_dirt": (
        RoborockCommand.GET_DIRTY_OBJECT_DETECT_STATUS,
        {},
        parse_setting_status,
    ),
    "pet_things": (
        RoborockCommand.GET_PET_SUPPLIES_DEEP_CLEAN_STATUS,
        {},
        parse_setting_status,
    ),
    "voice_assistant": ("get_voice_service_switch", [], parse_voice_assistant),
    "assistant_light": (
        RoborockCommand.GET_AP_MIC_LED_STATUS,
        {},
        parse_setting_status,
    ),
    "button_light": (RoborockCommand.GET_LED_STATUS, [], parse_button_light),
    "offline_map": (RoborockCommand.GET_OFFLINE_MAP_STATUS, {}, parse_offline_map),
    # Core reads it too, but drops what is suppressed.
    "dnd": (RoborockCommand.GET_DND_TIMER, [], parse_dnd),
}


@dataclass(frozen=True)
class CameraHold:
    """The camera word as the robot told it, shown while core has an older one."""

    word: int
    # What core may still show meanwhile: its word at that moment, and the one held
    # before (the word read before a write).
    before: frozenset[int | None]
    since: float  # ``time.monotonic()``


@dataclass
class RobotRun:
    """What a source learned of its robot for the whole run of Home Assistant.

    Made by the manager, in ``hass.data`` by vacuum hash and in memory only: a reload
    keeps it and a restart clears it.
    """

    # The robot's region (``de``), from an ``app_get_init_status`` of the run.
    location: str | None = None
    # From the same answer: 0 when the robot itself keeps its schedules.
    featureset: int | None = None
    # Whether that read was sent, answered or not: the settings of the rooms do not
    # ask for it again (``VacuumManager``).
    location_asked: bool = False
    # Here, as a change of any option reloads the entry.
    camera_hold: CameraHold | None = None
    # The saves of a schedule that no read confirmed yet, by its id.
    unsure_saves: dict[str, UnsureSave] = field(default_factory=dict)


class HistoryTimelineUnsupported(Exception):
    """The robot cannot report the timeline of a past clean."""


class LiveTimelineUnsupported(Exception):
    """The robot cannot report a live clean timeline."""


class MapRotated(Exception):
    """The current map is rotated, so its obstacles cannot be placed on it."""


class PastMapsUnsupported(Exception):
    """The map of a past clean cannot be asked, with this library or robot."""


class PastMapsRefused(Exception):
    """The robot answered that it does not know the past map command."""


class PhotoMissing(Exception):
    """The robot answered that it has no such photo (an empty answer)."""


class PhotoNotSent(Exception):
    """The robot confirmed a photo request, but no whole photo came in time."""


class PhotoRefused(Exception):
    """The robot answered a photo request with an error or an unreadable answer.

    The message is the kind of answer, never what the robot sent.
    """


class PhotosUnsupported(Exception):
    """Photos of obstacles cannot be asked, of this robot or with this library."""


class RobotTimeout(Exception):
    """A request to the robot was not answered in time."""


class PhotoTimeout(RobotTimeout):
    """A request about the obstacle photos was not answered in time."""


class ControlTimeout(RobotTimeout):
    """A control command was not answered in time: it may have been carried out."""


class ControlAnswerError(Exception):
    """The robot answered a control command with an error.

    The message is the type of the library's error, never what the robot sent.
    """


@dataclass(frozen=True)
class ControlFeatures:
    """What the robot reports of the features the controls depend on; no request.

    ``segment_clean_options``: robot feature 114 (the app's ``isSupportFeature``),
    a member of ``feature_info``. ``clean_modes``: the features of the cleaning
    settings, under the library's names (robot feature 118 for
    ``is_set_clean_motor_mode_supported``, the model lists of
    ``parsing/clean_modes.py`` for the custom and the gentle mode). ``model``:
    the product model (``roborock.vacuum.a144``), ``None`` when core has none.
    ``is_exact_custom_mode_supported``: the library's field of that name (bit 47
    of the new feature string); on such a robot the app cleans rooms in custom
    mode with each room's own settings, and zones with theirs, by commands of
    their own (``custom_start``).
    ``is_order_clean_supported``: the library's field of that name (robot
    feature 123): the robot keeps a cleaning order of the rooms.
    ``is_dynamically_skip_clean_zone_supported`` and
    ``is_dynamically_add_clean_zones_supported``: the library's fields of those
    names (two bits of the new feature string): during a clean the robot skips the
    place it cleans, and takes one more area.
    ``is_clean_carousel_self_clean_supported``, of the dock's features, and
    ``is_left_water_drain_supported``, of the robot's: the library's fields of those
    names: the dock cleans its tray, and the robot drains its tank into the dock.
    ``is_custom_clean_mode_count_supported`` and ``is_max_zone_opened_supported``:
    the library's fields of those names (bits 51 and 77 of the new feature string):
    the settings of a room have its passes, and more than 16 rooms may have some.
    ``is_support_fetch_timer_summary`` and ``is_multi_map_segment_timer_supported``:
    the library's fields of those names (robot feature 122, and 4096 of the new
    feature number): the schedules are read one by one, and one with rooms names
    its map.
    """

    segment_clean_options: bool
    clean_modes: CleanModeFeatures
    model: str | None
    is_exact_custom_mode_supported: bool = False
    is_order_clean_supported: bool = False
    is_dynamically_skip_clean_zone_supported: bool = False
    is_dynamically_add_clean_zones_supported: bool = False
    is_clean_carousel_self_clean_supported: bool = False
    is_left_water_drain_supported: bool = False
    is_custom_clean_mode_count_supported: bool = False
    is_max_zone_opened_supported: bool = False
    is_support_fetch_timer_summary: bool = False
    is_multi_map_segment_timer_supported: bool = False

    @property
    def room_settings(self) -> bool:
        """Whether the robot keeps settings of each room: it has the mode for them.

        Not the library's ``is_customized_clean_supported``, which is off for robots
        that have the mode, nor ``is_custom_mode_supported`` alone, which a robot
        that cannot mop may have too.
        """
        return "custom" in get_app_modes(self.clean_modes)

    @property
    def custom_start(self) -> bool:
        """Whether chosen rooms and zones can be started with settings of their own."""
        return self.room_settings and self.is_exact_custom_mode_supported

    @property
    def dock_tasks(self) -> tuple[DockTask, ...]:
        """The jobs the dock can be told to do, in the order to show them."""
        has: dict[DockTask, bool] = {
            "clean_tray": self.is_clean_carousel_self_clean_supported,
            "drain_tank": self.is_left_water_drain_supported,
        }
        return tuple(task for task, supported in has.items() if supported)


# Robot features (the app's ``isSupportFeature``), listed in ``feature_info``.
FEATURE_SEGMENT_CLEAN_OPTIONS = 114
FEATURE_CLEAN_MOTOR_MODE = 118


class TimelineIncomplete(Exception):
    """The timeline of a past clean could not be read to its end.

    The message says why, never what the robot sent.
    """


class CleanDataSource(Protocol):
    """Where clean data comes from (raw commands now, a library later)."""

    @property
    def supports_dust_count(self) -> bool:
        """Whether the dust value of a record counts the dust emptyings.

        If not, a value above 0 only says that the dust bin was emptied.
        """
        ...

    @property
    def supports_history(self) -> bool:
        """Whether the timelines of past cleans can be read."""
        ...

    @property
    def supports_live(self) -> bool:
        """Whether the live timeline of a running clean can be read."""
        ...

    @property
    def supports_photos(self) -> bool:
        """Whether the photos of obstacles can be read."""
        ...

    @property
    def supports_patrol_photos(self) -> bool:
        """Whether the photos of a patrol can be asked: the robot goes on patrols."""
        ...

    @property
    def supports_past_maps(self) -> bool:
        """Whether the map of a past clean can be read (the map channel is set up)."""
        ...

    @property
    def dock_has_tray(self) -> bool:
        """Whether the dock has a cleaning tray, which the strainer is called then.

        Read from the library's features of the dock, without a request.
        """
        ...

    @property
    def reports_unsaved_map(self) -> bool:
        """Whether the robot tells why its map is not saved; no request."""
        ...

    def quiet_hours(self) -> tuple[str, str] | None:
        """The hours of do not disturb in core while it is on; no request.

        ``None`` while it is off, whose hours are what is left of an earlier period.
        """
        ...

    def waits_off_peak(self) -> bool:
        """Whether the robot waits for its off-peak hours to charge; no request.

        Only while core has a period that is on: else there is nothing to wait for.
        """
        ...

    async def live_timeline(self, current: CleanTimeline | None) -> CleanTimeline:
        """Return the live timeline updated from ``current`` (incremental).

        An answer cut short is returned as far as it came, not ``complete``.
        """
        ...

    async def record_map(self, begin: int, *, patrol: bool = False) -> PastMap:
        """Fetch the map of one past clean or patrol, its picture and obstacles.

        One read-only request, ``get_clean_record_map`` with the record's own
        ``begin`` as ``start_time``, over the map channel; core's own map is not
        changed. Without ``supports_past_maps`` it raises ``PastMapsUnsupported``
        and sends nothing. ``PastMapUnavailable`` is raised for an answer that
        is not bytes or has no picture (``empty``) and for one that cannot be
        read as a map (``unparseable``). ``PastMapsRefused`` is raised when the
        robot does not know the command (``unknown_method``). ``RobotTimeout``
        is raised if the request is not answered in time, and
        ``PastMapUnavailable`` (``error answer``) for another error answer of the
        robot (``robot_answered``); other errors of the request, failures of the
        library or the connection, pass through. The obstacles are ``None`` for
        a rotated map. ``layers`` is the layer file cut from the same answer
        before the picture is read (``cut_layers``), ``None`` with the error's
        type in ``layers_error`` when the cut failed, which never fails the
        picture. With ``patrol`` the picture is drawn, and the layers are cut,
        without what is of earlier cleans (``without_clean_marks``), and a file
        that is cut off is ``unparseable`` too.
        """
        ...

    async def record_layers(self, begin: int) -> bytes | None:
        """Fetch the map of one past clean and return only its layer file.

        The same request and errors as ``record_map``; the picture is never
        read. ``None`` when the cut failed, ``b""`` for a map without any of
        the layers.
        """
        ...

    def core_map_response(self) -> object | None:
        """Return the response object of core's current map; sends nothing.

        Compared by identity: the library keeps the object while the map's
        bytes stay the same, so another one is a new map from the robot.
        ``None`` without one.
        """
        ...

    def core_holds_every_map(self) -> bool:
        """Return whether core holds the info and content of every robot map.

        Reads what is already known and sends nothing: the robot's map list
        (``maps.map_info``) is not empty and each of its flags is in both
        ``home.home_map_info`` and ``home.home_map_content``. Only a completed
        discovery of the home or its loaded cache fills every flag, so that
        core's ``update_map`` then switches no map (``load_multi_map``).
        """
        ...

    def watch_map_saves(
        self, callback: Callable[[], None]
    ) -> Callable[[], None] | None:
        """Call back whenever the vacuum tells that its map was saved.

        It listens to what the vacuum pushes anyway and sends nothing. Returns
        what ends it, which may be called more than once; ``None`` when the
        library does not let us listen.
        """
        ...

    def record_ids(self) -> list[int]:
        """Return the ids of the past cleans the robot keeps, newest first.

        Reads what is already known; it sends no request. Records do not depend
        on ``supports_history``, which is about their timelines.
        """
        ...

    def lists_no_cleans(self) -> bool:
        """Return whether the robot's clean summary was read and has no cleans.

        No cleans: no listed ids, a count of 0 and a total cleaning time of 0.
        Reads what is already known; it sends no request. False for a summary
        that is not read yet or cannot be read, so that an empty
        ``record_ids`` alone never counts as a robot without cleans.
        """
        ...

    async def record(self, record_id: int) -> CleanRecordDetail:
        """Fetch the record of one past clean.

        Raises ``CleanRecordParseError`` if the answer is not a record; errors of
        the request pass through. The record's ``begin`` is the one received and
        is not checked against ``record_id``.
        """
        ...

    async def timeline(self, begin: int) -> CleanTimeline:
        """Fetch the whole timeline of one past clean, all its pages.

        ``begin`` is the record's own ``begin`` as the robot reported it, not the
        id the record was requested by. A timeline without events is a valid
        answer. Without ``supports_history`` it raises
        ``HistoryTimelineUnsupported`` and sends nothing. It never returns a
        part: ``TimelineIncomplete`` is raised if the end is not reached (also
        by an empty answer to a page with more to come), a page asks to clear or
        does not hold as many steps as it counts, ``CleanTimelineParseError`` if
        an answer is not a page; errors of the requests pass through. The
        timeline's ``begin`` is the one received and is not checked against the
        argument.
        """
        ...

    def room_names(self) -> dict[int, str]:
        """Return ``{segment_id: name}`` from the current map; sends nothing.

        Empty if core has no map or rooms. Raises if they cannot be read.
        """
        ...

    def rooms_of_map(self, map_flag: int) -> dict[int, str]:
        """Return ``{segment_id: name}`` of one map, such as that of a record.

        Reads the maps already known and sends nothing. Empty for an unknown
        flag, a flag that means no map, or without map data. Raises if the rooms
        cannot be read.
        """
        ...

    def current_map_flag(self) -> int | None:
        """Return the flag of the map core reports as the current one.

        Reads what is already known and sends nothing. ``None`` without map data
        or when the flag means no map. Raises if it cannot be read.
        """
        ...

    def known_map_flags(self) -> tuple[int, ...]:
        """Return the flags of the maps core knows, in their order.

        Reads the maps already known and sends nothing. Empty without map data.
        """
        ...

    def map_name(self, map_flag: int) -> str | None:
        """Return the name core gives the map, as it names the map's entity.

        Core's own fallback for a map without a name, ``Map <flag>``, applies.
        Reads the maps already known and sends nothing. ``None`` for an unknown
        flag, a flag that means no map, or without map data. Raises if it cannot
        be read.
        """
        ...

    def obstacle_photos(self) -> list[ObstaclePhotoRef]:
        """Return the obstacles with a photo on the current map, as known.

        Sends nothing. Empty without a current map or its data. Raises if they
        cannot be read.
        """
        ...

    def map_obstacles(self) -> MapObstacles | None:
        """Return the obstacles of the current map, placed on its picture.

        Sends nothing. ``None`` without a current map or a picture of it. Raises
        ``MapRotated`` for a rotated one, and if they cannot be read.
        """
        ...

    def map_rooms_origin(self) -> tuple[object | None, object | None]:
        """Return what the rooms of the current map are read from, for comparing.

        The parsed content of the current map core holds (the one its picture and
        the obstacles come from) and its raw bytes, each ``None`` without one.
        The content is a new wrapper after every refresh of core's home trait;
        the bytes object is kept while the map stays the same, so compare the
        bytes by identity. Sends nothing.
        """
        ...

    def map_rooms(self) -> MapRooms | None:
        """Return the rooms of the current map, from the bytes of its own content.

        Sends nothing. ``None`` without a current map or bytes of that very map
        (never those of another floor). Raises ``MapRotated`` for a rotated one
        and ``MapRoomsError`` for bytes that hold no usable grid.
        """
        ...

    def map_drawing(self) -> MapDrawing | None:
        """Return the whole current map for the card to draw, from the same bytes.

        Sends nothing. ``None`` and the errors are those of ``map_rooms``.
        """
        ...

    async def photo(self, photo_id: str) -> bytes:
        """Fetch the large image of one obstacle photo.

        It takes two requests, one after the other: a key (``get_random_pkey``),
        then the photo (``get_photo``), which goes over the cloud only. Without
        ``supports_photos``, or when the library's photo channel is not the one
        known here, it raises ``PhotosUnsupported`` and sends nothing.
        ``PhotoTimeout`` is raised if a request is not answered in time,
        ``PhotoMissing`` for an empty answer (the robot has no such photo),
        ``PhotoRefused`` for the robot's error answer (``robot_answered``), an
        answer that is not bytes or a picture that cannot be read; other errors
        of the requests, failures of the library or the connection, pass
        through.
        """
        ...

    async def patrol_photos(self, point: PatrolPoint) -> tuple[bytes, ...]:
        """Fetch the small photos that a patrol took at one place, at least one.

        Two requests as for ``photo``: a key, then ``get_patrol_photo``, over the cloud
        only and sent once. ``PhotosUnsupported`` is raised as there. ``PhotoMissing``:
        the robot answered with an error, with what cannot be read or without a whole
        picture; ``PhotoNotSent``: it said ``ok``, but the photos did not come in time;
        ``PhotoRefused``: it gave no key; ``PhotoTimeout``: it did not answer. The text
        of any error, also of a failure of ours, is fixed or a type: never the place,
        the task or what the robot sent.
        """
        ...

    async def photos_enabled(self) -> bool:
        """Ask whether taking obstacle photos is switched on in the app.

        One request. Bit 10 of the camera status (the library's
        ``get_enabled``). Errors as ``photo``.
        """
        ...

    def camera_status(self) -> int | None:
        """The camera word: the held one, else that of core's status; no request.

        ``None`` when the status has no such field or it is not an int. Bit 14 is
        the pet photos.
        """
        ...

    def hold_camera_status(self, word: int) -> bool:
        """Show the word the robot just told until core has it or a newer one.

        In place of one held before. ``False``: core shows it already, so nothing is
        held.
        """
        ...

    def release_camera_status(self) -> bool:
        """Hold no word any more, whatever core shows; whether one was held."""
        ...

    def follow_camera_status(self) -> str | None:
        """Core updated: end the hold when it is over; why, for the log, else ``None``.

        Over once core shows the held word or one that is new, or at its first update
        ``CAMERA_HOLD_SECONDS`` or more after the word was noted.
        """
        ...

    async def async_camera_status(self) -> int:
        """Read the camera word, ``get_camera_status``; one request, sent once.

        Read-only; raises ``RobotTimeout`` without an answer in
        ``SEND_ONCE_SECONDS``, ``ValueError`` for one that is no word, and the
        library's error otherwise.
        """
        ...

    @property
    def is_shared(self) -> bool:
        """Whether the account has the vacuum from somebody else; no request."""
        ...

    def capture_from_status(self) -> bool | None:
        """Whether core's status says the robot takes obstacle photos; no request.

        On when bit 10 (obstacle photos, the app's setting) of the status's
        ``camera_status`` is set, as the Roborock app reads it, and as the question
        ``photos_enabled`` does; off when it is clear. Bit 14 (the pet photos) is
        not used.

        ``None`` when the status has no such field (not an int, or no status): the
        question ``photos_enabled`` is the fallback.
        """
        ...

    def features(self) -> ControlFeatures:
        """The features the controls depend on, as the library read them; no request."""
        ...

    async def clean_status(self) -> CleanStatus:
        """Read the robot's cleaning sequence and values with ``get_status``.

        ``seq_type`` and the suction, water, route and passes of one answer;
        ``None`` where it has none. Read-only; raises ``RobotTimeout`` without
        an answer and the library's error otherwise.
        """
        ...

    async def clean_order(self) -> list[int]:
        """Read the cleaning order of the rooms, ``get_clean_sequence``: room ids.

        Of the robot's current map; empty when none is stored. Read-only;
        raises ``RobotTimeout`` without an answer, ``ValueError`` for an answer
        that is no flat list of integers, and the library's error otherwise.
        """
        ...

    async def room_settings(self) -> RoomTable:
        """Read the settings of each room, ``get_customize_clean_mode``.

        Empty when no room has any. Read-only; raises ``RobotTimeout`` without an
        answer, ``ValueError`` for an answer that is no such table, and the library's
        error otherwise.
        """
        ...

    def location(self) -> str | None:
        """The robot's region as a read of ours told it in this run; no request."""
        ...

    def device_facts(self) -> DeviceFacts:
        """What the robot and its dock can do for their settings; no request.

        With the location of the robot once a read of ours answered it.
        """
        ...

    def core_device_values(self) -> DeviceValues:
        """The values of the vacuum's settings that core has; no request.

        ``None`` where core has none or one the library does not know, and for
        those of our own reads.
        """
        ...

    async def async_read_device(self, name: ReadName) -> DeviceAnswer:
        """Read one setting that core does not read, one request.

        ``robot_location`` is no setting: it is kept for ``device_facts``, for
        the run of Home Assistant, with what the same answer tells of the schedules
        (``schedules_on_robot``).
        Read-only; raises ``RobotTimeout`` without an answer, ``ValueError`` for
        an answer that is not complete, and the library's error otherwise.
        """
        ...

    async def async_robot_status(self, *, once: bool = False) -> RobotStatus:
        """Read the robot's own status before a change, ``get_status``; one request.

        ``once``: given up after ``SEND_ONCE_SECONDS``, before the library asks again
        over the cloud.
        Read-only; raises ``RobotTimeout`` without an answer, ``ValueError`` for one
        that is no whole status, and the library's error otherwise.
        """
        ...

    def schedules_on_robot(self) -> bool | None:
        """Whether the robot itself keeps its schedules; no request.

        ``None`` until a read of ours told it in this run.
        """
        ...

    async def async_robot_init(self) -> None:
        """Read where the robot keeps its schedules, ``app_get_init_status``.

        Kept for ``schedules_on_robot`` and with the region for ``device_facts``, for
        the run of Home Assistant; the answer may lack either.
        Read-only; raises ``RobotTimeout`` without an answer, ``ValueError`` for one
        that is no such status, and the library's error otherwise.
        """
        ...

    async def async_timezone(self, *, once: bool = False) -> str:
        """Read the zone of the robot's schedules, ``get_timezone``.

        ``once`` and the errors as for ``async_robot_status``.
        """
        ...

    async def async_timer_ids(self, *, once: bool = False) -> tuple[str, ...]:
        """Read the ids of the robot's schedules, ``get_timer_summary``.

        ``once`` and the errors as for ``async_robot_status``, and ``TooManyTimers``, a
        ``ValueError``, for more than we read.
        """
        ...

    async def async_timer(
        self, timer_id: str, *, once: bool = False
    ) -> CleanTimer | UnreadTimer | None:
        """Read one schedule, ``get_timer_detail``; ``None``: the robot has none.

        An answer of another shape is an ``UnreadTimer``, no error. ``once`` and the
        other errors as for ``async_robot_status``.
        """
        ...

    async def async_send(
        self, command: str, params: list[Any] | dict[str, Any], *, once: bool = False
    ) -> object:
        """Send one control command over core's command channel; return the answer.

        Only for a command of the allowlist of ``control.py``, which builds it.
        ``ControlTimeout`` is raised if it is not answered in time (it may have
        been carried out), ``ControlAnswerError`` for the robot's error answer
        (``robot_answered``); other errors, failures of the library or the
        connection, pass through. Nothing of the answer is logged.

        ``once``: for a command that would do more when carried out twice. The
        library sends a command over the local connection and, after 10 s of
        silence, again over the cloud; this gives up before that, after
        ``SEND_ONCE_SECONDS``. Only silence is cut off: after a local connection
        that fails at once, an error answer or one the library cannot take for a
        result the library still asks over the cloud.

        The order of the rooms and their settings (``_MQTT_COMMANDS``) go over MQTT
        at once and are not sent again, except by the library's usual way when they
        surely did not go out, and with ``once`` not then either: that way could send
        them over both connections.
        """
        ...


def robot_answered(err: RoborockException) -> bool:
    """Whether the library raised the robot's own answer, not a failure of ours.

    The library raises the error that a reply of the robot carries (its error
    object or text, the types it maps a code or ``unknown_method`` to, a
    result other than ``ok``, a reply without a result or without a key) and
    its own failures: no connection, a publish or connect that failed, a
    timeout, an unexpected error. Those are told by their types and texts,
    pinned in ``test_core_compat.py``; anything else is an answer.
    """
    if isinstance(err, (RoborockConnectionException, RoborockTimeout)):
        return False
    first = err.args[0] if err.args else None
    if first is None:
        return False
    return not (isinstance(first, str) and first.startswith(_FAILURE_TEXTS))


# The texts of the library's own failures (see above).
_FAILURE_TEXTS = (
    "No available connection to send command",
    "Unexpected error: ",
    "Command timed out after ",
    "Failed to publish MQTT message: ",
    "Failed to encode MQTT message: ",
    "Error subscribing to topic: ",
    "Error starting MQTT session: ",
    "Unexpected error starting session: ",
    "Authorization error starting MQTT session: ",
    "Failed to send message: ",
    "Failed to connect to device with any known protocol",
    "Not connected to device",
    "Network info failed for device ",
    "Error connecting to local device ",
)

# The session did not start, which it does before it subscribes or publishes anything.
_NOT_STARTED_TEXTS = (
    "Error starting MQTT session: ",
    "Unexpected error starting session: ",
    "Authorization error starting MQTT session: ",
)
# Those of a command over MQTT that surely did not go out: no connection, or a failure
# before the publish. Not a publish that failed on the way, which may have arrived.
_NOT_SENT_TEXTS = (
    *_NOT_STARTED_TEXTS,
    "No available connection to send command",
    "Failed to publish MQTT message: Could not publish message, "
    "MQTT client not connected",
    "Failed to encode MQTT message: ",
    "Error subscribing to topic: ",
)


class _EmptyObject(dict[str, Any]):
    """An empty object as the parameters of a command, sent as ``{}``.

    The library sends ``[]`` for any empty parameters (``params or []``), so this one
    counts as true.
    """

    def __bool__(self) -> bool:
        return True


def _surely_not_sent(err: RoborockException) -> bool:
    """Whether a command over MQTT failed before anything went out.

    A text with "timed out" is told as a timeout and does not count, but for a session
    that did not start: a firewall that drops the cloud ends so every time.
    """
    text = str(err)
    if text.startswith(_NOT_STARTED_TEXTS):
        return True
    return text.startswith(_NOT_SENT_TEXTS) and "timed out" not in text


@contextmanager
def _timeouts_told_apart(
    error: type[RobotTimeout] = PhotoTimeout, what: str = "photo"
) -> Iterator[None]:
    """Raise ``error`` for the library's error of an unanswered request."""
    try:
        yield
    except RoborockException as err:
        # The library has no exception of its own for it, only these words.
        if "timed out" not in str(err):
            raise
        raise error(f"a {what} request timed out") from err


def _decoder() -> Any:
    """A joining decoder for one request, which logs why it refuses an answer."""
    # Any: the strategy's type does not name BlobResponse; the library passes it
    # all the same.
    join = create_blob_response_decoder()

    def decode(message: RoborockMessage) -> BlobResponse | None:
        try:
            return join(message)
        except RoborockException as err:
            # The library logs only the type. The decoder's messages are its own
            # and hold nothing of the payload.
            _LOGGER.debug("Obstacle photo answer refused: %s", err)
            raise

    return decode


def _blob_channels(
    trait: Any,
    adapt: Callable[[RpcStrategy], RpcStrategy],
    adapt_key: Callable[[RpcStrategy], RpcStrategy] | None = None,
    logger: RoborockLoggerAdapter | None = None,
) -> tuple[V1RpcChannel, RpcChannel, SecurityData]:
    """The parts of the trait's blob channel, the one for the answer rebuilt.

    The channel that gives the key, with ``adapt_key``, if given, put on each of its
    strategies, the one that sends the request, with ``adapt`` on each of its own, and
    what the request signs itself with. ``logger``: the one of a channel built anew.
    """

    def rebuilt(channel: Any, change: Callable[[RpcStrategy], RpcStrategy]) -> Any:
        if not isinstance(channel, RpcChannel):
            raise TypeError("another kind of channel")
        strategies = channel._rpc_strategies_cb
        # Asked here only to look at them: it sends nothing.
        if not all(isinstance(s, RpcStrategy) for s in strategies()):
            raise TypeError("another kind of strategy")
        return RpcChannel(
            lambda: [change(s) for s in strategies()], logger or channel._logger
        )

    try:
        blob = trait.rpc_channel  # ValueError when the trait is not set up
        if not (
            isinstance(blob, BlobRpcChannel)
            and "decoder" in {field.name for field in fields(RpcStrategy)}
        ):
            raise TypeError("another kind of channel")
        key = blob._rpc_channel
        return (
            key if adapt_key is None else rebuilt(key, adapt_key),
            rebuilt(blob._raw_blob_rpc_channel, adapt),
            blob._security_data,
        )
    except (AttributeError, TypeError, ValueError) as err:
        raise PhotosUnsupported("the library has another photo channel") from err


def _joining_channel(trait: Any) -> BlobRpcChannel:
    """The trait's blob channel with our decoder, which joins a large answer."""
    return BlobRpcChannel(
        *_blob_channels(trait, lambda s: replace(s, decoder=_decoder()))
    )


def _silent_logger() -> RoborockLoggerAdapter:
    """A logger that writes nothing, for the requests for the photos of a patrol.

    The library's channel logs the parameters of a request and the text of an error
    answer: the key, when the patrol was and where in the home.
    """
    # Known to nobody, so that no setting of the log turns it on.
    logger = logging.Logger("silent")  # noqa: LOG001
    logger.disabled = True
    return RoborockLoggerAdapter(name="", logger=logger)


class _PatrolReply:
    """What comes back for one request for the photos of a patrol.

    The robot answers with an ordinary reply and, over the blob channel, the photos.
    The library waits for the second one only, so a refusal would look like silence:
    here an error in the first one ends the request too, and an ``ok`` is noted. So
    does an answer to this request that cannot be read.

    ``answered``: the robot said something to the request for the photos; ``ended``:
    that was the photos or a refusal; ``refusal``: the type of the robot's error.
    """

    def __init__(self, quiet: QuietReplies) -> None:
        self._quiet = quiet
        self.answered = False
        self.ended = False
        self.refusal: str | None = None
        self._key_id: int | None = None
        self._request_id: int | None = None
        # The body is not packed.
        self._join = create_blob_response_decoder(bytes)

    def adapt_key(self, strategy: RpcStrategy) -> RpcStrategy:
        """Return the strategy with the request for the key noted for the log.

        An answer to it that cannot be read ends the request, as below.
        """

        def encode(request: RequestMessage) -> RoborockMessage:
            self._key_id = request.request_id
            self._quiet.note(request.request_id)
            return strategy.encoder(request)

        def read(message: RoborockMessage) -> Any:
            try:
                return _without_text(strategy.decoder(message))
            except RoborockException as err:
                return self._unreadable(message, err, self._key_id)

        return replace(strategy, encoder=encode, decoder=read)

    def adapt(self, strategy: RpcStrategy) -> RpcStrategy:
        """Return the strategy with this request's encoder and decoder.

        Without the library's count of timeouts, which may restart the connection of
        the whole account: a robot that does not know the command is silent each time.
        """

        def encode(request: RequestMessage) -> RoborockMessage:
            self._request_id = request.request_id
            self._quiet.note(request.request_id)
            return strategy.encoder(request)

        # Any: as for ``_decoder``.
        decode: Any = self._decode
        return replace(strategy, encoder=encode, decoder=decode, health_manager=None)

    def _decode(
        self, message: RoborockMessage
    ) -> BlobResponse | ResponseMessage | None:
        if self.ended:
            return None
        found: BlobResponse | ResponseMessage | None
        try:
            if message.protocol == RoborockMessageProtocol.RPC_RESPONSE:
                found = decode_rpc_response(message)
            else:
                found = self._join(message)
        except RoborockException as err:
            found = self._unreadable(message, err, self._request_id)
        if found is None or found.request_id != self._request_id:
            return None
        self.answered = True
        if isinstance(found, ResponseMessage):
            if found.api_error is None:
                # The photos come apart from it, before or after.
                return None
            self.refusal = type(found.api_error).__name__
        self.ended = True
        return _without_text(found)

    def _unreadable(
        self, message: RoborockMessage, err: RoborockException, asked: int | None
    ) -> ResponseMessage | None:
        """The answer in place of one that cannot be read; ``None``: not to ``asked``.

        The robot answered, so it is no silence. The error may hold what it sent.
        """
        if isinstance(err, BlobRefused):
            request_id: int | None = err.request_id
        else:
            try:
                request_id = reply_id(message)
            except Exception:
                return None
        if request_id is None or request_id != asked:
            return None
        _LOGGER.debug("Patrol photo answer refused: %s", type(err).__name__)
        error = RoborockException("an answer that cannot be read")
        return ResponseMessage(request_id=request_id, data={}, api_error=error)


def _without_text[T](found: T | ResponseMessage) -> T | ResponseMessage:
    """An answer without the text of the robot's error.

    When the request fails for another reason meanwhile, nobody takes the error from
    the library's future, and Home Assistant logs it with its text.
    """
    if not isinstance(found, ResponseMessage) or found.api_error is None:
        return found
    return replace(found, data={}, api_error=RoborockException("an error answer"))


def _patrol_photo_error(err: RoborockException) -> Exception:
    """The error of a request for a patrol's photos, without the text of ``err``."""
    kind = type(err).__name__
    if "timed out" in str(err):
        return PhotoTimeout("a patrol photo request timed out")
    if robot_answered(err):
        return PhotoRefused(f"an error answer: {kind}")
    return RoborockException(f"a patrol photo request failed: {kind}")


def _cut(raw: bytes, *, patrol: bool = False) -> tuple[bytes | None, str | None]:
    """Return the layers of a past map's bytes, or ``None`` and why not.

    Any failure of the cut is caught: it never fails the picture. Why: the
    fixed word of a ``MapFileParseError`` (such as ``truncated``), else the
    error's type.
    """
    try:
        return cut_layers(raw, patrol=patrol), None
    except Exception as err:
        # Only a fixed word or the type: another message may hold what the
        # robot sent.
        why = str(err) if type(err) is MapFileParseError else type(err).__name__
        _LOGGER.debug("Past map layers not cut: %s", why)
        return None, why


def _code(value: object) -> int | None:
    """A code of the robot as a plain number.

    ``None`` for anything else and for a negative one: the library's placeholder
    of a code it does not know.
    """
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        return None
    return int(value)


def _timer_period(timer: object) -> str | None:
    """The period of one of core's timers (``22:00-07:00``), also while it is off."""
    return period_text(
        read_attr(timer, "start_hour"),
        read_attr(timer, "start_minute"),
        read_attr(timer, "end_hour"),
        read_attr(timer, "end_minute"),
    )


def _named_rooms(rooms: Any) -> dict[int, str]:
    """Return ``{segment_id: name}`` of the rooms of a map that have a name."""
    if rooms is None:
        return {}
    result: dict[int, str] = {}
    for room in rooms:
        segment_id = getattr(room, "segment_id", None)
        raw_name = getattr(room, "raw_name", None)
        if type(segment_id) is int and isinstance(raw_name, str) and raw_name:
            result[segment_id] = raw_name
    return result


# The steps that say in which room the robot is.
_ROOM_STEPS = frozenset(
    {
        CleanTimelineEventType.segment_enter,
        CleanTimelineEventType.segment_clean_start,
        CleanTimelineEventType.segment_clean_end,
    }
)


def _page_cut(page: TimelinePage, response: dict[str, Any], held: int) -> str | None:
    """Why steps are missing around a live page, or ``None``.

    ``held``: how many steps came before it.
    """
    if page.begin is None:
        return "a page without a begin"
    if page.offset != held:
        return "a page out of step"
    # ``num`` is the page's own count, and only a 0 says that there are none.
    if page.num != len(page.events) or (
        "events" not in response and response.get("num") != 0
    ):
        return "a page with another count of steps"
    if page.more and not page.events:
        return "an empty page with more to come"
    return None


def _last_room_unnamed(events: list[CleanTimelineEvent]) -> bool:
    """Whether the last step about a room does not say which one."""
    for event in reversed(events):
        if event.event_type in _ROOM_STEPS:
            return event.segment_id is None
    return False


def _incomplete(begin: int, reason: str) -> TimelineIncomplete:
    _LOGGER.debug("Timeline of the clean begun at %s incomplete: %s", begin, reason)
    return TimelineIncomplete(reason)


def _has_feature_bit(text: object, bit: int) -> bool:
    """Whether a feature text (hexadecimal, bit 0 at its end) has the bit set."""
    if not isinstance(text, str) or re.fullmatch(r"[0-9a-fA-F]+", text) is None:
        return False
    return int(text, 16) >> bit & 1 == 1


def _call_later(seconds: float, action: Callable[[], None]) -> Callable[[], None]:
    return asyncio.get_running_loop().call_later(seconds, action).cancel


class RawCommandSource:
    """Reads clean data through core's Roborock properties and command channel."""

    def __init__(
        self,
        properties_api: Any,
        model: str | None = None,
        run: RobotRun | None = None,
        device_info: object | None = None,
        later: Later | None = None,
    ) -> None:
        """``model``: the product model as core registered it, if known.

        ``run``: what an earlier source of this robot learned in the same run.
        ``device_info``: the robot as the account knows it (the library's
        ``HomeDataDevice``).
        ``later``: runs an action once after so many seconds, else the event loop does.
        """
        self._quiet = QuietReplies(later or _call_later)
        self._api = properties_api
        self._model = model
        self._run = RobotRun() if run is None else run
        self._device_info = device_info

    @property
    def supports_live(self) -> bool:
        features = self._api.device_features
        return getattr(features, "is_clean_time_line_supported", False) is True

    @property
    def supports_dust_count(self) -> bool:
        features = self._api.device_features
        return getattr(features, "is_collect_dust_count_show_supported", False) is True

    @property
    def dock_has_tray(self) -> bool:
        # The library keeps the features of the dock, which it learns from the
        # robot's status, on the features trait (pinned in ``test_core_compat.py``).
        dock = getattr(
            getattr(self._api, "device_features", None), "dock_features", None
        )
        return (
            getattr(dock, "is_clean_carousel_self_clean_supported", False) is True
            or getattr(dock, "is_no_water_flow_carousel", False) is True
        )

    @property
    def reports_unsaved_map(self) -> bool:
        features = read_attr(self._api, "device_features")
        return read_attr(features, "is_unsave_map_reason_supported") is True

    def quiet_hours(self) -> tuple[str, str] | None:
        # Not the status's own ``dnd_enabled``: whether that means switched on or in
        # force now is not known.
        timer = read_attr(self._api, "dnd")
        if _code(read_attr(timer, "enabled")) != 1:
            return None
        period = _timer_period(timer)
        if period is None:
            return None
        start, _dash, end = period.partition("-")
        return start, end

    def waits_off_peak(self) -> bool:
        timer = read_attr(self._api, "valley_electricity_timer")
        dock = read_attr(read_attr(self._api, "status"), "dock_state")
        return (
            _code(read_attr(timer, "enabled")) == 1
            and dock is RoborockDockState.off_peak_waiting
        )

    @property
    def supports_history(self) -> bool:
        """Either timeline feature of the robot allows reading past timelines."""
        features = self._api.device_features
        return (
            getattr(features, "is_clean_history_time_line_supported", False) is True
            or self.supports_live
        )

    async def live_timeline(self, current: CleanTimeline | None) -> CleanTimeline:
        if not self.supports_live:
            raise LiveTimelineUnsupported("robot has no live clean timeline")
        begin = None if current is None else current.begin
        events = [] if current is None else list(current.events)
        changed = False
        cut: str | None = None  # why steps are missing, the first reason
        for _ in range(MAX_PAGES):
            response = await self._api.command.send(
                LIVE_COMMAND, {"type": 0, "from": len(events)}
            )
            if response == {}:
                if changed:
                    cut = cut or "no page after one with more to come"
                break
            page = parse_timeline_page(response)
            if events and (
                page.begin != begin or page.need_clear or page.offset != len(events)
            ):
                # The stored clean is stale or out of step. Drop it; a tail page
                # cannot replace it, so ask again from the start.
                events = []
                begin = None
                cut = None
                changed = True
                if page.offset > 0:
                    continue
            cut = cut or _page_cut(page, response, len(events))
            begin = page.begin
            events.extend(page.events)
            changed = True
            if not page.more or not page.events:
                break
        else:
            cut = cut or f"paging stopped at {MAX_PAGES} pages"
        if not changed:
            return current if current is not None else CleanTimeline(None, [])
        if cut is None and _last_room_unnamed(events):
            cut = "a room step without its room"
        # On change only: the same cut may come with every read.
        if cut is not None and (current is None or current.complete):
            _LOGGER.debug("Live timeline cut short: %s", cut)
        return CleanTimeline(begin=begin, events=events, complete=cut is None)

    def record_ids(self) -> list[int]:
        # Core keeps the summary up to date; its list may be missing or unsorted.
        records = self._api.clean_summary.records
        if not isinstance(records, list):
            return []
        # ``type`` rather than ``isinstance``: a boolean is not an id.
        return sorted({item for item in records if type(item) is int}, reverse=True)

    def lists_no_cleans(self) -> bool:
        # Core's summary starts with none of these fields; once read, a robot
        # that has never cleaned reports an empty list, a count of 0 and a total
        # cleaning time of 0 (``type``: a boolean is not a number).
        summary = self._api.clean_summary
        count, total = summary.clean_count, summary.clean_time
        return (
            summary.records == []
            and type(count) is int
            and count == 0
            and type(total) is int
            and total == 0
        )

    async def record(self, record_id: int) -> CleanRecordDetail:
        # In the robot's data an id equals the record's begin, but that is seen
        # on one model only, so a different begin is not treated as an error.
        response = await self._api.command.send(RECORD_COMMAND, [record_id])
        return parse_record_response(response)

    async def timeline(self, begin: int) -> CleanTimeline:
        if not self.supports_history:
            raise HistoryTimelineUnsupported("robot has no history timelines")
        received: int | None = None
        events: list[CleanTimelineEvent] = []
        for number in range(MAX_PAGES):
            response = await self._api.command.send(
                TIMELINE_COMMAND,
                {"begin": begin, "type": 0, "id": 0, "from": len(events)},
            )
            if response == {}:
                # Only a page that announced more leads to a further request.
                if number:
                    raise _incomplete(begin, "no page after one with more to come")
                return CleanTimeline(begin=received, events=events)
            page = parse_timeline_page(response)
            # Only a count of 0 says that missing events are not a broken answer.
            if "events" not in response and response.get("num") != 0:
                raise CleanTimelineParseError("no 'events' and no 'num' of 0")
            if page.need_clear:
                raise _incomplete(begin, "a page asking to clear")
            # The first page may name another begin than asked for; the later
            # ones have to stay with it.
            if number and page.begin != received:
                raise _incomplete(begin, "a page of another clean")
            if page.offset != len(events):
                raise _incomplete(begin, "a page out of step")
            # ``num`` is the page's own count: any other number means lost steps.
            if page.num != len(page.events):
                raise _incomplete(begin, "a page with another count of steps")
            received = page.begin
            events.extend(page.events)
            if not page.more:
                return CleanTimeline(begin=received, events=events)
            if not page.events:
                raise _incomplete(begin, "an empty page with more to come")
        raise _incomplete(begin, f"no end within {MAX_PAGES} pages")

    def room_names(self) -> dict[int, str]:
        """Return ``{segment_id: name}`` from the current map; sends nothing."""
        home = getattr(self._api, "home", None)
        map_data = getattr(home, "current_map_data", None)
        return _named_rooms(getattr(map_data, "rooms", None))

    def rooms_of_map(self, map_flag: int) -> dict[int, str]:
        """Return ``{segment_id: name}`` of a cached map; sends nothing."""
        if map_flag < 0 or map_flag == NO_MAP:
            return {}
        home = getattr(self._api, "home", None)
        maps = getattr(home, "home_map_info", None)
        if maps is None:
            return {}
        return _named_rooms(getattr(maps.get(map_flag), "rooms", None))

    def current_map_flag(self) -> int | None:
        """Return the current map flag core reports; sends nothing."""
        flag = getattr(getattr(self._api, "maps", None), "current_map", None)
        # ``type`` rather than ``isinstance``: a boolean is not a flag.
        if type(flag) is not int or flag < 0 or flag == NO_MAP:
            return None
        return flag

    def known_map_flags(self) -> tuple[int, ...]:
        """Return the flags of the maps core knows; sends nothing."""
        home = getattr(self._api, "home", None)
        maps = getattr(home, "home_map_info", None) or {}
        # ``type`` rather than ``isinstance``: a boolean is not a flag.
        return tuple(
            sorted(flag for flag in maps if type(flag) is int and 0 <= flag < NO_MAP)
        )

    def map_name(self, map_flag: int) -> str | None:
        """Return the name core names the entity of a map by; sends nothing."""
        if map_flag < 0 or map_flag == NO_MAP:
            return None
        home = getattr(self._api, "home", None)
        maps = getattr(home, "home_map_info", None)
        if maps is None:
            return None
        info = maps.get(map_flag)
        if info is None:
            return None
        name = getattr(info, "name", None)
        # Core: ``map_name or f"Map {map_flag}"``.
        return name if isinstance(name, str) and name else f"Map {map_flag}"

    @property
    def supports_photos(self) -> bool:
        return getattr(self._api, "obstacle_photos", None) is not None

    @property
    def supports_patrol_photos(self) -> bool:
        # The library sets up its photo channel only for the trait of the obstacles.
        features = read_attr(self._api, "device_features")
        return (
            read_attr(features, "is_video_patrol_supported") is True
            and self.supports_photos
        )

    @property
    def supports_past_maps(self) -> bool:
        try:
            return self._api.map_content.rpc_channel is not None
        except (AttributeError, ValueError):
            # No map trait, or one that is not set up (the library's ValueError).
            return False

    async def record_map(self, begin: int, *, patrol: bool = False) -> PastMap:
        raw = await self._record_map_bytes(begin)
        # Before the picture: a failure of either leaves the other as it is.
        layers, layers_error = _cut(raw, patrol=patrol)
        points = read_patrol_points(raw) if patrol else ()
        try:
            if patrol:
                raw = without_clean_marks(raw)
            # As core's trait parses its own map; this changes nothing of core's.
            content = await self._api.map_content.converter.async_parse_map_content(raw)
        except (
            MapFileParseError,
            TypeError,
            ValueError,
            RoborockException,
        ) as err:
            # Only the type: the message may hold what the robot sent.
            _LOGGER.debug("Past map answer unreadable: %s", type(err).__name__)
            raise PastMapUnavailable("unparseable") from err
        found = past_map_from_content(content, other_dock=self._has_other_dock())
        return replace(
            found, layers=layers, layers_error=layers_error, patrol_points=points
        )

    async def record_layers(self, begin: int) -> bytes | None:
        raw = await self._record_map_bytes(begin)
        return _cut(raw)[0]

    async def _record_map_bytes(self, begin: int) -> bytes:
        """Send ``get_clean_record_map`` and return the map file it answers."""
        if not self.supports_past_maps:
            _LOGGER.debug("Past map not asked: no map channel")
            raise PastMapsUnsupported("no map channel")
        trait = self._api.map_content
        with _timeouts_told_apart(RobotTimeout, "map"):
            try:
                raw = await trait.rpc_channel.send_command(
                    RoborockCommand.GET_CLEAN_RECORD_MAP,
                    params={"start_time": begin},
                )
            except RoborockUnsupportedFeature as err:
                raise PastMapsRefused("unknown_method") from err
            except RoborockException as err:
                if not robot_answered(err):
                    raise
                _LOGGER.debug("Past map answer is an error: %s", type(err).__name__)
                raise PastMapUnavailable("error answer") from err
        if not isinstance(raw, bytes) or not raw:
            _LOGGER.debug("Past map answer is %s, not a map", type(raw).__name__)
            raise PastMapUnavailable("empty")
        return raw

    def core_map_response(self) -> object | None:
        # Public: the trait's raw answer, which core's map refresh replaces only
        # when the robot sent other bytes.
        response: object | None = getattr(
            getattr(self._api, "map_content", None), "raw_api_response", None
        )
        return response

    def core_holds_every_map(self) -> bool:
        maps = getattr(getattr(self._api, "maps", None), "map_info", None)
        home = getattr(self._api, "home", None)
        info = getattr(home, "home_map_info", None)
        content = getattr(home, "home_map_content", None)
        if not maps or not info or not content:
            return False
        flags = [getattr(item, "map_flag", None) for item in maps]
        # ``type`` rather than ``isinstance``: a boolean is not a flag.
        return all(
            type(flag) is int and flag in info and flag in content for flag in flags
        )

    def watch_map_saves(
        self, callback: Callable[[], None]
    ) -> Callable[[], None] | None:
        # A private attribute: the library hands out this push nowhere else.
        add = getattr(self._api, "_add_dps_listener", None)
        if not callable(add):
            _LOGGER.debug(
                "Saves of the map are not followed: the library has no listener "
                "for them any more"
            )
            return None

        def pushed(values: dict[RoborockDataProtocol, Any]) -> None:
            try:
                if values.get(RoborockDataProtocol.ADDITIONAL_PROPS) == MAP_SAVED:
                    callback()
            except Exception as err:  # never raise into the library
                _LOGGER.debug("Save of the map not noted: %s", type(err).__name__)

        try:
            remove = add(pushed)
        except Exception as err:  # as without the attribute
            _LOGGER.debug("Saves of the map are not followed: %s", type(err).__name__)
            return None
        removed = False

        def stop() -> None:
            nonlocal removed
            if not removed:  # the library's own raises the second time
                removed = True
                remove()

        return stop

    def obstacle_photos(self) -> list[ObstaclePhotoRef]:
        """Return the photos of the current map core holds; sends nothing.

        Core also keeps the maps of other floors, from earlier runs too: their
        photos wait until that floor is the current one.
        """
        content = self._current_map_content()
        # The map flag does not matter to the parser.
        return [] if content is None else obstacle_photo_refs({0: content})

    def map_obstacles(self) -> MapObstacles | None:
        """Return the obstacles of the current map core holds; sends nothing."""
        content = self._current_map_content()
        if content is None:
            return None
        if is_rotated_map(content):
            raise MapRotated("the current map is rotated")
        return map_obstacles(content, other_dock=self._has_other_dock())

    def map_rooms_origin(self) -> tuple[object | None, object | None]:
        """Return the current map's content and its raw bytes; sends nothing."""
        content = self._current_map_content()
        raw: object | None = getattr(content, "raw_api_response", None)
        return content, raw

    def map_rooms(self) -> MapRooms | None:
        """Return the rooms of the current map from its own bytes; sends nothing.

        The bytes are those of ``home_map_content[flag]``, the content the map
        picture and the obstacles come from, not the last map core fetched (which
        may be another floor's after a switch).
        """
        found = self._current_map_bytes()
        return None if found is None else read_map_rooms(*found)

    def map_drawing(self) -> MapDrawing | None:
        """Return the whole current map, from the bytes of its rooms; sends nothing."""
        found = self._current_map_bytes()
        return None if found is None else read_map_drawing(*found)

    def _current_map_bytes(self) -> tuple[bytes, int] | None:
        """Return the bytes of the current map and its flag, if core holds them."""
        flag = self.current_map_flag()
        content, raw = self.map_rooms_origin()
        if flag is None or not isinstance(raw, bytes) or not raw:
            return None
        if is_rotated_map(content):
            raise MapRotated("the current map is rotated")
        return raw, flag

    def _has_other_dock(self) -> bool:
        """Whether core reports a dock that is more than the plain charging one."""
        dock = getattr(getattr(self._api, "status", None), "dock_type", None)
        return dock not in (
            None,
            RoborockDockTypeCode.o0_dock,
            RoborockDockTypeCode.unknown,
        )

    def _current_map_content(self) -> Any:
        """The library's ``MapContent`` of the current map, if core holds it."""
        flag = self.current_map_flag()
        if flag is None:
            return None
        home = getattr(self._api, "home", None)
        contents = getattr(home, "home_map_content", None)
        return contents.get(flag) if contents else None

    def _photo_trait(self) -> Any:
        if not self.supports_photos:
            raise PhotosUnsupported("robot has no obstacle photos")
        return self._api.obstacle_photos

    async def photo(self, photo_id: str) -> bytes:
        channel = _joining_channel(self._photo_trait())
        with _timeouts_told_apart():
            try:
                response = await channel.send_command(
                    RoborockCommand.GET_PHOTO,
                    params={"img_id": photo_id, "type": LARGE_PHOTO_TYPE},
                )
            except RoborockException as err:
                if not robot_answered(err):
                    raise
                raise PhotoRefused(f"an error answer: {type(err).__name__}") from err
        if not isinstance(response, bytes):
            raise PhotoRefused(f"get_photo answered with {type(response).__name__}")
        if not response:
            raise PhotoMissing("an empty answer")
        try:
            return parse_photo_data(response)
        except RoborockException as err:
            # The robot answered, with no picture that can be read.
            raise PhotoRefused("an unreadable answer") from err

    async def patrol_photos(self, point: PatrolPoint) -> tuple[bytes, ...]:
        if not self.supports_patrol_photos:
            raise PhotosUnsupported("robot has no photos of patrols")
        with self._quiet.around():
            return await self._patrol_photos(point)

    async def _patrol_photos(self, point: PatrolPoint) -> tuple[bytes, ...]:
        reply = _PatrolReply(self._quiet)
        key_channel, channel, security_data = _blob_channels(
            self._api.obstacle_photos, reply.adapt, reply.adapt_key, _silent_logger()
        )
        try:
            key = await key_channel.send_command(RoborockCommand.GET_RANDOM_PKEY)
        except RoborockException as err:
            raise _patrol_photo_error(err) from None
        if not isinstance(key, dict) or not isinstance(key.get("pub_key"), dict):
            raise PhotoRefused("no key in the answer")
        security = security_data.to_dict()["security"]
        # Not in a ``data_filter``, as the library sends the request for an obstacle.
        params = {
            "security": {"pub_key": key["pub_key"], "cipher_suite": 0},
            "endpoint": security["endpoint"],
            "nonce": security["nonce"],
            "task_id": point.task_id,
            "x": point.x,
            "y": point.y,
            "type": SMALL_PHOTO_TYPE,
        }
        try:
            body = await channel.send_command(PATROL_PHOTO_COMMAND, params=params)
        except RoborockException as err:
            if reply.refusal is not None:
                _LOGGER.debug("Patrol photos not in the answer: %s", reply.refusal)
                raise PhotoMissing("no photo in the answer") from None
            if reply.answered:
                # They may be gone or on their way: it does not say.
                _LOGGER.debug("Patrol photos did not come after the answer")
                raise PhotoNotSent("no photo after the answer") from None
            raise _patrol_photo_error(err) from None
        photos = split_patrol_photos(body)
        if not photos:
            _LOGGER.debug("Patrol photos not in the answer: no whole picture")
            raise PhotoMissing("no photo in the answer")
        return photos

    async def photos_enabled(self) -> bool:
        trait = self._photo_trait()
        with _timeouts_told_apart():
            enabled: bool = await trait.get_enabled()
        return enabled

    def _core_camera_status(self) -> int | None:
        # Public attributes of core's status trait, which every poll refreshes.
        value = read_attr(read_attr(self._api, "status"), "camera_status")
        return value if isinstance(value, int) and not isinstance(value, bool) else None

    def camera_status(self) -> int | None:
        hold = self._run.camera_hold
        return self._core_camera_status() if hold is None else hold.word

    def hold_camera_status(self, word: int) -> bool:
        core, last = self._core_camera_status(), self._run.camera_hold
        if core == word:
            self._run.camera_hold = None
            return False
        before = {core} if last is None else {core, last.word}
        self._run.camera_hold = CameraHold(word, frozenset(before), time.monotonic())
        return True

    def release_camera_status(self) -> bool:
        held = self._run.camera_hold is not None
        self._run.camera_hold = None
        return held

    def follow_camera_status(self) -> str | None:
        hold = self._run.camera_hold
        if hold is None:
            return None
        core = self._core_camera_status()
        if core == hold.word:
            why = "core shows the same"
        elif core not in hold.before:
            why = "core shows newer ones"
        elif time.monotonic() - hold.since >= CAMERA_HOLD_SECONDS:
            why = f"core did not show them in {CAMERA_HOLD_SECONDS} s"
        else:
            return None
        self._run.camera_hold = None
        return why

    async def _async_ask_once(
        self, command: RoborockCommand | str, params: DeviceParams | None, what: str
    ) -> object:
        """Send a read, given up before the library asks again over the cloud."""
        with _timeouts_told_apart(RobotTimeout, what):
            try:
                async with asyncio.timeout(SEND_ONCE_SECONDS):
                    response: object = await self._api.command.send(command, params)
            except TimeoutError as err:
                raise RobotTimeout(f"a {what} request timed out") from err
        return response

    async def async_camera_status(self) -> int:
        return parse_camera_status(
            await self._async_ask_once(
                RoborockCommand.GET_CAMERA_STATUS, [], "camera status"
            )
        )

    @property
    def is_shared(self) -> bool:
        # Any value that is not a plain no: the account's data has no list of them.
        share = read_attr(self._device_info, "share")
        return not (share is None or share is False)

    def capture_from_status(self) -> bool | None:
        value = self.camera_status()
        if value is None:
            return None
        return value & OBSTACLE_PHOTOS_BIT != 0

    def features(self) -> ControlFeatures:
        # Public fields of the library's features, read when core set the device
        # up; pinned in ``test_core_compat.py``. ``type``: a boolean is no feature.
        features = self._api.device_features
        listed = getattr(features, "feature_info", None)
        robot = (
            {item for item in listed if type(item) is int}
            if isinstance(listed, list)
            else set()
        )
        flags = {
            field.name: getattr(features, field.name, False) is True
            for field in fields(CleanModeFeatures)
        }
        flags["is_set_clean_motor_mode_supported"] = FEATURE_CLEAN_MOTOR_MODE in robot
        nickname = product_nickname(self._model)
        if nickname is not None:
            # The model lists of the library's pull request 1055; the release
            # core ships lists fewer models.
            flags["is_custom_mode_supported"] = (
                nickname not in CUSTOM_MODE_UNSUPPORTED_MODELS
            )
            flags["is_soft_clean_mode_supported"] = nickname in SOFT_CLEAN_MODE_MODELS
        return ControlFeatures(
            segment_clean_options=FEATURE_SEGMENT_CLEAN_OPTIONS in robot,
            clean_modes=CleanModeFeatures(**flags),
            model=self._model,
            is_exact_custom_mode_supported=getattr(
                features, "is_exact_custom_mode_supported", False
            )
            is True,
            is_order_clean_supported=getattr(
                features, "is_order_clean_supported", False
            )
            is True,
            is_dynamically_skip_clean_zone_supported=getattr(
                features, "is_dynamically_skip_clean_zone_supported", False
            )
            is True,
            is_dynamically_add_clean_zones_supported=getattr(
                features, "is_dynamically_add_clean_zones_supported", False
            )
            is True,
            is_clean_carousel_self_clean_supported=read_attr(
                read_attr(features, "dock_features"),
                "is_clean_carousel_self_clean_supported",
            )
            is True,
            is_left_water_drain_supported=read_attr(
                features, "is_left_water_drain_supported"
            )
            is True,
            is_custom_clean_mode_count_supported=read_attr(
                features, "is_custom_clean_mode_count_supported"
            )
            is True,
            is_max_zone_opened_supported=read_attr(
                features, "is_max_zone_opened_supported"
            )
            is True,
            is_support_fetch_timer_summary=read_attr(
                features, "is_support_fetch_timer_summary"
            )
            is True,
            is_multi_map_segment_timer_supported=read_attr(
                features, "is_multi_map_segment_timer_supported"
            )
            is True,
        )

    async def clean_status(self) -> CleanStatus:
        # Our own read of the status: core's status has no ``seq_type``.
        with _timeouts_told_apart(RobotTimeout, "status"):
            response: object = await self._api.command.send(RoborockCommand.GET_STATUS)
        return parse_clean_status(response)

    async def clean_order(self) -> list[int]:
        with _timeouts_told_apart(RobotTimeout, "cleaning order"):
            response: object = await self._api.command.send(
                RoborockCommand.GET_CLEAN_SEQUENCE
            )
        if not isinstance(response, list) or any(
            type(item) is not int for item in response
        ):
            # Nothing of the answer in the message.
            raise ValueError("no list of rooms")
        return list(response)

    async def room_settings(self) -> RoomTable:
        with _timeouts_told_apart(RobotTimeout, "room settings"):
            response: object = await self._api.command.send(
                RoborockCommand.GET_CUSTOMIZE_CLEAN_MODE, []
            )
        modes = self.features().clean_modes
        return parse_room_settings(
            response, routes=modes.is_clean_route_setting_supported
        )

    def location(self) -> str | None:
        return self._run.location

    def device_facts(self) -> DeviceFacts:
        # Public fields of the library's features of the robot and of its dock,
        # and of core's status and wash mode traits; pinned in
        # ``test_core_compat.py``.
        features = read_attr(self._api, "device_features")
        dock_features = read_attr(features, "dock_features")
        status = read_attr(self._api, "status")
        modes = read_attr(
            read_attr(self._api, "wash_towel_mode"), "wash_towel_mode_options"
        )

        lab_status = _code(read_attr(status, "lab_status"))
        camera = self.camera_status()

        def robot(name: str) -> bool:
            return read_attr(features, name) is True

        def dock(name: str) -> bool:
            return read_attr(dock_features, name) is True

        nickname = product_nickname(self._model)
        products = [] if nickname is None else PRODUCT_FEATURE_MAP.get(nickname, [])
        short_model = (self._model or "").rsplit(".", 1)[-1]
        dock_type = _code(read_attr(dock_features, "dock_type"))
        reported = _code(read_attr(status, "dock_type"))
        return DeviceFacts(
            model=self._model,
            dock_type=dock_type,
            # The library's features of the dock are made once, at the start.
            is_dock_known=reported is not None and reported == dock_type,
            is_washable=dock("is_washable"),
            is_collectable=dock("is_collectable"),
            is_dryable=dock("is_dryable"),
            is_simple_wash_mode_supported=dock("is_simple_wash_mode_supported"),
            is_high_tmp_water_supported=dock("is_high_tmp_water_supported"),
            is_steam_wash_supported=dock("is_steam_wash_supported"),
            is_clean_fluid_auto_delivery_supported=dock(
                "is_clean_fluid_auto_delivery_supported"
            ),
            is_hot_wash_towel_supported=robot("is_hot_wash_towel_supported"),
            is_auto_collection_2_supported=robot("is_auto_collection_2_supported"),
            is_dry_interval_timer_supported=robot("is_dry_interval_timer_supported"),
            is_clean_fluid_delivery_supported=robot(
                "is_clean_fluid_delivery_supported"
            ),
            is_dust_collection_setting_supported=robot(
                "is_dust_collection_setting_supported"
            ),
            is_collect_dust_mode_supported=robot("is_collect_dust_mode_supported"),
            is_supported_drying=robot("is_supported_drying"),
            wash_towel_modes=tuple(mode.code for mode in modes or ()),
            # The library gives ``None`` for a dock that reports no solution.
            has_cleaning_fluid=read_attr(status, "clean_fluid_status") is not None,
            saves_map=None if lab_status is None else lab_status in (1, 3),
            is_carpet_supported=robot("is_carpet_supported"),
            is_carpet_custom_clean_supported=robot("is_carpet_custom_clean_supported"),
            is_setting_carpet_first_supported=robot(
                "is_setting_carpet_first_supported"
            ),
            is_no_need_carpet_press_set_supported=robot(
                "is_no_need_carpet_press_set_supported"
            ),
            is_carpet_deep_clean_supported=robot("is_carpet_deep_clean_supported"),
            is_side_brush_lift_carpet_supported=robot(
                "is_side_brush_lift_carpet_supported"
            ),
            is_carpet_shape_type_supported=robot("is_carpet_shape_type_supported"),
            is_detect_wire_carpet_supported=robot("is_detect_wire_carpet_supported"),
            is_clean_direct_status_supported=robot("is_clean_direct_status_supported"),
            is_auto_tear_down_mop_supported=robot("is_auto_tear_down_mop_supported"),
            is_right_brush_stretch_supported=robot("is_right_brush_stretch_supported"),
            is_corner_mop_stretch_supported=robot("is_corner_mop_stretch_supported"),
            is_gap_deep_clean_supported=robot("is_gap_deep_clean_supported"),
            is_dirty_replenish_clean_supported=robot(
                "is_dirty_replenish_clean_supported"
            ),
            is_dirty_object_detect_supported=robot("is_dirty_object_detect_supported"),
            is_pet_supplies_deep_clean_supported=robot(
                "is_pet_supplies_deep_clean_supported"
            ),
            is_avoid_collision_mode_supported=robot(
                "is_avoid_collision_mode_supported"
            ),
            is_two_gears_no_collision_supported=robot(
                "is_two_gears_no_collision_supported"
            ),
            is_voice_control_supported=robot("is_voice_control_supported"),
            is_voice_control_led_supported=robot("is_voice_control_led_supported"),
            is_set_child_supported=robot("is_set_child_supported"),
            is_led_status_switch_supported=robot("is_led_status_switch_supported"),
            is_flow_led_setting_supported=robot("is_flow_led_setting_supported"),
            is_supported_valley_electricity=robot("is_supported_valley_electricity"),
            is_offline_map_supported=robot("is_offline_map_supported"),
            is_support_custom_dnd=robot("is_support_custom_dnd"),
            has_dnd_list=_has_feature_bit(
                read_attr(self._device_info, "new_feature_set"), DND_LIST_BIT
            ),
            is_ai_recognition_setting_supported=robot(
                "is_ai_recognition_setting_supported"
            ),
            is_pet_snapshot_supported=robot("is_pet_snapshot_supported"),
            product_features=frozenset(products),
            may_take_photos=(
                short_model not in NO_PHOTO_CONSENT_MODELS and not self.is_shared
            ),
            camera=camera,
            recognizes_obstacles=(
                None if camera is None else camera & RECOGNITION_BIT != 0
            ),
            location=self._run.location,
        )

    def core_device_values(self) -> DeviceValues:
        wash = read_attr(self._api, "smart_wash_params")
        towel = read_attr(self._api, "wash_towel_mode")
        dust = read_attr(self._api, "dust_collection_mode")
        status = read_attr(self._api, "status")
        volume = read_attr(self._api, "sound_volume")
        lock = read_attr(self._api, "child_lock")
        light = read_attr(self._api, "flow_led_status")
        off_peak = read_attr(self._api, "valley_electricity_timer")
        off_peak_on = _code(read_attr(off_peak, "enabled"))
        return DeviceValues(
            smart_wash=_code(read_attr(wash, "smart_wash")),
            wash_interval=_code(read_attr(wash, "wash_interval")),
            wash_mode=_code(read_attr(read_attr(towel, "wash_mode"), "code")),
            dust_switch=_code(read_attr(status, "auto_dust_collection")),
            dust_mode=_code(read_attr(dust, "mode")),
            collision=_code(read_attr(status, "collision_avoid_status")),
            volume=_code(read_attr(volume, "volume")),
            child_lock=_code(read_attr(lock, "lock_status")),
            status_light=_code(read_attr(light, "status")),
            off_peak=off_peak_on,
            # The hours of a period that is off are what is left of an earlier one.
            off_peak_time=_timer_period(off_peak) if off_peak_on == 1 else None,
        )

    async def async_read_device(self, name: ReadName) -> DeviceAnswer:
        command, params, parse = DEVICE_READS[name]
        with _timeouts_told_apart(RobotTimeout, "setting"):
            response: object = await self._api.command.send(command, params)
        if name == "robot_location":
            self._keep_robot_init(response)
        return parse(response)

    async def async_robot_status(self, *, once: bool = False) -> RobotStatus:
        command, params, _ = DEVICE_READS["switch_status"]
        if once:
            return parse_robot_status(
                await self._async_ask_once(command, params, "status")
            )
        with _timeouts_told_apart(RobotTimeout, "status"):
            response: object = await self._api.command.send(command, params)
        return parse_robot_status(response)

    def _keep_robot_init(self, response: object) -> None:
        """Keep what an ``app_get_init_status`` answer tells, for the run."""
        init = parse_robot_init(response)
        # A fact it lacks does not wipe the one an earlier answer told.
        if init.location is not None:
            self._run.location = init.location
        if init.featureset is not None:
            self._run.featureset = init.featureset

    def schedules_on_robot(self) -> bool | None:
        featureset = self._run.featureset
        return None if featureset is None else featureset == 0

    async def _async_ask_schedule(
        self, command: RoborockCommand, params: DeviceParams, *, once: bool = False
    ) -> object:
        if once:
            return await self._async_ask_once(command, params, "schedule")
        with _timeouts_told_apart(RobotTimeout, "schedule"):
            response: object = await self._api.command.send(command, params)
        return response

    async def async_robot_init(self) -> None:
        self._keep_robot_init(
            await self._async_ask_schedule(RoborockCommand.APP_GET_INIT_STATUS, [])
        )

    async def async_timezone(self, *, once: bool = False) -> str:
        return parse_timezone(
            await self._async_ask_schedule(RoborockCommand.GET_TIMEZONE, [], once=once)
        )

    async def async_timer_ids(self, *, once: bool = False) -> tuple[str, ...]:
        return parse_timer_summary(
            await self._async_ask_schedule(
                RoborockCommand.GET_TIMER_SUMMARY, [], once=once
            )
        )

    async def async_timer(
        self, timer_id: str, *, once: bool = False
    ) -> CleanTimer | UnreadTimer | None:
        return parse_timer_detail(
            timer_id,
            await self._async_ask_schedule(
                RoborockCommand.GET_TIMER_DETAIL, [timer_id], once=once
            ),
        )

    async def _async_send_over_mqtt(
        self, command: str, params: list[Any] | dict[str, Any], *, once: bool
    ) -> object:
        """Send one of ``_MQTT_COMMANDS`` over the library's MQTT channel, once.

        The channel is that of core's map list, the library's public one that has no
        second connection to send over. Only what surely did not go out is sent the
        library's usual way; any other failure passes through. With ``once`` each does:
        the usual way goes on to the cloud after any failure of the local connection,
        also one after the publish.
        """
        short = short_id(str(read_attr(self._device_info, "duid") or ""))
        why: Exception
        try:
            channel = self._api.maps.rpc_channel  # ValueError: not set up
        except (AttributeError, ValueError) as err:
            why = err
        else:
            _LOGGER.debug("Sending %s of %s over MQTT", command, short)
            try:
                response: object = await channel.send_command(command, params=params)
            except RoborockException as err:
                if not _surely_not_sent(err):
                    raise
                why = err
            else:
                return response
        if once:
            _LOGGER.debug(
                "Sending %s of %s over MQTT failed before it went out (%s), not sent",
                command,
                short,
                type(why).__name__,
            )
            raise why
        _LOGGER.debug(
            "Sending %s of %s over MQTT failed before it went out (%s), "
            "sent the usual way",
            command,
            short,
            type(why).__name__,
        )
        usual: object = await self._api.command.send(command, params)
        return usual

    async def async_send(
        self, command: str, params: list[Any] | dict[str, Any], *, once: bool = False
    ) -> object:
        with _timeouts_told_apart(ControlTimeout, "control"):
            try:
                async with asyncio.timeout(SEND_ONCE_SECONDS if once else None):
                    response: object = await (
                        self._async_send_over_mqtt(command, params, once=once)
                        if command in _MQTT_COMMANDS
                        else self._api.command.send(
                            command, _EmptyObject() if params == {} else params
                        )
                    )
            except TimeoutError as err:
                raise ControlTimeout("a control request timed out") from err
            except RoborockException as err:
                if not robot_answered(err):
                    raise
                # Only the type: the message may hold what the robot sent.
                raise ControlAnswerError(type(err).__name__) from err
        return response


def _online_notice(payload: bytes | None) -> bool:
    """Whether the vacuum is connected, by the plain JSON of ``ONLINE_PROTOCOL``.

    Raises on anything else; the message of the error may hold what came.
    """
    if payload is None:
        raise TypeError("no payload")
    notice = json.loads(payload)
    online = notice.get("online") if isinstance(notice, dict) else None
    if not isinstance(online, bool):
        raise ValueError("no notice of the connection")
    return online


def _is_ours(dp: int) -> bool:
    """Whether a data point of a wet-dry vacuum may be asked for and passed on."""
    return dp <= MAX_WET_DRY_DP or dp == WET_DRY_SCHEDULE_DP


class WetDrySource:
    """Listens to one wet-dry vacuum on core's connection, asks it and commands it.

    The library keeps neither the raw values nor the data points and the notice that
    it does not know, so this subscribes to the channel of core's ``DyadApi``, a
    private attribute (``_channel``, pinned in ``test_core_compat.py``). It goes once
    core ships a library that gives the state of these vacuums.

    The connection is the one the robots of the account use. So a query and a command
    are only published: an answer that does not come is not counted by the library as a
    timeout, three of which restart that connection. When and how often one goes is up
    to the caller. And nothing here adds a listener to core's coordinator, which would
    make core poll the vacuum.
    """

    def __init__(self, coordinator: Any) -> None:
        """``coordinator``: core's one of the vacuum."""
        self._api = coordinator.api
        self._product = coordinator.device.product
        self.duid: str = coordinator.duid
        self.model: str = self._product.model

    def _channel(self) -> Any:
        channel = getattr(self._api, "_channel", None)
        if channel is None:
            raise RoborockUnsupportedFeature("the library has no such channel")
        return channel

    async def async_listen(
        self,
        on_values: Callable[[Mapping[int, object]], None],
        on_online: Callable[[bool], None],
    ) -> Callable[[], None]:
        """Pass on what the vacuum sends until the returned function is called.

        ``on_values`` gets the raw values of each message, by data point; none when it
        held only what is not passed on, which still tells that the vacuum spoke.
        ``on_online`` gets each notice whether the vacuum is connected. Raises
        ``RoborockException`` when it cannot listen.

        Do not call the returned function from one of the two: the library would skip
        the next listener of that message.
        """
        short = short_id(self.duid)
        told: set[str] = set()
        was_online: bool | None = None
        stopped = False

        def log_once(what: str, why: str) -> None:
            line = f"{what}: {why}"
            if line not in told:
                told.add(line)
                _LOGGER.debug("Message of wet-dry vacuum %s %s", short, line)

        def note_online(online: bool) -> None:
            nonlocal was_online
            if online is not was_online:
                was_online = online
                _LOGGER.debug(
                    "Wet-dry vacuum %s %s",
                    short,
                    "is online" if online else "went offline",
                )
            on_online(online)

        def on_message(message: RoborockMessage) -> None:
            if stopped:
                return
            protocol: int = message.protocol
            tell: Callable[[], None]
            # Only the type of an error is logged: its text may hold the payload.
            try:
                if protocol == RoborockMessageProtocol.RPC_RESPONSE:
                    values = {
                        dp: value
                        for dp, value in decode_a01_response(message).items()
                        if _is_ours(dp)
                    }
                    tell = partial(on_values, values)
                elif protocol == ONLINE_PROTOCOL:
                    tell = partial(note_online, _online_notice(message.payload))
                else:
                    log_once("dropped", f"protocol {protocol}, not one we read")
                    return
            except Exception as err:  # never raise into the library
                log_once("dropped", f"protocol {protocol}, {type(err).__name__}")
                return
            try:
                tell()
            except Exception as err:  # never raise into the library
                log_once("not taken in", type(err).__name__)

        try:
            remove = await self._channel().subscribe(on_message)
        except BaseException:
            # A cancelled subscription leaves its callback in the library.
            stopped = True
            raise
        _LOGGER.debug("Listening to wet-dry vacuum %s", short)

        def stop() -> None:
            nonlocal stopped
            if stopped:  # the library's own raises the second time
                return
            stopped = True
            try:
                remove()
            except Exception as err:  # it hears nothing any more either way
                _LOGGER.debug(
                    "Wet-dry vacuum %s: the listener was not removed: %s",
                    short,
                    type(err).__name__,
                )

        return stop

    def supported(self, dps: Sequence[int]) -> list[int]:
        """Those of the data points that the vacuum has, by its product."""
        # Empty: the account does not tell what the product has.
        known = read_attr(self._product, "supported_schema_ids")
        return [int(dp) for dp in dps if _is_ours(dp) and (not known or dp in known)]

    def lists(self, dp: int) -> bool:
        """Whether the product names the data point; false when it names none at all."""
        known = read_attr(self._product, "supported_schema_ids")
        return bool(known) and dp in known

    async def async_query(self, dps: Sequence[int]) -> bool:
        """Ask for data points; whether the request is confirmed as sent.

        False is no proof that nothing went out: the library gives up waiting for the
        connection after 30 s, and the request may still go. Those that the vacuum does
        not have (``supported``) are left out. The answer comes to ``async_listen`` as
        any message, often as several, or not at all. Raises nothing.
        """
        short = short_id(self.duid)
        try:
            asked = self.supported(dps)
            if not asked:
                _LOGGER.debug(
                    "Query of wet-dry vacuum %s not sent: it has none of the "
                    "data points",
                    short,
                )
                return False
            # As the library's ``query_values``, but for the wait.
            await self._channel().publish(
                encode_mqtt_payload(
                    {RoborockDyadDataProtocol.ID_QUERY: asked},
                    value_encoder=json.dumps,
                )
            )
        except Exception as err:  # the vacuum is asked again later
            _LOGGER.debug(
                "Query of wet-dry vacuum %s not confirmed as sent: %s",
                short,
                type(err).__name__,
            )
            return False
        _LOGGER.debug(
            "Query of wet-dry vacuum %s sent: %d data points", short, len(asked)
        )
        return True

    async def async_send(self, values: Mapping[WetDryDp, int]) -> bool:
        """Write data points in one message; whether it is confirmed as sent.

        Nothing goes out when one of them is not in ``WRITABLE``. It is published once
        and never again. Else False is no proof that nothing went out, as for a query.
        What the vacuum does comes to ``async_listen``. Raises nothing but
        ``CancelledError``: cancelled while the library still waits for its connection,
        the message never goes; later it may have gone.
        """
        short = short_id(self.duid)
        if not values or not WRITABLE.issuperset(values):
            _LOGGER.debug(
                "Command to wet-dry vacuum %s not sent: not one that may be written",
                short,
            )
            return False
        # Plain integers without an encoder, as the library's ``set_value``; that of a
        # query would make texts of them. Not its enum either: that turns a number
        # which it does not know into another data point.
        data: dict[Any, int] = {int(dp): value for dp, value in values.items()}
        try:
            await self._channel().publish(encode_mqtt_payload(data))
        except Exception as err:  # the caller tells the user
            _LOGGER.debug(
                "Command to wet-dry vacuum %s not confirmed as sent: %s",
                short,
                type(err).__name__,
            )
            return False
        _LOGGER.debug(
            "Command to wet-dry vacuum %s sent: %d data points", short, len(data)
        )
        return True

    @property
    def is_connected(self) -> bool:
        """Whether Home Assistant is connected to the cloud; true when not known."""
        channel = read_attr(self._api, "_channel")
        return read_attr(channel, "is_connected") is not False

    def snapshot(self) -> tuple[dict[WetDryDp, int], int | None]:
        """The battery and the use of the parts as core last knew them; sends nothing.

        In the units of the vacuum (minutes used for the parts), and the time of its
        last message in UTC seconds: ``None`` when core has only what the account
        told it. That time says nothing of the age of the values: the message may have
        held none of them.
        """
        held = read_attr(self._api, "values")
        values: dict[WetDryDp, int] = {}
        for dp in (WetDryDp.POWER, WetDryDp.MESH_LEFT, WetDryDp.BRUSH_LEFT):
            value = held.get(dp) if isinstance(held, dict) else None
            if type(value) is not int:
                continue
            # The library turns the minutes used of a part into the seconds left.
            values[dp] = (
                value if dp is WetDryDp.POWER else PART_LIFE_MINUTES - value // 60
            )
        last = read_attr(self._api, "last_message_time")
        return values, int(last.timestamp()) if isinstance(last, datetime) else None
