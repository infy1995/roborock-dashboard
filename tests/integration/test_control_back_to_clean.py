"""The row ``back_to_clean``: a robot on its way to the dock goes on cleaning.

Also one that stayed on its dock on the way back to an open clean.

What the robot gets, compared with the app plugin: the command that goes on with
the clean that is open, by its kind. Which one that is comes from the robot's own
status, read for this request, never from core's, which may be a poll old: with
no clean open the same ``app_start`` would start a new one.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import RoborockStateCode

from custom_components.roborock_dashboard import control
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlRefused,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.parsing import CLEANING_STATES
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlTimeout,
    RobotTimeout,
)
from tests.photo_robot import SHORT, Setup
from tests.sim.commands import WRITES, check_received
from tests.sim.core import Simulated

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Control back_to_clean of " + SHORT + ": {}"
READ = "sequence"  # what the fake robot calls our own ``get_status``
# Core's status: a room clean, on its way to the dock.
RETURNING: dict[str, Any] = {
    "state": RoborockStateCode.returning_home,
    "in_cleaning": RoborockInCleaning.segment_clean_not_complete,
    "fan_power": 104,
    "water_box_mode": 225,
    "mop_mode": 300,
    "repeat": 1,
}
ROOMS = ("resume_segment_clean", [])
ZONES = ("resume_zoned_clean", [])
WHOLE_HOME = ("app_start", [{"clean_mop": 0}])
# The robot's own answers on its way to the dock: returning, docking, going to
# wash the mop, and paused on the way.
ON_THE_WAY: list[dict[str, int | None]] = [
    {"state": 6},
    {"state": 15},
    {"state": 26},
    {"state": 10, "in_returning": 1},
]
RESUME = ("app_resume", {})
# On its dock (charging, a charging problem, full) and still counting as returning.
STAYED: list[dict[str, int | None]] = [
    {"state": 8, "in_returning": 1},
    {"state": 9, "in_returning": 1},
    {"state": 100, "in_returning": 1},
]


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Files a test keeps go to its own folder, never into the repository."""
    return str(tmp_path)


@pytest.fixture
async def returning(setup: Setup, monkeypatch: pytest.MonkeyPatch) -> Setup:
    """A robot whose room clean core shows on its way to the dock."""
    monkeypatch.setattr(manager_module, "ACTION_READ_DELAY_SECONDS", 0)
    setup.robot.refs = []
    setup.robot.camera = 0x400
    answers(setup, state=6, in_cleaning=3)
    await setup.poll(RETURNING)
    setup.robot.requests.clear()
    return setup


def answers(setup: Setup, **values: int | None) -> None:
    """What the robot's own ``get_status`` answers from now on."""
    setup.robot.status_values = values


async def back(setup: Setup) -> ControlResult:
    async with asyncio.timeout(5):
        return await async_control(setup.manager, "back_to_clean", {})


def test_the_row() -> None:
    rule = COMMANDS["back_to_clean"]
    assert rule.sends == {
        "resume_segment_clean",
        "resume_zoned_clean",
        "app_start",
        "app_resume",
    }
    assert rule.once
    assert rule.follow
    assert rule.read_back_unsent
    assert not rule.cleaning
    # Core's status may be old: it refuses nothing before the read.
    assert rule.check is None


# What goes


@pytest.mark.parametrize("way", ON_THE_WAY)
@pytest.mark.parametrize(
    ("in_cleaning", "command"), [(3, ROOMS), (2, ZONES), (1, WHOLE_HOME)]
)
async def test_the_open_clean_goes_on_by_its_kind(
    returning: Setup,
    way: dict[str, int | None],
    in_cleaning: int,
    command: tuple[str, object],
) -> None:
    answers(returning, in_cleaning=in_cleaning, **way)

    assert await back(returning) == ControlResult("ok")

    assert returning.robot.requests[:2] == [READ, f"control {command[0]}"]
    assert returning.robot.sent == [command]
    assert returning.robot.sent_once == [command[0]]
    await returning.settle()
    assert returning.core.refreshes == 1
    # One live read follows it.
    assert returning.robot.requests[2:] == ["live"]


@pytest.mark.parametrize(
    ("in_cleaning", "what"),
    [(3, "a clean of rooms"), (2, "a clean of zones"), (1, "a whole home clean")],
)
async def test_the_log_names_the_kind_of_the_clean(
    returning: Setup, caplog: pytest.LogCaptureFixture, in_cleaning: int, what: str
) -> None:
    answers(returning, state=6, in_cleaning=in_cleaning)

    assert await back(returning) == ControlResult("ok")
    assert LINE.format(f"goes on with {what}") in caplog.messages


