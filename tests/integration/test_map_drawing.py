"""The whole map for the card to draw: its source, manager, push and command."""

import base64
import json
import logging
import random
import zlib
from dataclasses import replace
from typing import Any
from unittest.mock import Mock

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard.const import PATROL_MAP_SECONDS
from custom_components.roborock_dashboard.control import ControlResult, async_control
from custom_components.roborock_dashboard.diagnostics import _map_drawing
from custom_components.roborock_dashboard.live import DrawnMap
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.map_view import MapDrawingNone, MapView
from custom_components.roborock_dashboard.parsing import (
    MapDrawing,
    MapObstacle,
    MapObstacles,
    MapPoint,
    MapRoomsError,
    read_map_drawing,
    read_map_rooms,
)
from custom_components.roborock_dashboard.parsing import map_drawing as drawing_module
from custom_components.roborock_dashboard.source import MapRotated, RawCommandSource
from custom_components.roborock_dashboard.websocket import (
    live_payload,
    map_drawing_payload,
    map_rooms_payload,
)
from tests.entity_helpers import coordinator, manager_of, setup_ours
from tests.integration.test_map_rooms import api_of, hold, manager_with
from tests.integration.test_websocket import _register_core_vacuum
from tests.json_helpers import as_json
from tests.live_helpers import IDLE, FakeStatus, make_properties_api
from tests.map_drawings import KINDS, MAPS, ROUTE, drawn_file, u16s
from tests.map_helpers import block, le, map_file
from tests.sim.house import HOUSE, MapState

PATROL = {"in_cleaning": RoborockInCleaning.complete, "state": RoborockStateCode.patrol}
# The most that the answer may have for the demo house and a long route.
MAX_ANSWER_BYTES = 25_000


