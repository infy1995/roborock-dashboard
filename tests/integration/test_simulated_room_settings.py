"""The settings of each room on the simulated vacuum, through the websocket.

The robot takes only its whole table, so a change of one room must leave the
entry of every other room as the robot had it, in the robot's own state.
"""

from __future__ import annotations

import copy
import json
import logging
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant

from custom_components.roborock_dashboard.const import (
    CONF_CHANGE_CAMERA_SETTINGS,
    CONF_CHANGE_DEVICE_SETTINGS,
)
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.util import short_id
from tests.sim.core import Simulated
from tests.sim.house import HOUSE, KITCHEN, OFFICE
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within

# What the card is tested with too.
ANSWERS = json.loads(
    (Path(__file__).parents[1] / "fixtures" / "websocket" / "commands.json").read_text()
)["answers"]["control"]["room_settings"]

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
    # A change goes only in Customize, where the user sees these settings.
    vacuum.enter_customize()
    await simulated.coordinator.async_refresh()
    await hass.async_block_till_done()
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


@pytest.fixture
def no_spacing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        "custom_components.roborock_dashboard.manager.CONTROL_SPACING_SECONDS", 0
    )


@pytest.mark.usefixtures("no_spacing")
async def test_all_settings_are_deleted_once_the_vacuum_left_customize(
    hass: HomeAssistant, simulated: Simulated, ask: Ask
) -> None:
    """The two steps of the card, one after the other, as it sends them."""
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


@pytest.mark.usefixtures("no_spacing")
async def test_the_plan_of_smart_plan_is_never_the_user_s_table(
    hass: HomeAssistant, simulated: Simulated, ask: Ask
) -> None:
    """In SmartPlan the vacuum answers a plan of its own for every room."""
    vacuum = simulated.vacuum
    vacuum.enter_customize()
    await simulated.coordinator.async_refresh()
    await hass.async_block_till_done()
    read = await ask("room_settings")
    kitchen = dict(next(room for room in read["rooms"] if room["id"] == KITCHEN))
    del kitchen["own"]
    table = copy.deepcopy(vacuum.room_table)

    vacuum.enter_smart_plan()
    await simulated.coordinator.async_refresh()
    await hass.async_block_till_done()
    before = len(vacuum.sent)

    told = await ask("room_settings")
    assert (told["code"], "rooms" in told) == ("unavailable", False)
    assert await ask("room_advice") == {"code": "unavailable"}
    seen = {
        "map": read["map"],
        "map_rooms_version": read["map_rooms_version"],
        "settings_version": read["version"],
    }
    rooms = [kitchen | {"fan": 104}]
    told = await ask("control", action="set_room_settings", rooms=rooms, **seen)
    assert told == ANSWERS["not_custom"]
    told = await ask("control", action="reset_room_settings", **seen)
    assert told == {"code": "refused", "reason": "not_offered"}
    assert not any(
        name.endswith("customize_clean_mode") for name, _ in vacuum.sent[before:]
    )
    assert vacuum.room_table == table

    # Back in Customize the user's own table is read anew, also within the 10 s.
    vacuum.enter_customize()
    await simulated.coordinator.async_refresh()
    await hass.async_block_till_done()
    assert await ask("room_settings") == read


ALL_MAY = {CONF_CHANGE_DEVICE_SETTINGS: "all", CONF_CHANGE_CAMERA_SETTINGS: "all"}


@pytest.mark.parametrize("simulated_options", [{}, ALL_MAY], ids=["default", "all"])
async def test_only_an_administrator_deletes_the_settings_of_all_rooms(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    simulated: Simulated,
    hass_ws_client: Any,
    hass_read_only_access_token: str,
    ask: Ask,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Whatever the options: it deletes what others set for the whole home."""
    caplog.set_level(logging.DEBUG, "custom_components.roborock_dashboard")
    vacuum = simulated.vacuum
    user = await hass_ws_client(hass, access_token=hass_read_only_access_token)

    async def ask_as_user(command: str, **fields: Any) -> dict[str, Any]:
        await user.send_json_auto_id(
            {
                "type": f"roborock_dashboard/{command}",
                "entity_id": simulated.vacuum_entity_id,
            }
            | fields
        )
        answer = await within(user.receive_json(), lambda: f"the {command} result")
        assert answer["success"], answer
        result: dict[str, Any] = answer["result"]
        return result

    # Each connection is told its own right.
    assert (await ask("live"))["can_reset_rooms"] is True
    assert (await ask_as_user("live"))["can_reset_rooms"] is False
    read = await ask_as_user("room_settings")
    seen = {
        "map": read["map"],
        "map_rooms_version": read["map_rooms_version"],
        "settings_version": read["version"],
    }
    before, table = len(vacuum.sent), copy.deepcopy(vacuum.room_table)

    told = await ask_as_user("control", action="reset_room_settings", **seen)

    assert told == ANSWERS["admins_only"]
    # The settings of each room were not even read for it.
    assert not any(
        name.endswith("customize_clean_mode") for name, _ in vacuum.sent[before:]
    )
    assert vacuum.room_table == table
    [manager] = async_get_managers(hass)
    line = (
        f"Control reset_room_settings of {short_id(manager.duid)}: "
        "refused (admins_only)"
    )
    assert line in caplog.messages

    # The settings of single rooms stay for everybody.
    vacuum.enter_customize()
    await simulated.coordinator.async_refresh()
    await hass.async_block_till_done()
    kitchen = next(room for room in read["rooms"] if room["id"] == KITCHEN)
    del kitchen["own"]
    told = await ask_as_user(
        "control", action="set_room_settings", rooms=[kitchen | {"fan": 104}], **seen
    )
    assert told["code"] == "ok"