@pytest.mark.parametrize("stayed", STAYED)
@pytest.mark.parametrize("in_cleaning", [1, 2, 3])
async def test_a_clean_that_stayed_on_the_dock_goes_on(
    returning: Setup,
    caplog: pytest.LogCaptureFixture,
    stayed: dict[str, int | None],
    in_cleaning: int,
) -> None:
    """Whatever the kind of the clean, never a start and never core's way."""
    answers(returning, in_cleaning=in_cleaning, **stayed)

    assert await back(returning) == ControlResult("ok")

    assert returning.robot.requests[:2] == [READ, "control app_resume"]
    assert returning.robot.sent == [RESUME]
    assert returning.robot.sent_once == ["app_resume"]
    assert LINE.format("goes on with a clean that stayed on the dock") in (
        caplog.messages
    )
    await returning.settle()
    assert returning.core.refreshes == 1
    assert returning.robot.requests[2:] == ["live"]


async def test_core_s_older_status_does_not_count(returning: Setup) -> None:
    """Core shows a zone clean paused; the robot returns from a room clean."""
    await returning.poll(
        RETURNING
        | {
            "state": RoborockStateCode.paused,
            "in_cleaning": RoborockInCleaning.zone_clean_not_complete,
        }
    )

    assert await back(returning) == ControlResult("ok")
    assert returning.robot.sent == [ROOMS]


async def test_the_robot_is_asked_again_within_the_10_s(returning: Setup) -> None:
    await returning.manager.async_control(returning.manager.async_read_clean_status)
    returning.clock.now += 3
    assert returning.manager.status_asked_recently
    answers(returning, state=6, in_cleaning=2)

    assert await back(returning) == ControlResult("ok")

    assert returning.robot.requests.count(READ) == 2
    assert returning.robot.sent == [ZONES]


async def test_a_slow_answer_still_counts(returning: Setup) -> None:
    """11 s: past the time an answer counts as fresh for the settings."""
    returning.robot.held = {READ}
    returning.robot.gate = asyncio.Event()
    waiting = asyncio.ensure_future(back(returning))
    for _ in range(10):
        await asyncio.sleep(0)
    returning.clock.now += 11
    await returning.release()

    assert await waiting == ControlResult("ok")
    assert returning.robot.sent == [ROOMS]


# What does not go


@pytest.mark.parametrize("way", [*ON_THE_WAY, *STAYED])
@pytest.mark.parametrize("in_cleaning", [0, None, -1, 4])
async def test_without_an_open_clean_there_is_nothing_to_go_on_with(
    returning: Setup,
    caplog: pytest.LogCaptureFixture,
    way: dict[str, int | None],
    in_cleaning: int | None,
) -> None:
    """Also while core still says a clean is open."""
    answers(returning, in_cleaning=in_cleaning, **way)

    assert await back(returning) == ControlResult("refused", "nothing_to_resume")

    await returning.settle()
    assert returning.robot.sent == []
    assert returning.robot.requests == [READ]
    # Core's status is old: one read-back, so that the card stops offering it.
    assert returning.core.refreshes == 1
    assert LINE.format("refused (nothing_to_resume: no clean is open)") in (
        caplog.messages
    )
    assert LINE.format("read back asked") in caplog.messages


@pytest.mark.parametrize("state", sorted(CLEANING_STATES))
async def test_a_clean_that_runs_is_left_alone(
    returning: Setup, caplog: pytest.LogCaptureFixture, state: int
) -> None:
    answers(returning, state=state, in_cleaning=3)

    assert await back(returning) == ControlResult("ok")

    await returning.settle()
    assert returning.robot.sent == []
    assert returning.robot.requests == [READ]
    assert returning.core.refreshes == 1
    assert LINE.format("ok (already so, nothing sent)") in caplog.messages


def test_no_running_state_is_one_of_the_way_back() -> None:
    way = {values["state"] for values in ON_THE_WAY}
    assert way == {6, 10, 15, 26}
    assert not way & CLEANING_STATES


@pytest.mark.parametrize(
    "answer",
    [
        # Paused by the user in the middle of the clean: core's start goes on.
        {"state": 10, "in_returning": 0},
        {"state": 10},
        # The dock's work, on the dock, in error, asleep, no state.
        {"state": 22},
        {"state": 23},
        {"state": 8},
        # On the dock and not on a way back: core's start goes on with it.
        {"state": 8, "in_returning": 0},
        {"state": 9, "in_returning": 0},
        {"state": 100, "in_returning": 0},
        # Returning, but not resting on the dock.
        {"state": 3, "in_returning": 1},
        {"state": 12, "in_returning": 1},
        {"state": 14, "in_returning": 1},
        {"state": 22, "in_returning": 1},
        {"state": 23, "in_returning": 1},
        {"state": 12},
        {"state": 2},
        {"state": None},
    ],
)
async def test_in_any_other_state_it_is_busy(
    returning: Setup, caplog: pytest.LogCaptureFixture, answer: dict[str, int | None]
) -> None:
    answers(returning, in_cleaning=3, **answer)

    assert await back(returning) == ControlResult("refused", "robot_busy")

    await returning.settle()
    assert returning.robot.sent == []
    assert returning.core.refreshes == 1
    assert LINE.format("refused (robot_busy: not on its way to the dock)") in (
        caplog.messages
    )


