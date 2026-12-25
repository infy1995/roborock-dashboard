"""The controls of a schedule that the vacuum keeps: save, turn on or off, delete.

On the simulated vacuum, over the real source and core's channel. The robot is read
right before each write and once or twice after it, and what it answers there decides,
never its answer to the write.
"""

from __future__ import annotations

import asyncio
import copy
import json
import logging
from collections.abc import AsyncIterator
from dataclasses import asdict, replace
from datetime import timedelta
from pathlib import Path
from typing import Any, NamedTuple

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import async_fire_time_changed
from roborock import RoborockStateCode

from custom_components.roborock_dashboard import const, control
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.live import LiveClean, ScheduleView
from custom_components.roborock_dashboard.manager import (
    VacuumManager,
    async_get_managers,
)
from custom_components.roborock_dashboard.parsing.room_settings import RoomValues
from custom_components.roborock_dashboard.parsing.schedules import schedule_version
from custom_components.roborock_dashboard.parsing.timers import (
    CleanTimer,
    parse_timer_detail,
)
from custom_components.roborock_dashboard.util import short_id
from custom_components.roborock_dashboard.websocket import schedules_payload
from tests.live_helpers import until
from tests.parsing import test_schedules as examples
from tests.sim.commands import WRITES
from tests.sim.core import Simulated
from tests.sim.house import BATHROOM, HALLWAY, KITCHEN
from tests.sim.vacuum import PARAM_ERROR, RobotError, SimulatedVacuum

PACKAGE = "custom_components.roborock_dashboard"
FIXTURES = Path(__file__).parents[1] / "fixtures" / "websocket"
# Of the settings in the examples the simulated vacuum has another water.
WATER = {"water_box_mode": 202}
HOME, ROOMS = examples.HOME | WATER, examples.ROOMS | WATER
NORMAL = replace(examples.NORMAL, water=202)
FIRST, SECOND, THIRD = "1766570000001", "1766570000002", "1766570000003"
MONDAYS = "43 17 * * 1"
# The clock stands at 20:30 in Warsaw, on 7 December.
TODAY, TOMORROW = "43 21 7 12 *", "43 17 8 12 *"
PATROL = [THIRD, "off", [MONDAYS, ["start_patrol"]]]
UNKNOWN_SHAPE = [THIRD, "on", [MONDAYS]]
SWITCH, DELETE, SAVE = "upd_timer", "del_timer", "set_timer"
DETAIL, SUMMARY, ZONE = "get_timer_detail", "get_timer_summary", "get_timezone"
OF_SCHEDULES = {DETAIL, SUMMARY, ZONE, SWITCH, DELETE, SAVE}

OK = ControlResult("ok")
TIMEOUT = ControlResult("timeout")
UNAVAILABLE = ControlResult("unavailable")
SILENT = "not read back"
UNCHANGED = "read back without the change"
AS_ASKED = "read back as asked"
# What no line of the log may hold: the ids, a time, a cron and the zone.
SECRETS = ("17665700000", "17:43", "43 17", "43 21", "2026-12", "segments", "Warsaw")


def refused(reason: Any) -> ControlResult:
    return ControlResult("refused", reason)


def of(timer_id: str, status: str = "off", cron: str = MONDAYS, **params: Any) -> Any:
    """A clean of the whole home, or with other parameters."""
    return [timer_id, status, [cron, ["start_clean", HOME | params]]]


def of_rooms(*rooms: int, on_map: int = 0, **params: Any) -> Any:
    segments = ",".join(map(str, rooms))
    place = {"segments": segments, "map_index": on_map}
    return of(THIRD, **(ROOMS | place | params))


def as_sent(params: dict[str, Any]) -> dict[str, Any]:
    """As we send them: the order is the robot's own, and this one has no sequence."""
    own = ("clean_order_mode", "seq_type")
    return {key: value for key, value in params.items() if key not in own}


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    """A robot with one schedule that is on, and one that is off."""
    return SimulatedVacuum().with_schedules(
        of(FIRST, "on"), of(SECOND, "off", "0 9 * * 6")
    )


