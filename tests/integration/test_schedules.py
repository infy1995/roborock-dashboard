"""The reads of the vacuum's schedules, for the card, and what is told of them.

On a client's request only, one request after another in the control slot. A list
that was read in part is told as not read, never as empty or complete.
"""

from __future__ import annotations

import asyncio
import gc
import json
import logging
from collections.abc import Callable, Iterator
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.roborock_dashboard import const
from custom_components.roborock_dashboard import control as control_module
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.control import async_control
from custom_components.roborock_dashboard.live import (
    NextClean,
    ScheduleEntry,
    ScheduleRoom,
    ScheduleView,
)
from custom_components.roborock_dashboard.manager import (
    VacuumManager,
    async_get_managers,
)
from custom_components.roborock_dashboard.parsing import MapRooms, ObstaclePhotoRef
from custom_components.roborock_dashboard.parsing.room_settings import RoomValues
from custom_components.roborock_dashboard.parsing.schedules import (
    Weekly,
    schedule_version,
)
from custom_components.roborock_dashboard.parsing.timers import (
    CleanTimer,
    TooManyTimers,
    UnreadTimer,
)
from custom_components.roborock_dashboard.schedules import ScheduleBook
from custom_components.roborock_dashboard.source import ControlTimeout, RobotTimeout
from custom_components.roborock_dashboard.websocket import live_payload
from tests.integration.test_control_order import FEATURES, ROOMS, show_map
from tests.json_helpers import as_json
from tests.live_helpers import ACTIVE, IDLE, set_update_success, until
from tests.parsing.test_device_settings import CARPETS, DRYER, SAROS_10R
from tests.parsing.test_schedules import CUSTOM, HOME, timer
from tests.parsing.test_schedules import ROOMS as ROOM_PARAMS
from tests.photo_robot import IDS, OLDER, SHORT, Setup
from tests.sim.core import Simulated
from tests.sim.vacuum import SimulatedVacuum

PACKAGE = "custom_components.roborock_dashboard"
FIXTURES = Path(__file__).parents[1] / "fixtures" / "websocket"
LINE = "Schedules of " + SHORT + ": {}"
FIRST, SECOND = "1766570000001", "1766570000002"
READS = ["zone", "summary", f"detail {FIRST}", f"detail {SECOND}"]
# A Monday, 16:00 in Warsaw.
MONDAY = datetime(2026, 12, 7, 15, 0, tzinfo=UTC)
MONDAYS = "43 17 * * 1"
RUN = datetime(2026, 12, 7, 17, 43)
WEEK = timedelta(days=7)
# How long a read that gave way waits in these tests, in real seconds.
GIVE_WAY = 0.02
# What no line of the log may hold: ids, a time, a cron, a room, a map and a zone.
SECRETS = (
    "17665700000",
    "17:43",
    "43 17",
    "Quokka",
    "Warsaw",
    "Tokyo",
)


@pytest.fixture(autouse=True)
def quiet_logs(caplog: pytest.LogCaptureFixture) -> Iterator[None]:
    """After every test: no message of ours has anything of a schedule."""
    caplog.set_level(logging.DEBUG, logger=PACKAGE)
    yield
    check_quiet(
        [
            record.getMessage()
            for record in caplog.get_records("call")
            if record.name.startswith(PACKAGE)
        ]
    )


def check_quiet(messages: list[str]) -> None:
    told = [m for m in messages if any(secret in m for secret in SECRETS)]
    assert told == []


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


class World:
    """A vacuum with schedules, and the time of day."""

    def __init__(self, setup: Setup) -> None:
        self.setup = setup
        self.robot = setup.robot
        self.utc = MONDAY

    @property
    def manager(self) -> VacuumManager:
        return self.setup.manager

    @property
    def view(self) -> ScheduleView:
        view = self.manager.live.schedules
        assert view is not None
        return view

    def has(self, *timers: CleanTimer | UnreadTimer) -> None:
        self.robot.timers = {timer.id: timer for timer in timers}

    def ask(self, panel: Any = "schedule") -> str:
        return self.manager.async_read_schedules(panel)

    async def read(self, panel: Any = "schedule") -> list[str]:
        """Ask, and let the series end; the requests it led to."""
        before = len(self.robot.requests)
        assert self.ask(panel) == "ok"
        await self.setup.settle()
        return self.robot.requests[before:]

    def goes_on(self, seconds: float) -> None:
        self.utc += timedelta(seconds=seconds)
        self.setup.clock.now += seconds

    async def update(self, seconds: float = 0, **values: Any) -> list[str]:
        """A core update after that long."""
        self.utc += timedelta(seconds=seconds)
        return await self.setup.poll(values or None, seconds=seconds)

    async def update_at(self, utc: datetime) -> list[str]:
        return await self.update((utc - self.utc).total_seconds())

    async def hold(self, *kinds: str) -> None:
        """Have the answers of these kinds wait until ``let_go``."""
        self.robot.held = set(kinds)
        self.robot.gate = asyncio.Event()

    async def ask_until(self, kind: str) -> None:
        """Ask, and wait until the series has sent a request of this kind.

        After the zone that takes a thread, which loads its data.
        """
        before = len(self.robot.requests)
        assert self.ask() == "ok"
        await until(
            lambda: any(r.startswith(kind) for r in self.robot.requests[before:])
        )

    def let_go(self) -> None:
        assert self.robot.gate is not None
        self.robot.gate.set()
        self.robot.gate = None
        self.robot.held = set()


@pytest.fixture
async def world(setup: Setup, monkeypatch: pytest.MonkeyPatch) -> World:
    """A Saros on its dock with two schedules, which nobody asked for yet."""
    monkeypatch.setattr(manager_module, "DEVICE_GIVE_WAY_SECONDS", GIVE_WAY)
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)
    await setup.hass.config.async_set_time_zone("Europe/Warsaw")
    result = World(setup)
    monkeypatch.setattr(dt_util, "utcnow", lambda: result.utc)
    robot = setup.robot
    robot.refs = []
    robot.camera = 0x400
    robot.on_robot = True
    robot.control_features = replace(FEATURES, is_support_fetch_timer_summary=True)
    robot.map_names = {0: "Quokka floor", 1: "Upstairs"}
    robot.names = {0: {16: "Quokka room", 17: "Kitchen"}, 1: {16: "Attic"}}
    show_map(setup, 0, ROOMS)
    result.has(
        CleanTimer(FIRST, "on", MONDAYS, "start_clean", ROOM_PARAMS),
        CleanTimer(SECOND, "off", "0 9 * * 6", "start_clean", HOME),
    )
    await setup.poll()
    robot.requests.clear()
    return result


async def steps() -> None:
    for _ in range(20):
        await asyncio.sleep(0)


