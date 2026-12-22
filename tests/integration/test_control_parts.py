"""The row ``reset_part``: a part's counter starts again.

What the robot gets, compared with the app plugin (``reset_consumable`` with the
one counter), for which parts it goes, that the robot's state does not hold it
back (the app does not check it), and that it leaves alone what is known of the
cleaning settings.
"""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

import pytest
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import RoborockStateCode

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import CONTROL_SPACING_SECONDS
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    PART_FIELDS,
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
# The answers the card is tested against.
ANSWERS = json.loads(
    (Path(__file__).parents[1] / "fixtures" / "websocket" / "commands.json").read_text(
        encoding="utf-8"
    )
)["answers"]["control"]["reset_part"]
LINE = "Control reset_part of " + SHORT + ": {}"
# Charging, vac and mop: max, the slider at 225, standard, one pass.
DOCKED: dict[str, Any] = {
    "state": RoborockStateCode.charging,
    "in_cleaning": RoborockInCleaning.complete,
    "fan_power": 104,
    "water_box_mode": 225,
    "mop_mode": 300,
    "repeat": 1,
}
# The card's part and the robot's counter, written out: what goes to the robot.
COUNTERS = {
    "filter": "filter_work_time",
    "main_brush": "main_brush_work_time",
    "side_brush": "side_brush_work_time",
    "sensor": "sensor_dirty_time",
    "strainer": "strainer_work_times",
    "dock_brush": "cleaning_brush_work_times",
}


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


@pytest.fixture
async def docked(setup: Setup) -> Setup:
    """A Saros 10R on its dock whose every counter core knows; nothing in flight."""
    setup.robot.refs = []
    setup.robot.camera = 0x400
    setup.robot.sequence = 0
    setup.robot.control_features = ControlFeatures(
        segment_clean_options=True,
        clean_modes=SAROS_10R,
        model="roborock.vacuum.a144",
    )
    setup.core.properties_api.consumables = SimpleNamespace(
        # 0 is a counter too: a part that was just reset.
        **{name: 1000 * index for index, name in enumerate(COUNTERS.values())}
    )
    await setup.poll(DOCKED)
    return setup


async def send(setup: Setup, part: str = "main_brush") -> ControlResult:
    async with asyncio.timeout(5):
        return await async_control(setup.manager, "reset_part", {"part": part})


async def set_fan(setup: Setup, option: str) -> None:
    data = {"setting": "fan", "option": option}
    async with asyncio.timeout(5):
        answer = await async_control(setup.manager, "set_setting", data)
    assert answer == ControlResult("ok")
    setup.clock.now += CONTROL_SPACING_SECONDS


def resets(setup: Setup) -> list[tuple[str, object]]:
    return [item for item in setup.robot.sent if item[0] == "reset_consumable"]


# What goes


def test_the_row_sends_only_the_reset() -> None:
    assert COMMANDS["reset_part"].sends == frozenset({"reset_consumable"})
    assert COUNTERS == PART_FIELDS


@pytest.mark.parametrize(("part", "counter"), COUNTERS.items())
async def test_each_part_resets_its_one_counter(
    docked: Setup, caplog: pytest.LogCaptureFixture, part: str, counter: str
) -> None:
    before = list(docked.robot.requests)

    answer = await send(docked, part)
    await docked.settle()

    assert answer.payload() == ANSWERS["ok"]
    assert docked.robot.sent == [("reset_consumable", [counter])]
    # One read-back by core; nothing is read of ours first.
    assert docked.core.refreshes == 1
    assert docked.robot.requests[len(before) :].count("sequence") == 0
    assert LINE.format(f"counter {counter}") in caplog.messages
    assert LINE.format("sent (reset_consumable)") in caplog.messages
    assert LINE.format("read back asked") in caplog.messages
    assert LINE.format("ok") in caplog.messages
    # A counter starts no clean.
    assert docked.manager.start_watched is False


# What is refused


@pytest.mark.parametrize("value", [None, "1000", True, 1.5])
async def test_a_part_without_a_counter_is_not_offered(
    docked: Setup, caplog: pytest.LogCaptureFixture, value: object
) -> None:
    docked.core.properties_api.consumables.strainer_work_times = value

    assert (await send(docked, "strainer")).payload() == ANSWERS["refused"]

    assert docked.robot.sent == []
    assert docked.core.refreshes == 0
    assert LINE.format("refused (not_offered: no counter)") in caplog.messages


async def test_a_vacuum_without_counters_is_not_offered(docked: Setup) -> None:
    del docked.core.properties_api.consumables

    assert await send(docked) == ControlResult("refused", "not_offered")
    assert docked.robot.sent == []


# The robot's state does not hold it back


