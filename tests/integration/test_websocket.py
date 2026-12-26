import dataclasses
import json
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.components.websocket_api.const import DOMAIN as WS
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from custom_components.roborock_dashboard.live import (
    ActionFeatures,
    DrawnMap,
    LiveClean,
)
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.notes import StatusNotes
from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEvent,
    CleanTimelineEventType,
    CleanTimelineField,
    MapLimits,
    MapObstacle,
    MapObstacles,
)
from custom_components.roborock_dashboard.parsing.clean_modes import (
    get_cleaning_settings,
)
from custom_components.roborock_dashboard.parsing.dock_task import DockTask
from custom_components.roborock_dashboard.websocket import live_payload
from tests.entity_helpers import (
    coordinator,
    entity_id,
    manager_of,
    register_core_device,
    send_manager_added,
    setup_ours,
)
from tests.json_helpers import as_json
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeStatus,
    make_properties_api,
    make_timeline,
    room_event,
    timeline_event,
)
from tests.parsing.test_clean_modes import SAROS_10R
from tests.photo_helpers import UIDS
from tests.timeline_helpers import BASE

KEYS = {
    "has_photos_tab",
    "can_delete_photos",
    "can_reset_rooms",
    "supports_live",
    "active",
    "state",
    "battery",
    "area_m2",
    "duration_s",
    "begin",
    "room_id",
    "rooms",
    "map_entity",
    "map_before_patrol",
    "obstacles",
    "map_rooms_version",
    "task_rooms",
    "map_limits",
    "map_drawing",
    "clean_open",
    "returning",
    "unknown_errors",
    "dock_tray",
    "back_type",
    "dock_task",
    "control_features",
    "events",
    "cleaning",
    "device_settings",
    "schedules",
    "notes",
}


def _vacuum(duid: str, status: FakeStatus | None = None) -> Any:
    return coordinator(duid, properties_api=make_properties_api(status))


def _register_core_vacuum(hass: HomeAssistant, core, duid: str, name: str) -> str:
    """Register core's vacuum entity on the vacuum's device; return its id."""
    device = register_core_device(hass, core, duid, name)
    return (
        er.async_get(hass)
        .async_get_or_create(
            "vacuum",
            "roborock",
            duid,
            suggested_object_id=name.lower(),
            config_entry=core,
            device_id=device.id,
        )
        .entity_id
    )


async def _setup(hass: HomeAssistant, make_roborock_entry, *duids: str):
    core = make_roborock_entry([_vacuum(duid, FakeStatus(**IDLE)) for duid in duids])
    ids = [_register_core_vacuum(hass, core, d, f"Vac {d}") for d in duids]
    entry = await setup_ours(hass)
    return core, entry, ids


async def test_live_returns_payload_for_vacuum_entity(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    status = FakeStatus(**ACTIVE, battery=80, clean_area=12_340_000, clean_time=300)
    core = make_roborock_entry([_vacuum("a", status)])
    vacuum_id = _register_core_vacuum(hass, core, "a", "Kitchen")
    entry = await setup_ours(hass)
    manager = manager_of(entry, "a")
    manager.live.timeline = CleanTimeline(
        BASE,
        [
            timeline_event(CleanTimelineEventType.state_change, BASE + 1),
            room_event(CleanTimelineEventType.segment_enter, 16, BASE + 2),
        ],
    )
    manager.live.room_id = 16
    manager.live.rooms = {16: "Kitchen"}
    manager.live.map_entity = "image.kitchen_map"

    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/live", "entity_id": vacuum_id}
    )
    msg = await client.receive_json()

    assert msg["success"]
    result = msg["result"]
    assert set(result) == KEYS
    assert result["supports_live"] is True
    assert result["active"] is True
    assert result["state"] == "cleaning"
    assert result["battery"] == 80
    assert result["area_m2"] == 12.3
    assert result["duration_s"] == 300
    assert result["begin"] == BASE
    assert result["room_id"] == 16
    assert result["rooms"] == {"16": "Kitchen"}
    assert result["map_entity"] == "image.kitchen_map"
    assert [e["time"] for e in result["events"]] == [BASE + 1, BASE + 2]
    assert result["events"][1] == {
        "time": BASE + 2,
        "type": "segment_enter",
        "raw_type": int(CleanTimelineEventType.segment_enter),
        "values": {str(int(CleanTimelineField.segment_id)): 16},
    }


