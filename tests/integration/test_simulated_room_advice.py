"""The settings suggested for each room, on the simulated vacuum with a past.

What the suggestion is worked out of, and that nothing is asked for it, through the
websocket and core's real code. The rule itself is in ``tests/test_room_advice.py``.
"""

from __future__ import annotations

import logging
from dataclasses import replace
from datetime import UTC, date
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.periods import day_of
from custom_components.roborock_dashboard.room_advice import AdviceInput
from custom_components.roborock_dashboard.statistics import cleans_of
from tests.map_helpers import layered_map_file
from tests.sim.core import Simulated
from tests.sim.history import ROBOT_KEEPS, add_patrols, build_history
from tests.sim.house import BATHROOM, HALLWAY, HOUSE, KITCHEN, LIVING_ROOM, OFFICE
from tests.sim.script import Script
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within

pytestmark = pytest.mark.timeout(60)

LOGGER = "custom_components.roborock_dashboard"
LINE = "Room advice of ...0001: "
ZONE_CLEAN = 2
# Core updates in which the history is read: a record and a timeline of each clean.
FILL_UPDATES = 2 * ROBOT_KEEPS + 10


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=LOGGER)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    vacuum = SimulatedVacuum().with_room_settings()
    build_history(vacuum, 14)
    add_patrols(vacuum)
    return vacuum


@pytest.fixture
async def script(
    hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
) -> Script:
    """The vacuum with its past read, its rooms' settings too."""
    script = Script(hass, simulated, freezer)
    history = script.manager().history
    for _ in range(FILL_UPDATES):
        await script.wait(30)
        if history.complete and all(
            entry.is_patrol or history.timeline(entry.record_id) is not None
            for entry in history.entries()
        ):
            break
    else:
        raise AssertionError("the history did not fill")
    assert (await script.manager().async_read_room_settings()).code == "ok"
    return script


@pytest.fixture
def given(monkeypatch: pytest.MonkeyPatch) -> list[AdviceInput]:
    """What each suggestion was worked out of."""
    seen: list[AdviceInput] = []
    rule = manager_module.room_advice

    def noted(what: AdviceInput) -> Any:
        seen.append(what)
        return rule(what)

    monkeypatch.setattr(manager_module, "room_advice", noted)
    return seen


def advise(manager: VacuumManager) -> Any:
    return manager.room_advice(manager.source.features())


