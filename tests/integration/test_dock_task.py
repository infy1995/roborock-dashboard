"""What the dock does while the robot says it washes the mop (``dock_task``).

Core's own coordinator on the simulated vacuum: the robot's ``wash_status`` comes
only with core's polls, its state also with a push, so the number core holds may
be of an earlier job. The rule itself is in ``tests/parsing/test_dock_task.py``.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard.const import STATE_REFRESH_SPACING_SECONDS
from custom_components.roborock_dashboard.manager import (
    VacuumManager,
    async_get_managers,
)
from custom_components.roborock_dashboard.util import short_id
from tests.sim.core import Simulated
from tests.sim.vacuum import DUID, PARAM_ERROR, RobotError, SimulatedVacuum

PACKAGE = "custom_components.roborock_dashboard"
LINE = f"Dock work of {short_id(DUID)}"
NO_TELL = LINE + ": the refresh does not tell it ({})"

WASHING = RoborockStateCode.washing_the_mop
CHARGING = RoborockStateCode.charging
# The robot's ``wash_status``: the job in the high byte, its step in the low one.
TRAY = 1538
TRAY_DONE = 1536
TANK = 2306
MOP = 2562


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    vacuum = SimulatedVacuum()
    vacuum.clean_task = RoborockInCleaning.complete
    return vacuum


class Dock:
    """The dock's jobs on the simulated vacuum, as core polls and hears of them."""

    def __init__(
        self, hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
    ) -> None:
        self.hass = hass
        self.vacuum = simulated.vacuum
        self.coordinator = simulated.coordinator
        self.freezer = freezer
        self.manager: VacuumManager
        [self.manager] = async_get_managers(hass)
        # What clients heard, in order, as it changed.
        self.heard: list[str | None] = [self.task]
        self.manager.add_live_listener(self._hear)

    def _hear(self, live: Any, _events: Any) -> None:
        if live.dock_task != self.heard[-1]:
            self.heard.append(live.dock_task)

    @property
    def task(self) -> str | None:
        return self.manager.live.dock_task

    def push(self, state: RoborockStateCode) -> None:
        """The robot's state changes and it pushes that; no ``wash_status`` with it."""
        self.vacuum.status.state = state
        self.vacuum.push()

    async def poll(self, wash_status: int) -> None:
        """Core polls: the robot's ``wash_status`` is this now."""
        self.vacuum.status.wash_status = wash_status
        await self.coordinator.async_refresh()
        await self.hass.async_block_till_done()

    async def refresh(self) -> None:
        """A client's refresh of core's state, past the spacing of the one before."""
        self.freezer.tick(STATE_REFRESH_SPACING_SECONDS + 1)
        assert await self.manager.async_refresh_state() == "ok"
        await self.hass.async_block_till_done()

    def within_a_poll(self, action: Callable[[], None]) -> None:
        """Do this in core's next poll, after its status and before its last reads."""

        def answer(params: Any) -> list[int]:
            self.vacuum.handle("get_sound_volume", lambda params: [50])
            action()
            return [50]

        self.vacuum.handle("get_sound_volume", answer)

    async def second_tray(self) -> None:
        """A tray clean after another, with no poll between: the same number."""
        self.push(WASHING)
        await self.poll(TRAY)
        assert self.task == "clean_tray"
        self.push(CHARGING)
        self.push(WASHING)
        assert self.task is None


@pytest.fixture
def dock(
    hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
) -> Dock:
    return Dock(hass, simulated, freezer)