async def test_live_accepts_the_core_vacuum_entity_and_our_entities(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    _, _, (vacuum_id,) = await _setup(hass, make_roborock_entry, "a")
    ours = [
        entity_id(hass, "event", "a", "clean_timeline"),
        entity_id(hass, "sensor", "a", "last_clean_event"),
    ]
    client = await hass_ws_client(hass)
    for eid in [vacuum_id, *ours]:
        await client.send_json_auto_id(
            {"type": "roborock_dashboard/live", "entity_id": eid}
        )
        msg = await client.receive_json()
        assert msg["success"], eid
        assert set(msg["result"]) == KEYS


async def test_live_unknown_entity_is_not_found(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    await _setup(hass, make_roborock_entry, "secretduid")
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/live", "entity_id": "vacuum.nope"}
    )
    msg = await client.receive_json()
    assert not msg["success"]
    assert msg["error"]["code"] == "not_found"
    assert "secretduid" not in json.dumps(msg)


async def test_live_entity_without_device_is_not_found(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    await _setup(hass, make_roborock_entry, "a")
    registry = er.async_get(hass)
    registry.async_get_or_create("vacuum", "other", "x")
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/live", "entity_id": "vacuum.other_x"}
    )
    assert (await client.receive_json())["error"]["code"] == "not_found"


async def test_live_entity_whose_device_vanished_is_not_found(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    _, _, (vacuum_id,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    # The device disappears between the entity lookup and the device lookup.
    with patch.object(dr.DeviceRegistry, "async_get", return_value=None):
        await client.send_json_auto_id(
            {"type": "roborock_dashboard/live", "entity_id": vacuum_id}
        )
        assert (await client.receive_json())["error"]["code"] == "not_found"


async def test_live_entity_without_manager_is_not_found(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    core, _, _ = await _setup(hass, make_roborock_entry, "a")
    # A device of the core integration that has no V1 manager (another model),
    # and a device that is not a Roborock one at all.
    no_manager = _register_core_vacuum(hass, core, "other", "Other")
    stranger = dr.async_get(hass).async_get_or_create(
        config_entry_id=core.entry_id, identifiers={("elsewhere", "a")}
    )
    stray = er.async_get(hass).async_get_or_create(
        "vacuum", "elsewhere", "a", device_id=stranger.id, config_entry=core
    )
    client = await hass_ws_client(hass)
    for eid in (no_manager, stray.entity_id):
        await client.send_json_auto_id(
            {"type": "roborock_dashboard/live", "entity_id": eid}
        )
        msg = await client.receive_json()
        assert msg["error"]["code"] == "not_found"


async def test_payload_is_json_serializable_and_has_no_raw_dicts() -> None:
    live = LiveClean(
        active=True,
        supports_live=True,
        timeline=CleanTimeline(
            BASE,
            [
                room_event(CleanTimelineEventType.segment_enter, 16),
                timeline_event(CleanTimelineEventType.unknown, BASE, {99: 7}),
            ],
        ),
        state="cleaning",
        battery=50,
        area_m2=1.5,
        duration_s=60,
        room_id=16,
    )
    payload = live_payload(live, photos_tab=False, locked=(), can_reset_rooms=True)
    assert json.loads(json.dumps(payload)) == payload
    for event in payload["events"]:
        assert set(event) == {"time", "type", "raw_type", "values"}
        assert type(event["type"]) is str
        assert all(
            type(k) is str and type(v) is int for k, v in event["values"].items()
        )
    assert payload["events"][1]["type"] == "unknown"
    assert payload["events"][1]["values"] == {"99": 7}


async def test_payload_of_an_empty_clean() -> None:
    assert live_payload(
        LiveClean(), photos_tab=False, locked=(), can_reset_rooms=False
    ) == {
        "has_photos_tab": False,
        "can_delete_photos": True,
        "can_reset_rooms": False,
        "supports_live": False,
        "active": False,
        "state": None,
        "battery": None,
        "area_m2": None,
        "duration_s": None,
        "begin": None,
        "room_id": None,
        "rooms": {},
        "map_entity": None,
        "map_before_patrol": False,
        "obstacles": None,
        "map_rooms_version": None,
        "task_rooms": None,
        "map_limits": None,
        "map_drawing": None,
        "clean_open": False,
        "returning": False,
        "unknown_errors": [],
        "dock_tray": False,
        "back_type": None,
        "dock_task": None,
        "control_features": {
            "order": False,
            "skip": False,
            "add_area": False,
            "room_settings": False,
            "custom_start": False,
        },
        "events": [],
        "cleaning": None,
        "device_settings": None,
        "schedules": None,
        "notes": {
            "pause_minutes": None,
            "quiet_hours": None,
            "map": None,
            "off_peak": False,
            "off_peak_from": None,
        },
    }


async def test_payload_of_an_open_clean_and_unknown_errors() -> None:
    payload = live_payload(
        LiveClean(clean_open=True, returning=True, unknown_errors=("vacuum", "dock")),
        photos_tab=False,
        locked=(),
        can_reset_rooms=True,
    )

    assert payload["clean_open"] is True
    assert payload["returning"] is True
    assert payload["unknown_errors"] == ["vacuum", "dock"]


def test_payload_has_the_notes_as_in_the_example_of_the_card() -> None:
    example = json.loads(
        (
            Path(__file__).parents[1] / "fixtures/websocket/live_robot_settings.json"
        ).read_text()
    )
    notes = StatusNotes(
        quiet_hours=("22:00", "07:00"),
        map="dock_moved",
        off_peak=True,
        off_peak_from="22:00",
    )
    payload = live_payload(
        LiveClean(notes=notes), photos_tab=False, locked=(), can_reset_rooms=True
    )
    assert as_json(payload["notes"]) == as_json(example["notes"])
    paused = live_payload(
        LiveClean(notes=StatusNotes(pause_minutes=0)),
        photos_tab=False,
        locked=(),
        can_reset_rooms=True,
    )
    assert paused["notes"]["pause_minutes"] == 0


async def test_payload_says_why_the_robot_goes_to_the_dock() -> None:
    assert (
        live_payload(
            LiveClean(back_type=4), photos_tab=False, locked=(), can_reset_rooms=True
        )["back_type"]
        == 4
    )


@pytest.mark.parametrize("task", ["clean_tray", "drain_tank"])
async def test_payload_says_what_the_dock_does(task: DockTask) -> None:
    assert live_payload(
        LiveClean(dock_task=task), photos_tab=False, locked=(), can_reset_rooms=True
    )["dock_task"] == (task)


async def test_payload_says_whether_the_dock_has_a_tray() -> None:
    assert (
        live_payload(
            LiveClean(dock_tray=True), photos_tab=False, locked=(), can_reset_rooms=True
        )["dock_tray"]
        is True
    )


async def test_payload_of_the_obstacles() -> None:
    live = LiveClean(
        obstacles=MapObstacles(
            320,
            200,
            (
                MapObstacle("FAKEPHOTO-0", UIDS[0], UIDS[0], 49, 86, 0.25, 0.78),
                MapObstacle(None, None, "0123456789abcdef", None, None, 0.5, 0.5),
                MapObstacle(None, None, "fedcba9876543210", 999, None, 0.0, 1.0),
            ),
        )
    )

    payload = live_payload(live, photos_tab=False, locked=(), can_reset_rooms=True)

    assert payload["obstacles"] == {
        "width": 320,
        "height": 200,
        "items": [
            {
                "key": UIDS[0],
                "id": UIDS[0],
                "type": "pet",
                "code": 49,
                "accuracy": 86,
                "x": 0.25,
                "y": 0.78,
            },
            {
                "key": "0123456789abcdef",
                "id": None,
                "type": "obstacle",
                "code": None,
                "accuracy": None,
                "x": 0.5,
                "y": 0.5,
            },
            {
                "key": "fedcba9876543210",
                "id": None,
                "type": "unknown",
                "code": 999,
                "accuracy": None,
                "x": 0.0,
                "y": 1.0,
            },
        ],
    }
    assert "FAKEPHOTO" not in json.dumps(payload)


async def test_payload_has_no_duid(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    duid = "SECRETDUID1234"
    _, _, (vacuum_id,) = await _setup(hass, make_roborock_entry, duid)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/live", "entity_id": vacuum_id}
    )
    assert duid not in json.dumps(await client.receive_json())
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_live", "entity_id": vacuum_id}
    )
    assert duid not in json.dumps(await client.receive_json())


async def test_subscribe_sends_initial_and_updates(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    _, entry, (vacuum_id,) = await _setup(hass, make_roborock_entry, "a")
    manager = manager_of(entry, "a")
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_live", "entity_id": vacuum_id}
    )
    first = await client.receive_json()
    assert first["success"]
    assert first["result"] is None
    initial = await client.receive_json()
    assert initial["type"] == "event"
    assert initial["event"]["events"] == []

    manager.live.timeline = make_timeline(2)
    manager._notify(tuple(manager.live.timeline.events))
    update = await client.receive_json()
    assert update["id"] == first["id"]
    assert update["event"] == live_payload(
        manager.live, photos_tab=False, locked=(), can_reset_rooms=True
    )
    assert len(update["event"]["events"]) == 2


async def test_subscribe_receives_status_only_updates(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    core = make_roborock_entry([_vacuum("a", FakeStatus(**IDLE, battery=90))])
    vacuum_id = _register_core_vacuum(hass, core, "a", "Kitchen")
    entry = await setup_ours(hass)
    vacuum = entry.runtime_data[0].coordinator
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_live", "entity_id": vacuum_id}
    )
    await client.receive_json()  # result
    assert (await client.receive_json())["event"]["battery"] == 90

    vacuum.poll(battery=85)
    update = await client.receive_json()
    assert update["event"]["battery"] == 85
    assert update["event"]["events"] == []


async def test_unsubscribe_removes_listener(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    _, entry, (vacuum_id,) = await _setup(hass, make_roborock_entry, "a")
    manager = manager_of(entry, "a")
    before = len(manager._listeners)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_live", "entity_id": vacuum_id}
    )
    sub_id = (await client.receive_json())["id"]
    await client.receive_json()
    assert len(manager._listeners) == before + 1

    await client.send_json_auto_id(
        {"type": "unsubscribe_events", "subscription": sub_id}
    )
    assert (await client.receive_json())["success"]
    assert len(manager._listeners) == before


async def test_disconnect_removes_listener(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    _, entry, (vacuum_id,) = await _setup(hass, make_roborock_entry, "a")
    manager = manager_of(entry, "a")
    before = len(manager._listeners)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_live", "entity_id": vacuum_id}
    )
    await client.receive_json()
    await client.receive_json()
    await client.close()
    await hass.async_block_till_done()
    assert len(manager._listeners) == before


async def test_subscribe_unknown_entity_is_not_found(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_live", "entity_id": "vacuum.nope"}
    )
    msg = await client.receive_json()
    assert not msg["success"]
    assert msg["error"]["code"] == "not_found"


async def test_two_vacuums_answer_independently(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    _, entry, (kitchen, upstairs) = await _setup(hass, make_roborock_entry, "a", "b")
    manager_of(entry, "b").live.battery = 33
    manager_of(entry, "a").live.battery = 77
    client = await hass_ws_client(hass)
    batteries = {}
    for eid in (kitchen, upstairs):
        await client.send_json_auto_id(
            {"type": "roborock_dashboard/live", "entity_id": eid}
        )
        batteries[eid] = (await client.receive_json())["result"]["battery"]
    assert batteries == {kitchen: 77, upstairs: 33}

    await client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_live", "entity_id": upstairs}
    )
    await client.receive_json()
    await client.receive_json()
    manager_of(entry, "a")._notify(())
    manager_of(entry, "b").live.battery = 30
    manager_of(entry, "b")._notify(())
    update = await client.receive_json()
    assert update["event"]["battery"] == 30


async def test_requires_authenticated_user(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    await _setup(hass, make_roborock_entry, "a")
    handlers = hass.data[WS]
    for command in ("roborock_dashboard/live", "roborock_dashboard/subscribe_live"):
        handler, _schema = handlers[command]
        # Registered through async_response: a coroutine function wrapped into a
        # task runner, and not marked as unauthenticated.
        assert not getattr(handler, "_ws_unauth", False)
        assert handler.__module__.startswith("custom_components.roborock_dashboard")


async def _subscribe(client, entity_id: str) -> int:
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_live", "entity_id": entity_id}
    )
    msg_id = (await client.receive_json())["id"]
    await client.receive_json()  # the first payload
    return msg_id


async def test_subscription_survives_a_manager_reload(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    _, entry, (vacuum_id,) = await _setup(hass, make_roborock_entry, "a")
    old = manager_of(entry, "a")
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, vacuum_id)

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    new = manager_of(entry, "a")
    assert new is not old
    # The new manager's current payload arrives at once.
    pushed = await client.receive_json()
    assert pushed["id"] == msg_id
    assert pushed["event"] == live_payload(
        new.live, photos_tab=False, locked=(), can_reset_rooms=True
    )

    new.live.battery = 11
    new._notify(())
    update = await client.receive_json()
    assert update["id"] == msg_id
    assert update["event"]["battery"] == 11
    assert old._listeners == []
    assert len(new._listeners) >= 1


async def test_disconnect_after_reload_leaves_no_listeners(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    _, entry, (vacuum_id,) = await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    await _subscribe(client, vacuum_id)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    new = manager_of(entry, "a")
    with_sub = len(new._listeners)
    await client.close()
    await hass.async_block_till_done()
    assert len(new._listeners) == with_sub - 1


async def test_other_vacuum_announced_does_not_move_the_subscription(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    _, entry, (vacuum_id,) = await _setup(hass, make_roborock_entry, "a")
    mine = manager_of(entry, "a")
    client = await hass_ws_client(hass)
    await _subscribe(client, vacuum_id)
    before = len(mine._listeners)

    other = VacuumManager(hass, entry, _vacuum("b"))
    send_manager_added(hass, entry, other)
    await hass.async_block_till_done()

    assert len(mine._listeners) == before
    assert other._listeners == []
    mine.live.battery = 5
    mine._notify(())
    assert (await client.receive_json())["event"]["battery"] == 5


async def test_invalid_entity_id_is_rejected(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    await _setup(hass, make_roborock_entry, "a")
    client = await hass_ws_client(hass)
    for command in ("live", "subscribe_live"):
        await client.send_json_auto_id(
            {"type": f"roborock_dashboard/{command}", "entity_id": "Not An Entity"}
        )
        msg = await client.receive_json()
        assert msg["error"]["code"] == "invalid_format"


async def test_live_websocket_fixtures_match_manager_payload(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    fixtures = Path(__file__).parents[1] / "fixtures" / "websocket"
    active_fixture = json.loads((fixtures / "live_active.json").read_text())
    idle_fixture = json.loads((fixtures / "live_idle.json").read_text())
    unknown_fixture = json.loads((fixtures / "live_mode_unknown.json").read_text())

    status = FakeStatus(**ACTIVE, battery=82, clean_area=14_200_000, clean_time=1080)
    core = make_roborock_entry([_vacuum("a", status)])
    vacuum_id = _register_core_vacuum(hass, core, "a", "Saros 10R")
    entry = await setup_ours(hass)
    manager = manager_of(entry, "a")
    manager.live.rooms = {16: "Kitchen", 17: "Living room"}
    manager.live.map_entity = "image.saros_10r_downstairs"
    manager.live.room_id = 16
    manager.live.map_rooms_version = "0123456789abcdef"
    # A room clean of the kitchen and the living room.
    manager.live.task_rooms = (16, 17)
    # A zone that is turned, a no-mop zone and a wall that leaves the picture.
    manager.live.map_limits = MapLimits(
        no_go=(((0.125, 0.25), (0.3125, 0.225), (0.325, 0.35), (0.1375, 0.375)),),
        no_mop=(((0.6, 0.5), (0.75, 0.5), (0.75, 0.625), (0.6, 0.625)),),
        walls=(((0.5, 0.75), (1.0125, 0.75)),),
    )
    manager.live.map_drawing = DrawnMap("fedcba9876543210", 0)
    # The settings of the vacuum have examples of their own.
    manager.live.device_settings = ()
    manager.live.obstacles = MapObstacles(
        1024,
        768,
        (
            MapObstacle("FAKEPHOTO-0", UIDS[0], UIDS[0], 49, 86, 0.25, 0.78),
            MapObstacle(None, None, "c26dd84c4b81e950", 0, None, 0.6125, 0.4),
        ),
    )
    manager.live.timeline = CleanTimeline(
        1700000000,
        [
            timeline_event(CleanTimelineEventType.clean_start, 1700000000),
            room_event(CleanTimelineEventType.segment_clean_start, 17, 1700000300),
            room_event(CleanTimelineEventType.segment_clean_end, 17, 1700000780),
            room_event(CleanTimelineEventType.segment_clean_start, 16, 1700000840),
            CleanTimelineEvent(
                time=1700000960,
                event_type=CleanTimelineEventType.unknown,
                raw_type=99,
                values={1: 82},
            ),
        ],
    )
    # A robot that keeps an order and settings of the rooms, and takes the actions of
    # a clean.
    manager.live.control_features = ActionFeatures(
        order=True, skip=True, add_area=True, room_settings=True, custom_start=True
    )
    # A Saros 10R in vac then mop, whose settings may be changed.
    vac_then_mop = get_cleaning_settings(
        SAROS_10R,
        "",
        fan_power=103,
        water_box_mode=230,
        mop_mode=304,
        repeat=1,
        seq_type=1,
    )
    assert vac_then_mop is not None
    # A robot whose room clean takes passes (feature 114), as the Saros 10R.
    manager.live.cleaning = dataclasses.replace(vac_then_mop, rooms_take_passes=True)

    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/live", "entity_id": vacuum_id}
    )
    assert as_json((await client.receive_json())["result"]) == as_json(active_fixture)

    manager.live = LiveClean(
        supports_live=True,
        active=False,
        state="charging",
        battery=100,
        rooms={16: "Kitchen", 17: "Living room"},
        map_entity="image.saros_10r_downstairs",
        # Another model in SmartPlan: no rows.
        cleaning=get_cleaning_settings(
            SAROS_10R,
            "",
            fan_power=110,
            water_box_mode=209,
            mop_mode=306,
            repeat=1,
            seq_type=None,
        ),
    )
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/live", "entity_id": vacuum_id}
    )
    assert as_json((await client.receive_json())["result"]) == as_json(idle_fixture)

    # Vac and mop values and the cleaning sequence not read yet: the rows of
    # Vac & Mop without a mode, the passes without options.
    unknown = get_cleaning_settings(
        SAROS_10R,
        "",
        fan_power=104,
        water_box_mode=225,
        mop_mode=300,
        repeat=1,
        seq_type=None,
    )
    assert unknown is not None
    manager.live = dataclasses.replace(
        manager.live,
        cleaning=dataclasses.replace(unknown, rooms_take_passes=True),
        # A map without the block of the no-mop zones: they are not known.
        map_limits=MapLimits(no_go=(), no_mop=None, walls=(((0.5, 0.75), (0.5, 1.0)),)),
    )
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/live", "entity_id": vacuum_id}
    )
    assert as_json((await client.receive_json())["result"]) == as_json(unknown_fixture)
