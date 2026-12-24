"""The starts with settings of their own on the simulated vacuum, by the websocket.

The robot is in Customize and has the start of its own for it. What the card then
shows comes from the robot's state, through core.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant

from tests.sim.core import Simulated
from tests.sim.house import KITCHEN, OFFICE
from tests.sim.script import MAP_STEP_SECONDS
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within

type Ask = Callable[..., Awaitable[dict[str, Any]]]


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    vacuum = SimulatedVacuum().with_room_settings()
    vacuum.enter_customize()
    return vacuum


@pytest.fixture
async def ask(hass: HomeAssistant, simulated: Simulated, hass_ws_client: Any) -> Ask:
    client = await hass_ws_client(hass)

    async def request(command: str, **fields: Any) -> dict[str, Any]:
        await client.send_json_auto_id(
            {
                "type": f"roborock_dashboard/{command}",
                "entity_id": simulated.vacuum_entity_id,
            }
            | fields
        )
        answer = await within(client.receive_json(), lambda: f"the {command} result")
        assert answer["success"], answer
        result: dict[str, Any] = answer["result"]
        return result

    return request


async def live_after(
    hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory, ask: Ask
) -> Any:
    """The live payload after a poll of core that also reads the map."""
    freezer.tick(MAP_STEP_SECONDS)
    await simulated.coordinator.async_refresh()
    await hass.async_block_till_done()
    return await ask("live")


async def test_rooms_start_with_their_own_settings(
    hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory, ask: Ask
) -> None:
    vacuum = simulated.vacuum
    read = await ask("room_settings")
    assert read["code"] == "ok"

    answer = await ask(
        "control",
        action="custom_rooms",
        map=read["map"],
        map_rooms_version=read["map_rooms_version"],
        settings_version=read["version"],
        segments=[OFFICE, KITCHEN],
    )

    assert answer["code"] == "ok"
    [params] = [p for name, p in vacuum.sent if name == "app_segment_clean_subdivision"]
    # The kitchen as the robot keeps it, with the field we do not know.
    [entry] = [one for one in vacuum.room_table if one["segment"] == KITCHEN]
    kept = {key: value for key, value in entry.items() if key != "segment"}
    assert [room["id"] for room in params["data"]] == [OFFICE, KITCHEN]
    assert params["data"][1].items() >= kept.items()
    live = await live_after(hass, simulated, freezer, ask)
    assert live["cleaning"]["mode"] == "custom"
    # As in a plain clean of rooms.
    assert live["task_rooms"] == [KITCHEN, OFFICE]


async def test_zones_start_with_one_set_of_settings(
    hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory, ask: Ask
) -> None:
    vacuum = simulated.vacuum
    rooms = await ask("map_rooms")
    read = await ask("room_settings")
    [mode] = [one for one in read["modes"] if one["mode"] == "vacuum"]
    settings = {one["key"]: one["default"] for one in mode["settings"]}

    answer = await ask(
        "control",
        action="custom_zones",
        map=rooms["map"],
        map_rooms_version=rooms["version"],
        zones=[[0.1, 0.1, 0.4, 0.4]],
        settings={"mode": "vacuum"} | settings,
    )

    assert answer["code"] == "ok"
    [params] = [p for name, p in vacuum.sent if name == "app_zoned_clean_subdivision"]
    [zone] = params["data"]
    assert (zone["id"], zone["fan_power"]) == (41, settings["fan"])
    live = await live_after(hass, simulated, freezer, ask)
    assert live["cleaning"]["mode"] == "custom"
    assert live["task_rooms"] is None
