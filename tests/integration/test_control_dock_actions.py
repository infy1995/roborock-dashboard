"""The rows ``clean_tray`` and ``drain_tank``: jobs the dock does on a tap.

The robot is asked for its status right before each, and that answer alone is
judged: core's may be a poll old. Each command goes once; until core shows the job, at
most ``DOCK_WATCH_SECONDS``, no second one and no clean of ours is started.
"""

from __future__ import annotations

import asyncio
import dataclasses
import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import RoborockStateCode

from custom_components.roborock_dashboard import control
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import (
    DOCK_WATCH_SECONDS,
    START_WATCH_SECONDS,
)
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlRefused,
    ControlResult,
    RefusalReason,
    async_control,
)
from custom_components.roborock_dashboard.live import DockAction, LiveClean
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.parsing.device_settings import DeviceValues
from custom_components.roborock_dashboard.parsing.dock_task import DockTask
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlTimeout,
    RawCommandSource,
    RobotTimeout,
)
from custom_components.roborock_dashboard.websocket import (
    device_settings_payload,
    live_payload,
)
from tests.integration.test_control_zones import DATA as ZONES
from tests.integration.test_control_zones import DOCKED, ROOMS, features, show_map
from tests.parsing.test_device_settings import SAROS_10R
from tests.photo_robot import DUID, SHORT, Setup
from tests.sim.commands import WRITES, check_received
from tests.sim.core import Simulated
from tests.sim.vacuum import SimulatedVacuum

PACKAGE = "custom_components.roborock_dashboard"
FIXTURES = Path(__file__).parents[1] / "fixtures" / "websocket"
LINE = "Control {} of " + SHORT + ": {}"
WATCH = f"Dock action of {SHORT} {{}}"
WATCHED = "an action of the dock is being watched"
READ = "sequence"  # what the fake robot calls our own ``get_status``
# Exactly what the robot gets.
SENT: dict[DockTask, tuple[str, list[object]]] = {
    "clean_tray": ("app_amethyst_self_check", []),
    "drain_tank": ("app_empty_inbuilt_water_tank", []),
}
TASKS: list[DockTask] = ["clean_tray", "drain_tank"]
STARTS: dict[str, dict[str, object]] = {
    "rooms": {
        "map": 0,
        "map_rooms_version": ROOMS.version,
        "segments": [16],
        "repeat": 1,
    },
    "zones": ZONES,
    "whole_home": {},
}
# The dirty water tank in the dock's status: 2 as the robot tells a good one, 1 bad.
TANK_FINE = 2 << 4
TANK_BAD = 1 << 4
# The robot's own answer, and core's status, of a robot that may do both.
FREE: dict[str, int | None] = {"state": 8, "in_cleaning": 0, "dss": TANK_FINE}
CORE_FREE: dict[str, Any] = DOCKED | {"dss": TANK_FINE}
# Core's status of a robot that may do none of them.
CORE_BLOCKED: dict[str, Any] = DOCKED | {
    "state": RoborockStateCode.segment_cleaning,
    "in_cleaning": RoborockInCleaning.segment_clean_not_complete,
    "dss": TANK_BAD,
}
CHARGING = RoborockStateCode.charging
WASHING = RoborockStateCode.washing_the_mop
EMPTYING = RoborockStateCode.emptying_the_bin
TO_THE_WASH = RoborockStateCode.going_to_wash_the_mop
TIMEOUT = ControlTimeout("a control request timed out")

