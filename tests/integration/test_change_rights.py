"""Who may change the settings of the vacuum: the option, by the real websocket.

An administrator and another user are connected at once, on the simulated vacuum
with all settings. The card is not asked: what it dims is refused here too.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import pytest
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_READ_ONLY
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning

from custom_components.roborock_dashboard.const import (
    CONF_CHANGE_CAMERA_SETTINGS,
    CONF_CHANGE_DEVICE_SETTINGS,
)
from custom_components.roborock_dashboard.live import DeviceRow
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.util import short_id
from custom_components.roborock_dashboard.websocket import device_settings_payload
from tests.sim.commands import WRITES
from tests.sim.core import Simulated
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import Subscription, within

type Request = Callable[..., Awaitable[dict[str, Any]]]

ADMINS = {CONF_CHANGE_DEVICE_SETTINGS: "admins"}
GROUPS = {"dock", "carpet", "floor", "robot"}
REFUSED = json.loads(
    (Path(__file__).parents[1] / "fixtures" / "websocket" / "commands.json").read_text(
        encoding="utf-8"
    )
)["answers"]["control"]["device_setting"]["admins_only"]
# A setting that a clean holds back: the robot's status is read right before it.
CARPET_FIRST = {
    "action": "set_device_setting",
    "group": "carpet",
    "setting": "carpet_first",
    "option": "0",
}
DOCK_SETTING = {
    "action": "set_device_setting",
    "group": "dock",
    "setting": "wash_towel_mode",
    "option": "1",
}
only_admins = pytest.mark.parametrize("simulated_options", [ADMINS])


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    return SimulatedVacuum().with_settings().with_camera()


@pytest.fixture
async def user_client(
    hass_ws_client: Any, hass: HomeAssistant, hass_read_only_access_token: str
) -> Any:
    """The connection of a user who is no administrator."""
    return await hass_ws_client(hass, access_token=hass_read_only_access_token)


@pytest.fixture
def request_as(simulated: Simulated) -> Request:
    async def send(client: Any, command: str, **fields: Any) -> dict[str, Any]:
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

    return send


def blocks(payload: dict[str, Any]) -> dict[str, set[str | None]]:
    """The reasons of the rows of each group but the camera, with an own option."""
    return {
        group: {row["blocked"] for row in found["rows"]}
        for group, found in payload["device_settings"].items()
        if group != "camera"
    }


def camera_blocks(payload: dict[str, Any]) -> set[str | None]:
    """The reasons of the rows of the camera."""
    return {row["blocked"] for row in payload["device_settings"]["camera"]["rows"]}


ALL_LOCKED: dict[str, set[str | None]] = {group: {"admins_only"} for group in GROUPS}


@only_admins
async def test_two_users_see_their_own_reason(
    hass: HomeAssistant,
    simulated: Simulated,
    hass_ws_client: Any,
    user_client: Any,
    request_as: Request,
) -> None:
    entity = simulated.vacuum_entity_id
    admin_live = await Subscription.open(
        await hass_ws_client(hass), "subscribe_live", entity
    )
    user_live = await Subscription.open(user_client, "subscribe_live", entity)

    first = await admin_live.until(lambda _: True, "the first payload")
    assert blocks(first) == {group: {None} for group in GROUPS}
    theirs = await user_live.until(lambda _: True, "the first payload")
    assert blocks(theirs) == ALL_LOCKED

    # An open clean holds back the carpets and some of the floors.
    simulated.vacuum.clean_task = RoborockInCleaning.global_clean_not_complete
    await simulated.coordinator.async_refresh()

    pushed = await admin_live.until(
        lambda p: "task_running" in blocks(p)["carpet"], "the clean"
    )
    assert blocks(pushed) == {
        "dock": {None},
        "carpet": {"task_running"},
        "floor": {None, "task_running"},
        "robot": {None},
    }
    theirs = await user_live.until(lambda _: True, "the same update")
    assert blocks(theirs) == ALL_LOCKED

    # The values and choices are still told, and the jobs of the dock are theirs too.
    for group in GROUPS:
        for mine, same in zip(
            pushed["device_settings"][group]["rows"],
            theirs["device_settings"][group]["rows"],
            strict=True,
        ):
            assert same == mine | {"blocked": "admins_only"}
    jobs = theirs["device_settings"]["dock"]["actions"]
    assert jobs == pushed["device_settings"]["dock"]["actions"] != []

    # The single request likewise.
    admin = await hass_ws_client(hass)
    again = await request_as(admin, "live")
    assert blocks(again) == blocks(pushed)


@pytest.mark.parametrize(
    ("value", "options", "blocked"),
    [
        ("1", ("0", "1"), "admins_only"),
        # Nothing to choose from, for administrators neither.
        ("1", (), None),
        # Not read yet: what it offers is not known.
        (None, (), "admins_only"),
    ],
)
def test_a_row_that_only_shows_its_value_is_locked_for_nobody(
    value: str | None, options: tuple[str, ...], blocked: str | None
) -> None:
    row = DeviceRow("camera", "pet_care", "ready", value, options)
    sent = device_settings_payload([row], locked={"camera"})
    assert sent is not None
    assert sent["camera"]["rows"][0]["blocked"] == blocked


@only_admins
async def test_live_once_tells_the_user_too(
    simulated: Simulated, user_client: Any, request_as: Request
) -> None:
    assert blocks(await request_as(user_client, "live")) == ALL_LOCKED


@only_admins
async def test_rights_given_meanwhile_count_at_the_next_push_and_request(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    simulated: Simulated,
    hass_read_only_user: Any,
    hass_read_only_access_token: str,
    hass_ws_client: Any,
    user_client: Any,
    request_as: Request,
) -> None:
    # Opened before, and never again, on a connection of its own.
    live = await Subscription.open(
        await hass_ws_client(hass, access_token=hass_read_only_access_token),
        "subscribe_live",
        simulated.vacuum_entity_id,
    )
    await live.until(lambda p: blocks(p) == ALL_LOCKED, "the rows of administrators")

    async def group_of_user(group: str) -> None:
        await hass.auth.async_update_user(hass_read_only_user, group_ids=[group])
        # An update that changes nothing is not pushed.
        simulated.vacuum.status.battery -= 1
        await simulated.coordinator.async_refresh()

    assert await request_as(user_client, "control", **DOCK_SETTING) == REFUSED

    await group_of_user(GROUP_ID_ADMIN)
    free = {group: {None} for group in GROUPS}
    await live.until(lambda p: blocks(p) == free, "the rows free")
    assert blocks(await request_as(user_client, "live"))["dock"] == {None}
    answer = await request_as(user_client, "control", **DOCK_SETTING)
    assert answer == {"code": "ok"}

    await group_of_user(GROUP_ID_READ_ONLY)
    await live.until(lambda p: blocks(p) == ALL_LOCKED, "the rows held back again")
    assert blocks(await request_as(user_client, "live"))["dock"] == {"admins_only"}
    assert await request_as(user_client, "control", **DOCK_SETTING) == REFUSED


@only_admins
@pytest.mark.parametrize("change", [CARPET_FIRST, DOCK_SETTING], ids=["read", "plain"])
async def test_a_request_past_the_card_is_refused_before_anything(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    simulated: Simulated,
    hass_read_only_user: Any,
    user_client: Any,
    request_as: Request,
    caplog: pytest.LogCaptureFixture,
    change: dict[str, str],
) -> None:
    caplog.set_level(logging.DEBUG, "custom_components.roborock_dashboard")
    [manager] = async_get_managers(hass)
    ends = asyncio.Event()

    async def control() -> str:
        await ends.wait()
        return "done"

    running = asyncio.ensure_future(manager.async_control(control))
    for _ in range(5):
        await asyncio.sleep(0)
    before = len(simulated.vacuum.sent)
    caplog.clear()

    # It would wait for the control that runs, which nothing ends.
    assert await request_as(user_client, "control", **change) == REFUSED
    assert not running.done()

    ends.set()
    assert await running == "done"
    await hass.async_block_till_done()
    assert simulated.vacuum.sent[before:] == []
    ours = [
        r.getMessage() for r in caplog.records if r.name.startswith("custom_components")
    ]
    line = (
        f"Control set_device_setting of {short_id(manager.duid)}: refused (admins_only)"
    )
    assert line in ours
    for told in (hass_read_only_user.id, hass_read_only_user.name):
        assert all(told not in message for message in ours)


@only_admins
async def test_an_administrator_changes_a_setting(
    hass: HomeAssistant,
    simulated: Simulated,
    hass_ws_client: Any,
    request_as: Request,
) -> None:
    client = await hass_ws_client(hass)

    assert await request_as(client, "control", **DOCK_SETTING) == {"code": "ok"}

    writes = [item for item in simulated.vacuum.sent if item[0] in WRITES]
    assert writes == [("set_wash_towel_mode", {"wash_mode": 1})]


@pytest.mark.parametrize("simulated_options", [{}, {CONF_CHANGE_DEVICE_SETTINGS: 1}])
async def test_everybody_may_by_default(
    simulated: Simulated, user_client: Any, request_as: Request
) -> None:
    payload = await request_as(user_client, "live")
    assert blocks(payload) == {group: {None} for group in GROUPS}
    answer = await request_as(user_client, "control", **DOCK_SETTING)
    assert answer == {"code": "ok"}


@only_admins
@pytest.mark.parametrize(
    ("command", "fields", "sent"),
    [
        ("control", {"action": "whole_home"}, "app_start"),
        ("control", {"action": "clean_tray"}, "app_amethyst_self_check"),
        ("control", {"action": "reset_part", "part": "filter"}, "reset_consumable"),
        ("device_settings", {"group": "dock"}, "get_wash_water_temperature"),
    ],
)
async def test_the_other_requests_stay_open(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    hass: HomeAssistant,
    simulated: Simulated,
    user_client: Any,
    request_as: Request,
    command: str,
    fields: dict[str, str],
    sent: str,
) -> None:
    answer = await request_as(user_client, command, **fields)

    assert answer == {"code": "ok"}
    await hass.async_block_till_done(wait_background_tasks=False)
    assert sent in [name for name, _ in simulated.vacuum.sent]


@only_admins
async def test_a_clean_of_rooms_stays_open(
    simulated: Simulated, user_client: Any, request_as: Request
) -> None:
    rooms = await request_as(user_client, "map_rooms")

    answer = await request_as(
        user_client,
        "control",
        action="rooms",
        map=rooms["map"],
        map_rooms_version=rooms["version"],
        segments=[rooms["labels"][0]["id"]],
        repeat=1,
    )

    assert answer == {"code": "ok"}
    assert "app_segment_clean" in [name for name, _ in simulated.vacuum.sent]


@pytest.mark.parametrize(
    "simulated_options",
    [
        {CONF_CHANGE_DEVICE_SETTINGS: device, CONF_CHANGE_CAMERA_SETTINGS: camera}
        for device in ("all", "admins")
        for camera in ("all", "admins")
    ],
)
async def test_each_option_holds_back_its_own(
    simulated: Simulated,
    simulated_options: dict[str, str],
    user_client: Any,
    request_as: Request,
) -> None:
    payload = await request_as(user_client, "live")

    free = simulated_options[CONF_CHANGE_DEVICE_SETTINGS] == "all"
    assert blocks(payload) == ({g: {None} for g in GROUPS} if free else ALL_LOCKED)
    may_change = simulated_options[CONF_CHANGE_CAMERA_SETTINGS] == "all"
    assert payload["can_delete_photos"] is may_change
    assert ("admins_only" in camera_blocks(payload)) is not may_change


async def test_the_new_option_reaches_an_open_subscription(
    hass: HomeAssistant, simulated: Simulated, user_client: Any
) -> None:
    live = await Subscription.open(
        user_client, "subscribe_live", simulated.vacuum_entity_id
    )
    first = await live.until(lambda _: True, "the first payload")
    assert blocks(first) == {group: {None} for group in GROUPS}

    hass.config_entries.async_update_entry(simulated.entry, options=ADMINS)
    await hass.async_block_till_done()

    await live.until(lambda p: blocks(p) == ALL_LOCKED, "the rows of administrators")
