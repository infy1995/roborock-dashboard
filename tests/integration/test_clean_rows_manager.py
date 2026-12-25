"""The rows of the cleans, kept up from what the history and the map stores hold."""

from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard.clean_rows import RoomRun
from custom_components.roborock_dashboard.const import CONF_KEEP_PAST_MAPS, DOMAIN
from custom_components.roborock_dashboard.history_file import history_store_key
from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEventType,
    MapObstacle,
    MapObstacles,
    read_layers,
)
from custom_components.roborock_dashboard.parsing.map_rooms import room_cells
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from tests.integration.test_manager_past_maps import (
    LAYERS,
    PNG,
    MapRobot,
    maps,
    news,
    records,
)
from tests.live_helpers import IDLE, FakeCoordinator, FakeStatus, make_properties_api
from tests.live_helpers import timeline_event as step
from tests.photo_robot import DUID, VACUUM, Setup

PACKAGE = "custom_components.roborock_dashboard"
KEY = f"{DOMAIN}.cleans.{VACUUM}"
WALL = 1_800_000_000
BASE = 1_700_000_000
IDS = tuple(BASE + 100 * number for number in range(5))
NEWEST = IDS[-1]
T = CleanTimelineEventType
ADDED = f"Clean rows {VACUUM[:6]}: " + "{} added, {} filled in, {} now"
UNREADABLE = f"Clean rows {VACUUM[:6]}: file not readable, not written"


class RowsRobot(MapRobot):
    """A robot whose timelines can be told, and whose history is off until asked."""

    def __init__(self) -> None:
        super().__init__()
        self.timelines: dict[int, CleanTimeline] = {}

    async def timeline(self, begin: int) -> CleanTimeline:
        return await self._answer(
            "timeline",
            f"timeline {begin}",
            self.timelines.get(begin, CleanTimeline(begin, [])),
        )


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def options() -> dict[str, Any]:
    return {}


@pytest.fixture
async def setup(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    options: dict[str, Any],
    hass_storage: dict[str, Any],
):
    """A vacuum with five finished cleans, whose timelines are not asked."""
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    robot = RowsRobot()
    robot.ids = list(IDS[:1])
    result = Setup(hass, clock, entry, core, robot)
    await result.start()
    assert records(await result.poll()) == [f"record {IDS[0]}"]
    await news(result, *IDS[1:])
    yield result
    if robot.gate is not None:
        robot.gate.set()
    await result.manager.async_stop()


def rows(setup: Setup) -> Any:
    return setup.manager.clean_rows


def stored(hass_storage: dict[str, Any]) -> list[int]:
    return [json.loads(row)[0] for row in hass_storage[KEY]["data"]["rows"]]


async def sync(setup: Setup) -> None:
    setup.manager._request_rows_sync()
    await setup.settle()


async def test_the_final_records_each_get_a_row(setup: Setup) -> None:
    assert rows(setup).count == 5
    for record_id in IDS:
        row = rows(setup).get(record_id)
        assert row is not None
        assert row.begin == record_id
        # Nothing was read of their timelines, maps or layers.
        assert (row.rooms, row.obstacles, row.map_rooms) == (None, None, None)


async def test_a_change_is_logged_and_no_change_is_not(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, NEWEST + 100)

    assert ADDED.format(1, 0, 6) in caplog.messages
    caplog.clear()
    await sync(setup)
    await sync(setup)

    assert not [m for m in caplog.messages if m.startswith("Clean rows")]


