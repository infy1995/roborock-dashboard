"""The simulated vacuum: python-roborock's V1 simulator with what we need.

`V1VacuumSimulator` answers the commands core polls by default and anything
else with `"ok"`, which leaves core's vacuum unavailable and hides a new
command. `SimulatedVacuum` records every command, answers the ones core and we
send with made-up values, frames binary answers (maps and photos) as the robot
does, and answers a command nothing handles with an RPC error that
`unknown_commands()` reports.
"""

from __future__ import annotations

import asyncio
import copy
import gzip
import json
import logging
import struct
import time
from collections.abc import Callable, Sequence
from dataclasses import replace
from typing import Any, Literal, NamedTuple

from roborock import RoborockInCleaning
from roborock.data import HomeDataDevice, HomeDataProduct, RoborockCategory
from roborock.data.v1.v1_code_mappings import (
    RoborockChargeStatus,
    RoborockDockTypeCode,
    RoborockStateCode,
)
from roborock.data.v1.v1_containers import CleanSummary, DnDTimer
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol
from roborock.testing import (
    DEFAULT_APP_INIT,
    DEFAULT_LOCAL_KEY,
    DEFAULT_PRODUCT_ID,
    FakeChannel,
    V1VacuumSimulator,
)

from tests.sim.house import HOUSE, OFFICE, MapState
from tests.sim.photos import patrol_photos, photo

_LOGGER = logging.getLogger(__name__)

DUID = "sim_saros_0001"
NAME = "Demo robot"
MAP_NAME = "Downstairs"

# The stock `new_feature_info_str` (bit 13) plus three bits of python-roborock's
# NewFeatureStrBit: 76 CLEAN_HISTORY_TIME_LINE and 91 CLEAN_TIME_LINE (the
# library's is_clean_history_time_line_supported and is_clean_time_line_supported,
# which the integration needs to read the history and live timelines) and 100
# COLLECT_DUST_COUNT_SHOW; and the two bits of the actions during a clean, 0x02000000
# (skip a place) and 0x04000000 (add an area). Nothing else, so core polls no more
# than it must.
NEW_FEATURE_INFO_STR = "00000010080010000000000006002000"


# What `with_dock` adds: bits 34 (the automatic water amount), 41 (heated water),
# 53 (emptying during a clean), 83 (drying at a set time) and 112 (more cleaning
# solution) of the feature string; and bit 25 (the dust settings) and bit 15 of the
# upper half (drying) of the feature number.
# Bit 27: the robot drains its own tank into the dock.
DOCK_FEATURE_BITS = (27, 34, 41, 53, 83, 112)
# What `wash_status` names (its high byte) while the dock cleans its tray and while it
# drains the robot's tank; the low byte is a step, 0 once the job is over.
TRAY_JOB = 6
TANK_JOB = 9
DOCK_FEATURE_INFO = (1 << 25) | (1 << 47)
DOCK_MODEL = "roborock.vacuum.a144"
# What `with_settings` adds for the carpets, in the feature string: bits 3 (deep
# cleaning), 23 (carpets first), 49 (only cross), 57 (stronger suction), 104 (the side
# brush) and 105 (wires); and bit 9 of the feature number (carpets at all).
CARPET_FEATURE_BITS = (3, 23, 49, 57, 104, 105)
CARPET_FEATURE_INFO = 1 << 9
# The bits of `switch_status`: carpets first, and only cross the carpets.
CARPET_FIRST = 8
CROSS_CARPETS = 32
# What it adds for the floors: bits 34 (mopping again), 36 (fewer collisions), 40 (the
# mop reaches out), 43 (things of pets), 54 (the side brush reaches out), 56 (heavy
# dirt), 63 (gaps), 70 (the direction) and 80 (taking the mops off).
FLOOR_FEATURE_BITS = (34, 36, 40, 43, 54, 56, 63, 70, 80)
# The bit of `switch_status` for mopping again.
MOP_AGAIN = 16
SIDE_BRUSH = "disable_sidebrush_lift_status"
WIRES = "nearbycarpet_detecting_wire_status"
CLEAN_DIRECTION = "clean_direction_status"
REMOVE_MOP = "enable_remove_mop_status"
# What `with_room_settings` adds, in the feature string: bits 47 (chosen rooms can be
# started with their own settings) and 51 (a room has its own passes).
ROOM_FEATURE_BITS = (47, 51)
# What `with_robot_settings` adds: bits 2 (what do not disturb suppresses), 14 (the
# offline map), 37 (the voice assistant)
# and 58 (its light) of the feature string, and bits 8 (the child lock), 24 (the status
# light) and 45 (off-peak charging) of the feature number. The light of the buttons is
# number 119 of the feature list, which the stock simulator has.
ROBOT_FEATURE_BITS = (2, 14, 37, 58)
ROBOT_FEATURE_INFO = (1 << 8) | (1 << 24) | (1 << 45)
# What `with_camera` adds: bit 50 of the feature string, photos of pets. The other
# options of the camera come with the model.
CAMERA_FEATURE_BITS = (50,)
# What `with_patrol_photos` adds: bit 48 of the feature string.
PATROL_FEATURE_BITS = (48,)
# Its camera word: every option on, with the consent to photos and live video.
CAMERA_ON = 28071
# Bits of `common_switch_status` that are of other settings than the offline map.
OTHER_SWITCHES = 18


class Room(NamedTuple):
    """A room of the map: its segment id on the robot, its id and name in the app."""

    segment_id: int
    iot_id: int
    name: str


# The rooms of the house, with made-up ids in the app: 9000001 and up.
ROOMS: tuple[Room, ...] = tuple(
    Room(segment_id, 9_000_001 + index, name)
    for index, (segment_id, name) in enumerate(HOUSE.rooms.items())
)

# The members of python-roborock's simulator this package relies on; a library
# update that drops one fails test_seams_exist with its name.
SIMULATOR_MEMBERS: tuple[str, ...] = (
    "_handle_publish",
    "_map_response_messages",
    "app_init",
    "build_map_bytes",
    "clean_summary",
    "close",
    "connect",
    "custom_handlers",
    "default_handlers",
    "device_info",
    "duid",
    "in_cleaning",
    "local_channel",
    "mqtt_channel",
    "product",
    "status",
    "trigger_push_update",
    "v1_channel",
)

# The JSON-RPC error a robot answers to a method it does not know.
UNKNOWN_METHOD = {"code": -32601, "message": "Method not found."}

