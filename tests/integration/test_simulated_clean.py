"""A clean from start to end on the simulated vacuum.

`tests.sim.script.Script` runs a room clean on the simulated vacuum, step by
step in the order a robot reports it, with core's real Roborock integration
polling it and ours on top. These tests read what a card reads, through the
websocket API, and the debug log a user would send.
"""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from roborock.map.map_parser import MapParser, MapParserConfig

from custom_components.roborock_dashboard.parsing import MapDrawing, MapPoint
from tests.sim.core import Simulated
from tests.sim.house import BATHROOM, HOUSE, KITCHEN, LIVING_ROOM, MapState
from tests.sim.script import RoomSettings, Script
from tests.sim.websocket import steps, within

pytestmark = pytest.mark.timeout(30)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    # The files of saved photos and kept maps go here, their index into the
    # test's own storage: a folder shared by the tests would hold files of an
    # earlier test without their index (the `simulated` fixture checks it).
    return str(tmp_path)


ROOMS = [KITCHEN, BATHROOM, LIVING_ROOM]
SETTINGS = RoomSettings(fan_power=3, water_level=2, route=1)
# The bathroom gets more water and two passes.
BATHROOM_SETTINGS = RoomSettings(fan_power=2, water_level=3, route=1, repeat=2)

LOGGER = "custom_components.roborock_dashboard"

# An error code of the robot, made up in the shape of a dock's: clean water out.
CLEAN_WATER_EMPTY = 38


def types_of(events: list[dict[str, Any]]) -> list[str]:
    return [event["type"] for event in events]


def of_type(events: list[dict[str, Any]], name: str) -> list[dict[str, Any]]:
    return [event for event in events if event["type"] == name]


async def run_clean(script: Script) -> None:
    """Kitchen, a mop wash, the bathroom with its own settings, the living room."""
    await script.start(ROOMS, SETTINGS, per_room={BATHROOM: BATHROOM_SETTINGS})
    await script.wash_mop()
    await script.enter(KITCHEN)
    await script.room_done(KITCHEN)
    await script.wash_mop()
    await script.enter(BATHROOM)
    await script.room_done(BATHROOM)
    await script.enter(LIVING_ROOM)
    await script.room_done(LIVING_ROOM)
    await script.finish()
    await script.wash_mop()
    await script.empty_dust()
    # The clean-water tank ran dry at the end: a warning, not a failed clean.
    await script.warn(CLEAN_WATER_EMPTY)
    await script.dock()


def map_reads(simulated: Simulated) -> int:
    return sum(method == "get_map_v1" for method, _ in simulated.vacuum.sent)


def test_house_map_is_read_by_core_parser() -> None:
    state = MapState(path=HOUSE.sweep(KITCHEN), robot=HOUSE.center(KITCHEN))
    parsed = MapParser(MapParserConfig()).parse(HOUSE.map_bytes(state))
    assert parsed is not None
    assert parsed.image_content is not None
    assert parsed.image_content.startswith(b"\x89PNG")
    map_data = parsed.map_data
    assert map_data is not None
    assert map_data.rooms is not None
    assert sorted(map_data.rooms) == sorted(HOUSE.rooms)
    assert map_data.charger is not None
    assert (map_data.charger.x, map_data.charger.y) == HOUSE.dock.position
    assert map_data.path is not None
    assert len(map_data.path.path[0]) == len(state.path)
    assert map_data.vacuum_room == KITCHEN