class Robot:
    """The vacuum with its schedules read, the manager on it, and the log."""

    def __init__(
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        freezer: FrozenDateTimeFactory,
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        self.hass = hass
        self.simulated = simulated
        self.vacuum = simulated.vacuum
        self.freezer = freezer
        self.caplog = caplog

    @property
    def manager(self) -> VacuumManager:
        [manager] = async_get_managers(self.hass)
        return manager

    @property
    def view(self) -> ScheduleView:
        view = self.manager.live.schedules
        assert view is not None
        return view

    @property
    def timers(self) -> dict[str, list[Any]]:
        timers = self.vacuum.timers
        assert timers is not None
        return timers

    async def tick(self, seconds: float = 1) -> None:
        self.freezer.tick(timedelta(seconds=seconds))
        async_fire_time_changed(self.hass)
        for _ in range(20):
            await asyncio.sleep(0)

    async def read(self) -> None:
        """Have the list read, as the card does."""
        assert self.manager.async_read_schedules("schedule") == "ok"
        await self.hass.async_block_till_done(wait_background_tasks=True)
        assert self.view.status == "ready"

    async def read_again(self) -> None:
        self.freezer.tick(timedelta(seconds=10))
        await self.read()

    async def has(self, timer: list[Any]) -> None:
        """One more schedule, which the card shows too."""
        self.timers[timer[0]] = copy.deepcopy(timer)
        self.freezer.tick(timedelta(seconds=10))
        await self.read()

    def start(self, action: str, timer_id: Any, **data: Any) -> asyncio.Future[Any]:
        return asyncio.ensure_future(
            async_control(self.manager, action, {"schedule": timer_id, **data})
        )

    def switch(self, timer_id: Any, *, on: bool, **data: Any) -> asyncio.Future[Any]:
        """As the card does it, with the version it shows."""
        versions = {entry.id: entry.version for entry in self.view.entries}
        data = {"version": versions.get(timer_id, "")} | data
        return self.start("switch_schedule", timer_id, on=on, **data)

    def delete(self, timer_id: Any) -> asyncio.Future[Any]:
        return self.start("delete_schedule", timer_id)

    def version(self, timer_id: str) -> str | None:
        """That of the entry shown; ``None``, as for a new one, without one."""
        versions = {entry.id: entry.version for entry in self.view.entries}
        return versions.get(timer_id)

    def request(
        self, timer_id: str, *, rooms: list[int] | None = None, **change: Any
    ) -> dict[str, Any]:
        """A save as the card sends it: on Mondays, of the whole home or of rooms."""
        grid = self.manager.map_rooms
        assert grid is not None
        place: dict[str, Any] = {"kind": "whole_home"}
        if rooms is not None:
            place = {
                "kind": "rooms",
                "map": change.pop("map", grid.map),
                "map_rooms_version": change.pop("map_rooms_version", grid.version),
                "segments": rooms,
            }
        return {
            "schedule": timer_id,
            "time": "17:43",
            **({} if "date" in change else {"days": [1]}),
            "place": place,
            "values": asdict(NORMAL),
        } | ({"version": self.version(timer_id)} | change)

    def save(self, timer_id: str, **change: Any) -> asyncio.Future[Any]:
        data = self.request(timer_id, **change)
        return asyncio.ensure_future(async_control(self.manager, "save_schedule", data))

    def parsed(self, timer_id: str) -> Any:
        """What the robot has of one, as it is read."""
        return parse_timer_detail(timer_id, [self.timers[timer_id]])

    async def refusal(self, answer: asyncio.Future[Any]) -> tuple[Any, list[str]]:
        """Why a save was refused, and the names of what the robot got for it."""
        result, got = await self.outcome(answer)
        assert result.code == "refused"
        return result.reason, [line.split(" ", 1)[0] for line in got]

    async def ends(self, answer: asyncio.Future[Any]) -> tuple[Any, list[str]]:
        """The answer, and what the robot got for it, each with its second."""
        before, at = len(self.vacuum.sent), 0
        got: list[str] = []

        def note() -> None:
            nonlocal before
            for name, params in self.vacuum.sent[before:]:
                if name in OF_SCHEDULES:
                    got.append(" ".join([str(at), name, *map(str, params)]))
            before = len(self.vacuum.sent)

        await self.tick(0)
        note()
        while not answer.done():
            assert at < 100, "no answer"
            at += 1
            await self.tick()
            note()
        return await answer, got

    async def outcome(self, answer: asyncio.Future[Any]) -> tuple[Any, list[str]]:
        """As ``ends``, without the seconds."""
        result, got = await self.ends(answer)
        return result, [line.split(" ", 1)[1] for line in got]

    def agrees(self) -> None:
        """What is shown is what the robot has, in its order."""
        has = [parse_timer_detail(i, [timer]) for i, timer in self.timers.items()]
        assert [entry.id for entry in self.view.entries] == list(self.timers)
        assert [entry.version for entry in self.view.entries] == [
            schedule_version(timer) if isinstance(timer, CleanTimer) else ""
            for timer in has
        ]

    def blocked(self, timer_id: str, *locked: str) -> str | None:
        """Why the card says that it cannot be turned on, with these groups locked."""
        sent = schedules_payload(self.view, locked=locked)
        assert sent is not None
        [found] = [e["blocked"] for e in sent["entries"] if e["id"] == timer_id]
        assert found is None or isinstance(found, str)
        return found

    def writes(self) -> list[Any]:
        return [item for item in self.vacuum.sent if item[0] in WRITES]

    def lines(self) -> list[str]:
        return [
            r.getMessage()
            for r in self.caplog.get_records("call")
            if r.name.startswith(PACKAGE)
        ]

    def told(self, text: str) -> int:
        return sum(text in line for line in self.lines())


@pytest.fixture
async def robot(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncIterator[Robot]:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)
    result = Robot(hass, simulated, freezer, caplog)
    await result.read()
    simulated.vacuum.sent.clear()
    yield result
    # After every test: no line of ours has anything of a schedule.
    assert [m for m in result.lines() if any(s in m for s in SECRETS)] == []


def detail(timer_id: str) -> str:
    return f"{DETAIL} {timer_id}"


# What goes to the robot


def test_the_rows() -> None:
    for action, command in (("switch_schedule", SWITCH), ("delete_schedule", DELETE)):
        rule = COMMANDS[action]
        assert rule.sends == {command}
        assert (rule.once, rule.waits, rule.cleaning) == (True, False, False)


@pytest.mark.parametrize("action", ["switch_schedule", "delete_schedule"])
async def test_nothing_is_built_without_its_own_read(robot: Robot, action: str) -> None:
    context = control._context(robot.manager)
    assert context.schedule is None

    with pytest.raises(control.NotRead):
        COMMANDS[action].build(context, {"schedule": FIRST, "on": False})


def test_the_real_numbers() -> None:
    assert (
        const.SCHEDULE_READ_BACK_SECONDS,
        const.SCHEDULE_READ_BACK_LATE_SECONDS,
        const.SCHEDULE_CONTROL_SECONDS,
        const.SCHEDULE_MARGIN_SECONDS,
    ) == (1, 5, 60, 120)


async def test_turned_off(robot: Robot) -> None:
    result, got = await robot.outcome(robot.switch(FIRST, on=False))

    assert result == OK
    assert got == [detail(FIRST), f"{SWITCH} {FIRST} off", detail(FIRST)]
    assert robot.writes() == [(SWITCH, [FIRST, "off"])]
    assert (robot.view.status, robot.view.next) == ("ready", None)
    robot.agrees()
    line = f"Control switch_schedule of {short_id(robot.manager.duid)}: ok ({AS_ASKED})"
    assert line in robot.lines()


async def test_turned_on(robot: Robot) -> None:
    result, got = await robot.outcome(robot.switch(SECOND, on=True))

    assert result == OK
    assert got == [detail(SECOND), f"{SWITCH} {SECOND} on", detail(SECOND)]
    assert robot.view.next is not None
    assert robot.view.next.id == SECOND
    robot.agrees()


@pytest.mark.parametrize("cron", [TODAY, TOMORROW])
async def test_one_that_runs_once_is_turned_on(robot: Robot, cron: str) -> None:
    await robot.has(of(THIRD, cron=cron))
    assert robot.blocked(THIRD) is None

    robot.vacuum.sent.clear()
    answer = robot.switch(THIRD, on=True)
    # The data of the zone is loaded in a thread, in real time.
    await until(robot.writes)
    result, _ = await robot.outcome(answer)

    assert result == OK
    names = [name for name, _ in robot.vacuum.sent if name in OF_SCHEDULES]
    assert names == [DETAIL, ZONE, *SWITCHED]
    assert robot.writes() == [(SWITCH, [THIRD, "on"])]
    robot.agrees()


@pytest.mark.parametrize("timer", [of(THIRD, "on", "43 17 7 12 *"), of_rooms(30)])
async def test_nothing_is_against_one_that_is_on(
    robot: Robot, timer: list[Any]
) -> None:
    await robot.has([THIRD, "on", timer[2]])
    assert robot.blocked(THIRD, "robot", "camera") is None


async def test_one_whose_time_passes_is_blocked_from_then_on(robot: Robot) -> None:
    """At core's next update, 2 minutes before its time."""
    await robot.has(of(THIRD, cron="35 20 7 12 *"))
    assert robot.blocked(THIRD) is None

    await robot.tick(200)
    await robot.simulated.coordinator.async_refresh()

    assert robot.blocked(THIRD) == "time_passed"


async def test_one_that_runs_once_is_turned_off_without_the_zone(robot: Robot) -> None:
    await robot.has(of(THIRD, "on", TODAY))

    result, got = await robot.outcome(robot.switch(THIRD, on=False))

    assert result == OK
    assert got == [detail(THIRD), f"{SWITCH} {THIRD} off", detail(THIRD)]


@pytest.mark.parametrize("timer", [of(THIRD), PATROL, UNKNOWN_SHAPE])
async def test_deleted(robot: Robot, timer: list[Any]) -> None:
    await robot.has(timer)

    result, got = await robot.outcome(robot.delete(THIRD))

    assert result == OK
    assert got == [detail(THIRD), f"{DELETE} {THIRD}", SUMMARY]
    assert list(robot.timers) == [FIRST, SECOND]
    robot.agrees()


async def test_what_is_so_already_sends_nothing(robot: Robot) -> None:
    await robot.has(of(THIRD, "disable"))
    assert await robot.outcome(robot.switch(FIRST, on=True)) == (OK, [detail(FIRST)])
    robot.timers[FIRST][1] = "off"
    for timer_id in (FIRST, SECOND, THIRD):
        found = await robot.outcome(robot.switch(timer_id, on=False))
        assert found == (OK, [detail(timer_id)])
    del robot.timers[SECOND]
    assert await robot.outcome(robot.delete(SECOND)) == (OK, [detail(SECOND)])

    assert robot.writes() == []
    # Of one that runs once the zone is not asked for either.
    await robot.has(of(THIRD, "on", TODAY))
    robot.vacuum.sent.clear()
    assert await robot.outcome(robot.switch(THIRD, on=True)) == (OK, [detail(THIRD)])

    assert robot.writes() == []
    # Also of what the app changed meanwhile, without a series of reads.
    assert robot.view.status == "ready"
    robot.agrees()


# The read-back


async def test_when_it_is_read_back(robot: Robot) -> None:
    robot.vacuum.timer_late = 1
    _, got = await robot.ends(robot.switch(FIRST, on=False))
    assert got == [
        f"0 {detail(FIRST)}",
        f"0 {SWITCH} {FIRST} off",
        f"1 {detail(FIRST)}",
        f"6 {detail(FIRST)}",
    ]

    # Without an answer the write is given up after 9 s, and the wait is the longer.
    robot.vacuum.timer_late = 0
    robot.vacuum.unanswered = {SWITCH}
    _, got = await robot.ends(robot.switch(FIRST, on=True))
    assert got == [
        f"0 {detail(FIRST)}",
        f"0 {SWITCH} {FIRST} on",
        f"14 {detail(FIRST)}",
    ]


async def test_a_change_that_shows_late(robot: Robot) -> None:
    robot.vacuum.timer_late = 1

    result, got = await robot.outcome(robot.switch(FIRST, on=False))

    assert result == OK
    assert got[2:] == [detail(FIRST)] * 2
    assert robot.view.status == "ready"
    robot.agrees()

    result, got = await robot.outcome(robot.delete(FIRST))
    assert result == OK
    assert got[2:] == [SUMMARY] * 2
    robot.agrees()


@pytest.mark.parametrize("deletes", [False, True])
async def test_a_change_that_shows_too_late(robot: Robot, deletes: bool) -> None:
    robot.vacuum.timer_late = 2

    answer = robot.delete(FIRST) if deletes else robot.switch(FIRST, on=False)
    result, _ = await robot.outcome(answer)

    assert result == TIMEOUT
    assert len(robot.writes()) == 1
    assert robot.told(f"timeout ({UNCHANGED})") == 1
    assert robot.told("asked anew at the next request: a change without an answer") == 1
    # It is still shown, and a client is to ask: at once, though the 10 s are not over.
    assert robot.view.status == "unasked"
    assert FIRST in [entry.id for entry in robot.view.entries]
    await robot.read()
    robot.agrees()


@pytest.mark.parametrize("deletes", [False, True])
async def test_a_write_without_an_answer(robot: Robot, deletes: bool) -> None:
    robot.vacuum.unanswered = {SWITCH, DELETE}

    answer = robot.delete(FIRST) if deletes else robot.switch(FIRST, on=False)
    result, got = await robot.outcome(answer)

    assert result == OK
    assert len(got) == 3
    assert len(robot.writes()) == 1
    assert robot.view.status == "ready"
    robot.agrees()


async def test_an_ok_alone_proves_nothing(robot: Robot) -> None:
    robot.vacuum.handle(SWITCH, lambda _params: ["ok"])

    result, got = await robot.outcome(robot.switch(FIRST, on=False))

    assert result == TIMEOUT
    assert got == [detail(FIRST), f"{SWITCH} {FIRST} off", *[detail(FIRST)] * 2]
    robot.agrees()


async def test_the_robots_refusal_counts_without_the_change(robot: Robot) -> None:
    def refuse(_params: Any) -> None:
        raise RobotError(PARAM_ERROR)

    robot.vacuum.handle(SWITCH, refuse)

    result, _ = await robot.outcome(robot.switch(FIRST, on=False))

    assert result == ControlResult("failed")
    assert robot.told(f"failed ({UNCHANGED})") == 1
    assert robot.view.status == "unasked"


async def test_not_read_back(robot: Robot) -> None:
    answer = robot.switch(FIRST, on=False)
    await robot.tick(0)
    robot.vacuum.unanswered = {DETAIL}

    result, got = await robot.outcome(answer)

    assert result == TIMEOUT
    # Each is given up after 9 s, before the library asks again.
    assert got == [detail(FIRST)] * 2
    assert robot.told(f"timeout ({SILENT})") == 1
    assert robot.told(": not read back: RobotTimeout") == 2
    assert robot.view.status == "unasked"


async def test_the_second_read_back_after_a_silent_one(robot: Robot) -> None:
    answer = robot.switch(FIRST, on=False)
    await robot.tick(0)
    robot.vacuum.timer_silent = {FIRST: 1}

    assert await robot.outcome(answer) == (OK, [detail(FIRST)] * 2)
    robot.agrees()


async def test_an_answer_stays_when_the_second_is_silent(robot: Robot) -> None:
    robot.vacuum.handle(SWITCH, lambda _params: ["ok"])
    answer = robot.switch(FIRST, on=False)
    await robot.tick(0)
    await robot.tick(1)
    robot.vacuum.timer_silent = {FIRST: 1}

    assert await robot.outcome(answer) == (TIMEOUT, [detail(FIRST)])
    assert robot.told(f"timeout ({UNCHANGED})") == 1


async def test_deleted_elsewhere_during_the_change(robot: Robot) -> None:
    def delete(_params: Any) -> list[str]:
        del robot.timers[FIRST]
        return ["ok"]

    robot.vacuum.handle(SWITCH, delete)

    result, _ = await robot.outcome(robot.switch(FIRST, on=False))

    assert result == TIMEOUT
    robot.agrees()


async def test_a_list_changed_elsewhere_is_seen_at_a_delete(robot: Robot) -> None:
    robot.timers[THIRD] = of(THIRD)

    result, _ = await robot.outcome(robot.delete(FIRST))

    assert result == OK
    assert robot.view.status == "unasked"
    assert robot.told("asked anew at the next request: another list than known") == 1


async def test_what_cannot_be_compared_is_not_read_again(robot: Robot) -> None:
    async def read() -> str:
        return "found"

    def settled(_found: str) -> bool:
        raise ZeroDivisionError

    answer = asyncio.ensure_future(
        control._async_read_until(
            robot.manager, read, settled, silent=False, end=float("inf")
        )
    )
    await robot.tick(0)
    await robot.tick(1)
    assert answer.done()
    assert await answer == "found"


# What was read before it


async def test_a_refusal_brings_the_new_entry(robot: Robot) -> None:
    robot.timers[SECOND][2][0] = "0 10 * * 6"
    old = robot.view.entries[1].version

    answer = await robot.outcome(robot.switch(SECOND, on=True))

    assert answer == (refused("settings_changed"), [detail(SECOND)])
    assert robot.view.entries[1].version != old
    robot.agrees()
    assert (await robot.outcome(robot.switch(SECOND, on=True)))[0] == OK


async def test_another_state_alone_is_another_version(robot: Robot) -> None:
    robot.timers[SECOND][1] = "on"
    answer = await robot.outcome(robot.switch(SECOND, on=True))
    assert answer == (refused("settings_changed"), [detail(SECOND)])
    robot.agrees()


async def test_gone_meanwhile(robot: Robot) -> None:
    for timer_id, on in ((FIRST, False), (SECOND, True)):
        answer = robot.switch(timer_id, on=on)
        del robot.timers[timer_id]
        result = refused("settings_changed"), [detail(timer_id)]
        assert await robot.outcome(answer) == result
        robot.agrees()
    assert robot.writes() == []


@pytest.mark.parametrize("listed", [True, False])
async def test_an_error_for_an_id_it_does_not_have(robot: Robot, listed: bool) -> None:
    robot.vacuum.timer_missing = "error"
    ids = [FIRST, SECOND]
    del robot.timers[FIRST]
    if listed:
        robot.vacuum.handle(SUMMARY, lambda _params: ids)

    result, got = await robot.outcome(robot.switch(FIRST, on=False))

    assert result == (UNAVAILABLE if listed else refused("settings_changed"))
    assert got[-1] == SUMMARY
    assert got.count(SUMMARY) == 1
    assert robot.writes() == []
    shown = [entry.id for entry in robot.view.entries]
    assert shown == (ids if listed else [SECOND])


async def test_deleted_from_a_robot_that_answers_an_error(robot: Robot) -> None:
    robot.vacuum.timer_missing = "error"
    del robot.timers[FIRST]
    assert (await robot.outcome(robot.delete(FIRST)))[0] == OK
    assert robot.writes() == []
    # The list read for it is the one we know, without this one: no doubt.
    assert robot.view.status == "ready"
    robot.agrees()


@pytest.mark.parametrize("deletes", [False, True])
@pytest.mark.parametrize("when", ["before", "during"])
async def test_the_list_read_after_an_error_is_compared(
    robot: Robot, deletes: bool, when: str
) -> None:
    """The app replaced the schedule by a new one, which nobody here knows."""

    def replaced(_params: Any = None) -> list[str]:
        del robot.timers[FIRST]
        robot.timers[THIRD] = of(THIRD, "on")
        return ["ok"]

    robot.vacuum.timer_missing = "error"
    robot.vacuum.handle(SWITCH, replaced)
    robot.vacuum.handle(DELETE, replaced)
    answer = robot.delete(FIRST) if deletes else robot.switch(FIRST, on=False)
    if when == "before":
        replaced()

    result, got = await robot.outcome(answer)

    gone = refused("settings_changed") if when == "before" else TIMEOUT
    assert result == (OK if deletes else gone)
    assert SUMMARY in got
    assert robot.view.status == "unasked"
    assert [entry.id for entry in robot.view.entries] == [SECOND]
    assert robot.told("asked anew at the next request: another list than known") >= 1


async def test_the_list_is_compared_also_when_it_has_the_schedule(robot: Robot) -> None:
    robot.vacuum.timer_missing = "error"
    del robot.timers[FIRST]
    robot.vacuum.handle(SUMMARY, lambda _params: [FIRST, SECOND, THIRD])

    result, _ = await robot.outcome(robot.switch(FIRST, on=False))

    assert result == UNAVAILABLE
    assert robot.view.status == "unasked"


@pytest.mark.parametrize("silent", [DETAIL, ZONE])
async def test_nothing_goes_without_an_answer(robot: Robot, silent: str) -> None:
    await robot.has(of(THIRD, cron=TODAY))
    robot.vacuum.unanswered = {silent}

    result, got = await robot.outcome(robot.switch(THIRD, on=True))

    assert result == UNAVAILABLE
    assert robot.told(": zone not read: RobotTimeout") == (silent == ZONE)
    assert got == [detail(THIRD), ZONE][: 1 if silent == DETAIL else 2]
    assert robot.writes() == []


async def test_core_lost_after_the_read(robot: Robot) -> None:
    answers = robot.vacuum.custom_handlers[DETAIL]

    def lose(params: Any) -> Any:
        robot.simulated.coordinator.last_update_success = False
        return answers(params)

    robot.vacuum.handle(DETAIL, lose)

    answer = await robot.outcome(robot.switch(FIRST, on=False))

    assert answer == (UNAVAILABLE, [detail(FIRST)])
    assert robot.writes() == []


# Refusals, with nothing written


@pytest.mark.parametrize(
    ("timer", "blocked", "reason", "check"),
    [
        (
            of_rooms(KITCHEN, 30),
            "rooms_gone",
            "not_offered",
            "a room is gone from the map",
        ),
        (
            of(THIRD, "disable"),
            "disable",
            "not_offered",
            "the robot does not accept it any more",
        ),
        (of(THIRD, cron="43 17 7 12 *"), "time_passed", "time_passed", None),
        (of(THIRD, cron="43 17 10 12 *"), "time_passed", "time_passed", None),
        (of(THIRD, cron="31 20 7 12 *"), "time_passed", "time_passed", None),
        (PATROL, "admins_only", "admins_only", "it starts no clean"),
        (
            [THIRD, "off", [MONDAYS, ["start_x"]]],
            "admins_only",
            "admins_only",
            "it starts no clean",
        ),
        # The reason of the schedule goes before that of the user.
        (
            [THIRD, "disable", PATROL[2]],
            "disable",
            "not_offered",
            "the robot does not accept it any more",
        ),
        (
            [THIRD, "off", ["43 17 7 12 *", PATROL[2][1]]],
            "time_passed",
            "time_passed",
            None,
        ),
        # Without a state it has no switch that could say why.
        (UNKNOWN_SHAPE, None, "not_offered", "not understood"),
    ],
)
async def test_what_is_not_turned_on(
    robot: Robot, timer: list[Any], blocked: str | None, reason: str, check: str | None
) -> None:
    """The card is told the reason for which the control refuses."""
    await robot.has(timer)
    assert robot.blocked(THIRD, "camera") == blocked

    result, _ = await robot.outcome(robot.switch(THIRD, on=True))

    assert result == refused(reason)
    assert robot.writes() == []
    assert robot.told(f"({reason}: {check})" if check else f"refused ({reason})") == 1


async def test_what_is_not_understood_is_not_turned_off(robot: Robot) -> None:
    await robot.has(UNKNOWN_SHAPE)
    answer = await robot.outcome(robot.switch(THIRD, on=False))
    assert answer == (refused("not_offered"), [detail(THIRD)])


@pytest.mark.parametrize(
    "timer",
    [
        of(THIRD, someday=1),
        of(THIRD, fan_power=999),
        of(THIRD, cron="43 17 * * 1-5"),
        of_rooms(30, on_map=1),
        of_rooms(KITCHEN, HALLWAY, BATHROOM),
    ],
)
async def test_what_is_turned_on(robot: Robot, timer: list[Any]) -> None:
    """Also what we cannot read in full, or edit."""
    await robot.has(timer)
    assert robot.blocked(THIRD, "camera") is None

    assert (await robot.outcome(robot.switch(THIRD, on=True)))[0] == OK
    assert robot.timers[THIRD][1] == "on"
    robot.agrees()


async def test_the_rooms_of_the_map_before_it_tell_nothing(
    robot: Robot, monkeypatch: pytest.MonkeyPatch
) -> None:
    await robot.has(of_rooms(30))
    rooms = robot.manager.map_rooms
    assert rooms is not None
    monkeypatch.setattr(robot.manager, "_map_rooms", replace(rooms, map=rooms.map + 1))

    assert (await robot.outcome(robot.switch(THIRD, on=True)))[0] == OK


async def test_a_patrol_by_who_may(robot: Robot) -> None:
    await robot.has(PATROL)
    assert robot.blocked(THIRD) is None

    answer = robot.switch(THIRD, on=True, may_turn_on_other=True)
    assert (await robot.outcome(answer))[0] == OK
    # Turning it off needs no such right.
    assert (await robot.outcome(robot.switch(THIRD, on=False)))[0] == OK
    assert robot.timers[THIRD][1] == "off"


async def test_a_once_in_a_zone_nobody_knows(robot: Robot) -> None:
    robot.vacuum.robot_zone = "Mars/Olympus"
    await robot.has(of(THIRD, cron=TODAY))
    assert robot.blocked(THIRD) == "zone_unknown"
    robot.vacuum.sent.clear()

    answer = await robot.outcome(robot.switch(THIRD, on=True))

    assert answer == (refused("not_offered"), [detail(THIRD), ZONE])
    assert robot.told("refused (not_offered: zone not known)") == 1


@pytest.mark.parametrize("state", [None, "updating", "device_offline"])
async def test_the_states_that_take_no_change(robot: Robot, state: str | None) -> None:
    status = robot.simulated.coordinator.properties_api.status
    status.state = None if state is None else RoborockStateCode[state]

    for change in ("switch_schedule", "delete_schedule"):
        answer = robot.start(change, FIRST, on=False)
        assert await robot.outcome(answer) == (refused("robot_busy"), [])


@pytest.mark.parametrize("state", ["cleaning", "error", "washing_the_mop"])
async def test_a_clean_holds_nothing_back(robot: Robot, state: str) -> None:
    status = robot.simulated.coordinator.properties_api.status
    status.state = RoborockStateCode[state]
    # What became of it since the user saw it does not matter for turning it off.
    robot.timers[FIRST][2][0] = "0 10 * * 6"

    assert (await robot.outcome(robot.switch(FIRST, on=False)))[0] == OK
    robot.agrees()


@pytest.mark.parametrize("on_robot", [None, False])
async def test_only_where_the_robot_keeps_them(
    robot: Robot, monkeypatch: pytest.MonkeyPatch, on_robot: bool | None
) -> None:
    monkeypatch.setattr(robot.manager.source, "schedules_on_robot", lambda: on_robot)
    for change in ("switch_schedule", "delete_schedule"):
        answer = robot.start(change, FIRST, on=False)
        assert await robot.outcome(answer) == (refused("not_offered"), [])


async def test_only_with_a_list(robot: Robot, monkeypatch: pytest.MonkeyPatch) -> None:
    source = robot.manager.source
    features = replace(source.features(), is_support_fetch_timer_summary=False)
    monkeypatch.setattr(source, "features", lambda: features)
    answer = robot.start("delete_schedule", FIRST)
    assert await robot.outcome(answer) == (refused("not_offered"), [])


@pytest.mark.parametrize("timer_id", ["", "1" * 65, 17, None])
async def test_no_id(robot: Robot, timer_id: Any) -> None:
    for change in ("switch_schedule", "delete_schedule"):
        answer = robot.start(change, timer_id, on=False)
        assert await robot.outcome(answer) == (refused("not_offered"), [])


class TestOfTheUs:
    """A robot whose schedules are kept elsewhere."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        return SimulatedVacuum()

    @pytest.mark.parametrize("asked", [False, True])
    async def test_nothing_is_read_or_written(
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        monkeypatch: pytest.MonkeyPatch,
        asked: bool,
    ) -> None:
        monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)
        [manager] = async_get_managers(hass)
        if asked:
            manager.async_read_schedules("schedule")
            await hass.async_block_till_done(wait_background_tasks=True)
        simulated.vacuum.sent.clear()

        for action in ("switch_schedule", "delete_schedule"):
            data = {"schedule": FIRST, "on": False, "version": ""}
            assert await async_control(manager, action, data) == refused("not_offered")
        assert simulated.vacuum.sent == []


def test_the_examples_of_the_reasons() -> None:
    commands = json.loads((FIXTURES / "commands.json").read_text(encoding="utf-8"))
    examples = commands["answers"]["control"]["schedule"]
    assert list(examples) == ["settings_changed", "time_passed", "admins_only"]
    for reason, example in examples.items():
        assert refused(reason).payload() == example


# What happens meanwhile


async def written(robot: Robot, answer: asyncio.Future[Any]) -> None:
    """Until the write went; its read-back waits then."""
    await robot.tick(0)
    assert len(robot.writes()) == 1
    assert not answer.done()


async def test_a_pause_is_not_held_up(robot: Robot) -> None:
    robot.vacuum.handle("app_pause", lambda _params: ["ok"])
    answer = robot.switch(FIRST, on=False)
    await written(robot, answer)

    pause = {"entity_id": robot.simulated.vacuum_entity_id}
    await robot.hass.services.async_call("vacuum", "pause", pause, blocking=True)

    assert not answer.done()
    assert "app_pause" in [name for name, _ in robot.vacuum.sent]
    assert (await robot.ends(answer))[0] == OK


async def test_another_control_is_busy_meanwhile(robot: Robot) -> None:
    answer = robot.switch(FIRST, on=False)
    await written(robot, answer)
    assert await robot.delete(SECOND) == ControlResult("busy")
    assert (await robot.ends(answer))[0] == OK


@pytest.mark.parametrize("what", ["async_unload", "async_reload"])
async def test_a_stop_before_the_read_back(robot: Robot, what: str) -> None:
    answer = robot.switch(FIRST, on=False)
    await written(robot, answer)

    change = getattr(robot.hass.config_entries, what)
    assert await change(robot.simulated.entry.entry_id)

    assert await answer == TIMEOUT
    before = len(robot.vacuum.sent)
    await robot.tick(5)
    assert [n for n, _ in robot.vacuum.sent[before:] if n in OF_SCHEDULES] == []


@pytest.mark.parametrize(
    ("seconds", "reads", "told"), [(4, 0, SILENT), (6, 1, UNCHANGED)]
)
async def test_no_read_back_starts_after_the_end(
    robot: Robot, monkeypatch: pytest.MonkeyPatch, seconds: int, reads: int, told: str
) -> None:
    """The time that the read before the write took counts too."""
    monkeypatch.setattr(control, "SCHEDULE_CONTROL_SECONDS", seconds)
    robot.vacuum.handle(SWITCH, lambda _params: ["ok"])
    find, slow = robot.manager.async_find_timer, [3]

    async def slowly(timer_id: str, **end: Any) -> Any:
        if slow:
            await asyncio.sleep(slow.pop())
        return await find(timer_id, **end)

    monkeypatch.setattr(robot.manager, "async_find_timer", slowly)

    result, got = await robot.outcome(robot.switch(FIRST, on=False))

    assert result == TIMEOUT
    assert got == [detail(FIRST), f"{SWITCH} {FIRST} off", *[detail(FIRST)] * reads]
    assert robot.told(f"timeout ({told})") == 1


async def test_the_list_is_not_asked_after_the_end(
    robot: Robot, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An error answer that comes late in the read-back is the last of it."""

    def delete(_params: Any) -> list[str]:
        del robot.timers[FIRST]
        return ["ok"]

    monkeypatch.setattr(control, "SCHEDULE_CONTROL_SECONDS", 3)
    robot.vacuum.timer_missing = "error"
    robot.vacuum.handle(SWITCH, delete)
    source = robot.manager.source
    read, waits = source.async_timer, [3, 0]

    async def slowly(timer_id: str, *, once: bool = False) -> Any:
        await asyncio.sleep(waits.pop())
        return await read(timer_id, once=once)

    monkeypatch.setattr(source, "async_timer", slowly)

    result, got = await robot.outcome(robot.switch(FIRST, on=False))

    assert result == TIMEOUT
    # After an error the library asks the same once more, over the cloud.
    assert got == [detail(FIRST), f"{SWITCH} {FIRST} off", *[detail(FIRST)] * 2]
    assert robot.told(f"timeout ({SILENT})") == 1


# A schedule is saved


def by_name(got: list[str]) -> list[str]:
    return [line.split(" ", 1)[0] for line in got]


NEW = "1766570000009"
# Its requests: a new one, an edit, and the one that turns it off or on after a read.
NEW_SAVED = [SUMMARY, SAVE, DETAIL]
EDITED = [DETAIL, SAVE, DETAIL]
SWITCHED = [SWITCH, DETAIL]
ELSEWHERE, OTHER_SETTINGS = "time_or_place", "settings"
TURNED_OFF = "saved_differently (saved differently (time or place), turned off)"
NOT_TURNED_OFF = "saved_differently (saved differently (time or place), not turned off)"


def content(timer: list[Any]) -> tuple[Any, Any, Any, Any]:
    """When an entry on the robot runs, its rooms, its map, and whether it is on."""
    params = timer[2][1][1]
    return timer[2][0], params["segments"], params["map_index"], timer[1]


def saves(robot: Robot) -> int:
    return [name for name, _ in robot.writes()].count(SAVE)


async def test_nothing_is_saved_without_its_own_read(robot: Robot) -> None:
    context = control._context(robot.manager)
    with pytest.raises(control.NotRead):
        COMMANDS["save_schedule"].build(context, robot.request(NEW))


def test_the_row_of_the_save() -> None:
    rule = COMMANDS["save_schedule"]
    assert rule.sends == {SAVE, SWITCH}
    assert (rule.once, rule.waits, rule.cleaning) == (True, False, False)
    assert const.SCHEDULE_OFF_SECONDS == 25
    assert const.MAX_SCHEDULES == 10


# After a save nothing keeps the turning off of a wrong schedule from going


@pytest.mark.parametrize("unanswered", [False, True])
@pytest.mark.parametrize("late", [0, 1])
@pytest.mark.parametrize("edits", [False, True])
async def test_rooms_stored_as_the_whole_home_are_turned_off(
    robot: Robot, edits: bool, late: int, unanswered: bool
) -> None:
    robot.vacuum.timer_stores = "whole_home"
    robot.vacuum.timer_late = late
    robot.vacuum.unanswered = {SAVE} if unanswered else set()
    timer_id = FIRST if edits else NEW

    result, got = await robot.outcome(robot.save(timer_id, rooms=[KITCHEN, HALLWAY]))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    begin = EDITED if edits else NEW_SAVED
    # What comes late is seen by the second read, also after the turning off.
    more = [DETAIL] * late
    assert by_name(got) == [*begin, *more, *SWITCHED, *more]
    assert f"{SWITCH} {timer_id} off" in got
    assert content(robot.timers[timer_id]) == (MONDAYS, "0", -1, "off")
    assert result.found == robot.parsed(timer_id)
    assert robot.told(TURNED_OFF) == 1
    assert robot.view.status == "ready"
    assert robot.manager.unsure_saves == {}
    robot.agrees()


@pytest.mark.parametrize("stores", ["as_sent", "whole_home", "other_water"])
@pytest.mark.parametrize("edits", [False, True])
async def test_the_list_tells_a_save_before_its_answer(
    robot: Robot, edits: bool, stores: Any
) -> None:
    """The card opens a saved clean at the answer, and closes one the list lacks."""
    robot.vacuum.timer_stores = stores
    timer_id = FIRST if edits else NEW
    pushed: list[dict[str, tuple[str, str | None]]] = []

    def hear(live: LiveClean, _events: object) -> None:
        assert live.schedules is not None
        entries = live.schedules.entries
        pushed.append({entry.id: (entry.version, entry.state) for entry in entries})

    robot.manager.add_live_listener(hear)

    async def save() -> tuple[Any, Any]:
        data = robot.request(timer_id, rooms=[KITCHEN], days=[2])
        result = await async_control(robot.manager, "save_schedule", data)
        return result, pushed[-1].get(timer_id) if pushed else None

    (result, shown), _ = await robot.outcome(asyncio.ensure_future(save()))

    expected = "ok" if stores == "as_sent" else "saved_differently"
    assert result.code == expected
    entry = robot.manager.schedule_entry(result.found)
    assert entry is not None
    assert shown == (entry.version, entry.state)
    assert entry.state == ("off" if stores == "whole_home" else "on")


async def test_it_is_turned_off_also_after_the_end(
    robot: Robot, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(control, "SCHEDULE_CONTROL_SECONDS", 3)
    robot.vacuum.timer_stores = "whole_home"
    source = robot.manager.source
    read, waits = source.async_timer, [0, 5]

    async def slowly(timer_id: str, *, once: bool = False) -> Any:
        await asyncio.sleep(waits.pop())
        return await read(timer_id, once=once)

    monkeypatch.setattr(source, "async_timer", slowly)

    result, got = await robot.ends(robot.save(NEW, rooms=[KITCHEN]))

    assert result.code == "saved_differently"
    assert [(int(line.split()[0]), line.split()[1]) for line in got] == [
        (0, SUMMARY),
        (0, SAVE),
        # Asked for in time, and answered 3 s after the end.
        (6, DETAIL),
        (6, SWITCH),
        (7, DETAIL),
    ]
    assert robot.timers[NEW][1] == "off"
    assert robot.told(TURNED_OFF) == 1


async def test_after_the_end_nothing_else_goes(
    robot: Robot, monkeypatch: pytest.MonkeyPatch
) -> None:
    """One that is stored as asked, but off, stays so."""
    monkeypatch.setattr(control, "SCHEDULE_CONTROL_SECONDS", 3)
    robot.vacuum.timer_edit_turns_on = False
    source = robot.manager.source
    read, waits = source.async_timer, [5, 0]

    async def slowly(timer_id: str, *, once: bool = False) -> Any:
        await asyncio.sleep(waits.pop())
        return await read(timer_id, once=once)

    monkeypatch.setattr(source, "async_timer", slowly)

    result, got = await robot.outcome(robot.save(SECOND))

    assert result.code == "ok"
    assert by_name(got) == EDITED
    assert result.found == robot.parsed(SECOND)
    assert robot.timers[SECOND][1] == "off"
    assert robot.told("ok (saved but off, not turned on)") == 1


@pytest.mark.parametrize("stores", ["whole_home", "as_sent"])
async def test_what_cannot_be_compared_is_turned_off(
    robot: Robot, monkeypatch: pytest.MonkeyPatch, stores: Any
) -> None:
    def broken(*_: object) -> None:
        raise ZeroDivisionError

    monkeypatch.setattr(control, "made_of", broken)
    robot.vacuum.timer_stores = stores

    result, got = await robot.outcome(robot.save(NEW, rooms=[KITCHEN]))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert by_name(got) == [*NEW_SAVED, *SWITCHED]
    assert robot.timers[NEW][1] == "off"


async def test_a_note_that_fails_comes_after_the_turning_off(
    robot: Robot, monkeypatch: pytest.MonkeyPatch
) -> None:
    robot.vacuum.timer_stores = "whole_home"
    answer = robot.save(NEW, rooms=[KITCHEN])
    await robot.tick(0)
    monkeypatch.delattr(VacuumManager, "note_timer")

    result, got = await robot.outcome(answer)

    assert by_name(got) == [DETAIL, *SWITCHED]
    assert robot.timers[NEW][1] == "off"
    assert result.code == "timeout"
    assert result.found == robot.parsed(NEW)


async def test_an_entry_in_an_unknown_shape_is_turned_off(robot: Robot) -> None:
    def store(_params: Any) -> list[str]:
        robot.timers[NEW] = [NEW, "on", [MONDAYS]]
        return ["ok"]

    robot.vacuum.handle(SAVE, store)

    result, got = await robot.outcome(robot.save(NEW))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert by_name(got) == [*NEW_SAVED, *SWITCHED, DETAIL]
    # Whether it is off now, nobody can tell.
    assert robot.told(NOT_TURNED_OFF) == 1
    assert robot.timers[NEW][1] == "off"
    assert robot.view.status == "unasked"
    assert list(robot.manager.unsure_saves) == [NEW]


@pytest.mark.parametrize("answers", [False, True])
async def test_a_turning_off_that_does_nothing(robot: Robot, answers: bool) -> None:
    robot.vacuum.timer_stores = "whole_home"
    robot.vacuum.handle(SWITCH, lambda _params: ["ok"])
    robot.vacuum.unanswered = set() if answers else {SWITCH}

    result, got = await robot.outcome(robot.save(NEW, rooms=[KITCHEN]))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert by_name(got).count(SWITCH) == 1
    assert robot.told(NOT_TURNED_OFF) == 1
    assert robot.view.entries[-1].state == "on"
    assert robot.view.status == "unasked"
    # The next save of it tries again.
    assert list(robot.manager.unsure_saves) == [NEW]


async def test_deleted_elsewhere_while_it_is_turned_off(robot: Robot) -> None:
    def delete(_params: Any) -> list[str]:
        del robot.timers[NEW]
        return ["ok"]

    robot.vacuum.timer_stores = "whole_home"
    robot.vacuum.handle(SWITCH, delete)

    result, _ = await robot.outcome(robot.save(NEW, rooms=[KITCHEN]))

    assert (result.code, result.found) == ("saved_differently", "gone")
    assert robot.told(TURNED_OFF) == 1
    robot.agrees()


# The next save turns off what became of one that nothing confirmed


async def lost(robot: Robot, timer_id: str) -> None:
    """Rooms are saved; neither that nor a read after it is answered."""
    robot.vacuum.unanswered = {SAVE}
    answer = robot.save(timer_id, rooms=[KITCHEN])
    await robot.tick(0)
    robot.vacuum.unanswered = {SAVE, DETAIL}
    result, got = await robot.outcome(answer)
    assert result.code == "timeout"
    assert by_name(got) == [DETAIL] * 2
    assert robot.told(f"timeout ({SILENT})") == 1
    assert robot.view.status == "unasked"
    robot.vacuum.unanswered = set()


async def reload(robot: Robot) -> None:
    assert await robot.hass.config_entries.async_reload(robot.simulated.entry.entry_id)


def wrong(timer_id: str) -> list[Any]:
    """What the robot made of it: the whole home, without a word."""
    return of(timer_id, "on")


@pytest.mark.parametrize("between", ["", "read", "late", "reload"])
@pytest.mark.parametrize("edits", [False, True])
async def test_the_next_save_turns_a_stray_off(
    robot: Robot, edits: bool, between: str
) -> None:
    timer_id = SECOND if edits else NEW
    seen = robot.version(timer_id)
    robot.vacuum.timer_stores = "nothing" if between == "late" else "whole_home"
    await lost(robot, timer_id)
    if between == "reload":
        await reload(robot)
    if between:
        # A series reads it and writes nothing; one that comes late it does not find.
        await robot.read()
    if between == "late":
        robot.timers[timer_id] = wrong(timer_id)
    assert robot.timers[timer_id][1] == "on"
    assert saves(robot) == len(robot.writes()) == 1

    answer = robot.save(timer_id, rooms=[KITCHEN], version=seen)
    result, got = await robot.outcome(answer)

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    before = [DETAIL] if edits else [SUMMARY, DETAIL]
    assert by_name(got) == [*before, *SWITCHED]
    assert robot.timers[timer_id][1] == "off"
    assert result.found == robot.parsed(timer_id)
    told = "an earlier save was stored differently, turned off"
    assert robot.told(f"saved_differently ({told})") == 1
    assert robot.manager.unsure_saves == {}
    # Once: the same again now meets an entry like any other.
    answer = robot.save(timer_id, rooms=[KITCHEN], version=seen)
    assert (await robot.outcome(answer))[0].reason == "settings_changed"


async def test_a_stray_that_stays_on_is_tried_again(robot: Robot) -> None:
    robot.vacuum.timer_stores = "whole_home"
    await lost(robot, NEW)
    robot.vacuum.handle(SWITCH, lambda _params: ["ok"])

    for _ in range(2):
        result, _ = await robot.outcome(robot.save(NEW, rooms=[KITCHEN], version=None))
        assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
        assert robot.view.status == "unasked"

    told = "an earlier save was stored differently, not turned off"
    assert robot.told(f"saved_differently ({told})") == 2
    assert [name for name, _ in robot.writes()] == [SAVE, SWITCH, SWITCH]


async def test_an_edit_that_never_arrived_is_saved_again(robot: Robot) -> None:
    robot.vacuum.timer_stores = "nothing"
    await lost(robot, FIRST)
    await robot.read()
    assert list(robot.manager.unsure_saves) == [FIRST]
    robot.vacuum.timer_stores = "as_sent"

    result, got = await robot.outcome(robot.save(FIRST, rooms=[KITCHEN]))

    assert result.code == "ok"
    assert by_name(got) == EDITED
    assert robot.manager.unsure_saves == {}


async def test_what_the_user_changed_and_saw_is_not_turned_off(robot: Robot) -> None:
    """In the app, after a save without an answer; the request names that entry."""
    robot.vacuum.timer_stores = "nothing"
    await lost(robot, FIRST)
    robot.timers[FIRST] = of(FIRST, "on", "0 11 * * 6")
    await robot.read()
    assert list(robot.manager.unsure_saves) == [FIRST]
    robot.vacuum.timer_stores = "as_sent"

    result, got = await robot.outcome(robot.save(FIRST, rooms=[KITCHEN]))

    assert result.code == "ok"
    assert by_name(got) == EDITED


async def test_a_stray_that_is_off_is_no_stray(robot: Robot) -> None:
    robot.vacuum.timer_stores = "whole_home"
    await lost(robot, NEW)
    robot.timers[NEW][1] = "off"
    answer = robot.save(NEW, rooms=[KITCHEN])
    assert await robot.refusal(answer) == ("settings_changed", [SUMMARY, DETAIL])


@pytest.mark.parametrize("edits", [False, True])
async def test_one_stored_as_sent_is_no_stray(robot: Robot, edits: bool) -> None:
    """The next draft differs from the one that was sent."""
    timer_id = FIRST if edits else NEW
    seen = robot.version(timer_id)
    await lost(robot, timer_id)
    answer = robot.save(timer_id, rooms=[HALLWAY], version=seen)
    reads = [DETAIL] if edits else [SUMMARY, DETAIL]
    assert await robot.refusal(answer) == ("settings_changed", reads)
    assert robot.timers[timer_id][1] == "on"


async def test_one_that_is_as_the_new_draft_is_no_stray(robot: Robot) -> None:
    robot.vacuum.timer_stores = "whole_home"
    await lost(robot, NEW)
    result, got = await robot.outcome(robot.save(NEW))
    assert (result.code, result.found) == ("ok", robot.parsed(NEW))
    assert by_name(got) == [SUMMARY, DETAIL]
    assert robot.timers[NEW][1] == "on"


async def test_a_restart_forgets_it(robot: Robot) -> None:
    robot.vacuum.timer_stores = "whole_home"
    await lost(robot, NEW)
    robot.hass.data[manager_module.ROBOT_RUNS].clear()
    await reload(robot)
    await robot.read()

    answer = robot.save(NEW, rooms=[KITCHEN], version=None)

    assert await robot.refusal(answer) == ("settings_changed", [SUMMARY, DETAIL])
    assert robot.timers[NEW][1] == "on"


@pytest.mark.parametrize("reads", ["series", "control"])
@pytest.mark.parametrize(
    ("found", "forgotten"),
    [
        (of_rooms(KITCHEN), True),
        (of_rooms(KITCHEN, water_box_mode=200), True),
        (of(FIRST, "off", "0 11 * * 6"), True),
        (of(FIRST, "off"), False),
        (of(FIRST, "on"), False),
        (of(FIRST, "on", "0 11 * * 6"), False),
        ([FIRST, "on", [MONDAYS]], False),
        (None, False),
    ],
)
async def test_what_a_read_settles(
    robot: Robot, found: list[Any] | None, forgotten: bool, reads: str
) -> None:
    robot.vacuum.timer_stores = "nothing"
    await lost(robot, FIRST)
    if found is None:
        del robot.timers[FIRST]
    else:
        robot.timers[FIRST] = [FIRST, *found[1:]]

    if reads == "series":
        await robot.read()
    else:
        # Another version than the one named: it is read, and nothing goes.
        await robot.outcome(robot.switch(FIRST, on=True, version=""))

    assert len(robot.writes()) == 1
    assert robot.manager.unsure_saves.keys() == (set() if forgotten else {FIRST})


async def test_what_the_user_turned_on_is_wanted(robot: Robot) -> None:
    """The old entry, off, whose edit never arrived: on now, but not by that edit."""
    robot.vacuum.timer_stores = "nothing"
    seen = robot.version(SECOND)
    await lost(robot, SECOND)
    await robot.read()
    assert list(robot.manager.unsure_saves) == [SECOND]

    assert (await robot.outcome(robot.switch(SECOND, on=True)))[0] == OK

    assert robot.manager.unsure_saves == {}
    answer = robot.save(SECOND, rooms=[KITCHEN], version=seen)
    assert await robot.refusal(answer) == ("settings_changed", [DETAIL])
    assert robot.timers[SECOND][1] == "on"


async def test_a_deleted_one_is_forgotten(robot: Robot) -> None:
    robot.vacuum.timer_stores = "whole_home"
    await lost(robot, NEW)
    assert (await robot.outcome(robot.delete(NEW)))[0] == OK
    assert robot.manager.unsure_saves == {}


# What goes to the robot, and what became of it


@pytest.mark.parametrize("turns_on", [False, True])
async def test_a_new_one(robot: Robot, turns_on: bool) -> None:
    robot.vacuum.timer_edit_turns_on = turns_on

    result, got = await robot.outcome(robot.save(NEW, days=[5, 1], rooms=[16, 17]))

    assert (result.code, result.found) == ("ok", robot.parsed(NEW))
    assert by_name(got) == NEW_SAVED
    params = as_sent(ROOMS)
    assert robot.writes() == [
        (SAVE, [[NEW, ["43 17 * * 1,5", ["start_clean", params]]]])
    ]
    assert robot.timers[NEW][1] == "on"
    assert robot.told("save_schedule of") >= 1
    assert robot.told("ok (saved as asked)") == 1
    assert robot.view.status == "ready"
    robot.agrees()


@pytest.mark.parametrize("turns_on", [False, True])
async def test_an_edit(robot: Robot, turns_on: bool) -> None:
    robot.vacuum.timer_edit_turns_on = turns_on

    result, got = await robot.outcome(robot.save(SECOND))

    assert (result.code, result.found) == ("ok", robot.parsed(SECOND))
    assert by_name(got) == [*EDITED, *([] if turns_on else SWITCHED)]
    params = as_sent(HOME)
    assert robot.writes()[0] == (
        SAVE,
        [[SECOND, [MONDAYS, ["start_clean", params]]]],
    )
    assert robot.writes()[1:] == ([] if turns_on else [(SWITCH, [SECOND, "on"])])
    assert robot.timers[SECOND][1] == "on"
    told = "saved as asked" if turns_on else "saved but off, turned on"
    assert robot.told(f"ok ({told})") == 1
    assert robot.view.status == "ready"
    robot.agrees()


async def test_one_that_stays_off(robot: Robot) -> None:
    robot.vacuum.timer_edit_turns_on = False
    robot.vacuum.handle(SWITCH, lambda _params: ["ok"])

    result, got = await robot.outcome(robot.save(SECOND))

    assert (result.code, result.found) == ("ok", robot.parsed(SECOND))
    assert by_name(got) == [*EDITED, *SWITCHED, DETAIL]
    assert robot.told("ok (saved but off, not turned on)") == 1
    # It may still come on.
    assert robot.view.status == "unasked"


async def test_when_a_save_is_read_back(robot: Robot) -> None:
    robot.vacuum.unanswered = {SAVE}
    _, got = await robot.ends(robot.save(NEW))
    # Given up after 9 s; the wait after that is the longer one.
    assert [line.split(" ")[:2] for line in got] == [
        ["0", SUMMARY],
        ["0", SAVE],
        ["14", DETAIL],
    ]


async def test_the_old_entry_is_not_ours(robot: Robot) -> None:
    robot.vacuum.timer_late = 1
    answer = robot.save(FIRST, rooms=[KITCHEN])
    await robot.tick(0)
    robot.timers[FIRST][1] = "off"
    result, got = await robot.outcome(answer)
    assert (result.code, by_name(got)) == ("ok", [DETAIL] * 2)
    assert saves(robot) == len(robot.writes()) == 1


async def test_the_old_entry_turned_off_elsewhere_stays_off(robot: Robot) -> None:
    robot.vacuum.timer_stores = "nothing"
    answer = robot.save(FIRST, rooms=[KITCHEN])
    await robot.tick(0)
    robot.timers[FIRST][1] = "off"
    result, got = await robot.outcome(answer)
    assert (result.code, by_name(got)) == ("timeout", [DETAIL] * 2)
    assert len(robot.writes()) == 1
    assert robot.timers[FIRST][1] == "off"
    assert robot.told(f"timeout ({UNCHANGED})") == 1
    assert robot.view.status == "unasked"


async def test_the_old_content_that_came_on_is_turned_off(robot: Robot) -> None:
    def come_on(_params: Any) -> list[str]:
        robot.timers[SECOND][1] = "on"
        return ["ok"]

    robot.vacuum.handle(SAVE, come_on)

    result, got = await robot.outcome(robot.save(SECOND))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert by_name(got) == [*EDITED, DETAIL, *SWITCHED]
    assert robot.timers[SECOND][1] == "off"
    # Its old content, off: only the read of that tells that it is over.
    assert robot.manager.unsure_saves == {}


@pytest.mark.parametrize("was", ["on", "off"])
async def test_an_edit_of_the_settings_alone(robot: Robot, was: str) -> None:
    """At the time and place asked for, so nothing is turned off for them."""

    def come_on(_params: Any) -> list[str]:
        robot.timers[FIRST][1] = "on"
        return ["ok"]

    await robot.has(of(FIRST, was))
    robot.vacuum.handle(SAVE, come_on)

    values = asdict(NORMAL) | {"fan": 103}
    result, _ = await robot.outcome(robot.save(FIRST, values=values))

    # The entry of before that is as it was shows no save.
    unseen = ("timeout", None)
    expected = unseen if was == "on" else ("saved_differently", OTHER_SETTINGS)
    assert (result.code, result.differs) == expected
    assert len(robot.writes()) == 1


# An entry that has already what the request asks for


async def has_it(robot: Robot, status: str, *rooms: int) -> None:
    """One as the robot stores it, so that a save would leave the very same entry."""
    kept = of_rooms(*rooms) if rooms else of(FIRST)
    params = {k: v for k, v in as_sent(kept[2][1][1]).items() if k != "clean_mop"}
    content = [MONDAYS, ["start_clean", params | {"clean_order_mode": 0}]]
    await robot.has([FIRST, status, content])
    robot.vacuum.sent.clear()


async def remembered(robot: Robot) -> None:
    """An earlier edit of it got no answer, and never arrived."""
    robot.vacuum.timer_stores = "nothing"
    robot.vacuum.unanswered = {SAVE}
    answer = robot.save(FIRST, time="09:00")
    result, _ = await robot.outcome(answer)
    assert result.code == "timeout"
    assert list(robot.manager.unsure_saves) == [FIRST]
    robot.vacuum.unanswered = set()
    robot.vacuum.timer_stores = "as_sent"
    robot.vacuum.sent.clear()


async def test_one_that_is_so_already_and_on(robot: Robot) -> None:
    await has_it(robot, "on")
    await remembered(robot)

    result, got = await robot.outcome(robot.save(FIRST))

    assert (result.code, result.found) == ("ok", robot.parsed(FIRST))
    assert by_name(got) == [DETAIL]
    assert robot.manager.unsure_saves == {}


@pytest.mark.parametrize("silent", [False, True])
@pytest.mark.parametrize("late", [0, 1])
async def test_one_that_is_so_already_and_off_is_only_turned_on(
    robot: Robot, late: int, silent: bool
) -> None:
    """Whatever this robot makes of a save, none goes."""
    await has_it(robot, "off", KITCHEN)
    robot.vacuum.timer_stores = "whole_home"
    robot.vacuum.timer_late = late
    answer = robot.save(FIRST, rooms=[KITCHEN])
    await robot.tick(0)
    robot.vacuum.unanswered = {DETAIL} if silent else set()

    result, got = await robot.outcome(answer)

    assert robot.writes() == [(SWITCH, [FIRST, "on"])]
    assert by_name(got) == [DETAIL] * (2 if silent else 1 + late)
    assert result.code == ("timeout" if silent else "ok")
    assert robot.told(f"timeout ({SILENT})") == silent
    assert robot.told("ok (as asked already, turned on)") == (not silent)
    assert robot.view.status == ("unasked" if silent else "ready")
    assert robot.manager.unsure_saves == {}
    # The rooms are what it was asked for; the same save again changes nothing.
    robot.vacuum.unanswered = set()
    robot.vacuum.timer_late = 0
    await robot.read_again()
    result, _ = await robot.outcome(robot.save(FIRST, rooms=[KITCHEN]))
    assert result.code == "ok"
    assert robot.timers[FIRST][1] == "on"
    assert content(robot.timers[FIRST])[1] == str(KITCHEN)
    assert saves(robot) == 0


async def test_an_earlier_save_is_forgotten_once_it_is_on(robot: Robot) -> None:
    await has_it(robot, "off")
    await remembered(robot)
    robot.vacuum.handle(SWITCH, lambda _params: ["ok"])
    result, _ = await robot.outcome(robot.save(FIRST))
    assert result.code == "timeout"
    assert robot.told(f"timeout ({UNCHANGED})") == 2
    # Not confirmed, so not forgotten.
    assert list(robot.manager.unsure_saves) == [FIRST]

    robot.vacuum.handle(SWITCH, robot.vacuum._switch_timer)
    assert (await robot.outcome(robot.save(FIRST)))[0].code == "ok"
    assert robot.manager.unsure_saves == {}


def comes_on_as(
    robot: Robot, timer_id: str, content: list[Any] | None, *, stuck: bool = False
) -> None:
    """Turned on it has become another one, or none; ``stuck``: it stays on then."""

    def switch(params: Any) -> list[str]:
        if params[1] == "off":
            return ["ok"] if stuck else robot.vacuum._switch_timer(params)
        del robot.timers[timer_id]
        if content is not None:
            robot.timers[timer_id] = [timer_id, "on", copy.deepcopy(content)]
        return ["ok"]

    robot.vacuum.handle(SWITCH, switch)


# On at another time, in another place, and in a shape that nobody knows.
WRONG = pytest.mark.parametrize(
    "content",
    [of(FIRST, cron="0 11 * * 6")[2], of_rooms(KITCHEN)[2], [MONDAYS]],
    ids=["time", "place", "shape"],
)


async def test_one_that_is_gone_once_it_was_turned_on(robot: Robot) -> None:
    await has_it(robot, "off")
    comes_on_as(robot, FIRST, None)
    result, _ = await robot.outcome(robot.save(FIRST))
    assert (result.code, result.differs) == ("timeout", None)
    assert len(robot.writes()) == 1


@WRONG
@pytest.mark.parametrize("stuck", [False, True])
async def test_one_that_comes_on_as_another_is_turned_off(
    robot: Robot, stuck: bool, content: list[Any]
) -> None:
    await has_it(robot, "off")
    await remembered(robot)
    comes_on_as(robot, FIRST, content, stuck=stuck)

    result, _ = await robot.outcome(robot.save(FIRST))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert robot.writes() == [(SWITCH, [FIRST, "on"]), (SWITCH, [FIRST, "off"])]
    assert robot.timers[FIRST][1] == ("on" if stuck else "off")
    assert result.found == robot.parsed(FIRST)
    # Of one in a shape we do not know nobody can tell that it is off.
    sure = not stuck and len(content) == 2
    assert robot.told(TURNED_OFF if sure else NOT_TURNED_OFF) == 1
    assert list(robot.manager.unsure_saves) == ([] if sure else [FIRST])


async def test_a_refusal_to_turn_it_on(robot: Robot) -> None:
    def refuse(_params: Any) -> None:
        raise RobotError(PARAM_ERROR)

    await has_it(robot, "off")
    robot.vacuum.handle(SWITCH, refuse)
    result, _ = await robot.outcome(robot.save(FIRST))
    assert result.code == "failed"


@pytest.mark.parametrize("turns_on", [False, True])
async def test_one_the_robot_does_not_accept_is_saved_again(
    robot: Robot, turns_on: bool
) -> None:
    await has_it(robot, "disable")
    robot.vacuum.timer_edit_turns_on = turns_on

    result, got = await robot.outcome(robot.save(FIRST))

    assert result.code == "ok"
    # Exactly as before tells nothing yet, so it is read once more.
    assert by_name(got) == [*EDITED, *([] if turns_on else [DETAIL])]
    assert robot.timers[FIRST][1] == ("on" if turns_on else "disable")
    # Still so, the save may be on its way.
    unsure = [] if turns_on else [FIRST]
    assert list(robot.manager.unsure_saves) == unsure


async def test_a_wrong_one_in_place_of_the_same_that_comes_late(robot: Robot) -> None:
    await has_it(robot, "disable", KITCHEN)
    robot.vacuum.timer_stores = "whole_home"
    robot.vacuum.timer_late = 1

    result, got = await robot.outcome(robot.save(FIRST, rooms=[KITCHEN]))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert by_name(got) == [*EDITED, DETAIL, *SWITCHED, DETAIL]
    assert robot.timers[FIRST][1] == "off"


@pytest.mark.parametrize("same", [False, True])
async def test_what_was_read_before_the_save_settles_nothing(
    robot: Robot, same: bool
) -> None:
    await has_it(robot, "disable", KITCHEN)
    rooms = [KITCHEN] if same else [HALLWAY]
    seen = robot.version(FIRST)
    robot.vacuum.timer_stores = "whole_home"
    noted: list[Any] = []
    note = robot.manager.note_timer
    robot.manager.note_timer = (  # type: ignore[method-assign] - watched
        lambda timer_id, timer: noted.append(timer) or note(timer_id, timer)  # type: ignore[func-returns-value]
    )
    answer = robot.save(FIRST, rooms=rooms)
    await robot.tick(0)
    robot.vacuum.unanswered = {DETAIL}
    result, _ = await robot.outcome(answer)
    assert result.code == "timeout"
    assert len(noted) == 1  # by the read before
    assert list(robot.manager.unsure_saves) == [FIRST]

    robot.vacuum.unanswered = set()
    result, _ = await robot.outcome(robot.save(FIRST, rooms=rooms, version=seen))
    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert robot.timers[FIRST][1] == "off"


@pytest.mark.parametrize(
    ("change", "differs"),
    [
        ({"params": {"water_box_mode": 200}}, OTHER_SETTINGS),
        (None, None),
    ],
)
async def test_the_entry_is_judged_again_after_it_was_turned_on(
    robot: Robot, change: dict[str, Any] | None, differs: str | None
) -> None:
    def turn_on(_params: Any) -> list[str]:
        if change is None:
            del robot.timers[SECOND]
            return ["ok"]
        cron, [method, params] = robot.timers[SECOND][2]
        content = [cron, [method, params | change["params"]]]
        robot.timers[SECOND] = [SECOND, "on", content]
        return ["ok"]

    robot.vacuum.timer_edit_turns_on = False
    robot.vacuum.handle(SWITCH, turn_on)

    result, got = await robot.outcome(robot.save(SECOND))

    code = "timeout" if differs is None else "saved_differently"
    assert (result.code, result.differs) == (code, differs)
    assert by_name(got).count(SWITCH) == 1
    unsure = [] if differs == OTHER_SETTINGS else [SECOND]
    assert list(robot.manager.unsure_saves) == unsure


@WRONG
@pytest.mark.parametrize("stuck", [False, True])
async def test_a_saved_one_that_comes_on_as_another_is_turned_off(
    robot: Robot, stuck: bool, content: list[Any]
) -> None:
    """The most that a save sends: itself, one on, and one off as the last."""
    robot.vacuum.timer_edit_turns_on = False
    comes_on_as(robot, SECOND, content, stuck=stuck)

    result, _ = await robot.outcome(robot.save(SECOND))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert [name for name, _ in robot.writes()] == [SAVE, SWITCH, SWITCH]
    assert [params[1] for _, params in robot.writes()[1:]] == ["on", "off"]
    assert robot.timers[SECOND][1] == ("on" if stuck else "off")
    assert result.found == robot.parsed(SECOND)
    # Of one in a shape we do not know nobody can tell that it is off.
    sure = not stuck and len(content) == 2
    assert robot.told(TURNED_OFF if sure else NOT_TURNED_OFF) == 1
    assert list(robot.manager.unsure_saves) == ([] if sure else [SECOND])
    assert robot.view.status == ("ready" if sure else "unasked")


@pytest.mark.parametrize("stored", [False, True])
async def test_one_that_came_on_as_another_is_turned_off_after_the_end(
    robot: Robot, monkeypatch: pytest.MonkeyPatch, stored: bool
) -> None:
    """The last read that begins in time may end after it."""
    timer_id = SECOND if stored else FIRST
    if not stored:
        await has_it(robot, "off")
    robot.vacuum.timer_edit_turns_on = False
    comes_on_as(robot, timer_id, of(timer_id, cron="0 11 * * 6")[2])
    monkeypatch.setattr(control, "SCHEDULE_CONTROL_SECONDS", 3)
    source = robot.manager.source
    read = source.async_timer

    async def slow(asked: str, *, once: bool = False) -> Any:
        if robot.timers[timer_id][1] == "on":
            await asyncio.sleep(5)
        return await read(asked, once=once)

    monkeypatch.setattr(source, "async_timer", slow)

    result, _ = await robot.outcome(robot.save(timer_id))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert robot.timers[timer_id][1] == "off"
    assert robot.told(TURNED_OFF) == 1


# An entry that lacks what the robot may leave out: one pass, no sequence


class Lack(NamedTuple):
    key: str
    # Values that need the key, and its code with them.
    wanted: RoomValues
    stored: int


LACKING = pytest.mark.parametrize(
    "lack",
    [
        Lack("repeat", replace(examples.NORMAL, passes=2), 2),
        Lack("seq_type", replace(examples.NORMAL, mode="vac_then_mop"), 1),
    ],
    ids=["passes", "sequence"],
)


async def lacks(
    robot: Robot, monkeypatch: pytest.MonkeyPatch, key: str, status: str
) -> None:
    """FIRST without the key, on a robot with every setting in question."""
    source = robot.manager.source
    features = replace(source.features(), clean_modes=examples.SAROS_10R)
    monkeypatch.setattr(source, "features", lambda: features)
    params = examples.without(examples.HOME_FILLED_IN, key)
    await robot.has([FIRST, status, [MONDAYS, ["start_clean", params]]])
    assert robot.view.entries[0].edit == "all"
    robot.vacuum.sent.clear()


def param(robot: Robot, timer_id: str, key: str) -> Any:
    return robot.timers[timer_id][2][1][1].get(key)


@LACKING
@pytest.mark.parametrize("status", ["on", "off", "disable"])
async def test_a_change_of_what_the_entry_lacks_is_saved(
    robot: Robot,
    monkeypatch: pytest.MonkeyPatch,
    status: str,
    lack: Lack,
) -> None:
    await lacks(robot, monkeypatch, lack.key, status)
    result, _ = await robot.outcome(robot.save(FIRST, values=asdict(lack.wanted)))
    assert result.code == "ok"
    assert (param(robot, FIRST, lack.key), saves(robot)) == (lack.stored, 1)
    assert robot.timers[FIRST][1] == "on"
    assert robot.manager.unsure_saves == {}


@LACKING
@pytest.mark.parametrize("status", ["on", "off", "disable"])
async def test_a_lost_change_of_what_the_entry_lacks_is_told(
    robot: Robot,
    monkeypatch: pytest.MonkeyPatch,
    status: str,
    lack: Lack,
) -> None:
    await lacks(robot, monkeypatch, lack.key, status)
    robot.vacuum.timer_stores = "nothing"

    result, got = await robot.outcome(robot.save(FIRST, values=asdict(lack.wanted)))

    assert result.code == "timeout"
    assert by_name(got) == [*EDITED, DETAIL]
    assert robot.told(f"timeout ({UNCHANGED})") == 1
    assert robot.told("saved") == 0
    assert list(robot.manager.unsure_saves) == [FIRST]
    # Nor does a later read of the same entry end the doubt, whether on or not.
    robot.timers[FIRST][1] = "off" if status == "on" else "on"
    await robot.read_again()
    assert list(robot.manager.unsure_saves) == [FIRST]
    assert robot.view.status == "ready"


@LACKING
@pytest.mark.parametrize("status", ["on", "off", "disable"])
async def test_what_the_entry_lacks_is_so_already(
    robot: Robot,
    monkeypatch: pytest.MonkeyPatch,
    status: str,
    lack: Lack,
) -> None:
    """One pass and no sequence are what it does."""
    await lacks(robot, monkeypatch, lack.key, status)
    values = asdict(examples.NORMAL)
    result, _ = await robot.outcome(robot.save(FIRST, values=values))
    assert result.code == "ok"
    assert saves(robot) == (status == "disable")
    assert robot.timers[FIRST][1] == "on"


@LACKING
async def test_the_old_values_of_one_that_came_on_are_told(
    robot: Robot,
    monkeypatch: pytest.MonkeyPatch,
    lack: Lack,
) -> None:
    def turn_on(_params: Any) -> list[str]:
        robot.timers[FIRST][1] = "on"
        return ["ok"]

    await lacks(robot, monkeypatch, lack.key, "off")
    robot.vacuum.handle(SAVE, turn_on)
    result, _ = await robot.outcome(robot.save(FIRST, values=asdict(lack.wanted)))
    assert (result.code, result.differs) == ("saved_differently", OTHER_SETTINGS)
    assert by_name([f"{name} " for name, _ in robot.writes()]) == [SAVE]


@LACKING
@pytest.mark.parametrize("edits", [False, True])
async def test_a_robot_that_leaves_out_what_it_stored(
    robot: Robot,
    monkeypatch: pytest.MonkeyPatch,
    edits: bool,
    lack: Lack,
) -> None:
    """Of a save that arrived this is no difference."""

    def store(params: Any) -> list[str]:
        robot.vacuum._save_timer(params)
        del robot.timers[params[0][0]][2][1][1][lack.key]
        return ["ok"]

    await lacks(robot, monkeypatch, lack.key, "on")
    robot.vacuum.handle(SAVE, store)
    timer_id = FIRST if edits else NEW
    answer = robot.save(timer_id, time="09:00", values=asdict(lack.wanted))
    result, _ = await robot.outcome(answer)
    assert result.code == "ok"
    assert robot.manager.unsure_saves == {}


@LACKING
async def test_a_new_one_with_other_values_is_not_so_already(
    robot: Robot,
    monkeypatch: pytest.MonkeyPatch,
    lack: Lack,
) -> None:
    """Its first save was stored, but not told; the draft was changed since."""
    await lacks(robot, monkeypatch, lack.key, "on")
    robot.timers[NEW] = [NEW, *copy.deepcopy(robot.timers[FIRST][1:])]
    answer = robot.save(NEW, values=asdict(lack.wanted))
    assert await robot.refusal(answer) == ("settings_changed", [SUMMARY, DETAIL])
    # As it was saved it is there.
    answer = robot.save(NEW, version=None, values=asdict(examples.NORMAL))
    assert (await robot.outcome(answer))[0].code == "ok"
    assert robot.writes() == []


@LACKING
async def test_a_stray_that_lacks_what_is_asked_for_is_turned_off(
    robot: Robot,
    monkeypatch: pytest.MonkeyPatch,
    lack: Lack,
) -> None:
    """Rooms were stored as the whole home; now the whole home is wanted, otherwise."""
    await lacks(robot, monkeypatch, lack.key, "on")
    robot.vacuum.timer_stores = "whole_home"
    robot.vacuum.unanswered = {SAVE}
    values = asdict(examples.NORMAL)
    answer = robot.save(NEW, rooms=[KITCHEN], values=values)
    await robot.tick(0)
    robot.vacuum.unanswered = {SAVE, DETAIL}
    await robot.outcome(answer)
    robot.vacuum.unanswered = set()
    del robot.timers[NEW][2][1][1][lack.key]

    answer = robot.save(NEW, version=None, values=asdict(lack.wanted))
    result, _ = await robot.outcome(answer)

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert robot.timers[NEW][1] == "off"


@LACKING
async def test_values_that_changed_while_it_was_turned_on(
    robot: Robot,
    monkeypatch: pytest.MonkeyPatch,
    lack: Lack,
) -> None:
    def change(_params: Any) -> list[str]:
        robot.timers[FIRST][1] = "on"
        robot.timers[FIRST][2][1][1][lack.key] = lack.stored
        return ["ok"]

    await lacks(robot, monkeypatch, lack.key, "off")
    robot.vacuum.handle(SWITCH, change)
    values = asdict(examples.NORMAL)
    result, _ = await robot.outcome(robot.save(FIRST, values=values))
    assert (result.code, result.differs) == ("saved_differently", OTHER_SETTINGS)


@LACKING
async def test_values_that_are_gone_once_it_was_turned_on(
    robot: Robot,
    monkeypatch: pytest.MonkeyPatch,
    lack: Lack,
) -> None:
    def change(_params: Any) -> list[str]:
        robot.timers[FIRST][1] = "on"
        del robot.timers[FIRST][2][1][1][lack.key]
        return ["ok"]

    await lacks(robot, monkeypatch, lack.key, "off")
    robot.timers[FIRST][2][1][1][lack.key] = lack.stored
    await robot.read_again()
    robot.vacuum.handle(SWITCH, change)
    result, _ = await robot.outcome(robot.save(FIRST, values=asdict(lack.wanted)))
    assert (result.code, result.differs) == ("saved_differently", OTHER_SETTINGS)


async def test_one_that_comes_on_without_its_map_stays_on(robot: Robot) -> None:
    """A robot that never gives the map back: that is no other place."""

    def store(params: Any) -> list[str]:
        robot.vacuum._save_timer(params)
        del robot.timers[FIRST][2][1][1]["map_index"]
        return ["ok"]

    await has_it(robot, "disable", KITCHEN)
    del robot.timers[FIRST][2][1][1]["map_index"]
    await robot.read_again()
    robot.vacuum.handle(SAVE, store)

    result, _ = await robot.outcome(robot.save(FIRST, rooms=[KITCHEN]))

    assert (result.code, result.differs) == ("ok", None)
    assert [name for name, _ in robot.writes()] == [SAVE]
    assert robot.timers[FIRST][1] == "on"
    assert robot.manager.unsure_saves == {}


async def test_a_new_one_that_is_so_already_ends_the_doubt(robot: Robot) -> None:
    robot.vacuum.timer_stores = "whole_home"
    await lost(robot, NEW)
    assert list(robot.manager.unsure_saves) == [NEW]
    # The whole home is what the next draft wants.
    assert (await robot.outcome(robot.save(NEW)))[0].code == "ok"
    assert robot.manager.unsure_saves == {}


@pytest.mark.parametrize("late", [2, 3])
async def test_a_list_from_before_the_entry_showed_is_no_doubt(
    robot: Robot, late: int
) -> None:
    """The list has the id already, or not yet; the next read has the entry."""
    robot.vacuum.timer_missing = "error"
    robot.vacuum.timer_late = late

    result, got = await robot.outcome(robot.save(NEW))

    assert result.code == "ok"
    assert by_name(got).count(SUMMARY) == 2
    assert robot.told("another list than known") == 0
    assert robot.view.status == "ready"
    robot.agrees()


@pytest.mark.parametrize(
    ("stores", "code", "differs", "more", "status"),
    [
        ("other_time", "saved_differently", ELSEWHERE, SWITCHED, "off"),
        ("other_water", "saved_differently", OTHER_SETTINGS, [], "on"),
        ("disabled", "ok", None, [], "disable"),
    ],
)
async def test_what_the_robot_makes_of_it(  # noqa: PLR0913, PLR0917 - a table
    robot: Robot, stores: Any, code: str, differs: Any, more: list[str], status: str
) -> None:
    robot.vacuum.timer_stores = stores

    result, got = await robot.outcome(robot.save(NEW))

    assert (result.code, result.differs) == (code, differs)
    assert result.found == robot.parsed(NEW)
    assert by_name(got) == [*NEW_SAVED, *more]
    assert robot.timers[NEW][1] == status
    settings = "saved_differently (saved differently (settings))"
    assert robot.told(settings) == (differs == OTHER_SETTINGS)
    assert robot.view.status == "ready"
    robot.agrees()


async def test_another_time_that_does_not_run_is_left(robot: Robot) -> None:
    robot.vacuum.timer_edit_turns_on = False
    robot.vacuum.timer_stores = "other_time"
    result, got = await robot.outcome(robot.save(SECOND))
    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert by_name(got) == EDITED
    assert robot.told(NOT_TURNED_OFF) == 1
    assert robot.view.status == "ready"


@pytest.mark.parametrize("timer_id", [FIRST, NEW])
async def test_a_save_that_does_nothing(robot: Robot, timer_id: str) -> None:
    robot.vacuum.timer_stores = "nothing"
    result, got = await robot.outcome(robot.save(timer_id, rooms=[KITCHEN]))
    assert (result.code, result.differs) == ("timeout", None)
    assert by_name(got)[-3:] == [SAVE, DETAIL, DETAIL]
    assert result.found == (robot.parsed(FIRST) if timer_id == FIRST else "gone")
    assert robot.told(f"timeout ({UNCHANGED})") == 1
    assert robot.view.status == "unasked"


async def test_the_robots_refusal_of_a_save(robot: Robot) -> None:
    def refuse(_params: Any) -> None:
        raise RobotError(PARAM_ERROR)

    robot.vacuum.handle(SAVE, refuse)
    result, _ = await robot.outcome(robot.save(NEW))
    assert (result.code, result.found) == ("failed", "gone")


async def test_the_list_read_after_an_error_is_compared_at_a_save(robot: Robot) -> None:
    def store_another(_params: Any) -> list[str]:
        robot.timers[THIRD] = of(THIRD)
        return ["ok"]

    robot.vacuum.timer_missing = "error"
    robot.vacuum.handle(SAVE, store_another)

    result, got = await robot.outcome(robot.save(NEW))

    assert (result.code, result.found) == ("timeout", "gone")
    assert by_name(got).count(SUMMARY) == 3
    assert robot.told("asked anew at the next request: another list than known") == 1


# What is refused


async def test_turned_off_in_the_app_meanwhile(robot: Robot) -> None:
    robot.timers[FIRST][1] = "off"

    answer = robot.save(FIRST, rooms=[KITCHEN])

    assert await robot.refusal(answer) == ("settings_changed", [DETAIL])
    assert robot.writes() == []
    assert robot.timers[FIRST][1] == "off"
    robot.agrees()
    # With what is shown now it goes.
    again = await robot.outcome(robot.save(FIRST, rooms=[KITCHEN]))
    assert again[0].code == "ok"


async def test_an_edit_of_one_that_is_gone(robot: Robot) -> None:
    answer = robot.save(FIRST)
    del robot.timers[FIRST]
    assert await robot.refusal(answer) == ("settings_changed", [DETAIL])
    robot.agrees()


@pytest.mark.parametrize("restarted", [False, True])
@pytest.mark.parametrize("status", ["on", "off", "disable"])
async def test_the_same_new_one_twice(
    robot: Robot, status: str, restarted: bool
) -> None:
    """One that is there, but off, is turned on; it is never stored again."""
    await lost(robot, NEW)
    robot.timers[NEW][1] = status
    if restarted:
        robot.hass.data[manager_module.ROBOT_RUNS].clear()
        await reload(robot)
        await robot.read()

    answer = robot.save(NEW, rooms=[KITCHEN], version=None)
    result, got = await robot.outcome(answer)

    assert (result.code, result.found) == ("ok", robot.parsed(NEW))
    follows = SWITCHED if status == "off" else []
    assert by_name(got) == [SUMMARY, DETAIL, *follows]
    assert robot.writes()[1:] == ([(SWITCH, [NEW, "on"])] if follows else [])
    assert robot.timers[NEW][1] == ("disable" if status == "disable" else "on")
    assert saves(robot) == 1
    assert list(robot.timers) == [FIRST, SECOND, NEW]
    assert robot.manager.unsure_saves == {}


async def test_the_same_new_one_that_does_not_come_on(robot: Robot) -> None:
    robot.timers[NEW] = of(NEW, "off")
    robot.vacuum.handle(SWITCH, lambda _params: ["ok"])
    result, _ = await robot.outcome(robot.save(NEW))
    assert result.code == "timeout"
    assert robot.told(f"timeout ({UNCHANGED})") == 1
    assert robot.writes() == [(SWITCH, [NEW, "on"])]


@pytest.mark.parametrize("timer", [of(NEW, "on", "0 11 * * 6"), [NEW, "on", [MONDAYS]]])
async def test_an_id_that_is_taken(robot: Robot, timer: list[Any]) -> None:
    robot.timers[NEW] = copy.deepcopy(timer)
    answer = robot.save(NEW)
    assert await robot.refusal(answer) == ("settings_changed", [SUMMARY, DETAIL])
    assert robot.timers[NEW] == timer


async def test_a_new_one_with_more_in_it_is_not_turned_on(robot: Robot) -> None:
    """As asked, but off, and with a key we do not know: not ours to start."""
    robot.timers[NEW] = of(NEW, "off")
    robot.timers[NEW][2][1][1]["quokka"] = 1
    answer = robot.save(NEW)
    assert await robot.refusal(answer) == ("settings_changed", [SUMMARY, DETAIL])
    assert robot.timers[NEW][1] == "off"


async def test_a_new_one_that_goes_while_it_is_read(robot: Robot) -> None:
    """Listed, but gone as it is asked for: the id is free after all."""
    robot.vacuum.timer_missing = "error"
    lists = [[FIRST, SECOND], [FIRST, SECOND, NEW]]
    robot.vacuum.handle(SUMMARY, lambda _params: lists.pop())
    result, got = await robot.outcome(robot.save(NEW))
    assert result.code == "ok"
    assert by_name(got)[-2:] == [SAVE, DETAIL]
    # The later list counts, which is the one that is known.
    assert robot.view.status == "ready"
    assert robot.told("another list than known") == 0


def many(count: int, *others: list[Any]) -> dict[str, list[Any]]:
    timers = [of(str(1766570000100 + n)) for n in range(count)]
    return {timer[0]: timer for timer in (*timers, *others)}


@pytest.mark.parametrize(
    ("count", "others", "goes"), [(10, [], False), (9, [], True), (9, [PATROL], True)]
)
async def test_how_many_there_may_be(
    robot: Robot, count: int, others: list[Any], goes: bool
) -> None:
    robot.vacuum.timers = many(count, *others)
    robot.freezer.tick(timedelta(seconds=10))
    await robot.read()
    answer = robot.save(NEW)
    if goes:
        assert (await robot.outcome(answer))[0].code == "ok"
    else:
        assert await robot.refusal(answer) == ("too_many", [SUMMARY])
        timer_id = next(iter(robot.timers))
        edit = await robot.outcome(robot.save(timer_id, rooms=[KITCHEN]))
        assert (edit[0].code, saves(robot)) == ("ok", 1)


async def test_a_patrol_nobody_read_yet_counts(robot: Robot) -> None:
    robot.vacuum.timers = many(9, PATROL)
    assert await robot.refusal(robot.save(NEW)) == ("too_many", [SUMMARY])


ROOMS_LATER = {"map_rooms_version": "0" * 16}


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ({"days": [1, 1]}, "not_offered"),
        ({"days": []}, "not_offered"),
        ({"date": "2026-02-30"}, "not_offered"),
        ({"date": "2026-W50-2"}, "not_offered"),
        ({"date": "08.12.2026"}, "not_offered"),
        ({"date": "2026-12-08", "time": "24:00"}, "not_offered"),
        ({"time": "24:00"}, "not_offered"),
        ({"schedule": "17665700000090"}, "not_offered"),
        ({"schedule": "176657000000x"}, "not_offered"),
        ({"schedule": "176657000000\u0669"}, "not_offered"),
        ({"schedule": ""}, "not_offered"),
        ({"values": asdict(NORMAL) | {"fan": 999}}, "not_offered"),
        ({"rooms": []}, "not_offered"),
        ({"rooms": [KITCHEN, KITCHEN]}, "not_offered"),
        ({"rooms": [30]}, "not_offered"),
        ({"rooms": [KITCHEN], "map": 1}, "map_changed"),
        ({"rooms": [KITCHEN], **ROOMS_LATER}, "map_changed"),
    ],
)
async def test_what_is_refused_without_a_read(
    robot: Robot, change: dict[str, Any], reason: str
) -> None:
    data = {"timer_id": change.pop("schedule", NEW), "version": None} | change
    result, got = await robot.outcome(robot.save(**data))
    assert (result.reason, result.found, got) == (reason, None, [])


