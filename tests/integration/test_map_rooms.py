"""The rooms and the frame of the current map: the source, the manager, the card."""

import asyncio
import dataclasses
import logging
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest
from homeassistant.components.roborock.coordinator import RoborockCoordinators
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.dispatcher import (
    async_dispatcher_connect,
    async_dispatcher_send,
)
from pytest_homeassistant.common import MockConfigEntry
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import DOMAIN
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import (
    MapLimits,
    MapRoomsError,
    read_map_rooms,
)
from custom_components.roborock_dashboard.source import MapRotated, RawCommandSource
from custom_components.roborock_dashboard.websocket import (
    live_payload,
    map_rooms_payload,
)
from tests.entity_helpers import coordinator, manager_of, setup_ours
from tests.integration.test_map_obstacles import content
from tests.integration.test_websocket import _register_core_vacuum
from tests.json_helpers import as_json
from tests.live_helpers import (
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_properties_api,
    map_traits,
)
from tests.map_helpers import block, grid_block, le, map_file
from tests.parsing.test_map_rooms import CELLS, HEIGHT, LEFT, TOP, WIDTH, the_file

SECRET = b"SECRETBYTES"
ROOM_CLEAN = RoborockInCleaning.segment_clean_not_complete


def told_managers(hass: HomeAssistant, entry: MockConfigEntry) -> list[VacuumManager]:
    """The managers announced from now on, in their order.

    A callback: the dispatcher runs any other function in threads, in no order.
    """
    told: list[VacuumManager] = []

    @callback
    def tell(manager: VacuumManager) -> None:
        told.append(manager)

    async_dispatcher_connect(hass, f"{DOMAIN}_manager_added_{entry.entry_id}", tell)
    return told


def another_file() -> bytes:
    """The same map with room 2 gone: other rooms."""
    return the_file(CELLS.replace(bytes([23]), bytes([15])))


def same_rooms_other_path() -> bytes:
    """The rooms of ``the_file`` and another dock, as a robot's path moves on."""
    return map_file(
        block(1, le(2600, 4) + le(3100, 4) + le(90, 4)),
        grid_block(WIDTH, HEIGHT, CELLS, origin=(TOP, LEFT)),
    )


def hold(api: Any, raw: object, *, flag: int = 1, rotated: bool = False) -> None:
    """Core holds the parsed content of the map ``flag`` with these bytes."""
    api.home.home_map_content[flag] = dataclasses.replace(
        content(rotation=90 if rotated else 0), raw_api_response=raw
    )


def api_of(raw: object, flag: int | None = 1, rotated: bool = False) -> Any:
    api = make_properties_api(**map_traits(flag))
    api.home.home_map_content = {}
    # What core fetched last, whatever the current map: never the source of rooms.
    api.map_content = SimpleNamespace(raw_api_response=b"another floor, fetched last")
    if flag is not None:
        hold(api, raw, flag=flag, rotated=rotated)
    return api


def manager_with(hass: HomeAssistant, api: Any) -> VacuumManager:
    return VacuumManager(hass, MockConfigEntry(domain="roborock"), FakeCoordinator(api))


def test_the_source_gives_the_rooms_of_the_bytes_core_holds() -> None:
    api = api_of(the_file())

    found = RawCommandSource(api).map_rooms()

    assert found == read_map_rooms(the_file(), 1)
    api.command.send.assert_not_called()


@pytest.mark.parametrize(
    "api",
    [
        api_of(None),
        api_of(b""),
        api_of("text"),
        api_of(the_file(), None),
    ],
)
def test_the_source_without_a_map_or_its_bytes_gives_none(api: Any) -> None:
    assert RawCommandSource(api).map_rooms() is None


def test_the_source_gives_none_without_core_s_map_trait() -> None:
    assert RawCommandSource(make_properties_api(**map_traits(1))).map_rooms() is None


def test_a_flag_without_content_gives_none_not_the_last_fetched_map() -> None:
    # Core's map trait still holds other bytes (the last map it fetched).
    api = api_of(the_file())
    api.maps.current_map = 2

    assert RawCommandSource(api).map_rooms() is None


