"""The scenarios of the card demo: what the simulated robot does in each.

Each of `SCENARIOS` gives a robot, its past and its options, and plays it frame
by frame; `tests.sim.snapshot` records after each frame what the card reads,
and `test_scenario_snapshots.py` keeps the recordings in
`card/demo/scenarios/` current. The names, counts and durations follow the
boards of `docs/design/card/` where a robot could produce them; every value is
made up.

In every scenario the card has asked once for the schedules before frame 0, and is
told on all but one that the robot does not keep them itself.

Frame 0 of every scenario ends at `FROZEN_AT` (the instant of the recordings);
later frames are what the card is told by "Next update". The pins are tapped
once, after the last frame.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Any

from freezegun.api import FrozenDateTimeFactory

from custom_components.roborock_dashboard.clean_rows import CleanRow
from custom_components.roborock_dashboard.const import CONF_SAVE_PHOTOS
from custom_components.roborock_dashboard.manager import PastMapAnswer
from custom_components.roborock_dashboard.parsing.device_settings import DeviceGroup
from custom_components.roborock_dashboard.parsing.obstacles import photo_uid
from custom_components.roborock_dashboard.parsing.schedules import schedule_version
from custom_components.roborock_dashboard.parsing.timers import (
    CleanTimer,
    parse_timer_detail,
)
from tests.sim.core import FROZEN_AT
from tests.sim.history import (
    DAILY,
    DEEP,
    LEFT_OUT,
    add_patrols,
    build_history,
    older_rows,
)
from tests.sim.house import (
    BATHROOM,
    BEDROOM,
    CELL_MM,
    DINING_ROOM,
    DIRTY,
    HALLWAY,
    HOUSE,
    KITCHEN,
    LIVING_ROOM,
    OFFICE,
    PET_WASTE,
    Obstacle,
)
from tests.sim.script import WHOLE_HOME, RoomSettings, Script
from tests.sim.vacuum import SimulatedVacuum

INSTANT = datetime.fromisoformat(FROZEN_AT)

# The parts used up and the totals of the boards' robot (made up).
_PART_HOURS = {"filter": 42, "main_brush": 108, "side_brush": 118, "sensor": 31}
# The same for the statistics: each part is due at another time.
_WORN_HOURS = {"filter": 122, "main_brush": 244, "side_brush": 186, "sensor": 26}
_CLEANS, _AREA_M2, _HOURS = 214, 3120, 186
# The dock's status with its dirty water tank full (`dss`, bits 4 and 5).
_DIRTY_TANK_FULL = 0x99
# Feature bits, both python-roborock's: the dock can dry the mop (bit 15 of the
# upper half of new_feature_info) and the robot estimates the share of a clean
# (mask 2 of the feature string).
_DRYING_BIT = 1 << (32 + 15)
_ESTIMATE_MASK = 2
# The mop dries this long after a clean: the boards' 1 h 20 min.
_DRYING_SECONDS = 80 * 60
# The error code of a full waste water tank.
_WASTE_TANK_FULL = 39

_HALLWAY_SETTINGS = RoomSettings(fan_power=4, water_level=2, route=1, repeat=2)
_MAX = RoomSettings(fan_power=4, water_level=2, route=1)

type Steps = Callable[[Script, FrozenDateTimeFactory], Awaitable[None]]


@dataclass(frozen=True)
class Frame:
    """A state of the scenario to record: what the robot does before it."""

    steps: Steps


@dataclass(frozen=True)
class Scenario:
    """A robot, its past and its options, and what it does."""

    vacuum: Callable[[], SimulatedVacuum]
    # What happens before frame 0: the integration reads the robot's past.
    build: Steps
    frames: tuple[Frame, ...]
    # When Home Assistant starts, on the frozen clock.
    start: datetime = INSTANT - timedelta(hours=4)
    options: dict[str, Any] = field(default_factory=dict)
    # The figures of older cleans, which Home Assistant kept before it starts.
    rows: tuple[CleanRow, ...] = ()


def _robot(
    *,
    days: int = 0,
    board: bool = False,
    maps: bool = True,
    part_hours: dict[str, int] = _PART_HOURS,
    without: frozenset[int] = frozenset(),
) -> SimulatedVacuum:
    """Return a robot with the past of `days` days.

    `board`: with a dock that dries the mop, a share of the clean, and the
    parts and totals of the boards, the parts used for `part_hours`.
    """
    vacuum = SimulatedVacuum()
    if not maps:
        vacuum.without_maps()
    if days:
        build_history(vacuum, days, rooms=maps, without=without)
    if board:
        app_init = vacuum.app_init
        flags = app_init.new_feature_info_str
        vacuum.app_init = replace(
            app_init,
            new_feature_info=app_init.new_feature_info | _DRYING_BIT,
            new_feature_info_str=f"{int(flags, 16) | _ESTIMATE_MASK:0{len(flags)}x}",
        )
        vacuum.status.rdt = 0
        vacuum.status.clean_percent = 0
        for part, hours in part_hours.items():
            name = "sensor_dirty_time" if part == "sensor" else f"{part}_work_time"
            setattr(vacuum.consumables, name, hours * 3600)
        vacuum.clean_summary = replace(
            vacuum.clean_summary,
            clean_count=_CLEANS,
            clean_area=_AREA_M2 * 1_000_000,
            clean_time=_HOURS * 3600,
        )
    return vacuum


async def _at(script: Script, freezer: FrozenDateTimeFactory, when: datetime) -> None:
    """Move the clock on to `when`, with a core update there."""
    now = datetime.now(when.tzinfo)
    assert now <= when, f"the scenario ran to {now}, past {when}"
    freezer.move_to(when)
    await script.wait(0)


async def _fill(script: Script, *, photos: int = 0) -> None:
    """Let the robot idle until the integration has read all it keeps.

    The records and timelines of the robot's list, their maps and `photos`
    photos.
    """
    manager = script.manager()
    history = manager.history
    listed = list(script.vacuum.clean_summary.records or [])
    for _ in range(200):
        if (
            history.complete
            and all(history.timeline(i) is not None for i in listed)
            and not any(
                isinstance(state := manager.past_map_state(i), PastMapAnswer)
                and state.status == "pending"
                for i in listed
            )
            and len(manager.photos.store.photos()) >= photos
        ):
            return
        await script.wait(30)
    raise AssertionError("the integration did not read the robot's past")


async def _read(script: Script, ended: Callable[[], bool]) -> None:
    """Wait for reads that the background makes one after another.

    Bounded by turns of the loop, as a timeout never ends while the clock of the test
    stands.
    """
    for _ in range(10_000):
        if ended():
            break
        await asyncio.sleep(0)
    else:
        raise AssertionError("the reads did not end")
    await script.hass.async_block_till_done()


async def read_schedules(script: Script) -> None:
    """Have the schedules read, as a client that shows them does."""
    manager = script.manager()
    assert manager.async_read_schedules("schedule") == "ok"
    await _read(script, lambda: manager._schedule_task is None)
    view = manager.live.schedules
    if view is None or view.status not in ("ready", "app"):
        raise AssertionError(f"the schedules were not read: {view}")


async def _nothing(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """A frame that records the robot as `build` left it."""


# --- cleaning and no-map -------------------------------------------------


async def _cleaning(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """A clean of three rooms since 18:22, in the third one at the instant."""
    await _fill(script)
    await _at(script, freezer, INSTANT - timedelta(minutes=68))
    script.pace = 100
    script.obstacles = ()
    await script.start(
        [BEDROOM, LIVING_ROOM, HALLWAY], _MAX, per_room={HALLWAY: _HALLWAY_SETTINGS}
    )
    await script.wash_mop()
    await script.enter(BEDROOM)
    await script.room_done(BEDROOM)
    await script.wash_mop()
    await script.enter(LIVING_ROOM)
    await script.room_done(LIVING_ROOM)
    script.status.clean_percent = 56
    await script.enter(HALLWAY)
    await _at(script, freezer, INSTANT)


async def _one_more_step(script: Script, freezer: FrozenDateTimeFactory) -> None:
    await script.warn(_WASTE_TANK_FULL)


async def _finish(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """The rest of the clean under way: its room, the dock, and the mop drying."""
    script.status.clean_percent = 100
    await script.room_done(HALLWAY)
    await _to_the_dock(script)


async def _to_the_dock(script: Script) -> None:
    await script.finish()
    await script.wash_mop()
    await script.empty_dust()
    script.status.rdt = _DRYING_SECONDS
    script.status.battery = 100
    await script.dock()


# The floor of the house, which a robot without a map cleans as one.
_HOME_AREA = sum(map(HOUSE.area_mm2, HOUSE.rooms))


async def _whole_home(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """A whole-home clean since 18:22, a robot without a map and so no rooms."""
    await _fill(script)
    await _at(script, freezer, INSTANT - timedelta(minutes=68))
    script.pace = 100
    await script.start([], _MAX, clean_type=WHOLE_HOME)
    await script.wash_mop()
    await script.cover(_HOME_AREA // 4)
    await script.wash_mop()
    script.status.clean_percent = 56
    await script.cover(_HOME_AREA * 56 // 100 - _HOME_AREA // 4)
    await _at(script, freezer, INSTANT)


async def _finish_whole_home(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """The rest of the home, the dock, and the mop drying."""
    script.status.clean_percent = 100
    await script.cover(_HOME_AREA - script.area)
    await _to_the_dock(script)


def _cleaning_robot() -> SimulatedVacuum:
    # More cleans than the card's page of 20: "Show older" is there.
    vacuum = _robot(days=21, board=True)
    vacuum.status.dss = _DIRTY_TANK_FULL
    vacuum.map_state.obstacles = ()
    return vacuum


def _no_map_robot() -> SimulatedVacuum:
    return _robot(days=8, board=True, maps=False)


# --- long-clean -----------------------------------------------------------

_LONG_ROOMS = (
    BEDROOM,
    LIVING_ROOM,
    HALLWAY,
    BATHROOM,
    KITCHEN,
    DINING_ROOM,
    OFFICE,
)


async def _long_clean(
    script: Script, freezer: FrozenDateTimeFactory, until: datetime = INSTANT
) -> None:
    """Docked after a clean of every room, with a recharge and a warning."""
    await _fill(script)
    await _at(script, freezer, INSTANT - timedelta(minutes=165))
    script.pace = 86
    script.obstacles = ()
    await script.start(
        list(_LONG_ROOMS), _MAX, per_room={HALLWAY: _HALLWAY_SETTINGS, BATHROOM: DEEP}
    )
    await script.wash_mop()
    for index, room in enumerate(_LONG_ROOMS):
        await script.enter(room)
        if room == HALLWAY:
            await script.recharge()
        await script.room_done(room)
        if index % 2 == 1:
            await script.wash_mop()
    await script.finish()
    await script.wash_mop()
    await script.empty_dust()
    await script.warn(_WASTE_TANK_FULL)
    script.status.rdt = _DRYING_SECONDS
    script.status.battery = 100
    await script.dock()
    await _fill(script)
    await _at(script, freezer, until)


def _long_robot() -> SimulatedVacuum:
    vacuum = _robot(days=8, board=True)
    vacuum.status.dss = _DIRTY_TANK_FULL
    vacuum.map_state.obstacles = ()
    return vacuum


# --- past-map -------------------------------------------------------------

_HOUSE_PHOTOS = sum(o.photo_id is not None for o in HOUSE.obstacles)


async def _past_map(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """Ten cleans, their maps, and the photos of the obstacles on the map."""
    await _fill(script, photos=_HOUSE_PHOTOS)
    await _at(script, freezer, INSTANT)


async def _another_clean(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """A new clean of the kitchen, listed above the others."""
    script.pace = 40
    await script.clean([KITCHEN], DAILY)
    await _fill(script)


def _past_robot() -> SimulatedVacuum:
    vacuum = _robot(days=8, board=True)
    # The current map holds the obstacles of the full clean.
    vacuum.map_state.obstacles = None
    return vacuum


# --- patrols --------------------------------------------------------------


def _patrol_robot(**more: Any) -> SimulatedVacuum:
    vacuum = _robot(days=7, board=True, **more)
    vacuum.map_state.obstacles = ()
    add_patrols(vacuum)
    return vacuum


def _counted_robot() -> SimulatedVacuum:
    return _patrol_robot(part_hours=_WORN_HOURS, without=LEFT_OUT)


async def _patrols(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """A week of cleans, and four patrols that the robot lists among them."""
    await _fill(script)
    await _at(script, freezer, INSTANT)


# --- photos ----------------------------------------------------------------

# The obstacles seen on each of the last days (kind, accuracy in percent),
# oldest first within a day; the oldest day first. 48 cords, 10 fabric, 2 shoe,
# 49 pet, 69 plastic bag, 5 power strip, 9 scale, 0 wire, 99 a type the card
# does not know.
_PHOTO_DAYS: tuple[tuple[tuple[int, int], ...], ...] = (
    ((99, 71), (0, 79), (48, 66), (49, 90)),
    ((2, 83), (99, 62), (69, 77), (48, 74), (49, 81)),
    ((99, 68), (0, 85), (10, 73), (2, 95), (0, 64), (99, 70)),
    ((2, 78), (5, 87), (69, 65)),
    ((48, 72), (9, 93), (49, 89), (10, 67), (2, 91), (0, 88)),
)
# When each day's clean starts, before the instant's time of day.
_PHOTO_HOUR = INSTANT.replace(hour=18, minute=10)
_ROOM_OF_DAY = (LIVING_ROOM, BEDROOM, KITCHEN, OFFICE, LIVING_ROOM)
# Between two obstacles that the robot sees.
_SEEN_EVERY = 600


def _seen(day: int, index: int) -> Obstacle:
    """Return obstacle `index` of `day`, at a place of its own, far from the dock."""
    kind, accuracy = _PHOTO_DAYS[day][index]
    x, y = 30 + 24 * index, (14, 26, 38, 86, 100)[day]
    return Obstacle(
        (HOUSE.left + x) * CELL_MM,
        (HOUSE.top + y) * CELL_MM,
        kind=kind,
        photo_id=f"sim{100 * (day + 1) + index:013d}",
        accuracy=accuracy,
    )


def photo_ids() -> list[str]:
    """Return the ids of every photo a scenario's robot has: all made up."""
    ids = [o.photo_id for o in HOUSE.obstacles if o.photo_id is not None]
    for day, seen in enumerate(_PHOTO_DAYS):
        ids.extend(str(_seen(day, i).photo_id) for i in range(len(seen)))
    return ids


