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

from custom_components.roborock_dashboard import control
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import (
    CONF_CHANGE_CAMERA_SETTINGS,
    CONF_CHANGE_DEVICE_SETTINGS,
)
from custom_components.roborock_dashboard.live import DeviceRow
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.parsing.schedules import schedule_version
from custom_components.roborock_dashboard.parsing.timers import (
    CleanTimer,
    parse_timer_detail,
)
from custom_components.roborock_dashboard.util import short_id
from custom_components.roborock_dashboard.websocket import device_settings_payload
from tests.parsing.test_schedules import HOME
from tests.sim.commands import WRITES
from tests.sim.core import Simulated
from tests.sim.house import HALLWAY, KITCHEN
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
SWITCH_SCHEDULE = {
    "action": "switch_schedule",
    "schedule": "1766570000001",
    "on": False,
    "version": "",
}
DELETE_SCHEDULE = {"action": "delete_schedule", "schedule": "1766570000001"}
# A new one of the whole home, on Mondays.
SAVE_SCHEDULE = {
    "action": "save_schedule",
    "schedule": "1766570000009",
    "version": None,
    "time": "18:05",
    "days": [1],
    "place": {"kind": "whole_home"},
    "values": {
        "mode": "vac_and_mop",
        "fan": 102,
        "water": 202,
        "route": 300,
        "passes": 1,
    },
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
@pytest.mark.parametrize(
    "change",
    [
        CARPET_FIRST,
        DOCK_SETTING,
        SWITCH_SCHEDULE,
        SWITCH_SCHEDULE | {"on": True},
        DELETE_SCHEDULE,
    ],
    ids=["read", "plain", "schedule off", "schedule on", "schedule deleted"],
)
async def test_a_request_past_the_card_is_refused_before_anything(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    simulated: Simulated,
    hass_read_only_user: Any,
    user_client: Any,
    request_as: Request,
    caplog: pytest.LogCaptureFixture,
    change: dict[str, Any],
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
        f"Control {change['action']} of {short_id(manager.duid)}: refused (admins_only)"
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


CLEAN, PATROL, PATROL_ON, OLD_PATROL = (f"176657000000{n}" for n in range(1, 5))
PATROLS = ["43 17 * * 1", ["start_patrol"]]
SCHEDULES = (
    [CLEAN, "off", ["43 17 * * 1", ["start_clean", HOME]]],
    [PATROL, "off", PATROLS],
    [PATROL_ON, "on", PATROLS],
    [OLD_PATROL, "disable", PATROLS],
)
EVERYBODY = {CONF_CHANGE_DEVICE_SETTINGS: "all", CONF_CHANGE_CAMERA_SETTINGS: "all"}


def schedule_rights(payload: dict[str, Any]) -> tuple[bool, bool, list[str | None]]:
    """What the user may do with the schedules, and what is against turning each on."""
    schedules = payload["schedules"]
    blocked = [entry["blocked"] for entry in schedules["entries"]]
    return schedules["can_change"], schedules["can_turn_on_other"], blocked


class TestSchedules:
    """The schedules: the vacuum's option, and for a patrol the camera's too."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        return SimulatedVacuum().with_schedules(*SCHEDULES)

    @pytest.fixture(autouse=True)
    def without_waits(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)
        monkeypatch.setattr(control, "SCHEDULE_READ_BACK_SECONDS", 0)

    @pytest.fixture
    def read(self, hass: HomeAssistant, request_as: Request) -> Request:
        """Have the schedules read as a user, and give what that user is shown."""

        async def read(client: Any) -> dict[str, Any]:
            answer = await request_as(client, "schedules", panel="schedule")
            assert (answer["code"], answer["can_save"]) == ("ok", True)
            await hass.async_block_till_done(wait_background_tasks=True)
            payload = await request_as(client, "live")
            assert payload["schedules"]["status"] == "ready"
            return payload

        return read

    @pytest.fixture
    def switch(self, simulated: Simulated, request_as: Request) -> Request:
        """Turn a schedule on or off, by default in the version the robot has now."""

        async def switch(
            client: Any, timer_id: str, *, on: bool, version: str | None = None
        ) -> dict[str, Any]:
            assert simulated.vacuum.timers is not None
            timer = parse_timer_detail(timer_id, [simulated.vacuum.timers[timer_id]])
            assert isinstance(timer, CleanTimer)
            return await request_as(
                client,
                "control",
                action="switch_schedule",
                schedule=timer_id,
                on=on,
                version=version or schedule_version(timer),
            )

        return switch

    @pytest.mark.parametrize(
        "simulated_options",
        [
            {CONF_CHANGE_DEVICE_SETTINGS: device, CONF_CHANGE_CAMERA_SETTINGS: camera}
            for device in ("all", "admins")
            for camera in ("all", "admins")
        ],
    )
    async def test_two_users_see_their_own_rights(  # noqa: PLR0913, PLR0917 - fixtures
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        simulated_options: dict[str, str],
        hass_ws_client: Any,
        user_client: Any,
        request_as: Request,
        read: Request,
    ) -> None:
        admin = await hass_ws_client(hass)
        theirs = schedule_rights(await read(user_client))
        mine = schedule_rights(await request_as(admin, "live"))

        assert mine == (True, True, [None, None, None, "disable"])
        may_change = simulated_options[CONF_CHANGE_DEVICE_SETTINGS] == "all"
        may_other = set(simulated_options.values()) == {"all"}
        patrol = None if may_other else "admins_only"
        assert theirs == (may_change, may_other, [None, patrol, None, "disable"])

    @pytest.mark.parametrize("simulated_options", [EVERYBODY])
    async def test_the_new_options_reach_an_open_subscription(
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        user_client: Any,
        request_as: Request,
    ) -> None:
        live = await Subscription.open(
            user_client, "subscribe_live", simulated.vacuum_entity_id
        )
        [manager] = async_get_managers(hass)
        assert manager.async_read_schedules("schedule") == "ok"
        first = await live.until(
            lambda p: p["schedules"]["status"] == "ready", "the schedules"
        )
        assert schedule_rights(first) == (True, True, [None, None, None, "disable"])

        hass.config_entries.async_update_entry(simulated.entry, options=ADMINS)
        await hass.async_block_till_done()
        [manager] = async_get_managers(hass)
        # A reload forgets what was read.
        assert manager.async_read_schedules("schedule") == "ok"

        await live.until(
            lambda p: (
                schedule_rights(p)
                == (False, False, [None, "admins_only", None, "disable"])
            ),
            "the rights of administrators",
        )

    @only_admins
    async def test_locked_they_are_read_and_not_changed(
        self,
        simulated: Simulated,
        user_client: Any,
        request_as: Request,
        read: Request,
        switch: Request,
    ) -> None:
        payload = await read(user_client)
        assert len(payload["schedules"]["entries"]) == len(SCHEDULES)
        simulated.vacuum.sent.clear()

        for answer in (
            await switch(user_client, CLEAN, on=True),
            await switch(user_client, PATROL_ON, on=False),
            await request_as(user_client, "control", **DELETE_SCHEDULE),
            await request_as(user_client, "control", **SAVE_SCHEDULE),
        ):
            assert answer == REFUSED
        assert simulated.vacuum.sent == []

    @pytest.mark.parametrize(
        "simulated_options",
        [
            {CONF_CHANGE_DEVICE_SETTINGS: device, CONF_CHANGE_CAMERA_SETTINGS: camera}
            for device in ("all", "admins")
            for camera in ("all", "admins")
        ],
    )
    async def test_a_save_is_answered_as_the_connection_is_shown_it(  # noqa: PLR0913, PLR0917 - fixtures
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        simulated_options: dict[str, str],
        hass_ws_client: Any,
        user_client: Any,
        request_as: Request,
        read: Request,
    ) -> None:
        await read(user_client)
        simulated.vacuum.sent.clear()
        rights = simulated_options.values()
        may_save = simulated_options[CONF_CHANGE_DEVICE_SETTINGS] == "all"
        admin = await hass_ws_client(hass)

        for client, new, saves, patrol in (
            (user_client, "1766570000008", may_save, set(rights) == {"all"}),
            (admin, "1766570000009", True, True),
        ):
            answer = await request_as(
                client, "control", **SAVE_SCHEDULE | {"schedule": new}
            )
            if not saves:
                assert answer == REFUSED
                assert simulated.vacuum.sent == []
                continue
            shown = (await request_as(client, "live"))["schedules"]["entries"]
            assert answer == {"code": "ok", "schedule": shown[-1]}
            assert (shown[-1]["id"], shown[-1]["state"]) == (new, "on")
            # An id that a patrol has: the answer shows it, and who may turn it on.
            answer = await request_as(
                client, "control", **SAVE_SCHEDULE | {"schedule": PATROL}
            )
            assert answer == {
                "code": "refused",
                "reason": "settings_changed",
                "schedule": shown[1],
            }
            assert shown[1]["blocked"] == (None if patrol else "admins_only")

    async def test_a_save_of_rooms_goes_with_their_map(
        self,
        simulated: Simulated,
        user_client: Any,
        request_as: Request,
        read: Request,
    ) -> None:
        await read(user_client)
        grid = await request_as(user_client, "map_rooms")
        place = {
            "kind": "rooms",
            "map": grid["map"],
            "map_rooms_version": grid["version"],
            "segments": [HALLWAY, KITCHEN],
        }

        answer = await request_as(
            user_client, "control", **SAVE_SCHEDULE | {"place": place}
        )

        assert answer["code"] == "ok"
        entry = answer["schedule"]
        assert [room["id"] for room in entry["rooms"]] == [HALLWAY, KITCHEN]
        assert (entry["map"], entry["time"]) == (grid["map"], "18:05")
        [params] = [p for name, p in simulated.vacuum.sent if name == "set_timer"]
        assert params[0][1][1][1]["segments"] == f"{HALLWAY},{KITCHEN}"

    async def test_a_save_is_answered_also_while_the_list_is_not_read(
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        user_client: Any,
        request_as: Request,
        switch: Request,
    ) -> None:
        simulated.vacuum.custom_handlers["get_timer_summary"] = lambda _params: "ok"
        await request_as(user_client, "schedules", panel="schedule")
        await hass.async_block_till_done(wait_background_tasks=True)
        timers = simulated.vacuum.timers
        assert timers is not None
        timers[CLEAN][2] = [
            "43 17 * * 1",
            ["start_clean", HOME | {"water_box_mode": 202}],
        ]
        timer = parse_timer_detail(CLEAN, [timers[CLEAN]])
        assert isinstance(timer, CleanTimer)

        answer = await request_as(
            user_client,
            "control",
            **SAVE_SCHEDULE | {"schedule": CLEAN, "version": schedule_version(timer)},
        )

        assert answer["code"] == "ok"
        entry = answer["schedule"]
        assert (entry["id"], entry["time"], entry["state"]) == (CLEAN, "18:05", "on")
        schedules = (await request_as(user_client, "live"))["schedules"]
        assert (schedules["status"], schedules["entries"]) == ("unread", [])

    async def test_without_the_camera_a_patrol_is_not_turned_on(
        self,
        simulated: Simulated,
        user_client: Any,
        request_as: Request,
        read: Request,
        switch: Request,
    ) -> None:
        """The defaults: everybody changes the vacuum, administrators the camera."""
        await read(user_client)
        simulated.vacuum.sent.clear()

        assert await switch(user_client, PATROL, on=True) == REFUSED
        assert simulated.vacuum.sent == [("get_timer_detail", [PATROL])]

        for answer in (
            await switch(user_client, CLEAN, on=True),
            await switch(user_client, CLEAN, on=False),
            await switch(user_client, PATROL_ON, on=False),
            await request_as(
                user_client, "control", action="delete_schedule", schedule=PATROL
            ),
        ):
            assert answer == {"code": "ok"}
        assert [item for item in simulated.vacuum.sent if item[0] in WRITES] == [
            ("upd_timer", [CLEAN, "on"]),
            ("upd_timer", [CLEAN, "off"]),
            ("upd_timer", [PATROL_ON, "off"]),
            ("del_timer", [PATROL]),
        ]

    async def test_one_that_became_a_patrol_is_judged_by_the_fresh_read(
        self,
        simulated: Simulated,
        user_client: Any,
        read: Request,
        switch: Request,
    ) -> None:
        shown = (await read(user_client))["schedules"]["entries"][0]
        assert (shown["kind"], shown["blocked"]) == ("clean", None)
        assert simulated.vacuum.timers is not None
        simulated.vacuum.timers[CLEAN][2] = PATROLS

        old = await switch(user_client, CLEAN, on=True, version=shown["version"])
        assert old == {"code": "refused", "reason": "settings_changed"}
        assert await switch(user_client, CLEAN, on=True) == REFUSED
        assert [item for item in simulated.vacuum.sent if item[0] in WRITES] == []

    async def test_an_administrator_turns_a_patrol_on(
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        hass_ws_client: Any,
        read: Request,
        switch: Request,
    ) -> None:
        client = await hass_ws_client(hass)
        await read(client)

        assert await switch(client, PATROL, on=True) == {"code": "ok"}
        assert ("upd_timer", [PATROL, "on"]) in simulated.vacuum.sent

    @pytest.mark.parametrize("simulated_options", [EVERYBODY])
    async def test_a_user_with_both_rights_turns_a_patrol_on(
        self, user_client: Any, read: Request, switch: Request
    ) -> None:
        await read(user_client)
        assert await switch(user_client, PATROL, on=True) == {"code": "ok"}
