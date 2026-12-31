"""The contract with the card, from the integration's side.

`tests/fixtures/websocket/commands.json` holds the requests exactly as the card
sends them (its `src/data/contract.test.tsx` and `src/card/shell.test.tsx`
check that) and the refusal codes the card handles. Here each request goes
through Home Assistant's real websocket, schema included, and may only be
answered or refused with a listed code. The payloads are checked against their
examples where they are made (test_websocket*.py).
"""

from __future__ import annotations

import dataclasses
import json
import logging
import math
from collections.abc import Callable, Mapping
from datetime import UTC, date, timedelta
from pathlib import Path
from types import MappingProxyType
from typing import Any, cast, get_args
from unittest.mock import AsyncMock, Mock

import probatio
import pytest
from homeassistant.core import HomeAssistant

from custom_components.roborock_dashboard import control, websocket
from custom_components.roborock_dashboard.const import MAX_RETENTION
from custom_components.roborock_dashboard.control import (
    CommandRule,
    ControlCode,
    ControlRefused,
    ControlResult,
    RefusalReason,
)
from custom_components.roborock_dashboard.manager import (
    CleanOrderAnswer,
    CleanOrderCode,
    DeviceReadCode,
    PastMapStatus,
    PatrolPhotoError,
    PhotoError,
    RoomSettingsAnswer,
    ScheduleReadCode,
    SequenceRead,
    StateRefresh,
    async_get_managers,
)
from custom_components.roborock_dashboard.map_bound import Kept
from custom_components.roborock_dashboard.map_view import (
    MapDrawingNone,
    MapDrawingReason,
    MapView,
    RecordDrawingReason,
    RecordOf,
    record_view,
)
from custom_components.roborock_dashboard.parsing import (
    MapObstacle,
    MapObstacles,
    RoomPass,
    cells_by_room,
    cut_layers,
    read_map_drawing,
    read_map_rooms,
)
from custom_components.roborock_dashboard.parsing.clean_modes import (
    CleanModeFeatures,
    get_cleaning_settings,
)
from custom_components.roborock_dashboard.parsing.device_settings import DeviceBlock
from custom_components.roborock_dashboard.parsing.room_settings import (
    segment_of,
    values_of,
)
from custom_components.roborock_dashboard.parsing.schedules import (
    Difference,
    TurnOnBlock,
)
from custom_components.roborock_dashboard.parsing.timers import CleanTimer
from custom_components.roborock_dashboard.room_advice import (
    AdviceInput,
    PastClean,
    ReasonCode,
    room_advice,
)
from custom_components.roborock_dashboard.source import NO_MAP, ControlFeatures
from custom_components.roborock_dashboard.websocket import (
    ADMINS_ONLY,
    COMMAND_MAP_DRAWING,
    COMMAND_RECORD_DRAWING,
    CONTROL_FIELDS,
    SCHEDULE_ACTIONS,
    clean_order_payload,
    cleaning_payload,
    map_drawing_payload,
    map_rooms_payload,
    record_drawing_payload,
    room_advice_payload,
    room_settings_payload,
    schedules_answer_payload,
)
from custom_components.roborock_dashboard.websocket_wet_dry import (
    Refusal,
    wet_dry_history_payload,
    wet_dry_payload,
    wet_dry_statistics_payload,
)
from custom_components.roborock_dashboard.wet_dry_control import (
    WetDryCode,
    WetDryReason,
    WetDryResult,
)
from tests.integration.test_websocket import _setup
from tests.json_helpers import as_json
from tests.map_drawings import MAPS, carpet, drawn_file, unpacked
from tests.map_drawings import ROOMS as DRAWN_ROOMS
from tests.parsing.test_clean_modes import SAROS_10R
from tests.parsing.test_map_rooms import expand, the_file

COMMANDS = json.loads(
    (Path(__file__).parents[1] / "fixtures" / "websocket" / "commands.json").read_text(
        encoding="utf-8"
    )
)
ROOM_ADVICE = json.loads(
    (
        Path(__file__).parents[1] / "fixtures" / "websocket" / "room_advice.json"
    ).read_text(encoding="utf-8")
)
REQUESTS: dict[str, dict[str, Any]] = COMMANDS["requests"]
ERRORS: dict[str, list[str]] = COMMANDS["errors"]
# The commands of the card for wet-dry vacuums, whose payloads are in wet_dry_*.json.
WET_DRY: dict[str, Any] = COMMANDS["wet_dry"]
# Answers of Home Assistant itself: the card's message does not fit the command.
REJECTED = {"invalid_format", "unknown_command"}


def _command(request: dict[str, Any]) -> str:
    return str(request["type"]).rsplit("/", 1)[1]


async def _send(client: Any, request: dict[str, Any], entity: str) -> dict[str, Any]:
    await client.send_json_auto_id(request | {"entity_id": entity})
    answer: dict[str, Any] = await client.receive_json()
    while answer["type"] == "event":
        answer = await client.receive_json()
    return answer


@pytest.mark.parametrize("name", sorted(REQUESTS))
async def test_every_request_of_the_card_is_accepted(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client, name: str
) -> None:
    """Answered, or refused with a code the card knows; never malformed."""
    _, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    request = REQUESTS[name]

    answer = await _send(client, request, entity)

    if answer["success"]:
        return
    code = answer["error"]["code"]
    assert code not in REJECTED, answer["error"]
    assert code in ERRORS[_command(request)]