# Every row of the gate: the job, the robot's answer (over ``FREE``), the reason
# and what the log says of it.
REFUSED: list[tuple[DockTask, dict[str, int | None], RefusalReason, str]] = [
    # An open clean, before anything else.
    *(
        (task, {"in_cleaning": code}, "not_docked", "a clean is open")
        for task in TASKS
        for code in (1, 2, 3, 4)
    ),
    *((task, {"in_cleaning": None}, "not_docked", "no clean told") for task in TASKS),
    *(
        (task, {"in_cleaning": 3, "state": 23}, "not_docked", "a clean is open")
        for task in TASKS
    ),
    # The dock works, before the place and the tank.
    *(
        (task, {"state": state, "dss": None}, "dock_busy", f"state {name}")
        for task in TASKS
        for state, name in (
            (22, "emptying_the_bin"),
            (23, "washing_the_mop"),
            (25, "washing_the_mop_2"),
            (26, "going_to_wash_the_mop"),
        )
    ),
    # Not on the dock; the tank also not where the robot does not charge right.
    *(
        (task, {"state": state, "dss": TANK_BAD}, "not_docked", f"state {name}")
        for task in TASKS
        for state, name in (
            (2, "charger_disconnected"),
            (3, "idle"),
            (5, "cleaning"),
            (6, "returning_home"),
            (10, "paused"),
            (12, "error"),
            (14, "updating"),
            (15, "docking"),
            (9999, "unknown"),
        )
    ),
    ("drain_tank", {"state": 9}, "not_docked", "state charging_problem"),
    # The dock's dirty water tank, for the draining only.
    (
        "drain_tank",
        {"dss": TANK_BAD},
        "dirty_tank",
        "the dirty water tank is full or missing",
    ),
    # The bits around those of the tank do not count.
    (
        "drain_tank",
        {"dss": 0b1101_1111},
        "dirty_tank",
        "the dirty water tank is full or missing",
    ),
    ("drain_tank", {"dss": None}, "dirty_tank", "no status of the dock"),
]
# What is allowed: the job and the robot's answer (over ``FREE``).
ALLOWED: list[tuple[DockTask, dict[str, int | None]]] = [
    # Charging, also while the mop dries, and charged.
    *((task, {"state": state}) for task in TASKS for state in (8, 100)),
    # Only code 1 is a full or missing tank; any other counts as in order, as in
    # the library.
    *(("drain_tank", {"dss": bits << 4}) for bits in (0, 2, 3)),
    ("drain_tank", {"dss": 0b1110_1111}),
    ("clean_tray", {"state": 9}),
    ("clean_tray", {"dss": TANK_BAD}),
    ("clean_tray", {"dss": None}),
]


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Files a test keeps go to its own folder, never into the repository."""
    return str(tmp_path)


def answers(setup: Setup, **values: int | None) -> None:
    """What the robot's own ``get_status`` answers from now on, over ``FREE``."""
    setup.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 225,
        "mop_mode": 300,
        "repeat": 1,
        **FREE,
        **values,
    }


@pytest.fixture
async def dock(setup: Setup, monkeypatch: pytest.MonkeyPatch) -> Setup:
    """A Saros 10R that waits on its dock, on a map with two rooms."""
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)
    robot = setup.robot
    robot.refs = []
    robot.camera = 0x400
    robot.control_features = dataclasses.replace(
        features(),
        is_clean_carousel_self_clean_supported=True,
        is_left_water_drain_supported=True,
    )
    show_map(setup, 0, ROOMS)
    answers(setup)
    await setup.poll(CORE_FREE)
    robot.requests.clear()
    return setup


async def send(
    setup: Setup, action: str, data: dict[str, object] | None = None
) -> ControlResult:
    async with asyncio.timeout(5):
        return await async_control(setup.manager, action, data or {})


async def core_shows(setup: Setup, state: Any, seconds: float = 1) -> None:
    """A core update with this state, soon after the one before."""
    await setup.poll(CORE_FREE | {"state": state}, seconds=seconds)


def refused(reason: RefusalReason) -> ControlResult:
    return ControlResult("refused", reason)


def blocked(setup: Setup) -> list[str | None]:
    return [action.blocked for action in setup.manager.live.dock_actions]


# The rows


@pytest.mark.parametrize("task", TASKS)
def test_the_row(task: DockTask) -> None:
    rule = COMMANDS[task]
    assert rule.sends == {SENT[task][0]}
    assert rule.once
    assert rule.check is not None
    assert rule.before is not None
    assert not rule.cleaning
    assert not rule.waits
    # No live read follows, and a refusal brings no poll of core's forward.
    assert not rule.follow
    assert rule.read_back_unsent is None


@pytest.mark.parametrize("task", TASKS)
async def test_the_exact_command_goes_once_after_a_read(
    dock: Setup, caplog: pytest.LogCaptureFixture, task: DockTask
) -> None:
    assert await send(dock, task) == ControlResult("ok")
    await dock.settle()

    name = SENT[task][0]
    assert dock.robot.sent == [SENT[task]]
    assert dock.robot.sent_once == [name]
    # The read right before it, one read-back of core's and no live read.
    assert dock.robot.requests == [READ, f"control {name}"]
    assert dock.core.refreshes == 1
    assert LINE.format(task, f"sent ({name})") in caplog.messages
    assert LINE.format(task, "read back asked") in caplog.messages
    assert LINE.format(task, "ok") in caplog.messages
    assert WATCH.format(f"watched: {task}") in caplog.messages
    assert DUID not in caplog.text