async def test_another_place_is_never_the_whole_home(robot: Robot) -> None:
    data = robot.request(NEW) | {"place": {"kind": "zones"}}
    answer = asyncio.ensure_future(async_control(robot.manager, "save_schedule", data))
    result, got = await robot.outcome(answer)
    assert (result.code, got) == ("refused", [])


@pytest.mark.parametrize(
    ("feature", "rooms"),
    [
        ("segment_clean_options", None),
        ("is_multi_map_segment_timer_supported", [KITCHEN]),
    ],
)
async def test_only_with_the_features(
    robot: Robot, monkeypatch: pytest.MonkeyPatch, feature: str, rooms: Any
) -> None:
    source = robot.manager.source
    features = replace(source.features(), **{feature: False})
    monkeypatch.setattr(source, "features", lambda: features)
    assert await robot.refusal(robot.save(NEW, rooms=rooms)) == ("not_offered", [])


@pytest.mark.parametrize(("keeps", "of_a_room"), [(True, False), (False, True)])
async def test_two_passes_go_by_the_setting_of_the_passes(
    robot: Robot, monkeypatch: pytest.MonkeyPatch, keeps: bool, of_a_room: bool
) -> None:
    """Not by the feature for the passes of a room."""
    source = robot.manager.source
    features = source.features()
    features = replace(
        features,
        clean_modes=replace(
            features.clean_modes, is_clean_count_setting_supported=keeps
        ),
        is_custom_clean_mode_count_supported=of_a_room,
    )
    monkeypatch.setattr(source, "features", lambda: features)
    twice = asdict(NORMAL) | {"passes": 2}

    result, _ = await robot.outcome(robot.save(NEW, values=twice))
    assert result.code == ("ok" if keeps else "refused")
    assert result.reason == (None if keeps else "not_offered")
    assert len(robot.writes()) == keeps
    if keeps:
        return

    # An entry that has them already keeps them.
    params = as_sent(HOME) | {"repeat": 2}
    await robot.has([FIRST, "on", [MONDAYS, ["start_clean", params]]])
    robot.vacuum.sent.clear()
    kept, _ = await robot.outcome(robot.save(FIRST, time="09:00", values=twice))
    assert kept.code == "ok"
    [(_, [[_, [_, [_, params]]]])] = robot.writes()
    assert params["repeat"] == 2
    robot.vacuum.sent.clear()
    more = robot.save(FIRST, time="10:00", values=twice | {"passes": 3})
    assert await robot.refusal(more) == ("not_offered", [])