def control(world: World) -> asyncio.Future[Any]:
    async def job() -> str:
        world.robot.requests.append("a control")
        return "sent"

    return asyncio.ensure_future(world.manager.async_control(job))


def on(cron: str = MONDAYS, timer_id: str = FIRST, **fields: Any) -> CleanTimer:
    """A clean of the whole home that is on."""
    return replace(timer(HOME, cron=cron), id=timer_id, **fields)


# The series


async def test_the_order_of_a_series(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    world.robot.on_robot = None
    told: list[str] = []
    world.manager.add_live_listener(lambda _live, _events: told.append(status(world)))

    assert world.ask() == "ok"

    # Answered before the first request.
    assert world.robot.requests == []
    assert told == ["reading"]
    await world.setup.settle()
    assert world.robot.requests == ["init", *READS]
    assert told == ["reading", "ready"]
    lines = [m for m in caplog.messages if m.startswith("Schedules")]
    assert lines == [
        LINE.format("asked (schedule)"),
        LINE.format("reading"),
        LINE.format("read: 2 entries (2 cleans, 0 patrol, 0 other; 0 not editable)"),
    ]

    world.goes_on(10)
    assert await world.read() == READS


def status(world: World) -> str:
    return world.view.status


async def test_what_is_told_of_the_schedules(world: World) -> None:
    await world.read()

    values = RoomValues("vac_and_mop", 102, 235, 300, 1)
    assert world.view == ScheduleView(
        status="ready",
        next=NextClean(FIRST, RUN, 0),
        uncounted=0,
        zone="Europe/Warsaw",
        zone_differs=False,
        entries=(
            ScheduleEntry(
                id=FIRST,
                version=schedule_version(world.robot.timers[FIRST]),  # type: ignore[arg-type]
                state="on",
                kind="clean",
                when=Weekly(time(17, 43), (1,)),
                map=0,
                map_name="Quokka floor",
                rooms=(
                    ScheduleRoom(16, "Quokka room", True),
                    ScheduleRoom(17, "Kitchen", True),
                ),
                values=values,
                edit="all",
            ),
            ScheduleEntry(
                id=SECOND,
                version=schedule_version(world.robot.timers[SECOND]),  # type: ignore[arg-type]
                state="off",
                kind="clean",
                when=Weekly(time(9), (6,)),
                rooms=(),
                values=values,
                edit="all",
            ),
        ),
    )


@pytest.mark.parametrize("panel", ["schedule", "now"])
async def test_a_robot_that_keeps_them_elsewhere_is_asked_once(
    world: World, panel: str, caplog: pytest.LogCaptureFixture
) -> None:
    world.robot.on_robot, world.robot.tells_on_robot = None, False

    assert await world.read(panel) == ["init"]
    assert status(world) == "app"
    assert LINE.format("kept in the app") in caplog.messages

    told: list[str] = []
    world.manager.add_live_listener(lambda _live, _events: told.append(status(world)))
    for seconds in (0, 600, 7 * 3600):
        await world.update(seconds)
        assert await world.read(panel) == []
    # Never "reading" in between: the card would show its tab for a moment.
    assert set(told) <= {"app"}


async def test_a_robot_that_does_not_tell_where_it_keeps_them(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    world.robot.on_robot = world.robot.tells_on_robot = None

    assert await world.read() == ["init"]

    assert status(world) == "unread"
    assert LINE.format("not read: featureset not told") in caplog.messages
    # Asked until it told.
    world.goes_on(10)
    world.robot.tells_on_robot = True
    assert await world.read() == ["init", *READS]


async def test_the_region_is_not_asked_again_after_the_init_status(
    world: World,
) -> None:
    world.robot.on_robot = None
    world.robot.errors["init"] = [RobotTimeout("no answer")]
    assert not world.manager._run.location_asked

    await world.read()

    # The same request: sent, answered or not.
    assert world.manager._run.location_asked
    assert status(world) == "unread"


async def test_the_init_status_told_while_it_waited_is_not_asked(
    world: World,
) -> None:
    """The settings of the carpets may have read the robot's region meanwhile."""
    world.robot.on_robot = None
    told = asyncio.Event()
    running = asyncio.ensure_future(world.manager.async_control(told.wait))
    await steps()
    world.ask()
    await steps()
    world.robot.on_robot = True
    told.set()
    await running
    await world.setup.settle()

    assert world.robot.requests == READS
    assert status(world) == "ready"
    assert not world.manager._run.location_asked


async def test_a_robot_without_a_list_is_not_asked(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    world.robot.control_features = FEATURES
    await world.update()

    assert world.manager.live.schedules is None
    assert world.ask() == "not_offered"
    await world.setup.settle()
    assert world.robot.requests == []
    assert LINE.format("not asked: the robot has no list of them") in caplog.messages


async def test_features_that_cannot_be_read(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> object:
        raise ZeroDivisionError

    monkeypatch.setattr(world.robot, "features", broken)

    assert world.ask() == "unavailable"


async def test_a_series_that_cannot_start(
    world: World, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def refuse(*_args: Any, **_kwargs: Any) -> None:
        raise ZeroDivisionError

    monkeypatch.setattr(world.setup.entry, "async_create_background_task", refuse)

    assert world.ask() == "ok"

    assert status(world) == "unread"
    assert LINE.format("not read: not started: ZeroDivisionError") in caplog.messages


# In full or not at all


def _silent_twice(world: World) -> None:
    world.robot.errors["detail"] = [RobotTimeout("no answer")] * 2


def _too_many(world: World) -> None:
    world.robot.errors["summary"] = [TooManyTimers("too many schedules")]


def _summary_unreadable(world: World) -> None:
    world.robot.errors["summary"] = [ValueError("no list of schedules")]


def _summary_silent(world: World) -> None:
    world.robot.errors["summary"] = [RobotTimeout("no answer")]


def _detail_refused(world: World) -> None:
    world.robot.errors["detail"] = [None, RuntimeError("refused")]


@pytest.mark.parametrize(
    ("trouble", "sent", "reason"),
    [
        (_silent_twice, [*READS[:3], READS[2]], "RobotTimeout"),
        (_too_many, READS[:2], "TooManyTimers"),
        (_summary_unreadable, READS[:2], "ValueError"),
        (_summary_silent, READS[:2], "RobotTimeout"),
        (_detail_refused, READS, "RuntimeError"),
    ],
)
async def test_a_list_read_in_part_is_not_read(
    world: World,
    caplog: pytest.LogCaptureFixture,
    trouble: Callable[[World], None],
    sent: list[str],
    reason: str,
) -> None:
    await world.read()
    assert (status(world), len(world.view.entries)) == ("ready", 2)
    assert world.view.next is not None
    world.goes_on(10)
    trouble(world)

    assert await world.read() == sent

    assert status(world) == "unread"
    assert world.view.entries == ()
    assert (world.view.next, world.view.uncounted) == (None, 0)
    assert LINE.format(f"not read: {reason}") in caplog.messages


async def test_a_detail_without_an_answer_is_asked_once_more(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    world.robot.errors["detail"] = [RobotTimeout("no answer")]

    assert await world.read() == [*READS[:3], *READS[2:]]

    assert (status(world), len(world.view.entries)) == ("ready", 2)
    line = LINE.format("one detail without an answer, asked again")
    assert caplog.messages.count(line) == 1


async def test_never_none_while_not_read(world: World) -> None:
    """An empty list says that there are none only when it was read."""
    unasked = world.view
    assert unasked == ScheduleView(status="unasked")
    world.ask()
    assert world.view == ScheduleView(status="reading")
    await world.setup.settle()

    world.goes_on(10)
    world.robot.errors["summary"] = [RobotTimeout("no answer")]
    await world.read()
    assert (status(world), world.view.entries) == ("unread", ())

    world.goes_on(10)
    world.has()
    await world.read()
    assert (status(world), world.view.entries) == ("ready", ())


async def test_what_was_read_stays_while_it_is_read_again(world: World) -> None:
    await world.read()
    before = world.view
    world.goes_on(10)
    await world.hold("detail")

    await world.ask_until("detail")

    assert world.view == replace(before, status="reading")
    world.let_go()
    await world.setup.settle()
    assert world.view == before


async def test_a_schedule_deleted_meanwhile_is_left_out(world: World) -> None:
    world.robot.timers[FIRST] = None

    assert await world.read() == READS

    assert status(world) == "ready"
    assert [entry.id for entry in world.view.entries] == [SECOND]


# How often


async def test_two_clients_at_once_have_one_series(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    assert world.ask() == "ok"
    assert world.ask("now") == "ok"
    await world.setup.settle()

    assert world.robot.requests == READS
    assert LINE.format("not asked: a series runs") in caplog.messages


def test_the_real_numbers() -> None:
    assert (
        const.SCHEDULE_FRESH_SECONDS,
        const.SCHEDULE_NOW_SECONDS,
        const.SCHEDULE_OLD_SECONDS,
        const.SCHEDULE_RETRY_SECONDS,
        const.SCHEDULE_TURN_SECONDS,
    ) == (10, 600, 21600, 3600, 60)


@pytest.mark.parametrize(
    ("panel", "early", "due"), [("schedule", 9, 10), ("now", 599, 600)]
)
@pytest.mark.parametrize("fails", [False, True])
async def test_the_time_between_two_series(
    world: World, panel: str, early: float, due: float, fails: bool
) -> None:
    if fails:
        world.robot.errors["summary"] = [RobotTimeout("no answer")]
    await world.read()
    world.robot.requests.clear()

    world.goes_on(early)
    # From memory, unless there is nothing to give.
    assert world.ask(panel) == ("busy" if fails else "ok")
    await world.setup.settle()
    assert world.robot.requests == []

    world.goes_on(due - early)
    assert await world.read(panel) == READS


async def test_a_passed_clean_asks_once(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    await world.read()
    run = datetime(2026, 12, 7, 16, 43, tzinfo=UTC)
    await world.update_at(run - timedelta(seconds=1))
    assert status(world) == "ready"
    before = world.view.entries

    await world.update_at(run)

    assert status(world) == "unasked"
    # The list stays, and the next week is worked out from it.
    assert world.view.entries == before
    assert world.view.next == NextClean(FIRST, RUN + WEEK, 7)
    line = LINE.format("asked anew at the next request: the next clean passed")
    assert caplog.messages.count(line) == 1
    # At once, whatever the time since the last series.
    assert await world.read("now") == READS
    assert status(world) == "ready"
    for _ in range(10):
        await world.update(1)
        assert status(world) == "ready"
    assert caplog.messages.count(line) == 1


async def test_a_doubt_does_not_wait_for_the_time_between_two_series(
    world: World,
) -> None:
    world.utc = datetime(2026, 12, 7, 16, 42, 57, tzinfo=UTC)
    await world.read()
    await world.update(3)
    assert status(world) == "unasked"

    # Answered from memory, the card would never ask again.
    assert await world.read() == READS
    assert status(world) == "ready"


async def test_a_clean_that_passes_while_it_is_hidden_counts(world: World) -> None:
    await world.read()
    await world.update(60, **ACTIVE)
    assert (status(world), world.view.next) == ("ready", None)

    world.goes_on(3 * 3600)
    await world.update(1, **ACTIVE)

    assert status(world) == "unasked"


async def test_an_old_list_asks_once(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    world.has(on("0 9 * * 6"))
    await world.read()

    await world.update(6 * 3600 - 1)
    assert status(world) == "ready"
    await world.update(1)
    assert status(world) == "unasked"
    assert LINE.format("asked anew at the next request: 6 h") in caplog.messages

    await world.read("now")
    for _ in range(10):
        await world.update(1)
        assert status(world) == "ready"


async def test_a_failed_series_asks_once_an_hour(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    line = LINE.format("asked anew at the next request: 1 h after a failed read")
    for count in (1, 2):
        world.robot.errors["summary"] = [RobotTimeout("no answer")]
        await world.read("now")
        await world.update(3599)
        assert status(world) == "unread"
        await world.update(1)
        assert status(world) == "unasked"
        assert caplog.messages.count(line) == count
        # It stays so, and asks nothing by itself.
        assert "summary" not in await world.update(7200)
        assert caplog.messages.count(line) == count


async def test_a_failed_series_waits_for_the_vacuum(world: World) -> None:
    world.robot.errors["summary"] = [RobotTimeout("no answer")]
    await world.read()
    set_update_success(world.setup.core, False)
    world.goes_on(2 * 3600)
    # A device push also comes while core has lost it.
    await world.update()
    assert status(world) == "unread"
    assert world.ask() == "unavailable"

    set_update_success(world.setup.core, True)

    assert status(world) == "unasked"


async def test_a_clean_that_passed_while_core_was_away_counts(world: World) -> None:
    await world.read()
    set_update_success(world.setup.core, False)
    assert (status(world), world.view.next) == ("ready", None)
    world.goes_on(3 * 3600)
    await world.update()
    assert status(world) == "ready"

    set_update_success(world.setup.core, True)

    assert status(world) == "unasked"


async def test_the_repeated_hour_counts_once(world: World) -> None:
    """The clock of Warsaw goes back from 3:00 to 2:00 on 25 October 2026."""
    first = datetime(2026, 10, 25, 0, 30, tzinfo=UTC)
    again = first + timedelta(hours=1)
    tomorrow = NextClean(FIRST, datetime(2026, 10, 26, 2, 30), 1)
    world.has(on("30 2 * * 0,1,2,3,4,5,6"))
    world.utc = first - timedelta(minutes=5)
    await world.read()
    assert world.view.next == NextClean(FIRST, datetime(2026, 10, 25, 2, 30), 0)

    await world.update_at(first)
    assert status(world) == "unasked"
    assert world.view.next == tomorrow
    await world.read()

    for utc in (again - timedelta(minutes=29), again, again + timedelta(minutes=1)):
        await world.update_at(utc)
        assert (status(world), world.view.next) == ("ready", tomorrow)


async def test_no_request_without_a_client(world: World) -> None:
    for _ in range(24 * 4):
        assert await world.update(900) == []
    await world.read()
    world.robot.requests.clear()
    for _ in range(24 * 4):
        assert await world.update(900) == []


async def test_a_view_that_fails_stops_nothing(
    world: World, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    await world.read()
    before = world.view

    def broken(*_args: object) -> None:
        raise ZeroDivisionError

    line = LINE.format("not known: ZeroDivisionError")
    for count, name in enumerate(("view", "observe"), start=1):
        with monkeypatch.context() as patched:
            patched.setattr(ScheduleBook, name, broken)
            assert "live" in await world.update(60, **ACTIVE)
            await world.update(1, **ACTIVE)
            assert world.manager.live.active
            assert world.view == before
            # Told once.
            assert caplog.messages.count(line) == count
        await world.update(1, **IDLE)
        assert status(world) == "ready"
        assert world.view.next is not None


@pytest.mark.parametrize("name", ["view", "observe"])
async def test_a_failed_series_shows_no_old_list_when_the_view_fails(
    world: World, monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    def broken(*_args: object) -> None:
        raise ZeroDivisionError

    await world.read()
    assert world.view.entries
    world.goes_on(10)
    monkeypatch.setattr(ScheduleBook, name, broken)
    world.robot.errors["summary"] = [RobotTimeout("no answer")]
    await world.read()

    assert world.view == ScheduleView("unread")


async def test_a_clean_that_passes_during_the_series_asks_once(
    world: World,
) -> None:
    world.utc = datetime(2026, 12, 7, 16, 42, 59, tzinfo=UTC)
    await world.read()
    world.setup.clock.now += 10
    await world.hold("detail")
    await world.ask_until("detail")

    await world.update(1)
    assert status(world) == "reading"
    world.let_go()
    await world.setup.settle()

    assert status(world) == "unasked"
    await world.read()
    assert status(world) == "ready"


async def test_a_clean_that_passed_just_before_the_series_is_read_once(
    world: World,
) -> None:
    await world.read()
    # No update of core's since it passed.
    world.goes_on(3 * 3600)

    assert await world.read() == READS

    assert status(world) == "ready"


async def test_a_list_read_while_the_view_fails_is_not_counted_in_the_log(
    world: World, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def broken(*_args: object) -> None:
        raise ZeroDivisionError

    monkeypatch.setattr(ScheduleBook, "view", broken)
    await world.read()

    assert not any("read: " in message for message in caplog.messages)


# Turns


async def test_a_control_between_two_details_goes_first(world: World) -> None:
    await world.hold("detail")
    await world.ask_until("detail")
    assert world.robot.requests == READS[:3]
    assert world.manager.job_in_flight == "schedule read"

    sent = control(world)
    await steps()
    assert not sent.done()
    world.let_go()

    assert await sent == "sent"
    await world.setup.settle()
    assert world.robot.requests == [*READS[:3], "a control", READS[3]]
    assert status(world) == "ready"


async def test_a_due_live_read_goes_first(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    await world.hold("detail")
    await world.ask_until("detail")
    # Core shows a clean: its first live read is due and waits for the slot.
    await world.update(1, **ACTIVE)
    assert world.robot.requests == READS[:3]

    world.let_go()
    await world.setup.settle()

    assert world.robot.requests == [*READS[:3], "live", READS[3]]
    assert status(world) == "ready"


async def test_a_live_read_that_became_due_while_a_read_waited_goes_first(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    world.robot.live_suspends = True
    photo: asyncio.Future[None] = asyncio.get_running_loop().create_future()
    monkeypatch.setattr(world.manager, "_photo_task", photo)
    world.ask()
    await steps()
    await world.hold()
    await world.update(1, **ACTIVE)
    assert world.robot.requests == []

    monkeypatch.setattr(world.manager, "_photo_task", None)
    photo.set_result(None)
    world.let_go()
    await world.setup.settle()

    assert world.robot.requests == ["live", *READS]


async def test_core_lost_without_a_word_ends_the_series(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    """A refresh that failed beside a push of the vacuum calls no listener."""
    await world.hold("detail")
    await world.ask_until("detail")
    world.setup.core.last_update_success = False
    world.let_go()
    await world.setup.settle()

    assert status(world) == "unread"
    assert world.robot.requests == READS[:3]
    assert LINE.format("not read: last core update failed") in caplog.messages


async def test_giving_way_does_not_spin(
    world: World, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """A live read that is due and does not start holds a read back, not the loop."""
    slept: list[float] = []
    sleep = asyncio.sleep

    async def noted(delay: float, *args: Any) -> Any:
        if delay > 0:
            slept.append(delay)
        return await sleep(delay, *args)

    with monkeypatch.context() as patched:
        patched.setattr(world.manager, "_live_read_due", lambda _now: True)
        patched.setattr(world.manager, "_schedule", lambda: None)
        patched.setattr(asyncio, "sleep", noted)
        world.ask()
        while len(slept) < 3:
            await sleep(0)
    assert slept == [GIVE_WAY] * 3
    assert world.robot.requests == []
    line = LINE.format("waits (a live read goes first)")
    assert caplog.messages.count(line) == 1

    await world.setup.settle()
    assert world.robot.requests == READS


async def test_photos_and_history_wait_for_the_whole_series(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    await world.hold("zone")
    await world.ask_until("zone")
    world.robot.refs = [ObstaclePhotoRef(IDS[0], 49)]
    world.robot.ids = [OLDER]
    assert await world.update(30) == []

    world.let_go()
    await world.setup.settle()

    assert world.robot.requests == [*READS, f"photo {IDS[0]}", f"record {OLDER}"]
    assert "fetch waits: schedules first" in caplog.text


async def test_the_settings_and_the_schedules_take_turns(world: World) -> None:
    """Two series at once: neither is told busy, and the background waits for both."""
    world.robot.facts = SAROS_10R
    world.robot.device_answers = {
        "wash_water_temperature": 2,
        "cleaning_fluid": 1,
        "dryer": DRYER,
    }
    world.robot.ids = [OLDER]
    world.ask()
    assert world.manager.async_read_device_settings("dock") == "ok"
    await world.setup.settle()

    *reads, last = world.robot.requests
    assert [r for r in reads if not r.startswith("device")] == READS
    assert len(reads) == len(READS) + 3
    assert last == f"record {OLDER}"
    assert status(world) == "ready"


async def test_another_read_of_the_card_waits_for_its_turn(world: World) -> None:
    await world.hold("detail")
    await world.ask_until("detail")

    order = asyncio.ensure_future(world.manager.async_read_clean_order())
    await steps()
    assert not order.done()
    world.let_go()

    assert (await order).code == "ok"
    await world.setup.settle()
    assert sorted(world.robot.requests) == sorted([*READS, "order"])


async def test_a_stop_in_the_middle(world: World) -> None:
    await world.hold("detail")
    await world.ask_until("detail")
    task = world.manager._schedule_task
    assert task is not None

    await world.manager.async_stop()

    assert task.done()
    world.let_go()
    await asyncio.sleep(0.02)
    assert world.robot.requests == READS[:3]
    assert world.ask() == "unavailable"


async def test_a_series_that_something_else_cancels_is_not_read(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    await world.hold("detail")
    await world.ask_until("detail")
    task = world.manager._schedule_task
    assert task is not None

    task.cancel()
    await steps()

    assert status(world) == "unread"
    assert LINE.format("not read: cancelled") in caplog.messages
    world.let_go()


async def test_core_lost_in_the_middle(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    await world.read()
    world.goes_on(10)
    await world.hold("detail")
    await world.ask_until("detail")

    set_update_success(world.setup.core, False)

    assert (status(world), world.view.entries) == ("unread", ())
    assert LINE.format("not read: last core update failed") in caplog.messages
    set_update_success(world.setup.core, True)
    assert world.ask() == "busy"
    # The request in flight ends, and its answer is not taken.
    world.let_go()
    await world.setup.settle()
    assert status(world) == "unread"
    assert world.robot.requests == [*READS, *READS[:3]]

    world.goes_on(10)
    assert await world.read() == READS
    assert status(world) == "ready"


async def test_core_lost_while_a_failing_request_is_in_flight(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    await world.hold("detail")
    world.robot.errors["detail"] = [RobotTimeout("no answer")]
    await world.ask_until("detail")
    set_update_success(world.setup.core, False)
    world.let_go()
    await world.setup.settle()

    # Nobody is left to take the error: it must not be reported as lost.
    gc.collect()
    await steps()
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING]


async def test_a_long_control_does_not_end_the_series(
    world: World, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(manager_module, "SCHEDULE_TURN_SECONDS", 0.05)
    ends = asyncio.Event()
    running = asyncio.ensure_future(world.manager.async_control(ends.wait))
    await steps()
    world.ask()
    await asyncio.sleep(0.15)
    assert world.robot.requests == []

    ends.set()
    await running
    await world.setup.settle()

    assert world.robot.requests == READS
    assert status(world) == "ready"
    waits = [m for m in caplog.messages if m.endswith("waits (control)")]
    assert waits == [LINE.format("waits (control)")]


async def test_a_long_control_does_not_count_after_giving_way(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The time a control took stays off the count of the next try."""
    monkeypatch.setattr(manager_module, "SCHEDULE_TURN_SECONDS", 0.05)
    due = [True]
    monkeypatch.setattr(
        world.manager, "_live_read_due", lambda _now: bool(due) and due.pop()
    )
    monkeypatch.setattr(world.manager, "_schedule", lambda: None)
    monkeypatch.setattr(manager_module, "DEVICE_GIVE_WAY_SECONDS", 0)
    ends = asyncio.Event()
    running = asyncio.ensure_future(world.manager.async_control(ends.wait))
    await steps()
    world.ask()
    await asyncio.sleep(0.15)
    ends.set()
    await running
    await world.setup.settle()

    assert due == []
    assert world.robot.requests == READS


async def test_a_silent_request_of_ours_ends_the_series(
    world: World, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(manager_module, "SCHEDULE_TURN_SECONDS", 0.05)
    world.robot.ids = [OLDER]
    await world.hold("record")
    assert await world.update(30) == [f"record {OLDER}"]
    world.ask()
    task = world.manager._schedule_task
    assert task is not None

    async with asyncio.timeout(1):
        await asyncio.wait({task})
    await steps()

    assert status(world) == "unread"
    assert LINE.format("not read: no turn in time") in caplog.messages
    world.let_go()
    await world.setup.settle()
    assert world.robot.requests == [f"record {OLDER}"]


# A control between the reads


def writes_change(
    world: World, monkeypatch: pytest.MonkeyPatch, *, silent: bool = False
) -> None:
    """The robot takes the two writes; ``silent``: without a sign that it did."""
    monkeypatch.setattr(control_module, "SCHEDULE_READ_BACK_SECONDS", 0)
    monkeypatch.setattr(control_module, "SCHEDULE_READ_BACK_LATE_SECONDS", 0)
    robot, send = world.robot, world.robot.async_send

    async def take(command: str, params: Any, *, once: bool = False) -> object:
        answer = await send(command, params, once=once)
        if silent:
            raise ControlTimeout("no answer")
        if command == "del_timer":
            del robot.timers[params[0]]
        else:
            entry = robot.timers[params[0]]
            assert isinstance(entry, CleanTimer)
            robot.timers[params[0]] = replace(entry, status=params[1])
        return answer

    monkeypatch.setattr(robot, "async_send", take)


async def between_two_details(
    world: World, action: str, timer_id: str, **data: Any
) -> str:
    """Send a control while a series waits for its first detail; how it ended."""
    await world.hold("detail")
    await world.ask_until("detail")
    assert world.robot.requests[-1] == f"detail {FIRST}"
    data = {"schedule": timer_id, "version": ""} | data
    answer = asyncio.ensure_future(async_control(world.manager, action, data))
    await steps()
    world.let_go()
    result = await answer
    await world.setup.settle()
    return result.code


def shown(world: World) -> dict[str, str | None]:
    return {entry.id: entry.state for entry in world.view.entries}


def both_on(world: World) -> None:
    world.has(on(), on("0 9 * * 6", SECOND))


@pytest.mark.parametrize("again", [False, True])
@pytest.mark.parametrize("timer_id", [FIRST, SECOND])
async def test_a_control_between_two_details_wins(
    world: World, monkeypatch: pytest.MonkeyPatch, timer_id: str, again: bool
) -> None:
    """For the entry read already and for the one to come, in the first series too."""
    both_on(world)
    writes_change(world, monkeypatch)
    if again:
        await world.read()
        world.goes_on(10)

    code = await between_two_details(world, "switch_schedule", timer_id, on=False)

    assert (code, status(world)) == ("ok", "ready")
    assert shown(world) == {FIRST: "on", SECOND: "on"} | {timer_id: "off"}

    world.goes_on(10)
    code = await between_two_details(world, "delete_schedule", timer_id)

    assert (code, status(world)) == ("ok", "ready")
    assert shown(world) == {i: "on" for i in (FIRST, SECOND) if i != timer_id}


async def test_one_deleted_meanwhile_is_not_asked_for(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    writes_change(world, monkeypatch)
    await between_two_details(world, "delete_schedule", SECOND)
    assert world.robot.requests == [
        *READS[:3],
        f"detail {SECOND}",
        "control del_timer",
        "summary",
    ]


@pytest.mark.parametrize("timer_id", [FIRST, SECOND])
async def test_a_control_without_an_answer_doubts_the_series(
    world: World, monkeypatch: pytest.MonkeyPatch, timer_id: str
) -> None:
    both_on(world)
    writes_change(world, monkeypatch, silent=True)

    code = await between_two_details(world, "switch_schedule", timer_id, on=False)

    assert (code, status(world)) == ("timeout", "unasked")
    assert shown(world) == {FIRST: "on", SECOND: "on"}
    # Asked at once, and then it stays read.
    await world.read()
    assert status(world) == "ready"


async def test_a_detail_read_after_a_control_wins(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    both_on(world)
    writes_change(world, monkeypatch)
    later = on("0 11 * * 6", SECOND)
    read = world.robot.async_timer
    seen: list[str] = []

    async def detail(timer_id: str, *, once: bool = False) -> Any:
        seen.append(timer_id)
        if seen.count(SECOND) == 3:  # the one of the series: turned on in the app
            world.robot.timers[SECOND] = later
        return await read(timer_id, once=once)

    monkeypatch.setattr(world.robot, "async_timer", detail)

    code = await between_two_details(world, "switch_schedule", SECOND, on=False)

    assert (code, seen.count(SECOND)) == ("ok", 3)
    [_, entry] = world.view.entries
    assert (entry.state, entry.version) == ("on", schedule_version(later))


async def test_a_control_does_not_save_a_series_that_fails(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    both_on(world)
    writes_change(world, monkeypatch)
    # The first detail, the two of the control, then the second one twice.
    world.robot.errors["detail"] = [None] * 3 + [RobotTimeout("no answer")] * 2

    code = await between_two_details(world, "switch_schedule", SECOND, on=False)

    assert code == "ok"
    assert (status(world), world.view.entries) == ("unread", ())
    # Nothing is known now, and one entry is no list.
    world.manager.note_timer(FIRST, on())
    world.manager.note_timer_ids((FIRST,))
    world.manager.doubt_schedules()
    assert (status(world), world.view.entries) == ("unread", ())


@pytest.mark.parametrize("held", ["zone", "detail"])
async def test_a_new_one_noted_during_a_series(world: World, held: str) -> None:
    """Before the ids are read they tell it; after them it joins the list."""
    new = "1766570000009"
    await world.hold(held)
    await world.ask_until(held)
    if held == "zone":
        # Gone again by the time the ids are read, and one that came back.
        world.manager.note_timer(SECOND, None)
        expected = [FIRST, SECOND]
    else:
        expected = [FIRST, SECOND, new]
    world.manager.note_timer(new, on(timer_id=new))
    world.manager.note_timer_ids((FIRST, SECOND, new))
    world.let_go()
    await world.setup.settle()

    assert list(shown(world)) == expected
    assert status(world) == "ready"


async def test_other_ids_are_a_doubt(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    line = LINE.format("asked anew at the next request: another list than known")
    # Nobody read the list yet: there is nothing to differ from.
    world.manager.note_timer_ids((FIRST,))
    assert status(world) == "unasked"
    await world.read()
    world.manager.note_timer_ids((SECOND, FIRST))
    assert (status(world), line in caplog.messages) == ("ready", False)

    world.manager.note_timer_ids((FIRST,))
    assert (status(world), line in caplog.messages) == ("unasked", True)

    # In a series: at its end.
    await world.hold("detail")
    await world.ask_until("detail")
    world.manager.note_timer_ids((FIRST,))
    assert status(world) == "reading"
    world.let_go()
    await world.setup.settle()
    assert (status(world), len(world.view.entries)) == ("unasked", 2)


# What is told


async def test_rooms_have_the_names_of_their_own_map(world: World) -> None:
    upstairs = ROOM_PARAMS | {"segments": "16", "map_index": 1}
    unnamed = ROOM_PARAMS | {"segments": "16", "map_index": -1}
    world.has(
        on(params=ROOM_PARAMS | {"segments": "16"}),
        on(timer_id=SECOND, params=upstairs),
        on(timer_id="1766570000003", params=unnamed),
    )

    await world.read()

    here, there, nowhere = world.view.entries
    assert here.rooms == (ScheduleRoom(16, "Quokka room", True),)
    assert (there.map_name, there.rooms, there.edit) == (
        "Upstairs",
        (ScheduleRoom(16, "Attic", None),),
        "none",
    )
    assert (nowhere.map, nowhere.map_name, nowhere.rooms) == (
        None,
        None,
        (ScheduleRoom(16, None, None),),
    )


async def test_a_room_that_is_gone(world: World) -> None:
    only_16 = MapRooms(
        map=0,
        version="another",
        width=ROOMS.width,
        height=ROOMS.height,
        cells=ROOMS.cells,
        labels=tuple(label for label in ROOMS.labels if label.id == 16),
        frame=ROOMS.frame,
    )
    await world.read()
    show_map(world.setup, 0, only_16)
    await world.update()

    rooms = world.view.entries[0].rooms
    assert rooms is not None
    assert [room.on_map for room in rooms] == [True, False]

    show_map(world.setup, 0, None)
    await world.update()
    rooms = world.view.entries[0].rooms
    assert rooms is not None
    assert [room.on_map for room in rooms] == [None, None]


@pytest.mark.parametrize(
    "values",
    [
        ACTIVE,
        ACTIVE | {"state": manager_module.RoborockStateCode.paused},
        IDLE | {"in_cleaning": ACTIVE["in_cleaning"]},
    ],
    ids=["runs", "paused", "open on the dock"],
)
async def test_no_next_clean_during_a_clean(
    world: World, values: dict[str, Any]
) -> None:
    world.has(on(), on(timer_id=SECOND, cron="43 17 * * 1-5"))
    await world.read()
    before = world.view
    assert before.next is not None
    assert before.uncounted == 1

    await world.update(1, **values)

    assert world.view == replace(before, next=None, uncounted=0)
    await world.update(1, **IDLE)
    assert world.view == before


@pytest.mark.parametrize("path", ["watched", "prepares", "fails"])
async def test_a_start_of_ours_hides_the_next_clean_at_once(
    world: World, monkeypatch: pytest.MonkeyPatch, path: str
) -> None:
    """In the push of the blocked settings, not only at core's next update."""

    def broken(_now: float) -> bool:
        raise ZeroDivisionError

    world.robot.facts = CARPETS
    await world.update()
    await world.read()
    if path != "watched":  # core showed the preparation while the command went
        state = manager_module.RoborockStateCode.attaching_the_mop
        await world.update(1, **(IDLE | {"state": state}))
    if path == "fails":
        monkeypatch.setattr(world.manager, "_follow_clean", broken)
    pushed: list[Any] = []
    world.manager.add_live_listener(
        lambda live, _events: pushed.append(
            live_payload(live, photos_tab=False, locked=(), can_reset_rooms=True)
        )
    )
    assert world.view.next == NextClean(FIRST, RUN, 0)
    await world.hold("live")  # the read that a clean begins pushes its steps itself

    world.manager.note_start()

    assert len(pushed) == 1
    assert pushed[0]["schedules"]["next"] is None
    assert "task_running" in json.dumps(as_json(pushed[0]["device_settings"]))
    world.let_go()
    await world.setup.settle()


async def test_what_is_not_counted(world: World) -> None:
    ids = iter(str(1766570000001 + number) for number in range(9))
    sooner = "0 17 * * 1"
    world.has(
        on(timer_id=next(ids)),
        # Never the next clean, nor one that may start unseen.
        on(sooner, next(ids), method="start_patrol"),
        on(sooner, next(ids), status="off"),
        on(sooner, next(ids), status="disable"),
        on("0 17 1-5 * *", next(ids), status="off"),
        # A date we can read, only not when it comes.
        on("0 17 1 3 *", next(ids)),
        # These may start before the one that is shown.
        on("0 17 * * 1-5", next(ids)),
        on(sooner, next(ids), method="start_something"),
        UnreadTimer(next(ids)),
    )

    await world.read()

    assert world.view.next == NextClean(FIRST, RUN, 0)
    assert world.view.uncounted == 3
    unread = world.view.entries[-1]
    assert (unread.state, unread.kind, unread.edit) == (None, "other", "none")
    assert [e.kind for e in world.view.entries].count("patrol") == 1


async def test_the_day_is_the_one_of_the_vacuum(world: World) -> None:
    """In Tokyo it is 23:50 on Monday, in Warsaw still the afternoon."""
    world.robot.zone = "Asia/Tokyo"
    world.has(on("10 0 * * 2"))
    world.utc = datetime(2026, 12, 7, 14, 50, tzinfo=UTC)

    await world.read()

    assert world.view.next == NextClean(FIRST, datetime(2026, 12, 8, 0, 10), 1)
    assert (world.view.zone, world.view.zone_differs) == ("Asia/Tokyo", True)
    sent = live_payload(
        world.manager.live, photos_tab=False, locked=(), can_reset_rooms=True
    )["schedules"]
    assert (sent["zone"], sent["zone_differs"]) == ("Asia/Tokyo", True)

    await world.update(600)
    assert world.view.next == NextClean(FIRST, datetime(2026, 12, 8, 0, 10), 0)


async def test_a_zone_without_an_answer_is_asked_once_more(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    world.robot.errors["zone"] = [RobotTimeout("no answer")]

    assert await world.read() == ["zone", *READS]

    assert world.view.next == NextClean(FIRST, RUN, 0)
    line = LINE.format("the zone without an answer, asked again")
    assert caplog.messages.count(line) == 1


@pytest.mark.parametrize(
    ("errors", "zone", "sent"),
    [
        ([RobotTimeout("no answer")] * 2, "Europe/Warsaw", 2),
        ([ValueError("no time zone")], "Europe/Warsaw", 1),
        ([], "Quokka/Land", 1),
    ],
    ids=["silent twice", "unreadable", "no such zone"],
)
async def test_a_zone_that_is_not_known(
    world: World, errors: list[Exception | None], zone: str, sent: int
) -> None:
    world.robot.errors["zone"] = list(errors)
    world.robot.zone = zone
    world.has(on(), on("0 17 * * 1-5", SECOND))

    assert await world.read() == [*["zone"] * sent, *READS[1:]]

    assert status(world) == "ready"
    assert (world.view.next, world.view.uncounted, world.view.zone) == (None, 0, None)
    assert not world.view.zone_differs
    assert len(world.view.entries) == 2
    # Still asked anew once it is old.
    await world.update(6 * 3600)
    assert status(world) == "unasked"


async def test_another_zone_forgets_what_passed(world: World) -> None:
    world.has(on("43 17 * * 0,1,2,3,4,5,6"))
    world.robot.zone = "Asia/Tokyo"
    world.utc = datetime(2026, 12, 7, 8, 42, tzinfo=UTC)  # 17:42 there
    await world.read()
    await world.update(60)
    assert status(world) == "unasked"

    # Now it is 9:43 for the vacuum: the clean of today is still to come.
    world.robot.zone = "Europe/Warsaw"
    await world.read()

    assert world.view.next == NextClean(FIRST, RUN, 0)


async def test_the_example_of_the_live_payload_is_what_the_integration_sends(
    world: World,
) -> None:
    """One schedule of each kind that the card tells apart, and one not read."""
    example = json.loads((FIXTURES / "live_schedules.json").read_text())
    ids = iter(str(1766570000001 + number) for number in range(12))
    room = ROOM_PARAMS | {"segments": "16"}
    world.robot.map_names = {0: "Ground floor", 1: "Upstairs"}
    world.robot.names = {0: {16: "Kitchen", 17: "Living room"}, 1: {16: "Office"}}
    world.has(
        on(timer_id=next(ids), params=ROOM_PARAMS),
        on("0 9 * * 0,6", next(ids), params=CUSTOM),
        on("0 12 * * 3", next(ids), status="off", params=HOME | {"unknown": 1}),
        on("0 8 * * 6", next(ids), params=room | {"map_index": 1}),
        on("0 10 * * 2", next(ids), status="off", params=room | {"segments": "16,30"}),
        on("0 15 4 12 *", next(ids), status="off", params=HOME),
        on("0 20 * * 0,1,2,3,4,5,6", next(ids), method="start_patrol", params=None),
        on("0 22 * * 0", next(ids), status="off", method="start_something"),
        on("0 11 * * 1", next(ids), status="disable", params=ROOM_PARAMS),
        on("30 6 * * 1-5", next(ids), params=HOME),
        UnreadTimer(next(ids)),
    )
    await world.read()

    sent = live_payload(
        world.manager.live, photos_tab=False, locked=(), can_reset_rooms=True
    )

    assert as_json(sent) == as_json(example)
    entries = example["schedules"]["entries"]
    assert {entry["edit"] for entry in entries} == {"all", "time", "none"}
    assert {entry["state"] for entry in entries} == {"on", "off", "disable", None}


async def test_logs_hold_nothing_of_a_schedule(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    """Every line there is, among them those of what went wrong."""
    # The check that runs after every test here would find each of them.
    for secret in SECRETS:
        with pytest.raises(AssertionError):
            check_quiet([f"a line with {secret}"])
    world.robot.on_robot = None
    await world.read()
    world.goes_on(10)
    for kind in ("summary", "detail", "zone"):
        world.robot.errors[kind] = [ValueError(f"{FIRST} 17:43 Europe/Warsaw")]
        await world.read()
        await world.update(3600)
    lines = [m for m in caplog.messages if m.startswith("Schedules")]
    assert len(lines) > 12
    check_quiet(caplog.messages)


# On the simulated vacuum


TIMERS = [
    [FIRST, "on", [MONDAYS, ["start_clean", HOME]]],
    [SECOND, "off", ["0 9 * * 6", ["start_clean", HOME]]],
]
COMMANDS = ("app_get_init_status", "get_timezone", "get_timer_summary")


def asked(simulated: Simulated) -> list[str]:
    """What was asked of the schedules, each with its id."""
    return [
        " ".join([name, *params]) if name == "get_timer_detail" else name
        for name, params in simulated.vacuum.sent
        if name in (*COMMANDS, "get_timer_detail")
    ]


class TestSimulated:
    """Core's Roborock integration and ours on a robot with two schedules."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        return SimulatedVacuum().with_schedules(*TIMERS)

    @pytest.fixture(autouse=True)
    def only_ours(self, simulated: Simulated) -> None:
        simulated.vacuum.sent.clear()  # core reads the init status as it connects

    async def test_the_order_of_a_series(
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        freezer: FrozenDateTimeFactory,
    ) -> None:
        [manager] = async_get_managers(hass)
        details = [f"get_timer_detail {timer_id}" for timer_id in (FIRST, SECOND)]

        assert manager.async_read_schedules("schedule") == "ok"
        await hass.async_block_till_done(wait_background_tasks=True)

        assert asked(simulated) == [*COMMANDS, *details]
        view = manager.live.schedules
        assert view is not None
        assert (view.status, len(view.entries)) == ("ready", 2)
        # The clock stands at 20:30 in Warsaw on that Monday.
        assert view.next == NextClean(FIRST, RUN + WEEK, 7)

        simulated.vacuum.sent.clear()
        freezer.tick(timedelta(seconds=10))
        assert manager.async_read_schedules("schedule") == "ok"
        await hass.async_block_till_done(wait_background_tasks=True)
        assert asked(simulated) == [*COMMANDS[1:], *details]

    async def test_the_region_read_for_the_carpets_tells_it_too(
        self, hass: HomeAssistant, simulated: Simulated
    ) -> None:
        [manager] = async_get_managers(hass)
        await manager.source.async_read_device("robot_location")
        simulated.vacuum.sent.clear()

        manager.async_read_schedules("schedule")
        await hass.async_block_till_done(wait_background_tasks=True)

        assert asked(simulated)[:2] == [*COMMANDS[1:]]

    @pytest.mark.parametrize(("times", "expected"), [(1, "ready"), (2, "unread")])
    async def test_a_silent_detail(
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        freezer: FrozenDateTimeFactory,
        times: int,
        expected: str,
    ) -> None:
        [manager] = async_get_managers(hass)
        simulated.vacuum.timer_silent = {FIRST: times}

        manager.async_read_schedules("schedule")
        silent = f"get_timer_detail {FIRST}"
        # Each silent one is sent on both connections, one after the other.
        for sent in range(1, 2 * times + 1):
            await until(lambda count=sent: asked(simulated).count(silent) == count)  # type: ignore[misc]
            freezer.tick(timedelta(seconds=11))
            async_fire_time_changed(hass)
        await hass.async_block_till_done(wait_background_tasks=True)

        view = manager.live.schedules
        assert view is not None
        assert view.status == expected
        assert len(view.entries) == (2 if expected == "ready" else 0)
        assert asked(simulated).count(silent) == (3 if times == 1 else 4)
        later = asked(simulated).count(f"get_timer_detail {SECOND}")
        assert later == (1 if expected == "ready" else 0)

    @pytest.mark.parametrize("count", [20, 21])
    async def test_more_schedules_than_are_read(
        self, hass: HomeAssistant, simulated: Simulated, count: int
    ) -> None:
        [manager] = async_get_managers(hass)
        ids = [str(1766570000001 + number) for number in range(count)]
        simulated.vacuum.with_schedules(*([i, *TIMERS[0][1:]] for i in ids))

        manager.async_read_schedules("schedule")
        await hass.async_block_till_done(wait_background_tasks=True)

        view = manager.live.schedules
        assert view is not None
        assert (view.status, len(view.entries)) == (
            ("ready", 20) if count == 20 else ("unread", 0)
        )

    async def test_an_unreadable_summary(
        self, hass: HomeAssistant, simulated: Simulated
    ) -> None:
        [manager] = async_get_managers(hass)
        simulated.vacuum.custom_handlers["get_timer_summary"] = lambda _params: "ok"

        manager.async_read_schedules("schedule")
        await hass.async_block_till_done(wait_background_tasks=True)

        view = manager.live.schedules
        assert view is not None
        assert (view.status, view.entries) == ("unread", ())


async def test_a_robot_of_the_us_is_told_as_app(
    hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
) -> None:
    simulated.vacuum.sent.clear()
    [manager] = async_get_managers(hass)

    assert manager.async_read_schedules("now") == "ok"
    await hass.async_block_till_done(wait_background_tasks=True)

    assert asked(simulated) == ["app_get_init_status"]
    assert manager.live.schedules == ScheduleView(status="app")

    simulated.vacuum.sent.clear()
    freezer.tick(timedelta(minutes=10))
    assert manager.async_read_schedules("now") == "ok"
    await hass.config_entries.async_reload(simulated.entry.entry_id)
    await hass.async_block_till_done(wait_background_tasks=False)
    [manager] = async_get_managers(hass)
    assert manager.live.schedules == ScheduleView(status="unasked")
    assert manager.async_read_schedules("now") == "ok"
    await hass.async_block_till_done(wait_background_tasks=True)

    assert asked(simulated) == []
    assert manager.live.schedules == ScheduleView(status="app")
