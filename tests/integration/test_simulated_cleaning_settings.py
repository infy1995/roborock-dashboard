"""The cleaning settings of a robot with the water slider, through core's own status.

Such a robot pushes old water levels (201-203, 208) that its slider cannot name. The
library drops them and reads the status back about 1 s after a push of the suction or
the water, which also brings the route, as the robot never pushes that.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from homeassistant.core import HomeAssistant
from roborock.devices.traits.v1 import status as status_trait
from roborock.roborock_message import (
    RoborockDataProtocol,
    RoborockMessage,
    RoborockMessageProtocol,
)

from custom_components.roborock_dashboard.control import ControlResult, async_control
from custom_components.roborock_dashboard.manager import (
    VacuumManager,
    async_get_managers,
)
from tests.sim.core import Simulated
from tests.sim.vacuum import SimulatedVacuum

# Of the feature string and of the feature number: the slider, and the routes.
WATER_SLIDE_BIT = 106
ROUTES_BIT = 18


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Each test gets a configuration folder of its own (see ``simulated``)."""
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    """A robot with the slider at step 15 (235), in vac and mop."""
    vacuum = SimulatedVacuum().with_dock()
    flags = vacuum.app_init.new_feature_info_str
    bits = int(flags, 16) | 1 << WATER_SLIDE_BIT
    vacuum.app_init.new_feature_info_str = f"{bits:0{len(flags)}x}"
    vacuum.app_init.new_feature_info |= 1 << ROUTES_BIT
    vacuum.status.fan_power = 104
    vacuum.status.water_box_mode = 235
    vacuum.status.mop_mode = 300
    return vacuum


def push(vacuum: SimulatedVacuum, fan: int, water: int) -> None:
    dps = {
        str(int(RoborockDataProtocol.FAN_POWER)): fan,
        str(int(RoborockDataProtocol.WATER_BOX_MODE)): water,
    }
    vacuum.mqtt_channel.notify_subscribers(
        RoborockMessage(
            protocol=RoborockMessageProtocol.GENERAL_RESPONSE,
            payload=json.dumps({"dps": dps, "t": 1}).encode(),
        )
    )


def shown(manager: VacuumManager) -> dict[str, int | None]:
    cleaning = manager.live.cleaning
    assert cleaning is not None
    return {row.key: row.current for row in cleaning.settings}


async def test_a_pushed_old_level_is_neither_shown_nor_sent(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    [manager] = async_get_managers(hass)
    vacuum = simulated.vacuum
    assert shown(manager)["water"] == 235

    push(vacuum, 103, 202)
    assert (shown(manager)["fan"], shown(manager)["water"]) == (103, 235)

    assert await async_control(
        manager, "set_setting", {"setting": "mode", "option": "mop"}
    ) == ControlResult("ok")
    [sent] = [params for name, params in vacuum.sent if name == "set_clean_motor_mode"]
    assert sent[0]["water_box_mode"] == 235


@pytest.mark.parametrize("before", [235, 200], ids=["another step", "water off"])
async def test_a_mode_button_sends_the_robot_s_step_right_after_the_app_changed_it(
    hass: HomeAssistant, simulated: Simulated, before: int
) -> None:
    """The library drops the push, so core shows the old step until it reads it back."""
    [manager] = async_get_managers(hass)
    vacuum = simulated.vacuum
    status = simulated.coordinator.properties_api.status
    status.water_box_mode = before
    vacuum.status.water_box_mode = 240
    push(vacuum, 104, 203)
    assert status.water_box_mode == before

    data = {"setting": "mode", "option": "mop"}
    assert await async_control(manager, "set_setting", data) == ControlResult("ok")

    [sent] = [params for name, params in vacuum.sent if name == "set_clean_motor_mode"]
    assert sent[0]["water_box_mode"] == 240


async def test_the_library_s_read_back_brings_the_route_the_robot_has(
    hass: HomeAssistant, simulated: Simulated, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Shown through the push that still has the old route, then core's own counts."""
    # The clock is frozen, so a wait would never end.
    monkeypatch.setattr(status_trait, "_STATUS_REFRESH_DELAY", 0)
    # Core's own read-back of a control may come up to 10 s later.
    monkeypatch.setattr(simulated.coordinator, "async_request_refresh", AsyncMock())
    [manager] = async_get_managers(hass)
    status = simulated.coordinator.properties_api.status
    data = {"setting": "mode", "option": "mop", "last": {"route": 301}}
    assert await async_control(manager, "set_setting", data) == ControlResult("ok")

    push(simulated.vacuum, 105, 202)
    # Core still has the route from before: the one that was sent stays shown.
    assert (status.mop_mode, shown(manager)["route"]) == (300, 301)

    read_back = asyncio.Event()
    status.add_update_listener(read_back.set)
    await read_back.wait()
    assert status.mop_mode == 301
    assert shown(manager)["route"] == 301
    # Core's value counts from here on.
    status.mop_mode = 303
    simulated.coordinator.async_update_listeners()
    assert shown(manager)["route"] == 303