async def test_a_job_is_named_from_core_s_poll_and_ends_with_the_push(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    dock.push(WASHING)
    assert dock.task is None
    await dock.poll(TRAY)
    assert dock.task == "clean_tray"
    dock.push(CHARGING)
    assert dock.task is None
    await dock.poll(TRAY_DONE)

    assert dock.heard == [None, "clean_tray", None]
    # On change, not on every update.
    assert caplog.messages.count(f"{LINE}: clean_tray") == 1
    assert caplog.messages.count(f"{LINE}: none of its own") == 1
    assert DUID not in caplog.text


async def test_a_wash_of_the_mop_is_no_task(dock: Dock) -> None:
    dock.push(WASHING)
    await dock.poll(MOP)
    assert dock.task is None


async def test_the_next_job_is_not_named_after_the_one_before(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    dock.push(WASHING)
    await dock.poll(TRAY)
    dock.push(CHARGING)
    dock.push(WASHING)  # the tank; core still holds the number of the tray
    assert dock.task is None
    assert f"{LINE}: the wash status is of a job that is over" in caplog.messages
    await dock.poll(TANK)

    assert dock.task == "drain_tank"
    assert dock.heard == [None, "clean_tray", None, "drain_tank"]
    assert f"{LINE}: core has a new wash status" in caplog.messages


async def test_a_poll_after_the_job_forgets_its_number(dock: Dock) -> None:
    dock.push(WASHING)
    await dock.poll(TRAY)
    dock.push(CHARGING)
    await dock.poll(TRAY_DONE)
    dock.push(WASHING)
    await dock.poll(TRAY)
    assert dock.task == "clean_tray"


@pytest.mark.parametrize("first", [None, MOP - 1])
async def test_a_step_read_after_the_washing_ended_names_no_later_job(
    dock: Dock, first: int | None
) -> None:
    """A robot that tells the step of a job a while after it left washing."""
    dock.push(WASHING)
    if first is not None:
        await dock.poll(first)
    dock.push(CHARGING)
    await dock.poll(TRAY)

    dock.push(WASHING)

    assert dock.task is None
    await dock.poll(MOP)
    await dock.poll(TANK)
    assert dock.heard == [None, "drain_tank"]


async def test_a_number_left_from_before_the_start_names_nothing(
    hass: HomeAssistant, dock: Dock, simulated: Simulated
) -> None:
    dock.push(WASHING)
    await dock.poll(TRAY)
    dock.push(CHARGING)
    assert await hass.config_entries.async_reload(simulated.entry.entry_id)
    await hass.async_block_till_done()
    [manager] = async_get_managers(hass)
    assert manager is not dock.manager

    dock.push(WASHING)

    assert manager.live.dock_task is None


async def test_push_within_one_poll(dock: Dock) -> None:
    dock.push(WASHING)
    await dock.poll(TRAY)

    def another_job() -> None:
        dock.push(CHARGING)
        dock.push(WASHING)

    dock.within_a_poll(another_job)
    await dock.poll(TRAY)

    # Core's poll ended with "washing" and a number it read before the new job.
    assert dock.coordinator.last_update_state == WASHING.name
    assert dock.coordinator.properties_api.status.wash_status == TRAY
    assert dock.task is None
    assert dock.heard == [None, "clean_tray", None]


async def test_a_second_tray_clean_is_named_after_a_refresh_of_ours(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    await dock.second_tray()
    # A poll of core's own may have begun before this job.
    await dock.poll(TRAY)
    assert dock.task is None

    await dock.refresh()

    assert dock.task == "clean_tray"
    assert dock.heard == [None, "clean_tray", None, "clean_tray"]
    assert (
        f"{LINE}: the wash status is of this work, core read it again"
        in caplog.messages
    )
    # It ends as any other, and its number is old again.
    dock.push(CHARGING)
    dock.push(WASHING)
    assert dock.task is None


async def test_a_refresh_begun_before_the_second_job_does_not_name_it(
    dock: Dock,
) -> None:
    dock.push(WASHING)
    await dock.poll(TRAY)
    dock.push(CHARGING)
    dock.within_a_poll(lambda: dock.push(WASHING))

    await dock.refresh()

    assert dock.vacuum.status.state is WASHING
    assert dock.task is None


async def test_a_refresh_that_core_hid_as_failed_does_not_name_it(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    await dock.second_tray()

    def fail(params: Any) -> list[int]:
        # A push meanwhile brings new data of core's, and is no answer of a poll.
        dock.vacuum.status.battery -= 1
        dock.vacuum.push()
        raise RobotError(PARAM_ERROR)

    # Every time: the library asks again over its other connection.
    dock.vacuum.handle("get_sound_volume", fail)
    await dock.refresh()

    # Core says nothing of the failure: it hides it for two minutes.
    assert dock.coordinator.last_update_success is True
    assert NO_TELL.format("core's refresh failed") in caplog.messages
    assert dock.task is None
    dock.vacuum.handle("get_sound_volume", lambda params: [50])
    # The next one that goes through does.
    await dock.refresh()
    assert dock.task == "clean_tray"


async def test_a_refresh_during_which_the_washing_ended_does_not_name_it(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    await dock.second_tray()

    def another_job() -> None:
        dock.push(CHARGING)
        dock.push(WASHING)

    dock.within_a_poll(another_job)
    await dock.refresh()

    assert dock.task is None
    assert NO_TELL.format("the robot stopped washing meanwhile") in caplog.messages


async def test_a_tray_clean_without_a_clean_asks_the_robot_for_nothing(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    before = len(dock.vacuum.sent)
    active: list[bool] = []
    dock.manager.add_live_listener(lambda live, _events: active.append(live.active))

    dock.push(WASHING)
    dock.freezer.tick(30)
    await dock.poll(TRAY)
    assert dock.task == "clean_tray"
    dock.freezer.tick(30)
    dock.push(CHARGING)
    await dock.hass.async_block_till_done()
    dock.freezer.tick(30)
    await dock.poll(TRAY_DONE)

    assert active
    assert not any(active)
    asked = [method for method, _ in dock.vacuum.sent[before:]]
    assert "get_rt_clean_detail" not in asked
    # Core's two polls and no refresh that we asked for. Told by a read that only a
    # poll has, as a newer library reads the status by itself after some pushes.
    assert asked.count("get_consumable") == 2
    assert not [m for m in caplog.messages if "after dock work" in m]
