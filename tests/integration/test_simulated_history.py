"""A home's history on the simulated vacuum.

`tests.sim.history.build_history` gives the robot the past of a home before
Home Assistant starts: room cleans, a full clean, a zone clean, a clean that an
error stopped and one with obstacles, more than the robot lists. These tests
read it as a card does, through the websocket API.
"""

from __future__ import annotations

import logging
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from roborock.map.map_parser import MapParser, MapParserConfig

from custom_components.roborock_dashboard.parsing.map_drawing import read_map_drawing
from tests.sim.core import FROZEN_AT, Simulated
from tests.sim.history import (
    ROBOT_KEEPS,
    ROBOT_TRAPPED,
    SOFA,
    build_history,
    past_cleans,
)
from tests.sim.house import BEDROOM, HOUSE, KITCHEN, MapState
from tests.sim.script import ZONE, Script
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import Subscription, steps, within

pytestmark = pytest.mark.timeout(30)

# Three weeks of cleans: more than the robot lists.
DAYS = 21
# The card's page of the history (card/src/card/shell.tsx, HISTORY_PAGE), and
# the most a request may ask for (const.py, MAX_RETENTION).
PAGE = 20
ALL = 1000
# Core updates the fill of the history may take: a record and a timeline per
# listed clean, one request per update, and some spare.
FILL_UPDATES = 2 * ROBOT_KEEPS + 10

LOGGER = "custom_components.roborock_dashboard"


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    # The files of saved photos and kept maps go here, their index into the
    # test's own storage (the `simulated` fixture checks it).
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum(caplog: pytest.LogCaptureFixture) -> SimulatedVacuum:
    """A robot with three weeks of a home's cleans when Home Assistant starts."""
    # Debug lines from the start, so that those of the setup are captured.
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    vacuum = SimulatedVacuum()
    build_history(vacuum, DAYS)
    return vacuum


def frozen_epoch() -> int:
    return int(datetime.fromisoformat(FROZEN_AT).timestamp())


def newest(vacuum: SimulatedVacuum, **fields: Any) -> int:
    """Return the id of the newest listed record with these fields."""
    return max(
        record_id
        for record_id, record in vacuum.records.items()
        if all(record[name] == value for name, value in fields.items())
    )


async def ask_record(
    client: Any, simulated: Simulated, record_id: int, *, fetch: bool
) -> dict[str, Any]:
    await client.send_json_auto_id(
        {
            "type": "roborock_dashboard/record",
            "entity_id": simulated.vacuum_entity_id,
            "record_id": record_id,
            "fetch": fetch,
        }
    )
    answer = await within(client.receive_json(), lambda: f"the record {record_id}")
    assert answer["success"], answer
    result: dict[str, Any] = answer["result"]
    return result


def test_history_is_the_same_every_run() -> None:
    first, second = SimulatedVacuum(), SimulatedVacuum()
    listed = build_history(first, DAYS)
    assert build_history(second, DAYS) == listed
    assert first.records == second.records
    assert first.timelines == second.timelines
    assert first.past_maps == second.past_maps
    assert first.clean_summary == second.clean_summary

    cleans = past_cleans(DAYS)
    # More cleans than the robot lists: the oldest dropped out and are forgotten.
    assert len(cleans) > ROBOT_KEEPS == len(listed)
    assert listed == sorted(listed, reverse=True)
    assert listed == [c.record_id for c in reversed(cleans[-ROBOT_KEEPS:])]
    assert set(first.records) == set(first.timelines) == set(first.past_maps)
    assert set(first.records) == set(listed)
    assert first.clean_summary.records == listed
    assert first.clean_summary.clean_count is not None
    assert first.clean_summary.clean_count > len(cleans)
    # A record's id is its begin; every clean ended before the frozen instant.
    for record_id, record in first.records.items():
        assert record["begin"] == record_id
        assert record["end"] < frozen_epoch()
        assert first.timelines[record_id][-1]["t"] <= record["end"]
    # The live timeline and the map are those of the last clean.
    assert first.live_events == first.timelines[listed[0]]
    assert first.map_state == first.past_maps[listed[0]]
    # Only one clean saw the obstacles, and only its map holds them.
    with_obstacles = [i for i, m in first.past_maps.items() if m.obstacles is None]
    (seen,) = with_obstacles
    # The same one found the dirty places, a dry and a wet one.
    assert [i for i, m in first.past_maps.items() if m.dirty] == [seen]
    drawing = read_map_drawing(HOUSE.map_bytes(first.past_maps[seen]), 0)
    assert drawing.dirty is not None
    assert [place.is_dry for place in drawing.dirty] == [True, False]
    assert first.records[seen]["avoid_count"] == len(HOUSE.obstacles)
    assert first.records[seen]["clean_type"] == 1