def longer_route(steps: int = 3) -> bytes:
    """The map of ``drawn_file`` as the robot drove on."""
    points = [value for point in ROUTE for value in point] + [10_500, 5_300] * steps
    route = block(
        3, u16s(*points), count=len(points) // 2, header_extra=le(4, 4) + le(0, 4)
    )
    flags = block(18, bytes(len(points) // 2))
    return drawn_file(changes={3: route, 18: flags})


def polled(hass: HomeAssistant, api: Any) -> tuple[VacuumManager, Any]:
    api.status = FakeStatus(**IDLE)
    manager = manager_with(hass, api)
    return manager, manager.coordinator


def answer(manager: VacuumManager) -> dict[str, Any]:
    return map_drawing_payload(manager.map_view)


def notes(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [
        message.split(": ", 1)[1]
        for message in caplog.messages
        if message.startswith("map drawing of")
    ]


def test_the_source_gives_the_drawing_of_the_bytes_core_holds() -> None:
    api = api_of(drawn_file(), flag=2)

    assert RawCommandSource(api).map_drawing() == read_map_drawing(drawn_file(), 2)
    api.command.send.assert_not_called()


@pytest.mark.parametrize(
    "api", [api_of(None), api_of(b""), api_of("text"), api_of(drawn_file(), None)]
)
def test_the_source_without_a_map_or_its_bytes_gives_none(api: Any) -> None:
    assert RawCommandSource(api).map_drawing() is None


def test_the_source_names_a_rotated_and_an_unreadable_map() -> None:
    with pytest.raises(MapRotated):
        RawCommandSource(api_of(drawn_file(), rotated=True)).map_drawing()
    with pytest.raises(MapRoomsError):
        RawCommandSource(api_of(b"SECRET")).map_drawing()


async def test_the_version_follows_the_route_and_that_of_the_rooms_does_not(
    hass: HomeAssistant,
) -> None:
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()
    before = manager.live
    pushed: list[DrawnMap | None] = []
    manager.add_live_listener(lambda live, events: pushed.append(live.map_drawing))

    hold(api, longer_route())
    core.poll()

    live = manager.live
    assert before.map_drawing is not None
    assert manager.map_drawing() == read_map_drawing(longer_route(), 1)
    assert live.map_drawing == manager.map_view.drawn
    assert live.map_drawing is not None
    assert live.map_drawing.version != before.map_drawing.version
    # A new route alone is worth a push.
    assert pushed == [live.map_drawing]
    # All else of the map is as it was.
    for name in ("map_rooms_version", "map_limits", "task_rooms", "obstacles"):
        assert getattr(live, name) == getattr(before, name), name
    assert live.map_rooms_version == read_map_rooms(drawn_file(), 1).version
    assert live.map_limits is not None
    core.poll()
    assert len(pushed) == 1
    await manager.async_stop()


def pins(*keys: str) -> MapObstacles:
    return MapObstacles(
        100, 100, tuple(MapObstacle(None, None, key, 1, None, 0.5, 0.5) for key in keys)
    )


async def test_one_answer_has_one_version(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    """All that the answer has moves the version, not only the bytes of the map."""
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()
    told = [answer(manager)]

    def look() -> None:
        found = answer(manager)
        assert found != told[-1]
        assert found["version"] not in {one["version"] for one in told}
        # What the card compares is what it gets.
        assert manager.live.map_drawing == DrawnMap(found["version"], 1)
        told.append(found)

    core.poll(in_cleaning=RoborockInCleaning.segment_clean_not_complete)
    assert answer(manager)["task_rooms"] == [1]
    look()
    monkeypatch.setattr(manager.source, "map_obstacles", lambda: pins("a"))
    core.poll()
    look()
    monkeypatch.setattr(manager.source, "map_obstacles", lambda: pins("a", "b"))
    core.poll()
    look()
    with monkeypatch.context() as patch:
        patch.setattr(manager.source, "map_rooms", Mock(side_effect=ValueError))
        hold(api, bytes(bytearray(drawn_file())))
        core.poll()
        assert answer(manager)["map_rooms_version"] is None
        assert answer(manager)["labels"] == []
        look()
    core.poll()
    # As it was: the same version again.
    assert answer(manager) == told[-2]
    assert manager.live.map_drawing == DrawnMap(told[-2]["version"], 1)
    await manager.async_stop()


def test_each_part_of_the_answer_moves_the_version() -> None:
    drawing, rooms = (
        read(drawn_file(), 1) for read in (read_map_drawing, read_map_rooms)
    )
    found = pins("a")
    [pin] = found.obstacles
    whole = MapView.of(drawing, rooms, found, (1,))
    others = [
        replace(whole, held=True),
        replace(whole, rooms=None),
        replace(whole, rooms=replace(rooms, version="other")),
        replace(whole, pins=()),
        *(
            replace(whole, pins=(replace(pin, **change),))
            for change in ({"key": "b"}, {"x": 0.4}, {"y": 0.4})
        ),
        replace(whole, task_rooms=None),
        MapView.of(drawing, rooms, found, (1,), "zones"),
        MapView.of(drawing, rooms, found, (1,), "target"),
    ]
    versions = {view.version for view in (whole, *others)}
    assert len(versions) == len(others) + 1
    assert MapView.of(drawing, rooms, found, (1,)).version == whole.version


async def test_the_answer_is_of_one_floor_when_the_update_fails_later(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = api_of(drawn_file())
    hold(api, MAPS["old model"], flag=2)
    floors = {1: pins("first"), 2: pins("second")}
    manager, core = polled(hass, api)
    monkeypatch.setattr(
        manager.source, "map_obstacles", lambda: floors[api.maps.current_map]
    )
    await manager.async_start()
    core.poll(in_cleaning=RoborockInCleaning.segment_clean_not_complete)
    before = answer(manager)
    assert (before["map"], before["task_rooms"]) == (1, [1])
    monkeypatch.setattr(manager, "_observe_dock", Mock(side_effect=ValueError))
    api.maps.current_map = 2
    core.poll()

    found = answer(manager)
    assert found["map"] == 2
    assert [pin["key"] for pin in found["pins"]] == ["second"]
    rooms = read_map_rooms(MAPS["old model"], 2)
    assert found["map_rooms_version"] == rooms.version
    assert found["task_rooms"] is None
    # The push did not come so far: it still names the floor before.
    assert manager.live.map_drawing == DrawnMap(before["version"], 1)
    assert found["version"] != before["version"]
    await manager.async_stop()


async def test_kept_obstacles_are_no_pins_of_a_newer_drawing(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Their places are fractions of the picture they were read on."""
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    monkeypatch.setattr(manager.source, "map_obstacles", lambda: pins("a"))
    await manager.async_start()
    assert [pin["key"] for pin in answer(manager)["pins"]] == ["a"]
    with monkeypatch.context() as patch:
        patch.setattr(manager.source, "map_obstacles", Mock(side_effect=ValueError))
        hold(api, longer_route())
        core.poll()
        assert answer(manager)["pins"] == []
        # The older field keeps them, as before.
        assert manager.live.obstacles == pins("a")
    core.poll()
    assert [pin["key"] for pin in answer(manager)["pins"]] == ["a"]
    await manager.async_stop()


async def test_the_answer_is_of_one_floor_when_the_update_fails_before_it(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = api_of(drawn_file())
    hold(api, MAPS["old model"], flag=2)
    manager, core = polled(hass, api)
    await manager.async_start()
    before = answer(manager)
    monkeypatch.setattr(manager, "_task_rooms", Mock(side_effect=ValueError))
    api.maps.current_map = 2
    core.poll()
    assert answer(manager) == before
    await manager.async_stop()


async def test_a_map_without_its_bytes_for_a_moment_is_still_held_on_patrol(
    hass: HomeAssistant,
) -> None:
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()
    plan = answer(manager)
    hold(api, None)
    core.poll()
    core.poll()
    assert answer(manager) == {"code": "none", "reason": "no_map"}
    api.maps.current_map = 63
    core.poll(**PATROL)
    held = answer(manager)
    assert (held["code"], held["held"]) == ("ok", True)
    assert held["cells"] == plan["cells"]
    await manager.async_stop()


async def test_the_same_bytes_are_read_once(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw = drawn_file()
    api = api_of(raw)
    manager, core = polled(hass, api)
    read = manager.source.map_drawing
    calls: list[int] = []

    def counted() -> Any:
        calls.append(1)
        return read()

    monkeypatch.setattr(manager.source, "map_drawing", counted)
    await manager.async_start()
    first = manager.map_drawing()
    # Another wrapper of core's around the same bytes.
    hold(api, raw)
    core.poll()
    assert calls == [1]
    # Equal bytes, but another object: read, and still the same drawing.
    hold(api, bytes(bytearray(raw)))
    core.poll()
    assert calls == [1, 1]
    assert manager.map_drawing() is first
    # The same bytes object of another map.
    hold(api, api.home.home_map_content[1].raw_api_response, flag=2)
    api.maps.current_map = 2
    core.poll()
    assert calls == [1, 1, 1]
    assert manager.live.map_drawing is not None
    assert manager.live.map_drawing.map == 2
    await manager.async_stop()


async def test_the_answer_is_packed_when_asked_and_once_per_version(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    packed: list[int] = []
    compress = zlib.compress

    def counted(data: bytes, level: int) -> bytes:
        packed.append(1)
        return compress(data, level)

    monkeypatch.setattr(drawing_module.zlib, "compress", counted)
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()
    core.poll()
    assert packed == []

    first = answer(manager)
    # The cells, the points and the flags; the carpets have no cells here.
    assert len(packed) == 3
    hold(api, bytes(bytearray(drawn_file())))
    core.poll()
    assert answer(manager) == first
    assert len(packed) == 3
    hold(api, longer_route())
    core.poll()
    assert answer(manager)["version"] != first["version"]
    assert len(packed) == 6
    await manager.async_stop()


async def test_the_answer_has_the_whole_map(hass: HomeAssistant) -> None:
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()
    core.poll(in_cleaning=RoborockInCleaning.segment_clean_not_complete)

    found = answer(manager)

    drawing = read_map_drawing(drawn_file(), 1)
    rooms = map_rooms_payload(read_map_rooms(drawn_file(), 1))
    assert rooms is not None
    assert (found["code"], found["held"], found["map"]) == ("ok", False, 1)
    assert manager.live.map_drawing == DrawnMap(found["version"], 1)
    assert found["map_rooms_version"] == rooms["version"]
    # Of ``map_rooms``, untouched.
    for name in ("width", "height", "labels", "frame"):
        assert found[name] == rooms[name], name
    assert zlib.decompress(base64.b64decode(found["cells"])) == drawing.cells
    assert found["robot"] == {"x": 10350, "y": 5100, "angle": -45}
    assert found["dock"] == {"x": 10050, "y": 5200, "angle": 90}
    assert found["limits"]["walls"] == [[[10050, 5100], [10200, 5150]]]
    assert [len(found["limits"][kind]) for kind in ("no_go", "no_mop")] == [2, 1]
    assert len(found["limits"]["thresholds"]) == 2
    assert found["task_rooms"] == [1]
    assert found["floors"] == {
        "1": {"kind": "wood", "angle": 90},
        "2": {"kind": "tile", "angle": 0},
    }
    assert found["carpets"] == {
        "areas": [[[10100, 5050], [11600, 5050], [11600, 6550], [10100, 6550]]],
        "cells": None,
        "cells_known": False,
    }
    bed = [[10300, 5050], [10450, 5050], [10450, 5150], [10300, 5150]]
    assert found["furniture"][0] == {"kind": 45, "points": bed}
    assert found["limits"]["no_carpet"] == [
        [[10050, 5150], [10150, 5150], [10150, 5200], [10050, 5200]]
    ]
    assert [place["kind"] for place in found["dirty"]] == ["dry", "wet"]
    assert found["dirty"][0]["points"][:2] == [[10050, 5050], [10100, 5050]]
    await manager.async_stop()


async def test_zones_and_a_target_are_those_of_the_job_that_runs(
    hass: HomeAssistant,
) -> None:
    """The robot leaves them in the map after the job."""
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()
    rest = answer(manager)
    assert (rest["task_zones"], rest["target"]) == (None, None)
    # A clean of rooms after one of zones.
    core.poll(in_cleaning=RoborockInCleaning.segment_clean_not_complete)
    of_rooms = answer(manager)
    assert (of_rooms["task_rooms"], of_rooms["task_zones"]) == ([1], None)

    zones = {"in_cleaning": RoborockInCleaning.zone_clean_not_complete}
    core.poll(**zones, state=RoborockStateCode.zoned_cleaning)
    found = answer(manager)
    assert len(found["task_zones"]) == 3
    assert found["task_zones"][0] == [
        [10050, 5050],
        [10150, 5050],
        [10150, 5200],
        [10050, 5200],
    ]
    assert (found["task_rooms"], found["target"]) == (None, None)
    assert manager.live.map_drawing == DrawnMap(found["version"], 1)
    core.poll(state=RoborockStateCode.paused)
    assert answer(manager) == found

    core.poll(**IDLE)
    assert answer(manager) == rest
    core.poll(state=RoborockStateCode.going_to_target)
    on_the_way = answer(manager)
    assert (on_the_way["target"], on_the_way["task_zones"]) == ([10350, 5150], None)
    assert len({rest["version"], found["version"], on_the_way["version"]}) == 3
    core.poll(**IDLE)
    assert answer(manager) == rest
    await manager.async_stop()


async def test_the_log_counts_what_the_job_shows_and_names_what_is_not_drawn(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    api = api_of(drawn_file(changes={59: block(59, bytes(12), count=1)}))
    manager, core = polled(hass, api)
    await manager.async_start()
    core.poll(in_cleaning=RoborockInCleaning.zone_clean_not_complete)
    core.poll(**IDLE)
    core.poll(state=RoborockStateCode.going_to_target)
    core.poll()

    odd = ", block 59: 1 not read, 12 bytes"
    assert [note.split(", ", 1)[1] for note in notes(caplog)] == [
        f"2 rooms, 8 points{odd}",
        f"2 rooms, 8 points, 3 zones of the clean{odd}",
        f"2 rooms, 8 points{odd}",
        f"2 rooms, 8 points, on the way to a place{odd}",
    ]
    assert _map_drawing(manager)["blocks_odd"] == {"59": "1 not read, 12 bytes"}
    await manager.async_stop()


async def test_parts_that_are_not_known_are_null_and_no_list(
    hass: HomeAssistant,
) -> None:
    changes: dict[int, bytes | None] = {3: None, 8: None}
    api = api_of(drawn_file(changes=changes))
    manager, _ = polled(hass, api)
    await manager.async_start()
    assert answer(manager)["route"] is None
    assert answer(manager)["robot"] is None

    hold(api, MAPS["old model"])
    manager._on_update()
    found = answer(manager)
    assert found["route"]["flags"] is None
    assert found["limits"] == dict.fromkeys(
        ("no_go", "no_mop", "walls", "thresholds", "no_carpet")
    )
    for name in ("floors", "carpets", "furniture", "dirty", "task_zones", "target"):
        assert found[name] is None, name
    assert found["task_rooms"] is None
    # A plan without rooms is a map, too.
    hold(api, MAPS["no rooms"])
    manager._on_update()
    found = answer(manager)
    assert (found["code"], found["labels"]) == ("ok", [])
    await manager.async_stop()


async def test_the_push_and_the_command_over_the_websocket(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    api = api_of(drawn_file())
    api.status = FakeStatus(**IDLE)
    core = make_roborock_entry([coordinator("a", properties_api=api)])
    vacuum = _register_core_vacuum(hass, core, "a", "Vac a")
    manager = manager_of(await setup_ours(hass), "a")
    client = await hass_ws_client(hass)

    async def ask(command: str, entity: str = vacuum) -> dict[str, Any]:
        await client.send_json_auto_id(
            {"type": f"roborock_dashboard/{command}", "entity_id": entity}
        )
        told: dict[str, Any] = await client.receive_json()
        return told

    live = (await ask("live"))["result"]
    drawing = (await ask("map_drawing"))["result"]
    missing = await ask("map_drawing", "vacuum.nothing")

    # Core has no image entity here: neither does the map need one.
    assert live["map_entity"] is None
    assert live["obstacles"] is not None
    assert live["map_drawing"] == {"version": drawing["version"], "map": 1}
    assert as_json(drawing) == as_json(answer(manager))
    assert drawing["cells"] not in json.dumps(live)
    assert missing["error"]["code"] == "not_found"
    # Without a map it is an answer, no error.
    hold(api, None)
    manager._on_update()
    assert (await ask("map_drawing"))["result"] == {"code": "none", "reason": "no_map"}
    assert (await ask("live"))["result"]["map_drawing"] is None
    api.command.send.assert_not_called()


@pytest.mark.parametrize(
    ("raw", "rotated", "reason"),
    [
        (drawn_file(), True, "rotated"),
        (None, False, "no_map"),
        (b"SECRETBYTES", False, "unreadable"),
        (map_file(block(1)), False, "no_grid"),
    ],
)
async def test_a_map_that_cannot_be_drawn_says_why(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
    raw: object,
    rotated: bool,
    reason: str,
) -> None:
    caplog.set_level(logging.DEBUG)
    api = api_of(raw, rotated=rotated)
    manager, core = polled(hass, api)
    await manager.async_start()
    core.poll()

    assert manager.live.map_drawing is None
    assert answer(manager) == {"code": "none", "reason": reason}
    # Once, and nothing of the bytes.
    assert notes(caplog) == [f"none ({reason})"]
    assert "SECRETBYTES" not in caplog.text
    # The next map is drawn.
    hold(api, drawn_file())
    core.poll()
    assert answer(manager)["code"] == "ok"
    await manager.async_stop()


async def test_a_failure_gives_none_and_never_reaches_core(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()

    def broken() -> None:
        raise ValueError("SECRETBYTES")

    for name in ("map_drawing", "current_map_flag", "map_rooms_origin"):
        hold(api, longer_route(len(name)))
        with monkeypatch.context() as patch:
            patch.setattr(manager.source, name, broken)
            core.poll(battery=len(name))
            core.poll()
        # The rest of the update went on.
        assert manager.live.battery == len(name)
        assert manager.live.map_drawing is None, name
        assert manager.map_drawing() == MapDrawingNone("unreadable", "ValueError")
        # Tried again, with the same bytes.
        core.poll()
        assert manager.live.map_drawing is not None, name
    assert "SECRETBYTES" not in caplog.text
    assert notes(caplog).count("none (unreadable: ValueError)") == 3
    await manager.async_stop()


async def test_on_patrol_the_last_drawing_is_held(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Also without core's entity of the map, which there is none of here."""
    caplog.set_level(logging.DEBUG)
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()
    plan = answer(manager)
    first = read_map_drawing(drawn_file(), 1)
    # The state comes before the poll that has no map any more.
    core.poll(**PATROL)
    assert manager.live.map_drawing == DrawnMap(plan["version"], 1)
    assert answer(manager) == plan

    api.maps.current_map = 63
    core.poll()
    core.poll()
    held = answer(manager)
    assert manager.live.map_drawing == DrawnMap(held["version"], 1)
    assert manager.map_drawing() == first.held()
    assert manager.live.map_entity is None
    assert held["held"] is True
    assert held["version"] != plan["version"]
    # The plan and the dock, and nothing that is of now or can be tapped.
    same = ("map", "top", "left", "width", "height", "cells", "frame", "dock")
    same += ("floors", "carpets", "furniture")
    assert {name: held[name] for name in same} == {name: plan[name] for name in same}
    assert (held["labels"], held["pins"]) == ([], [])
    gone = ("map_rooms_version", "limits", "robot", "route", "task_rooms")
    for name in (*gone, "task_zones", "target", "dirty"):
        assert held[name] is None, name
    assert manager.live.obstacles is None
    assert manager.live.map_rooms_version is None
    assert manager.map_rooms is None

    # After it until the robot tells a map, but only for a while.
    freezer.tick(3600)
    core.poll()
    freezer.tick(PATROL_MAP_SECONDS - 1)
    core.poll(**IDLE, fan_power=102)
    assert answer(manager) == held
    # Nothing goes by the map that is held.
    rooms = {"map": 1, "map_rooms_version": plan["map_rooms_version"]}
    refused = await async_control(
        manager, "rooms", rooms | {"segments": [1], "repeat": 1}
    )
    assert refused == ControlResult("refused", "map_changed")
    freezer.tick(1)
    core.poll()
    assert manager.live.map_drawing is None
    assert answer(manager) == {"code": "none", "reason": "no_map"}
    api.maps.current_map = 1
    core.poll()
    assert answer(manager) == plan
    assert [note.split(",")[0] for note in notes(caplog)] == [
        f"version {plan['version']}",
        f"version {held['version']}",
        "none (no_map)",
        f"version {plan['version']}",
    ]
    assert notes(caplog)[1].endswith("held from before the patrol")
    await manager.async_stop()


async def test_on_patrol_no_obstacles_are_kept_when_they_cannot_be_read(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The map is only held: a failed read must not bring its obstacles back."""
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()
    assert manager.live.obstacles is not None
    monkeypatch.setattr(manager.source, "map_obstacles", Mock(side_effect=ValueError))
    api.maps.current_map = 63
    core.poll(**PATROL)
    assert manager.map_view.held
    assert manager.live.obstacles is None
    await manager.async_stop()


async def test_a_map_told_on_the_patrol_counts_at_once(hass: HomeAssistant) -> None:
    api = api_of(drawn_file())
    hold(api, MAPS["kinds"], flag=2)
    manager, core = polled(hass, api)
    await manager.async_start()
    api.maps.current_map = 63
    core.poll(**PATROL)
    assert manager.map_view.held
    api.maps.current_map = 2
    core.poll()
    assert not manager.map_view.held
    api.maps.current_map = 63
    core.poll()
    assert manager.map_drawing() == read_map_drawing(MAPS["kinds"], 2).held()
    assert manager.live.map_drawing == manager.map_view.drawn
    await manager.async_stop()


async def test_the_drawing_of_another_floor_is_never_held(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()

    def broken() -> None:
        raise ValueError

    # The map changed to 2, which was never read; then the patrol begins.
    monkeypatch.setattr(manager.source, "map_drawing", broken)
    hold(api, MAPS["kinds"], flag=2)
    api.maps.current_map = 2
    core.poll()
    api.maps.current_map = 63
    core.poll(**PATROL)
    assert manager.live.map_drawing is None
    assert manager.map_drawing() == MapDrawingNone("no_map")
    await manager.async_stop()


async def test_a_map_that_could_not_be_drawn_is_not_on_patrol_either(
    hass: HomeAssistant,
) -> None:
    api = api_of(drawn_file(), rotated=True)
    manager, core = polled(hass, api)
    await manager.async_start()
    api.maps.current_map = 63
    core.poll(**PATROL)
    assert answer(manager) == {"code": "none", "reason": "rotated"}
    assert not manager.map_view.held
    await manager.async_stop()


async def test_a_start_during_a_patrol_has_no_drawing(hass: HomeAssistant) -> None:
    api = api_of(drawn_file())
    api.maps.current_map = 63
    manager, core = polled(hass, api)
    core.properties_api.status.state = RoborockStateCode.patrol
    await manager.async_start()
    core.poll()
    assert answer(manager) == {"code": "none", "reason": "no_map"}
    await manager.async_stop()


async def test_a_manager_that_has_not_looked_yet_has_none(hass: HomeAssistant) -> None:
    manager = manager_with(hass, make_properties_api())
    assert answer(manager) == {"code": "none", "reason": "no_map"}
    assert (manager.map_view.version, manager.map_view.drawn) == (None, None)


async def test_the_log_has_counts_and_never_a_place(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    api = api_of(drawn_file())
    manager, core = polled(hass, api)
    await manager.async_start()
    core.poll()
    assert notes(caplog) == [f"version {manager.map_view.version}, 2 rooms, 8 points"]

    odd = drawn_file(
        KINDS, {3: None, 9: block(9, b"\x01"), 28: None, 31: block(31, bytes(9))}
    )
    hold(api, odd)
    core.poll()
    core.poll()
    (note,) = notes(caplog)[1:]
    assert note == (
        f"version {manager.map_view.version}, 2 rooms, no points, "
        "blocks missing 3 28, block 9: unreadable, block 31: ? not read, 9 bytes, "
        "unknown cells kind 2x2"
    )
    for place in (*ROUTE[0], 10350, 5100):
        assert str(place) not in "".join(notes(caplog))
    await manager.async_stop()


async def test_the_diagnostics_have_counts_and_never_a_place(
    hass: HomeAssistant,
) -> None:
    odd = drawn_file(KINDS, {28: None, 9: block(9, b"\x01")})
    api = api_of(odd)
    manager, core = polled(hass, api)
    await manager.async_start()
    counts = {
        "held": False,
        "room_count": 2,
        "points": len(ROUTE),
        "blocks_missing": [28],
        "blocks_odd": {"9": "unreadable"},
        "unknown_cells": {"2": 2},
    }
    assert _map_drawing(manager) == counts
    api.maps.current_map = 63
    core.poll(**PATROL)
    assert _map_drawing(manager) == counts | {"held": True, "points": None}
    await manager.async_stop()


def test_the_push_names_the_version_and_the_map_only(hass: HomeAssistant) -> None:
    manager = manager_with(hass, api_of(drawn_file()))
    manager.live.map_drawing = DrawnMap("0123456789abcdef", 4)
    payload = live_payload(
        manager.live, photos_tab=False, locked=(), can_reset_rooms=False
    )
    assert payload["map_drawing"] == {"version": "0123456789abcdef", "map": 4}


def test_a_long_route_in_the_demo_house_is_a_small_answer() -> None:
    """Guards against a lost packing: as plain JSON it is several times as much."""
    # Lanes with a point every 5 cm or so and never quite on a line, as a robot drives.
    jitter = random.Random(1)
    path = [
        HOUSE.to_mm(
            5 + index % 170 + jitter.uniform(-0.3, 0.3),
            5 + index // 170 * 4 + jitter.uniform(-0.3, 0.3),
        )
        for index in range(4300)
    ]
    assert len(path) == 4300
    raw = HOUSE.map_bytes(MapState(path=path))
    # The house tells no flags of the route: here those of a mop that lifts at times.
    head, tail = raw[:20], raw[20:]
    flags = block(18, bytes(index // 200 % 2 for index in range(4300)))
    raw = head[:4] + le(len(tail) + len(flags), 4) + head[8:] + flags + tail
    drawing = read_map_drawing(raw, 0)
    assert isinstance(drawing, MapDrawing)
    assert drawing.route == tuple(MapPoint(*point) for point in path)
    assert drawing.route_flags is not None

    size = len(
        json.dumps(
            map_drawing_payload(MapView.of(drawing, read_map_rooms(raw, 0), None, None))
        )
    )

    assert size < MAX_ANSWER_BYTES, size
    # Not a route that packs to nothing: about 3 bytes a point.
    assert size > MAX_ANSWER_BYTES / 4, size
