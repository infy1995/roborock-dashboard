"""A patrol and a drive by hand on the simulated vacuum, with core's real code.

On patrol the robot reports a map without its number (flag 63), which core and the
library take for no map. The picture of the last map stays in the live payload;
everything that needs the current map sees none.
"""

from __future__ import annotations

import logging
from pathlib import Path

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from roborock import RoborockStateCode

from custom_components.roborock_dashboard.const import PATROL_MAP_SECONDS
from custom_components.roborock_dashboard.control import ControlResult, async_control
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.map_view import MapDrawingNone
from custom_components.roborock_dashboard.parsing import MapDrawing
from tests.sim.core import Simulated
from tests.sim.history import build_history
from tests.sim.script import Script
from tests.sim.vacuum import SimulatedVacuum

pytestmark = pytest.mark.timeout(30)

LOGGER = "custom_components.roborock_dashboard"
SHORT = "...0001"
FOUND = f"Map entity of {SHORT}: found"
KEPT = f"Map entity of {SHORT}: found, the map from before the patrol"
NO_MAP = f"Map entity of {SHORT}: no map"
REFUSED = ControlResult("refused", "robot_busy")


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=LOGGER)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    vacuum = SimulatedVacuum()
    build_history(vacuum, 7)
    return vacuum


def told(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [line for line in caplog.messages if line.startswith("Map entity of")]


async def change_is_refused(manager: VacuumManager, vacuum: SimulatedVacuum) -> None:
    """A change of a cleaning setting sends nothing; the history may go on reading."""
    before = len(vacuum.sent)
    data = {"setting": "fan", "option": "102"}
    assert await async_control(manager, "set_setting", data) == REFUSED
    assert [m for m, _ in vacuum.sent[before:] if not m.startswith("get_")] == []


async def test_the_last_map_stays_on_patrol_and_nothing_else_of_it(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    script = Script(hass, simulated, freezer)
    await script.settle()
    manager = script.manager()
    before = manager.live
    plan = manager.map_drawing()
    assert isinstance(plan, MapDrawing)
    assert before.map_drawing is not None
    assert before.map_drawing.map == 0
    assert before.map_entity is not None
    assert before.map_rooms_version is not None
    assert before.obstacles is not None
    limits = before.map_limits
    assert limits is not None
    assert [len(limits.no_go), len(limits.no_mop), len(limits.walls)] == [2, 1, 1]

    await script.patrol()

    live = manager.live
    assert live.state == "patrol"
    assert not live.active
    assert live.map_entity == before.map_entity
    assert (before.map_before_patrol, live.map_before_patrol) == (False, True)
    assert (live.map_rooms_version, live.obstacles, live.rooms) == (None, None, {})
    assert live.map_limits is None
    assert live.map_drawing == manager.map_view.drawn
    assert live.map_drawing != before.map_drawing
    held = manager.map_drawing()
    assert isinstance(held, MapDrawing)
    assert (held.cells, held.dock) == (plan.cells, plan.dock)
    assert (held.robot, held.route, held.no_go) == (None, None, None)
    # Nobody else is told a current map.
    assert manager.source.current_map_flag() is None
    assert told(caplog) == [KEPT]
    await change_is_refused(manager, simulated.vacuum)

    await script.back_from_patrol()

    live = manager.live
    assert (live.map_entity, live.map_rooms_version) == (
        before.map_entity,
        before.map_rooms_version,
    )
    assert live.obstacles is not None
    assert not live.map_before_patrol
    assert live.map_limits == limits
    assert not manager.map_view.held
    assert live.map_drawing is not None
    # A push tells the new state before the poll that tells the map again: it stays.
    assert told(caplog) == [KEPT, FOUND]
    assert not simulated.vacuum.unknown_commands()


async def test_the_same_flag_after_a_patrol_is_no_map_only_after_a_while(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    script = Script(hass, simulated, freezer)
    await script.settle()
    await script.patrol()
    script.status.state = RoborockStateCode.returning_home
    await script.wait(30)
    live = script.manager().live
    assert live.state == "returning_home"
    assert live.map_entity is not None
    assert live.map_before_patrol
    assert live.map_drawing is not None
    assert script.manager().map_view.held
    # The picture and the drawing only: nothing else has a map.
    assert (live.map_rooms_version, live.obstacles, live.rooms) == (None, None, {})
    assert told(caplog) == [KEPT]
    await script.wait(PATROL_MAP_SECONDS)
    await script.wait(30)
    live = script.manager().live
    assert (live.map_entity, live.map_before_patrol) == (None, False)
    assert live.map_drawing is None
    assert script.manager().map_drawing() == MapDrawingNone("no_map")
    assert told(caplog) == [KEPT, NO_MAP]


async def test_a_drive_by_hand_keeps_the_map_and_refuses_a_change(
    hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
) -> None:
    script = Script(hass, simulated, freezer)
    await script.settle()
    manager = script.manager()
    before = manager.live
    await script.drive_by_hand()
    assert manager.live.state == "manual_mode"
    assert not manager.live.active
    assert manager.live.map_entity == before.map_entity
    assert manager.live.map_rooms_version is not None
    await change_is_refused(manager, simulated.vacuum)
