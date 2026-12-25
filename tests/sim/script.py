"""A clean on the simulated vacuum, step by step, as the robot reports it.

`CleanSteps` holds what a robot does in a clean, in the order it reports it:
the timeline events (the raw shape `{"t", "i", "e"}` that
`get_rt_clean_detail` answers with), its state, its path on the map, and at
the end the record. It runs on a clock of its own choice: `Script` moves the
test's frozen clock, `tests.sim.history` a clock of the past.

`Script` drives a `SimulatedVacuum` through a room clean. Each step moves the
frozen clock on, adds the robot's timeline events, sets the robot's status and
map, and ends with a push of the state and an update of core's coordinator,
after which the integration's reads have finished. `dock` ends the clean: it
writes the record, lists it in the clean summary and gives its timeline to
`get_clean_detail`.

The order follows a room clean with mop washes on a robot with a washing dock:
the start, the mop attached and washed first, each room entered (41) and
started with its settings (42) and ended (43), the next room entered right
after the previous one ended, a mop wash between rooms after that, the drive
home, the wash and the dust emptying at the dock, and the end of the task (12).
A room's settings ride on its start (42); `parameter_change` (22) is the robot's
own adjustment after a start or a resume. Every value is made up.
"""

from __future__ import annotations

import asyncio
import json
import time
from dataclasses import dataclass, replace
from datetime import timedelta
from typing import Any

from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard.manager import (
    VacuumManager,
    async_get_managers,
)
from tests.sim.core import Simulated
from tests.sim.house import HOUSE, MapState, Obstacle, Point, Rect
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within

# Core redraws its map at most every 30 s (IMAGE_CACHE_INTERVAL): a step that
# moves the robot lets more time pass before the update.
MAP_STEP_SECONDS = 31
# Core polls every 15 s while a clean runs, and the integration reads the live
# timeline every 15 s (a new state of the robot at once): every step lets that
# much pass.
STEP_SECONDS = 16
# After the dock: core updates, 30 s apart, until the dock tail is over (120 s
# without dock work) and the history has read the record again, its timeline
# and the map of the clean, one request per update: the last came at the fourth
# update in these tests, so six leave two spare.
DOCKED_UPDATES = 6
DOCKED_UPDATE_SECONDS = 30
# Seconds of cleaning per square metre of floor, made up.
SECONDS_PER_M2 = 25
# A recharge in the middle of a clean: the battery at which the robot goes back
# (the card calls a return with 15 % or less a low battery), the charge and the
# battery it goes on with. Made up.
LOW_BATTERY = 15
CHARGE_SECONDS = 2400
CHARGED_BATTERY = 80

# Timeline event types (parsing/enums.py, CleanTimelineEventType).
STATE_CHANGE = 11
TASK_END = 12
CLEAN_RESUME = 13
PARAMETER_CHANGE = 22
DUST_COLLECTION_CHECK = 23
MOP_WASH_CHECK = 24
CLEAN_START = 25
ERROR = 31
SEGMENT_ENTER = 41
SEGMENT_CLEAN_START = 42
SEGMENT_CLEAN_END = 43
RETURN_TO_SELF_CLEAN = 51
MOP_WASH_START = 52
MOP_WASH_END = 53
DUST_COLLECTION_START = 54
MOP_ATTACH = 55

# Who changed the state (field 113).
BY_OTHER, BY_APP, BY_NAVIGATION, BY_MCU = 0, 1, 4, 5
# Why the robot returns to wash (field 511): its battery is low.
LOW_BATTERY_RETURN = 15
# What resumes the clean after a charge (field 131); made up, as no timeline of
# a recharge was seen.
AFTER_CHARGE = 1
# Mop wash modes (field 521): before the clean, between rooms, at the end.
WASH_BEFORE, WASH_BETWEEN, WASH_AFTER = 2, 3, 10

