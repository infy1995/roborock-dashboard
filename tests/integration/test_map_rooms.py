"""The rooms and the frame of the current map: the source, the manager, the card."""

import dataclasses
import logging
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import MapRoomsError, read_map_rooms
from custom_components.roborock_dashboard.source import MapRotated, RawCommandSource
from custom_components.roborock_dashboard.websocket import map_rooms_payload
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
