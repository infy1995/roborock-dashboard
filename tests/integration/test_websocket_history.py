"""The websocket commands that serve the clean history."""

import asyncio
import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.components.websocket_api.const import DOMAIN as WS
from homeassistant.const import EVENT_STATE_CHANGED
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import async_capture_events
from roborock import RoborockStateCode
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard import history as history_module
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.activity import RECORD_BEGIN_SKEW_SECONDS
from custom_components.roborock_dashboard.const import DOMAIN, ROBOROCK_DOMAIN
from custom_components.roborock_dashboard.history_file import history_store_key
from tests.entity_helpers import coordinator, entity_id, manager_of, setup_ours
from tests.integration.test_websocket import _register_core_vacuum, _setup
from tests.json_helpers import as_json
from tests.live_helpers import ACTIVE, IDLE, FakeStatus, make_properties_api
from tests.timeline_helpers import BASE, event, page

PACKAGE = "custom_components.roborock_dashboard"
DUID = "SECRETDUID1234"
SUMMARY_KEYS = {
    "record_id",
    "begin",
    "end",
    "duration_s",
    "area_m2",
    "cleaned_area_m2",
    "clean_times",
    "start_type",
    "clean_type",
    "finish_reason",
    "error",
    "raw_start_type",
    "raw_clean_type",
    "raw_finish_reason",
}
DETAIL_KEYS = SUMMARY_KEYS | {
    "result",
    "patrol",
    "complete",
    "dust_collection_status",
    "dust_count_supported",
    "avoid_count",
    "wash_count",
    "map_flag",
    "manual_replenish",
    "dirty_replenish",
    "task_id",
    "extra_time",
    "sub_source",
    "wash_time",
    "clean_mop",
    "has_omission",
    "is_replenish",
    "area_ids",
    "raw_start_type",
    "raw_clean_type",
    "raw_finish_reason",
    "timeline_status",
    "events",
    "rooms",
    "map_entity",
    "past_map",
}
DOCKING = {**IDLE, "state": RoborockStateCode.emptying_the_bin}


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    fake = SimpleNamespace(now=5000.0)
    fake.monotonic = lambda: fake.now
    monkeypatch.setattr(history_module, "time", fake)
    monkeypatch.setattr(manager_module, "time", fake)
    return fake


class Robot:
    """The vacuum behind core's command channel."""

    def __init__(self) -> None:
        self.records: list[int] = []
        self.failing = False
        self.gate: asyncio.Event | None = None
        self.timeline_gate: asyncio.Event | None = None
        self.timeline: dict[str, Any] = {}
        # The begin a record reports, if not the requested id.
        self.begins: dict[int, int] = {}
        # The duration a record reports, if not 540.
        self.durations: dict[int, int] = {}
        # The complete flag of a record, if not 1.
        self.flags: dict[int, int | None] = {}
        # The clean type of a record, if not 1; None: not reported.
        self.types: dict[int, int | None] = {}
        # The mop washes a record reports, if it reports them.
        self.washes: dict[int, int] = {}
        # The map flag a record reports, if it reports one.
        self.map_flags: dict[int, int] = {}
        # The begins whose past timeline was asked, in order.
        self.details: list[int] = []
        # The number of steps of a past timeline, if it has any.
        self.steps: dict[int, int] = {}
        self.detail_gate: asyncio.Event | None = None
        self.detail_failing = False

    async def send(self, command: str, params: Any) -> Any:
        if command == "get_clean_detail":
            begin = params["begin"]
            self.details.append(begin)
            if self.detail_gate is not None:
                await self.detail_gate.wait()
            if self.detail_failing:
                raise RoborockException("SECRET-TOKEN-1f9d")
            if (count := self.steps.get(begin)) is None:
                return {}  # a past clean without steps
            return page(0, count, begin=begin) | {"duid": DUID}
        if command != "get_clean_record":
            if self.timeline_gate is not None:
                await self.timeline_gate.wait()
            # The robot answers with nothing once all events were sent.
            return self.timeline if params["from"] == 0 else {}
        self.records.append(params[0])
        if self.gate is not None:
            await self.gate.wait()
        if self.failing:
            raise RoborockException("SECRET-TOKEN-1f9d")
        begin = self.begins.get(params[0], params[0])
        washes = (
            {"wash_count": self.washes[params[0]]} if params[0] in self.washes else {}
        )
        flag = (
            {"map_flag": self.map_flags[params[0]]}
            if params[0] in self.map_flags
            else {}
        )
        return [
            washes
            | flag
            | {
                "begin": begin,
                "end": begin + 600,
                "duration": self.durations.get(params[0], 540),
                "area": 12_340_000,
                "cleaned_area": 20_000_000,
                "clean_times": 2,
                "start_type": 2,
                "clean_type": self.types.get(params[0], 1),
                "finish_reason": 56,
                "complete": self.flags.get(params[0], 1),
                "error": 0,
                "area_ids": [16, 17],
                "duid": DUID,
            }
        ]


def home(
    maps: dict[int, dict[int, str]],
    current: int = 0,
    names: dict[int, str] | None = None,
) -> SimpleNamespace:
    """Core's home trait with the rooms and names of the cached maps."""
    info = {
        flag: SimpleNamespace(
            name=(names or {}).get(flag),
            rooms=[
                SimpleNamespace(segment_id=segment, raw_name=name)
                for segment, name in rooms.items()
            ],
        )
        for flag, rooms in maps.items()
    }
    return SimpleNamespace(home_map_info=info, current_map_data=info.get(current))


class Vacuum:
    """One set-up vacuum, a websocket client and the robot's answers."""

    def __init__(
        self,
        hass: HomeAssistant,
        client: Any,
        manager: Any,
        robot: Robot,
        entity: str,
    ) -> None:
        self.hass = hass
        self.client = client
        self.manager = manager
        self.robot = robot
        self.entity = entity

    def list(self, *record_ids: int) -> None:
        self.manager.coordinator.properties_api.clean_summary.records = list(record_ids)

    async def poll(self, **values: Any) -> None:
        self.manager.coordinator.poll(**values)
        await self.hass.async_block_till_done(wait_background_tasks=True)

    async def send(self, command: str, **data: Any) -> dict[str, Any]:
        data.setdefault("entity_id", self.entity)
        await self.client.send_json_auto_id(
            {"type": f"roborock_dashboard/{command}", **data}
        )
        return await self.client.receive_json()

    async def history(self, **data: Any) -> dict[str, Any]:
        message = await self.send("history", **data)
        assert message["success"], message
        return message["result"]

    async def error(self, record_id: int) -> str:
        message = await self.send("record", record_id=record_id)
        assert not message["success"], message
        return message["error"]["code"]


@pytest.fixture
async def vacuum(hass: HomeAssistant, make_roborock_entry, hass_ws_client) -> Vacuum:
    _, entry, (core_vacuum,) = await _setup(hass, make_roborock_entry, DUID)
    manager = manager_of(entry, DUID)
    robot = Robot()
    manager.coordinator.properties_api.command.send.side_effect = robot.send
    return Vacuum(hass, await hass_ws_client(hass), manager, robot, core_vacuum)


def records_only(vacuum: Vacuum) -> None:
    """A robot without either timeline feature: every request is for a record."""
    features = vacuum.manager.coordinator.properties_api.device_features
    features.is_clean_time_line_supported = False


def ids(count: int) -> list[int]:
    return [BASE + number * 1000 for number in range(1, count + 1)]


async def test_history_is_empty_and_incomplete_before_a_list_is_seen(
    vacuum: Vacuum,
) -> None:
    assert await vacuum.history() == {
        "records": [],
        "total": 0,
        "complete": False,
        "patrols": {"records": [], "total": 0},
    }
    assert vacuum.robot.records == []