async def test_history_of_a_home(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    hass_ws_client: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    vacuum = simulated.vacuum
    listed = list(vacuum.clean_summary.records or [])
    # The clients connect before the clock moves on: their token would expire.
    page = await Subscription.open(
        await hass_ws_client(hass),
        "subscribe_history",
        simulated.vacuum_entity_id,
        limit=PAGE,
    )
    everything = await Subscription.open(
        await hass_ws_client(hass),
        "subscribe_history",
        simulated.vacuum_entity_id,
        limit=ALL,
    )
    client = await hass_ws_client(hass)

    script = Script(hass, simulated, freezer)
    history = script.manager().history
    for _ in range(FILL_UPDATES):
        await script.wait(30)
        if history.complete and all(
            history.timeline(record_id) is not None for record_id in listed
        ):
            break
    else:
        raise AssertionError("the history did not fill")

    first = await page.until(
        lambda p: p["complete"] and len(p["records"]) == PAGE, "the first page"
    )
    assert [r["record_id"] for r in first["records"]] == listed[:PAGE]
    assert first["total"] == ROBOT_KEEPS
    whole = await everything.until(
        lambda p: p["complete"] and len(p["records"]) == ROBOT_KEEPS, "all cleans"
    )
    records = whole["records"]
    # Newest first; past the first page come the older cleans.
    assert [r["record_id"] for r in records] == listed
    # The robot lists more than a page: the card has an older page to load.
    assert ROBOT_KEEPS > PAGE
    assert [r["begin"] for r in records] == sorted(
        (r["begin"] for r in records), reverse=True
    )
    # The figures of those cleans are worked out of what is kept: the robot hears
    # nothing of it.
    requests = list(simulated.vacuum.sent)
    figures = await Subscription.open(
        await hass_ws_client(hass), "subscribe_statistics", simulated.vacuum_entity_id
    )
    counted = await figures.until(lambda p: p["weeks"], "the figures")
    assert sum(week["cleans"] for week in counted["weeks"]) == ROBOT_KEEPS
    assert simulated.vacuum.sent == requests
    # The kinds of cleans of a home.
    assert {r["clean_type"] for r in records} == {
        "select_zone",
        "all_zone",
        "draw_zone",
    }
    assert {r["start_type"] for r in records} == {"app", "button", "routines"}
    assert [r["result"] for r in records].count("interrupted") == 1
    # The robot's history was there before Home Assistant: nothing is news.
    lines = [
        r.getMessage()
        for r in (*caplog.get_records("setup"), *caplog.records)
        if r.name.startswith(LOGGER)
    ]
    assert (
        f"History of ...0001: new history, {ROBOT_KEEPS} listed records form the "
        "silent backlog"
    ) in lines
    silent = [line for line in lines if line.endswith("not news (silent); no event")]
    assert len(silent) == ROBOT_KEEPS
    assert not [line for line in lines if " fired as " in line]
    registry = er.async_get(hass)
    (event_id,) = [
        e.entity_id
        for e in er.async_entries_for_config_entry(registry, simulated.entry.entry_id)
        if e.translation_key == "clean_finished"
    ]
    state = hass.states.get(event_id)
    assert state is not None
    assert state.state == "unknown"
    # No map of an old clean is read in the background.
    sent = [method for method, _ in vacuum.sent]
    assert "get_clean_record_map" not in sent
    # Each timeline, read in pages where it is long.
    pages = [p for m, p in vacuum.sent if m == "get_clean_detail"]
    assert {p["begin"] for p in pages} == set(listed)
    assert any(p["from"] > 0 for p in pages)
    for record_id in listed:
        record = await ask_record(client, simulated, record_id, fetch=False)
        assert record["timeline_status"] == "ready"
        assert record["events"] == steps(vacuum.timelines[record_id])


async def test_record_of_an_error_clean(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    hass_ws_client: Any,
) -> None:
    vacuum = simulated.vacuum
    record_id = newest(vacuum, error=ROBOT_TRAPPED)
    client = await hass_ws_client(hass)
    await Script(hass, simulated, freezer).settle()

    record = await ask_record(client, simulated, record_id, fetch=True)

    assert record["result"] == "interrupted"
    assert record["error"] == ROBOT_TRAPPED
    assert record["complete"] == 0
    assert record["finish_reason"] == "breakpoint"
    assert record["timeline_status"] == "ready"
    events = record["events"]
    assert events == steps(vacuum.timelines[record_id])
    # Stopped in the bedroom: the error, the robot in its error state, the end.
    assert [e["type"] for e in events[-3:]] == ["error", "state_change", "task_end"]
    error, state, end = events[-3:]
    assert error["values"] == {"311": ROBOT_TRAPPED, "312": 0}
    assert state["values"]["112"] == 12
    assert end["time"] == vacuum.records[record_id]["end"]
    started = [e for e in events if e["type"] == "segment_clean_start"]
    assert started[-1]["values"]["2"] == BEDROOM
    assert BEDROOM not in [
        e["values"]["2"] for e in events if e["type"] == "segment_clean_end"
    ]


async def test_zone_clean_record(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    hass_ws_client: Any,
) -> None:
    vacuum = simulated.vacuum
    record_id = newest(vacuum, clean_type=ZONE)
    client = await hass_ws_client(hass)
    await Script(hass, simulated, freezer).settle()

    record = await ask_record(client, simulated, record_id, fetch=True)

    assert record["clean_type"] == "draw_zone"
    assert record["result"] == "completed"
    assert record["area_m2"] == round(HOUSE.rect_area_mm2(SOFA) / 1_000_000, 1)
    assert record["area_m2"] > 0
    events = record["events"]
    assert events == steps(vacuum.timelines[record_id])
    # A zone has no rooms: none is entered, started or ended.
    assert not [e for e in events if e["type"].startswith("segment_")]
    start = [e for e in events if e["type"] == "clean_start"][1]
    assert start["values"]["252"] == ZONE
    assert any(e["type"] == "state_change" and e["values"]["112"] == 17 for e in events)


def test_a_map_without_obstacles_is_read_by_core_parser() -> None:
    # Every past map but one has an empty block of obstacles.
    parsed = MapParser(MapParserConfig()).parse(
        HOUSE.map_bytes(MapState(path=HOUSE.sweep(KITCHEN), obstacles=()))
    )
    assert parsed is not None
    assert parsed.image_content is not None
    assert parsed.image_content.startswith(b"\x89PNG")


async def ask_map(client: Any, simulated: Simulated, record_id: int) -> dict[str, Any]:
    await client.send_json_auto_id(
        {
            "type": "roborock_dashboard/record_map",
            "entity_id": simulated.vacuum_entity_id,
            "record_id": record_id,
            "fetch": True,
        }
    )
    answer = await within(client.receive_json(), lambda: f"the map of {record_id}")
    assert answer["success"], answer
    result: dict[str, Any] = answer["result"]
    return result


async def test_the_maps_of_patrols_are_read_after_those_of_the_cleans(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    hass_ws_client: Any,
) -> None:
    vacuum = simulated.vacuum
    # The newest three of the home's cleans, two of them patrols.
    first, clean, last = list(vacuum.clean_summary.records or [])[:3]
    vacuum.clean_summary = replace(vacuum.clean_summary, records=[first, clean, last])
    patrols = {first: 5, last: 10}
    for record_id, clean_type in patrols.items():
        vacuum.records[record_id]["clean_type"] = clean_type
        # The robot's map shows the obstacles it knows, on patrol too.
        vacuum.past_maps[record_id] = MapState()
    client = await hass_ws_client(hass)
    script = Script(hass, simulated, freezer)
    await simulated.coordinator.async_refresh()
    # A record, a timeline and a map each, and some to spare.
    for _ in range(12):
        await script.wait(30)

    def params(command: str, name: str) -> list[int]:
        return [p[name] for method, p in vacuum.sent if method == command]

    assert params("get_clean_record_map", "start_time") == [clean, first, last]
    for record_id in patrols:
        record = await ask_record(client, simulated, record_id, fetch=True)
        assert (record["patrol"], record["timeline_status"]) == (True, "ready")
        assert record["past_map"]["status"] == "ready"
        # The picture alone: the pins of the map are not those of the patrol.
        assert record["past_map"]["obstacles"] is None
        past = await ask_map(client, simulated, record_id)
        assert (past["status"], past["obstacles"]) == ("ready", None)
        await script.settle()
    # Each once: their layers came with the maps.
    for _ in range(3):
        await script.wait(30)
    assert params("get_clean_record_map", "start_time") == [clean, first, last]
    layers = script.manager().layers
    assert [layers.has(i) for i in (first, clean, last)] == [True, True, True]


async def test_past_maps_of_the_home(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    hass_ws_client: Any,
) -> None:
    vacuum = simulated.vacuum
    seen = newest(vacuum, avoid_count=len(HOUSE.obstacles))
    zone = newest(vacuum, clean_type=ZONE)
    client = await hass_ws_client(hass)
    script = Script(hass, simulated, freezer)
    for record_id, pins in ((seen, len(HOUSE.obstacles)), (zone, 0)):
        await script.settle()
        await ask_record(client, simulated, record_id, fetch=True)
        await script.settle()
        past = await ask_map(client, simulated, record_id)
        assert ("get_clean_record_map", {"start_time": record_id}) in vacuum.sent
        assert past["status"] == "ready", past
        # Each map by its own record: only yesterday's full clean has pins (a
        # wrong key would get the house's fallback, with all of them).
        items = (past.get("obstacles") or {}).get("items") or []
        assert len(items) == pins
        assert sum(i["photo_uid"] is not None for i in items) == sum(
            o.photo_id is not None for o in HOUSE.obstacles[:pins]
        )