@pytest.mark.parametrize(
    ("name", "change"),
    [
        ("subscribe_history_most", {"limit": MAX_RETENTION + 1}),
        ("record", {"record_id": "1700090000"}),
        ("record_without_fetch", {"fetch": "no"}),
        ("record_map", {"record_id": "1700090000"}),
        ("record_map_without_fetch", {"fetch": "no"}),
        ("record_drawing", {"record_id": "1700090000"}),
        ("record_drawing", {"fetch": False}),
        ("photo_update", {"uid": "0000000000000000000g"}),
        ("photo_delete", {"uid": "00000000000000000001" * 2}),
        ("obstacle_photo", {"uid": None}),
        ("patrol_photos", {"record": "now"}),
        ("patrol_photos", {"record": -1}),
        ("patrol_photos", {"point": -1}),
        ("patrol_photos", {"point": None}),
        ("control_set_setting", {"action": "app_stop"}),
        ("control_set_setting", {"setting": "speed"}),
        ("control_set_setting", {"option": ""}),
        ("control_set_setting", {"option": 102}),
        ("control_set_setting", {"segments": [16]}),
        ("control_set_mode", {"last": {"fan": 100}}),
        ("control_set_mode", {"last": {"water": 251}}),
        ("control_set_mode", {"last": {"route": 307}}),
        ("control_set_mode", {"last": {"route": "300"}}),
        ("control_set_mode", {"last": {"route": True}}),
        ("control_set_mode", {"last": {"passes": 2}}),
        ("control_set_mode", {"last": [102, 235, 300]}),
        ("read_cleaning", {"option": "fan"}),
        ("refresh", {"option": "fan"}),
        ("device_settings", {"group": "robots"}),
        ("device_settings", {"group": None}),
        ("device_settings", {"option": "0"}),
        ("device_settings_row", {"row": ""}),
        ("device_settings_row", {"row": "x" * 65}),
        ("device_settings_row", {"row": None}),
        ("schedules", {"panel": "history"}),
        ("schedules", {"panel": None}),
        ("schedules", {"timer": "1766570000000"}),
        ("clean_order", {"map": 0}),
        ("room_settings", {"map": 0}),
        ("control_rooms", {"segments": []}),
        ("control_rooms", {"segments": list(range(1, 34))}),
        ("control_rooms", {"segments": [33]}),
        ("control_rooms", {"segments": [0]}),
        ("control_rooms", {"segments": [16, 16]}),
        ("control_rooms", {"segments": [True]}),
        ("control_rooms", {"segments": ["16"]}),
        ("control_rooms", {"repeat": 0}),
        ("control_rooms", {"repeat": 4}),
        ("control_rooms", {"map": -1}),
        ("control_rooms", {"map": 1.0}),
        ("control_rooms", {"map_rooms_version": "32B07B7266444E80"}),
        ("control_rooms", {"map_rooms_version": "32b07b7266444e8"}),
        ("control_rooms", {"map_rooms_version": None}),
        ("control_rooms", {"option": "balanced"}),
        ("control_zones", {"zones": []}),
        ("control_zones", {"zones": [[0.1, 0.2, 0.4, 0.5]] * 6}),
        ("control_zones", {"zones": [[0.1, 0.2, 0.4]]}),
        ("control_zones", {"zones": [[0.1, 0.2, 0.4, 1.5]]}),
        ("control_zones", {"zones": [[0.1, 0.2, 0.4, -0.1]]}),
        ("control_zones", {"zones": [[0.1, 0.2, 0.4, True]]}),
        ("control_zones", {"zones": [[0.1, 0.2, 0.4, "0.5"]]}),
        ("control_zones", {"repeat": 4}),
        ("control_zones", {"map_rooms_version": None}),
        ("control_reset_part", {"part": "battery"}),
        ("control_reset_part", {"part": None}),
        # The robot's name of a counter is not the card's name of a part.
        ("control_reset_part", {"part": "filter_work_time"}),
        ("control_reset_part", {"repeat": 1}),
        ("control_order", {"segments": list(range(1, 18))}),
        ("control_order", {"segments": [33]}),
        ("control_order", {"segments": [2, 2]}),
        ("control_order", {"segments": [True]}),
        ("control_order", {"segments": None}),
        ("control_order", {"map_rooms_version": None}),
        ("control_order", {"repeat": 1}),
        ("control_custom_rooms", {"segments": []}),
        ("control_custom_rooms", {"segments": [2, 2]}),
        ("control_custom_rooms", {"segments": [True]}),
        ("control_custom_rooms", {"segments": list(range(1, 34))}),
        ("control_custom_rooms", {"map": NO_MAP}),
        ("control_custom_rooms", {"map_rooms_version": None}),
        ("control_custom_rooms", {"settings_version": None}),
        # Each room has its own passes.
        ("control_custom_rooms", {"repeat": 1}),
        ("control_custom_zones", {"zones": []}),
        ("control_custom_zones", {"zones": [[0.1, 0.2, 0.4, 0.5]] * 6}),
        ("control_custom_zones", {"zones": [[0.1, 0.2, 0.4, 1.5]]}),
        ("control_custom_zones", {"map": NO_MAP}),
        ("control_custom_zones", {"map_rooms_version": None}),
        ("control_custom_zones", {"settings": None}),
        ("control_custom_zones", {"settings": {}}),
        # Every setting is one of all the zones, the passes too.
        ("control_custom_zones", {"repeat": 1}),
        ("control_room_settings", {"rooms": []}),
        ("control_room_settings", {"rooms": None}),
        ("control_room_settings", {"settings_version": "124F0F3C4B17AF30"}),
        ("control_room_settings", {"settings_version": None}),
        ("control_room_settings", {"map_rooms_version": None}),
        ("control_room_settings", {"map": NO_MAP}),
        ("control_room_settings", {"passes": 1}),
        ("control_dock_setting", {"group": "robots"}),
        ("control_dock_setting", {"setting": "fan"}),
        # The robot's name of a setting is not the card's.
        ("control_dock_setting", {"setting": "set_smart_wash_params"}),
        ("control_dock_setting", {"option": ""}),
        ("control_dock_setting", {"option": 600}),
        ("control_dock_setting", {"option": "6" * 65}),
        ("control_dock_setting", {"last": {}}),
        ("control_dock_dry_at", {"time": "7:05"}),
        ("control_dock_dry_at", {"time": "24:00"}),
        ("control_dock_dry_at", {"time": "07:60"}),
        ("control_dock_dry_at", {"time": "07:05\n"}),
        ("control_dock_dry_at", {"time": "07:05:00"}),
        ("control_dock_dry_at", {"time": 705}),
        ("control_dock_dry_at", {"time": "22:00-24:00"}),
        ("control_dock_dry_at", {"time": "22:00-7:00"}),
        ("control_dock_dry_at", {"time": "24:00-07:00"}),
        ("control_dock_dry_at", {"time": "22:00-"}),
        ("control_dock_dry_at", {"time": "22:00-07:00\n"}),
        ("control_dock_dry_at", {"time": "22:00-07:00-08:00"}),
        ("control_dock_dry_at", {"time": None}),
        ("control_switch_schedule", {"on": 1}),
        ("control_switch_schedule", {"on": "true"}),
        # The right is the integration's to add.
        ("control_switch_schedule", {"may_turn_on_other": True}),
        ("control_delete_schedule", {"schedule": ""}),
        # Home Assistant's own number of the message is no id of a schedule.
        ("control_save_schedule", {"schedule": 1766570000001}),
        ("control_save_schedule", {"may_turn_on_other": True}),
        ("control_save_schedule", {"on": True}),
        ("control_whole_home", {"map": 0}),
        ("control_whole_home", {"repeat": 1}),
        ("control_back_to_clean", {"map": 0}),
        ("control_clean_tray", {"map": 0}),
        ("control_drain_tank", {"task": "clean_tray"}),
        ("control_skip", {"place": 0}),
        ("control_skip", {"place": 256}),
        ("control_skip", {"place": "16"}),
        ("control_skip", {"place": True}),
        ("control_skip", {"place": None}),
        ("control_skip", {"map": 0}),
        # An area: four mm, multiples of 50, the lower left corner first.
        ("control_add_area", {"area": [25000, 24000, 25800]}),
        ("control_add_area", {"area": [25000, 24000, 25800, 24800, 2]}),
        ("control_add_area", {"area": [25010, 24000, 25800, 24800]}),
        ("control_add_area", {"area": [25000.0, 24000, 25800, 24800]}),
        ("control_add_area", {"area": [25800, 24000, 25000, 24800]}),
        ("control_add_area", {"area": [25000, 24800, 25800, 24000]}),
        ("control_add_area", {"area": [25000, 24000, 25000, 24800]}),
        ("control_add_area", {"area": None}),
        ("control_add_area", {"map": NO_MAP}),
        ("control_add_area", {"map_rooms_version": "208732d03d5584ab"}),
    ],
)
async def test_a_request_beyond_the_contract_is_refused(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    name: str,
    change: dict[str, Any],
) -> None:
    """The check above can fail: the schema refuses what the card must not send."""
    _, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)

    answer = await _send(client, REQUESTS[name] | change, entity)

    assert answer["error"]["code"] == "invalid_format"