async def test_history_lists_summaries_newest_first_with_limit(
    vacuum: Vacuum,
) -> None:
    first, second, third = ids(3)
    records_only(vacuum)
    # The order is that of the begins, not of the ids.
    vacuum.robot.begins = {first: third + 500}
    vacuum.list(first, second, third)
    await vacuum.poll()
    partial = await vacuum.history()
    assert (partial["total"], partial["complete"]) == (1, False)
    await vacuum.poll()
    await vacuum.poll()
    requests = list(vacuum.robot.records)

    result = await vacuum.history()
    assert [r["record_id"] for r in result["records"]] == [first, third, second]
    assert (result["total"], result["complete"]) == (3, True)
    assert result["records"][1] == {
        "record_id": third,
        "begin": "2023-11-14T23:03:20+00:00",
        "end": "2023-11-14T23:13:20+00:00",
        "duration_s": 540,
        "area_m2": 12.3,
        "cleaned_area_m2": 20.0,
        "clean_times": 2,
        "start_type": "app",
        "clean_type": "all_zone",
        "finish_reason": "finished_cleaning_4",
        "error": 0,
        "raw_start_type": 2,
        "raw_clean_type": 1,
        "raw_finish_reason": 56,
        "result": "completed",
        "patrol": False,
    }
    limited = await vacuum.history(limit=2)
    assert [r["record_id"] for r in limited["records"]] == [first, third]
    assert limited["total"] == 3
    assert vacuum.robot.records == requests  # reading sends nothing


async def test_history_is_incomplete_while_a_patrol_is_not_read(
    vacuum: Vacuum,
) -> None:
    records_only(vacuum)
    patrol, *cleans = ids(3)
    vacuum.robot.types = {patrol: 5}
    vacuum.list(patrol, *cleans)
    # The newest are read first: the patrol is the last of them.
    for _ in cleans:
        await vacuum.poll()

    partial = await vacuum.history()
    assert (partial["total"], partial["patrols"]["total"]) == (2, 0)
    assert partial["complete"] is False
    await vacuum.poll()

    result = await vacuum.history()
    assert (result["total"], result["patrols"]["total"]) == (2, 1)
    assert result["complete"] is True


async def test_patrols_are_a_list_of_their_own(vacuum: Vacuum) -> None:
    records_only(vacuum)
    cleans, patrols = ids(28)[:3], ids(28)[3:]
    # Quick mapping and a type that was not told are no patrols.
    vacuum.robot.types = dict(zip(cleans, (1, 4, None), strict=True))
    vacuum.robot.types |= {
        record_id: (5, 6, 10)[number % 3] for number, record_id in enumerate(patrols)
    }
    # The order is that of the begins, not of the ids.
    vacuum.robot.begins = {patrols[0]: patrols[-1] + 500}
    vacuum.list(*cleans, *patrols)
    for _ in range(28):
        await vacuum.poll()

    result = await vacuum.history(limit=20)

    # All of the 20 newest records are patrols: the cleans are still told.
    assert [r["record_id"] for r in result["records"]] == cleans[::-1]
    assert (result["total"], result["complete"]) == (3, True)
    assert result["patrols"]["total"] == 25
    assert [r["record_id"] for r in result["patrols"]["records"]] == [
        patrols[0],
        *patrols[:5:-1],
    ]
    assert {r["patrol"] for r in result["records"]} == {False}
    assert {r["patrol"] for r in result["patrols"]["records"]} == {True}
    assert {r["raw_clean_type"] for r in result["patrols"]["records"]} == {5, 6, 10}
    opened = await vacuum.send("record", record_id=patrols[0], fetch=False)
    assert opened["result"]["patrol"] is True


async def test_retention_is_shared(vacuum: Vacuum) -> None:
    records_only(vacuum)
    vacuum.manager.history.retention = 10
    listed = ids(12)
    # Of the 10 newest 6 are patrols; one more is older.
    patrols = [listed[number] for number in (0, 2, 4, 5, 8, 10, 11)]
    vacuum.robot.types = dict.fromkeys(patrols, 5)
    vacuum.list(*listed)
    for _ in range(12):
        await vacuum.poll()

    result = await vacuum.history()

    assert (result["total"], result["patrols"]["total"]) == (4, 6)
    kept = [*result["records"], *result["patrols"]["records"]]
    assert sorted(r["record_id"] for r in kept) == listed[2:]


async def test_history_default_limit_is_50(vacuum: Vacuum) -> None:
    records_only(vacuum)
    vacuum.manager.history.retention = 100
    vacuum.list(*ids(51))
    for _ in range(51):
        await vacuum.poll()
    result = await vacuum.history()
    assert (len(result["records"]), result["total"]) == (50, 51)
    assert len((await vacuum.history(limit=1000))["records"]) == 51


async def test_history_matches_the_clean_finished_attributes(
    hass: HomeAssistant, vacuum: Vacuum
) -> None:
    first, second = ids(2)
    vacuum.list(first)
    await vacuum.poll()
    vacuum.list(first, second)
    await vacuum.poll()
    state = hass.states.get(entity_id(hass, "event", DUID, "clean_finished"))
    summary = (await vacuum.history())["records"][0]
    expected = {key: state.attributes[key] for key in SUMMARY_KEYS}
    assert summary == expected | {
        "result": state.attributes["event_type"],
        "patrol": False,
    }


@pytest.mark.parametrize(
    ("flag", "outcome"),
    [(1, "completed"), (0, "interrupted"), (None, "interrupted")],
)
async def test_each_clean_in_the_history_has_a_result(
    hass: HomeAssistant, vacuum: Vacuum, flag: int | None, outcome: str
) -> None:
    first, second = ids(2)
    vacuum.robot.flags = {second: flag}
    vacuum.list(first)
    await vacuum.poll()
    vacuum.list(first, second)
    await vacuum.poll()
    history = await vacuum.history()
    assert [r["result"] for r in history["records"]] == [outcome, "completed"]
    assert history["complete"] is True  # the first fill, not a clean
    state = hass.states.get(entity_id(hass, "event", DUID, "clean_finished"))
    assert state.attributes["event_type"] == outcome
    record = await vacuum.send("record", record_id=second)
    assert record["result"]["result"] == outcome


async def test_a_fill_with_a_given_up_record_is_complete(
    vacuum: Vacuum, clock: SimpleNamespace
) -> None:
    vacuum.list(BASE)
    vacuum.robot.failing = True
    for _ in range(3):
        await vacuum.poll()
        clock.now += 1800
        assert (await vacuum.history())["complete"] is False
    await vacuum.poll()
    assert (await vacuum.history())["complete"] is True


async def test_a_new_clean_not_yet_read_leaves_the_history_complete(
    vacuum: Vacuum,
) -> None:
    first, second = ids(2)
    vacuum.list(first)
    await vacuum.poll()
    vacuum.list(first, second)
    assert (await vacuum.history())["complete"] is True


@pytest.mark.parametrize("limit", [0, 1001, "many"])
async def test_history_rejects_a_limit_out_of_range(vacuum: Vacuum, limit: Any) -> None:
    message = await vacuum.send("history", limit=limit)
    assert message["error"]["code"] == "invalid_format"


@pytest.mark.parametrize(
    ("command", "data"), [("history", {}), ("record", {"record_id": BASE})]
)
async def test_unknown_entity_is_not_found(
    vacuum: Vacuum, command: str, data: dict[str, Any]
) -> None:
    message = await vacuum.send(command, entity_id="vacuum.nope", **data)
    assert message["error"] == {"code": "not_found", "message": "Vacuum not found"}
    assert vacuum.robot.records == []