async def test_the_whole_home_on_a_robot_whose_schedules_name_no_map(
    robot: Robot, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = robot.manager.source
    features = replace(source.features(), is_multi_map_segment_timer_supported=False)
    monkeypatch.setattr(source, "features", lambda: features)
    robot.vacuum.handle(SAVE, lambda _params: ["ok"])
    await robot.outcome(robot.save(NEW))
    [(_, [[_, [_, [_, params]]]])] = robot.writes()
    assert params["segments"] == "0"
    assert "map_index" not in params


@pytest.mark.parametrize(
    "timer",
    [
        of(FIRST, "on", someday=1),
        of(FIRST, "on", new_segments=[]),
        [FIRST, "on", PATROL[2]],
        [FIRST, "on", [MONDAYS]],
    ],
)
async def test_nothing_unknown_is_ever_overwritten(
    robot: Robot, timer: list[Any]
) -> None:
    await robot.has(timer)
    assert await robot.refusal(robot.save(FIRST)) == ("not_offered", [DETAIL])
    assert robot.writes() == []
    assert robot.timers[FIRST] == timer


async def test_custom_is_kept_and_only_its_time_changes(
    robot: Robot, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The simulated vacuum tells no route of the mode custom.
    source = robot.manager.source
    features = replace(source.features(), clean_modes=examples.SAROS_10R)
    monkeypatch.setattr(source, "features", lambda: features)
    custom = asdict(examples.CUSTOMIZED)
    codes = {
        "fan_power": custom["fan"],
        "water_box_mode": custom["water"],
        "mop_mode": custom["route"],
    }
    await robot.has(of(FIRST, "on", "0 9 * * 6", **codes))
    assert robot.view.entries[0].edit == "time"

    another = asdict(examples.NORMAL)
    for change in ({"values": another}, {"values": custom, "rooms": [KITCHEN]}):
        answer = robot.save(FIRST, **change)
        assert await robot.refusal(answer) == ("not_offered", [DETAIL])
    answer = robot.save(NEW, values=custom)
    assert await robot.refusal(answer) == ("not_offered", [SUMMARY])
    result, _ = await robot.outcome(robot.save(FIRST, values=custom))
    assert result.code == "ok"
    assert robot.timers[FIRST][2][0] == MONDAYS


async def test_custom_for_an_entry_that_has_it_not(robot: Robot) -> None:
    answer = robot.save(FIRST, values=asdict(examples.CUSTOMIZED))
    assert await robot.refusal(answer) == ("not_offered", [DETAIL])


@pytest.mark.parametrize("silent", [SUMMARY, DETAIL])
async def test_nothing_is_saved_without_an_answer(robot: Robot, silent: str) -> None:
    robot.vacuum.unanswered = {silent}
    timer_id = NEW if silent == SUMMARY else FIRST
    result, _ = await robot.outcome(robot.save(timer_id))
    assert (result.code, result.found) == ("unavailable", None)
    assert robot.writes() == []


# A save for one date, by the clock of the vacuum: 20:30 on 7 December

ON_TODAY, ON_TOMORROW = "2026-12-07", "2026-12-08"
ONCE: dict[str, Any] = {"date": ON_TOMORROW}
NEW_ONCE, EDITED_ONCE = [SUMMARY, ZONE, SAVE, DETAIL], [DETAIL, ZONE, SAVE, DETAIL]


@pytest.mark.parametrize("edits", [False, True])
@pytest.mark.parametrize(
    ("change", "cron"),
    [
        ({"date": ON_TODAY, "time": "21:43"}, TODAY),
        (ONCE, TOMORROW),
        # Not to the second: the clock goes on while the test waits.
        ({"date": ON_TODAY, "time": "20:33"}, "33 20 7 12 *"),
        ({"date": ON_TOMORROW, "time": "20:30"}, "30 20 8 12 *"),
        # Today it is less than two minutes away.
        ({"date": ON_TOMORROW, "time": "20:31"}, "31 20 8 12 *"),
    ],
)
async def test_a_once(
    robot: Robot, change: dict[str, Any], cron: str, edits: bool
) -> None:
    timer_id = SECOND if edits else NEW

    result, got = await robot.outcome(robot.save(timer_id, **change))

    assert (result.code, result.found) == ("ok", robot.parsed(timer_id))
    assert by_name(got) == (EDITED_ONCE if edits else NEW_ONCE)
    assert robot.writes() == [
        (SAVE, [[timer_id, [cron, ["start_clean", as_sent(HOME)]]]])
    ]
    assert robot.timers[timer_id][1] == "on"
    robot.agrees()


async def test_a_once_on_christmas_day(robot: Robot) -> None:
    robot.freezer.move_to("2026-12-24T19:30:00+00:00")
    result, _ = await robot.outcome(
        robot.save(NEW, date="2026-12-25", time="17:30", rooms=[KITCHEN])
    )
    assert result.code == "ok"
    assert robot.timers[NEW][2][0] == "30 17 25 12 *"


async def test_a_once_saved_right_before_midnight(robot: Robot) -> None:
    """It runs the day after tomorrow, and is a clean like any other until then."""
    robot.freezer.move_to("2026-12-07T22:59:00+00:00")
    for timer_id in list(robot.timers):
        await robot.outcome(robot.delete(timer_id))
    answer = robot.save(NEW, date="2026-12-09", time="00:00")
    assert (await robot.outcome(answer))[0].code == "ok"
    following = robot.view.next
    assert following is not None
    assert (following.id, following.days_ahead) == (NEW, 2)
    for on in (False, True):
        result, _ = await robot.outcome(robot.switch(NEW, on=on))
        assert result.code == "ok"
        assert robot.blocked(NEW) is None


async def test_a_once_becomes_one_on_days_and_back(robot: Robot) -> None:
    for change, cron in ((ONCE, TOMORROW), ({}, MONDAYS), (ONCE, TOMORROW)):
        result, _ = await robot.outcome(robot.save(FIRST, **change))
        assert result.code == "ok"
        assert robot.timers[FIRST][2][0] == cron
        await robot.read_again()


@pytest.mark.parametrize("edits", [False, True])
@pytest.mark.parametrize(
    "change",
    [
        {"date": ON_TODAY},
        # Less than two minutes away.
        {"date": ON_TODAY, "time": "20:31"},
        # Not the next time the clock shows it.
        {"date": ON_TOMORROW, "time": "21:43"},
        {"date": "2026-12-06"},
        {"date": "2026-12-09"},
        {"date": "2027-12-08"},
    ],
)
async def test_a_once_whose_time_is_not_the_next(
    robot: Robot, change: dict[str, Any], edits: bool
) -> None:
    timer_id = SECOND if edits else NEW
    reason, got = await robot.refusal(robot.save(timer_id, **change))
    assert (reason, got) == ("time_passed", [DETAIL if edits else SUMMARY, ZONE])
    assert robot.writes() == []
    assert robot.told("save_schedule of") == robot.told("refused (time_passed)") == 1


async def test_a_once_after_the_vacuum_changed_its_zone(robot: Robot) -> None:
    """There it is 8 December already, 08:30."""
    assert robot.view.zone == "Europe/Warsaw"
    robot.vacuum.robot_zone = "Pacific/Auckland"
    answer = robot.save(NEW, date=ON_TODAY, time="21:43")
    assert (await robot.refusal(answer))[0] == "time_passed"
    assert robot.writes() == []
    # The date that the card shows is by the old zone, so the card is to ask again.
    assert robot.view.status == "unasked"
    assert robot.told("asked anew at the next request: another zone than known") == 1
    await robot.read_again()
    assert robot.view.zone == "Pacific/Auckland"
    assert (await robot.outcome(robot.save(NEW, **ONCE)))[0].code == "ok"
    assert robot.view.status == "ready"


@pytest.mark.parametrize("timer_id", [FIRST, NEW])
async def test_a_once_without_an_answer_to_the_zone(
    robot: Robot, timer_id: str
) -> None:
    robot.vacuum.unanswered = {ZONE}
    result, _ = await robot.outcome(robot.save(timer_id, **ONCE))
    assert result.code == "unavailable"
    assert robot.writes() == []
    assert robot.told("zone not read: ") == 1
    # The days of the week do not ask for it.
    assert (await robot.outcome(robot.save(timer_id)))[0].code == "ok"


async def test_a_save_of_a_once_in_a_zone_nobody_knows(robot: Robot) -> None:
    robot.vacuum.robot_zone = "Mars/Olympus"
    assert (await robot.refusal(robot.save(NEW, **ONCE)))[0] == "not_offered"
    assert robot.told("refused (not_offered: zone not known)") == 1
    assert robot.writes() == []


@pytest.mark.parametrize("zone", ["answers", "silent", "unknown"])
@pytest.mark.parametrize("edits", [False, True])
async def test_a_stray_goes_before_the_date_and_the_zone(
    robot: Robot, edits: bool, zone: str
) -> None:
    timer_id = SECOND if edits else NEW
    seen = robot.version(timer_id)
    once = {"date": ON_TODAY, "time": "21:43", "rooms": [KITCHEN]}
    robot.vacuum.timer_stores = "whole_home"
    robot.vacuum.unanswered = {SAVE}
    answer = robot.save(timer_id, **once)
    await robot.tick(0)
    robot.vacuum.unanswered = {SAVE, DETAIL}
    assert (await robot.outcome(answer))[0].code == "timeout"
    assert content(robot.timers[timer_id]) == (TODAY, "0", -1, "on")
    # Its time has passed by now.
    robot.freezer.tick(timedelta(hours=2))
    robot.vacuum.unanswered = {ZONE} if zone == "silent" else set()
    if zone == "unknown":
        robot.vacuum.robot_zone = "Mars/Olympus"
    robot.vacuum.sent.clear()

    result, _ = await robot.outcome(robot.save(timer_id, **once, version=seen))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    assert robot.writes() == [(SWITCH, [timer_id, "off"])]
    assert robot.timers[timer_id][1] == "off"
    assert robot.manager.unsure_saves == {}


@pytest.mark.parametrize("edits", [False, True])
@pytest.mark.parametrize("late", [0, 1])
@pytest.mark.parametrize("stores", ["other_time", "other_date", "whole_home"])
async def test_a_once_stored_otherwise_is_turned_off(
    robot: Robot, stores: Any, late: int, edits: bool
) -> None:
    robot.vacuum.timer_stores = stores
    robot.vacuum.timer_late = late
    timer_id = FIRST if edits else NEW

    result, got = await robot.outcome(robot.save(timer_id, rooms=[KITCHEN], **ONCE))

    assert (result.code, result.differs) == ("saved_differently", ELSEWHERE)
    begin, more = EDITED_ONCE if edits else NEW_ONCE, [DETAIL] * late
    assert by_name(got) == [*begin, *more, *SWITCHED, *more]
    assert robot.timers[timer_id][1] == "off"
    assert robot.told(TURNED_OFF) == 1
    robot.agrees()


async def test_a_once_stored_but_off_is_turned_on(robot: Robot) -> None:
    robot.vacuum.timer_edit_turns_on = False
    result, got = await robot.outcome(robot.save(SECOND, **ONCE))
    assert (result.code, robot.timers[SECOND][1]) == ("ok", "on")
    assert by_name(got) == [*EDITED_ONCE, *SWITCHED]


@pytest.mark.parametrize("new", [False, True])
async def test_a_once_that_is_so_already(robot: Robot, new: bool) -> None:
    """On it stays as it is; off it is turned on, while its time is still to come."""
    await robot.has(of(THIRD, "off", TOMORROW))
    kept = {"version": None} if new else {}

    result, _ = await robot.outcome(robot.save(THIRD, **ONCE, **kept))
    assert result.code == "ok"
    assert robot.writes() == [(SWITCH, [THIRD, "on"])]

    await robot.read_again()
    result, _ = await robot.outcome(robot.save(THIRD, **ONCE, **kept))
    assert (result.code, len(robot.writes())) == ("ok", 1)


@pytest.mark.parametrize("new", [False, True])
async def test_a_once_that_is_so_already_but_passed(robot: Robot, new: bool) -> None:
    await robot.has(of(THIRD, "off", "43 17 7 12 *"))
    kept = {"version": None} if new else {}
    answer = robot.save(THIRD, date=ON_TODAY, **kept)
    assert (await robot.refusal(answer))[0] == "time_passed"
    assert robot.writes() == []


async def test_a_once_of_the_app_that_passed_gets_a_new_date(robot: Robot) -> None:
    await robot.has(of(THIRD, "off", "43 17 24 11 *"))
    assert robot.blocked(THIRD) == "time_passed"
    result, _ = await robot.outcome(robot.save(THIRD, **ONCE))
    assert result.code == "ok"
    assert robot.timers[THIRD][1:2] + robot.timers[THIRD][2][:1] == ["on", TOMORROW]


async def test_a_save_with_days_and_a_date_or_neither(robot: Robot) -> None:
    neither = robot.request(NEW)
    del neither["days"]
    for data in (robot.request(NEW) | ONCE, neither):
        answer = asyncio.ensure_future(
            async_control(robot.manager, "save_schedule", data)
        )
        assert await robot.refusal(answer) == ("not_offered", [])


async def test_a_clean_holds_no_save_back(robot: Robot) -> None:
    status = robot.simulated.coordinator.properties_api.status
    status.state = RoborockStateCode.cleaning
    assert (await robot.outcome(robot.save(NEW, rooms=[KITCHEN])))[0].code == "ok"


@pytest.mark.parametrize("timer_id", [FIRST, NEW])
async def test_a_save_between_two_reads_of_a_series(
    robot: Robot, monkeypatch: pytest.MonkeyPatch, timer_id: str
) -> None:
    """The list at its end has it, whichever of the two read the entry first."""
    source = robot.manager.source
    read, first = source.async_timer, asyncio.Event()

    async def held(asked: str, *, once: bool = False) -> Any:
        found = await read(asked, once=once)
        if not once:
            first.set()
        return found

    monkeypatch.setattr(source, "async_timer", held)
    robot.freezer.tick(timedelta(seconds=10))
    assert robot.manager.async_read_schedules("schedule") == "ok"
    await first.wait()

    result, _ = await robot.outcome(robot.save(timer_id, rooms=[KITCHEN]))
    await robot.hass.async_block_till_done(wait_background_tasks=True)

    assert result.code == "ok"
    assert robot.view.status == "ready"
    robot.agrees()


def test_the_answer_says_how_it_differs() -> None:
    result = ControlResult("saved_differently", differs="settings")
    assert result.payload() == {"code": "saved_differently", "differs": "settings"}


@pytest.mark.parametrize("what", ["async_unload", "async_reload"])
async def test_a_stop_after_the_save(robot: Robot, what: str) -> None:
    """What nobody read back stays in doubt, also through a reload."""
    answer = robot.save(NEW, rooms=[KITCHEN])
    await written(robot, answer)
    runs = robot.hass.data[manager_module.ROBOT_RUNS]

    change = getattr(robot.hass.config_entries, what)
    assert await change(robot.simulated.entry.entry_id)

    result = await answer
    assert (result.code, result.found) == ("timeout", "gone")
    [run] = runs.values()
    assert list(run.unsure_saves) == [NEW]