def test_the_card_sends_every_command_it_has_codes_for() -> None:
    assert {_command(request) for request in REQUESTS.values()} >= set(ERRORS)


@pytest.mark.parametrize("time", ["07:05", "00:00", "22:00-07:00", "00:00-23:59"])
def test_a_time_of_a_setting_is_one_of_the_day_or_a_period(time: str) -> None:
    data = {"group": "robot", "setting": "off_peak", "option": "1", "time": time}
    assert CONTROL_FIELDS["set_device_setting"](data) == data


@pytest.mark.parametrize("name", sorted(WET_DRY["requests"]))
async def test_every_request_of_the_wet_dry_card_is_accepted(
    hass: HomeAssistant, make_roborock_entry: Any, hass_ws_client: Any, name: str
) -> None:
    """They name a device of Home Assistant, not an entity."""
    await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)

    await client.send_json_auto_id(WET_DRY["requests"][name])
    answer = await client.receive_json()

    command = WET_DRY["requests"][name]["type"].split("/")[1]
    if WET_DRY["errors"][command]:
        assert answer["error"]["code"] == "not_found"
    else:
        assert answer["result"] == {"devices": []}


def test_the_codes_of_a_wet_dry_refusal_are_the_listed_ones() -> None:
    commands = dict(WET_DRY["errors"])
    assert commands.pop("wet_dry_devices") == []
    assert set(commands) == {
        "subscribe_wet_dry",
        "wet_dry_history",
        "wet_dry_statistics",
        "wet_dry_control",
    }
    for errors in commands.values():
        assert errors == list(get_args(Refusal.__value__))
    for waiting in (
        wet_dry_payload(None, locked=False),
        wet_dry_history_payload(None),
        wet_dry_statistics_payload(None),
    ):
        assert waiting == WET_DRY["waiting"]


def test_the_answers_to_a_wet_dry_request_are_the_listed_ones() -> None:
    """The card decides what each of them means to the user."""
    answers = WET_DRY["answers"]["wet_dry_control"]
    assert [WetDryResult(**answer).payload() for answer in answers] == answers
    codes = {answer["code"] for answer in answers}
    assert codes == {*get_args(WetDryCode.__value__)}
    # The reasons are a union of those of the rules and that of the rights.
    rules, rights = get_args(WetDryReason.__value__)
    reasons = {answer["reason"] for answer in answers if answer["code"] == "refused"}
    assert reasons == {*get_args(rules.__value__), *get_args(rights)}


def test_the_codes_of_a_photo_refusal_are_the_listed_ones() -> None:
    """The card decides what each of them means to the user."""
    codes = {*get_args(PhotoError.__value__)}
    assert sorted(codes) == ERRORS["obstacle_photo"]
    # A photo of a patrol may also be on its way still.
    _, more = get_args(PatrolPhotoError.__value__)
    assert sorted(codes | {*get_args(more)}) == ERRORS["patrol_photos"]


def test_the_answers_of_a_control_are_the_listed_ones() -> None:
    """Every answer of a control is a result with its code, never an error."""
    answers = COMMANDS["answers"]["control"]
    assert answers["codes"] == list(get_args(ControlCode.__value__))
    assert answers["reasons"] == list(get_args(RefusalReason.__value__))
    assert ERRORS["control"] == []
    for code, example in answers["examples"].items():
        assert example["code"] == code
        reason = example.get("reason")
        assert (
            ControlResult(
                code,
                reason,
                tuple(example.get("applied", ())),
                tuple(example.get("unconfirmed", ())),
                differs=example.get("differs"),
            ).payload()
            == example
        )
    assert answers["differs"] == list(get_args(Difference.__value__))


@pytest.mark.parametrize(
    ("name", "example"),
    [
        # The mocked core status of the test vacuum has no suction in the mocked
        # status: the settings are refused (robot_busy), nothing is written.
        ("control_set_setting", {"code": "refused", "reason": "robot_busy"}),
        ("control_set_mode", {"code": "refused", "reason": "robot_busy"}),
        # A room or zone clean too: without a suction the robot's mode cannot be
        # told.
        ("control_rooms", {"code": "refused", "reason": "robot_busy"}),
        ("control_zones", {"code": "refused", "reason": "robot_busy"}),
        # The mocked core gives no counter of a part.
        (
            "control_reset_part",
            COMMANDS["answers"]["control"]["reset_part"]["refused"],
        ),
        # The test vacuum does not keep an order of the rooms.
        ("control_order", {"code": "refused", "reason": "not_offered"}),
        ("control_order_none", {"code": "refused", "reason": "not_offered"}),
        # Nor is it a robot that takes an action during a clean.
        ("control_skip", {"code": "refused", "reason": "not_offered"}),
        ("control_add_area", {"code": "refused", "reason": "not_offered"}),
        # Its dock cleans no tray and drains no tank.
        ("control_clean_tray", {"code": "refused", "reason": "not_offered"}),
        ("control_drain_tank", {"code": "refused", "reason": "not_offered"}),
        # Its dock has no settings.
        ("control_dock_setting", {"code": "refused", "reason": "not_offered"}),
        ("control_dock_dry_at", {"code": "refused", "reason": "not_offered"}),
        ("control_camera_photos", {"code": "refused", "reason": "not_offered"}),
        # It has no list of its schedules.
        ("control_save_schedule", {"code": "refused", "reason": "not_offered"}),
        ("control_save_schedule_rooms", {"code": "refused", "reason": "not_offered"}),
        ("control_save_schedule_once", {"code": "refused", "reason": "not_offered"}),
    ],
)
async def test_a_control_of_the_card_writes_nothing_here(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    name: str,
    example: dict[str, str],
) -> None:
    core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    send = core.runtime_data.v1[0].properties_api.command.send

    answer = await _send(client, REQUESTS[name], entity)

    assert answer["result"] == example
    # Reads of ours may go meanwhile; nothing that writes.
    writes = [
        call.args[0]
        for call in send.call_args_list
        if not str(call.args[0]).startswith("get_")
    ]
    assert writes == []