# Core's status against the robot's answer: what core shows, what the robot says,
# the answer to the request, and whether core is asked for its read-back.
IDLE_ANSWER: dict[str, int | None] = {"state": 8, "in_cleaning": 0, "in_returning": 0}
CLOSED = RoborockInCleaning.complete
OPEN = RoborockInCleaning.segment_clean_not_complete


@pytest.mark.parametrize(
    ("core", "answer", "result", "asked"),
    [
        # An old way to the dock, also paused on it, and an old open clean.
        (
            {"state": RoborockStateCode.returning_home, "in_cleaning": CLOSED},
            IDLE_ANSWER,
            ControlResult("refused", "robot_busy"),
            1,
        ),
        (
            {
                "state": RoborockStateCode.paused,
                "in_cleaning": CLOSED,
                "in_returning": 1,
            },
            IDLE_ANSWER,
            ControlResult("refused", "robot_busy"),
            1,
        ),
        (
            {"state": RoborockStateCode.charging, "in_cleaning": OPEN},
            IDLE_ANSWER,
            ControlResult("refused", "robot_busy"),
            1,
        ),
        # An old stay on the dock: the card would go on offering to resume it.
        (
            {
                "state": RoborockStateCode.charging,
                "in_cleaning": OPEN,
                "in_returning": 1,
            },
            {"state": 8, "in_cleaning": 3, "in_returning": 0},
            ControlResult("refused", "robot_busy"),
            1,
        ),
        (
            {
                "state": RoborockStateCode.charging,
                "in_cleaning": OPEN,
                "in_returning": 1,
            },
            {"state": 18, "in_cleaning": 3},
            ControlResult("ok"),
            1,
        ),
        # Core says the same: a read would tell nothing new.
        (
            {"state": RoborockStateCode.charging, "in_cleaning": OPEN},
            {"state": 8, "in_cleaning": 3, "in_returning": 0},
            ControlResult("refused", "robot_busy"),
            0,
        ),
        (
            {"state": RoborockStateCode.paused, "in_cleaning": OPEN, "in_returning": 0},
            {"state": 10, "in_cleaning": 3, "in_returning": 0},
            ControlResult("refused", "robot_busy"),
            0,
        ),
        (
            {"state": RoborockStateCode.returning_home, "in_cleaning": CLOSED},
            {"state": 6, "in_cleaning": 0},
            ControlResult("refused", "nothing_to_resume"),
            0,
        ),
        (
            {
                "state": RoborockStateCode.charging,
                "in_cleaning": CLOSED,
                "in_returning": 1,
            },
            {"state": 8, "in_cleaning": 0, "in_returning": 1},
            ControlResult("refused", "nothing_to_resume"),
            0,
        ),
        (
            {"state": RoborockStateCode.segment_cleaning, "in_cleaning": OPEN},
            {"state": 18, "in_cleaning": 3},
            ControlResult("ok"),
            0,
        ),
    ],
)
async def test_core_is_asked_only_while_its_status_is_old(
    returning: Setup,
    core: dict[str, Any],
    answer: dict[str, int | None],
    result: ControlResult,
    asked: int,
) -> None:
    await returning.poll(RETURNING | core)
    returning.core.refreshes = 0
    answers(returning, **answer)

    assert await back(returning) == result

    await returning.settle()
    assert returning.robot.sent == []
    assert returning.core.refreshes == asked