async def test_live_clean_room_by_room(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    subscribe: Any,
) -> None:
    live = await subscribe("subscribe_live")
    script = Script(hass, simulated, freezer)

    await script.start(ROOMS, SETTINGS, per_room={BATHROOM: BATHROOM_SETTINGS})
    started = await live.until(
        lambda p: p["active"] and p["events"], "the clean started"
    )
    assert started["begin"] == script.begin
    assert started["rooms"] == {str(k): v for k, v in HOUSE.rooms.items()}
    first, start = started["events"][:2]
    assert first["type"] == start["type"] == "clean_start"
    assert start["values"] == {"251": 2, "252": 3, "3": 3, "4": 2, "5": 1}

    await script.wash_mop()
    washed = await live.until(
        lambda p: of_type(p["events"], "mop_wash_end"), "the first mop wash"
    )
    assert of_type(washed["events"], "mop_wash_start")[0]["values"] == {"521": 2}

    for room in ROOMS:
        before = map_reads(simulated)
        await script.enter(room)
        payload = await live.until(
            lambda p, room=room: (
                p["room_id"] == room
                and p["events"][-1]["type"] == "segment_clean_start"
            ),
            f"room {room} started",
        )
        assert payload["state"] == "segment_cleaning"
        # The robot moved, and core read its map again.
        assert map_reads(simulated) > before
        await script.room_done(room)
        if room == KITCHEN:
            await script.wash_mop()

    await script.finish()
    ended = await live.until(lambda p: not p["active"], "the clean ended")
    events = ended["events"]
    assert events == steps(script.events)
    # The rooms in the order they were cleaned, each with its own settings.
    started_rooms = of_type(events, "segment_clean_start")
    assert [e["values"] for e in started_rooms] == [
        {"2": KITCHEN, "421": 0, "3": 3, "4": 2, "5": 1, "6": 1, "422": 14},
        {"2": BATHROOM, "421": 0, "3": 2, "4": 3, "5": 1, "6": 2, "422": 15},
        {"2": LIVING_ROOM, "421": 0, "3": 3, "4": 2, "5": 1, "6": 1},
    ]
    assert [e["values"]["2"] for e in of_type(events, "segment_clean_end")] == ROOMS
    # Between the kitchen and the bathroom the robot washes its mop: after it
    # drove off to the bathroom (41) and before it starts there (42).
    types = [e["type"] for e in events]
    kitchen_end = types.index("segment_clean_end")
    between = types[kitchen_end : types.index("segment_clean_start", kitchen_end)]
    assert between == [
        "segment_clean_end",
        "segment_enter",
        "state_change",
        "return_to_self_clean",
        "parameter_change",
        "mop_wash_start",
        "state_change",
        "mop_wash_end",
        "clean_resume",
        "state_change",
        "parameter_change",
        "parameter_change",
    ]
    assert ended["duration_s"] == script.duration
    assert ended["area_m2"] == round(script.area / 1_000_000, 1)


async def test_the_drawing_follows_the_robot(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    subscribe: Any,
) -> None:
    live = await subscribe("subscribe_live")
    script = Script(hass, simulated, freezer)
    manager = script.manager()
    await script.start(ROOMS, SETTINGS)
    lengths = []
    versions = set()
    rooms_version = None
    for room in ROOMS:
        await script.enter(room)
        payload = await live.until(
            lambda p, room=room: p["room_id"] == room, f"room {room} started"
        )
        await script.settle()
        drawing = manager.map_drawing()
        assert isinstance(drawing, MapDrawing)
        # Where the simulator put it, by its own map file.
        assert drawing.robot is not None
        assert (drawing.robot.x, drawing.robot.y) == script.map.robot
        assert drawing.route == tuple(MapPoint(*point) for point in script.map.path)
        assert manager.live.map_drawing == manager.map_view.drawn
        assert manager.live.map_drawing is not None
        versions.add(manager.live.map_drawing.version)
        lengths.append(len(drawing.route))
        # The rooms stay the same while the route grows.
        assert payload["map_rooms_version"] == (
            rooms_version or payload["map_rooms_version"]
        )
        rooms_version = payload["map_rooms_version"]
        await script.room_done(room)
    assert lengths == sorted(set(lengths))
    assert len(versions) == len(ROOMS)
    assert not simulated.vacuum.unknown_commands()


async def test_finished_clean_enters_history(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    subscribe: Any,
    hass_ws_client: Any,
) -> None:
    # Both clients connect now: their access token would expire during the
    # clean, as the clock moves on. The second has no subscription messages to
    # skip.
    history = await subscribe("subscribe_history")
    client = await hass_ws_client(hass)
    script = Script(hass, simulated, freezer)
    await run_clean(script)

    record_id = script.record_id
    payload = await history.until(
        lambda p: [r["record_id"] for r in p["records"]] == [record_id],
        f"record {record_id}",
    )
    summary = payload["records"][0]
    assert summary["record_id"] == record_id
    assert summary["duration_s"] == script.duration
    assert summary["area_m2"] == round(script.area / 1_000_000, 1)
    # The bathroom was cleaned twice.
    assert summary["cleaned_area_m2"] == round(script.cleaned_area / 1_000_000, 1)
    assert summary["cleaned_area_m2"] > summary["area_m2"]
    assert summary["clean_times"] == 2
    assert summary["clean_type"] == "select_zone"
    assert summary["start_type"] == "app"
    assert summary["result"] == "completed"

    await client.send_json_auto_id(
        {
            "type": "roborock_dashboard/record",
            "entity_id": simulated.vacuum_entity_id,
            "record_id": record_id,
            "fetch": False,
        }
    )
    answer = await within(client.receive_json(), lambda: f"the record {record_id}")
    assert answer["success"], answer
    record = answer["result"]
    assert record["timeline_status"] == "ready"
    assert record["rooms"] == {str(k): v for k, v in HOUSE.rooms.items()}
    events = record["events"]
    assert events == steps(script.events)
    assert [e["values"]["2"] for e in of_type(events, "segment_clean_start")] == ROOMS
    # A wash before the first room, one between rooms and one at the dock.
    assert len(of_type(events, "mop_wash_start")) == record["wash_count"] == 3
    assert len(of_type(events, "dust_collection_start")) == 1
    assert record["dust_collection_status"] == 1
    (warning,) = of_type(events, "error")
    assert warning["values"] == {"311": CLEAN_WATER_EMPTY, "312": 0}
    # At the dock the dust is emptied while the mop is washed, then the task
    # ends at the time of the record's end and the robot charges.
    final_wash = types_of(events).index("mop_wash_start", len(events) - 8)
    assert types_of(events)[final_wash:] == [
        "mop_wash_start",
        "state_change",
        "dust_collection_start",
        "error",
        "mop_wash_end",
        "task_end",
        "state_change",
    ]
    assert events[-2]["time"] == script.records[record_id]["end"]
    assert events[-1]["values"]["112"] == 8


