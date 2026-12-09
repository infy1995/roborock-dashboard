"""The contract with the card, from the integration's side.

`tests/fixtures/websocket/commands.json` holds the requests exactly as the card
sends them (its `src/data/contract.test.tsx` and `src/card/shell.test.tsx`
check that) and the refusal codes the card handles. Here each request goes
through Home Assistant's real websocket, schema included, and may only be
answered or refused with a listed code. The payloads are checked against their
examples where they are made (test_websocket*.py).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, get_args

import pytest
from homeassistant.core import HomeAssistant

from custom_components.roborock_dashboard.const import MAX_RETENTION
from custom_components.roborock_dashboard.manager import PastMapStatus, PhotoError
from tests.integration.test_websocket import _setup

COMMANDS = json.loads(
    (Path(__file__).parents[1] / "fixtures" / "websocket" / "commands.json").read_text(
        encoding="utf-8"
    )
)
REQUESTS: dict[str, dict[str, Any]] = COMMANDS["requests"]
ERRORS: dict[str, list[str]] = COMMANDS["errors"]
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
        ("photo_update", {"uid": "0000000000000000000g"}),
        ("photo_delete", {"uid": "00000000000000000001" * 2}),
        ("obstacle_photo", {"uid": None}),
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


def test_the_codes_of_a_photo_refusal_are_the_listed_ones() -> None:
    """The card decides what each of them means to the user."""
    assert sorted(get_args(PhotoError.__value__)) == sorted(ERRORS["obstacle_photo"])


def test_the_codes_of_a_map_refusal_are_the_listed_ones() -> None:
    """A busy robot and a vacuum that is not loaded; the rest is a status."""
    assert ERRORS["record_map"] == ["busy", "not_found", "unavailable"]
    assert set(get_args(PastMapStatus.__value__)) >= {"busy"}
