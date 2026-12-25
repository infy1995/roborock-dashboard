"""The websocket command that sends the figures of the cleans."""

from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.roborock_dashboard.clean_rows import CleanRow, RoomRun
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import MapRooms
from custom_components.roborock_dashboard.parsing.map_rooms import MapFrame
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from tests.entity_helpers import manager_of
from tests.integration.test_websocket import _setup
from tests.integration.test_websocket_history import home
from tests.json_helpers import as_json

DUID = "SECRETDUID1234"
FIXTURE = Path(__file__).parents[1] / "fixtures" / "websocket" / "statistics.json"
WARSAW = ZoneInfo("Europe/Warsaw")
SUBSCRIBE = "roborock_dashboard/subscribe_statistics"
KITCHEN, LIVING, BATH = 16, 17, 18
NAMES = {
    0: {KITCHEN: "Kitchen", LIVING: "Living room"},
    1: {KITCHEN: "Bedroom"},
}
# The living room was split into itself and the bathroom, which has no name yet.
BEFORE = {KITCHEN: 500, LIVING: 1000}
AFTER = {KITCHEN: 500, LIVING: 600, BATH: 400}


def at(month: int, day: int, hour: int = 9) -> int:
    return int(datetime(2026, month, day, hour, tzinfo=WARSAW).timestamp())


def row(begin: int, runs: dict[int, int] | None = None, **more: Any) -> CleanRow:
    figures: dict[str, Any] = {
        "duration": 1800,
        "cleaned_area": 24_500_000,
        "complete": 1,
        "clean_type": 3,
        "map_flag": 0,
        "mop_washes": 2,
        "emptyings": 1,
        "avoid_count": 4,
        "rooms": tuple(RoomRun(room, s, 1, 1, 0) for room, s in (runs or {}).items()),
        "errors": (),
        "obstacles": {},
    }
    return CleanRow(id=begin, begin=begin, **(figures | more))


# A patrol tells obstacles, rooms and cells too, and none of them is a clean's.
PATROL = row(
    at(12, 24, 20),
    {BATH: 600},
    clean_type=5,
    map_rooms={KITCHEN: 9999, BATH: 9999},
    obstacles={49: 9},
    errors=(1,),
)
ROWS = [
    row(at(11, 11), {KITCHEN: 840, LIVING: 900}, map_rooms=BEFORE),
    row(at(11, 25), {KITCHEN: 800, LIVING: 900}, map_rooms=BEFORE),
    # It does not tell whether it completed.
    row(at(12, 5), {KITCHEN: 780}, map_rooms=AFTER, errors=(8,), complete=None),
    row(at(12, 13), {KITCHEN: 1000}, map_flag=1, obstacles={2: 1}),
    row(at(12, 16), clean_type=2, obstacles={5: 1, 2: 2}),
    # Interrupted, and it tells neither its rooms nor what it avoided.
    row(at(12, 20), complete=0, avoid_count=None),
    row(at(12, 22), {KITCHEN: 840, LIVING: 600}, obstacles={-1: 1}, errors=(8, 5)),
    PATROL,
    row(at(12, 25, 8), {KITCHEN: 900}, map_rooms=AFTER, errors=(-1,)),
]