# The gate: the robot's answer decides, core's status says the opposite


@pytest.mark.parametrize(("task", "answer", "reason", "why"), REFUSED)
async def test_the_robot_s_answer_refuses(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    dock: Setup,
    caplog: pytest.LogCaptureFixture,
    task: DockTask,
    answer: dict[str, int | None],
    reason: RefusalReason,
    why: str,
) -> None:
    assert blocked(dock) == [None, None]
    answers(dock, **answer)

    assert await send(dock, task) == refused(reason)

    await dock.settle()
    assert dock.robot.sent == []
    assert dock.robot.requests == [READ]
    assert dock.core.refreshes == 0
    assert LINE.format(task, f"refused ({reason}: {why})") in caplog.messages
    # Nothing went, so nothing is watched.
    assert not dock.manager.dock_watched()


@pytest.mark.parametrize(("task", "answer"), ALLOWED)
async def test_the_robot_s_answer_allows(
    dock: Setup, task: DockTask, answer: dict[str, int | None]
) -> None:
    await dock.poll(CORE_BLOCKED)
    assert blocked(dock) == ["not_docked", "not_docked"]
    answers(dock, **answer)
    dock.robot.sent.clear()

    assert await send(dock, task) == ControlResult("ok")

    assert dock.robot.sent == [SENT[task]]


async def test_the_robot_is_asked_again_within_the_10_s(dock: Setup) -> None:
    await dock.manager.async_control(dock.manager.async_read_clean_status)
    dock.clock.now += 3
    assert dock.manager.status_asked_recently
    answers(dock, state=23)

    assert await send(dock, "clean_tray") == refused("dock_busy")
    assert dock.robot.requests.count(READ) == 2


@pytest.mark.parametrize("task", TASKS)
@pytest.mark.parametrize("error", [RobotTimeout("silent"), ValueError("broken"), None])
async def test_without_an_answer_that_tells_the_state_nothing_goes(
    dock: Setup,
    caplog: pytest.LogCaptureFixture,
    task: DockTask,
    error: Exception | None,
) -> None:
    """Also when an answer of a moment ago allowed it."""
    await dock.manager.async_control(dock.manager.async_read_clean_status)
    dock.robot.errors[READ] = [error]
    answers(dock, state=None)

    assert await send(dock, task) == ControlResult("unavailable")

    await dock.settle()
    assert dock.robot.sent == []
    assert dock.core.refreshes == 0
    assert not dock.manager.dock_watched()
    name = type(error or ValueError()).__name__
    why = f"unavailable (the read before it failed: {name})"
    assert LINE.format(task, why) in caplog.messages


@pytest.mark.parametrize("task", TASKS)
def test_it_is_never_built_from_core_s_status_alone(
    dock: Setup, task: DockTask
) -> None:
    context = control._context(dock.manager)
    assert context.answer is None

    with pytest.raises(ControlRefused, match="not_docked"):
        COMMANDS[task].build(context, {})


# What refuses without a read


@pytest.mark.parametrize("task", TASKS)
async def test_a_robot_without_the_function_is_not_asked(
    dock: Setup, caplog: pytest.LogCaptureFixture, task: DockTask
) -> None:
    field = {
        "clean_tray": "is_clean_carousel_self_clean_supported",
        "drain_tank": "is_left_water_drain_supported",
    }[task]
    dock.robot.control_features = dataclasses.replace(
        dock.robot.control_features, **{field: False}
    )

    assert await send(dock, task) == refused("not_offered")

    assert dock.robot.requests == []
    assert LINE.format(task, "refused (not_offered: no such feature)") in (
        caplog.messages
    )
    # The other one is not of its business.
    [other] = [one for one in TASKS if one != task]
    assert await send(dock, other) == ControlResult("ok")


