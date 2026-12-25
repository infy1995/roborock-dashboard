"""The settings of each room on the simulated vacuum, through the websocket.

The robot takes only its whole table, so a change of one room must leave the
entry of every other room as the robot had it, in the robot's own state.
"""

from __future__ import annotations

import copy
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant

from tests.sim.core import Simulated
from tests.sim.house import HOUSE, KITCHEN, OFFICE
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    return SimulatedVacuum().with_room_settings()


async def test_a_change_of_one_room_keeps_the_others(
    hass: HomeAssistant, simulated: Simulated, hass_ws_client: Any
) -> None:
    client = await hass_ws_client(hass)
    vacuum = simulated.vacuum

    async def ask(command: str, **fields: Any) -> dict[str, Any]:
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

    table = copy.deepcopy(vacuum.room_table)
    before = len(vacuum.sent)
    before_mqtt = len(vacuum.over_mqtt)

    read = await ask("room_settings")
    assert read["code"] == "ok"
    assert {room["id"]: room["own"] for room in read["rooms"]} == {
        room: room != OFFICE for room in HOUSE.rooms
    }

    kitchen = next(room for room in read["rooms"] if room["id"] == KITCHEN)
    del kitchen["own"]
    chosen = kitchen | {"fan": 104, "passes": 2}
    assert chosen != kitchen
    answer = await ask(
        "control",
        action="set_room_settings",
        map=read["map"],
        map_rooms_version=read["map_rooms_version"],
        settings_version=read["version"],
        rooms=[chosen],
    )
    await hass.async_block_till_done()

    assert answer["code"] == "ok"
    shown = {room["id"]: room for room in answer["room_settings"]["rooms"]}
    assert shown[KITCHEN] == chosen | {"own": True}
    # The robot's own state: the other entries as they were, the office without one.
    [old] = [entry for entry in table if entry["segment"] == KITCHEN]
    [new] = [entry for entry in vacuum.room_table if entry["segment"] == KITCHEN]
    assert new.items() >= (old | {"fan_power": 104, "repeat": 2}).items()
    assert [e for e in vacuum.room_table if e is not new] == [
        e for e in table if e is not old
    ]
    # One read for the client, one before the write and one after it, and once the
    # robot's region.
    assert [
        name
        for name, _ in vacuum.sent[before:]
        if name.endswith("customize_clean_mode")
    ] == [
        "get_customize_clean_mode",
        "get_customize_clean_mode",
        "set_customize_clean_mode",
        "get_customize_clean_mode",
    ]
    # The vacuum answers the write over the cloud connection only, the reads over both.
    assert vacuum.over_mqtt[before_mqtt:] == ["set_customize_clean_mode"]
    assert [name for name, _ in vacuum.sent[before:]].count("app_get_init_status") == 1