# The robot's refusal of a parameter, as the Saros answers a timeline request
# that lacks a key. Not seen for a record it does not keep; made up for it.
PARAM_ERROR = {"code": -10005, "message": "param error"}
# What the app sends of a clean in `set_timer`, on a robot with maps and routes;
# `seq_type` only on one with vac then mop. Anything else is an error here.
TIMER_PARAMS = {
    "segments",
    "repeat",
    "fan_power",
    "water_box_mode",
    "clean_mop",
    "seq_type",
    "map_index",
    "mop_mode",
}


class RobotError(Exception):
    """Raised by a handler: the robot answers the request with this error."""

    def __init__(self, error: dict[str, Any]) -> None:
        super().__init__(error["message"])
        self.error = error


# The header of a blob frame (a photo): ROBOROCK, the request id, the header
# size and the payload length, as roborock/protocols/v1_protocol.py reads it.
_BLOB_HEADER = struct.Struct("<8sI4sH2sI")

type Handler = Callable[[Any], Any]
type Builder = Callable[[Any], bytes]


class Blob(NamedTuple):
    """How a command is answered over the blob channel."""

    build: Callable[[Any], bytes | None]
    packed: bool
    frames: int


# Events of a timeline page, made up: the robot's page size is not known. A
# clean of a few rooms fills more than one page, so paging is read too.
PAGE_SIZE = 30


def timeline_page(begin: Any, events: list[dict[str, Any]], offset: int) -> Any:
    """Answer a timeline request from `offset` on, as the robot pages it.

    Past the last event the robot answers `{}`; a clean without events gets
    an empty first page.
    """
    if offset and offset >= len(events):
        return {}
    page = events[offset : offset + PAGE_SIZE]
    return {
        "begin": begin,
        "from": offset,
        "num": len(page),
        "more": int(offset + len(page) < len(events)),
        "events": page,
    }


# The suction, the water and the route of SmartPlan; one of them is enough.
SMART_PLAN = (110, 209, 306)


