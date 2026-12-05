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
from pytest_homeassistant.common import async_capture_events
from roborock import RoborockStateCode
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard import history as history_module
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import DOMAIN
from custom_components.roborock_dashboard.history_file import history_store_key
from tests.entity_helpers import coordinator, entity_id, manager_of, setup_ours
from tests.integration.test_websocket import _register_core_vacuum, _setup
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
}
DETAIL_KEYS = SUMMARY_KEYS | {
    "result",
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
        # The mop washes a record reports, if it reports them.
        self.washes: dict[int, int] = {}

    async def send(self, command: str, params: Any) -> Any:
        if command == "get_clean_detail":
            return {}  # a past clean without steps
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
        return [
            washes
            | {
                "begin": begin,
                "end": begin + 600,
                "duration": self.durations.get(params[0], 540),
                "area": 12_340_000,
                "cleaned_area": 20_000_000,
                "clean_times": 2,
                "start_type": 2,
                "clean_type": 1,
                "finish_reason": 56,
                "complete": self.flags.get(params[0], 1),
                "error": 0,
                "area_ids": [16, 17],
                "duid": DUID,
            }
        ]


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
    assert await vacuum.history() == {"records": [], "total": 0, "complete": False}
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
        "result": "completed",
    }
    limited = await vacuum.history(limit=2)
    assert [r["record_id"] for r in limited["records"]] == [first, third]
    assert limited["total"] == 3
    assert vacuum.robot.records == requests  # reading sends nothing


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
    assert summary == expected | {"result": state.attributes["event_type"]}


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
    assert f"record {BASE} not requested: waiting for retry" in caplog.text
    for _ in range(5):
        clock.now += 1800
        assert await vacuum.error(BASE) == "unavailable"
    assert vacuum.robot.records == [BASE] * 4
    assert f"record {BASE} not requested: given up" in caplog.text
    assert "SECRET" not in caplog.text


def refusal(record_id: int, reason: str) -> str:
    return f"Record {record_id} of ...1234 not requested: {reason}"


async def test_no_request_during_a_clean_or_the_dock_tail(
    vacuum: Vacuum, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    vacuum.list(BASE)
    await vacuum.poll(**ACTIVE)
    assert await vacuum.error(BASE) == "unavailable"
    assert refusal(BASE, "clean active") in caplog.text
    await vacuum.poll(**DOCKING)
    assert await vacuum.error(BASE) == "unavailable"
    assert refusal(BASE, "dock tail") in caplog.text
    assert vacuum.robot.records == []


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


async def test_a_new_clean_abandons_an_on_demand_request(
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
    vacuum.manager.coordinator.poll(**ACTIVE)
    answer = await vacuum.client.receive_json()
    assert answer["error"]["code"] == "unavailable"
    assert "Abandoning the record request of ...1234: new clean" in caplog.text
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
    vacuum.list(BASE)
    messages = [
        await vacuum.send("record", record_id=BASE),
        await vacuum.send("history"),
        await vacuum.send("record", record_id=BASE + 1),
    ]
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


async def test_history_and_record_fixtures_match_manager_payloads(
    hass: HomeAssistant, make_roborock_entry, hass_ws_client
) -> None:
    fixtures = Path(__file__).parents[1] / "fixtures" / "websocket"
    history_fixture = json.loads((fixtures / "history.json").read_text())
    record_fixture = json.loads((fixtures / "record.json").read_text())
    # Flags are sent as integers; True == 1 would hide a boolean in the comparison.
    assert type(record_fixture["complete"]) is int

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

    async def send(command: str, params: Any) -> Any:
        if command == "get_clean_record":
            return raw_records[params[0]]
        return {}

    api = make_properties_api(FakeStatus(**IDLE))
    api.command.send.side_effect = send
    api.device_features.is_collect_dust_count_show_supported = True
    api.clean_summary.records = [1700090000, 1700007200, 1700000000]
    core = make_roborock_entry([coordinator("a", properties_api=api)])
    vacuum_id = _register_core_vacuum(hass, core, "a", "Saros 10R")
    entry = await setup_ours(hass)
    core_coord = manager_of(entry, "a").coordinator
    for _ in range(6):
        core_coord.poll(**IDLE)
        await asyncio.sleep(0)
        await hass.async_block_till_done()
        await asyncio.sleep(0)

    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {"type": "roborock_dashboard/history", "entity_id": vacuum_id}
    )
    assert (await client.receive_json())["result"] == history_fixture

    await client.send_json_auto_id(
        {
            "type": "roborock_dashboard/record",
            "entity_id": vacuum_id,
            "record_id": 1700090000,
        }
    )
    assert (await client.receive_json())["result"] == record_fixture