async def test_record_needs_an_integer_id(vacuum: Vacuum) -> None:
    for data in ({}, {"record_id": "abc"}):
        message = await vacuum.send("record", **data)
        assert message["error"]["code"] == "invalid_format"


async def test_a_cached_record_is_served_without_a_request(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum.list(BASE)
    await vacuum.poll()
    assert vacuum.robot.records == [BASE]
    # Cached records are served whatever the robot does, listed there or not.
    vacuum.list()
    vacuum.manager.coordinator.last_update_success = False
    await vacuum.poll(**ACTIVE)
    message = await vacuum.send("record", record_id=BASE)
    assert message["success"]
    assert message["result"]["record_id"] == BASE
    assert vacuum.robot.records == [BASE]
    assert f"Record {BASE} of ...1234 served from the history" in caplog.text


async def test_a_listed_record_is_fetched_once(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum.list(BASE)
    first = await vacuum.send("record", record_id=BASE)
    second = await vacuum.send("record", record_id=BASE)
    assert first["success"]
    assert second["success"]
    result = first["result"]
    assert result == second["result"]
    assert set(result) == DETAIL_KEYS
    assert result["record_id"] == BASE
    assert result["begin"] == "2023-11-14T22:13:20+00:00"
    assert result["area_m2"] == 12.3
    assert result["start_type"] == "app"
    assert result["raw_start_type"] == 2
    assert result["complete"] == 1
    assert result["area_ids"] == [16, 17]
    assert result["wash_count"] is None
    assert vacuum.robot.records == [BASE]
    assert f"Record {BASE} of ...1234 asked on demand" in caplog.text
    assert (await vacuum.history())["total"] == 1


async def test_a_record_says_whether_its_dust_value_is_a_count(
    vacuum: Vacuum, hass_storage: dict[str, Any]
) -> None:
    vacuum.list(BASE)
    first = await vacuum.send("record", record_id=BASE)
    assert first["result"]["dust_count_supported"] is False
    # Read from the features when asked, not stored with the record.
    features = vacuum.manager.coordinator.properties_api.device_features
    features.is_collect_dust_count_show_supported = True
    second = await vacuum.send("record", record_id=BASE)
    assert second["result"]["dust_count_supported"] is True
    assert vacuum.robot.records == [BASE]
    await vacuum.manager.async_stop()
    stored = json.dumps(hass_storage[history_store_key(DUID)])
    assert "dust_count_supported" not in stored


async def test_a_record_older_than_the_retention_is_returned(vacuum: Vacuum) -> None:
    vacuum.manager.history.retention = 1
    first, second = ids(2)
    vacuum.list(first, second)
    await vacuum.poll()  # the newest fills the cache
    message = await vacuum.send("record", record_id=first)
    assert message["result"]["record_id"] == first
    assert [r["record_id"] for r in (await vacuum.history())["records"]] == [second]
    assert vacuum.robot.records == [second, first]


async def test_an_unlisted_id_is_not_found_without_a_request(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum.list(BASE)
    vacuum.manager.coordinator.last_update_success = False
    message = await vacuum.send("record", record_id=BASE + 7)
    assert message["error"] == {"code": "not_found", "message": "Record not found"}
    assert vacuum.robot.records == []
    assert f"Record {BASE + 7} of ...1234 not listed by the robot" in caplog.text


async def test_a_failed_fetch_is_unavailable_and_keeps_the_retry_limit(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum.list(BASE)
    vacuum.robot.failing = True
    assert await vacuum.error(BASE) == "unavailable"
    assert await vacuum.error(BASE) == "unavailable"  # waits for the retry
    assert vacuum.robot.records == [BASE]
    assert refusal(BASE, "waiting for retry") in caplog.text
    for _ in range(3):
        clock.now += 1800
        assert await vacuum.error(BASE) == "unavailable"
    assert vacuum.robot.records == [BASE] * 4
    assert vacuum.manager.history.complete
    # Given up: an open still asks once, long before the six hours.
    clock.now += 1800
    assert await vacuum.error(BASE) == "unavailable"
    assert await vacuum.error(BASE) == "unavailable"  # waits for the retry
    assert vacuum.robot.records == [BASE] * 5
    assert f"record {BASE} was given up; asking again" in caplog.text
    # A re-read asks nothing.
    clock.now += 1800
    message = await vacuum.send("record", record_id=BASE, fetch=False)
    assert message["error"]["code"] == "unavailable"
    assert vacuum.robot.records == [BASE] * 5
    vacuum.robot.failing = False
    assert (await record(vacuum))["record_id"] == BASE
    assert vacuum.robot.records == [BASE] * 6
    assert "SECRET" not in caplog.text


def refusal(record_id: int, reason: str) -> str:
    return f"Record {record_id} of ...1234 not requested: {reason}"


async def test_no_request_while_the_clean_begin_is_unknown_or_in_the_dock_tail(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum.list(BASE)
    await vacuum.poll(**ACTIVE)  # the live timeline has no begin yet
    assert await vacuum.error(BASE) == "unavailable"
    assert refusal(BASE, "clean begin unknown") in caplog.text
    await vacuum.poll(**DOCKING)
    assert await vacuum.error(BASE) == "unavailable"
    assert refusal(BASE, "dock tail") in caplog.text
    assert vacuum.robot.records == []


async def test_websocket_record_during_clean(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    features = vacuum.manager.coordinator.properties_api.device_features
    features.is_clean_time_line_supported = True
    begin = BASE + 5000
    vacuum.robot.timeline = page(0, 1, begin=begin)
    await vacuum.poll(**ACTIVE)  # the live timeline gives the begin of the clean
    vacuum.list(BASE, begin + 10)
    result = await record(vacuum)
    assert (result["record_id"], timeline_of(result)) == (BASE, ("ready", 0))
    assert f"Record {BASE} of ...1234 asked on demand" in caplog.text
    assert (vacuum.robot.records, vacuum.robot.details) == ([BASE], [BASE])
    assert await vacuum.error(begin + 10) == "unavailable"
    assert refusal(begin + 10, "the clean in progress") in caplog.text
    assert vacuum.robot.records == [BASE]


async def test_websocket_timeline_of_an_older_record_during_clean(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    features = vacuum.manager.coordinator.properties_api.device_features
    features.is_clean_time_line_supported = True
    await cache_without_timeline(vacuum)
    vacuum.robot.timeline = page(0, 1, begin=BASE + 5000)
    # The read that brings the begin may not read the timeline itself: the
    # update finds the vacuum unavailable, and a forced read alone asks for
    # no record.
    vacuum.manager.coordinator.last_update_success = False
    await vacuum.poll(**ACTIVE)
    vacuum.manager.coordinator.last_update_success = True
    await vacuum.manager.async_refresh_live(force=True)
    assert vacuum.manager.live.timeline.begin == BASE + 5000
    assert vacuum.robot.details == []
    vacuum.robot.steps = {BASE: 3}
    assert timeline_of(await record(vacuum)) == ("ready", 3)
    assert f"Timeline of record {BASE} of ...1234 asked on demand" in caplog.text
    assert (vacuum.robot.records, vacuum.robot.details) == ([BASE], [BASE])


async def test_a_record_is_served_during_the_tail_once_the_task_ended(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    features = vacuum.manager.coordinator.properties_api.device_features
    features.is_clean_time_line_supported = True
    await vacuum.poll(**ACTIVE)
    await vacuum.poll(**DOCKING)
    vacuum.list(BASE)
    assert await vacuum.error(BASE) == "unavailable"
    assert refusal(BASE, "dock tail") in caplog.text
    assert vacuum.robot.records == []
    # The next read reports the end of the task. The update that brings it also
    # fills the history, so the client asks for another record afterwards.
    vacuum.robot.timeline = page(0, 1)
    vacuum.robot.timeline["events"].append(event(BASE + 1, 12))
    vacuum.list(BASE, BASE + 1)
    clock.now += 30
    await vacuum.poll()
    assert vacuum.robot.records == [BASE + 1]
    assert (await vacuum.send("record", record_id=BASE))["success"]
    assert vacuum.robot.records == [BASE + 1, BASE]


async def test_a_second_read_updates_the_history_and_leaves_the_event_alone(
    hass: HomeAssistant, vacuum: Vacuum, clock: SimpleNamespace
) -> None:
    features = vacuum.manager.coordinator.properties_api.device_features
    features.is_clean_time_line_supported = True
    first, second = ids(2)
    vacuum.list(first)
    await vacuum.poll()  # the first fill
    await vacuum.poll(**ACTIVE)
    vacuum.robot.timeline = page(0, 1)
    vacuum.robot.timeline["events"].append(event(BASE + 1, 12))
    vacuum.list(first, second)
    vacuum.robot.durations[second] = 100
    vacuum.robot.flags[second] = 0
    await vacuum.poll(**DOCKING)  # read early; the event fires
    target = entity_id(hass, "event", DUID, "clean_finished")
    fired = hass.states.get(target)
    assert fired.attributes["duration_s"] == 100
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)

    vacuum.robot.durations[second] = 160
    vacuum.robot.flags[second] = 1
    clock.now += 200
    await vacuum.poll(**IDLE)  # the timeline of the new clean goes first
    await vacuum.poll()
    assert vacuum.robot.records == [first, second, second]
    assert [c for c in changes if c.data["entity_id"] == target] == []
    assert hass.states.get(target) is fired
    summary = (await vacuum.history())["records"][0]
    assert (summary["duration_s"], summary["result"]) == (160, "completed")
    answer = await vacuum.send("record", record_id=second)
    assert answer["result"]["duration_s"] == 160


async def test_a_second_read_is_pushed_when_only_the_record_differs(
    vacuum: Vacuum, clock: SimpleNamespace
) -> None:
    """The card reads an open record anew with a push, whatever the summary says."""
    features = vacuum.manager.coordinator.properties_api.device_features
    features.is_clean_time_line_supported = True
    first, second = ids(2)
    vacuum.list(first)
    await vacuum.poll()  # the first fill
    await vacuum.poll(**ACTIVE)
    vacuum.robot.timeline = page(0, 1)
    vacuum.robot.timeline["events"].append(event(BASE + 1, 12))
    vacuum.list(first, second)
    vacuum.robot.washes[second] = 1
    await vacuum.poll(**DOCKING)  # read early
    await vacuum.client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_history", "entity_id": vacuum.entity}
    )
    assert (await vacuum.client.receive_json())["success"]
    initial = (await vacuum.client.receive_json())["event"]

    vacuum.robot.washes[second] = 2
    clock.now += 200
    await vacuum.poll(**IDLE)  # the timeline of the new clean: a change too
    assert (await vacuum.client.receive_json())["event"] == initial
    assert vacuum.robot.records == [first, second]
    await vacuum.poll()
    pushed = await vacuum.client.receive_json()
    assert pushed["type"] == "event"
    assert pushed["event"] == initial
    answer = await vacuum.send("record", record_id=second)
    assert answer["result"]["wash_count"] == 2
    assert vacuum.robot.records == [first, second, second]


async def test_an_old_record_asked_during_the_dock_work_is_not_read_again(
    vacuum: Vacuum, clock: SimpleNamespace
) -> None:
    features = vacuum.manager.coordinator.properties_api.device_features
    features.is_clean_time_line_supported = True
    await vacuum.poll(**ACTIVE)
    vacuum.robot.timeline = page(0, 1)
    vacuum.robot.timeline["events"].append(event(BASE + 1, 12))
    await vacuum.poll(**DOCKING)  # the task ended; nothing is listed yet
    vacuum.list(BASE)  # the first list a history sees is old news
    assert (await vacuum.send("record", record_id=BASE))["success"]
    clock.now += 1000
    await vacuum.poll(**IDLE)
    await vacuum.poll()
    assert vacuum.robot.records == [BASE]


async def test_no_request_after_a_failed_core_update(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum.list(BASE)
    vacuum.manager.coordinator.last_update_success = False
    assert await vacuum.error(BASE) == "unavailable"
    assert refusal(BASE, "last core update failed") in caplog.text
    assert vacuum.robot.records == []


async def test_no_request_beside_a_timeline_read(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum.list(BASE)
    vacuum.robot.timeline_gate = asyncio.Event()
    refresh = vacuum.hass.async_create_task(
        vacuum.manager.async_refresh_live(force=True)
    )
    await asyncio.sleep(0)
    assert await vacuum.error(BASE) == "unavailable"
    assert refusal(BASE, "timeline request in flight") in caplog.text
    assert vacuum.robot.records == []
    vacuum.robot.timeline_gate.set()
    await refresh
    await vacuum.hass.async_block_till_done(wait_background_tasks=True)
    assert vacuum.robot.records == [BASE]  # the fill, right after the read


async def test_one_request_in_flight_and_the_fill_waits_for_it(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    first, second = ids(2)
    vacuum.list(first, second)
    vacuum.robot.gate = asyncio.Event()
    await vacuum.client.send_json(
        {
            "id": 100,
            "type": "roborock_dashboard/record",
            "entity_id": vacuum.entity,
            "record_id": first,
        }
    )
    for _ in range(1000):  # until the request reached the robot
        if vacuum.robot.records:
            break
        await asyncio.sleep(0.001)
    vacuum.manager.coordinator.poll()
    await vacuum.client.send_json(
        {
            "id": 101,
            "type": "roborock_dashboard/record",
            "entity_id": vacuum.entity,
            "record_id": second,
        }
    )
    refused = await vacuum.client.receive_json()
    assert (refused["id"], refused["error"]["code"]) == (101, "unavailable")
    assert refusal(second, "record request in flight") in caplog.text
    assert vacuum.robot.records == [first]
    vacuum.robot.gate.set()
    answer = await vacuum.client.receive_json()
    assert (answer["id"], answer["success"]) == (100, True)


async def test_a_live_read_abandons_an_on_demand_request_after_30_seconds(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum.list(BASE)
    vacuum.robot.gate = asyncio.Event()
    await vacuum.client.send_json_auto_id(
        {
            "type": "roborock_dashboard/record",
            "entity_id": vacuum.entity,
            "record_id": BASE,
        }
    )
    for _ in range(1000):  # until the request reached the robot
        if vacuum.robot.records:
            break
        await asyncio.sleep(0.001)
    assert vacuum.robot.records, "the request never reached the robot"
    # A clean starts: the request goes on and the live read waits for it.
    vacuum.manager.coordinator.poll(**ACTIVE)
    await asyncio.sleep(0)
    assert "Abandoning" not in caplog.text
    clock.now += 31
    vacuum.manager.coordinator.poll(**ACTIVE)
    answer = await vacuum.client.receive_json()
    assert answer["error"]["code"] == "unavailable"
    assert (
        f"History of ...1234: the record request of {BASE} yielded to the live "
        "timeline" in caplog.messages
    )
    assert "Abandoning the record request of ...1234: timeline read" in caplog.text
    # An abandoned request is no failure: it may be asked again at once when idle.
    vacuum.robot.gate = None
    await vacuum.poll(**IDLE)
    clock.now += 1000
    await vacuum.poll()  # the tail ends and the fill reads the record
    assert vacuum.robot.records == [BASE, BASE]
    assert (await vacuum.send("record", record_id=BASE))["success"]


async def test_no_request_while_the_history_is_not_ready(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum.list(BASE)
    await vacuum.manager.history.async_stop()
    assert await vacuum.error(BASE) == "unavailable"
    assert f"record {BASE} not requested: history not ready" in caplog.text
    await vacuum.manager.async_stop()
    assert await vacuum.error(BASE) == "unavailable"
    assert refusal(BASE, "stopping") in caplog.text
    assert vacuum.robot.records == []


async def test_payloads_hold_no_device_id(hass: HomeAssistant, vacuum: Vacuum) -> None:
    vacuum.list(BASE, BASE + 10)
    vacuum.robot.steps = {BASE: 2}
    await vacuum.poll()  # caches BASE + 10, without its timeline
    vacuum.manager.coordinator.last_update_success = False
    pending = await vacuum.send("record", record_id=BASE + 10)
    assert pending["result"]["timeline_status"] == "pending"
    vacuum.manager.coordinator.last_update_success = True
    messages = [
        pending,
        await vacuum.send("record", record_id=BASE),
        await vacuum.send("history"),
        await vacuum.send("record", record_id=BASE + 1),
    ]
    assert messages[1]["result"]["events"]
    text = json.dumps(messages)
    assert DUID not in text
    assert history_store_key(DUID).removeprefix(f"{DOMAIN}.history.") not in text


async def test_history_commands_need_authentication(
    hass: HomeAssistant, vacuum: Vacuum
) -> None:
    for command in ("history", "subscribe_history", "record"):
        handler, _schema = hass.data[WS][f"roborock_dashboard/{command}"]
        assert not getattr(handler, "_ws_unauth", False)


async def test_subscribe_history_sends_initial_updates_and_respects_limit(
    vacuum: Vacuum,
) -> None:
    records_only(vacuum)
    vacuum.list(BASE + 20, BASE + 10, BASE)
    await vacuum.poll()  # fetches BASE + 20
    assert vacuum.robot.records == [BASE + 20]

    await vacuum.client.send_json_auto_id(
        {
            "type": "roborock_dashboard/subscribe_history",
            "entity_id": vacuum.entity,
            "limit": 1,
        }
    )
    first = await vacuum.client.receive_json()
    assert first["success"]
    assert first["result"] is None
    sub_id = first["id"]
    initial = await vacuum.client.receive_json()
    assert initial["id"] == sub_id
    assert initial["type"] == "event"
    assert [r["record_id"] for r in initial["event"]["records"]] == [BASE + 20]
    assert initial["event"]["total"] == 1
    assert initial["event"]["complete"] is False
    # Subscribing itself sends nothing to the robot.
    assert vacuum.robot.records == [BASE + 20]

    # Next poll fetches BASE + 10: limit=1 keeps only newest, total=2.
    await vacuum.poll()
    update = await vacuum.client.receive_json()
    assert update["id"] == sub_id
    assert [r["record_id"] for r in update["event"]["records"]] == [BASE + 20]
    assert update["event"]["total"] == 2
    assert update["event"]["complete"] is False

    # Unsubscribe ends notifications.
    await vacuum.client.send_json_auto_id(
        {"type": "unsubscribe_events", "subscription": sub_id}
    )
    assert (await vacuum.client.receive_json())["success"]
    await vacuum.poll()  # fetches BASE, no event pushed


async def test_a_first_history_that_fails_keeps_the_subscription(
    vacuum: Vacuum, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def fail(*_: Any) -> Any:
        raise RuntimeError("no history")

    with monkeypatch.context() as patch:
        patch.setattr(f"{PACKAGE}.websocket.history_payload", fail)
        await vacuum.client.send_json_auto_id(
            {
                "type": "roborock_dashboard/subscribe_history",
                "entity_id": vacuum.entity,
            }
        )
        answer = await vacuum.client.receive_json()
        assert answer["success"], answer
        # Home Assistant logs the error and tells the client.
        assert not (await vacuum.client.receive_json())["success"]
    assert "RuntimeError: no history" in caplog.text

    vacuum.manager.history._call_change_listeners()
    event = await vacuum.client.receive_json()
    assert (event["id"], event["type"]) == (answer["id"], "event")


async def test_subscribe_history_unknown_entity_is_not_found(vacuum: Vacuum) -> None:
    await vacuum.client.send_json_auto_id(
        {
            "type": "roborock_dashboard/subscribe_history",
            "entity_id": "vacuum.nope",
        }
    )
    msg = await vacuum.client.receive_json()
    assert not msg["success"]
    assert msg["error"]["code"] == "not_found"


async def test_subscribe_history_survives_a_manager_reload(
    hass: HomeAssistant, vacuum: Vacuum
) -> None:
    old = vacuum.manager
    await vacuum.client.send_json_auto_id(
        {
            "type": "roborock_dashboard/subscribe_history",
            "entity_id": vacuum.entity,
        }
    )
    sub_id = (await vacuum.client.receive_json())["id"]
    await vacuum.client.receive_json()  # initial

    assert await hass.config_entries.async_reload(vacuum.manager.entry.entry_id)
    await hass.async_block_till_done()
    new = manager_of(vacuum.manager.entry, vacuum.manager.duid)
    assert new is not old
    pushed = await vacuum.client.receive_json()
    assert pushed["id"] == sub_id
    assert pushed["event"]["total"] == 0


# --- the timeline of a record -------------------------------------------------


async def cache_without_timeline(vacuum: Vacuum, record_id: int = BASE) -> None:
    """Let the fill read the record; its timeline would take another update."""
    vacuum.list(record_id)
    await vacuum.poll()
    assert vacuum.manager.history.get(record_id) is not None
    assert vacuum.robot.details == []


async def record(vacuum: Vacuum, record_id: int = BASE, **data: Any) -> dict[str, Any]:
    message = await vacuum.send("record", record_id=record_id, **data)
    assert message["success"], message
    return message["result"]


def timeline_of(result: dict[str, Any]) -> tuple[str, int]:
    return result["timeline_status"], len(result["events"])


async def ask(vacuum: Vacuum, message_id: int, record_id: int = BASE) -> None:
    """Send a record command without waiting for its answer."""
    await vacuum.client.send_json(
        {
            "id": message_id,
            "type": "roborock_dashboard/record",
            "entity_id": vacuum.entity,
            "record_id": record_id,
        }
    )


async def requested(requests: list[int]) -> None:
    """Wait until a request reached the robot."""
    for _ in range(1000):
        if requests:
            return
        await asyncio.sleep(0.001)
    raise AssertionError("no request")


def api_of(vacuum: Vacuum) -> Any:
    return vacuum.manager.coordinator.properties_api


def not_asked(record_id: int, reason: str) -> str:
    return f"Timeline of record {record_id} of ...1234 not requested: {reason}"


def task_ended() -> dict[str, Any]:
    """A live timeline that reports the end of the task."""
    live = page(0, 1)
    live["events"].append(event(BASE + 1, 12))
    live["num"] = 2
    return live


async def test_a_ready_record_carries_its_steps_and_rooms(vacuum: Vacuum) -> None:
    api_of(vacuum).home = home({0: {16: "Kitchen"}})
    vacuum.robot.map_flags = {BASE: 0}
    vacuum.robot.steps = {BASE: 2}
    await cache_without_timeline(vacuum)
    await vacuum.poll()  # the fill reads the timeline
    result = await record(vacuum)
    assert result["timeline_status"] == "ready"
    step = {"type": "state_change", "raw_type": 11, "values": {"1": 72}}
    assert result["events"] == [{"time": BASE} | step, {"time": BASE + 1} | step]
    assert result["rooms"] == {"16": "Kitchen"}
    assert (vacuum.robot.records, vacuum.robot.details) == ([BASE], [BASE])


async def test_a_timeline_without_steps_is_ready(vacuum: Vacuum) -> None:
    vacuum.list(BASE)
    assert timeline_of(await record(vacuum)) == ("ready", 0)


async def test_a_missing_record_and_its_timeline_come_in_one_request(
    vacuum: Vacuum,
) -> None:
    vacuum.list(BASE)
    vacuum.robot.steps = {BASE: 3}
    assert timeline_of(await record(vacuum)) == ("ready", 3)
    assert (vacuum.robot.records, vacuum.robot.details) == ([BASE], [BASE])


async def test_opening_a_record_without_timeline_reads_it(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    await cache_without_timeline(vacuum)
    vacuum.robot.steps = {BASE: 3}
    assert timeline_of(await record(vacuum)) == ("ready", 3)
    assert f"Timeline of record {BASE} of ...1234 asked on demand" in caplog.text
    assert timeline_of(await record(vacuum)) == ("ready", 3)
    assert f"Record {BASE} of ...1234 served from the history" in caplog.text
    assert (vacuum.robot.records, vacuum.robot.details) == ([BASE], [BASE])


async def test_without_fetch_nothing_is_sent(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    await cache_without_timeline(vacuum)
    result = await record(vacuum, fetch=False)
    assert (result["record_id"], timeline_of(result)) == (BASE, ("pending", 0))
    assert not_asked(BASE, "the client asked for no request") in caplog.text
    vacuum.list(BASE, BASE + 10)
    for record_id, code in ((BASE + 10, "unavailable"), (BASE + 20, "not_found")):
        message = await vacuum.send("record", record_id=record_id, fetch=False)
        assert message["error"]["code"] == code
    assert refusal(BASE + 10, "the client asked for no request") in caplog.text
    assert (vacuum.robot.records, vacuum.robot.details) == ([BASE], [])


@pytest.mark.parametrize("value", ["no", 0, None])
async def test_fetch_has_to_be_a_boolean(vacuum: Vacuum, value: Any) -> None:
    vacuum.list(BASE)
    message = await vacuum.send("record", record_id=BASE, fetch=value)
    assert message["error"]["code"] == "invalid_format"
    assert vacuum.robot.records == []


@pytest.mark.parametrize(
    ("update_ok", "values", "reason"),
    [(False, {}, "last core update failed"), (True, ACTIVE, "clean begin unknown")],
)
async def test_a_blocked_vacuum_serves_the_cached_record_as_pending(
    vacuum: Vacuum,
    caplog: pytest.LogCaptureFixture,
    update_ok: bool,
    values: dict[str, Any],
    reason: str,
) -> None:
    await cache_without_timeline(vacuum)
    vacuum.manager.coordinator.last_update_success = update_ok
    if values:
        await vacuum.poll(**values)
    assert timeline_of(await record(vacuum)) == ("pending", 0)
    assert vacuum.robot.details == []
    assert not_asked(BASE, reason) in caplog.text


async def test_a_second_client_gets_the_record_while_its_timeline_is_read(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    await cache_without_timeline(vacuum)
    vacuum.robot.detail_gate = asyncio.Event()
    await ask(vacuum, 100)
    await requested(vacuum.robot.details)
    await ask(vacuum, 101)
    second = await vacuum.client.receive_json()
    assert (second["id"], timeline_of(second["result"])) == (101, ("pending", 0))
    assert not_asked(BASE, "past timeline request in flight") in caplog.text
    vacuum.robot.detail_gate.set()
    first = await vacuum.client.receive_json()
    assert (first["id"], timeline_of(first["result"])) == (100, ("ready", 0))
    assert vacuum.robot.details == [BASE]


async def test_an_abandoned_timeline_read_answers_with_the_record(
    vacuum: Vacuum,
) -> None:
    await cache_without_timeline(vacuum)
    vacuum.robot.detail_gate = asyncio.Event()
    await ask(vacuum, 100)
    await requested(vacuum.robot.details)
    await vacuum.manager.async_refresh_live(force=True)  # abandons the read
    answer = await vacuum.client.receive_json()
    assert answer["success"], answer
    assert answer["result"]["record_id"] == BASE
    assert timeline_of(answer["result"]) == ("pending", 0)


async def test_a_failed_timeline_is_pending_until_it_is_given_up(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    await cache_without_timeline(vacuum)
    vacuum.robot.detail_failing = True
    assert timeline_of(await record(vacuum)) == ("pending", 0)
    assert timeline_of(await record(vacuum)) == ("pending", 0)  # waits
    assert vacuum.robot.details == [BASE]
    assert (
        f"Timeline of record {BASE} of ...1234 not requested: waiting for retry"
        in caplog.text
    )
    statuses = []
    for _ in range(3):
        clock.now += 1800
        statuses.append((await record(vacuum))["timeline_status"])
    assert statuses == ["pending", "pending", "unavailable"]
    assert vacuum.robot.details == [BASE] * 4
    # Given up: unavailable while it waits, and a re-read asks nothing ...
    await vacuum.poll()
    assert timeline_of(await record(vacuum, fetch=False)) == ("unavailable", 0)
    assert vacuum.robot.details == [BASE] * 4
    # ... but an open asks once, long before the six hours.
    clock.now += 1800
    assert timeline_of(await record(vacuum)) == ("unavailable", 0)
    assert timeline_of(await record(vacuum)) == ("unavailable", 0)
    assert vacuum.robot.details == [BASE] * 5
    vacuum.robot.detail_failing = False
    clock.now += 1800
    assert timeline_of(await record(vacuum)) == ("ready", 0)
    assert vacuum.robot.details == [BASE] * 6
    assert "SECRET" not in caplog.text


async def test_a_given_up_timeline_stays_unavailable_once_it_is_due_again(
    vacuum: Vacuum, clock: SimpleNamespace
) -> None:
    await cache_without_timeline(vacuum)
    vacuum.robot.detail_failing = True
    for _ in range(4):
        await record(vacuum)
        clock.now += 1800
    assert vacuum.robot.details == [BASE] * 4
    clock.now += 21600
    assert vacuum.manager.history.wants_timeline(BASE)  # due in the background
    assert timeline_of(await record(vacuum, fetch=False)) == ("unavailable", 0)
    assert vacuum.robot.details == [BASE] * 4


async def test_a_robot_without_history_timelines_is_unsupported(
    vacuum: Vacuum,
) -> None:
    records_only(vacuum)
    vacuum.list(BASE)
    assert timeline_of(await record(vacuum)) == ("unsupported", 0)
    assert timeline_of(await record(vacuum)) == ("unsupported", 0)
    assert vacuum.robot.details == []


async def test_a_record_that_is_not_kept_has_no_timeline(vacuum: Vacuum) -> None:
    vacuum.manager.history.retention = 1
    first, second = ids(2)
    vacuum.list(first, second)
    await vacuum.poll()  # the newest fills the cache
    assert timeline_of(await record(vacuum, first)) == ("unavailable", 0)
    assert vacuum.robot.details == []


async def test_a_record_the_robot_no_longer_lists_has_no_timeline(
    vacuum: Vacuum,
) -> None:
    await cache_without_timeline(vacuum)
    vacuum.list(BASE + 10)
    assert timeline_of(await record(vacuum)) == ("unavailable", 0)
    assert vacuum.robot.details == []


@pytest.mark.parametrize("unreadable", [False, True], ids=["empty", "unreadable"])
async def test_without_a_list_a_timeline_stays_pending(
    vacuum: Vacuum, unreadable: bool
) -> None:
    await cache_without_timeline(vacuum)
    if unreadable:
        api_of(vacuum).clean_summary = None
    else:
        vacuum.list()
    assert timeline_of(await record(vacuum)) == ("pending", 0)
    assert vacuum.robot.details == []


async def test_a_record_of_another_map_gets_the_names_of_that_map(
    vacuum: Vacuum,
) -> None:
    api_of(vacuum).home = home({0: {16: "Kitchen"}, 1: {16: "Attic"}}, current=0)
    vacuum.robot.map_flags = {BASE: 1}
    vacuum.list(BASE)
    assert (await record(vacuum))["rooms"] == {"16": "Attic"}


@pytest.mark.parametrize("flags", [{}, {BASE: 7}], ids=["no flag", "unknown flag"])
async def test_without_a_known_map_there_are_no_room_names(
    vacuum: Vacuum, flags: dict[int, int]
) -> None:
    api_of(vacuum).home = home({0: {16: "Kitchen"}})
    vacuum.robot.map_flags = flags
    vacuum.list(BASE)
    assert (await record(vacuum))["rooms"] == {}


async def test_room_names_that_cannot_be_read_are_left_out(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    api_of(vacuum).home = SimpleNamespace(home_map_info="SECRET-HOME")
    vacuum.robot.map_flags = {BASE: 0}
    vacuum.list(BASE)
    assert (await record(vacuum))["rooms"] == {}
    line = f"Room names for record {BASE} of ...1234 unavailable: AttributeError"
    assert caplog.messages.count(line) == 1
    assert "SECRET" not in caplog.text


async def test_the_history_subscription_pushes_when_a_timeline_arrives(
    vacuum: Vacuum,
) -> None:
    await cache_without_timeline(vacuum)
    await vacuum.client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_history", "entity_id": vacuum.entity}
    )
    assert (await vacuum.client.receive_json())["success"]
    initial = (await vacuum.client.receive_json())["event"]
    await vacuum.poll()  # the fill reads the timeline
    assert (await vacuum.client.receive_json())["event"] == initial
    assert timeline_of(await record(vacuum, fetch=False)) == ("ready", 0)


async def test_a_closed_gate_serves_the_cached_record_as_pending(
    vacuum: Vacuum, caplog: pytest.LogCaptureFixture
) -> None:
    await cache_without_timeline(vacuum)
    await vacuum.poll(**ACTIVE)
    await vacuum.poll(**DOCKING)  # the live timeline reports no end of the task
    assert timeline_of(await record(vacuum)) == ("pending", 0)
    assert vacuum.robot.details == []
    assert not_asked(BASE, "dock tail") in caplog.text


async def test_no_timeline_is_asked_while_the_dock_works(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    first, second = ids(2)
    await cache_without_timeline(vacuum, first)
    await vacuum.poll(**ACTIVE)
    vacuum.robot.timeline = task_ended()
    vacuum.list(first, second)
    await vacuum.poll(**DOCKING)  # the gate opens; the new record is read early
    assert vacuum.robot.records == [first, second]
    await vacuum.client.send_json_auto_id(
        {"type": "roborock_dashboard/subscribe_history", "entity_id": vacuum.entity}
    )
    assert (await vacuum.client.receive_json())["success"]
    initial = (await vacuum.client.receive_json())["event"]

    for record_id in (second, first):
        assert timeline_of(await record(vacuum, record_id)) == ("pending", 0)
        assert not_asked(record_id, "the dock still works") in caplog.text
    assert vacuum.robot.details == []
    assert "asked on demand" not in caplog.text

    clock.now += 200
    await vacuum.poll(**IDLE)  # the tail ends; the fill reads the new timeline
    assert vacuum.robot.details == [second]
    pushed = await vacuum.client.receive_json()
    assert pushed["event"] == initial
    assert timeline_of(await record(vacuum, second, fetch=False)) == ("ready", 0)


async def test_a_missing_record_asked_while_the_dock_works_comes_with_the_live_steps(
    vacuum: Vacuum,
) -> None:
    await vacuum.poll(**ACTIVE)
    vacuum.robot.timeline = task_ended()
    await vacuum.poll(**DOCKING)  # the task ended; nothing is listed yet
    vacuum.list(BASE)
    assert timeline_of(await record(vacuum)) == ("ready", 2)
    assert (vacuum.robot.records, vacuum.robot.details) == ([BASE], [])


async def test_history_and_record_fixtures_match_manager_payloads(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fixtures = Path(__file__).parents[1] / "fixtures" / "websocket"
    history_fixture = json.loads((fixtures / "history.json").read_text())
    record_fixture = json.loads((fixtures / "record.json").read_text())
    # Compared as JSON: a flag sent as a boolean instead of 1 shows (as_json).

    raw_records = {
        1700090000: {
            "begin": 1700090000,
            "end": 1700090900,
            "duration": 900,
            "area": 24_500_000,
            "cleaned_area": 24_500_000,
            "clean_times": 1,
            "start_type": 1,
            "clean_type": 0,
            "finish_reason": 1,
            "error": 0,
            "complete": 1,
            "dust_collection_status": 1,
            "avoid_count": 2,
            "wash_count": 1,
            "map_flag": 0,
            "area_ids": [16, 17],
        },
        1700050000: {
            "begin": 1700050000,
            "end": 1700050300,
            "duration": 300,
            "area": 0,
            "cleaned_area": 0,
            "clean_times": 1,
            "start_type": 2,
            "clean_type": 6,
            "finish_reason": 116,
            "error": 0,
            "complete": 1,
        },
        1700007200: {
            "begin": 1700007200,
            "end": 1700007600,
            "duration": 400,
            "area": 10_000_000,
            "cleaned_area": 10_000_000,
            "clean_times": 2,
            "start_type": 999,
            "clean_type": 999,
            "finish_reason": 999,
            "error": 0,
            "complete": 0,
        },
        1700000000: {
            "begin": 1700000000,
        },
    }

    steps = [
        {"t": 1700090000, "i": 25, "e": "{}"},
        {"t": 1700090060, "i": 42, "e": '{"2":16}'},
        {"t": 1700090840, "i": 43, "e": '{"2":16}'},
        {"t": 1700090900, "i": 99, "e": '{"1":82}'},
    ]

    async def send(command: str, params: Any) -> Any:
        if command == "get_clean_record":
            return raw_records[params[0]]
        if command == "get_clean_detail" and params["begin"] == 1700090000:
            return {"begin": 1700090000, "from": 0, "num": len(steps), "events": steps}
        return {}

    api = make_properties_api(FakeStatus(**IDLE))
    api.command.send.side_effect = send
    api.device_features.is_collect_dust_count_show_supported = True
    api.clean_summary.records = [1700090000, 1700050000, 1700007200, 1700000000]
    api.home = home({0: {16: "Kitchen", 17: "Living room"}}, names={0: "Downstairs"})
    core = make_roborock_entry([coordinator("a", properties_api=api)])
    vacuum_id = _register_core_vacuum(hass, core, "a", "Saros 10R")
    # Core's image entity of the map the clean was made on, as core names it. The
    # fixture holds its real entity id: a null would show no map in the card.
    map_entity = (
        er.async_get(hass)
        .async_get_or_create(
            "image",
            ROBOROCK_DOMAIN,
            "a_map_Downstairs",
            suggested_object_id="saros_10r_downstairs",
        )
        .entity_id
    )
    assert map_entity == record_fixture["map_entity"]
    image_platform = SimpleNamespace(
        domain="image", entities={map_entity: SimpleNamespace(map_flag=0)}
    )
    monkeypatch.setattr(
        manager_module, "async_get_platforms", lambda hass, domain: [image_platform]
    )
    entry = await setup_ours(hass)
    core_coord = manager_of(entry, "a").coordinator
    for _ in range(8):
        core_coord.poll(**IDLE)
        await asyncio.sleep(0)
        await hass.async_block_till_done()
        await asyncio.sleep(0)

    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/history", "entity_id": vacuum_id}
    )
    assert as_json((await client.receive_json())["result"]) == as_json(history_fixture)

    await client.send_json_auto_id(
        {
            "type": "roborock_dashboard/record",
            "entity_id": vacuum_id,
            "record_id": 1700090000,
        }
    )
    # The map of the clean is checked on its own (test_websocket_past_map.py).
    result = (await client.receive_json())["result"]
    assert result.pop("past_map") == {"status": "unavailable"}  # no map channel
    assert record_fixture.pop("past_map")["status"] == "ready"
    assert as_json(result) == as_json(record_fixture)


# --- the steps of the clean that just ended -----------------------------------


def served(record_id: int, count: int) -> str:
    return f"Record {record_id} of ...1234 served with the live steps: {count} events"


def not_served(record_id: int, reason: str) -> str:
    return f"Live steps not served for record {record_id} of ...1234: {reason}"


def live_steps_lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [
        message
        for message in (record.getMessage() for record in caplog.records)
        if "live steps" in message.lower()
    ]


async def ended_clean(vacuum: Vacuum, clock: SimpleNamespace, *listed: int) -> None:
    """A clean of two live steps that just ended; the dock still works."""
    features = vacuum.manager.coordinator.properties_api.device_features
    features.is_clean_time_line_supported = True
    vacuum.robot.timeline = task_ended()
    await vacuum.poll(**ACTIVE)
    vacuum.list(*(listed or (BASE,)))
    for _ in listed or (BASE,):  # one record per update
        clock.now += 30
        await vacuum.poll(**DOCKING)


async def after_the_tail(vacuum: Vacuum, clock: SimpleNamespace) -> None:
    clock.now += 1000
    await vacuum.poll(**IDLE)


async def test_the_clean_that_just_ended_has_its_live_steps(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    await ended_clean(vacuum, clock)
    caplog.clear()
    result = await record(vacuum)
    assert timeline_of(result) == ("ready", 2)
    assert [step["type"] for step in result["events"]][-1] == "task_end"
    assert live_steps_lines(caplog) == [served(BASE, 2)]
    # No request and nothing kept: the history reads it after the dock work.
    assert vacuum.robot.details == []
    assert vacuum.manager.history.timeline(BASE) is None
    vacuum.robot.steps = {BASE: 3}
    await after_the_tail(vacuum, clock)
    caplog.clear()
    assert timeline_of(await record(vacuum)) == ("ready", 3)
    assert live_steps_lines(caplog) == []
    assert DUID not in caplog.text


async def test_the_live_steps_stand_in_for_a_given_up_timeline(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    await ended_clean(vacuum, clock)
    vacuum.robot.detail_failing = True
    await after_the_tail(vacuum, clock)
    for _ in range(4):
        clock.now += 1801
        await record(vacuum)
    assert vacuum.manager.history.timeline_given_up(BASE)
    assert timeline_of(await record(vacuum, fetch=False)) == ("ready", 2)


@pytest.mark.parametrize(
    ("record_id", "begins"),
    [(BASE - 5000, {}), (BASE, {BASE: BASE + 60})],
    ids=["another record", "another begin in the record"],
)
async def test_the_live_steps_are_only_those_of_their_clean(
    vacuum: Vacuum,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    record_id: int,
    begins: dict[int, int],
) -> None:
    vacuum.robot.begins = begins
    await ended_clean(vacuum, clock, BASE, BASE - 5000)
    caplog.clear()
    assert timeline_of(await record(vacuum, record_id)) == ("pending", 0)
    begin = begins.get(record_id, record_id)
    assert live_steps_lines(caplog) == [
        not_served(
            record_id,
            f"the live timeline begins at {BASE}, the record at {begin} "
            f"({begin - BASE:+d} s)",
        )
    ]


@pytest.mark.parametrize(
    "skew",
    [0, 1, RECORD_BEGIN_SKEW_SECONDS],
    ids=["same second", "one second later (seen on a Saros)", "the largest skew"],
)
async def test_the_record_begun_a_moment_after_the_live_timeline_gets_its_steps(
    vacuum: Vacuum,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    skew: int,
) -> None:
    # The robot stamps the record's begin after the first live event.
    vacuum.robot.begins = {BASE: BASE + skew}
    await ended_clean(vacuum, clock)
    caplog.clear()
    result = await record(vacuum, BASE)
    assert timeline_of(result) == ("ready", 2)
    assert live_steps_lines(caplog) == [served(BASE, 2)]
    assert vacuum.robot.details == []
    assert vacuum.manager.history.timeline(BASE) is None


async def test_a_record_begun_after_the_skew_gets_no_live_steps(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    late = RECORD_BEGIN_SKEW_SECONDS + 1
    vacuum.robot.begins = {BASE: BASE + late}
    await ended_clean(vacuum, clock)
    caplog.clear()
    assert timeline_of(await record(vacuum, BASE)) == ("pending", 0)
    assert live_steps_lines(caplog) == [
        not_served(
            BASE,
            f"the live timeline begins at {BASE}, the record at {BASE + late} "
            f"(+{late} s)",
        )
    ]


async def test_no_live_steps_during_a_new_clean(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    await ended_clean(vacuum, clock)
    clock.now += 30
    await vacuum.poll(**ACTIVE)  # the robot still answers with the ended clean
    assert vacuum.manager.live.timeline.begin == BASE
    caplog.clear()
    assert timeline_of(await record(vacuum, fetch=False)) == ("pending", 0)
    assert live_steps_lines(caplog) == [not_served(BASE, "clean in progress")]


async def test_no_live_steps_during_a_clean_seen_from_the_state_only(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    await ended_clean(vacuum, clock)
    clock.now += 30
    await vacuum.poll(**{**IDLE, "state": RoborockStateCode.cleaning})
    assert vacuum.manager.live.active
    caplog.clear()
    assert timeline_of(await record(vacuum, fetch=False))[1] == 0
    assert live_steps_lines(caplog) == [not_served(BASE, "clean in progress")]


async def test_no_live_steps_after_a_reload(
    hass: HomeAssistant,
    vacuum: Vacuum,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await ended_clean(vacuum, clock)
    assert await hass.config_entries.async_reload(vacuum.manager.entry.entry_id)
    await hass.async_block_till_done()
    caplog.clear()
    assert timeline_of(await record(vacuum, fetch=False)) == ("pending", 0)
    assert live_steps_lines(caplog) == [not_served(BASE, "no live events")]


async def test_the_record_whose_id_is_its_begin_a_second_after_the_live_one(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    # As on a Saros: the listed id is the record's begin, live begin + 1.
    await ended_clean(vacuum, clock, BASE + 1)
    caplog.clear()
    assert vacuum.manager.live.timeline.begin == BASE
    assert timeline_of(await record(vacuum, BASE + 1)) == ("ready", 2)
    assert live_steps_lines(caplog) == [served(BASE + 1, 2)]
    assert vacuum.robot.details == []