async def test_the_suggestion_comes_without_a_request(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    simulated: Simulated,
    script: Script,
    given: list[AdviceInput],
    hass_ws_client: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    client = await hass_ws_client(hass)
    before = len(simulated.vacuum.sent)
    caplog.clear()

    await client.send_json_auto_id(
        {
            "type": "roborock_dashboard/room_advice",
            "entity_id": simulated.vacuum_entity_id,
        }
    )
    answer = (await within(client.receive_json(), lambda: "the advice"))["result"]

    assert simulated.vacuum.sent[before:] == []
    manager = script.manager()
    kept = manager.room_settings_answer().kept
    rooms = manager.map_rooms
    assert kept is not None
    assert rooms is not None
    assert answer["code"] == "ok"
    assert (answer["map"], answer["map_rooms_version"]) == (0, rooms.version)
    found = {room["id"]: room for room in answer["rooms"]}
    assert found.keys() == HOUSE.rooms.keys()
    assert (found[KITCHEN]["kind"], found[KITCHEN]["floor"]) == ("kitchen", "tile")
    assert (found[OFFICE]["kind"], found[OFFICE]["floor"]) == (None, None)
    assert found[LIVING_ROOM]["floor"] == "wood"
    for room in found.values():
        assert room["goals"].keys() == {"quick", "usual", "thorough"}
        assert room["seconds"]["dry"] is None
        once, twice = room["seconds"]["wet"]
        assert 0 < once < twice

    [what] = given
    assert what.rooms.keys() == HOUSE.rooms.keys()
    assert what.floors == HOUSE.floors
    assert what.own.keys() == HOUSE.rooms.keys() - {OFFICE}
    assert what.keeps_passes
    assert len(what.visit_days[KITCHEN]) > 5
    assert what.untold_days == ()
    assert what.ever_days == what.visit_days
    # How much there is, and which rules decided; no room by its number or name.
    [line] = [line for line in caplog.messages if line.startswith(LINE)]
    counts, _, reasons = line.removeprefix(LINE).partition(", reasons ")
    assert counts == (
        f"7 rooms, {len(what.cleans)} cleans, {len(answer['usual'])} usual settings"
    )
    assert {item.split()[0] for item in reasons.split(", ")} <= {
        "basic",
        "dry",
        "floor",
        "kind",
        "often",
        "own",
        "usual",
    }


async def test_only_cleans_of_rooms_of_this_map_count(
    script: Script, given: list[AdviceInput], monkeypatch: pytest.MonkeyPatch
) -> None:
    manager = script.manager()
    history = manager.history
    entries = history.entries()
    assert any(entry.is_patrol for entry in entries)
    zones = [e for e in entries if e.record.raw_clean_type == ZONE_CLEAN]
    assert zones

    def begins() -> set[int]:
        assert advise(manager) is not None
        return {clean.begin for clean in given[-1].cleans}

    ordinary = {
        entry.record.begin
        for entry in entries
        if not entry.is_patrol and entry not in zones
    }
    assert begins() == ordinary

    cleans = [entry for entry in entries if entry.record.begin in ordinary]
    # One of another map, one whose record may still change, one without a timeline.
    other, early, silent = cleans[:3]
    moved = replace(other, record=replace(other.record, map_flag=1))
    monkeypatch.setattr(
        history, "entries", lambda: [moved if e is other else e for e in entries]
    )
    is_final, timeline = history.is_final, history.timeline
    monkeypatch.setattr(
        history, "is_final", lambda i: i != early.record_id and is_final(i)
    )
    monkeypatch.setattr(
        history, "timeline", lambda i: None if i == silent.record_id else timeline(i)
    )
    # What was read of them is kept, as a final record does not change.
    manager._advice_cleans.clear()
    assert begins() == ordinary - {e.record.begin for e in (other, early, silent)}


async def test_a_clean_of_a_clock_that_was_reset_is_left_out(
    script: Script, given: list[AdviceInput], monkeypatch: pytest.MonkeyPatch
) -> None:
    history = script.manager().history
    entry = next(
        entry
        for entry in history.entries()
        if not entry.is_patrol and entry.record.raw_clean_type != ZONE_CLEAN
    )
    reset = replace(entry, record=replace(entry.record, begin=100))
    monkeypatch.setattr(history, "entries", lambda: [reset])

    advise(script.manager())
    monkeypatch.setattr(history, "entries", lambda: [entry])
    advise(script.manager())

    assert [len(what.cleans) for what in given] == [0, 1]


async def test_a_past_clean_is_read_once_and_kept_with_its_record(
    script: Script, given: list[AdviceInput]
) -> None:
    manager = script.manager()
    advise(manager)
    advise(manager)

    first, second = (what.cleans for what in given)
    assert first
    assert all(one is other for one, other in zip(first, second, strict=True))
    held = {entry.record_id for entry in manager.history.entries()}
    assert manager._advice_cleans.keys() <= held

    read = set(manager._advice_cleans)
    manager.history.retention = 3
    manager.history._cache.prune()
    manager.history._notify_if_changed()
    left = {entry.record_id for entry in manager.history.entries()}
    assert len(left) == 3
    assert manager._advice_cleans.keys() == left & read


async def test_the_days_are_those_of_the_time_zone_of_home_assistant(
    hass: HomeAssistant, script: Script, given: list[AdviceInput]
) -> None:
    # It is 19:30 on 7 December in UTC, so the next day has begun there.
    await hass.config.async_set_time_zone("Pacific/Kiritimati")
    zone = ZoneInfo("Pacific/Kiritimati")

    advise(script.manager())

    [what] = given
    assert (what.zone, what.today) == (zone, date(2026, 12, 8))
    begins = [clean.begin for clean in what.cleans if KITCHEN in clean.rooms]
    days = {day_of(begin, zone) for begin in begins}
    assert set(what.visit_days[KITCHEN]) == days
    assert days != {day_of(begin, UTC) for begin in begins}


async def test_the_cleans_before_a_split_are_left_out(
    script: Script, given: list[AdviceInput]
) -> None:
    manager = script.manager()
    advise(manager)
    [*_, before, row] = [
        row for row in cleans_of(manager.clean_rows.rows()) if row.map_flag == 0
    ]
    cells = dict(given[0].rooms)
    # The newest clean was the first with a kitchen of this size.
    for item, size in ((before, cells[KITCHEN] * 3), (row, cells[KITCHEN])):
        kept = replace(item, map_rooms=cells | {KITCHEN: size})
        manager.clean_rows._rows[item.id] = kept

    advise(manager)

    assert given[0].since[KITCHEN] == 0
    assert given[1].since[KITCHEN] == row.begin
    assert given[1].since[LIVING_ROOM] == 0
    # Every day on which it was cleaned is told all the same.
    assert given[1].ever_days == given[0].visit_days
    assert given[1].visit_days[KITCHEN] == given[0].visit_days[KITCHEN][-1:]


async def test_a_clean_that_did_not_tell_its_rooms_is_told_by_its_day(
    script: Script, given: list[AdviceInput]
) -> None:
    manager = script.manager()
    row = [row for row in cleans_of(manager.clean_rows.rows()) if row.map_flag == 0][-1]
    manager.clean_rows._rows[row.id] = replace(row, rooms=None)

    advise(manager)

    [what] = given
    assert row.begin is not None
    assert what.untold_days == (day_of(row.begin, what.zone),)


async def test_a_vacuum_that_keeps_no_passes_of_a_room_is_told_so(
    script: Script, given: list[AdviceInput]
) -> None:
    manager = script.manager()
    features = manager.source.features()

    manager.room_advice(replace(features, is_custom_clean_mode_count_supported=False))

    assert not given[0].keeps_passes


async def test_the_floors_are_those_of_the_grid(
    script: Script, given: list[AdviceInput], monkeypatch: pytest.MonkeyPatch
) -> None:
    manager = script.manager()
    # Core has a newer map of this floor, and our next look at it is still to come.
    origin = (None, layered_map_file())
    monkeypatch.setattr(manager.source, "map_rooms_origin", lambda: origin)

    advise(manager)
    assert given[0].floors == HOUSE.floors

    # With a map without rooms the floors go too.
    monkeypatch.setattr(manager.source, "map_rooms", lambda: None)
    assert manager._read_map_rooms() is None
    assert manager._floors == {}


async def test_the_steps_of_the_kinds_are_on_the_home_s_own_usual(
    script: Script,
) -> None:
    advice = advise(script.manager())

    rooms = {room.id: room.goals["usual"][0] for room in advice.rooms}
    usual = advice.usual
    assert usual["fan"] == 103
    assert (rooms[KITCHEN].fan, rooms[HALLWAY].fan) == (104, 104)
    assert (rooms[LIVING_ROOM].fan, rooms[BATHROOM].fan) == (103, 103)


async def test_without_the_settings_of_the_rooms_there_is_none(
    script: Script, caplog: pytest.LogCaptureFixture
) -> None:
    manager = script.manager()
    manager.forget_room_settings()

    assert advise(manager) is None
    assert caplog.messages[-1] == LINE + "none (no settings read for its rooms)"


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("in_cleaning", RoborockInCleaning.global_clean_not_complete),
        # The state comes before core knows of the clean.
        ("state", RoborockStateCode.segment_cleaning),
    ],
)
async def test_while_a_clean_is_open_there_is_none(  # noqa: PLR0913, PLR0917 - fixtures
    script: Script,
    simulated: Simulated,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    name: str,
    value: object,
) -> None:
    manager = script.manager()
    status = simulated.coordinator.properties_api.status
    monkeypatch.setattr(status, name, value)

    assert advise(manager) is None
    assert caplog.messages[-1] == LINE + "none (a clean is open)"


async def test_for_another_map_than_the_grid_s_there_is_none(
    script: Script, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    manager = script.manager()
    # Core has moved on, and our next look at its map is still to come.
    monkeypatch.setattr(manager.source, "current_map_flag", lambda: 1)
    assert advise(manager) is None

    monkeypatch.setattr(manager, "_map_rooms", None)
    assert advise(manager) is None
    none = LINE + "none (no rooms of the current map)"
    assert caplog.messages[-2:] == [none, none]