class SimulatedVacuum(V1VacuumSimulator):
    """A V1 vacuum that answers what core and the integration ask."""

    # The robot's own settings.
    volume = 50
    voice_assistant = 0
    assistant_light = 0
    child_lock = 0
    button_light = 0
    status_light = 0
    offline_map = 0
    off_peak = 0
    # Hour, minute, hour, minute; kept while it is off.
    off_peak_hours = (0, 0, 0, 0)
    # Whether it charges only in them now; the stock simulator never waits so.
    waits_off_peak = False
    # What do not disturb suppresses; its hours and whether it is on: `dnd_timer`.
    dnd_actions = (("resume", 1), ("vol", 1), ("led", 0), ("dust", 1), ("dry", 0))
    # The zone `get_timezone` answers.
    robot_zone = DEFAULT_APP_INIT.local_info.timezone
    # The schedules it keeps, by id and in order, as `get_timer_detail` answers
    # them; None: a robot whose schedules are kept elsewhere (`with_schedules`).
    timers: dict[str, list[Any]] | None = None
    # How it answers the detail of an id it does not have: not known of a robot.
    timer_missing: Literal["empty", "error"] = "empty"
    # After how many reads of a schedule or the list a change of one shows.
    timer_late = 0
    # Not known of a robot either: whether a save turns on an entry that is off, and
    # what it makes of the plain form of `set_timer`.
    timer_edit_turns_on = True
    timer_stores: Literal[
        "as_sent",
        "whole_home",
        "other_time",
        "other_date",
        "other_water",
        "disabled",
        "nothing",
    ] = "as_sent"
    # Seen on a robot: it adds the order of the cleaning and leaves `clean_mop` out.
    timer_fills_in = True
    # The changes that do not show yet, each with the reads left until it does.
    _late_timers: tuple[tuple[int, Callable[[], object]], ...] = ()
    # The request ids that `timer_silent` left without an answer.
    _silent_reads: frozenset[int] = frozenset()

    def __init__(  # noqa: PLR0915 - one statement per thing the robot knows
        self,
        *,
        duid: str = DUID,
        name: str = NAME,
        map_name: str = MAP_NAME,
        rooms: Sequence[Room] = ROOMS,
    ) -> None:
        product = HomeDataProduct(
            id=DEFAULT_PRODUCT_ID,
            name="Roborock Vacuum",
            model="roborock.vacuum.s7",
            category=RoborockCategory.VACUUM,
        )
        device_info = HomeDataDevice(
            duid=duid,
            name=name,
            local_key=DEFAULT_LOCAL_KEY,
            product_id=product.id,
            sn="SIM0000000001",
            pv="1.0",
            fv="02.00.00",
            online=True,
        )
        app_init = replace(
            DEFAULT_APP_INIT,
            local_info=replace(DEFAULT_APP_INIT.local_info),
            feature_info=list(DEFAULT_APP_INIT.feature_info),
            new_feature_info_str=NEW_FEATURE_INFO_STR,
        )
        # A robot that has not cleaned yet: the cleans come from a scenario.
        summary = CleanSummary(
            clean_time=0,
            clean_area=0,
            clean_count=0,
            dust_collection_count=0,
            records=[],
        )
        super().__init__(
            duid=duid,
            app_init=app_init,
            device_info=device_info,
            product=product,
            clean_summary=summary,
        )
        self.map_name = map_name
        # False after `without_maps`: core makes no image entity.
        self.has_map = True
        self.rooms: list[Room] = list(rooms)
        self.sent: list[tuple[str, Any]] = []
        # The ids of the requests in `sent`, in the same order.
        self.request_ids: list[int] = []
        # Messages with a payload that is no JSON-RPC request this can read.
        self.undecoded: list[RoborockMessage] = []
        self._maps: dict[str, Builder] = {}
        self._blobs: dict[str, Blob] = {}
        # The photos of patrols that the robot still has: the ids of the drawings by
        # the patrol's task and the place.
        self.patrol_photos: dict[tuple[int, int, int], tuple[str, ...]] = {}
        self._unknown: list[str] = []
        # What the robot reports as `in_cleaning`; None: as the stock
        # simulator does, which sees a clean only in the state "cleaning" (5)
        # and so none in a room clean (18) or its mop washes.
        self.clean_task: RoborockInCleaning | None = None
        # Whether it stayed on its dock on the way back to an open clean, still
        # counting as returning; the stock simulator returns only in that state.
        self.stayed_on_dock = False
        # The map as it is now: the house, the path so far and the robot.
        self.map_state = MapState()
        # The cleaning order of the rooms the robot keeps; empty: none.
        self.clean_sequence: list[int] = []
        # The settings of each room, an entry for each that has its own: all but the
        # office. One entry has a field that is made up, as one we do not know.
        self.room_table: list[dict[str, Any]] = [
            {
                "segment": room.segment_id,
                "fan_power": 102,
                "water_box_mode": 202,
                "mop_mode": 300,
                "repeat": 1,
            }
            for room in self.rooms
            if room.segment_id != OFFICE
        ]
        if self.room_table:
            self.room_table[0]["made_up"] = [1, 2]
        # The settings of the dock, as its getters answer them. When the bin is
        # emptied is in the status (`auto_dust_collection`).
        self.smart_wash = {"smart_wash": 0, "wash_interval": 1500}
        self.wash_towel_mode = {"wash_mode": 0}
        self.dust_collection_mode = {"mode": 0}
        self.water_temperature = {"wash_water_temperature": 0}
        self.cleaning_fluid = {"status": 0}
        self.dryer: dict[str, Any] = {"status": 1, "on": {"dry_time": 10800}}
        # The settings of the carpets, by our reads of them; `switch_status` is a part
        # of the whole status only.
        self.carpet_clean_mode = 3
        self.switch_status = 0
        self.carpet_boost = 1
        self.carpet_deep_clean = 0
        self.robot_settings = {
            SIDE_BRUSH: 1,
            WIRES: 0,
            CLEAN_DIRECTION: 0,
            REMOVE_MOP: 0,
        }
        # Those of the floors with a command of their own; how it avoids collisions is
        # in the status (`collision_avoid_status`).
        self.side_brush_reach = 0
        self.mop_reach = 0
        self.gap_clean = 0
        self.heavy_dirt = 0
        self.pet_things = 0
        # The camera word as `get_camera_status` answers it; the status has its own
        # (`status.camera_status`), which may lag behind. Bit 10: it takes photos.
        self.camera_word = self.status.camera_status or 1 << 10
        # What a write of it that is answered changes: also the status, which "word"
        # leaves behind, or nothing at all.
        self.camera_write: Literal["both", "word", "none"] = "both"
        # The commands that are carried out but not answered, and those that the local
        # connection alone answers with an error, without carrying them out.
        self.unanswered: set[str] = set()
        self.local_errors: set[str] = set()
        # How many of the next reads of a schedule get no answer, by its id. A read
        # sent again over the other connection has the same request id and is one.
        self.timer_silent: dict[str, int] = {}
        # The live timeline: of the clean under way, or of the last one until
        # the next starts (raw events, as `get_rt_clean_detail` pages them).
        self.live_begin: int | None = None
        self.live_events: list[dict[str, Any]] = []
        # The cleans the robot keeps, by record id: the record, its timeline
        # and its map at the end. The ids it lists are `clean_summary.records`.
        self.records: dict[int, dict[str, Any]] = {}
        self.timelines: dict[int, list[dict[str, Any]]] = {}
        self.past_maps: dict[int, MapState] = {}
        for method, handler in self._handlers().items():
            self.handle(method, handler)
        self.answer_map("get_map_v1", lambda params: HOUSE.map_bytes(self.map_state))
        # A clean it keeps no map of gets the house without a path.
        self.answer_map(
            "get_clean_record_map",
            lambda params: HOUSE.map_bytes(
                self.past_maps.get(params.get("start_time"), MapState())
            ),
        )
        # A photo of any id is a drawing of its own: the library's blob channel
        # waits only for a blob frame, so an error answer to an unknown id would
        # hang until its timeout, which the frozen clock never reaches. The
        # channel puts the request in `data_filter`.
        self.answer_blob(
            "get_photo", lambda params: photo(params["data_filter"]["img_id"])
        )
        # Not packed, and with the place in the parameters themselves. What the robot
        # says of photos it has no more is not known: an error here.
        self.answer_blob("get_patrol_photo", self._patrol_photos, packed=False)

    def with_dock(self) -> SimulatedVacuum:
        """Make this a robot whose dock has all settings of the integration.

        It washes the mop with heated water and a cleaning solution, empties the
        bin and dries. It also cleans its tray and drains the robot's tank. Call it
        before core connects.
        """
        self.product.model = DOCK_MODEL
        self.status.dock_type = RoborockDockTypeCode(16)
        # Bits 10 and 11 of the dock's status: there is a cleaning solution.
        self.status.dss = (self.status.dss or 0) | 2 << 10
        self.status.auto_dust_collection = 2
        self.app_init.new_feature_info |= DOCK_FEATURE_INFO
        bits = int(NEW_FEATURE_INFO_STR, 16)
        for bit in DOCK_FEATURE_BITS:
            bits |= 1 << bit
        self.app_init.new_feature_info_str = f"{bits:0{len(NEW_FEATURE_INFO_STR)}x}"
        self.smart_wash = {"smart_wash": 1, "wash_interval": 1200}
        self.wash_towel_mode = {"wash_mode": 10}
        self.dust_collection_mode = {"mode": 4}
        self.water_temperature = {"wash_water_temperature": 2}
        self.cleaning_fluid = {"status": 1}
        self.dryer = {
            "status": 1,
            "on": {"dry_time": 10800},
            "cron": "33 13 * * *",
        }
        return self

    def with_settings(self) -> SimulatedVacuum:
        """Make this a robot with all settings of the integration, not only the dock's.

        A European one that vacuums carpets, first of all, with the side brush down
        and past wires. On floors it mops heavy dirt again, reaches out with its brush
        and mop and takes its mops off. Call it before core connects.
        """
        self.with_dock()
        self.app_init.local_info.location = "de"
        self.app_init.new_feature_info |= CARPET_FEATURE_INFO
        flags = self.app_init.new_feature_info_str
        bits = int(flags, 16)
        for bit in CARPET_FEATURE_BITS + FLOOR_FEATURE_BITS:
            bits |= 1 << bit
        self.app_init.new_feature_info_str = f"{bits:0{len(flags)}x}"
        self.switch_status = MOP_AGAIN | CARPET_FIRST
        self.robot_settings |= {WIRES: 1, CLEAN_DIRECTION: 2, REMOVE_MOP: 1}
        self.side_brush_reach = self.mop_reach = self.heavy_dirt = 1
        return self.with_robot_settings()

    def with_robot_settings(self) -> SimulatedVacuum:
        """Make this a robot with all of its own settings: sound, lights, charging.

        Off-peak charging is off, do not disturb on, and no two of the rows with a value
        of 0 or 1 that follow each other are alike. Call it before core connects, and
        after `with_dock`.
        """
        self.app_init.new_feature_info |= ROBOT_FEATURE_INFO
        flags = self.app_init.new_feature_info_str
        bits = int(flags, 16)
        for bit in ROBOT_FEATURE_BITS:
            bits |= 1 << bit
        self.app_init.new_feature_info_str = f"{bits:0{len(flags)}x}"
        self.voice_assistant = self.child_lock = self.status_light = 1
        self.offline_map = 1
        return self

    def with_patrol_photos(self) -> SimulatedVacuum:
        """Make this a robot that takes photos on a patrol.

        Call it before core connects.
        """
        flags = self.app_init.new_feature_info_str
        bits = int(flags, 16)
        for bit in PATROL_FEATURE_BITS:
            bits |= 1 << bit
        self.app_init.new_feature_info_str = f"{bits:0{len(flags)}x}"
        return self

    def with_camera(self) -> SimulatedVacuum:
        """Make this a robot with all options of the camera, all of them on.

        The consent to photos was given in the app, and live video is on. Call it
        before core connects.
        """
        self.product.model = DOCK_MODEL
        flags = self.app_init.new_feature_info_str
        bits = int(flags, 16)
        for bit in CAMERA_FEATURE_BITS:
            bits |= 1 << bit
        self.app_init.new_feature_info_str = f"{bits:0{len(flags)}x}"
        self.status.camera_status = self.camera_word = CAMERA_ON
        return self

    def with_room_settings(self) -> SimulatedVacuum:
        """Make this a robot that also keeps the passes of a room and starts such rooms.

        All settings of the integration too (`with_settings`). Call it before core
        connects.
        """
        self.with_settings()
        flags = self.app_init.new_feature_info_str
        bits = int(flags, 16)
        for bit in ROOM_FEATURE_BITS:
            bits |= 1 << bit
        self.app_init.new_feature_info_str = f"{bits:0{len(flags)}x}"
        return self

    def with_schedules(self, *timers: list[Any]) -> SimulatedVacuum:
        """Make this a robot that keeps its schedules itself, with these to begin with.

        Each as the robot answers it: `[id, status, [cron, [method, params]]]`; they
        are copied. Call it after the other `with_*`. Once core is connected it
        holds for what is asked from then on, our own read of the init status too.
        """
        self.app_init.local_info.featureset = 0
        self.app_init.local_info.timezone = self.robot_zone = "Europe/Warsaw"
        self.timers = {timer[0]: copy.deepcopy(timer) for timer in timers}
        return self

    def without_maps(self) -> None:
        """Make this a robot that has no map, so no rooms either.

        It lists no map and no room, so core makes no image entity; the map of a
        past clean is answered with an empty one, which the integration takes as
        final.
        """
        self.has_map = False
        self.rooms = []
        self.handle(
            "get_multi_maps_list",
            lambda params: [
                {
                    "max_multi_map": 4,
                    "max_bak_map": 1,
                    "multi_map_count": 0,
                    "map_info": [],
                }
            ],
        )
        self.answer_map("get_clean_record_map", lambda params: b"")

    @property
    def in_cleaning(self) -> RoborockInCleaning:
        """Return what `clean_task` says, else what the stock simulator does."""
        if self.clean_task is not None:
            return self.clean_task
        return super().in_cleaning

    @property
    def in_returning(self) -> int:
        """Return 1 also for a robot that stayed on its dock (`stayed_on_dock`)."""
        return 1 if self.stayed_on_dock else super().in_returning

    def get_status_dict(self) -> dict[str, Any]:
        """Return the status; a task runs from its start until its end on the dock.

        The stock simulator always says that a new one could begin.
        """
        runs = (
            self.clean_task is not None
            or self.in_cleaning != RoborockInCleaning.complete
        )
        self.status.in_fresh_state = 0 if runs else 1
        return super().get_status_dict()

    def _handlers(self) -> dict[str, Handler]:
        """Return the answers to the getters the stock simulator lacks."""
        return {
            "get_multi_maps_list": lambda params: [
                {
                    "max_multi_map": 4,
                    "max_bak_map": 1,
                    "multi_map_count": 1,
                    "map_info": [
                        {
                            "mapFlag": 0,
                            "add_time": 1765000000,
                            "length": len(self.map_name),
                            "name": self.map_name,
                            "bak_maps": [],
                        }
                    ],
                }
            ],
            "get_room_mapping": lambda params: [
                [room.segment_id, str(room.iot_id), 0] for room in self.rooms
            ],
            "get_dust_collection_mode": lambda params: self.dust_collection_mode,
            "get_wash_towel_mode": lambda params: self.wash_towel_mode,
            "get_smart_wash_params": lambda params: self.smart_wash,
            "get_wash_water_temperature": lambda params: self.water_temperature,
            "get_auto_delivery_cleaning_fluid": lambda params: self.cleaning_fluid,
            "app_get_dryer_setting": lambda params: self.dryer,
            # Their writes, kept as they were sent.
            "set_dust_collection_mode": self._keep("dust_collection_mode"),
            "set_wash_towel_mode": self._keep("wash_towel_mode"),
            "set_smart_wash_params": self._keep("smart_wash"),
            "set_auto_delivery_cleaning_fluid": self._keep("cleaning_fluid"),
            "app_set_dryer_setting": self._keep("dryer"),
            "set_wash_water_temperature": self._set_water_temperature,
            "set_dust_collection_switch_status": self._set_dust_switch,
            # The settings of the carpets.
            "get_prop": self._get_prop,
            "get_carpet_clean_mode": lambda params: [
                {"carpet_clean_mode": self.carpet_clean_mode}
            ],
            "set_carpet_clean_mode": self._set_carpet_clean_mode,
            "app_set_cross_carpet_cleaning_status": self._set_cross_carpets,
            "app_set_priority_carpet_cleaning_status": self._set_carpet_first,
            "get_carpet_mode": lambda params: [{"enable": self.carpet_boost}],
            "set_carpet_mode": self._set_carpet_boost,
            "app_get_carpet_deep_clean_status": lambda params: {
                "status": self.carpet_deep_clean
            },
            "app_set_carpet_deep_clean_status": self._set_carpet_deep_clean,
            "app_get_robot_setting": lambda params: {
                "status": self.robot_settings[params["name"]]
            },
            "app_set_robot_setting": self._set_robot_setting,
            # The settings of the floors.
            "get_right_brush_stretch_status": self._status_of("side_brush_reach"),
            "set_right_brush_stretch_status": self._set_status_of("side_brush_reach"),
            "get_stretch_tag_status": self._status_of("mop_reach"),
            "set_stretch_tag_status": self._set_status_of("mop_reach"),
            "get_gap_deep_clean_status": self._status_of("gap_clean"),
            "set_gap_deep_clean_status": self._set_status_of("gap_clean"),
            "get_dirty_object_detect_status": self._status_of("heavy_dirt"),
            "set_dirty_object_detect_status": self._set_status_of("heavy_dirt"),
            "get_pet_supplies_deep_clean_status": self._status_of("pet_things"),
            "set_pet_supplies_deep_clean_status": self._set_status_of("pet_things"),
            "app_set_dirty_replenish_clean_status": self._set_mop_again,
            "set_collision_avoid_status": self._set_collision,
            # The robot's own settings.
            "get_sound_volume": lambda params: [self.volume],
            "change_sound_volume": self._set_volume,
            "get_voice_service_switch": lambda params: {"data": self.voice_assistant},
            "set_voice_service_switch": self._set_switch("voice_assistant", "data"),
            "get_ap_mic_led_status": self._status_of("assistant_light"),
            "set_ap_mic_led_status": self._set_switch("assistant_light", "status"),
            "get_child_lock_status": lambda params: {"lock_status": self.child_lock},
            "set_child_lock_status": self._set_switch("child_lock", "lock_status"),
            "get_led_status": lambda params: [self.button_light],
            "set_led_status": self._set_button_light,
            "get_flow_led_status": self._status_of("status_light"),
            "set_flow_led_status": self._set_switch("status_light", "status"),
            "get_valley_electricity_timer": self._off_peak_answer,
            "set_valley_electricity_timer": self._set_off_peak,
            "close_valley_electricity_timer": self._close_off_peak,
            "get_dnd_timer": self._dnd_answer,
            "set_dnd_timer": self._set_dnd,
            "close_dnd_timer": self._close_dnd,
            "set_dnd_timer_actions": self._set_dnd_actions,
            "get_offline_map_status": lambda params: {
                "common_switch_status": OTHER_SWITCHES | self.offline_map
            },
            "set_offline_map_status": self._set_switch("offline_map", "status"),
            # The schedules.
            "get_timezone": lambda params: [self.robot_zone],
            "get_timer_summary": lambda params: list(self._read_timers()),
            "get_timer_detail": self._timer_detail,
            "set_timer": self._save_timer,
            "upd_timer": self._switch_timer,
            "del_timer": self._delete_timer,
            # The timelines of the cleans it keeps (an empty one for any other
            # clean), and the live one (none before a clean has started).
            "get_clean_detail": lambda params: timeline_page(
                params.get("begin"),
                self.timelines.get(params.get("begin"), []),
                params.get("from", 0),
            ),
            "get_rt_clean_detail": lambda params: (
                {}
                if self.live_begin is None
                else timeline_page(
                    self.live_begin, self.live_events, params.get("from", 0)
                )
            ),
            "get_clean_record": self._clean_record,
            "get_camera_status": lambda params: [self.camera_word],
            "set_camera_status": self._set_camera_status,
            "get_random_pkey": lambda params: {
                "pub_key": {"e": "010001", "n": "00c0ffee"}
            },
            # The writes of ours the stock simulator lacks that a test sends
            # through core: a room clean and a zone clean, taken as a robot
            # does (the clean itself is not simulated). Whether they may be
            # sent at all is `check_received`'s question (tests/sim/commands.py).
            "app_segment_clean": lambda params: ["ok"],
            "app_zoned_clean": lambda params: ["ok"],
            # The same with settings of their own, in the mode Customize: the clean
            # is begun, as the status and the map then show it.
            "app_segment_clean_subdivision": self._start_custom_rooms,
            "app_zoned_clean_subdivision": self._start_custom_zones,
            # The actions during a clean, taken without a change of the clean.
            "app_skip_current_cleaning_area": lambda params: ["ok"],
            "app_start_replenish_clean_area": lambda params: ["ok"],
            "resume_segment_clean": lambda params: ["ok"],
            "resume_zoned_clean": lambda params: ["ok"],
            "app_resume": lambda params: ["ok"],
            # The jobs of the dock, and core's switch of the washing turned off.
            "app_amethyst_self_check": lambda params: self._dock_job(TRAY_JOB),
            "app_empty_inbuilt_water_tank": lambda params: self._dock_job(TANK_JOB),
            "app_stop_wash": lambda params: self._end_dock_job(),
            # The cleaning order of the rooms, kept as it was sent.
            "set_clean_sequence": self._set_clean_sequence,
            "get_clean_sequence": lambda params: list(self.clean_sequence),
            # A mode of the cleaning, as its button sends it.
            "set_clean_motor_mode": self._set_motor_mode,
            # The settings of each room: a write replaces the whole table.
            "set_customize_clean_mode": self._set_room_table,
            "get_customize_clean_mode": lambda params: self._room_table_now(),
        }

    def _keep(self, name: str) -> Handler:
        """Return a write that keeps what it is sent as the attribute `name`."""

        def keep(params: dict[str, Any]) -> list[str]:
            setattr(self, name, dict(params))
            return ["ok"]

        return keep

    def _status_of(self, name: str) -> Handler:
        """Return a read that answers the attribute `name` as a `status`."""
        return lambda params: {"status": getattr(self, name)}

    def _set_status_of(self, name: str) -> Handler:
        """Return a write that keeps the `status` it is sent as `name`."""

        def keep(params: dict[str, int]) -> list[str]:
            setattr(self, name, params["status"])
            return ["ok"]

        return keep

    def _set_mop_again(self, params: dict[str, int]) -> list[str]:
        self._switch(MOP_AGAIN, params["status"])
        return ["ok"]

    def _set_collision(self, params: dict[str, int]) -> list[str]:
        self.status.collision_avoid_status = params["status"]
        return ["ok"]

    def _set_switch(self, name: str, key: str) -> Handler:
        """Return a write that keeps the 0 or 1 it is sent under `key` as `name`."""

        def keep(params: Any) -> list[str]:
            if params not in ({key: 0}, {key: 1}):
                raise RobotError(PARAM_ERROR)
            setattr(self, name, params[key])
            return ["ok"]

        return keep

    def _set_volume(self, params: Any) -> list[str]:
        match params:
            case [int(volume)] if 0 <= volume <= 100:
                self.volume = volume
                return ["ok"]
        raise RobotError(PARAM_ERROR)

    def _set_camera_status(self, params: Any) -> list[str]:
        """Take the whole word, as `camera_write` says."""
        if not isinstance(params, list) or [type(item) for item in params] != [int]:
            raise RobotError(PARAM_ERROR)
        if self.camera_write != "none":
            self.camera_word = params[0]
        if self.camera_write == "both":
            self.status.camera_status = params[0]
        return ["ok"]

    def _set_button_light(self, params: Any) -> list[str]:
        if params not in ([0], [1]):
            raise RobotError(PARAM_ERROR)
        self.button_light = params[0]
        return ["ok"]

    def _off_peak_answer(self, params: Any) -> list[dict[str, int]]:
        names = ("start_hour", "start_minute", "end_hour", "end_minute")
        hours = dict(zip(names, self.off_peak_hours, strict=True))
        return [hours | {"enabled": self.off_peak}]

    @staticmethod
    def _period(params: Any) -> tuple[int, int, int, int]:
        """The four numbers of a period, else an error."""
        match params:
            case [int(sh), int(sm), int(eh), int(em)] if (
                max(sh, eh) < 24 and max(sm, em) < 60 and (sh, sm) != (eh, em)
            ):
                return sh, sm, eh, em
        raise RobotError(PARAM_ERROR)

    def _set_off_peak(self, params: Any) -> list[str]:
        """Take a period, which always turns it on."""
        self.off_peak, self.off_peak_hours = 1, self._period(params)
        return ["ok"]

    def _dnd_answer(self, params: Any) -> list[dict[str, Any]]:
        timer = self.dnd_timer
        return [
            {
                "start_hour": timer.start_hour,
                "start_minute": timer.start_minute,
                "end_hour": timer.end_hour,
                "end_minute": timer.end_minute,
                "enabled": timer.enabled,
                "actions": dict(self.dnd_actions),
            }
        ]

    def _set_dnd(self, params: Any) -> list[str]:
        """Take a period, which always turns it on and keeps the actions."""
        self.dnd_timer = DnDTimer(*self._period(params), 1)
        return ["ok"]

    def _close_dnd(self, params: Any) -> list[str]:
        """Turn it off; the hours and the actions stay."""
        if params != []:
            raise RobotError(PARAM_ERROR)
        self.dnd_timer = replace(self.dnd_timer, enabled=0)
        return ["ok"]

    def _set_dnd_actions(self, params: Any) -> list[str]:
        """Take the actions as a whole: one that is left out is gone."""
        known = dict(type(self).dnd_actions)
        if (
            not isinstance(params, dict)
            or not params
            or params.keys() - known.keys()
            or any(value not in {0, 1} for value in params.values())
        ):
            raise RobotError(PARAM_ERROR)
        self.dnd_actions = tuple(params.items())
        return ["ok"]

    def _close_off_peak(self, params: Any) -> list[str]:
        if params != []:
            raise RobotError(PARAM_ERROR)
        self.off_peak = 0
        return ["ok"]

    def _set_water_temperature(self, params: dict[str, int]) -> list[str]:
        # The robot answers it under another name than it is sent.
        self.water_temperature = {"wash_water_temperature": params["values"]}
        return ["ok"]

    def _set_dust_switch(self, params: dict[str, int]) -> list[str]:
        self.status.auto_dust_collection = params["status"]
        return ["ok"]

    def _get_prop(self, params: list[str]) -> list[dict[str, Any]]:
        if params != ["get_status"]:
            raise RobotError(PARAM_ERROR)
        return [self.get_status_dict() | {"switch_status": self.switch_status}]

    def _switch(self, bit: int, on: int) -> None:
        self.switch_status = (self.switch_status & ~bit) | (bit if on else 0)

    def _set_carpet_clean_mode(self, params: dict[str, int]) -> list[str]:
        """Take the mode; to mop or avoid carpets turns off what only vacuuming has."""
        self.carpet_clean_mode = params["carpet_clean_mode"]
        if self.carpet_clean_mode in {0, 2}:
            self._switch(CARPET_FIRST, 0)
            self.robot_settings |= {SIDE_BRUSH: 0, WIRES: 0}
        return ["ok"]

    def _set_cross_carpets(self, params: dict[str, int]) -> list[str]:
        self._switch(CROSS_CARPETS, params["status"])
        if params["status"]:
            self._switch(CARPET_FIRST, 0)
        return ["ok"]

    def _refuse_avoiding(self) -> None:
        """A robot that avoids carpets takes neither carpets first nor the brush."""
        if self.carpet_clean_mode == 0:
            raise RobotError(PARAM_ERROR)

    def _set_carpet_first(self, params: dict[str, int]) -> list[str]:
        self._refuse_avoiding()
        self._switch(CARPET_FIRST, params["status"])
        return ["ok"]

    def _set_carpet_boost(self, params: list[dict[str, int]]) -> list[str]:
        self.carpet_boost = params[0]["enable"]
        return ["ok"]

    def _set_carpet_deep_clean(self, params: dict[str, int]) -> list[str]:
        self.carpet_deep_clean = params["status"]
        return ["ok"]

    def _set_robot_setting(self, params: dict[str, Any]) -> list[str]:
        if params["name"] == SIDE_BRUSH:
            self._refuse_avoiding()
        self.robot_settings[params["name"]] = params["status"]
        return ["ok"]

    def _kept_timers(self) -> dict[str, list[Any]]:
        if self.timers is None:
            raise RobotError(PARAM_ERROR)
        return self.timers

    def _read_timers(self) -> dict[str, list[Any]]:
        """The schedules as a read finds them, with the changes that are due by it."""
        timers = self._kept_timers()
        for left, change in self._late_timers:
            if left == 0:
                change()
        self._late_timers = tuple((n - 1, do) for n, do in self._late_timers if n)
        return timers

    def _change_timer(self, change: Callable[[], object]) -> list[str]:
        if self.timer_late:
            self._late_timers += ((self.timer_late, change),)
        else:
            change()
        return ["ok"]

    def _save_timer(self, params: Any) -> list[str]:
        """Store one schedule in place of the one with its id, or as a new one."""
        timers = self._kept_timers()
        match params:
            case [[str(timer_id), [str(cron), ["start_clean", dict(sent)]]]] if (
                TIMER_PARAMS - {"seq_type"} <= sent.keys() <= TIMER_PARAMS
            ):
                pass
            case _:
                raise RobotError(PARAM_ERROR)
        if self.timer_stores == "nothing":
            return ["ok"]
        stored = dict(sent)
        if self.timer_fills_in:
            del stored["clean_mop"]
            stored["clean_order_mode"] = 0
        status = "on"
        match self.timer_stores:
            case "whole_home":
                stored |= {"segments": "0", "map_index": -1}
            case "other_time":
                cron = " ".join(["1", "1", *cron.split()[2:]])
            case "other_date":
                cron = " ".join([*cron.split()[:2], "1 1 *"])
            case "other_water":
                stored["water_box_mode"] = 200
            case "disabled":
                status = "disable"

        def store() -> None:
            old = timers.get(timer_id)
            keeps = old is not None and not self.timer_edit_turns_on
            timers[timer_id] = [
                timer_id,
                old[1] if old is not None and keeps else status,
                [cron, ["start_clean", stored]],
            ]

        return self._change_timer(store)

    def _switch_timer(self, params: Any) -> list[str]:
        timers = self._kept_timers()
        match params:
            case [str(timer_id), "on" | "off" as status] if timer_id in timers:
                return self._change_timer(
                    lambda: timers[timer_id].__setitem__(1, status)
                )
        raise RobotError(PARAM_ERROR)

    def _delete_timer(self, params: Any) -> list[str]:
        """Forget one schedule; whatever an empty list would do, none is sent."""
        timers = self._kept_timers()
        match params:
            case [str(timer_id)] if timer_id in timers:
                return self._change_timer(lambda: timers.pop(timer_id, None))
        raise RobotError(PARAM_ERROR)

    def _timer_detail(self, params: Any) -> list[Any]:
        """Answer one schedule in a list, or as `timer_missing` says."""
        timers = self._read_timers()
        match params:
            case [str(timer_id)] if timer_id in timers:
                return [timers[timer_id]]
            case [str()] if self.timer_missing == "empty":
                return []
        raise RobotError(PARAM_ERROR)

    def _stays_silent(self, request_id: int, method: str, params: Any) -> bool:
        """Whether a request gets no answer: `unanswered`, else `timer_silent`."""
        if method in self.unanswered:
            self.custom_handlers[method](params)
            return True
        if method != "get_timer_detail":
            return False
        if request_id not in self._silent_reads:
            left = self.timer_silent.get(params[0], 0)
            if left == 0:
                return False
            self.timer_silent[params[0]] = left - 1
            self._silent_reads |= {request_id}
        return True

    def _dock_job(self, job: int) -> list[str]:
        """Begin a job of the dock: the robot reports washing, and pushes that."""
        self.status.state = RoborockStateCode.washing_the_mop
        self.status.wash_status = job << 8 | 2
        self.push()
        return ["ok"]

    def _end_dock_job(self) -> list[str]:
        """End the job: the robot charges, and its number stays without a step."""
        self.status.state = RoborockStateCode.charging
        self.status.wash_status = (self.status.wash_status or 0) & 0xFF00
        self.push()
        return ["ok"]

    def _set_clean_sequence(self, params: list[int]) -> list[str]:
        self.clean_sequence = list(params)
        return ["ok"]

    def _set_motor_mode(self, params: list[dict[str, int]]) -> list[str]:
        """Take the suction, water and route of a mode; core hears of it as it polls."""
        for name, code in params[0].items():
            setattr(self.status, name, code)
        return ["ok"]

    def _set_room_table(self, params: list[dict[str, Any]]) -> list[str]:
        """Take the whole table; an entry without a route is refused."""
        if any("mop_mode" not in entry for entry in params):
            raise RobotError(PARAM_ERROR)
        self.room_table = [dict(entry) for entry in params]
        return ["ok"]

    def _room_table_now(self) -> list[dict[str, Any]]:
        """The table as the robot tells it now: in SmartPlan a plan of its own.

        Of every room, and never the user's, which a write goes to in any mode.
        """
        status = self.status
        now = (status.fan_power, status.water_box_mode, status.mop_mode)
        if not any(code == smart for code, smart in zip(now, SMART_PLAN, strict=True)):
            return list(self.room_table)
        return [
            {
                "segment": room.segment_id,
                "fan_power": 104,
                "water_box_mode": 203,
                "mop_mode": 301,
                "repeat": 1,
            }
            for room in self.rooms
        ]

    def enter_smart_plan(self) -> None:
        """Put the robot in SmartPlan, by the codes it then reports."""
        status = self.status
        status.fan_power, status.water_box_mode, status.mop_mode = SMART_PLAN

    def enter_customize(self) -> None:
        """Put the robot in the mode Customize, by the codes it then reports."""
        self.status.fan_power = 106
        self.status.water_box_mode = 204
        self.status.mop_mode = 302

    def _start_custom(self, params: Any) -> list[int]:
        """The ids of a start; one that is no object, or without places, is refused."""
        if not isinstance(params, dict) or not params.get("data"):
            raise RobotError(PARAM_ERROR)
        # Whatever the places have, the status shows the codes of the mode.
        self.enter_customize()
        return [place["id"] for place in params["data"]]

    def _start_custom_rooms(self, params: Any) -> list[str]:
        self.map_state.task_rooms = tuple(self._start_custom(params))
        self.clean_task = RoborockInCleaning.segment_clean_not_complete
        self.status.state = RoborockStateCode.segment_cleaning
        self.push()
        return ["ok"]

    def _start_custom_zones(self, params: Any) -> list[str]:
        self._start_custom(params)
        self.clean_task = RoborockInCleaning.zone_clean_not_complete
        self.status.state = RoborockStateCode.zoned_cleaning
        self.push()
        return ["ok"]

    def _clean_record(self, params: Any) -> Any:
        """Answer a record the robot keeps (a one-item list), else refuse."""
        if isinstance(params, list) and params and params[0] in self.records:
            return [self.records[params[0]]]
        raise RobotError(PARAM_ERROR)

    def _patrol_photos(self, params: dict[str, Any]) -> bytes:
        """Answer with the photos of one place of a patrol, else refuse."""
        place = (params["task_id"], params["x"], params["y"])
        if place not in self.patrol_photos:
            raise RobotError(PARAM_ERROR)
        return patrol_photos(*self.patrol_photos[place], place=place[1:])

    # The last of handle, answer_map and answer_blob for a method decides.

    def handle(self, method: str, handler: Callable[[list[Any]], Any]) -> None:
        """Answer `method` with what `handler` returns for the request's params."""
        self._maps.pop(method, None)
        self._blobs.pop(method, None)
        self.custom_handlers[method] = handler

    def answer_map(self, method: str, build: Callable[[list[Any]], bytes]) -> None:
        """Answer `method` with map bytes, framed and encrypted as `get_map_v1`."""
        self.custom_handlers.pop(method, None)
        self._blobs.pop(method, None)
        self._maps[method] = build

    def answer_blob(
        self,
        method: str,
        build: Callable[[Any], bytes | None],
        *,
        packed: bool = True,
        frames: int = 1,
    ) -> None:
        """Answer `method` with an RPC `["ok"]` and the bytes in blob frames.

        No bytes (`None`): the `["ok"]` alone. A `RobotError`: that error alone.
        """
        self.custom_handlers.pop(method, None)
        self._maps.pop(method, None)
        self._blobs[method] = Blob(build, packed, frames)

    def unknown_commands(self) -> list[str]:
        """Return the commands answered with an error because nothing handles them.

        In order and once each: the library sends a failed command again over
        its other connection.
        """
        return list(dict.fromkeys(self._unknown))

    @property
    def over_mqtt(self) -> list[str]:
        """The commands that came over MQTT, in order."""
        requests = map(_decode_request, self.mqtt_channel.published_messages)
        return [request[1] for request in requests if request is not None]

    @property
    def charge_status(self) -> RoborockChargeStatus:
        if self.waits_off_peak:
            return RoborockChargeStatus.charge_waiting
        return super().charge_status

    def push(self) -> None:
        """Push the robot's status unasked, as it does when its state changes."""
        self.trigger_push_update()

    async def _handle_publish(
        self, message: RoborockMessage, channel: FakeChannel
    ) -> None:
        request = _decode_request(message)
        if request is None:
            if message.payload:
                # Unreadable, so neither recorded nor checked against
                # the lists of tests/sim/commands.py: a change of the library's
                # request encoding must fail the test, not leave that check
                # with nothing.
                _LOGGER.debug("Simulated vacuum cannot read a request")
                self.undecoded.append(message)
            await super()._handle_publish(message, channel)
            return
        request_id, method, params = request
        self.sent.append((method, params))
        self.request_ids.append(request_id)
        if method in self.local_errors and channel is self.local_channel:
            channel.notify_subscribers(_rpc_response(request_id, error=PARAM_ERROR))
            return
        if self._stays_silent(request_id, method, params):
            return
        if (build := self._maps.get(method)) is not None:
            _send(channel, self._map_response_messages(request_id, build(params)))
        elif (blob := self._blobs.get(method)) is not None:
            # A photo comes over the network: the request suspends, so its task
            # ends in a done callback, whatever the thread that writes it does.
            await asyncio.sleep(0)
            _send(channel, _blob_answer(request_id, params, blob))
        elif (handler := self.custom_handlers.get(method)) is not None:
            try:
                answer = _rpc_response(request_id, result=handler(params))
            except RobotError as err:
                answer = _rpc_response(request_id, error=err.error)
            except Exception as err:  # a broken handler of a test: say so
                _LOGGER.debug("Simulated vacuum failed to answer %s", method)
                answer = _rpc_response(
                    request_id,
                    error={"code": -32603, "message": type(err).__name__},
                )
            channel.notify_subscribers(answer)
        elif method in self.default_handlers:
            await super()._handle_publish(message, channel)
        else:
            _LOGGER.debug("Simulated vacuum does not know %s", method)
            self._unknown.append(method)
            channel.notify_subscribers(_rpc_response(request_id, error=UNKNOWN_METHOD))