async def test_refused_requests_do_not_bring_core_s_poll_forward(
    returning: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """An idle robot on its dock, as core shows it: any client may ask, in vain."""
    await returning.poll(
        RETURNING | {"state": RoborockStateCode.charging, "in_cleaning": CLOSED}
    )
    returning.core.refreshes = 0
    answers(returning, **IDLE_ANSWER)

    for _ in range(3):
        assert await back(returning) == ControlResult("refused", "robot_busy")
        returning.clock.now += 11  # past the 10 s of core's own bound

    await returning.settle()
    assert returning.robot.requests.count(READ) == 3
    assert returning.core.refreshes == 0
    assert LINE.format("read back asked") not in caplog.messages


@pytest.mark.parametrize("state", [6, 8, 18])
async def test_a_robot_being_located_is_not_sent_back(
    returning: Setup, caplog: pytest.LogCaptureFixture, state: int
) -> None:
    """By its own answer; one that cleans already needs nothing."""
    answers(returning, state=state, in_cleaning=3, in_returning=1, is_locating=1)

    result = await back(returning)

    await returning.settle()
    assert returning.robot.sent == []
    if state == 18:
        assert result == ControlResult("ok")
    else:
        assert result == ControlResult("refused", "robot_busy")
        assert LINE.format("refused (robot_busy: being located)") in caplog.messages


async def test_core_s_older_locating_does_not_count(returning: Setup) -> None:
    await returning.poll(RETURNING | {"is_locating": 1})
    answers(returning, state=6, in_cleaning=3)

    assert await back(returning) == ControlResult("ok")
    assert returning.robot.sent == [ROOMS]


def test_it_is_never_built_from_core_s_status_alone(returning: Setup) -> None:
    """Without the robot's own answer there is no command, whatever core shows."""
    context = control._context(returning.manager)
    assert context.answer is None

    with pytest.raises(ControlRefused, match="robot_busy"):
        COMMANDS["back_to_clean"].build(context, {})


@pytest.mark.parametrize("error", [RobotTimeout("silent"), ValueError("broken")])
async def test_without_an_answer_nothing_goes(
    returning: Setup, caplog: pytest.LogCaptureFixture, error: Exception
) -> None:
    returning.robot.errors[READ] = [error]

    assert await back(returning) == ControlResult("unavailable")

    await returning.settle()
    assert returning.robot.sent == []
    assert returning.core.refreshes == 0
    why = f"unavailable (the read before it failed: {type(error).__name__})"
    assert LINE.format(why) in caplog.messages


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (ControlTimeout("a control request timed out"), "timeout"),
        (ControlAnswerError("RoborockException"), "failed"),
    ],
)
async def test_a_command_that_does_not_go_through_is_not_sent_again(
    returning: Setup, error: Exception, code: Any
) -> None:
    returning.robot.errors["control"] = [error]

    assert await back(returning) == ControlResult(code)
    await returning.settle()

    assert returning.robot.sent == [ROOMS]
    # It may have been carried out: look where the robot goes.
    assert returning.robot.requests[2:] == ["live"] * (code == "timeout")
    assert returning.core.refreshes == 0


async def test_a_resume_on_the_dock_without_an_answer_is_not_sent_again(
    returning: Setup,
) -> None:
    answers(returning, in_cleaning=3, **STAYED[0])
    returning.robot.errors["control"] = [ControlTimeout("a control request timed out")]

    assert await back(returning) == ControlResult("timeout")

    await returning.settle()
    assert returning.robot.sent == [RESUME]


# On the simulated vacuum


@pytest.mark.parametrize(
    ("task", "command"),
    [
        (RoborockInCleaning.segment_clean_not_complete, ROOMS),
        (RoborockInCleaning.zone_clean_not_complete, ZONES),
        (RoborockInCleaning.global_clean_not_complete, WHOLE_HOME),
    ],
)
async def test_it_reaches_the_simulated_robot(
    hass: HomeAssistant,
    simulated: Simulated,
    monkeypatch: pytest.MonkeyPatch,
    task: RoborockInCleaning,
    command: tuple[str, object],
) -> None:
    """The raw answer of the robot, over the real source and core's channel."""
    monkeypatch.setattr(manager_module, "ACTION_READ_DELAY_SECONDS", 0)
    vacuum = simulated.vacuum
    vacuum.clean_task = task
    vacuum.status.state = RoborockStateCode.returning_home
    [manager] = async_get_managers(hass)
    before = len(vacuum.sent)

    assert await async_control(manager, "back_to_clean", {}) == ControlResult("ok")

    asked = [method for method, _ in vacuum.sent[before:]]
    assert asked[:2] == ["get_status", command[0]]
    writes = [item for item in vacuum.sent[before:] if item[0] in WRITES]
    assert writes == [command]
    check_received(vacuum)
    await hass.async_block_till_done(wait_background_tasks=True)


@pytest.mark.parametrize(
    "state", [RoborockStateCode.charging, RoborockStateCode.charging_complete]
)
async def test_a_stay_on_the_dock_reaches_the_simulated_robot(
    hass: HomeAssistant,
    simulated: Simulated,
    monkeypatch: pytest.MonkeyPatch,
    state: RoborockStateCode,
) -> None:
    """With the empty object the app sends, which the library would make a list."""
    monkeypatch.setattr(manager_module, "ACTION_READ_DELAY_SECONDS", 0)
    vacuum = simulated.vacuum
    vacuum.clean_task = RoborockInCleaning.segment_clean_not_complete
    vacuum.status.state = state
    vacuum.stayed_on_dock = True
    [manager] = async_get_managers(hass)
    before = len(vacuum.sent)

    assert await async_control(manager, "back_to_clean", {}) == ControlResult("ok")

    writes = [item for item in vacuum.sent[before:] if item[0] in WRITES]
    assert writes == [("app_resume", {})]
    check_received(vacuum)
    await hass.async_block_till_done(wait_background_tasks=True)