@pytest.mark.parametrize(
    "values",
    [
        {"state": RoborockStateCode.error},
        {
            "state": RoborockStateCode.cleaning,
            "in_cleaning": RoborockInCleaning.global_clean_not_complete,
        },
        {"state": RoborockStateCode.updating},
        {"is_locating": 1},
        {"fan_power": None},
    ],
    ids=["error", "cleaning", "updating", "locating", "no suction"],
)
async def test_the_state_of_the_robot_is_not_checked(
    docked: Setup, values: dict[str, Any]
) -> None:
    await docked.poll(DOCKED | values)

    assert await send(docked) == ControlResult("ok")

    assert docked.robot.sent == [("reset_consumable", ["main_brush_work_time"])]


# One at a time, and once


async def test_a_second_reset_within_the_spacing_waits(
    docked: Setup, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0.05)

    assert await send(docked) == ControlResult("ok")
    assert not [line for line in caplog.messages if " after the last one" in line]
    assert await send(docked, "filter") == ControlResult("ok")

    assert [line for line in caplog.messages if " after the last one" in line]
    assert [params for _, params in resets(docked)] == [
        ["main_brush_work_time"],
        ["filter_work_time"],
    ]


@pytest.mark.parametrize(
    ("error", "code", "why"),
    [
        (
            ControlTimeout("a control request timed out"),
            "timeout",
            "timeout (the robot did not answer)",
        ),
        (
            ControlAnswerError("RoborockException"),
            "failed",
            "failed (RoborockException)",
        ),
    ],
)
async def test_a_reset_that_does_not_go_through_is_not_retried_nor_read_back(
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception,
    code: str,
    why: str,
) -> None:
    docked.robot.errors["control"] = [error]

    assert await send(docked) == ControlResult(code)  # type: ignore[arg-type]
    await docked.settle()
    await docked.poll(DOCKED)

    assert len(resets(docked)) == 1
    assert docked.core.refreshes == 0
    assert LINE.format(why) in caplog.messages


# A counter is no cleaning setting


@pytest.mark.parametrize("silent", [False, True], ids=["ok", "timeout"])
async def test_a_reset_keeps_what_is_known_of_the_settings(
    docked: Setup, monkeypatch: pytest.MonkeyPatch, silent: bool
) -> None:
    # A value our control set and core does not show yet: it stays held.
    await set_fan(docked, "103")
    held = docked.manager.known_codes(), docked.manager.known_codes(unsure=True)
    assert held[0][0] == 103
    refreshed = Mock(wraps=docked.manager.refresh_cleaning)
    monkeypatch.setattr(docked.manager, "refresh_cleaning", refreshed)
    if silent:
        docked.robot.errors["control"] = [ControlTimeout("a control timed out")]

    expected = ControlResult("timeout" if silent else "ok")
    assert await send(docked) == expected

    assert (
        docked.manager.known_codes(),
        docked.manager.known_codes(unsure=True),
    ) == held
    refreshed.assert_not_called()


@pytest.mark.parametrize("silent", [False, True], ids=["ok", "timeout"])
async def test_a_reset_keeps_our_own_answer_of_a_moment_ago(
    docked: Setup, silent: bool
) -> None:
    async with asyncio.timeout(5):
        assert await docked.manager.async_read_cleaning() == "ok"
    answer = docked.manager.clean_status
    assert answer is not None
    if silent:
        docked.robot.errors["control"] = [ControlTimeout("a control timed out")]

    expected = ControlResult("timeout" if silent else "ok")
    assert await send(docked) == expected

    assert docked.manager.clean_status is answer


# On the simulated vacuum


async def test_only_a_request_resets_a_counter_of_the_robot(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    """Over the real source: once, on the request; never on an update or a reload."""
    counters = simulated.coordinator.properties_api.consumables
    simulated.vacuum.consumables.main_brush_work_time = 246 * 3600
    simulated.vacuum.consumables.filter_work_time = 42 * 3600
    await simulated.coordinator.async_refresh()
    assert counters.main_brush_work_time == 246 * 3600

    def writes() -> list[tuple[str, Any]]:
        return [item for item in simulated.vacuum.sent if item[0] in WRITES]

    simulated.vacuum.push()
    assert await hass.config_entries.async_reload(simulated.entry.entry_id)
    await hass.async_block_till_done()
    # The vacuum goes and comes back.
    simulated.coordinator.async_set_update_error(TimeoutError())
    await hass.async_block_till_done()
    await simulated.coordinator.async_refresh()
    assert simulated.coordinator.last_update_success
    assert writes() == []

    [manager] = async_get_managers(hass)
    answer = await async_control(manager, "reset_part", {"part": "main_brush"})

    assert answer == ControlResult("ok")
    await simulated.coordinator.async_refresh()
    assert writes() == [("reset_consumable", ["main_brush_work_time"])]
    # The robot's own answer: that counter started again, the others did not.
    assert counters.main_brush_work_time == 0
    assert counters.filter_work_time == 42 * 3600
    check_received(simulated.vacuum)