def _decode_request(message: RoborockMessage) -> tuple[int, str, Any] | None:
    """Return the id, method and params of a JSON-RPC request, or None."""
    if not message.payload:
        return None
    try:
        inner = json.loads(json.loads(message.payload.decode())["dps"]["101"])
        return inner["id"], inner["method"], inner.get("params", [])
    except (ValueError, KeyError, TypeError):
        return None


def _rpc_response(
    request_id: int, *, result: Any = None, error: Any = None
) -> RoborockMessage:
    """Return the robot's RPC answer to a request: a result or an error."""
    answer: dict[str, Any] = {"id": request_id}
    if error is not None:
        answer["error"] = error
    else:
        answer["result"] = result
    payload = {"dps": {"102": json.dumps(answer)}, "t": int(time.time())}
    return RoborockMessage(
        protocol=RoborockMessageProtocol.RPC_RESPONSE,
        payload=json.dumps(payload).encode(),
        seq=request_id,
    )


def _send(channel: FakeChannel, messages: Sequence[RoborockMessage]) -> None:
    for message in messages:
        channel.notify_subscribers(message)


def _blob_answer(request_id: int, params: Any, blob: Blob) -> list[RoborockMessage]:
    """Return the robot's answer to a request for a blob: the reply, then the blob."""
    try:
        data = blob.build(params)
    except RobotError as err:
        return [_rpc_response(request_id, error=err.error)]
    reply = _rpc_response(request_id, result=["ok"])
    return [reply] if data is None else [reply, *_blob_frames(request_id, data, blob)]


def _blob_frames(request_id: int, data: bytes, blob: Blob) -> list[RoborockMessage]:
    """Return the blob frames: the ROBOROCK header and the bytes, packed or not.

    All but the last are of protocol 300, that one of 301.
    """
    body = gzip.compress(data, mtime=0) if blob.packed else data
    header = _BLOB_HEADER.pack(
        b"ROBOROCK", request_id, bytes(4), _BLOB_HEADER.size, bytes(2), len(body)
    )
    payload = header + body
    size = -(-len(payload) // blob.frames)
    return [
        RoborockMessage(
            protocol=RoborockMessageProtocol.MAP_RESPONSE
            if number == blob.frames
            else RoborockMessageProtocol.MAP_RESPONSE_PART,
            payload=payload[(number - 1) * size : number * size],
            seq=number,
            random=request_id,
        )
        for number in range(1, blob.frames + 1)
    ]
