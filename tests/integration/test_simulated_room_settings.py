"""The settings of each room on the simulated vacuum, through the websocket.

The robot takes only its whole table, so a change of one room must leave the
entry of every other room as the robot had it, in the robot's own state.
"""

from __future__ import annotations

import copy
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant

from tests.sim.core import Simulated
from tests.sim.house import HOUSE, KITCHEN, OFFICE
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within

type Ask = Callable[..., Awaitable[dict[str, Any]]]


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    return SimulatedVacuum().with_room_settings()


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


async def test_a_change_of_one_room_keeps_the_others(
    hass: HomeAssistant, simulated: Simulated, ask: Ask
) -> None:
    vacuum = simulated.vacuum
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
    # The vacuum usually does not answer the write over the local connection.
    assert vacuum.over_mqtt[before_mqtt:] == ["set_customize_clean_mode"]
    assert [name for name, _ in vacuum.sent[before:]].count("app_get_init_status") == 1


async def test_all_settings_are_deleted_once_the_vacuum_left_customize(
    hass: HomeAssistant,
    simulated: Simulated,
    ask: Ask,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The two steps of the card, one after the other, as it sends them."""
    monkeypatch.setattr(
        "custom_components.roborock_dashboard.manager.CONTROL_SPACING_SECONDS", 0
    )
    vacuum = simulated.vacuum
    vacuum.enter_customize()
    await simulated.coordinator.async_refresh()
    await hass.async_block_till_done()
    read = await ask("room_settings")
    assert any(room["own"] for room in read["rooms"])
    before, before_mqtt = len(vacuum.sent), len(vacuum.over_mqtt)
    reset = {
        "action": "reset_room_settings",
        "map": read["map"],
        "map_rooms_version": read["map_rooms_version"],
        "settings_version": read["version"],
    }

    # In Customize it does not go.
    refused = await ask("control", **reset)
    assert (refused["code"], refused["reason"]) == ("refused", "not_offered")
    assert vacuum.room_table

    left = await ask("control", action="set_setting", setting="mode", option="vacuum")
    assert left == {"code": "ok"}
    answer = await ask("control", **reset)
    await hass.async_block_till_done()

    assert answer["code"] == "ok"
    assert not any(room["own"] for room in answer["room_settings"]["rooms"])
    assert vacuum.room_table == []
    # Once, with nothing in it.
    assert [
        params
        for name, params in vacuum.sent[before:]
        if name == "set_customize_clean_mode"
    ] == [[]]
    assert vacuum.over_mqtt[before_mqtt:] == ["set_customize_clean_mode"]
