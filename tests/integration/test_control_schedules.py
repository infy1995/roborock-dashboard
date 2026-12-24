"""The two controls of a schedule that the vacuum keeps: turn it on or off, delete it.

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
from dataclasses import replace
from datetime import timedelta
from pathlib import Path
from typing import Any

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
from custom_components.roborock_dashboard.live import ScheduleView
from custom_components.roborock_dashboard.manager import (
    VacuumManager,
    async_get_managers,
)
from custom_components.roborock_dashboard.parsing.schedules import schedule_version
from custom_components.roborock_dashboard.parsing.timers import (
    CleanTimer,
    parse_timer_detail,
)
from custom_components.roborock_dashboard.util import short_id
from custom_components.roborock_dashboard.websocket import schedules_payload
from tests.parsing.test_schedules import HOME, ROOMS
from tests.sim.commands import WRITES
from tests.sim.core import Simulated
from tests.sim.house import BATHROOM, HALLWAY, KITCHEN
from tests.sim.vacuum import PARAM_ERROR, RobotError, SimulatedVacuum

PACKAGE = "custom_components.roborock_dashboard"
FIXTURES = Path(__file__).parents[1] / "fixtures" / "websocket"
FIRST, SECOND, THIRD = "1766570000001", "1766570000002", "1766570000003"
MONDAYS = "43 17 * * 1"
# The clock stands at 20:30 in Warsaw, on 7 December.
TODAY, TOMORROW = "43 21 7 12 *", "43 17 8 12 *"
PATROL = [THIRD, "off", [MONDAYS, ["start_patrol"]]]
UNKNOWN_SHAPE = [THIRD, "on", [MONDAYS]]
SWITCH, DELETE = "upd_timer", "del_timer"
DETAIL, SUMMARY, ZONE = "get_timer_detail", "get_timer_summary", "get_timezone"
OF_SCHEDULES = {DETAIL, SUMMARY, ZONE, SWITCH, DELETE}

OK = ControlResult("ok")
TIMEOUT = ControlResult("timeout")
UNAVAILABLE = ControlResult("unavailable")
SILENT = "not read back"
UNCHANGED = "read back without the change"
AS_ASKED = "read back as asked"
# What no line of the log may hold: the ids, a time, a cron and the zone.
SECRETS = ("17665700000", "17:43", "43 17", "43 21", "Warsaw")


def refused(reason: Any) -> ControlResult:
    return ControlResult("refused", reason)


def of(timer_id: str, status: str = "off", cron: str = MONDAYS, **params: Any) -> Any:
    """A clean of the whole home, or with other parameters."""
    return [timer_id, status, [cron, ["start_clean", HOME | params]]]


def of_rooms(*rooms: int, on_map: int = 0) -> Any:
    segments = ",".join(map(str, rooms))
    return of(THIRD, **(ROOMS | {"segments": segments, "map_index": on_map}))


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

    result, got = await robot.outcome(robot.switch(THIRD, on=True))

    assert result == OK
    assert got == [detail(THIRD), ZONE, f"{SWITCH} {THIRD} on", detail(THIRD)]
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
        (of(THIRD, cron="43 17 9 12 *"), "time_passed", "time_passed", None),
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