async def test_a_timeline_that_arrives_later_fills_in_the_rooms(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    robot = setup.robot
    assert isinstance(robot, RowsRobot)
    robot.timelines[NEWEST] = CleanTimeline(
        NEWEST,
        [
            step(T.segment_clean_start, NEWEST + 5, {2: 16}),
            step(T.segment_clean_end, NEWEST + 65, {2: 16}),
            step(T.task_end, NEWEST + 100, {}),
        ],
    )
    robot.supports_history = True
    caplog.clear()

    for _ in range(6):
        await setup.poll()

    row = rows(setup).get(NEWEST)
    assert row is not None
    assert row.rooms == (RoomRun(16, 60, 1, 1, 0),)
    assert row.emptyings == 0
    assert ADDED.format(0, 1, 5) in caplog.messages
    assert rows(setup).count == 5


def obstacles() -> MapObstacles:
    return MapObstacles(
        100,
        100,
        (
            MapObstacle("RAW", "u" * 8, "u" * 8, 49, 86, 0.25, 0.5),
            MapObstacle(None, None, "abcdef", None, None, 0.75, 0.125),
        ),
    )


async def test_a_map_kept_later_fills_in_the_obstacles_and_then_the_rooms(
    setup: Setup,
) -> None:
    assert await maps(setup).async_add(NEWEST, PNG, obstacles(), WALL)
    await setup.settle()

    row = rows(setup).get(NEWEST)
    assert row is not None
    assert row.obstacles == {49: 1, -1: 1}
    assert row.map_rooms is None

    # The next core updates fetch the maps the other records lack and back-read
    # the layers of the one kept without them.
    requests: list[str] = []
    for _ in range(6):
        requests += await setup.poll()
    assert f"layers {NEWEST}" in requests

    row = rows(setup).get(NEWEST)
    assert row is not None
    layers = read_layers(LAYERS)
    assert layers is not None
    assert row.map_rooms == room_cells(layers)
    assert row.map_rooms
    assert row.obstacles == {49: 1, -1: 1}


async def test_a_row_of_a_patrol_gains_nothing_from_its_map(setup: Setup) -> None:
    """Also beside the pins and the layers that an older version kept of it."""
    manager = setup.manager
    records = manager.history._cache.records
    records[NEWEST] = replace(records[NEWEST], raw_clean_type=5)
    await sync(setup)
    before = rows(setup).get(NEWEST)
    assert before is not None
    assert before.clean_type == 5

    assert await maps(setup).async_add(NEWEST, PNG, obstacles(), WALL)
    assert await manager.layers.async_write(NEWEST, LAYERS)
    await sync(setup)

    assert rows(setup).get(NEWEST) == before
    assert (before.obstacles, before.map_rooms) == (None, None)
    # The clean beside it has both.
    assert await maps(setup).async_add(IDS[0], PNG, obstacles(), WALL)
    assert await manager.layers.async_write(IDS[0], LAYERS)
    await sync(setup)
    row = rows(setup).get(IDS[0])
    assert row is not None
    assert row.obstacles
    assert row.map_rooms


async def test_a_record_that_is_not_final_has_no_row(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    newest = NEWEST + 100
    monkeypatch.setattr(
        setup.manager.history, "is_final", lambda record_id: record_id != newest
    )
    await news(setup, newest)
    await sync(setup)

    assert rows(setup).get(newest) is None
    assert rows(setup).count == 5

    monkeypatch.undo()
    await sync(setup)

    assert rows(setup).get(newest) is not None


async def test_a_record_that_leaves_the_history_keeps_its_row(
    setup: Setup,
) -> None:
    history = setup.manager.history
    history.retention = 3
    history._cache.prune()
    history.async_notify_change()
    await setup.settle()

    assert history.get(IDS[0]) is None
    assert rows(setup).get(IDS[0]) is not None
    assert rows(setup).count == 5


def forget_row(setup: Setup, record_id: int) -> None:
    """The record waits for its second read and has no row yet."""
    history = setup.manager.history
    history._cache.reread.add(record_id)
    # As when the record was added: the history's listeners saw it.
    history._notify_if_changed()
    rows(setup)._rows.pop(record_id)


async def test_an_equal_second_read_turns_a_record_final_and_gives_its_row(
    setup: Setup,
) -> None:
    history = setup.manager.history
    forget_row(setup, NEWEST)
    assert not history.is_final(NEWEST)
    record = history.get(NEWEST)
    assert record is not None

    history._replace(NEWEST, replace(record))
    await setup.settle()

    assert history.is_final(NEWEST)
    assert rows(setup).get(NEWEST) is not None


async def test_a_second_read_dropped_as_unlisted_turns_a_record_final(
    setup: Setup,
) -> None:
    history = setup.manager.history
    forget_row(setup, NEWEST)
    assert not history.is_final(NEWEST)
    assert isinstance(setup.robot, RowsRobot)
    setup.robot.ids.remove(NEWEST)
    # No map is fetched by this update: a kept map would tell the rows itself.
    setup.robot.supports_past_maps = False

    assert await setup.poll() == []

    assert history.is_final(NEWEST)
    assert rows(setup).get(NEWEST) is not None


async def test_a_sync_that_cannot_start_is_logged_and_the_next_request_runs(
    setup: Setup,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager = setup.manager
    create = manager.entry.async_create_background_task

    def fail(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("no tasks")

    monkeypatch.setattr(manager.entry, "async_create_background_task", fail)
    manager._request_rows_sync()

    assert not manager._rows_running
    assert f"Clean rows {VACUUM[:6]}: sync not started: RuntimeError" in caplog.messages
    monkeypatch.setattr(manager.entry, "async_create_background_task", create)
    forget_row(setup, NEWEST)
    manager.history._cache.reread.discard(NEWEST)
    await sync(setup)
    assert rows(setup).get(NEWEST) is not None


@pytest.mark.parametrize("options", [{CONF_KEEP_PAST_MAPS: False}])
async def test_the_rows_are_kept_with_the_maps_off(setup: Setup) -> None:
    assert rows(setup).count == 5


async def test_a_file_with_no_rows_is_rebuilt_from_the_history(
    setup: Setup, hass_storage: dict[str, Any]
) -> None:
    await setup.manager.clean_rows.async_flush()
    hass_storage.pop(KEY, None)

    await setup.reload()
    await sync(setup)

    assert rows(setup).count == 5
    await setup.manager.clean_rows.async_flush()
    assert sorted(stored(hass_storage)) == sorted(IDS)


@pytest.fixture
def gated(setup: Setup, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """The read of a layer file waits for the gate: a sync that is in flight."""
    gate = asyncio.Event()
    state = SimpleNamespace(gate=gate, reads=[], syncs=0)
    manager = setup.manager

    async def read(record_id: int) -> None:
        state.reads.append(record_id)
        await gate.wait()

    original = manager._async_sync_rows

    async def counted() -> None:
        state.syncs += 1
        await original()

    monkeypatch.setattr(manager.layers, "async_read", read)
    monkeypatch.setattr(manager, "_async_sync_rows", counted)
    return state


async def test_the_avoided_obstacles_reach_a_row_while_its_record_is_held(
    setup: Setup, hass_storage: dict[str, Any]
) -> None:
    await setup.manager.async_stop()
    # As a version before 0.20.0 left it: rows of 19 values, one of a clean that
    # is in the history no more.
    data = hass_storage[KEY]["data"]
    old = [json.loads(row)[:-1] for row in data["rows"]]
    gone = [IDS[0] - 100, *old[0][1:]]
    data["rows"] = [json.dumps(row) for row in (gone, *old)]
    for item in hass_storage[history_store_key(DUID)]["data"]["records"]:
        record = item["record"]
        record["avoid_count"] = {IDS[0]: 0, NEWEST: 4}.get(record["begin"])

    await setup.start()

    counts = {i: rows(setup).get(i).avoid_count for i in (gone[0], *IDS)}
    assert counts == {
        gone[0]: None,
        **dict.fromkeys(IDS),
        IDS[0]: 0,
        NEWEST: 4,
    }


async def test_requests_while_a_sync_runs_make_one_more_sync(
    setup: Setup, gated: SimpleNamespace
) -> None:
    manager = setup.manager
    assert await manager.layers.async_write(IDS[2], LAYERS)

    manager._request_rows_sync()
    await asyncio.sleep(0)
    assert gated.reads == [IDS[2]]
    assert manager._rows_running
    for _ in range(3):
        manager._request_rows_sync()
    gated.gate.set()
    await setup.settle()

    # The one that ran, and one more for the three requests.
    assert gated.syncs == 2
    assert not manager._rows_running
    assert manager._rows_task is None
    # The layer file was read once, in the first of them.
    assert gated.reads == [IDS[2]]
    await sync(setup)
    assert gated.syncs == 3


async def test_a_stop_during_a_sync_cancels_it_and_writes_the_rows(
    setup: Setup, gated: SimpleNamespace, hass_storage: dict[str, Any]
) -> None:
    manager = setup.manager
    assert await manager.layers.async_write(IDS[2], LAYERS)
    assert KEY not in hass_storage  # the delayed save has not run yet

    manager._request_rows_sync()
    await asyncio.sleep(0)
    task = manager._rows_task
    assert task is not None
    assert not task.done()
    await manager.async_stop()

    assert task.cancelled()
    assert manager._rows_task is None
    assert sorted(stored(hass_storage)) == sorted(IDS)
    manager._request_rows_sync()  # a stopped manager starts nothing
    assert manager._rows_task is None


async def test_nothing_is_sent_to_the_robot(setup: Setup) -> None:
    robot = setup.robot
    before = list(robot.requests)
    assert await maps(setup).async_add(NEWEST, PNG, obstacles(), WALL)
    assert await setup.manager.layers.async_write(IDS[1], LAYERS)

    await sync(setup)

    assert robot.requests == before
    assert robot.sent == []
    row = rows(setup).get(IDS[1])
    assert row is not None
    assert row.map_rooms


@pytest.fixture
def unreadable(hass_storage: dict[str, Any]) -> None:
    hass_storage[KEY] = {"version": 2, "key": KEY, "data": {"rows": []}}


async def test_a_file_of_another_version_is_left_and_said_once(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    unreadable: None,
) -> None:
    before = dict(hass_storage[KEY])
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    robot = RowsRobot()
    robot.ids = list(IDS[:2])
    result = Setup(hass, clock, entry, core, robot)
    await result.start()
    for _ in range(2):
        await result.poll()
    await sync(result)
    await result.manager.async_stop()

    assert rows(result).count == 0
    assert hass_storage[KEY] == before
    assert caplog.messages.count(UNREADABLE) == 1
    assert not any("Clean rows" in m and "added" in m for m in caplog.messages)
    assert vacuum_hash(DUID) == VACUUM


async def test_a_failing_final_listener_is_logged_and_the_others_are_told(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    history = setup.manager.history
    told: list[int] = []

    def fail() -> None:
        raise RuntimeError("broken")

    remove = history.add_final_listener(fail)
    remove()
    remove()  # harmless twice
    history.add_final_listener(fail)
    history.add_final_listener(lambda: told.append(1))
    forget_row(setup, NEWEST)

    assert told == [1]
    assert "A clean history final listener failed" in caplog.text


async def test_updates_that_change_no_finality_tell_no_final_listener(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    history = setup.manager.history
    told: list[int] = []
    syncs: list[int] = []
    original = setup.manager._request_rows_sync

    def counted() -> None:
        syncs.append(1)
        original()

    monkeypatch.setattr(history, "_final_listeners", [lambda: told.append(1), counted])
    # A map fetched by an update would reach the rows by the change listeners.
    setup.robot.supports_past_maps = False

    await setup.poll()
    await setup.poll()
    history._notify_if_changed()

    assert (told, syncs) == ([], [])


def first_backfill(setup: Setup) -> None:
    """As before the first sync of a vacuum: no row yet."""
    rows(setup)._rows.clear()


async def test_a_record_dropped_while_a_layer_file_is_read_still_gets_its_row(
    setup: Setup, gated: SimpleNamespace
) -> None:
    manager = setup.manager
    assert await manager.layers.async_write(IDS[2], LAYERS)
    await setup.settle()
    first_backfill(setup)

    manager._request_rows_sync()
    await asyncio.sleep(0)
    assert gated.reads == [IDS[2]]
    history = manager.history
    history.retention = 2
    history._cache.prune()
    assert history.get(IDS[0]) is None
    gated.gate.set()
    await setup.settle()

    assert rows(setup).count == 5
    assert rows(setup).get(IDS[0]) is not None


async def test_the_cells_of_a_layer_file_reach_a_row_whose_record_left(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager = setup.manager
    assert await manager.layers.async_write(IDS[0], LAYERS)
    await setup.settle()
    first_backfill(setup)
    manager._rows_layers_done.clear()
    gate = asyncio.Event()
    read = manager.layers.async_read

    async def gated_read(record_id: int) -> Any:
        await gate.wait()
        return await read(record_id)

    monkeypatch.setattr(manager.layers, "async_read", gated_read)
    manager._request_rows_sync()
    await asyncio.sleep(0)
    history = manager.history
    history.retention = 2
    history._cache.prune()
    gate.set()
    await setup.settle()

    row = rows(setup).get(IDS[0])
    assert row is not None
    assert row.begin == IDS[0]
    layers = read_layers(LAYERS)
    assert layers is not None
    assert row.map_rooms == room_cells(layers)


async def test_a_record_whose_row_fails_is_skipped_and_the_others_go_on(
    setup: Setup,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager = setup.manager
    assert await manager.layers.async_write(IDS[1], LAYERS)
    assert await manager.layers.async_write(IDS[3], LAYERS)
    await setup.settle()
    first_backfill(setup)
    manager._rows_layers_done.clear()
    get = manager.past_maps.get

    def broken_map(record_id: int) -> Any:
        if record_id == NEWEST:
            raise RuntimeError("SECRET-TOKEN-1f9d")
        return get(record_id)

    read = manager.layers.async_read

    async def broken_read(record_id: int) -> Any:
        if record_id == IDS[3]:
            raise OSError("SECRET-TOKEN-1f9d")
        return await read(record_id)

    monkeypatch.setattr(manager.past_maps, "get", broken_map)
    monkeypatch.setattr(manager.layers, "async_read", broken_read)
    caplog.clear()
    await sync(setup)

    assert rows(setup).get(NEWEST) is None
    assert rows(setup).count == 4
    row = rows(setup).get(IDS[1])
    assert row is not None
    assert row.map_rooms
    assert (
        f"Clean rows {VACUUM[:6]}: 2 records skipped: OSError, RuntimeError"
        in caplog.messages
    )
    assert "SECRET-TOKEN-1f9d" not in caplog.text


SKIPPED_ONE = f"Clean rows {VACUUM[:6]}: 1 record skipped: RuntimeError"


async def test_skipped_records_are_said_when_they_change(
    setup: Setup,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager = setup.manager
    get = manager.past_maps.get
    broken = {NEWEST}

    def broken_map(record_id: int) -> Any:
        if record_id in broken:
            raise RuntimeError("broken")
        return get(record_id)

    monkeypatch.setattr(manager.past_maps, "get", broken_map)
    caplog.clear()
    await sync(setup)
    await sync(setup)
    assert caplog.messages.count(SKIPPED_ONE) == 1

    # None skipped, then the same one again: a change each time.
    broken.clear()
    await sync(setup)
    broken.add(NEWEST)
    await sync(setup)
    assert caplog.messages.count(SKIPPED_ONE) == 2

    broken.add(IDS[0])
    await sync(setup)
    assert f"Clean rows {VACUUM[:6]}: 2 records skipped: RuntimeError" in (
        caplog.messages
    )


async def test_a_failing_store_stops_the_sync_quietly(
    setup: Setup,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager = setup.manager

    def broken(rows: Any) -> Any:
        raise RuntimeError("SECRET-TOKEN-1f9d")

    monkeypatch.setattr(manager.clean_rows, "upsert", broken)
    caplog.clear()
    await sync(setup)

    assert f"Clean rows {VACUUM[:6]}: sync stopped: RuntimeError" in caplog.messages
    assert "SECRET-TOKEN-1f9d" not in caplog.text
    assert not manager._rows_running
    assert manager._rows_task is None


async def test_the_cells_come_once_a_row_that_failed_is_built(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager = setup.manager
    assert await manager.layers.async_write(IDS[1], LAYERS)
    await setup.settle()
    first_backfill(setup)
    manager._rows_layers_done.clear()
    get = manager.past_maps.get

    def broken_map(record_id: int) -> Any:
        if record_id == IDS[1]:
            raise RuntimeError("broken")
        return get(record_id)

    with monkeypatch.context() as patched:
        patched.setattr(manager.past_maps, "get", broken_map)
        await sync(setup)
    assert rows(setup).get(IDS[1]) is None

    await sync(setup)

    row = rows(setup).get(IDS[1])
    assert row is not None
    assert row.map_rooms


async def test_a_history_that_cannot_be_listed_stops_the_sync_and_is_logged(
    setup: Setup,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    first_backfill(setup)

    def broken() -> Any:
        raise RuntimeError("SECRET-TOKEN-1f9d")

    monkeypatch.setattr(setup.manager.history, "entries", broken)
    await sync(setup)

    assert rows(setup).count == 0
    assert f"Clean rows {VACUUM[:6]}: sync stopped: RuntimeError" in caplog.messages
    assert "SECRET-TOKEN-1f9d" not in caplog.text


async def test_a_listed_record_the_history_does_not_give_has_no_row(
    setup: Setup, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    history = setup.manager.history
    get = history.get
    first_backfill(setup)
    monkeypatch.setattr(
        history,
        "get",
        lambda record_id: None if record_id == NEWEST else get(record_id),
    )

    await sync(setup)

    assert rows(setup).get(NEWEST) is None
    assert rows(setup).count == 4
    # Not a failure: nothing is said of it.
    assert "skipped" not in caplog.text


@pytest.fixture
def told(setup: Setup) -> list[int]:
    """What a listener of the rows was told: how many of them have cells then."""
    calls: list[int] = []
    kept = rows(setup)
    kept.add_listener(
        lambda: calls.append(sum(row.map_rooms is not None for row in kept.rows()))
    )
    return calls


async def test_a_sync_tells_the_listeners_once_and_only_of_a_change(
    setup: Setup, told: list[int]
) -> None:
    await sync(setup)
    assert told == []
    for record_id in IDS:
        assert await setup.manager.layers.async_write(record_id, LAYERS)
    first_backfill(setup)

    await sync(setup)

    # Not once per layer file, and after the last of them.
    assert told == [5]
    assert await maps(setup).async_add(NEWEST, PNG, obstacles(), WALL)
    await setup.settle()
    assert told == [5, 5]


async def test_a_layer_file_that_comes_later_reaches_the_listeners(
    setup: Setup, told: list[int]
) -> None:
    assert await setup.manager.layers.async_write(NEWEST, LAYERS)
    await sync(setup)
    assert told == [1]


async def test_a_record_that_turns_final_quietly_reaches_the_listeners(
    setup: Setup, told: list[int]
) -> None:
    history = setup.manager.history
    forget_row(setup, NEWEST)
    await setup.settle()
    assert told == []
    record = history.get(NEWEST)
    assert record is not None

    history._replace(NEWEST, replace(record))
    await setup.settle()

    assert told == [0]


async def test_a_sync_that_stops_half_way_tells_what_it_changed(
    setup: Setup, told: list[int], monkeypatch: pytest.MonkeyPatch
) -> None:
    kept = rows(setup)
    assert await setup.manager.layers.async_write(NEWEST, LAYERS)
    first_backfill(setup)
    upsert, calls = kept.upsert, []

    def second_fails(found: Any) -> Any:
        calls.append(found)
        if len(calls) > 1:
            raise RuntimeError
        return upsert(found)

    monkeypatch.setattr(kept, "upsert", second_fails)
    await sync(setup)

    assert (len(calls), told, kept.count) == (2, [0], 5)


async def test_a_listener_that_fails_is_logged_and_the_others_are_told(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    kept, calls = rows(setup), []

    def broken() -> None:
        raise RuntimeError("SECRET-TOKEN-1f9d")

    remove = kept.add_listener(broken)
    kept.add_listener(lambda: calls.append(1))
    kept.notify()
    assert calls == [1]
    line = f"Clean rows {VACUUM[:6]}: a listener failed: RuntimeError"
    assert caplog.messages.count(line) == 1
    assert "SECRET-TOKEN-1f9d" not in caplog.text

    remove()
    remove()  # More than once does nothing.
    kept.notify()
    assert calls == [1, 1]
    assert caplog.messages.count(line) == 1