async def test_the_whole_home_goes_to_a_vacuum_that_waits(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    """The mocked vacuum charges without a clean: the one start goes, once."""
    core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    send = core.runtime_data.v1[0].properties_api.command.send

    answer = await _send(client, REQUESTS["control_whole_home"], entity)

    assert answer["result"] == COMMANDS["answers"]["control"]["examples"]["ok"]
    writes = [
        call.args
        for call in send.call_args_list
        if not str(call.args[0]).startswith("get_")
    ]
    assert writes == [("app_start", [{"clean_mop": 0}])]


async def test_a_control_of_no_vacuum_is_unavailable(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)

    answer = await _send(client, REQUESTS["control_rooms"], "vacuum.nothing")

    assert answer["result"] == {"code": "unavailable"}


async def test_a_control_answers_with_the_rule_s_outcome(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """With a stub rule: the fields of the action reach it as the card sent them."""
    core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    seen: list[dict[str, object]] = []

    def refuse(_context: object, data: Mapping[str, object]) -> list[Any]:
        seen.append(dict(data))
        raise ControlRefused("robot_busy")

    rule = CommandRule("zones", frozenset({"app_zoned_clean"}), refuse)
    monkeypatch.setattr(control, "COMMANDS", MappingProxyType({"zones": rule}))
    client = await hass_ws_client(hass)

    answer = await _send(client, REQUESTS["control_zones"], entity)

    assert answer["result"] == COMMANDS["answers"]["control"]["examples"]["refused"]
    request = REQUESTS["control_zones"]
    assert seen == [
        {key: request[key] for key in ("map", "map_rooms_version", "zones", "repeat")}
    ]
    send = core.runtime_data.v1[0].properties_api.command.send
    assert [
        c.args[0] for c in send.call_args_list if c.args[0] == "app_zoned_clean"
    ] == []


# The bounds of each action, at their limits.
SETTING = {"setting": "fan", "option": "balanced"}
ROOMS = {
    "map": 0,
    "map_rooms_version": "0123456789abcdef",
    "segments": [16],
    "repeat": 1,
}
ORDER = {
    "map": 0,
    "map_rooms_version": "0123456789abcdef",
    "segments": [17, 16],
}
ROOM = {
    "id": 32,
    "mode": "vacuum",
    "fan": 109,
    "water": 0,
    "route": None,
    "passes": 3,
}
SETTINGS = {
    "map": 0,
    "map_rooms_version": "0123456789abcdef",
    "settings_version": "fedcba9876543210",
    "rooms": [ROOM],
}
RESET = {key: value for key, value in SETTINGS.items() if key != "rooms"}
ZONES = {
    "map": 0,
    "map_rooms_version": "0123456789abcdef",
    "zones": [[0.1, 0.2, 0.4, 0.5]],
    "repeat": 1,
}
SWITCH = {
    "schedule": "1766570000001",
    "on": False,
    "version": "0123456789abcdef",
}
PLACE = {
    "kind": "rooms",
    "map": 0,
    "map_rooms_version": "0123456789abcdef",
    "segments": [17, 16],
}
SAVE = {
    "schedule": "1766570000001",
    "version": "0123456789abcdef",
    "time": "17:43",
    "days": [1],
    "place": PLACE,
    "values": {k: v for k, v in ROOM.items() if k != "id"},
}
SAVE_ONCE = {k: v for k, v in SAVE.items() if k != "days"} | {"date": "2026-12-08"}


@pytest.mark.parametrize(
    ("action", "fields"),
    [
        ("set_setting", SETTING | {"option": "x" * 64}),
        ("switch_schedule", SWITCH | {"schedule": "1", "on": True}),
        ("switch_schedule", SWITCH | {"schedule": "1" * 64}),
        # One in a shape we do not know has no version.
        ("switch_schedule", SWITCH | {"version": ""}),
        ("delete_schedule", {"schedule": "1" * 64}),
        ("save_schedule", SAVE | {"time": "00:00", "days": list(range(7))}),
        ("save_schedule", SAVE | {"time": "23:59", "version": None}),
        ("save_schedule", SAVE | {"place": {"kind": "whole_home"}}),
        (
            "save_schedule",
            SAVE | {"place": PLACE | {"segments": list(range(32, 0, -1))}},
        ),
        # What comes twice is the row's to refuse.
        ("save_schedule", SAVE | {"days": [1, 1]}),
        ("save_schedule", SAVE_ONCE),
        # What is no date is too.
        ("save_schedule", SAVE_ONCE | {"date": "2026-02-30"}),
        ("save_schedule", SAVE | {"place": PLACE | {"segments": [16, 16]}}),
        ("set_setting", SETTING | {"setting": "passes", "option": "2"}),
        ("rooms", ROOMS | {"segments": list(range(32, 0, -1))}),
        ("rooms", ROOMS | {"map": NO_MAP - 1, "repeat": 3}),
        ("zones", ZONES | {"zones": [[0, 0, 1, 1]] * 5, "repeat": 3}),
        ("reset_part", {"part": "dock_brush"}),
        ("order", ORDER | {"segments": []}),
        ("whole_home", {}),
        ("back_to_clean", {}),
        ("clean_tray", {}),
        ("drain_tank", {}),
        ("skip", {"place": 1}),
        ("skip", {"place": 255}),
        # Its size and place are the row's to check.
        ("add_area", {"map": NO_MAP - 1, "area": [-50, 0, 0, 50]}),
        ("order", ORDER | {"map": NO_MAP - 1, "segments": list(range(32, 16, -1))}),
        # A code is the row's to check: a room may keep one that no mode offers.
        (
            "custom_rooms",
            {k: v for k, v in SETTINGS.items() if k != "rooms"}
            | {"segments": list(range(32, 0, -1))},
        ),
        (
            "custom_zones",
            {k: v for k, v in ZONES.items() if k != "repeat"}
            | {"zones": [[0, 0, 1, 1]] * 5}
            # The values are the row's to check.
            | {"settings": {k: v for k, v in ROOM.items() if k != "id"}},
        ),
        ("set_room_settings", SETTINGS),
        ("reset_room_settings", RESET),
        (
            "set_room_settings",
            SETTINGS | {"rooms": [ROOM | {"id": room} for room in range(1, 33)]},
        ),
        # Geometry is the rows' to check (too_small, outside_map), not the schema's.
        ("zones", ZONES | {"zones": [[0.5, 0.5, 0.5, 0.5], [0.9, 0.9, 0.1, 0.1]]}),
    ],
)
def test_the_schema_takes_each_action_up_to_its_limits(
    action: str, fields: dict[str, Any]
) -> None:
    assert CONTROL_FIELDS[action](fields) == {
        key: ([[float(x) for x in zone] for zone in value] if key == "zones" else value)
        for key, value in fields.items()
    }


@pytest.mark.parametrize(
    ("action", "fields"),
    [
        ("set_setting", SETTING | {"option": "x" * 65}),
        *(
            ("switch_schedule", {k: v for k, v in SWITCH.items() if k != key})
            for key in SWITCH
        ),
        *(("switch_schedule", SWITCH | {"on": v}) for v in (0, 1, "on", None)),
        *(
            ("switch_schedule", SWITCH | {"version": v})
            for v in (None, 0, "0123456789ABCDEF", "0123456789abcde")
        ),
        *(
            (action, fields | {"schedule": v})
            for action, fields in (("switch_schedule", SWITCH), ("delete_schedule", {}))
            for v in ("", "1" * 65, 1766570000001, None, ["1766570000001"])
        ),
        ("delete_schedule", {}),
        ("delete_schedule", SWITCH),
        ("switch_schedule", SWITCH | {"may_turn_on_other": True}),
        ("delete_schedule", {"schedule": "1", "may_turn_on_other": True}),
        *(
            ("save_schedule", {k: v for k, v in SAVE.items() if k != key})
            for key in SAVE
        ),
        # One of the two, never both.
        ("save_schedule", SAVE | {"date": "2026-12-08"}),
        *(
            ("save_schedule", SAVE_ONCE | {"date": v})
            for v in ("", "2026-12-8", "2026-12-08 ", 20261208, None)
        ),
        *(
            ("save_schedule", SAVE | {key: value})
            for key, values in {
                "schedule": ("", "1" * 65, 1766570000001, None),
                "version": ("", "0123456789ABCDEF", 0),
                "time": ("7:05", "24:00", "07:60", "07:05\n", "22:00-07:00", 705, None),
                "days": ([], [7], [-1], [True], ["1"], [0] * 8, None, 1),
                "place": (
                    None,
                    {},
                    "whole_home",
                    {"kind": "zones"},
                    {"kind": "rooms"},
                    # Never both: the rooms would be left out unseen.
                    PLACE | {"kind": "whole_home"},
                ),
                "values": (None, {}, SAVE["values"] | {"id": 1}),
                "extra": (1,),
            }.items()
            for value in values
        ),
        *(
            ("save_schedule", SAVE | {"place": PLACE | {key: value}})
            for key, value in (
                ("segments", []),
                ("segments", [33]),
                ("segments", [1] * 33),
                ("segments", [0]),
                ("segments", [True]),
                ("segments", None),
                ("map", NO_MAP),
                ("map_rooms_version", None),
                ("extra", 1),
            )
        ),
        ("set_setting", SETTING | {"extra": 1}),
        ("rooms", ROOMS | {"map": NO_MAP}),
        ("rooms", ROOMS | {"map": 2**31}),
        ("rooms", ROOMS | {"segments": list(range(1, 34))}),
        ("rooms", ROOMS | {"extra": 1}),
        # The grid the rooms were chosen on is required.
        ("rooms", {key: v for key, v in ROOMS.items() if key != "map_rooms_version"}),
        ("zones", ZONES | {"zones": [[0.1, 0.2, 0.4, math.nan]]}),
        ("zones", ZONES | {"zones": [[0.1, 0.2, 0.4, math.inf]]}),
        ("zones", ZONES | {"zones": [[0, 0, 1, 1]] * 6}),
        ("zones", ZONES | {"segments": [16]}),
        # The grid the zones were drawn on is required.
        ("zones", {key: v for key, v in ZONES.items() if key != "map_rooms_version"}),
        ("reset_part", {}),
        # One part at a time.
        ("reset_part", {"part": ["filter", "sensor"]}),
        ("set_room_settings", SETTINGS | {"rooms": [ROOM | {"id": 33}]}),
        ("set_room_settings", SETTINGS | {"rooms": [ROOM | {"id": 0}]}),
        ("set_room_settings", SETTINGS | {"rooms": [ROOM | {"mode": ""}]}),
        ("set_room_settings", SETTINGS | {"rooms": [ROOM | {"mode": None}]}),
        ("set_room_settings", SETTINGS | {"rooms": [ROOM | {"extra": 1}]}),
        *(
            ("set_room_settings", SETTINGS | {"rooms": [ROOM | {key: value}]})
            for key in ("id", "fan", "water", "route", "passes")
            for value in (True, 1.0, "1")
        ),
        *(
            (
                "set_room_settings",
                SETTINGS | {"rooms": [{k: v for k, v in ROOM.items() if k != key}]},
            )
            for key in ROOM
        ),
        *(
            ("set_room_settings", {k: v for k, v in SETTINGS.items() if k != key})
            for key in SETTINGS
        ),
        # No rooms: it is of all of them, and never a change of some.
        ("reset_room_settings", SETTINGS),
        ("reset_room_settings", RESET | {"settings_version": None}),
        *(
            ("reset_room_settings", {k: v for k, v in RESET.items() if k != key})
            for key in RESET
        ),
        ("order", ORDER | {"map": NO_MAP}),
        ("order", {key: v for key, v in ORDER.items() if key != "map_rooms_version"}),
        ("order", {key: v for key, v in ORDER.items() if key != "segments"}),
    ],
)
def test_the_schema_refuses_each_action_beyond_its_limits(
    action: str, fields: dict[str, Any]
) -> None:
    with pytest.raises(probatio.Invalid):
        CONTROL_FIELDS[action](fields)


def test_the_codes_of_a_map_refusal_are_the_listed_ones() -> None:
    """A busy robot and a vacuum that is not loaded; the rest is a status."""
    assert ERRORS["record_map"] == ["busy", "not_found", "unavailable"]
    assert set(get_args(PastMapStatus.__value__)) >= {"busy"}


def test_the_answers_of_a_cleaning_read_are_the_listed_ones() -> None:
    assert COMMANDS["answers"]["read_cleaning"]["reads"] == list(
        get_args(SequenceRead.__value__)
    )
    assert ERRORS["read_cleaning"] == []


def test_the_cleaning_example_of_an_unknown_mode_is_what_the_integration_builds() -> (
    None
):
    example = COMMANDS["answers"]["read_cleaning"]["example_mode_unknown"]
    shown = get_cleaning_settings(
        SAROS_10R,
        "",
        fan_power=104,
        water_box_mode=225,
        mop_mode=300,
        repeat=1,
        seq_type=None,
    )

    assert shown is not None
    # The Saros 10R takes passes with a room clean (feature 114).
    shown = dataclasses.replace(shown, rooms_take_passes=True)
    assert cleaning_payload(shown) == example["cleaning"]


def test_the_answers_of_a_refresh_are_the_listed_ones() -> None:
    answers = COMMANDS["answers"]["refresh"]
    assert answers["codes"] == list(get_args(StateRefresh.__value__))
    assert list(answers["examples"]) == answers["codes"]
    assert ERRORS["refresh"] == []


async def test_a_refresh_answers_as_the_examples(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    examples = COMMANDS["answers"]["refresh"]["examples"]
    # The test vacuum holds no maps; a refresh needs core to hold every one.
    manager = async_get_managers(hass)[0]
    monkeypatch.setattr(manager.source, "core_holds_every_map", lambda: True)

    first = await _send(client, REQUESTS["refresh"], entity)
    second = await _send(client, REQUESTS["refresh"], entity)
    nothing = await _send(client, REQUESTS["refresh"], "vacuum.nothing")

    assert first["result"] == examples["ok"]
    assert second["result"] == examples["busy"]
    assert nothing["result"] == examples["unavailable"]


def test_the_answers_of_a_dock_settings_read_are_the_listed_ones() -> None:
    answers = COMMANDS["answers"]["device_settings"]
    assert answers["codes"] == list(get_args(DeviceReadCode.__value__))
    assert list(answers["examples"]) == answers["codes"]
    assert ERRORS["device_settings"] == []


def test_the_reasons_of_a_blocked_setting_are_the_listed_ones() -> None:
    blocks = COMMANDS["answers"]["device_settings"]["blocks"]
    # The last one is of the user, not of the vacuum: the websocket's own.
    assert blocks == [*get_args(DeviceBlock.__value__), ADMINS_ONLY]


async def test_a_dock_settings_read_answers_as_the_examples(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    examples = COMMANDS["answers"]["device_settings"]["examples"]
    asked: list[tuple[str, str | None]] = []
    manager = async_get_managers(hass)[0]

    # The test vacuum has no dock.
    without = await _send(client, REQUESTS["device_settings"], entity)
    nothing = await _send(client, REQUESTS["device_settings"], "vacuum.nothing")

    def read(group: str, row: str | None) -> str:
        asked.append((group, row))
        return "ok" if row is None else "busy"

    monkeypatch.setattr(manager, "async_read_device_settings", read)
    first = await _send(client, REQUESTS["device_settings"], entity)
    second = await _send(client, REQUESTS["device_settings_row"], entity)

    assert without["result"] == examples["not_offered"]
    assert nothing["result"] == examples["unavailable"]
    assert first["result"] == examples["ok"]
    assert second["result"] == examples["busy"]
    assert asked == [("dock", None), ("dock", "dry_time")]


def test_the_answers_of_a_schedules_read_are_the_listed_ones() -> None:
    answers = COMMANDS["answers"]["schedules"]
    assert answers["codes"] == list(get_args(ScheduleReadCode.__value__))
    assert list(answers["examples"]) == answers["codes"]
    assert ERRORS["schedules"] == []


def test_the_reasons_against_turning_a_schedule_on_are_the_listed_ones() -> None:
    blocks = COMMANDS["answers"]["schedules"]["blocks"]
    # The last one is of the user: the websocket's own.
    assert blocks == [*get_args(TurnOnBlock.__value__), ADMINS_ONLY]


def test_every_action_of_a_schedule_asks_for_the_right() -> None:
    rows = {action for action, rule in control.COMMANDS.items() if rule.schedule}
    assert rows == SCHEDULE_ACTIONS


async def test_a_schedules_read_answers_as_the_examples(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    examples = COMMANDS["answers"]["schedules"]["examples"]
    asked: list[str] = []
    manager = async_get_managers(hass)[0]

    # The test vacuum has no list of its schedules.
    without = await _send(client, REQUESTS["schedules"], entity)
    nothing = await _send(client, REQUESTS["schedules"], "vacuum.nothing")

    def read(panel: str) -> str:
        asked.append(panel)
        return "ok" if panel == "schedule" else "busy"

    monkeypatch.setattr(manager, "async_read_schedules", read)
    monkeypatch.setattr(manager.source, "features", lambda: SCHEDULE_FEATURES)
    first = await _send(client, REQUESTS["schedules"], entity)
    monkeypatch.setattr(manager.source, "features", lambda: PLAIN_FEATURES)
    second = await _send(client, REQUESTS["schedules_now"], entity)
    broken = Mock(side_effect=ZeroDivisionError)
    monkeypatch.setattr(manager.source, "features", broken)
    unknown = await _send(client, REQUESTS["schedules"], entity)

    assert without["result"] == examples["not_offered"]
    assert nothing["result"] == examples["unavailable"]
    assert first["result"] == examples["ok"]
    assert second["result"] == examples["busy"]
    assert unknown["result"] == {"code": "ok"}
    assert asked == ["schedule", "now", "schedule"]


@pytest.mark.parametrize(
    ("on_robot", "expected"), [(True, True), (None, True), (False, False)]
)
def test_a_save_is_offered_until_the_vacuum_tells_otherwise(
    on_robot: bool | None, expected: bool
) -> None:
    """The first answer goes before the vacuum was asked where it keeps them."""
    told = schedules_answer_payload("ok", SCHEDULE_FEATURES, on_robot=on_robot)
    assert told["can_save"] is expected
    assert (told["takes_rooms"], len(told["modes"])) == (True, 5)


def test_a_robot_without_the_setting_offers_no_passes_of_a_schedule() -> None:
    told = schedules_answer_payload("ok", ONE_PASS_FEATURES, on_robot=True)
    assert told == COMMANDS["answers"]["schedules"]["one_pass"]


# What a save read last of its schedule: a clean of the whole home on weekdays.
SAVED = CleanTimer(
    id="1766570000001",
    status="on",
    cron="43 17 * * 1,2,3,4,5",
    method="start_clean",
    params={
        "segments": "0",
        "repeat": 1,
        "fan_power": 102,
        "water_box_mode": 202,
        "seq_type": 0,
        "map_index": -1,
        "mop_mode": 300,
        "clean_order_mode": 0,
    },
)


async def test_a_save_of_a_schedule_is_answered_with_it(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    manager = async_get_managers(hass)[0]
    monkeypatch.setattr(manager.source, "features", lambda: SCHEDULE_FEATURES)

    async def answer(result: ControlResult) -> dict[str, Any]:
        monkeypatch.setattr(websocket, "async_control", AsyncMock(return_value=result))
        told = await _send(client, REQUESTS["control_save_schedule"], entity)
        shown: dict[str, Any] = told["result"]
        return shown

    off = dataclasses.replace(SAVED, status="off")
    results = {
        "saved": ControlResult("ok", found=SAVED),
        "saved_but_off": ControlResult("ok", found=off),
        "saved_elsewhere": ControlResult(
            "saved_differently",
            differs="time_or_place",
            found=dataclasses.replace(off, cron="1 1 * * 1,2,3,4,5"),
        ),
        "other_settings": ControlResult(
            "saved_differently",
            differs="settings",
            found=dataclasses.replace(
                SAVED, params=cast(Any, SAVED.params) | {"water_box_mode": 203}
            ),
        ),
        "gone": ControlResult("refused", "settings_changed", found="gone"),
        # Nothing was read of it.
        "not_read": ControlResult("timeout"),
    }
    told = {name: await answer(result) for name, result in results.items()}
    assert told == COMMANDS["answers"]["control"]["save_schedule"]

    # What became of the save is told also when the schedule cannot be shown.
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    broken = Mock(side_effect=ZeroDivisionError)
    monkeypatch.setattr(manager.source, "features", broken)
    assert await answer(results["saved"]) == {"code": "ok"}
    assert ": one not known: ZeroDivisionError" in caplog.text


async def test_a_cleaning_read_answers_as_the_example(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    send = core.runtime_data.v1[0].properties_api.command.send
    before = len(send.call_args_list)

    answer = await _send(client, REQUESTS["read_cleaning"], entity)
    nothing = await _send(client, REQUESTS["read_cleaning"], "vacuum.nothing")

    # The test vacuum has no vac then mop: nothing is asked.
    assert answer["result"] == COMMANDS["answers"]["read_cleaning"]["example"]
    assert nothing["result"] == {"read": "unavailable", "cleaning": None}
    assert len(send.call_args_list) == before


def test_the_answers_of_an_order_read_are_the_listed_ones() -> None:
    answers = COMMANDS["answers"]["clean_order"]
    assert answers["codes"] == list(get_args(CleanOrderCode.__value__))
    examples = answers["examples"]
    assert ERRORS["clean_order"] == []
    # Only an answer of the robot has rooms: none is no failure.
    built = {
        "ok": CleanOrderAnswer("ok", 0, (2, 1, 3), "208732d03d5584ab"),
        "none": CleanOrderAnswer("ok", 0, (), "208732d03d5584ab"),
        "unsupported": CleanOrderAnswer("unsupported"),
        "unavailable": CleanOrderAnswer("unavailable"),
    }
    assert {name: clean_order_payload(one) for name, one in built.items()} == examples


async def test_an_order_read_answers_as_the_examples(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    examples = COMMANDS["answers"]["clean_order"]["examples"]
    send = core.runtime_data.v1[0].properties_api.command.send
    before = len(send.call_args_list)

    answer = await _send(client, REQUESTS["clean_order"], entity)
    nothing = await _send(client, REQUESTS["clean_order"], "vacuum.nothing")

    # The test vacuum keeps no order: nothing is asked.
    assert answer["result"] == examples["unsupported"]
    assert nothing["result"] == examples["unavailable"]
    assert len(send.call_args_list) == before


# A robot with named levels of water, whose rooms keep their passes.
ROOM_FEATURES = ControlFeatures(
    segment_clean_options=True,
    clean_modes=dataclasses.replace(SAROS_10R, is_water_slide_mode_supported=False),
    model=None,
    is_custom_clean_mode_count_supported=True,
)
# The same robot, which also keeps schedules, of rooms too, and one that can do nothing
# of that.
SCHEDULE_FEATURES = dataclasses.replace(
    ROOM_FEATURES,
    is_support_fetch_timer_summary=True,
    is_multi_map_segment_timer_supported=True,
    # Of the settings of a room: a schedule has its passes without it.
    is_custom_clean_mode_count_supported=False,
)
# The reverse: passes for a room, but none for a schedule.
ONE_PASS_FEATURES = dataclasses.replace(
    ROOM_FEATURES,
    clean_modes=dataclasses.replace(
        ROOM_FEATURES.clean_modes,
        is_clean_count_setting_supported=False,
        is_smart_clean_mode_set_supported=False,
        is_clean_then_mop_mode_supported=False,
    ),
)
PLAIN_FEATURES = ControlFeatures(
    segment_clean_options=False, clean_modes=CleanModeFeatures(), model=None
)
# Room 1 has a suction its mode does not offer, 2 no settings, 25 is on no map.
ROOM_TABLE = (
    {"segment": 3, "fan_power": 103, "water_box_mode": 203, "mop_mode": 300}
    | {"repeat": 2, "seq_type": 0},
    {"segment": 25, "fan_power": 102, "water_box_mode": 200, "mop_mode": 300},
    {"segment": 1, "fan_power": 105, "water_box_mode": 200, "mop_mode": 300},
)


def test_the_answers_of_a_room_settings_read_are_the_listed_ones() -> None:
    answers = COMMANDS["answers"]["room_settings"]
    assert answers["codes"] == list(get_args(CleanOrderCode.__value__))
    assert ERRORS["room_settings"] == []
    rooms = read_map_rooms(the_file(), 0)
    kept = Kept(rooms.map, rooms.version, ROOM_TABLE)
    built = {
        "ok": (RoomSettingsAnswer("ok", kept), ROOM_FEATURES),
        # What a room may be set to is told also without its settings.
        "failed": (RoomSettingsAnswer("failed"), ROOM_FEATURES),
        "unsupported": (
            RoomSettingsAnswer("unsupported"),
            dataclasses.replace(ROOM_FEATURES, clean_modes=CleanModeFeatures()),
        ),
        "unavailable": (RoomSettingsAnswer("unavailable"), None),
    }
    assert {
        name: room_settings_payload(answer, features, rooms)
        for name, (answer, features) in built.items()
    } == answers["examples"]


async def test_a_room_settings_read_answers_as_the_examples(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    examples = COMMANDS["answers"]["room_settings"]["examples"]
    request = REQUESTS["room_settings"]
    send = core.runtime_data.v1[0].properties_api.command.send
    before = len(send.call_args_list)

    without = await _send(client, request, entity)
    nothing = await _send(client, request, "vacuum.nothing")

    # The test vacuum has no such mode: nothing is asked.
    assert without["result"] == examples["unsupported"]
    assert nothing["result"] == examples["unavailable"]
    assert len(send.call_args_list) == before

    manager = async_get_managers(hass)[0]
    rooms = read_map_rooms(the_file(), 0)
    kept = Kept(rooms.map, rooms.version, ROOM_TABLE)
    monkeypatch.setattr(manager, "_map_rooms", rooms)
    monkeypatch.setattr(manager.source, "features", lambda: ROOM_FEATURES)
    monkeypatch.setattr(
        manager,
        "async_read_room_settings",
        AsyncMock(return_value=RoomSettingsAnswer("ok", kept)),
    )
    assert (await _send(client, request, entity))["result"] == examples["ok"]

    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    broken = Mock(side_effect=ZeroDivisionError)
    monkeypatch.setattr(manager.source, "features", broken)
    unread = await _send(client, request, entity)
    assert unread["result"] == examples["unavailable"]
    assert "features not read: ZeroDivisionError" in caplog.text


def _ran(room: int, seconds: int, **more: Any) -> RoomPass:
    item = RoomPass(room, seconds, True, 4, 3, 0, 2, None)
    return dataclasses.replace(item, **more)


def _advice(
    table: tuple[dict[str, int], ...],
    cleans: list[tuple[RoomPass, ...]],
    floors: dict[int, int],
    **more: Any,
) -> dict[str, Any]:
    """The suggestion for a home of the example's rooms, as it is sent."""
    rooms = read_map_rooms(the_file(), 0)
    given = AdviceInput(
        rooms=cells_by_room(rooms),
        floors=floors,
        cleans=[PastClean(number, passes) for number, passes in enumerate(cleans)],
        since={},
        visit_days={},
        ever_days={},
        untold_days=[],
        zone=UTC,
        today=date(2026, 6, 30),
        own={
            segment_of(entry): values_of(entry, ROOM_FEATURES.clean_modes)
            for entry in table
        },
        features=ROOM_FEATURES.clean_modes,
        keeps_passes=True,
    )
    advice = room_advice(dataclasses.replace(given, **more))
    known = RoomSettingsAnswer("ok", Kept(rooms.map, rooms.version, table))
    return room_advice_payload(advice, ROOM_FEATURES, known)


def advice_examples() -> dict[str, dict[str, Any]]:
    """The examples of a suggestion; together they have every reason and none."""
    # Room 1 only vacuums, with Max+, for which Max is suggested; 2 has no settings.
    first = (
        {"segment": 1, "fan_power": 108, "water_box_mode": 200, "mop_mode": 300},
        {"segment": 3, "fan_power": 104, "water_box_mode": 203, "mop_mode": 300},
    )
    # Only room 3 has any, for a tiled floor.
    tiled = ({"segment": 3, "fan_power": 104, "water_box_mode": 203, "mop_mode": 300},)
    return {
        # By the settings of `ROOM_TABLE`: room 1 is only vacuumed now, 2 a bedroom
        # without any that is cleaned rarely, 3 an ordinary one on tiles in two passes.
        "ok": _advice(
            ROOM_TABLE,
            [
                (
                    _ran(1, 900 + number, passes=1),
                    _ran(2, 400, kind=2),
                    _ran(3, 200, passes=1),
                )
                for number in range(3)
            ],
            {2: 3, 3: 4},
            visit_days={
                2: [date(2026, 6, 30) - timedelta(days=day) for day in (1, 7, 15)]
            },
        ),
        # After one clean, of rooms 1 and 2: the suction is that of the settings of
        # room 1, the rest the defaults.
        "ok_first_clean": _advice(
            first, [(_ran(1, 300, water=0), _ran(2, 400))], {3: 4}
        ),
        # Room 1 was never mopped, and 2 is a kitchen, which gets more water on tiles.
        "ok_dry_and_floor": _advice(
            tiled,
            [
                (_ran(1, 300, water=0), _ran(2, 400, kind=14), _ran(3, 200))
                for _ in range(3)
            ],
            {2: 3, 3: 4},
        ),
    }


def test_the_examples_of_the_advice_are_what_the_integration_builds() -> None:
    built = advice_examples()
    assert {name: as_json(answer) for name, answer in built.items()} == {
        name: as_json(answer)
        for name, answer in ROOM_ADVICE["examples"].items()
        if answer["code"] == "ok"
    }
    reasons = [
        tuple(reason["code"] for reason in goal["reasons"])
        for answer in built.values()
        for room in answer["rooms"]
        for goal in room["goals"].values()
    ]
    assert {code for codes in reasons for code in codes} == set(
        get_args(ReasonCode.__value__)
    )
    assert {(), ("basic",), ("own", "basic")} <= set(reasons)


async def test_an_advice_answers_as_the_examples(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    request, examples = REQUESTS["room_advice"], ROOM_ADVICE["examples"]
    assert ROOM_ADVICE["codes"] == list(
        dict.fromkeys(answer["code"] for answer in examples.values())
    )
    assert ERRORS["room_advice"] == []
    send = core.runtime_data.v1[0].properties_api.command.send
    before = len(send.call_args_list)

    # The test vacuum has no such mode, the other is not there.
    without = await _send(client, request, entity)
    assert without["result"] == examples["unsupported"]
    nothing = await _send(client, request, "vacuum.nothing")
    assert nothing["result"] == examples["unavailable"]

    # One that has it, but whose rooms are not known.
    manager = async_get_managers(hass)[0]
    monkeypatch.setattr(manager.source, "features", lambda: ROOM_FEATURES)
    unread = await _send(client, request, entity)
    assert unread["result"] == examples["unavailable"]
    monkeypatch.setattr(manager.source, "features", Mock(side_effect=ZeroDivisionError))
    broken = await _send(client, request, entity)
    assert broken["result"] == examples["unavailable"]
    assert len(send.call_args_list) == before


async def test_a_change_of_the_rooms_is_answered_with_their_settings(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _core, _, (entity,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    answers = COMMANDS["answers"]
    refused = answers["control"]["room_settings"]["settings_changed"]
    manager = async_get_managers(hass)[0]
    rooms = read_map_rooms(the_file(), 0)
    known = RoomSettingsAnswer("ok", Kept(rooms.map, rooms.version, ROOM_TABLE))
    result = ControlResult("refused", "settings_changed", room_settings=known)
    monkeypatch.setattr(websocket, "async_control", AsyncMock(return_value=result))
    monkeypatch.setattr(manager.source, "features", lambda: ROOM_FEATURES)
    monkeypatch.setattr(manager, "_map_rooms", rooms)

    told = await _send(client, REQUESTS["control_room_settings"], entity)
    assert told["result"] == refused | {
        "room_settings": answers["room_settings"]["examples"]["ok"]
    }

    # Of another map by now: left out, not told as an answer without them.
    monkeypatch.setattr(manager, "_map_rooms", None)
    told = await _send(client, REQUESTS["control_room_settings"], entity)
    assert told["result"] == refused


def map_drawing_examples() -> dict[str, Any]:
    """The answers of ``map_drawing``, of made-up maps."""
    raw = drawn_file(changes={17: carpet(DRAWN_ROOMS, [])})
    drawing, rooms = read_map_drawing(raw, 1), read_map_rooms(raw, 1)
    pin = MapObstacle(None, None, "0123456789abcdef", 1, None, 0.25, 0.75)
    found = MapObstacles(100, 100, (pin,))
    old = read_map_drawing(MAPS["old model"], 1)
    views = {
        "ok": MapView.of(drawing, rooms, found, (1,)),
        "zones": MapView.of(drawing, rooms, found, None, "zones"),
        "target": MapView.of(drawing, rooms, found, None, "target"),
        "held": MapView(drawing.held(), held=True),
        # Of an older model: no flags of the route, and what it does not tell is null.
        "bare": MapView.of(old, read_map_rooms(MAPS["old model"], 1), None, None),
        **{
            reason: MapView(MapDrawingNone(reason))
            for reason in get_args(MapDrawingReason.__value__)
        },
    }
    return {
        name: json.loads(json.dumps(map_drawing_payload(view)))
        for name, view in views.items()
    }


def record_drawing_examples() -> dict[str, Any]:
    """The answers of ``record_drawing``, of made-up maps."""
    raw = drawn_file(changes={17: carpet(DRAWN_ROOMS, [])})
    pin = MapObstacle(None, None, "0123456789abcdef", 1, None, 0.25, 0.75)
    none = {"of_zones": False, "of_rooms": False}
    views = {
        "zones": record_view(
            cut_layers(raw),
            RecordOf(1, is_patrol=False, of_zones=True, of_rooms=False, pins=(pin,)),
        ),
        "patrol": record_view(
            cut_layers(raw, patrol=True), RecordOf(1, is_patrol=True, **none, pins=())
        ),
        **{
            reason: MapView(MapDrawingNone(reason))
            for reason in get_args(RecordDrawingReason.__value__)
        },
    }
    return {
        name: json.loads(json.dumps(record_drawing_payload(view)))
        for name, view in views.items()
    }


@pytest.mark.parametrize(
    ("command", "built", "reasons", "refusals"),
    [
        (COMMAND_MAP_DRAWING, map_drawing_examples, MapDrawingReason, ["not_found"]),
        (
            COMMAND_RECORD_DRAWING,
            record_drawing_examples,
            RecordDrawingReason,
            ["not_found", "unavailable"],
        ),
    ],
)
def test_the_examples_of_the_drawing_are_what_the_integration_builds(
    command: str,
    built: Callable[[], dict[str, Any]],
    reasons: Any,
    refusals: list[str],
) -> None:
    name = command.removeprefix("roborock_dashboard/")
    answers = COMMANDS["answers"][name]

    def plain(answer: dict[str, Any]) -> dict[str, Any]:
        """Unpacked, as another build of zlib may pack the same bytes otherwise."""
        if answer["code"] == "none":
            return answer
        route, carpets = answer["route"], answer["carpets"]
        packed = carpets and carpets["cells"]
        return answer | {
            "carpets": carpets and carpets | {"cells": packed and unpacked(packed)},
            "cells": unpacked(answer["cells"]),
            "route": route
            and {name: text and unpacked(text) for name, text in route.items()},
        }

    assert {name: plain(answer) for name, answer in built().items()} == {
        name: plain(answer) for name, answer in answers["examples"].items()
    }
    assert answers["reasons"] == list(get_args(reasons.__value__))
    assert REQUESTS[name]["type"] == command
    assert ERRORS[name] == refusals


def test_the_example_of_the_rooms_is_what_the_integration_builds() -> None:
    example = COMMANDS["answers"]["map_rooms"]["example"]

    built = map_rooms_payload(read_map_rooms(the_file(), example["map"]))

    assert as_json(built) == as_json(example)
    assert COMMANDS["answers"]["map_rooms"]["example_none"] is None
    assert ERRORS["map_rooms"] == ["not_found"]
    # Fractions of the picture and cells: what the card reads them by.
    assert len(expand(example["cells"])) == example["width"] * example["height"]
    assert {label["id"] for label in example["labels"]} <= set(expand(example["cells"]))