@pytest.mark.parametrize("task", TASKS)
@pytest.mark.parametrize(
    "state", [RoborockStateCode.updating, RoborockStateCode.device_offline]
)
async def test_an_update_and_a_robot_offline_refuse_at_once(
    dock: Setup,
    caplog: pytest.LogCaptureFixture,
    task: DockTask,
    state: RoborockStateCode,
) -> None:
    await core_shows(dock, state)

    assert await send(dock, task) == refused("robot_busy")

    assert dock.robot.requests == []
    assert LINE.format(task, f"refused (robot_busy: state {state.name})") in (
        caplog.messages
    )


@pytest.mark.parametrize("task", TASKS)
async def test_an_update_that_begins_during_the_read_refuses(
    dock: Setup, task: DockTask
) -> None:
    dock.robot.held = {READ}
    dock.robot.gate = asyncio.Event()
    waiting = asyncio.ensure_future(send(dock, task))
    for _ in range(10):
        await asyncio.sleep(0)
    assert dock.robot.requests == [READ]

    await core_shows(dock, RoborockStateCode.updating)
    await dock.release()

    assert await waiting == refused("robot_busy")
    assert dock.robot.sent == []


@pytest.mark.parametrize("task", TASKS)
async def test_after_a_start_of_ours_it_waits_for_the_clean(
    dock: Setup, caplog: pytest.LogCaptureFixture, task: DockTask
) -> None:
    """The robot may still tell that it charges, without a clean."""
    assert await send(dock, "whole_home") == ControlResult("ok")
    dock.robot.requests.clear()

    assert await send(dock, task) == refused("robot_busy")

    assert dock.robot.requests == []
    assert LINE.format(task, "refused (robot_busy: a start is being watched)") in (
        caplog.messages
    )
    dock.clock.now += START_WATCH_SECONDS
    assert await send(dock, task) == ControlResult("ok")


# The watch


@pytest.mark.parametrize("error", [None, TIMEOUT, ValueError("lost")])
async def test_after_an_action_nothing_else_is_started(
    dock: Setup, caplog: pytest.LogCaptureFixture, error: Exception | None
) -> None:
    """After success and after no answer: the robot may do it all the same."""
    dock.robot.errors["control"] = [error]
    first = await send(dock, "clean_tray")
    assert first == ControlResult("timeout" if error else "ok")
    dock.robot.requests.clear()
    assert blocked(dock) == ["dock_busy", "dock_busy"]

    for task in TASKS:
        assert await send(dock, task) == refused("dock_busy")
        assert LINE.format(task, f"refused (dock_busy: {WATCHED})") in caplog.messages
    for action, data in STARTS.items():
        assert await send(dock, action, data) == refused("robot_busy")
        assert LINE.format(action, f"refused (robot_busy: {WATCHED})") in (
            caplog.messages
        )

    assert dock.robot.requests == []
    assert dock.robot.sent == [SENT["clean_tray"]]


@pytest.mark.parametrize("action", ["drain_tank", *STARTS])
async def test_after_60_s_they_go_again_without_an_update(
    dock: Setup, caplog: pytest.LogCaptureFixture, action: str
) -> None:
    dock.robot.errors["control"] = [TIMEOUT]
    await send(dock, "clean_tray")
    data = STARTS.get(action)

    dock.clock.now += DOCK_WATCH_SECONDS - 1
    assert (await send(dock, action, data)).code == "refused"
    assert blocked(dock) == ["dock_busy", "dock_busy"]
    dock.clock.now += 1
    assert not dock.manager.dock_watched()
    # The clients hear of it at the request, too.
    assert blocked(dock) == [None, None]
    assert await send(dock, action, data) == ControlResult("ok")

    assert len(dock.robot.sent) == 2
    assert caplog.messages.count(WATCH.format("not shown in 60 s")) == 1


async def test_the_60_s_count_from_the_send(dock: Setup) -> None:
    dock.robot.held = {"control"}
    dock.robot.gate = asyncio.Event()
    waiting = asyncio.ensure_future(send(dock, "clean_tray"))
    for _ in range(10):
        await asyncio.sleep(0)
    dock.clock.now += 9
    await dock.release()
    assert await waiting == ControlResult("ok")

    dock.clock.now += DOCK_WATCH_SECONDS - 9
    assert not dock.manager.dock_watched()