@pytest.fixture(autouse=True)
async def home_time(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Just after midnight at home, when it is still the day before in UTC."""
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    await hass.config.async_set_time_zone("Europe/Warsaw")
    now = datetime(2026, 12, 25, 0, 30, tzinfo=WARSAW)
    monkeypatch.setattr(dt_util, "now", lambda zone=WARSAW: now.astimezone(zone))


def give(manager: VacuumManager, *rows: CleanRow, current: int | None = 0) -> None:
    """Put the vacuum's maps into core, and the rows where they are kept."""
    api = manager.coordinator.properties_api
    api.home = home(NAMES, names={0: "Ground floor"})
    api.maps.current_map = current
    # As many cells of each room as ``AFTER`` has.
    manager._map_rooms = MapRooms(
        0, "0" * 16, 50, 40, "a500q500r600s400", (), MapFrame(1, 0, 0, 0, 1, 0)
    )
    manager.clean_rows.upsert(rows)


@pytest.fixture
async def manager(hass: HomeAssistant, make_roborock_entry: Any) -> VacuumManager:
    _, entry, _ = await _setup(hass, make_roborock_entry, DUID)
    found = manager_of(entry, DUID)
    found.coordinator.properties_api.maps = SimpleNamespace(current_map=None)
    return found


async def subscribe(client: Any, entity: str = "vacuum.vac_secretduid1234") -> Any:
    await client.send_json_auto_id({"type": SUBSCRIBE, "entity_id": entity})
    return await client.receive_json()


async def first_payload(client: Any) -> dict[str, Any]:
    answer = await subscribe(client)
    assert answer["success"], answer
    assert answer["result"] is None
    event = await client.receive_json()
    assert event["id"] == answer["id"]
    payload: dict[str, Any] = event["event"]
    return payload


async def test_the_payload_is_the_example(
    hass: HomeAssistant, hass_ws_client: Any, manager: VacuumManager
) -> None:
    give(manager, *ROWS)
    send = manager.coordinator.properties_api.command.send
    send.reset_mock()

    payload = await first_payload(await hass_ws_client(hass))

    assert as_json(payload) == as_json(json.loads(FIXTURE.read_text(encoding="utf-8")))
    # Worked out of what is kept: the robot is asked nothing.
    send.assert_not_called()
    assert DUID not in as_json(payload)


async def test_nothing_of_a_patrol_goes_into_the_figures_of_cleans(
    hass: HomeAssistant, hass_ws_client: Any, manager: VacuumManager
) -> None:
    give(manager, *(kept for kept in ROWS if kept is not PATROL))
    client = await hass_ws_client(hass)
    without = await first_payload(client)
    manager.clean_rows.upsert([PATROL])
    manager.clean_rows.notify()

    found = (await client.receive_json())["event"]

    assert (found["weeks"][-1]["patrols"], found["months"][-1]["patrols"]) == (1, 1)
    found["weeks"][-1]["patrols"] = found["months"][-1]["patrols"] = 0
    # Beside them, all patrols stand on their own.
    assert (found["patrols"]["count"], without["patrols"]) == (1, None)
    found["patrols"] = None
    assert as_json(found) == as_json(without)


async def test_no_clean_and_rows_that_cannot_be_read_are_told_apart(
    hass: HomeAssistant, hass_ws_client: Any, manager: VacuumManager
) -> None:
    give(manager, PATROL)
    client = await hass_ws_client(hass)
    nothing = {
        "readable": True,
        "today": "2026-12-25",
        "since": None,
        "recent_days": 30,
        "weeks": [],
        "months": [],
        "maps": [],
        "obstacles": None,
        "errors": None,
        "pace": None,
        "patrols": {
            "count": 1,
            "duration": 1800,
            "since": "2026-12-24",
            "partial": False,
        },
    }
    assert await first_payload(client) == nothing
    manager.clean_rows._rows, manager.clean_rows._readable = {}, False
    unreadable = nothing | {"readable": False, "patrols": None}
    assert await first_payload(client) == unreadable


async def test_without_a_current_map_no_map_is_the_current_one(
    hass: HomeAssistant, hass_ws_client: Any, manager: VacuumManager
) -> None:
    give(manager, *ROWS, current=None)
    maps = (await first_payload(await hass_ws_client(hass)))["maps"]
    assert [(of_map["map"], of_map["current"]) for of_map in maps] == [
        (0, False),
        (1, False),
    ]
    # The rooms with a name only, by the cells of the rows.
    assert [(room["room"], room["cells"]) for room in maps[0]["rooms"]] == [
        (KITCHEN, 500),
        (LIVING, 600),
    ]


async def test_the_current_map_goes_first_and_has_its_own_cells_only(
    hass: HomeAssistant, hass_ws_client: Any, manager: VacuumManager
) -> None:
    # The grid is still that of the other map.
    give(manager, *ROWS, current=1)
    maps = (await first_payload(await hass_ws_client(hass)))["maps"]
    assert [(of_map["map"], of_map["name"]) for of_map in maps] == [
        (1, "Map 1"),
        (0, "Ground floor"),
    ]
    assert [room["cells"] for room in maps[0]["rooms"]] == [None]


async def test_a_robot_clock_ahead_gives_no_day_after_today(
    hass: HomeAssistant, hass_ws_client: Any, manager: VacuumManager
) -> None:
    ahead = at(12, 29)
    give(
        manager,
        row(ahead, {KITCHEN: 600}),
        row(ahead + 1),
        row(ahead + 2, clean_type=2),
    )
    payload = await first_payload(await hass_ws_client(hass))
    ground = payload["maps"][0]
    assert payload["since"] == "2026-12-25"
    assert ground["untold_last_day"] == "2026-12-25"
    assert ground["zones"]["last_day"] == "2026-12-25"
    kitchen = ground["rooms"][0]
    assert (kitchen["last_day"], kitchen["since"]) == ("2026-12-25", "2026-12-25")


async def test_a_change_of_the_rows_is_sent_until_the_client_leaves(
    hass: HomeAssistant, hass_ws_client: Any, manager: VacuumManager
) -> None:
    give(manager, *ROWS[:2])
    client = await hass_ws_client(hass)
    assert (await first_payload(client))["weeks"][-1]["cleans"] == 0
    manager.clean_rows.upsert(ROWS[-1:])
    manager.clean_rows.notify()
    assert (await client.receive_json())["event"]["weeks"][-1]["cleans"] == 1

    await client.close()
    await hass.async_block_till_done()
    assert manager.clean_rows._listeners == []


async def test_a_client_that_came_before_the_rows_were_read_is_told(
    hass: HomeAssistant, hass_ws_client: Any, manager: VacuumManager
) -> None:
    # As for a vacuum that was just added and still reads its files.
    manager.clean_rows._readable = False
    client = await hass_ws_client(hass)
    assert not (await first_payload(client))["readable"]

    await manager.clean_rows.async_load()

    assert (await client.receive_json())["event"]["readable"]


async def test_a_reload_moves_the_subscription(
    hass: HomeAssistant, hass_ws_client: Any, manager: VacuumManager
) -> None:
    client = await hass_ws_client(hass)
    assert (await first_payload(client))["since"] is None

    assert await hass.config_entries.async_reload(manager.entry.entry_id)
    await hass.async_block_till_done()
    assert (await client.receive_json())["event"]["since"] is None
    assert manager.clean_rows._listeners == []

    new = manager_of(manager.entry, DUID)
    assert new is not manager
    give(new, *ROWS)
    new.clean_rows.notify()
    assert (await client.receive_json())["event"]["since"] == "2026-11-11"


async def test_an_unknown_vacuum_is_not_found(
    hass: HomeAssistant, hass_ws_client: Any, manager: VacuumManager
) -> None:
    answer = await subscribe(await hass_ws_client(hass), "vacuum.nope")
    assert answer["error"]["code"] == "not_found"


async def test_every_signed_in_user_sees_the_figures(
    hass: HomeAssistant,
    hass_ws_client: Any,
    hass_read_only_access_token: str,
    manager: VacuumManager,
) -> None:
    client = await hass_ws_client(hass, access_token=hass_read_only_access_token)
    assert (await first_payload(client))["today"] == "2026-12-25"


def fail(*_: Any) -> Any:
    raise RuntimeError("SECRET-TOKEN-1f9d")


async def test_a_first_payload_that_fails_refuses_the_subscription(
    hass: HomeAssistant,
    hass_ws_client: Any,
    manager: VacuumManager,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    client = await hass_ws_client(hass)
    with monkeypatch.context() as patch:
        patch.setattr(manager.source, "known_map_flags", fail)
        answer = await subscribe(client)
    assert answer["error"]["code"] == "unavailable"
    assert manager.clean_rows._listeners == []
    assert f"{SUBSCRIBE} of ...1234 refused: RuntimeError" in caplog.messages
    assert "SECRET-TOKEN-1f9d" not in caplog.text
    # It may ask again.
    assert (await first_payload(client))["readable"]


async def test_a_later_payload_that_fails_keeps_the_subscription(
    hass: HomeAssistant,
    hass_ws_client: Any,
    manager: VacuumManager,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    client = await hass_ws_client(hass)
    await first_payload(client)
    give(manager, *ROWS)
    with monkeypatch.context() as patch:
        patch.setattr(manager.source, "known_map_flags", fail)
        manager.clean_rows.notify()
    name = vacuum_hash(DUID)[:6]
    assert f"Clean rows {name}: a listener failed: RuntimeError" in caplog.messages
    assert "SECRET-TOKEN-1f9d" not in caplog.text

    manager.clean_rows.notify()
    # Nothing came of the one that failed: this is the next message.
    assert (await client.receive_json())["event"]["since"] == "2026-11-11"


async def test_the_log_holds_counts_only(
    hass: HomeAssistant,
    hass_ws_client: Any,
    manager: VacuumManager,
    caplog: pytest.LogCaptureFixture,
) -> None:
    give(manager, *ROWS)
    caplog.clear()
    await first_payload(await hass_ws_client(hass))
    lines = [line for line in caplog.messages if line.startswith("Statistics")]
    assert lines == ["Statistics of ...1234: worked out of 9 rows, 7 weeks, 2 months"]