# How a clean was started (field 251 of its start, the record's start_type).
BY_BUTTON, FROM_APP, BY_ROUTINE = 1, 2, 101
# What a clean covers (field 252 of its start, the record's clean_type).
WHOLE_HOME, ZONE, ROOMS = 1, 2, 3
# Why a clean ended (the record's finish_reason): finished, or it could not go
# on (python-roborock's RoborockFinishReason 56 and 32; the latter made up for
# a clean that an error stopped).
FINISHED, COULD_NOT_CONTINUE = 56, 32
# The sub-source of a routine's records: a code, as a robot's records carry it.
ROUTINE_SUB_SOURCE = 823

CHARGING = RoborockStateCode.charging
CLEANING = RoborockStateCode.cleaning
SEGMENT_CLEANING = RoborockStateCode.segment_cleaning
ZONED_CLEANING = RoborockStateCode.zoned_cleaning
RETURNING = RoborockStateCode.returning_home
GOING_TO_WASH = RoborockStateCode.going_to_wash_the_mop
WASHING = RoborockStateCode.washing_the_mop_2
ATTACHING = RoborockStateCode.attaching_the_mop
EMPTYING = RoborockStateCode.emptying_the_bin
IN_ERROR = RoborockStateCode.error
# The robot's `map_status`: the number of the map above the two lowest bits (3: a map
# with rooms), and 63 for one whose number it does not tell, as on patrol.
FIRST_MAP = 3
MAP_WITHOUT_NUMBER = 63 << 2 | 3


@dataclass(frozen=True)
class RoomSettings:
    """How a room is cleaned, in the app's codes, as a room's start reports it."""

    fan_power: int  # field 3, suction 1-10
    water_level: int  # field 4, 0-9
    route: int  # field 5, 0-6
    repeat: int = 1  # field 6, passes
    preference: int = 0  # field 421: 0 normal, 2 smart