async def test_the_watch_ends_late_at_an_update(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await send(dock, "clean_tray")
    await core_shows(dock, CHARGING, seconds=DOCK_WATCH_SECONDS - 1)
    assert blocked(dock) == ["dock_busy", "dock_busy"]
    assert WATCH.format("not shown in 60 s") not in caplog.messages

    await core_shows(dock, CHARGING)

    assert WATCH.format("not shown in 60 s") in caplog.messages
    assert blocked(dock) == [None, None]


async def test_a_refusal_of_the_robot_leaves_no_watch(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    dock.robot.errors["control"] = [ControlAnswerError("RoborockException")]

    assert await send(dock, "clean_tray") == ControlResult("failed")

    await dock.settle()
    assert dock.core.refreshes == 0
    assert WATCH.format("not watched: the robot refused it") in caplog.messages
    assert blocked(dock) == [None, None]
    assert await send(dock, "drain_tank") == ControlResult("ok")


async def test_silence_is_given_up_before_a_second_send(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    dock.robot.errors["control"] = [TIMEOUT]

    assert await send(dock, "drain_tank") == ControlResult("timeout")

    await dock.settle()
    assert dock.robot.sent == [SENT["drain_tank"]]
    assert dock.robot.sent_once == [SENT["drain_tank"][0]]
    assert dock.core.refreshes == 0
    why = "timeout (the robot did not answer in 9 s, given up before a second send)"
    assert LINE.format("drain_tank", why) in caplog.messages


@pytest.mark.parametrize("state", [WASHING, RoborockStateCode.washing_the_mop_2])
async def test_core_showing_it_ends_the_watch(
    dock: Setup, caplog: pytest.LogCaptureFixture, state: RoborockStateCode
) -> None:
    await send(dock, "clean_tray")

    await core_shows(dock, state)

    assert not dock.manager.dock_watched()
    assert WATCH.format("shown by the robot") in caplog.messages
    # From here on by core's status: washing, then free as soon as it is over.
    assert blocked(dock) == ["dock_busy", "dock_busy"]
    await core_shows(dock, CHARGING)
    assert blocked(dock) == [None, None]
    assert await send(dock, "whole_home") == ControlResult("ok")


async def test_core_may_show_it_before_the_robot_answers(dock: Setup) -> None:
    """Stopped soon after: the watch would refuse for the rest of the minute."""
    dock.robot.held = {"control"}
    dock.robot.gate = asyncio.Event()
    waiting = asyncio.ensure_future(send(dock, "clean_tray"))
    for _ in range(10):
        await asyncio.sleep(0)
    await core_shows(dock, WASHING)
    await dock.release()
    assert await waiting == ControlResult("ok")

    await core_shows(dock, CHARGING)

    assert not dock.manager.dock_watched()
    assert await send(dock, "whole_home") == ControlResult("ok")


async def test_watch_outlives_an_old_washing_state(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """Core still shows a wash that is over for the robot, and repeats it."""
    await core_shows(dock, WASHING)
    assert await send(dock, "clean_tray") == ControlResult("ok")
    dock.robot.requests.clear()

    await dock.poll({"battery": 71}, seconds=1)

    assert WATCH.format("shown by the robot") not in caplog.messages
    assert await send(dock, "drain_tank") == refused("dock_busy")
    assert await send(dock, "whole_home") == refused("robot_busy")
    assert dock.robot.requests == []
    # The end of the old wash is no end of the watch.
    await core_shows(dock, CHARGING)
    assert await send(dock, "drain_tank") == refused("dock_busy")
    assert await send(dock, "whole_home") == refused("robot_busy")
    assert dock.robot.requests == []

    await core_shows(dock, WASHING)

    assert WATCH.format("shown by the robot") in caplog.messages
    await core_shows(dock, CHARGING)
    assert await send(dock, "whole_home") == ControlResult("ok")


@pytest.mark.parametrize("first", [CHARGING, WASHING])
async def test_other_work_of_the_dock_is_not_the_action(
    dock: Setup, first: RoborockStateCode
) -> None:
    await core_shows(dock, first)
    await send(dock, "clean_tray")

    for state in (EMPTYING, TO_THE_WASH):
        await core_shows(dock, state)
        assert dock.manager.dock_watched()
    await core_shows(dock, WASHING)

    assert not dock.manager.dock_watched()


@pytest.mark.parametrize("old", [EMPTYING, TO_THE_WASH])
async def test_a_wash_right_after_old_work_of_the_dock_may_be_old_too(
    dock: Setup, old: RoborockStateCode
) -> None:
    await core_shows(dock, old)
    await send(dock, "clean_tray")

    # An update of another field repeats the old state: still nothing new.
    await core_shows(dock, old)
    await core_shows(dock, WASHING)
    assert dock.manager.dock_watched()
    await core_shows(dock, CHARGING)
    await core_shows(dock, WASHING)

    assert not dock.manager.dock_watched()


async def test_the_two_washing_states_are_one_old_wash(dock: Setup) -> None:
    await core_shows(dock, WASHING)
    await send(dock, "clean_tray")

    for state in (RoborockStateCode.washing_the_mop_2, WASHING):
        await core_shows(dock, state)

    assert dock.manager.dock_watched()


@pytest.mark.parametrize("state", [None, RoborockStateCode.unknown])
async def test_a_state_that_tells_nothing_is_no_other_state(
    dock: Setup, state: RoborockStateCode | None
) -> None:
    await core_shows(dock, WASHING)
    await send(dock, "clean_tray")

    await core_shows(dock, state)
    await core_shows(dock, WASHING)

    assert dock.manager.dock_watched()


async def test_a_setting_of_the_dock_and_an_order_are_not_held_back(
    dock: Setup,
) -> None:
    """The watch is for what would start a second job or a clean."""
    dock.robot.facts = SAROS_10R
    dock.robot.core_values = DeviceValues(dust_switch=2)
    dock.robot.control_features = dataclasses.replace(
        dock.robot.control_features, is_order_clean_supported=True
    )
    await send(dock, "clean_tray")

    data: dict[str, object] = {
        "group": "dock",
        "setting": "dust_collection_switch",
        "option": "0",
    }
    assert await send(dock, "set_device_setting", data) == ControlResult("ok")
    order = {key: STARTS["rooms"][key] for key in ("map", "map_rooms_version")}
    assert await send(dock, "order", order | {"segments": [16]}) == ControlResult("ok")


async def test_a_stop_during_the_watch(dock: Setup) -> None:
    await send(dock, "clean_tray")
    heard: list[object] = []
    dock.manager.add_live_listener(lambda live, _events: heard.append(live))

    await dock.manager.async_stop()
    dock.clock.now += DOCK_WATCH_SECONDS
    dock.robot.requests.clear()

    assert not dock.manager.dock_watched()
    assert heard == []
    assert await send(dock, "clean_tray") == ControlResult("unavailable")
    assert await send(dock, "whole_home") == ControlResult("unavailable")
    assert dock.robot.requests == []


# What the clients are told


@pytest.mark.parametrize(
    ("core", "expected"),
    [
        ({}, [None, None]),
        ({"state": RoborockStateCode.charging_problem}, [None, "not_docked"]),
        ({"state": RoborockStateCode.idle}, ["not_docked", "not_docked"]),
        ({"state": EMPTYING}, ["dock_busy", "dock_busy"]),
        ({"state": None}, ["not_docked", "not_docked"]),
        (
            {"in_cleaning": RoborockInCleaning.zone_clean_not_complete},
            ["not_docked", "not_docked"],
        ),
        ({"dss": TANK_BAD}, [None, "dirty_tank"]),
        ({"dss": None}, [None, "dirty_tank"]),
    ],
)
async def test_the_payload_tells_why_not_by_core_s_status(
    dock: Setup, core: dict[str, Any], expected: list[str | None]
) -> None:
    await dock.poll(CORE_FREE | core)

    payload = live_payload(
        dock.manager.live, photos_tab=False, locked=(), can_reset_rooms=True
    )["device_settings"]

    # A robot with the jobs and no setting has them all the same.
    assert payload == {
        "dock": {
            "rows": [],
            "actions": [
                {"key": key, "blocked": why}
                for key, why in zip(TASKS, expected, strict=True)
            ],
        }
    }
    assert READ not in dock.robot.requests


async def test_the_clients_hear_of_the_watch_at_once(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    heard: list[tuple[list[str | None], int]] = []

    def hear(live: LiveClean, _events: object) -> None:
        heard.append(([one.blocked for one in live.dock_actions], len(dock.robot.sent)))

    dock.manager.add_live_listener(hear)

    await send(dock, "clean_tray")

    # Before the command goes.
    assert heard[-1] == (["dock_busy", "dock_busy"], 0)
    line = f"Dock actions of {SHORT}: clean_tray ({{0}}), drain_tank ({{0}})"
    assert line.format("dock_busy") in caplog.messages
    # On change, not on every update.
    for state in (CHARGING, WASHING, CHARGING):
        await core_shows(dock, state)
    assert caplog.messages.count(line.format("dock_busy")) == 1
    assert caplog.messages.count(line.format("free")) == 1


async def test_a_robot_without_them_has_none_in_the_payload(
    dock: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail() -> None:
        raise ValueError("odd")

    known = dock.robot.control_features
    monkeypatch.setattr(dock.robot, "features", fail)
    await core_shows(dock, CHARGING)
    # Not read now: what was told before stays.
    assert blocked(dock) == [None, None]

    monkeypatch.setattr(dock.robot, "features", features)
    await core_shows(dock, CHARGING)

    assert dock.manager.live.dock_actions == ()
    payload = live_payload(
        dock.manager.live, photos_tab=False, locked=(), can_reset_rooms=True
    )
    assert payload["device_settings"] is None
    assert known.dock_tasks == ("clean_tray", "drain_tank")


@pytest.mark.parametrize("reason", ["not_docked", "dock_busy", "dirty_tank"])
def test_the_examples_of_the_reasons(reason: RefusalReason) -> None:
    commands = json.loads((FIXTURES / "commands.json").read_text(encoding="utf-8"))
    examples = commands["answers"]["control"]["dock_action"]
    assert list(examples) == ["not_docked", "dock_busy", "dirty_tank"]
    assert refused(reason).payload() == examples[reason]


def test_the_payload_of_one_job() -> None:
    assert device_settings_payload(
        (), [DockAction("drain_tank", "dirty_tank")], locked=()
    ) == {
        "dock": {
            "rows": [],
            "actions": [{"key": "drain_tank", "blocked": "dirty_tank"}],
        }
    }


# The library's features


@pytest.mark.parametrize(
    ("value", "expected"), [(True, True), (False, False), (1, False), (None, False)]
)
def test_the_source_reads_the_features(value: object, expected: bool) -> None:
    api = SimpleNamespace(
        device_features=SimpleNamespace(
            is_left_water_drain_supported=value,
            dock_features=SimpleNamespace(is_clean_carousel_self_clean_supported=value),
        )
    )
    found = RawCommandSource(api).features()

    assert found.is_clean_carousel_self_clean_supported is expected
    assert found.is_left_water_drain_supported is expected


# On the simulated vacuum


class TestSimulated:
    """Over the real source, core's channel and the library's features."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        return SimulatedVacuum().with_dock()

    @pytest.mark.parametrize("task", TASKS)
    async def test_it_runs_and_core_s_switch_stops_it(
        self, hass: HomeAssistant, simulated: Simulated, task: DockTask
    ) -> None:
        vacuum = simulated.vacuum
        [manager] = async_get_managers(hass)
        assert manager.live.dock_actions == tuple(DockAction(one) for one in TASKS)
        before = len(vacuum.sent)

        assert await async_control(manager, task, {}) == ControlResult("ok")

        asked = [method for method, _ in vacuum.sent[before:]]
        assert asked[:2] == ["get_status", SENT[task][0]]
        assert [item for item in vacuum.sent[before:] if item[0] in WRITES] == [
            SENT[task]
        ]
        # The robot pushed its new state; core's poll then names the job.
        assert manager.live.state == "washing_the_mop"
        assert not manager.dock_watched()
        await simulated.coordinator.async_refresh()
        assert manager.live.dock_task == task
        assert {one.blocked for one in manager.live.dock_actions} == {"dock_busy"}

        [switch] = [
            entry.entity_id
            for entry in er.async_get(hass).entities.values()
            if entry.platform == "roborock" and entry.translation_key == "mop_washing"
        ]
        await hass.services.async_call(
            "switch", "turn_off", {"entity_id": switch}, blocking=True
        )

        assert "app_stop_wash" in [method for method, _ in vacuum.sent]
        assert manager.live.state == "charging"
        assert manager.live.dock_task is None
        assert {one.blocked for one in manager.live.dock_actions} == {None}
        check_received(vacuum)
        await hass.async_block_till_done(wait_background_tasks=True)
