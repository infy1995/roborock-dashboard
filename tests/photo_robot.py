"""A robot with obstacle photos on its map, and a manager set up on it.

Shared by the tests of the photo collector and of a tap on the map; their
fixtures are in ``tests/integration/conftest.py``.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard.const import DOMAIN
from custom_components.roborock_dashboard.live import cleaning_values
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    CleanTimeline,
    ObstaclePhotoRef,
    ReadName,
    photo_uid,
)
from custom_components.roborock_dashboard.parsing.clean_modes import (
    CleanModeFeatures,
    CleanStatus,
)
from custom_components.roborock_dashboard.parsing.device_settings import (
    DeviceAnswer,
    DeviceFacts,
    DeviceValues,
    RobotStatus,
)
from custom_components.roborock_dashboard.parsing.room_settings import RoomTable
from custom_components.roborock_dashboard.parsing.timers import (
    CleanTimer,
    UnreadTimer,
)
from custom_components.roborock_dashboard.photo_store import (
    PhotoStore,
    vacuum_hash,
)
from custom_components.roborock_dashboard.source import ControlFeatures
from tests.live_helpers import IDLE, FakeCoordinator, make_timeline
from tests.parsing.test_device_settings import NO_DOCK
from tests.timeline_helpers import BASE

DUID = "fake-duid-photos-1234"
SHORT = "...1234"
DUID_2 = "fake-duid-photos-5678"
WAITS_FOR_OTHER = "Obstacle photos of ...5678 wait for the request of another vacuum"
VACUUM = vacuum_hash(DUID)
# Made-up photo ids, distinct enough to be found in a log.
IDS = ("FAKEPHOTO-AAA1", "FAKEPHOTO-BBB2", "FAKEPHOTO-CCC3")
PICTURE = b"\xff\xd8\xff picture"
WALL = 1_800_000_000.0
DAY = 86400
OLDER = BASE - 6000

STATUS = "Obstacle photos of ...1234: {}"
WAITS = "Live timeline of ...1234 waits for the obstacle photo request"


class Robot:
    """A robot with photos on its map, whose answers can be held back."""

    supports_history = True
    supports_dust_count = False
    supports_live = True
    supports_past_maps = False
    dock_has_tray = False
    supports_patrol_photos = False

    def __init__(self) -> None:
        self.supports_photos = True
        self.ids: list[int] = []
        self.current = CleanTimeline(None, [])
        self.refs = [ObstaclePhotoRef(photo_id, 49) for photo_id in IDS]
        self.enabled = True
        # Core's camera status; ``None``: the status has none, so the question is asked.
        self.camera: int | None = None
        self.map_error: Exception | None = None
        # Core's map response: another object is a new map from the robot.
        self.core_map: object | None = None
        # Whether core holds every map of the robot (``core_holds_every_map``):
        # off, the map refresh after a clean is never asked.
        self.every_map = False
        # Tells the manager of a save of the map, and how often it stopped listening.
        self.map_saved: Callable[[], None] = lambda: None
        self.unwatched = 0
        # The errors of the next answers of a kind; ``None`` answers.
        self.errors: dict[str, list[Exception | None]] = {}
        self.requests: list[str] = []
        # The kinds whose answers wait for the gate while it is set.
        self.held: set[str] = set()
        self.gate: asyncio.Event | None = None
        self.live_suspends = False
        # The writes of a control that reached the robot, with their parameters.
        self.sent: list[tuple[str, object]] = []
        # The names of those asked to go out once (``async_send(once=True)``).
        self.sent_once: list[str] = []
        self.control_features = ControlFeatures(
            segment_clean_options=False,
            clean_modes=CleanModeFeatures(),
            model=None,
        )
        # The cleaning sequence (``seq_type``) our own status read answers with,
        # and its values: core's status (set by ``Setup``) unless replaced here.
        self.sequence: int | None = 0
        self.core_status: object = None
        self.status_values: dict[str, int | None] | None = None
        # The cleaning order of the rooms the robot keeps.
        self.order: list[int] = []
        # The settings of each room it keeps.
        self.table: RoomTable = ()
        # What the dock can do, core's values of its settings, and the answers of
        # our own reads.
        self.facts: DeviceFacts = NO_DOCK
        self.core_values = DeviceValues()
        # What core tells for the notes of Now: the hours of do not disturb, whether
        # it waits for off-peak hours, and whether it says why its map is not saved.
        self.quiet: tuple[str, str] | None = None
        self.off_peak_wait = False
        self.reports_unsaved_map = False
        self.device_answers: dict[ReadName, DeviceAnswer] = {}
        # The camera word a change read, while it is held.
        self.camera_held: int | None = None
        # Its own status before a change: docked, no clean.
        self.own_status = RobotStatus(8, 0, 1, 19)
        # Whether it keeps its schedules itself: as known in this run, and as it
        # tells when it is asked; the zone of their times, and the schedules by id.
        self.on_robot: bool | None = None
        self.tells_on_robot: bool | None = True
        self.zone = "Europe/Warsaw"
        self.timers: dict[str, CleanTimer | UnreadTimer | None] = {}
        # The map it is on, and the names of its maps and of their rooms.
        self.map_flag: int | None = None
        self.map_names: dict[int, str] = {}
        self.names: dict[int, dict[int, str]] = {}

    def record_ids(self) -> list[int]:
        return sorted(self.ids, reverse=True)

    def lists_no_cleans(self) -> bool:
        return False

    def room_names(self) -> dict[int, str]:
        return {}

    def rooms_of_map(self, map_flag: int) -> dict[int, str]:
        return self.names.get(map_flag, {})

    def current_map_flag(self) -> int | None:
        return self.map_flag

    def known_map_flags(self) -> tuple[int, ...]:
        return tuple(sorted(self.map_names))

    def map_name(self, map_flag: int) -> str | None:
        return self.map_names.get(map_flag)

    def core_map_response(self) -> object | None:
        return self.core_map

    def core_holds_every_map(self) -> bool:
        return self.every_map

    def watch_map_saves(self, callback: Callable[[], None]) -> Callable[[], None]:
        self.map_saved = callback

        def stop() -> None:
            self.unwatched += 1

        return stop

    def obstacle_photos(self) -> list[ObstaclePhotoRef]:
        if self.map_error is not None:
            raise self.map_error
        return list(self.refs)

    async def _answer[T](self, kind: str, request: str, value: T) -> T:
        self.requests.append(request)
        if self.gate is not None and kind in self.held:
            await self.gate.wait()
        if (errors := self.errors.get(kind)) and (error := errors.pop(0)):
            raise error
        return value

    async def live_timeline(self, current: CleanTimeline | None) -> CleanTimeline:
        if self.live_suspends:  # answers in a later step, as a real read does
            await asyncio.sleep(0)
        return await self._answer("live", "live", self.current)

    async def record(self, record_id: int) -> CleanRecordDetail:
        return await self._answer(
            "record", f"record {record_id}", CleanRecordDetail(begin=record_id)
        )

    async def timeline(self, begin: int) -> CleanTimeline:
        return await self._answer("timeline", f"timeline {begin}", make_timeline(1))

    async def photo(self, photo_id: str) -> bytes:
        # A real request suspends, so its task ends in a done callback: whether
        # the store write after it suspends depends on a thread.
        await asyncio.sleep(0)
        return await self._answer("photo", f"photo {photo_id}", PICTURE)

    async def photos_enabled(self) -> bool:
        return await self._answer("enabled", "enabled", self.enabled)

    async def async_send(
        self, command: str, params: list[Any] | dict[str, Any], *, once: bool = False
    ) -> object:
        # A real request suspends, as a photo does.
        await asyncio.sleep(0)
        self.sent.append((command, params))
        if once:
            self.sent_once.append(command)
        return await self._answer("control", f"control {command}", ["ok"])

    def features(self) -> ControlFeatures:
        return self.control_features

    async def clean_status(self) -> CleanStatus:
        if self.status_values is None:
            fan, water, route, repeat = cleaning_values(self.core_status)
            values: dict[str, int | None] = {
                "fan_power": fan,
                "water_box_mode": water,
                "mop_mode": route,
                "repeat": repeat,
            }
        else:
            values = self.status_values
        answer = CleanStatus(seq_type=self.sequence, **values)
        return await self._answer("sequence", "sequence", answer)

    async def clean_order(self) -> list[int]:
        return await self._answer("order", "order", list(self.order))

    async def room_settings(self) -> RoomTable:
        return await self._answer("room settings", "room settings", self.table)

    def location(self) -> str | None:
        return self.facts.location

    def device_facts(self) -> DeviceFacts:
        return self.facts

    def core_device_values(self) -> DeviceValues:
        return self.core_values

    def quiet_hours(self) -> tuple[str, str] | None:
        return self.quiet

    def waits_off_peak(self) -> bool:
        return self.off_peak_wait

    async def async_read_device(self, name: ReadName) -> DeviceAnswer:
        await asyncio.sleep(0)
        answer = await self._answer(
            "device", f"device {name}", self.device_answers[name]
        )
        if name == "robot_location":  # a fact, kept by the source
            self.facts = replace(self.facts, location=cast(str, answer))
        return answer

    async def async_robot_status(self, *, once: bool = False) -> RobotStatus:
        await asyncio.sleep(0)
        return await self._answer("status", "status", self.own_status)

    def schedules_on_robot(self) -> bool | None:
        return self.on_robot

    async def async_robot_init(self) -> None:
        await asyncio.sleep(0)
        self.on_robot = await self._answer("init", "init", self.tells_on_robot)

    async def async_timezone(self, *, once: bool = False) -> str:
        await asyncio.sleep(0)
        return await self._answer("zone", "zone", self.zone)

    async def async_timer_ids(self, *, once: bool = False) -> tuple[str, ...]:
        await asyncio.sleep(0)
        return await self._answer("summary", "summary", tuple(self.timers))

    async def async_timer(
        self, timer_id: str, *, once: bool = False
    ) -> CleanTimer | UnreadTimer | None:
        await asyncio.sleep(0)
        # What it is as it answers, not as it was asked.
        await self._answer("detail", f"detail {timer_id}", None)
        return self.timers[timer_id]

    def camera_status(self) -> int | None:
        return self.camera if self.camera_held is None else self.camera_held

    def hold_camera_status(self, word: int) -> bool:
        self.camera_held = word
        return True

    def release_camera_status(self) -> bool:
        held, self.camera_held = self.camera_held is not None, None
        return held

    def follow_camera_status(self) -> str | None:
        return None

    def capture_from_status(self) -> bool | None:
        word = self.camera_status()
        return None if word is None else word & 0x400 != 0


class Setup:
    def __init__(
        self,
        hass: HomeAssistant,
        clock: SimpleNamespace,
        entry: MockConfigEntry,
        core: FakeCoordinator,
        robot: Robot,
    ) -> None:
        self.hass = hass
        self.clock = clock
        self.entry = entry
        self.core = core
        self.robot = robot
        robot.core_status = core.properties_api.status
        self.manager: VacuumManager

    async def start(self) -> None:
        self.manager = VacuumManager(self.hass, self.entry, self.core)
        manager = self.manager
        manager.source = manager.history.source = manager.photos.source = self.robot
        await manager.async_start()
        await self.settle()

    async def reload(self) -> None:
        await self.manager.async_stop()
        await self.start()

    async def settle(self) -> None:
        await self.hass.async_block_till_done(wait_background_tasks=True)

    async def poll(
        self,
        values: dict[str, Any] | None = None,
        seconds: float = 30,
        settle: bool = True,
    ):
        """One core update; returns the requests it led to.

        ``settle`` false: another vacuum holds a request back, which waiting for
        all background tasks would wait for.
        """
        before = len(self.robot.requests)
        self.clock.now += seconds
        self.core.poll(**(values or IDLE))
        if self.robot.gate is None and settle:
            await self.settle()
        else:
            for _ in range(10):  # what is held back stays in flight
                await asyncio.sleep(0)
        return self.robot.requests[before:]

    async def hold(self, *kinds: str, values: dict[str, Any] | None = None):
        """A core update whose requests of these kinds stay in flight."""
        self.robot.held = set(kinds)
        self.robot.gate = asyncio.Event()
        return await self.poll(values)

    async def release(self) -> list[str]:
        """Answer what was held back; returns the requests that followed."""
        assert self.robot.gate is not None
        before = len(self.robot.requests)
        self.robot.gate.set()
        self.robot.gate = None
        self.robot.held = set()
        await self.settle()
        return self.robot.requests[before:]

    def files(self) -> list[str]:
        folder = Path(self.hass.config.path(DOMAIN, "photos", VACUUM))
        return sorted(p.name for p in folder.iterdir()) if folder.is_dir() else []

    @property
    def store(self) -> PhotoStore:
        return self.manager.photos.store


def uid(index: int) -> str:
    return photo_uid(IDS[index])


async def saved_first(setup: Setup) -> None:
    """Ask the capture switch, then save the first photo, then the only one."""
    setup.robot.refs = setup.robot.refs[:1]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]