class CleanSteps:
    """What the robot does in a clean, one step after the other, without I/O.

    A subclass gives the clock (`_now`, `_pass`), the timeline (`events`), the
    status (`state` and `battery`) and the map the steps write to.
    """

    def __init__(self) -> None:
        self.house = HOUSE
        # Seconds of cleaning per square metre of floor.
        self.pace = SECONDS_PER_M2
        # Seconds of cleaning and floor area (mm²) so far.
        self.duration = 0
        self.area = 0
        # The area counted once per pass, as the record's cleaned_area.
        self.cleaned_area = 0
        self._plan: list[int] = []
        self._settings = RoomSettings(fan_power=3, water_level=2, route=1)
        self._per_room: dict[int, RoomSettings] = {}
        self._entered: set[int] = set()
        self._washes = 0
        self._emptyings = 0
        # Whether the mop is washed at the dock after the clean (53 still due).
        self._washing = False
        self._start_type = FROM_APP
        self._clean_type = ROOMS
        # Where the robot left the floor to charge.
        self._left_at: Point | None = None

    @property
    def events(self) -> list[dict[str, Any]]:
        raise NotImplementedError

    @property
    def status(self) -> Any:
        raise NotImplementedError

    @property
    def map(self) -> MapState:
        raise NotImplementedError

    def _now(self) -> int:
        raise NotImplementedError

    def _pass(self, seconds: int) -> None:
        raise NotImplementedError

    def _emit(self, event_type: int, fields: dict[int, int]) -> None:
        values = {str(key): value for key, value in fields.items()}
        self.events.append({"t": self._now(), "i": event_type, "e": json.dumps(values)})

    def _state(self, new: RoborockStateCode, source: int) -> None:
        """Move the robot to another state, with its timeline event."""
        old = self.status.state
        self._emit(
            STATE_CHANGE,
            {111: old.value, 112: new.value, 1: self.status.battery, 113: source},
        )
        self.status.state = new

    def _drive(self, *points: Point) -> None:
        self.map.path.extend(points)
        self.map.robot = points[-1]

    def _room_settings(self, room: int) -> RoomSettings:
        return self._per_room.get(room, self._settings)

    @property
    def _cleaning_state(self) -> RoborockStateCode:
        """The robot's state while it cleans: a whole home without rooms is 5."""
        by_rooms = self._plan or self._clean_type != WHOLE_HOME
        return SEGMENT_CLEANING if by_rooms else CLEANING

    def _resume(self) -> None:
        """Back to cleaning after a wash; the robot then sets its suction itself.

        It adjusts it twice after a (re)start, a few seconds apart (reason 1).
        """
        self._emit(CLEAN_RESUME, {131: 14})
        self._state(self._cleaning_state, BY_MCU)
        self._emit(PARAMETER_CHANGE, {3: 5, 221: 1})
        self._pass(7)
        self._emit(PARAMETER_CHANGE, {3: self._settings.fan_power, 221: 1})

    def _cleaned(self, area: int, seconds: int, repeat: int) -> None:
        """Count `area` (mm²) cleaned `repeat` times in `seconds`."""
        self._pass(seconds)
        self.duration += seconds
        self.area += area
        self.cleaned_area += area * repeat
        self.status.battery = max(self.status.battery - seconds // 60, 20)

    def _start_steps(
        self,
        rooms: list[int],
        settings: RoomSettings,
        per_room: dict[int, RoomSettings] | None = None,
        *,
        clean_type: int = ROOMS,
        start_type: int = FROM_APP,
    ) -> None:
        """Start a clean of `rooms` (or a zone, or the home); the mop is attached."""
        self._plan = list(rooms)
        self._settings = settings
        self._per_room = dict(per_room or {})
        self._entered = set()
        self._washes = self._emptyings = 0
        self._washing = False
        self._start_type = start_type
        self._clean_type = clean_type
        self.duration = self.area = self.cleaned_area = 0
        start = {251: start_type, 252: clean_type, 3: settings.fan_power}
        start |= {4: settings.water_level, 5: settings.route}
        if settings.repeat > 1:
            start[6] = settings.repeat
        self._emit(CLEAN_START, {8: 0})
        self._emit(CLEAN_START, start)
        self._emit(MOP_WASH_CHECK, {241: 1, 242: 1, 244: 7200, 245: 8400, 246: 0})
        self._emit(MOP_ATTACH, {7: 1})
        self._state(ATTACHING, BY_APP)

    def _wash_steps(self) -> bool:
        """Wash the mop; return whether the robot moved (the map changed)."""
        self._washes += 1
        state = self.status.state
        if state == ATTACHING:
            self._pass(9)
            self._emit(MOP_WASH_START, {521: WASH_BEFORE})
            self._state(WASHING, BY_MCU)
            self._pass(170)
            self._emit(MOP_WASH_END, {531: 0})
            self._resume()
            return False
        if state in (SEGMENT_CLEANING, CLEANING):
            back = self.map.robot
            self._state(GOING_TO_WASH, BY_OTHER)
            self._emit(RETURN_TO_SELF_CLEAN, {511: 4, 512: 1})
            self._emit(PARAMETER_CHANGE, {3: 2, 221: 0})
            self._pass(40)
            self._drive(self.house.door(self.house.hallway), self.house.dock.position)
            self._emit(MOP_WASH_START, {521: WASH_BETWEEN})
            self._state(WASHING, BY_NAVIGATION)
            self._pass(180)
            self._emit(MOP_WASH_END, {531: 0})
            self._resume()
            if back is not None:
                self._drive(back)
            return True
        # At the dock after the clean: the wash ends only in `dock`, after a
        # dust emptying that runs meanwhile.
        self._emit(MOP_WASH_START, {521: WASH_AFTER})
        self._state(WASHING, BY_MCU)
        self._washing = True
        self._pass(120)
        return False

    def _recharge_steps(self) -> None:
        """Go to the dock with a low battery, charge there and go on.

        The order (the return, a wash and a dust emptying, the charge, the way
        back) is made up: no timeline of a recharge was seen. The return and
        its reason are as the app's tables name them.
        """
        self._left_at = self.map.robot
        self.status.battery = LOW_BATTERY
        self._state(GOING_TO_WASH, BY_OTHER)
        self._emit(RETURN_TO_SELF_CLEAN, {511: LOW_BATTERY_RETURN, 512: 1})
        self._emit(PARAMETER_CHANGE, {3: 2, 221: 0})
        self._pass(40)
        self._drive(self.house.door(self.house.hallway), self.house.dock.position)
        self._washes += 1
        self._emit(MOP_WASH_START, {521: WASH_BETWEEN})
        self._state(WASHING, BY_NAVIGATION)
        self._pass(180)
        self._emit(MOP_WASH_END, {531: 0})
        self._empty_steps()
        self._state(CHARGING, BY_MCU)

    def _resume_charged_steps(self) -> None:
        """Back to the room after a charge."""
        self.status.battery = CHARGED_BATTERY
        self._emit(CLEAN_RESUME, {131: AFTER_CHARGE})
        self._state(SEGMENT_CLEANING, BY_MCU)
        self._emit(PARAMETER_CHANGE, {3: self._settings.fan_power, 221: 1})
        if self._left_at is not None:
            self._drive(self._left_at)

    def _enter_steps(self, room: int) -> None:
        """Drive into `room` and start cleaning it with its settings."""
        if room not in self._entered:
            self._entered.add(room)
            self._emit(SEGMENT_ENTER, {2: room})
        if self.status.state != SEGMENT_CLEANING:
            self._state(SEGMENT_CLEANING, BY_MCU)
        self._pass(20)
        self._drive(self.house.door(room), self.house.center(room))
        settings = self._room_settings(room)
        fields = {2: room, 421: settings.preference, 3: settings.fan_power}
        fields |= {4: settings.water_level, 5: settings.route, 6: settings.repeat}
        if (room_type := self.house.room_types.get(room)) is not None:
            fields[422] = room_type
        self._emit(SEGMENT_CLEAN_START, fields)

    def _room_done_steps(self, room: int) -> None:
        """Finish `room`; the robot heads for the next room of the plan at once."""
        settings = self._room_settings(room)
        area = self.house.area_mm2(room)
        seconds = round(area / 1_000_000 * self.pace) * settings.repeat
        self._cleaned(area, seconds, settings.repeat)
        self._drive(*self.house.sweep(room))
        self._emit(SEGMENT_CLEAN_END, {2: room})
        index = self._plan.index(room) if room in self._plan else len(self._plan)
        if index + 1 < len(self._plan):
            following = self._plan[index + 1]
            self._entered.add(following)
            self._emit(SEGMENT_ENTER, {2: following})

    def _home_steps(self, area: int) -> None:
        """Clean `area` (mm²) of a home without rooms: no room is entered.

        The path is made up, as a robot without a map shows none.
        """
        if self.status.state != CLEANING:
            self._state(CLEANING, BY_MCU)
        seconds = round(area / 1_000_000 * self.pace) * self._settings.repeat
        self._cleaned(area, seconds, self._settings.repeat)
        self._drive(*self.house.sweep(self.house.hallway))

    def _zone_steps(self, zone: Rect) -> None:
        """Drive to a zone and clean it: no room is entered or started.

        The order (state 17, the drive, the zone) is made up: no zone clean's
        timeline of a robot was seen.
        """
        self._state(ZONED_CLEANING, BY_MCU)
        self._pass(20)
        self._drive(self.house.door(self.house.hallway))
        area = self.house.rect_area_mm2(zone)
        seconds = round(area / 1_000_000 * self.pace) * self._settings.repeat
        self._cleaned(area, seconds, self._settings.repeat)
        self._drive(*self.house.sweep_rect(zone))

    def _stuck_steps(self, room: int, code: int) -> None:
        """Stop in the middle of `room` with error `code`; the task ends there.

        Half the room is cleaned. Made up, as no such timeline of a robot was
        seen: the error (31), then the state change to error (12), then the end
        of the task (12) after a few minutes, when a person picks it up.
        """
        settings = self._room_settings(room)
        area = self.house.area_mm2(room) // 2
        seconds = round(area / 1_000_000 * self.pace) * settings.repeat
        self._cleaned(area, seconds, settings.repeat)
        self._drive(*self.house.sweep(room)[:3])
        self._emit(ERROR, {311: code, 312: 0})
        self._state(IN_ERROR, BY_MCU)
        self._pass(300)
        self._emit(TASK_END, {121: 14})

    def _finish_steps(self) -> None:
        """All rooms done: drive home and report the mop and dust checks."""
        self._state(RETURNING, BY_NAVIGATION)
        # Suction lowered for the drive (reason 0).
        self._emit(PARAMETER_CHANGE, {3: 2, 221: 0})
        self._pass(40)
        self._drive(self.house.door(self.house.hallway), self.house.dock.position)
        self._emit(MOP_WASH_CHECK, {241: 1, 242: 1, 243: self.duration})
        self._emit(DUST_COLLECTION_CHECK, {231: 1, 232: 0, 233: 1, 234: self.duration})
        self._state(CHARGING, BY_NAVIGATION)

    def _empty_steps(self) -> None:
        """Empty the dust bin into the dock, during the mop's wash if one runs."""
        self._emptyings += 1
        if not self._washing:
            self._state(EMPTYING, BY_MCU)
        self._emit(DUST_COLLECTION_START, {541: 1, 542: 0})
        self._pass(30)

    def _dock_steps(self) -> int:
        """End the task on the dock; return its end."""
        if self._washing:
            self._pass(60)
            self._emit(MOP_WASH_END, {531: 0})
            self._washing = False
        self._emit(TASK_END, {121: 14})
        end = self._now()
        self._state(CHARGING, BY_MCU)
        return end

    def _record(  # noqa: PLR0913 - the fields of a record that differ per clean
        self,
        record_id: int,
        end: int,
        *,
        clean_type: int = ROOMS,
        error: int = 0,
        finish_reason: int = FINISHED,
        avoid_count: int = 0,
    ) -> dict[str, Any]:
        """Return the record of the clean, as `get_clean_record` holds it.

        Its id is its begin. A clean that an error stopped is not complete.
        """
        # Passes of the clean: the most of any room (1 for a clean of no room).
        repeat = max(
            (self._room_settings(room).repeat for room in self._plan),
            default=self._settings.repeat,
        )
        routine = self._start_type == BY_ROUTINE
        return {
            "begin": record_id,
            "end": end,
            "duration": self.duration,
            "area": self.area,
            "error": error,
            "complete": int(error == 0),
            "start_type": self._start_type,
            "clean_type": clean_type,
            "finish_reason": finish_reason,
            "dust_collection_status": self._emptyings,
            "avoid_count": avoid_count,
            "wash_count": self._washes,
            "map_flag": 0,
            "cleaned_area": self.cleaned_area,
            "manual_replenish": 0,
            "dirty_replenish": 0,
            "clean_times": repeat,
            "task_id": 0,
            "sub_source": ROUTINE_SUB_SOURCE if routine else 0,
        }


class Script(CleanSteps):
    """A room clean on the simulated vacuum, one step after the other.

    What the robot keeps (its live timeline, records, timelines and maps of
    past cleans) lives on the vacuum, so a later `Script` on the same vacuum
    goes on from there.
    """

    def __init__(
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        freezer: FrozenDateTimeFactory,
    ) -> None:
        super().__init__()
        self.hass = hass
        self.simulated = simulated
        self.vacuum: SimulatedVacuum = simulated.vacuum
        self.freezer = freezer
        # The id of the record of this script's clean.
        self.record_id: int | None = None
        # The obstacles on the map of a clean it starts; None: the house's.
        self.obstacles: tuple[Obstacle, ...] | None = None
        self._last_update = time.time()

    @property
    def events(self) -> list[dict[str, Any]]:
        """The raw events of the clean under way, or of the last one."""
        return self.vacuum.live_events

    @property
    def begin(self) -> int | None:
        """The begin of the live timeline."""
        return self.vacuum.live_begin

    @property
    def records(self) -> dict[int, dict[str, Any]]:
        """The records the robot keeps, by id."""
        return self.vacuum.records

    # --- What the robot does ------------------------------------------

    @property
    def status(self) -> Any:
        return self.vacuum.status

    @property
    def map(self) -> MapState:
        return self.vacuum.map_state

    def _now(self) -> int:
        return int(time.time())

    def _pass(self, seconds: int) -> None:
        if seconds:
            self.freezer.tick(timedelta(seconds=seconds))

    async def start(
        self,
        rooms: list[int],
        settings: RoomSettings,
        *,
        per_room: dict[int, RoomSettings] | None = None,
        clean_type: int = ROOMS,
    ) -> None:
        """Start a clean of `rooms` from the app; the mop is attached.

        No rooms and `WHOLE_HOME`: the whole home of a robot without rooms,
        which `cover` cleans.
        """
        self.vacuum.live_events = []
        self.vacuum.live_begin = begin = self._now()
        # A record's id is its begin, a little after the live timeline's.
        self.record_id = begin + 2
        self.vacuum.map_state = MapState(
            robot=self.house.dock.position, obstacles=self.obstacles
        )
        self._start_steps(rooms, settings, per_room, clean_type=clean_type)
        self.vacuum.clean_task = (
            RoborockInCleaning.global_clean_not_complete
            if self._cleaning_state == CLEANING
            else RoborockInCleaning.segment_clean_not_complete
        )
        self.status.clean_time = 0
        self.status.clean_area = 0
        await self._update()

    async def wash_mop(self) -> None:
        """Wash the mop: before the first room, between rooms or at the end."""
        await self._update(map_changed=self._wash_steps())

    async def enter(self, room: int) -> None:
        """Drive into `room` and start cleaning it with its settings."""
        self._enter_steps(room)
        await self._update(map_changed=True)

    async def room_done(self, room: int) -> None:
        """Finish `room`; the robot heads for the next room of the plan at once."""
        self._room_done_steps(room)
        self.status.clean_time = self.duration
        self.status.clean_area = self.area
        await self._update(map_changed=True)

    async def recharge(self) -> None:
        """Go to the dock with a low battery, charge, and go on with the room.

        `status.battery` is CHARGED_BATTERY afterwards.
        """
        self._recharge_steps()
        await self._update(map_changed=True)
        self._pass(CHARGE_SECONDS)
        self._resume_charged_steps()
        await self._update(map_changed=True)

    async def cover(self, area: int) -> None:
        """Clean `area` (mm²) of a home without rooms."""
        self._home_steps(area)
        self.status.clean_time = self.duration
        self.status.clean_area = self.area
        await self._update(map_changed=True)

    async def patrol(self) -> None:
        """Leave the dock on a patrol, which the app started: no clean.

        The robot then reports a map without its number, as seen on one.
        """
        self.status.state = RoborockStateCode.patrol
        self.status.map_status = MAP_WITHOUT_NUMBER
        await self._update()

    async def back_from_patrol(self) -> None:
        """Drive home; the robot tells its map again at once."""
        self.status.state = RETURNING
        self.status.map_status = FIRST_MAP
        await self._update()

    async def drive_by_hand(self) -> None:
        """Somebody drives the robot from the app; it goes on telling its map."""
        self.status.state = RoborockStateCode.manual_mode
        self.status.map_status = FIRST_MAP
        await self._update()

    async def warn(self, code: int) -> None:
        """Report an error code in the timeline, as a warning of the clean."""
        self._emit(ERROR, {311: code, 312: 0})
        await self._update()

    async def finish(self) -> None:
        """All rooms done: drive home and report the mop and dust checks."""
        self.vacuum.clean_task = RoborockInCleaning.complete
        self._finish_steps()
        await self._update(map_changed=True)

    async def empty_dust(self) -> None:
        """Empty the dust bin into the dock, during the mop's wash if one runs."""
        self._empty_steps()
        await self._update()

    async def dock(self) -> None:
        """End the task on the dock: the record, the summary and the timeline.

        Then `DOCKED_UPDATES` more core updates of the docked robot, so that
        the integration reads what it reads after a clean.
        """
        assert self.record_id is not None, "dock() before start()"
        end = self._dock_steps()
        record_id = self.record_id
        self.records[record_id] = self._record(
            record_id, end, clean_type=self._clean_type
        )
        self.vacuum.timelines[record_id] = list(self.events)
        self.vacuum.past_maps[record_id] = replace(self.map, path=list(self.map.path))
        summary = self.vacuum.clean_summary
        self.vacuum.clean_summary = replace(
            summary,
            clean_time=(summary.clean_time or 0) + self.duration,
            clean_area=(summary.clean_area or 0) + self.area,
            clean_count=(summary.clean_count or 0) + 1,
            dust_collection_count=(summary.dust_collection_count or 0)
            + self._emptyings,
            records=[record_id, *(summary.records or [])],
        )
        self.vacuum.clean_task = None
        await self._update()
        for _ in range(DOCKED_UPDATES):
            await self.wait(DOCKED_UPDATE_SECONDS)

    async def clean(self, rooms: list[int], settings: RoomSettings) -> int:
        """Run a whole room clean of `rooms` and return its record id.

        A mop wash before the first room, the rooms one after the other, the
        drive home, a wash and a dust emptying at the dock, and the dock.
        """
        await self.start(rooms, settings)
        await self.wash_mop()
        for room in rooms:
            await self.enter(room)
            await self.room_done(room)
        await self.finish()
        await self.wash_mop()
        await self.empty_dust()
        await self.dock()
        assert self.record_id is not None
        return self.record_id

    async def wait(self, seconds: int) -> None:
        """Let `seconds` pass with nothing new, then a core update."""
        self._pass(seconds)
        await self._update()

    # --- Core's update and the integration's reads ---------------------

    def manager(self) -> VacuumManager:
        coordinator = self.simulated.coordinator
        (manager,) = [
            m for m in async_get_managers(self.hass) if m.coordinator is coordinator
        ]
        return manager

    async def _update(self, *, map_changed: bool = False) -> None:
        """Push the state, let core poll, and wait for the integration's reads."""
        least = MAP_STEP_SECONDS if map_changed else STEP_SECONDS
        self._pass(max(0, least - (self._now() - int(self._last_update))))
        self._last_update = time.time()
        self.vacuum.push()
        await self.hass.async_block_till_done()
        coordinator = self.simulated.coordinator
        await coordinator.async_refresh()
        assert coordinator.last_update_success, "core's update failed"
        await self.settle()

    async def settle(self) -> None:
        """Wait until the integration has no request in flight.

        Its reads run as background tasks of the entry, which
        `async_block_till_done` does not wait for (and must not: the library
        keeps background tasks that never end). A task that ended holds its slot
        until its done callback ran, which may start the next request (photos go
        one after another), so the slot counts, not whether the task is done.
        """
        manager = self.manager()
        for _ in range(20):
            await self.hass.async_block_till_done()
            pending = [
                task
                for task in (
                    manager._task,
                    manager._dock_map_task,
                    manager._history_task,
                    manager._photo_task,
                    manager._map_task,
                )
                if task is not None
            ]
            if not pending:
                return
            await within(
                asyncio.wait(pending),
                lambda pending=pending: f"the integration's requests {pending}",
            )
        raise AssertionError("the integration's requests did not settle")