def test_after_a_floor_switch_the_rooms_are_those_of_the_new_current_map() -> None:
    api = api_of(the_file())
    hold(api, another_file(), flag=2)
    api.maps.current_map = 2
    # The status moved to floor 2 while the last fetched map is still floor 1's.
    api.map_content.raw_api_response = the_file()

    found = RawCommandSource(api).map_rooms()

    assert found == read_map_rooms(another_file(), 2)
    assert found != read_map_rooms(the_file(), 2)


def test_a_rotated_map_gives_null() -> None:
    with pytest.raises(MapRotated):
        RawCommandSource(api_of(the_file(), rotated=True)).map_rooms()


def test_bytes_that_are_no_map_name_the_reason() -> None:
    with pytest.raises(MapRoomsError) as raised:
        RawCommandSource(api_of(SECRET)).map_rooms()

    assert raised.value.reason == "unreadable"
    assert SECRET.decode() not in repr(raised.value)


async def test_the_manager_reads_the_rooms_again_only_for_a_new_response(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    api = api_of(the_file())
    manager = manager_with(hass, api)
    calls = []
    read = manager.source.map_rooms

    def counted() -> Any:
        calls.append(1)
        return read()

    monkeypatch.setattr(manager.source, "map_rooms", counted)

    first = manager._read_map_rooms()
    assert first is not None
    assert manager._read_map_rooms() is first
    assert manager.map_rooms is first
    assert calls == [1]

    # A response of other bytes with the same rooms: read, but the same version.
    hold(api, same_rooms_other_path())
    same = manager._read_map_rooms()
    assert same is not None
    assert same.version == first.version
    assert calls == [1, 1]

    # Other rooms: a new version.
    shared = another_file()
    hold(api, shared)
    other = manager._read_map_rooms()
    assert other is not None
    assert other.version != first.version

    # The same bytes under another map flag: another version too.
    hold(api, shared, flag=2)
    api.maps.current_map = 2
    assert manager._read_map_rooms() != other

    versions = [m for m in caplog.messages if "map_rooms of" in m]
    assert [m.rsplit(": ", 1)[1] for m in versions] == [
        f"version {first.version}",
        f"version {other.version}",
        f"version {manager.map_rooms.version}",
    ]


async def test_a_new_content_wrapper_with_the_same_bytes_is_not_parsed_again(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw = the_file()
    api = api_of(raw)
    manager = manager_with(hass, api)
    calls = []
    read = manager.source.map_rooms

    def counted() -> Any:
        calls.append(1)
        return read()

    monkeypatch.setattr(manager.source, "map_rooms", counted)
    first = manager._read_map_rooms()

    # What a refresh of core's home trait does: another wrapper, the same bytes.
    hold(api, raw)
    assert manager._read_map_rooms() is first
    assert calls == [1]
    # Only the bytes change (another object, equal or not): parsed again.
    hold(api, bytes(bytearray(raw)))
    assert manager._read_map_rooms() == first
    assert calls == [1, 1]
    # Only the flag changes, the same bytes object under it: parsed again.
    hold(api, api.home.home_map_content[1].raw_api_response, flag=2)
    api.maps.current_map = 2
    other = manager._read_map_rooms()
    assert other is not None
    assert other.version != first.version
    assert calls == [1, 1, 1]


async def test_the_manager_says_why_there_are_no_rooms(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    api = api_of(the_file())
    manager = manager_with(hass, api)
    assert manager._read_map_rooms() is not None

    hold(api, None)
    assert manager._read_map_rooms() is None
    assert manager._read_map_rooms() is None
    hold(api, the_file(), rotated=True)
    assert manager._read_map_rooms() is None
    hold(api, SECRET)
    assert manager._read_map_rooms() is None
    hold(api, b"rr")
    assert manager._read_map_rooms() is None

    notes = [m.split(": ", 1)[1] for m in caplog.messages if "map_rooms of" in m]
    assert notes[1:] == [
        "none (no map bytes)",
        "none (rotated map)",
        "none (unreadable)",
    ]
    assert manager.map_rooms is None
    assert SECRET.decode() not in caplog.text


async def test_a_failed_read_gives_none_and_is_tried_again(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    manager = manager_with(hass, api_of(the_file()))
    assert manager._read_map_rooms() is not None

    def broken() -> None:
        raise ValueError(SECRET.decode())

    with monkeypatch.context() as patch:
        patch.setattr(manager.source, "current_map_flag", broken)
        assert manager._read_map_rooms() is None
        assert manager._read_map_rooms() is None
    assert manager.map_rooms is None
    # The error by its type; logged once; read again once it works.
    assert caplog.text.count("none (unavailable: ValueError)") == 1
    assert SECRET.decode() not in caplog.text
    assert manager._read_map_rooms() is not None


async def test_the_live_push_holds_the_version_and_never_the_grid(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    api = api_of(the_file())
    api.status = FakeStatus(**IDLE)
    core = make_roborock_entry([coordinator("a", properties_api=api)])
    vacuum = _register_core_vacuum(hass, core, "a", "Vac a")
    entry = await setup_ours(hass)
    manager = manager_of(entry, "a")
    version = read_map_rooms(the_file(), 1).version

    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/live", "entity_id": vacuum}
    )
    live = (await client.receive_json())["result"]

    assert live["map_rooms_version"] == version
    assert manager.live.map_rooms_version == version
    assert "cells" not in str(live)
    assert "labels" not in str(live)

    # A core update with other rooms moves the version; the grid is asked for.
    hold(api, another_file())
    manager._on_update()
    assert manager.live.map_rooms_version != version
    assert manager.live.map_rooms_version == read_map_rooms(another_file(), 1).version


async def test_the_map_rooms_command_answers_with_the_grid_and_the_frame(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    api = api_of(the_file())
    api.status = FakeStatus(**IDLE)
    core = make_roborock_entry([coordinator("a", properties_api=api)])
    vacuum = _register_core_vacuum(hass, core, "a", "Vac a")
    await setup_ours(hass)
    client = await hass_ws_client(hass)

    await client.send_json_auto_id(
        {"type": "roborock_dashboard/map_rooms", "entity_id": vacuum}
    )
    answer = await client.receive_json()
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/map_rooms", "entity_id": "vacuum.nothing"}
    )
    missing = await client.receive_json()

    assert as_json(answer["result"]) == as_json(
        map_rooms_payload(read_map_rooms(the_file(), 1))
    )
    assert missing["error"]["code"] == "not_found"
    api.command.send.assert_not_called()


async def test_after_a_reload_the_rooms_come_with_the_push_of_the_same_version(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """What the card meets after core's entry reloaded: it must ask once more.

    Between the vacuum's manager and its first look at the map the rooms are null; then
    the live subscription is pushed, with the version that the card holds already.
    """

    def vacuum_a() -> Any:
        api = api_of(the_file())
        api.status = FakeStatus(**IDLE)
        return coordinator("a", properties_api=api)

    core = make_roborock_entry([vacuum_a()])
    vacuum = _register_core_vacuum(hass, core, "a", "Vac a")
    entry = await setup_ours(hass)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_live", "entity_id": vacuum}
    )
    msg_id = (await client.receive_json())["id"]
    version = (await client.receive_json())["event"]["map_rooms_version"]
    assert version == read_map_rooms(the_file(), 1).version

    async def rooms() -> dict[str, Any]:
        await client.send_json_auto_id(
            {"type": "roborock_dashboard/map_rooms", "entity_id": vacuum}
        )
        answer: dict[str, Any] = await client.receive_json()
        return answer

    # Core is back, and announces its vacuum only later.
    core.runtime_data = RoborockCoordinators()
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert (await rooms())["error"]["code"] == "not_found"

    starting, go_on = asyncio.Event(), asyncio.Event()
    load = VacuumManager._async_load_map_stores

    async def held(manager: VacuumManager) -> None:
        starting.set()
        await go_on.wait()
        await load(manager)

    monkeypatch.setattr(VacuumManager, "_async_load_map_stores", held)
    added = vacuum_a()
    core.runtime_data.add(added)
    async_dispatcher_send(hass, f"roborock_coordinator_added_{core.entry_id}", added)
    await starting.wait()
    assert (await rooms())["result"] is None

    go_on.set()
    pushed = await client.receive_json()
    assert pushed["id"] == msg_id
    assert pushed["event"]["map_rooms_version"] == version
    assert (await rooms())["result"]["version"] == version


async def test_a_reload_with_two_vacuums_tells_of_one_only_when_it_can_be_asked(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The push that has the card ask again waits until every vacuum is set up.

    The commands find no vacuum before that, and no later push would come.
    """

    def vacuum_a() -> Any:
        api = api_of(the_file())
        api.status = FakeStatus(**IDLE)
        return coordinator("a", properties_api=api)

    core = make_roborock_entry([vacuum_a(), coordinator("b")])
    vacuum = _register_core_vacuum(hass, core, "a", "Vac a")
    entry = await setup_ours(hass)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_live", "entity_id": vacuum}
    )
    msg_id = (await client.receive_json())["id"]
    version = (await client.receive_json())["event"]["map_rooms_version"]

    async def ask() -> None:
        await client.send_json_auto_id(
            {"type": "roborock_dashboard/map_rooms", "entity_id": vacuum}
        )

    second, go_on = asyncio.Event(), asyncio.Event()
    load = VacuumManager._async_load_map_stores

    async def held(manager: VacuumManager) -> None:
        if manager.duid == "b":
            second.set()
            await go_on.wait()
        await load(manager)

    monkeypatch.setattr(VacuumManager, "_async_load_map_stores", held)
    reload = hass.async_create_task(hass.config_entries.async_reload(entry.entry_id))
    await second.wait()
    # The first vacuum is ready, yet nothing was pushed: this answer comes next.
    await ask()
    early = await client.receive_json()
    go_on.set()
    assert await reload
    assert early.get("error", {}).get("code") == "not_found"

    pushed = await client.receive_json()
    assert pushed["id"] == msg_id
    assert pushed["event"]["map_rooms_version"] == version
    await ask()
    assert (await client.receive_json())["result"]["version"] == version


@pytest.mark.parametrize("ready", ["during the unload", "after the reload"])
async def test_a_vacuum_that_is_ready_only_after_an_unload_takes_over_no_card(
    hass: HomeAssistant,
    make_roborock_entry,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    ready: str,
) -> None:
    """The manager of the setup before is stopped: only that of the new one is told."""
    caplog.set_level(logging.DEBUG)
    core = make_roborock_entry([])
    entry = await setup_ours(hass)
    told = told_managers(hass, entry)
    starting, go_on = asyncio.Event(), asyncio.Event()
    load = VacuumManager._async_load_map_stores

    async def held(manager: VacuumManager) -> None:
        if not starting.is_set():
            starting.set()
            await go_on.wait()
        await load(manager)

    monkeypatch.setattr(VacuumManager, "_async_load_map_stores", held)
    started = asyncio.Event()
    start, stop = VacuumManager.async_start, VacuumManager.async_stop

    async def start_and_tell(manager: VacuumManager) -> None:
        await start(manager)
        started.set()

    async def stop_while_it_gets_ready(manager: VacuumManager) -> None:
        await stop(manager)
        if ready == "during the unload":
            go_on.set()
            await started.wait()

    monkeypatch.setattr(VacuumManager, "async_start", start_and_tell)
    monkeypatch.setattr(VacuumManager, "async_stop", stop_while_it_gets_ready)
    added = coordinator("a")
    core.runtime_data.add(added)
    async_dispatcher_send(hass, f"roborock_coordinator_added_{core.entry_id}", added)
    await starting.wait()
    assert await hass.config_entries.async_reload(entry.entry_id)
    go_on.set()
    await hass.async_block_till_done()
    assert told == entry.runtime_data
    assert "ready only after an unload; not announced" in caplog.text


async def test_a_setup_that_failed_announces_nothing_also_not_after_the_next_one(
    hass: HomeAssistant, make_roborock_entry, monkeypatch: pytest.MonkeyPatch
) -> None:
    make_roborock_entry([coordinator("a"), coordinator("b")])
    entry = await setup_ours(hass)
    told = told_managers(hass, entry)
    with monkeypatch.context() as broken:
        broken.setattr(
            hass.config_entries,
            "async_forward_entry_setups",
            AsyncMock(side_effect=HomeAssistantError("no platform")),
        )
        assert not await hass.config_entries.async_reload(entry.entry_id)
    assert told == []
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert told == entry.runtime_data
    assert len(told) == 2


async def test_a_rotated_map_answers_null_and_has_no_version(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    api = api_of(the_file(), rotated=True)
    api.status = FakeStatus(**IDLE)
    core = make_roborock_entry([coordinator("a", properties_api=api)])
    vacuum = _register_core_vacuum(hass, core, "a", "Vac a")
    entry = await setup_ours(hass)
    client = await hass_ws_client(hass)

    await client.send_json_auto_id(
        {"type": "roborock_dashboard/map_rooms", "entity_id": vacuum}
    )

    assert (await client.receive_json())["result"] is None
    assert manager_of(entry, "a").live.map_rooms_version is None


def test_the_payload_of_no_rooms_is_null() -> None:
    assert map_rooms_payload(None) is None


def with_task(*rooms: int, cells: bytes = CELLS) -> bytes:
    """The map of ``the_file`` with block 11: the rooms of a room clean."""
    return map_file(
        block(1, le(2600, 4) + le(3100, 4) + le(90, 4)),
        grid_block(WIDTH, HEIGHT, cells, origin=(TOP, LEFT)),
        block(11, bytes(rooms)),
    )


def task_manager(
    hass: HomeAssistant, raw: object, in_cleaning: object, **held: Any
) -> tuple[VacuumManager, Any]:
    api = api_of(raw, **held)
    api.status = FakeStatus(in_cleaning=in_cleaning)
    return manager_with(hass, api), api


def task_rooms_now(manager: VacuumManager) -> tuple[int, ...] | None:
    """What a core update now puts into the live payload."""
    return manager._task_rooms(manager._read_map_rooms())


@pytest.mark.parametrize(
    ("in_cleaning", "expected"),
    [
        (RoborockInCleaning.segment_clean_not_complete, (1, 3)),
        (RoborockInCleaning.complete, None),
        (RoborockInCleaning.global_clean_not_complete, None),
        (RoborockInCleaning.zone_clean_not_complete, None),
        (RoborockInCleaning.unknown, None),
        # A quick map build, which the library does not name.
        (4, None),
        (None, None),
    ],
)
async def test_the_rooms_of_the_task_only_during_a_room_clean(
    hass: HomeAssistant, in_cleaning: object, expected: tuple[int, ...] | None
) -> None:
    # Block 11 may linger after the clean, or come with another kind of clean.
    manager, api = task_manager(hass, with_task(3, 1), in_cleaning)

    assert task_rooms_now(manager) == expected
    api.command.send.assert_not_called()


async def test_the_rooms_of_the_task_are_only_rooms_of_the_grid(
    hass: HomeAssistant,
) -> None:
    # Room 9 is not on this map: left out; none left is no rooms at all.
    manager, api = task_manager(hass, with_task(9, 2), ROOM_CLEAN)
    assert task_rooms_now(manager) == (2,)

    hold(api, with_task(9))
    assert task_rooms_now(manager) is None


async def test_the_rooms_of_the_task_are_sorted(hass: HomeAssistant) -> None:
    # Room 3 of the grid becomes room 16 (cell value 16 * 8 + 7). A set of
    # {16, 1} iterates 16 first, so only the sorting gives 1, 16.
    cells = CELLS.replace(bytes([31]), bytes([135]))
    manager, _ = task_manager(hass, with_task(16, 1, cells=cells), ROOM_CLEAN)

    assert task_rooms_now(manager) == (1, 16)


async def test_without_block_11_a_room_clean_has_no_rooms(hass: HomeAssistant) -> None:
    manager, _ = task_manager(hass, the_file(), ROOM_CLEAN)

    assert task_rooms_now(manager) is None


async def test_the_rooms_of_the_task_come_from_the_current_map_only(
    hass: HomeAssistant,
) -> None:
    # The map core fetched last (another floor) has block 11; the current one not.
    manager, api = task_manager(hass, the_file(), ROOM_CLEAN)
    api.map_content.raw_api_response = with_task(1, 2)
    assert task_rooms_now(manager) is None

    # Floor 2 becomes the current map; the task of floor 1 does not follow.
    hold(api, with_task(1, 2))
    assert task_rooms_now(manager) == (1, 2)
    hold(api, the_file(), flag=2)
    api.maps.current_map = 2
    assert task_rooms_now(manager) is None


async def test_a_rotated_map_or_no_bytes_give_no_rooms_of_the_task(
    hass: HomeAssistant,
) -> None:
    manager, api = task_manager(hass, with_task(1), ROOM_CLEAN, rotated=True)
    assert task_rooms_now(manager) is None

    hold(api, None)
    assert task_rooms_now(manager) is None


async def test_the_rooms_of_the_task_are_logged_on_change_without_ids(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    manager, api = task_manager(hass, with_task(3, 1), ROOM_CLEAN)

    task_rooms_now(manager)
    task_rooms_now(manager)
    hold(api, with_task(1, 2))
    task_rooms_now(manager)
    hold(api, map_file(grid_block(WIDTH, HEIGHT, CELLS), block(11, b"\x01", count=2)))
    task_rooms_now(manager)
    api.status.in_cleaning = RoborockInCleaning.complete
    task_rooms_now(manager)

    notes = [m.split(": ", 1)[1] for m in caplog.messages if "Task rooms of" in m]
    assert notes == [
        "2 of 2 in block 11",
        "none (block 11 unreadable)",
        "none (in_cleaning complete)",
    ]


async def test_the_live_push_holds_the_rooms_of_a_room_clean(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    api = api_of(with_task(3, 1))
    api.status = FakeStatus(in_cleaning=ROOM_CLEAN, state=RoborockStateCode.cleaning)
    core = make_roborock_entry([coordinator("a", properties_api=api)])
    vacuum = _register_core_vacuum(hass, core, "a", "Vac a")
    entry = await setup_ours(hass)
    manager = manager_of(entry, "a")

    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/live", "entity_id": vacuum}
    )
    assert (await client.receive_json())["result"]["task_rooms"] == [1, 3]

    # A core update after the clean: none, though block 11 lingers.
    api.status.in_cleaning = RoborockInCleaning.complete
    api.status.state = RoborockStateCode.charging
    manager._on_update()
    assert manager.live.task_rooms is None
    assert (
        live_payload(manager.live, False, locked=(), can_reset_rooms=True)["task_rooms"]
        is None
    )


ZONE = (300, 200, 400, 200, 400, 300, 300, 300)
WALL = (300, 400, 500, 400)


def drawn(*, zones: int = 1, rest: bytes = block(10) + block(12)) -> bytes:
    """The map of ``the_file`` with no-go zones and, if not told, no other limits."""
    zone = b"".join(le(value, 2) for value in ZONE)
    return map_file(
        grid_block(WIDTH, HEIGHT, CELLS, origin=(TOP, LEFT)),
        block(9, zone * zones, count=zones),
        rest,
    )


async def test_the_live_push_holds_the_zones_and_walls_of_the_map(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    walls = block(10, b"".join(le(value, 2) for value in WALL))
    api = api_of(drawn(rest=walls + block(12)))
    api.status = FakeStatus(**IDLE)
    core = make_roborock_entry([coordinator("a", properties_api=api)])
    vacuum = _register_core_vacuum(hass, core, "a", "Vac a")
    entry = await setup_ours(hass)
    manager = manager_of(entry, "a")

    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/live", "entity_id": vacuum}
    )
    live = (await client.receive_json())["result"]

    # The picture is 8 by 6 cells from cell 5, 3; its rows count from the top.
    assert live["map_limits"] == {
        "no_go": [[[0.125, 0.6667], [0.375, 0.6667], [0.375, 0.3333], [0.125, 0.3333]]],
        "no_mop": [],
        "walls": [[[0.125, 0.0], [0.625, 0.0]]],
    }
    version = live["map_rooms_version"]
    assert version == read_map_rooms(the_file(), 1).version

    # A zone added in the app: a new list, the same rooms.
    hold(api, drawn(zones=2))
    manager._on_update()
    limits = manager.live.map_limits
    assert limits is not None
    assert limits.no_go is not None
    assert (len(limits.no_go), limits.walls) == (2, ())
    assert manager.live.map_rooms_version == version

    # One block that cannot be read: only its kind is not known.
    hold(api, drawn(rest=block(10) + block(12, bytes(5))))
    manager._on_update()
    told = live_payload(manager.live, False, locked=(), can_reset_rooms=True)[
        "map_limits"
    ]
    assert (len(told["no_go"]), told["no_mop"], told["walls"]) == (1, None, [])

    # No kind can be read: nothing is told, and the rooms stay.
    hold(api, the_file())
    manager._on_update()
    assert manager.live.map_limits is None
    assert (
        live_payload(manager.live, False, locked=(), can_reset_rooms=True)["map_limits"]
        is None
    )
    assert manager.live.map_rooms_version == version
    api.command.send.assert_not_called()


async def test_the_zones_and_walls_are_read_once_for_the_same_bytes(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = api_of(drawn())
    manager = manager_with(hass, api)
    calls = []
    read = manager_module.read_map_limits

    def counted(*args: Any) -> MapLimits:
        calls.append(1)
        return read(*args)

    monkeypatch.setattr(manager_module, "read_map_limits", counted)
    manager._read_map_rooms()
    manager._read_map_rooms()
    assert calls == [1]
    hold(api, drawn())
    manager._read_map_rooms()
    assert calls == [1, 1]


async def test_why_the_zones_and_walls_are_not_known_is_logged_on_change(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    api = api_of(drawn())
    manager = manager_with(hass, api)

    def now(raw: object, **held: Any) -> MapLimits | None:
        hold(api, raw, **held)
        manager._read_map_rooms()
        manager._read_map_rooms()
        return manager._map_limits

    assert now(drawn()) is not None
    # Another path of the robot, the same zones: said once.
    assert now(drawn()) is not None
    assert now(drawn(zones=0)) == MapLimits((), (), ())
    assert now(the_file()) is None
    assert now(drawn(rest=block(10) + block(12, bytes(5)))) is not None
    assert now(drawn(rest=block(12))) is not None
    assert now(drawn() + b"\0") is None
    assert now(None) is None
    assert now(drawn(), rotated=True) is None
    assert now(SECRET) is None
    # On patrol the robot tells no map; the bytes of the last one stay in core.
    api.maps.current_map = None
    assert now(drawn()) is None
    api.maps.current_map = 1
    assert now(drawn()) is not None

    def broken() -> None:
        raise ValueError(SECRET.decode())

    monkeypatch.setattr(manager.source, "current_map_flag", broken)
    assert now(drawn()) is None

    notes = [m.split(": ", 1)[1] for m in caplog.messages if "Map limits of" in m]
    assert notes == [
        "1 no-go zones, 0 no-mop zones, 0 walls",
        "0 no-go zones, 0 no-mop zones, 0 walls",
        "not known (no block 9, no block 12, no block 10)",
        "1 no-go zones, no-mop zones not known, 0 walls (block 12 unreadable)",
        "1 no-go zones, 0 no-mop zones, walls not known (no block 10)",
        "not known (truncated)",
        "not known (no map bytes)",
        "not known (rotated map)",
        "not known (unreadable)",
        "not known (no map bytes)",
        "1 no-go zones, 0 no-mop zones, 0 walls",
        "not known (unavailable: ValueError)",
    ]
    assert SECRET.decode() not in caplog.text
    # Counts only: no place of a zone, in mm or as a fraction.
    said = " ".join(notes)
    assert not any(place in said for place in ("300", "0.125", "0.3333"))