async def _photos(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """A clean a day over five days, each with obstacles seen as it goes."""
    store = script.manager().photos.store
    saved = 0
    for day, seen in enumerate(_PHOTO_DAYS):
        ago = len(_PHOTO_DAYS) - 1 - day
        await _at(script, freezer, _PHOTO_HOUR - timedelta(days=ago))
        room = _ROOM_OF_DAY[day]
        script.obstacles = ()
        await script.start([room], DAILY)
        await script.enter(room)
        for index in range(len(seen)):
            if index:
                await script.wait(_SEEN_EVERY)
            # The obstacle on the map as core draws it next.
            script.vacuum.map_state.obstacles = tuple(
                _seen(day, i) for i in range(index + 1)
            )
            saved += 1
            for _ in range(10):
                await script.wait(31)
                if len(store.photos()) >= saved:
                    break
            assert len(store.photos()) == saved, (day, index, len(store.photos()))
        await script.room_done(room)
        await script.finish()
        await script.wash_mop()
        await script.empty_dust()
        await script.dock()
        await _fill(script, photos=saved)
    await _at(script, freezer, INSTANT)


# --- obstacles -------------------------------------------------------------


async def _delete_photo(script: Script, photo_id: str) -> None:
    """Delete a saved photo, as a user does in the card."""
    assert await script.manager().photos.store.async_delete(photo_uid(photo_id))


async def _obstacles(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """A clean under way, the house's obstacles on its map, and two dirty places.

    The pet waste's photo was deleted, so that the pin asks the robot for it.
    """
    await _fill(script, photos=_HOUSE_PHOTOS)
    await _delete_photo(script, PET_WASTE)
    await _at(script, freezer, INSTANT - timedelta(minutes=25))
    await script.start([LIVING_ROOM], DAILY)
    script.vacuum.map_state.dirty = DIRTY
    await script.enter(LIVING_ROOM)
    await _at(script, freezer, INSTANT)


async def _clean_over(script: Script, freezer: FrozenDateTimeFactory) -> None:
    await script.room_done(LIVING_ROOM)
    await script.finish()
    await script.wash_mop()
    await script.empty_dust()
    await script.dock()


async def _wire_moved(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """The next clean sees the wire somewhere else."""
    script.obstacles = HOUSE.moved()
    await script.start([KITCHEN], DAILY)
    await script.enter(KITCHEN)


def _photo_robot() -> SimulatedVacuum:
    vacuum = _robot()
    # Nothing on the map before the first clean: its photos are those of the days.
    vacuum.map_state.obstacles = ()
    return vacuum


def _obstacle_robot() -> SimulatedVacuum:
    vacuum = _robot(days=7)
    vacuum.map_state.obstacles = None
    return vacuum


# --- dock-settings ---------------------------------------------------------


def _dock_robot() -> SimulatedVacuum:
    vacuum = _robot(days=7, board=True)
    vacuum.map_state.obstacles = ()
    return vacuum.with_dock()


async def _dock_settings(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """On the dock, its settings read as a client that opens the tab has them read."""
    await _read_settings(script, freezer, "dock")


def _settings_robot() -> SimulatedVacuum:
    vacuum = _robot(days=7, board=True)
    vacuum.map_state.obstacles = ()
    return vacuum.with_settings().with_camera()


async def _settings(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """The same for every group, of a robot that has them all."""
    await _read_settings(script, freezer, "dock", "carpet", "floor", "robot", "camera")


async def _read_settings(
    script: Script, freezer: FrozenDateTimeFactory, *groups: DeviceGroup
) -> None:
    await _fill(script)
    await _at(script, freezer, INSTANT - timedelta(seconds=30))
    manager = script.manager()
    for group in groups:
        assert manager.async_read_device_settings(group) == "ok"
    await _read(script, lambda: manager._device_read_task is None)
    # Rows of the groups nobody asked for stay unread.
    rows = [row for row in manager.live.device_settings if row.group in groups]
    if not rows or any(row.status != "ready" for row in rows):
        raise AssertionError(f"not every setting was read: {rows}")
    await _at(script, freezer, INSTANT)


# --- schedules --------------------------------------------------------------

_VACUUM_ONLY = {
    "repeat": 1,
    "fan_power": 104,
    "water_box_mode": 200,
    "mop_mode": 300,
    "clean_mop": 1,
    "clean_order_mode": 0,
    "seq_type": 0,
}
_VACUUM_AND_MOP = _VACUUM_ONLY | {"fan_power": 102, "water_box_mode": 202}
_WHOLE_HOME = {"segments": "0", "map_index": -1}


def _schedule(
    number: int, cron: str, params: dict[str, Any] | None, *, status: str = "on"
) -> list[Any]:
    """A schedule as the robot answers it: a clean, or a patrol without `params`."""
    action = ["start_patrol"] if params is None else ["start_clean", params]
    return [f"176657000000{number}", status, [cron, action]]


SCHEDULES = (
    _schedule(1, "30 17 * * 2,4", _VACUUM_AND_MOP | _WHOLE_HOME),
    _schedule(2, "0 12 * * 0,1,2,3,4,5,6", _VACUUM_ONLY | _WHOLE_HOME, status="off"),
    _schedule(
        3,
        "0 9 * * 0,6",
        _VACUUM_ONLY | {"segments": f"{BEDROOM},{LIVING_ROOM}", "map_index": 0},
    ),
    # A room of a map the robot does not have any more.
    _schedule(4, "0 8 * * 6", _VACUUM_ONLY | {"segments": "3", "map_index": 1}),
    # A time that the integration cannot read.
    _schedule(5, "0 21 * * 1-5", _VACUUM_AND_MOP | _WHOLE_HOME),
    _schedule(6, "0 20 * * 0,1,2,3,4,5,6", None),
)


def schedule_versions() -> set[str]:
    """Return the versions of the schedules of the scenarios: all made up."""
    versions = set()
    for schedule in SCHEDULES:
        timer = parse_timer_detail(schedule[0], [schedule])
        assert isinstance(timer, CleanTimer)
        versions.add(schedule_version(timer))
    return versions


def _schedule_robot() -> SimulatedVacuum:
    return _long_robot().with_schedules(*SCHEDULES)


async def _schedules(
    script: Script, freezer: FrozenDateTimeFactory, until: datetime = INSTANT
) -> None:
    """The past of `long-clean`, in a home in the zone of the vacuum."""
    await script.hass.config.async_set_time_zone(script.vacuum.robot_zone)
    await _long_clean(script, freezer, until)


async def _on_patrol(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """The home of `schedules`, a minute after the robot left on a patrol."""
    await _schedules(script, freezer, INSTANT - timedelta(minutes=1))
    await script.patrol()
    await _at(script, freezer, INSTANT)


async def _by_hand(script: Script, freezer: FrozenDateTimeFactory) -> None:
    """Then somebody drives it from the app."""
    await script.drive_by_hand()


SAVING = {CONF_SAVE_PHOTOS: True}

SCENARIOS: dict[str, Scenario] = {
    "cleaning": Scenario(
        _cleaning_robot,
        _cleaning,
        (Frame(_nothing), Frame(_one_more_step), Frame(_finish)),
        options=SAVING,
    ),
    "long-clean": Scenario(
        _long_robot, _long_clean, (Frame(_nothing),), options=SAVING
    ),
    "past-map": Scenario(
        _past_robot,
        _past_map,
        (Frame(_nothing), Frame(_another_clean)),
        options=SAVING,
    ),
    "patrols": Scenario(_patrol_robot, _patrols, (Frame(_nothing),), options=SAVING),
    # The same robot, whose cleans Home Assistant has counted for ten weeks. One room
    # was last cleaned weeks ago and one never.
    "statistics": Scenario(
        _counted_robot,
        _patrols,
        (Frame(_nothing),),
        options=SAVING,
        rows=older_rows(),
    ),
    "no-map": Scenario(
        _no_map_robot,
        _whole_home,
        (Frame(_nothing), Frame(_finish_whole_home)),
        options=SAVING,
    ),
    "photos": Scenario(
        _photo_robot,
        _photos,
        (Frame(_nothing),),
        start=_PHOTO_HOUR - timedelta(days=len(_PHOTO_DAYS), hours=1),
        options=SAVING,
    ),
    "obstacles": Scenario(
        _obstacle_robot,
        _obstacles,
        (Frame(_nothing), Frame(_clean_over), Frame(_wire_moved)),
        options=SAVING,
    ),
    "dock-settings": Scenario(
        _dock_robot, _dock_settings, (Frame(_nothing),), options=SAVING
    ),
    "settings": Scenario(
        _settings_robot, _settings, (Frame(_nothing),), options=SAVING
    ),
    "schedules": Scenario(
        _schedule_robot, _schedules, (Frame(_nothing),), options=SAVING
    ),
    "patrol": Scenario(
        _schedule_robot, _on_patrol, (Frame(_nothing), Frame(_by_hand)), options=SAVING
    ),
}
