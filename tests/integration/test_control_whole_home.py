"""The row ``whole_home``: a clean of the whole home, as the app starts it.

What the robot gets, compared with the app plugin (``app_start`` with no extra
mop pass, in every mode), and the checks before it: the robot waits, no clean is
open (the same command would resume one) and no start of ours is watched. After
it the robot's next state begins the clean, as for rooms.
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

from custom_components.roborock_dashboard.const import CONTROL_SPACING_SECONDS
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlFeatures,
    ControlTimeout,
)
from tests.parsing.test_clean_modes import SAROS_10R
from tests.photo_robot import SHORT, Setup
from tests.sim.commands import WRITES, check_received
from tests.sim.core import Simulated

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Control whole_home of " + SHORT + ": {}"
# Charging, vac and mop: max, the slider at 225, standard, one pass.
DOCKED: dict[str, Any] = {
    "state": RoborockStateCode.charging,
    "in_cleaning": RoborockInCleaning.complete,
    "fan_power": 104,
    "water_box_mode": 225,
    "mop_mode": 300,
    "repeat": 1,
}
START = ("app_start", [{"clean_mop": 0}])
STATES = (
    RoborockStateCode.idle,
    RoborockStateCode.charging,
    RoborockStateCode.charging_complete,
    RoborockStateCode.charger_disconnected,
)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


@pytest.fixture
async def docked(setup: Setup) -> Setup:
    """A Saros 10R on its dock, without a map, nothing in flight."""
    setup.robot.refs = []
    setup.robot.camera = 0x400
    setup.robot.control_features = ControlFeatures(
        segment_clean_options=True,
        clean_modes=SAROS_10R,
        model="roborock.vacuum.a144",
        is_exact_custom_mode_supported=True,
    )
    await setup.poll(DOCKED)
    return setup


async def send(setup: Setup) -> ControlResult:
    async with asyncio.timeout(5):
        return await async_control(setup.manager, "whole_home", {})


def test_the_row_sends_only_the_start() -> None:
    rule = COMMANDS["whole_home"]
    assert rule.sends == frozenset({"app_start"})
    assert rule.cleaning is False


@pytest.mark.parametrize("state", STATES)
async def test_a_waiting_robot_gets_the_start(
    docked: Setup, caplog: pytest.LogCaptureFixture, state: RoborockStateCode
) -> None:
    # Also without a suction in the status: the command carries no setting.
    await docked.poll(DOCKED | {"state": state, "fan_power": None})

    assert await send(docked) == ControlResult("ok")
    await docked.settle()

    assert docked.robot.sent == [START]
    assert docked.robot.sent_once == ["app_start"]
    assert docked.core.refreshes == 1
    assert docked.manager.start_watched is True
    assert LINE.format("the whole home") in caplog.messages
    assert LINE.format("sent (app_start)") in caplog.messages


async def test_in_custom_mode_the_same_command_goes(docked: Setup) -> None:
    custom = {"fan_power": 106, "water_box_mode": 204, "mop_mode": 302}
    await docked.poll(DOCKED | custom)

    assert await send(docked) == ControlResult("ok")
    assert docked.robot.sent == [START]


@pytest.mark.parametrize(
    ("values", "detail"),
    [
        *(
            ({"state": state}, f"state {state.name}")
            for state in RoborockStateCode
            if state not in STATES
        ),
        ({"state": None}, "no state"),
        # The same command would go on with that clean, or end it.
        *(
            ({"state": state, "in_cleaning": task}, "a clean is open")
            for state in STATES
            for task in (
                RoborockInCleaning.global_clean_not_complete,
                RoborockInCleaning.zone_clean_not_complete,
                RoborockInCleaning.segment_clean_not_complete,
                RoborockInCleaning.unknown,
            )
        ),
        (
            {
                "state": RoborockStateCode.paused,
                "in_cleaning": RoborockInCleaning.global_clean_not_complete,
            },
            "state paused",
        ),
        ({"is_locating": 1}, "being located"),
    ],
)
async def test_a_robot_that_does_not_wait_is_robot_busy(
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    values: dict[str, Any],
    detail: str,
) -> None:
    await docked.poll(DOCKED | values)

    assert await send(docked) == ControlResult("refused", "robot_busy")

    assert docked.robot.sent == []
    assert docked.manager.start_watched is False
    assert LINE.format(f"refused (robot_busy: {detail})") in caplog.messages


async def test_a_second_start_while_the_first_is_watched_is_robot_busy(
    docked: Setup,
) -> None:
    assert await send(docked) == ControlResult("ok")
    docked.clock.now += CONTROL_SPACING_SECONDS

    assert await send(docked) == ControlResult("refused", "robot_busy")
    assert docked.robot.sent == [START]


@pytest.mark.parametrize("state", STATES)
async def test_the_clean_begins_at_the_robot_s_next_state(
    docked: Setup, state: RoborockStateCode
) -> None:
    waiting = DOCKED | {"state": state}
    await docked.poll(waiting)
    assert await send(docked) == ControlResult("ok")

    await docked.poll(waiting, seconds=5)
    assert docked.manager.live.active is False
    # It fits the mop on its dock first; core reports no clean yet.
    await docked.poll(
        DOCKED | {"state": RoborockStateCode.attaching_the_mop}, seconds=5
    )

    assert docked.manager.live.active is True


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (ControlTimeout("a control request timed out"), "timeout"),
        (ControlAnswerError("RoborockException"), "failed"),
    ],
)
async def test_a_start_that_did_not_go_through_is_not_sent_again(
    docked: Setup, error: Exception, code: str
) -> None:
    docked.robot.errors["control"] = [error]

    assert await send(docked) == ControlResult(code)  # type: ignore[arg-type]
    assert docked.manager.start_watched is False
    await docked.poll(DOCKED, seconds=3600)
    await docked.reload()
    await docked.poll(DOCKED)

    assert docked.robot.sent == [START]


async def test_the_simulated_robot_takes_the_start(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    """Over the real source and library."""
    [manager] = async_get_managers(hass)

    assert await async_control(manager, "whole_home", {}) == ControlResult("ok")

    writes = [item for item in simulated.vacuum.sent if item[0] in WRITES]
    assert writes == [START]
    check_received(simulated.vacuum)