async def test_debug_log_tells_the_clean(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    caplog.clear()
    script = Script(hass, simulated, freezer)
    await run_clean(script)

    record_id = script.record_id
    steps_count = len(script.events)
    lines = [r.getMessage() for r in caplog.records if r.name.startswith(LOGGER)]
    short = "...0001"
    for line in (
        f"History of {short}: records from {script.begin} on belong to the clean "
        "in progress",
        f"History gate of {short} opened by task end",
        f"History of {short}: record {record_id} read while the dock works; it "
        "will be read again afterwards",
        f"History of {short}: record {record_id} fetched (new), 1 cached",
        f"Clean finished of {short}: record {record_id} fired as completed",
        f"History of {short}: timeline of record {record_id} fetched, "
        f"{steps_count} steps",
        f"History of {short}: reading record {record_id} again after the dock work",
        f"History of {short}: record {record_id} read again, unchanged",
    ):
        assert lines.count(line) == 1, (line, [x for x in lines if short in x])
    reads = [x for x in lines if x.startswith(f"Live timeline of {short}: ")]
    assert reads[-1].startswith(f"Live timeline of {short}: {steps_count} events")


async def test_each_new_state_reads_the_timeline_once(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    caplog.clear()
    script = Script(hass, simulated, freezer)
    await run_clean(script)

    short = "...0001"
    due = f"Live timeline of {short} due: state "
    read = re.compile(rf"Live timeline of {re.escape(short)}: \d+ events, \d+ new")
    lines = [r.getMessage() for r in caplog.records if r.name.startswith(LOGGER)]
    changes = [x.removeprefix(due) for x in lines if x.startswith(due)]
    # The end of the clean and the dock work after it bring new states.
    assert changes[-3:] == [
        "segment_cleaning -> charging",
        "charging -> washing_the_mop_2",
        "washing_the_mop_2 -> charging",
    ]
    # Each new state is read before the next one comes, without waiting.
    pending = False
    for line in lines:
        if line.startswith(due):
            assert not pending, line
            pending = True
        elif read.fullmatch(line):
            pending = False
    assert not pending
    assert "the state read waits" not in caplog.text


@pytest.fixture
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    """Debug lines from the start, before the simulated vacuum is set up."""
    caplog.set_level(logging.DEBUG, logger=LOGGER)


async def test_first_clean_of_a_robot_without_cleans_fires_clean_finished(
    debug_logs: None,
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    short = "...0001"
    # The robot's summary is read while the fixture sets the entries up.
    setup = caplog.get_records("setup")
    lines = [r.getMessage() for r in setup if r.name.startswith(LOGGER)]
    empty = (
        f"History of {short}: new history, the robot lists no cleans, the "
        "backlog is empty"
    )
    assert lines.count(empty) == 1, [x for x in lines if short in x]
    (event_id,) = [
        e.entity_id
        for e in er.async_entries_for_config_entry(
            er.async_get(hass), simulated.entry.entry_id
        )
        if e.domain == "event" and e.unique_id.endswith("clean_finished")
    ]
    state = hass.states.get(event_id)
    assert state is not None
    assert state.state == STATE_UNKNOWN

    script = Script(hass, simulated, freezer)
    await run_clean(script)

    record_id = script.record_id
    lines = [r.getMessage() for r in caplog.records if r.name.startswith(LOGGER)]
    fired = f"Clean finished of {short}: record {record_id} fired as completed"
    assert lines.count(fired) == 1, [x for x in lines if short in x]
    state = hass.states.get(event_id)
    assert state is not None
    assert state.state != STATE_UNKNOWN
    assert state.attributes["event_type"] == "completed"
    assert state.attributes["record_id"] == record_id
