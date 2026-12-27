"""The past of the simulated vacuum: the cleans of a home over several days.

`build_history` writes what a robot keeps after weeks in a home straight into
a `SimulatedVacuum`, before Home Assistant starts: the records it lists, the
timeline and the map of each, its clean summary, and the live timeline and map
of its last clean. Nothing is played step by step through core (that would take
one core update per step, hundreds for a home's past): `CleanSteps` of
`tests.sim.script` writes each clean's events in the order a robot reports
them, on a clock of the past.

A week of the home, by days before `FROZEN_AT`: room cleans (some started by a
routine in the morning), a full clean, a zone clean in front of the sofa, a
clean that an error stopped in the bedroom, and, yesterday, a full clean whose
map holds the house's obstacles with their photos. Where asked for, the robot
lists patrols among them (`PATROLS`). Every value is made up, and the same on
every run.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import Any

from custom_components.roborock_dashboard.clean_rows import CleanRow, RoomRun
from tests.sim.core import FROZEN_AT
from tests.sim.house import (
    BATHROOM,
    BEDROOM,
    DINING_ROOM,
    DIRTY,
    HALLWAY,
    HOUSE,
    KITCHEN,
    LIVING_ROOM,
    OFFICE,
    SOFA,
    MapState,
    Rect,
)
from tests.sim.script import (
    BY_BUTTON,
    BY_ROUTINE,
    CHARGING,
    COULD_NOT_CONTINUE,
    FINISHED,
    FROM_APP,
    ROOMS,
    WHOLE_HOME,
    ZONE,
    CleanSteps,
    RoomSettings,
)
from tests.sim.vacuum import SimulatedVacuum

# How many cleans the robot lists; older ones drop out of its list and it
# forgets them. Made up: no hard limit is known, a Saros 10R listed 22. More
# than the card's page of 20, so that a card has an older page to load.
ROBOT_KEEPS = 22

# What the robot counted before the cleans of the history (made up): its
# summary counts every clean since it was new, not only the ones it lists.
EARLIER_CLEANS = 118
EARLIER_SECONDS = 118 * 1500
EARLIER_AREA_MM2 = 118 * 52_000_000
EARLIER_EMPTYINGS = 109

# The error that stops a clean in the bedroom: the robot is trapped (code 8).
ROBOT_TRAPPED = 8

# Every room, in the order a full clean takes them.
WHOLE_HOME_ORDER = (
    KITCHEN,
    DINING_ROOM,
    BATHROOM,
    OFFICE,
    BEDROOM,
    LIVING_ROOM,
    HALLWAY,
)

DAILY = RoomSettings(fan_power=3, water_level=2, route=1)
GENTLE = RoomSettings(fan_power=2, water_level=1, route=1)
DEEP = RoomSettings(fan_power=4, water_level=3, route=2, repeat=2)
STRONG = RoomSettings(fan_power=5, water_level=0, route=1)


@dataclass(frozen=True)
class Plan:
    """A clean of the week: when, what and how."""

    hour: int
    minute: int
    rooms: tuple[int, ...] = ()
    settings: RoomSettings = DAILY
    per_room: dict[int, RoomSettings] = field(default_factory=dict)
    start_type: int = FROM_APP
    clean_type: int = ROOMS
    zone: Rect | None = None


# The cleans of a week, by days before FROZEN_AT modulo 7 (0 is today, the
# Monday of FROZEN_AT). Today's clean ends hours before FROZEN_AT.
WEEK: dict[int, tuple[Plan, ...]] = {
    0: (Plan(8, 30, (KITCHEN, DINING_ROOM), start_type=BY_ROUTINE),),
    1: (
        Plan(
            10,
            0,
            WHOLE_HOME_ORDER,
            per_room={BATHROOM: DEEP},
            start_type=BY_BUTTON,
            clean_type=WHOLE_HOME,
        ),
    ),
    2: (Plan(18, 15, settings=STRONG, clean_type=ZONE, zone=SOFA),),
    3: (
        Plan(9, 40, (BATHROOM, HALLWAY), settings=DEEP),
        Plan(17, 50, (KITCHEN,)),
    ),
    4: (Plan(13, 5, (LIVING_ROOM, BEDROOM), per_room={BEDROOM: GENTLE}),),
    5: (Plan(8, 30, (KITCHEN, DINING_ROOM), start_type=BY_ROUTINE),),
    6: (
        Plan(11, 20, (OFFICE, LIVING_ROOM), per_room={OFFICE: GENTLE}),
        Plan(19, 0, (KITCHEN,)),
    ),
}
# Only once: the clean of four days ago is stopped by an error in its last room,
# and yesterday's full clean saw the house's obstacles and found two dirty places.
STUCK_DAY = 4
OBSTACLES_DAY = 1


@dataclass(frozen=True)
class Patrol:
    """A patrol: when, for how long, to which room, its raw type and why it ended."""

    ago: int
    hour: int
    minute: int
    seconds: int
    room: int
    clean_type: int
    finish_reason: int
    complete: bool = True
    # How many photos it took at each place, and whether the robot still has them.
    photos: tuple[int, ...] = ()
    keeps_photos: bool = True

    @property
    def begin(self) -> int:
        """When it began, the id of its record."""
        day = datetime.fromisoformat(FROZEN_AT) - timedelta(days=self.ago)
        return int(day.replace(hour=self.hour, minute=self.minute).timestamp())


# The types of a patrol and why it ended, as python-roborock names them
# (RoborockCleanType and RoborockFinishReason); it has no name for the type 10.
VIDEO_PATROL, PET_PATROL, OBJECT_PATROL = 5, 6, 10
PATROL_DONE, STOPPED_BY_HAND = 114, 43

# Days before FROZEN_AT, as the board of the patrols has them.
PATROLS = (
    Patrol(11, 9, 15, 6 * 60, OFFICE, OBJECT_PATROL, PATROL_DONE),
    Patrol(8, 11, 2, 7 * 60, KITCHEN, VIDEO_PATROL, PATROL_DONE, photos=(3,)),
    Patrol(
        8,
        18,
        30,
        4 * 60,
        BEDROOM,
        PET_PATROL,
        STOPPED_BY_HAND,
        complete=False,
        photos=(1,),
        keeps_photos=False,
    ),
    Patrol(0, 12, 5, 7 * 60, LIVING_ROOM, VIDEO_PATROL, PATROL_DONE, photos=(1, 1)),
)
# Cleans that only Home Assistant still knows, as the robot lists none of them any more:
# the cleaned area of each week in m², the last one ending where the week of the robot's
# list begins.
OLDER_WEEKS = (110, 140, 126, 171, 148, 64, 183, 152)
# When they began, from Monday on, and what they cleaned.
_OLDER_CLEANS = (
    (0, 11, (KITCHEN, HALLWAY)),
    (2, 11, (LIVING_ROOM,)),
    (4, 19, (KITCHEN,)),
    (5, 12, (BEDROOM, BATHROOM, OFFICE)),
)
# The last of these weeks in which the office was cleaned.
_OFFICE_UNTIL = 5
# The rooms that a home with `older_rows` does not clean any more, or never did.
LEFT_OUT = frozenset({OFFICE, DINING_ROOM})
# Cords and a shoe, a pet and cords, fabric.
_OLDER_OBSTACLES = ({48: 2, 2: 1}, {49: 1, 48: 1}, {10: 1}, {})
# The main brush is jammed (code 5), in the last of these weeks.
_JAMMED, BRUSH_JAMMED = (7, 1), 5
# Rooms cleaned before the mop is washed again, in a clean of more rooms
# (made up).
ROOMS_PER_WASH = 2


class PastClean(CleanSteps):
    """A clean of the past, on a clock of its own from `begin` on."""

    def __init__(self, begin: int, *, obstacles: bool) -> None:
        super().__init__()
        self.begin = begin
        # A record's id is its begin, a little after the live timeline's.
        self.record_id = begin + 2
        self._t = begin
        self._events: list[dict[str, Any]] = []
        self._status = SimpleNamespace(state=CHARGING, battery=100)
        self._map = MapState(
            robot=self.house.dock.position,
            obstacles=None if obstacles else (),
            dirty=DIRTY if obstacles else (),
        )
        self.avoid_count = len(self.house.obstacles) if obstacles else 0
        self.record: dict[str, Any] = {}

    @property
    def events(self) -> list[dict[str, Any]]:
        return self._events

    @property
    def status(self) -> Any:
        return self._status

    @property
    def map(self) -> MapState:
        return self._map

    def _now(self) -> int:
        return self._t

    def _pass(self, seconds: int) -> None:
        self._t += seconds

    def run(self, plan: Plan, *, stuck: bool) -> None:
        """Clean as `plan` says, to its record; `stuck`: an error stops it."""
        self._start_steps(
            list(plan.rooms),
            plan.settings,
            plan.per_room,
            clean_type=plan.clean_type,
            start_type=plan.start_type,
        )
        self._wash_steps()
        if plan.zone is not None:
            self._zone_steps(plan.zone)
        elif not plan.rooms:
            self._home_steps(sum(map(self.house.area_mm2, self.house.rooms)))
        for index, room in enumerate(plan.rooms):
            self._enter_steps(room)
            if stuck and index == len(plan.rooms) - 1:
                self._stuck_steps(room, ROBOT_TRAPPED)
                self.record = self._record(
                    self.record_id,
                    self._now(),
                    clean_type=plan.clean_type,
                    error=ROBOT_TRAPPED,
                    finish_reason=COULD_NOT_CONTINUE,
                    avoid_count=self.avoid_count,
                )
                return
            self._room_done_steps(room)
            done = index + 1
            if done % ROOMS_PER_WASH == 0 and done < len(plan.rooms):
                self._wash_steps()
        self._finish_steps()
        self._wash_steps()
        self._empty_steps()
        end = self._dock_steps()
        self.record = self._record(
            self.record_id,
            end,
            clean_type=plan.clean_type,
            avoid_count=self.avoid_count,
        )


def _whole_home(plan: Plan) -> Plan:
    """Return `plan` as a clean of the whole home, at the same time."""
    return Plan(
        plan.hour, plan.minute, start_type=plan.start_type, clean_type=WHOLE_HOME
    )


def past_cleans(
    days: int, *, rooms: bool = True, without: frozenset[int] = frozenset()
) -> list[PastClean]:
    """Return the cleans of the last `days` days, oldest first, `without` some rooms.

    Without `rooms`, those of a robot with no map: the same times, each clean a
    whole home with no room entered and no obstacle seen.
    """
    assert days >= len(WEEK), f"a home's history needs a week, not {days} days"
    midnight = datetime.fromisoformat(FROZEN_AT).replace(hour=0, minute=0)
    cleans: list[PastClean] = []
    for ago in range(days - 1, -1, -1):
        day = midnight - timedelta(days=ago)
        for plan in WEEK[ago % len(WEEK)]:
            begin = int(day.replace(hour=plan.hour, minute=plan.minute).timestamp())
            clean = PastClean(begin, obstacles=rooms and ago == OBSTACLES_DAY)
            run = plan if rooms else _whole_home(plan)
            run = replace(run, rooms=tuple(r for r in run.rooms if r not in without))
            clean.run(run, stuck=rooms and ago == STUCK_DAY)
            cleans.append(clean)
    return cleans


def older_rows() -> tuple[CleanRow, ...]:
    """Return the rows of figures that Home Assistant kept of `OLDER_WEEKS`.

    One clean says neither which rooms it cleaned nor how many obstacles it avoided, one
    was stopped by an error and one went on after another.
    """
    midnight = datetime.fromisoformat(FROZEN_AT).replace(hour=0, minute=0)
    this_monday = midnight - timedelta(days=midnight.weekday())
    first = this_monday - timedelta(weeks=len(OLDER_WEEKS) + 1)
    rows: list[CleanRow] = []
    for week, area in enumerate(OLDER_WEEKS):
        for index, (weekday, hour, rooms) in enumerate(_OLDER_CLEANS):
            day = first + timedelta(weeks=week, days=weekday)
            begin = int(day.replace(hour=hour).timestamp())
            share = area * 1_000_000 // len(_OLDER_CLEANS)
            seconds = 60 * share // 1_000_000
            stuck = (week, index) == (5, 1)
            jammed = (week, index) == _JAMMED
            cleaned = [r for r in rooms if r != OFFICE or week <= _OFFICE_UNTIL]
            runs = tuple(
                RoomRun(room, seconds // len(cleaned), 1, 1, 0) for room in cleaned
            )
            rows.append(
                CleanRow(
                    id=begin + 2,
                    begin=begin,
                    end=begin + seconds,
                    duration=seconds,
                    area=share,
                    cleaned_area=share,
                    passes=1,
                    complete=int(not stuck),
                    finish_reason=COULD_NOT_CONTINUE if stuck else FINISHED,
                    start_type=FROM_APP,
                    clean_type=ROOMS,
                    map_flag=0,
                    error=ROBOT_TRAPPED if stuck else 0,
                    mop_washes=len(cleaned),
                    emptyings=1,
                    rooms=None if (week, index) == (6, 0) else runs,
                    errors=(ROBOT_TRAPPED,)
                    if stuck
                    else (BRUSH_JAMMED,)
                    if jammed
                    else (),
                    obstacles=_OLDER_OBSTACLES[index],
                    avoid_count=None
                    if (week, index) == (6, 0)
                    else sum(_OLDER_OBSTACLES[index].values()),
                )
            )
    return tuple(rows)


def add_patrols(vacuum: SimulatedVacuum) -> None:
    """Put `PATROLS` among the cleans the robot lists.

    A patrol is a record without an area. The one seen on a robot had a
    timeline without a step, so these have none either. Its map has the route from the
    dock to a room and back, the obstacles that the robot knew before, and the places
    on the way where it took photos, from the farthest one.
    """
    vacuum.with_patrol_photos()
    way = [HOUSE.dock.position, HOUSE.door(HOUSE.hallway)]
    for patrol in PATROLS:
        begin = patrol.begin
        vacuum.records[begin] = {
            "begin": begin,
            "end": begin + patrol.seconds,
            "duration": patrol.seconds,
            "area": 0,
            "error": 0,
            "complete": int(patrol.complete),
            "start_type": FROM_APP,
            "clean_type": patrol.clean_type,
            "finish_reason": patrol.finish_reason,
            "dust_collection_status": 0,
            "avoid_count": 0,
            "wash_count": 0,
            "map_flag": 0,
            "cleaned_area": 0,
            "manual_replenish": 0,
            "dirty_replenish": 0,
            "clean_times": 1,
            "task_id": 0,
            "sub_source": 0,
        }
        vacuum.timelines[begin] = []
        there = [*way, HOUSE.door(patrol.room), HOUSE.center(patrol.room)]
        task = begin + 1
        points = tuple(zip(reversed(there), patrol.photos, strict=False))
        vacuum.past_maps[begin] = MapState(
            path=[*there, *reversed(there)],
            patrol=task,
            patrol_points=points,
            video=patrol.clean_type == VIDEO_PATROL,
        )
        if patrol.keeps_photos:
            for number, (place, photos) in enumerate(points):
                vacuum.patrol_photos[task, *place] = tuple(
                    f"patrol {patrol.ago} {number} {photo}" for photo in range(photos)
                )
    vacuum.clean_summary = replace(
        vacuum.clean_summary, records=sorted(vacuum.records, reverse=True)[:ROBOT_KEEPS]
    )


def build_history(
    vacuum: SimulatedVacuum,
    days: int,
    *,
    rooms: bool = True,
    without: frozenset[int] = frozenset(),
) -> list[int]:
    """Give `vacuum` the past of a home over `days` days, before it is set up.

    Returns the ids of the records the robot lists, newest first: at most
    `ROBOT_KEEPS`; the older cleans only count in its summary. The robot shows
    the last clean's timeline as its live one and its map as the current map.
    """
    assert not vacuum.records, "build_history() on a vacuum with records"
    cleans = past_cleans(days, rooms=rooms, without=without)
    kept = cleans[-ROBOT_KEEPS:]
    for clean in kept:
        vacuum.records[clean.record_id] = clean.record
        vacuum.timelines[clean.record_id] = clean.events
        vacuum.past_maps[clean.record_id] = clean.map
    listed = [clean.record_id for clean in reversed(kept)]
    vacuum.clean_summary = replace(
        vacuum.clean_summary,
        clean_time=EARLIER_SECONDS + sum(c.duration for c in cleans),
        clean_area=EARLIER_AREA_MM2 + sum(c.area for c in cleans),
        clean_count=EARLIER_CLEANS + len(cleans),
        dust_collection_count=EARLIER_EMPTYINGS
        + sum(c.record["dust_collection_status"] for c in cleans),
        records=listed,
    )
    last = cleans[-1]
    vacuum.live_begin = last.begin
    vacuum.live_events = list(last.events)
    vacuum.map_state = replace(last.map, path=list(last.map.path))
    return listed
