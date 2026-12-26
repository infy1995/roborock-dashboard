"""The timelines of past cleans: read beside their records and kept with them."""

import asyncio
import contextlib
import copy
import logging
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry
from roborock import RoborockStateCode

from custom_components.roborock_dashboard import history as history_module
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard import record_retries as record_retries_module
from custom_components.roborock_dashboard.const import DOMAIN
from custom_components.roborock_dashboard.history import CleanHistory
from custom_components.roborock_dashboard.history_file import async_delete_history
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    CleanTimeline,
    CleanTimelineEventType,
    event_to_raw,
)
from custom_components.roborock_dashboard.source import RawCommandSource
from tests.integration.test_history import (
    DUID,
    KEY,
    FakeRecords,
    cached,
    cancelled,
    drain,
    history_log,
    ids,
    listen,
    load,
    poll,
)
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_properties_api,
    make_timeline,
    timeline_event,
)
from tests.timeline_helpers import BASE, page

PACKAGE = "custom_components.roborock_dashboard"
RETURNING = {**IDLE, "state": RoborockStateCode.returning_home}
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


@pytest.fixture
def existing(hass_storage: dict[str, Any]) -> None:
    """A history that exists already, so what the robot lists is news."""
    store(hass_storage, [])


def store(
    hass_storage: dict[str, Any],
    records: list[int],
    *,
    reread: list[int] | None = None,
    timelines: dict[int, Any] | None = None,
) -> None:
    """A stored history; without ``timelines`` it is one written by 0.5.0."""
    items = []
    for record_id in records:
        item: dict[str, Any] = {"id": record_id, "record": {"begin": record_id}}
        if timelines and record_id in timelines:
            item["timeline"] = timelines[record_id]
        items.append(item)
    data = {"records": items, "known": list(records), "reread": reread or []}
    hass_storage[KEY] = {"key": KEY, "version": 1, "minor_version": 1, "data": data}


def stored_items(hass_storage: dict[str, Any]) -> dict[int, dict[str, Any]]:
    return {item["id"]: item for item in hass_storage[KEY]["data"]["records"]}


def raw_steps(count: int, begin: int) -> list[dict[str, object]]:
    return [event_to_raw(event) for event in make_timeline(count, begin).events]


def steps(count: int, begin: int) -> tuple[Any, ...]:
    return tuple(make_timeline(count, begin).events)


class FakeRobot(FakeRecords):
    """The records and the timelines of a ``CleanDataSource``."""

    supports_history = True

    def __init__(self, *record_ids: int) -> None:
        super().__init__(*record_ids)
        # Every request in order: the kind and the id or begin asked for.
        self.requests: list[tuple[str, int]] = []
        # The number of steps of a timeline, if not 2.
        self.counts: dict[int, int] = {}
        self.timeline_failing: set[int] = set()
        self.timeline_gate: asyncio.Event | None = None
        self.timeline_cancelled = False

    async def record(self, record_id: int) -> CleanRecordDetail:
        self.requests.append(("record", record_id))
        return await super().record(record_id)

    async def timeline(self, begin: int) -> CleanTimeline:
        self.requests.append(("timeline", begin))
        if self.timeline_gate is not None:
            try:
                await self.timeline_gate.wait()
            except asyncio.CancelledError:
                self.timeline_cancelled = True
                raise
        if begin in self.timeline_failing:
            raise TimeoutError("SECRET-TOKEN-1f9d")
        return make_timeline(self.counts.get(begin, 2), begin)


def R(number: int) -> tuple[str, int]:
    return ("record", BASE + number)


def T(number: int) -> tuple[str, int]:
    return ("timeline", BASE + number)


# --- the order of the requests ----------------------------------------------


@pytest.mark.usefixtures("existing")
async def test_a_new_record_is_followed_by_its_timeline_before_the_next_record(
    hass: HomeAssistant, hass_storage: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(*ids(2))
    history = await load(hass, source)
    calls = listen(history)
    changes: list[int] = []
    history.add_change_listener(lambda: changes.append(len(source.requests)))
    assert await history.async_fetch_next() == CleanRecordDetail(begin=BASE + 1)
    assert history.timeline(BASE + 1) is None
    assert history.wants_timeline(BASE + 1)
    assert await history.async_fetch_next() is None  # the job was a timeline
    assert history.timeline(BASE + 1) == steps(2, BASE + 1)
    assert not history.wants_timeline(BASE + 1)
    await drain(history, 10)
    assert source.requests == [R(1), T(1), R(2), T(2)]
    # Records are announced, timelines only tell the change listeners.
    assert calls == [([BASE + 1], False), ([BASE + 2], False)]
    assert changes == [1, 2, 3, 4]
    assert f"fetching timeline of record {BASE + 1}" in caplog.text
    assert f"History of ...1234: timeline of record {BASE + 1} fetched, 2 steps" in (
        caplog.text
    )
    assert [line for line in history_log(caplog) if "timelines missing" in line] == [
        f": {count} timelines missing" for count in (0, 1, 0, 1, 0)
    ]
    assert DUID not in caplog.text
    await history.async_stop()
    assert stored_items(hass_storage)[BASE + 1]["timeline"] == raw_steps(2, BASE + 1)


@pytest.mark.usefixtures("existing")
@pytest.mark.parametrize(("begin", "asked"), [(BASE + 7, BASE + 7), (None, BASE)])
async def test_a_timeline_is_asked_by_the_begin_of_the_record(
    hass: HomeAssistant, begin: int | None, asked: int
) -> None:
    source = FakeRobot(BASE)

    async def record(record_id: int) -> CleanRecordDetail:
        return CleanRecordDetail(begin=begin)

    source.record = record
    history = await load(hass, source)
    await drain(history, 3)
    assert source.requests == [("timeline", asked)]
    assert history.timeline(BASE) == steps(2, asked)
    await history.async_stop()


async def test_backlog_alternates_record_and_timeline_newest_first(
    hass: HomeAssistant,
) -> None:
    source = FakeRobot(*ids(3))
    history = await load(hass, source)
    await drain(history, 5)
    assert history.complete  # about records only
    assert history.timeline(BASE + 1) is None
    await drain(history)
    assert source.requests == [R(3), T(3), R(2), T(2), R(1), T(1)]
    await history.async_stop()


async def test_new_cleans_and_their_timelines_go_before_the_backlog(
    hass: HomeAssistant,
) -> None:
    source = FakeRobot(*ids(3))
    history = await load(hass, source)
    await history.async_fetch_next()  # the first fill is under way
    source.ids.extend(ids(2, first=4))
    await drain(history)
    news = [R(4), T(4), R(5), T(5)]
    assert source.requests == [R(3), *news, T(3), R(2), T(2), R(1), T(1)]
    await history.async_stop()


async def test_cached_records_without_timeline_are_filled_silently_after_new_cleans(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store(hass_storage, ids(5))
    source = FakeRobot(*ids(6))
    history = await load(hass, source)
    calls = listen(history)
    await drain(history, 4)
    assert source.requests == [R(6), T(6), T(5), T(4)]
    source.ids.append(BASE + 7)  # a clean finishes while the old ones are read
    await drain(history)
    assert source.requests[4:] == [R(7), T(7), T(3), T(2), T(1)]
    assert calls == [([BASE + 6], False), ([BASE + 7], False)]
    assert all(history.timeline(record_id) for record_id in ids(7))
    await history.async_stop()


async def test_rereads_go_before_old_timelines_after_an_upgrade(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store(hass_storage, ids(3), reread=ids(1, first=2))
    source = FakeRobot(*ids(3))
    history = await load(hass, source)
    assert await history.async_fetch_next(early=True) is None
    assert source.requests == []
    await drain(history)
    assert source.requests == [R(2), T(3), T(2), T(1)]
    await history.async_stop()


@pytest.mark.usefixtures("existing")
async def test_the_timeline_of_an_early_record_goes_before_its_second_read(
    hass: HomeAssistant,
) -> None:
    source = FakeRobot(BASE)
    history = await load(hass, source)
    await history.async_fetch_next(early=True)
    assert await history.async_fetch_next(early=True) is None
    await drain(history, 4)
    assert source.requests == [("record", BASE), ("timeline", BASE), ("record", BASE)]
    assert history.timeline(BASE) is not None  # the second read keeps it
    await history.async_stop()


async def test_without_history_timelines_no_detail_request(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(*ids(3))
    source.supports_history = False
    history = await load(hass, source)
    await history.async_ensure(BASE + 2)
    await drain(history)
    assert await history.async_ensure(BASE + 2) is not None
    assert source.requests == [R(2), R(3), R(1)]
    assert not history.wants_timeline(BASE + 2)
    assert history.timeline(BASE + 2) is None
    assert "timeline" not in "\n".join(history_log(caplog))
    await history.async_stop()


# --- results and failures ----------------------------------------------------


async def test_empty_timeline_is_stored_and_not_asked_again(
    hass: HomeAssistant, hass_storage: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(BASE)
    source.counts[BASE] = 0
    history = await load(hass, source)
    await drain(history, 4)
    assert history.timeline(BASE) == ()
    assert not history.wants_timeline(BASE)
    assert f"timeline of record {BASE} fetched, 0 steps" in caplog.text
    await history.async_stop()
    assert stored_items(hass_storage)[BASE]["timeline"] == []

    history = await load(hass, source)
    await drain(history, 3)
    assert history.timeline(BASE) == ()
    assert await history.async_ensure(BASE) is not None
    assert source.requests == [("record", BASE), ("timeline", BASE)]
    await history.async_stop()


async def test_failed_timeline_keeps_the_record_and_is_retried_after_thirty_minutes_three_times(  # noqa: E501 - the name is the specification
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(*ids(2))
    source.timeline_failing = {BASE + 2}
    history = await load(hass, source)
    calls = listen(history)
    await drain(history, 6)
    # The failed timeline holds nothing back.
    assert source.requests == [R(2), T(2), R(1), T(1)]
    assert history.get(BASE + 2) is not None
    assert history.complete
    assert history.wants_timeline(BASE + 2)
    assert not history.timeline_given_up(BASE + 2)
    assert ": 1 timelines pending, fetch waits: waiting for retry" in history_log(
        caplog
    )
    assert (
        f"History of ...1234: timeline of record {BASE + 2} failed (attempt 1): "
        "TimeoutError" in caplog.text
    )
    assert f"timeline of record {BASE + 2} will be asked again in 30 minutes" in (
        caplog.text
    )
    for _ in range(3):
        clock.now += 1799
        await drain(history, 2)
        clock.now += 1
        await drain(history, 2)
    clock.now += 21599
    await drain(history, 2)
    assert source.requests.count(T(2)) == 4
    assert history.timeline_given_up(BASE + 2)
    assert not history.wants_timeline(BASE + 2)
    assert history.timeline(BASE + 2) is None
    assert f"giving up on timeline of record {BASE + 2} after 4 attempts" in caplog.text
    assert not [
        line for line in history_log(caplog) if f": record {BASE + 2} failed" in line
    ]
    assert calls == [([BASE + 2], True), ([BASE + 1], True)]
    assert "SECRET" not in caplog.text
    assert [r for r in caplog.records if r.levelno >= logging.WARNING] == []
    await history.async_stop()

    history = await load(hass, source)  # a reload keeps the limit
    assert history.timeline_given_up(BASE + 2)
    await drain(history, 2)
    assert source.requests.count(T(2)) == 4
    await history.async_stop()
    await async_delete_history(hass, KEY)
    assert not [k for k in hass.data[record_retries_module.FAILURES] if KEY in k]


async def test_a_given_up_timeline_is_asked_again_every_six_hours(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(*ids(2))
    source.timeline_failing = {BASE + 2}
    history = await load(hass, source)
    await drain(history, 6)
    for _ in range(3):
        clock.now += 1800
        await drain(history, 2)
    assert source.requests.count(T(2)) == 4
    assert history.complete
    caplog.clear()
    clock.now += 21599
    await drain(history)
    assert source.requests.count(T(2)) == 4
    assert history_log(caplog) == []
    clock.now += 1
    assert history.wants_timeline(BASE + 2)
    assert history.timeline_given_up(BASE + 2)  # what clients are told stays
    assert history.complete
    await drain(history)
    assert source.requests.count(T(2)) == 5  # one request, then six hours again
    assert history.timeline_given_up(BASE + 2)
    assert not history.wants_timeline(BASE + 2)
    assert history_log(caplog) == [
        f": timeline of record {BASE + 2} was given up; asking again",
        f": fetching timeline of record {BASE + 2}",
        f": timeline of record {BASE + 2} failed (attempt 5): TimeoutError",
        f": giving up on timeline of record {BASE + 2} after 5 attempts; it is asked "
        "again in 6 hours at the earliest, or when a client opens it",
    ]
    clock.now += 21600
    source.timeline_failing = set()
    await drain(history)
    assert source.requests.count(T(2)) == 6
    assert history.timeline(BASE + 2) == steps(2, BASE + 2)
    assert not history.timeline_given_up(BASE + 2)
    await history.async_stop()


# --- the dock work -----------------------------------------------------------


async def test_no_timeline_is_read_while_the_dock_works(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(*ids(3))
    history = await load(hass, source)
    for _ in range(5):
        await history.async_fetch_next(early=True)
    assert source.requests == [R(3), R(2), R(1)]
    waits = [line for line in history_log(caplog) if "timelines pending" in line]
    assert waits == [": 3 timelines pending, fetch waits: the dock still works"]
    caplog.clear()
    assert await history.async_ensure(BASE + 2, early=True) == history.get(BASE + 2)
    assert history_log(caplog) == [
        f": timeline of record {BASE + 2} not requested: the dock still works"
    ]
    assert len(source.requests) == 3
    # Afterwards each is read once.
    await drain(history)
    assert source.requests[3:] == [T(3), T(2), T(1)]
    await history.async_stop()


async def test_ensure_while_the_dock_works_reads_the_record_only(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(BASE)
    history = await load(hass, source)
    assert await history.async_ensure(BASE, early=True) is not None
    assert source.requests == [("record", BASE)]
    assert f"timeline of record {BASE} not requested: the dock still works" in (
        caplog.text
    )
    await history.async_stop()


# --- on demand ---------------------------------------------------------------


async def test_ensure_reads_record_then_timeline(hass: HomeAssistant) -> None:
    source = FakeRobot(*ids(3))
    history = await load(hass, source)
    calls = listen(history)
    source.timeline_gate = asyncio.Event()
    wanted = hass.async_create_task(history.async_ensure(BASE + 1))
    await cancelled()
    assert source.requests == [R(1), T(1)]
    assert calls == [([BASE + 1], True)]  # announced before its timeline
    # Both under one lock: nothing else gets in between.
    assert await history.async_fetch_next() is None
    assert await history.async_ensure(BASE + 2) is None
    source.timeline_gate.set()
    assert await wanted == CleanRecordDetail(begin=BASE + 1)
    assert history.timeline(BASE + 1) == steps(2, BASE + 1)
    await history.async_stop()


async def test_a_timeline_request_in_flight_is_named(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(*ids(3))
    history = await load(hass, source)
    await history.async_ensure(BASE + 1, early=True)
    await history.async_ensure(BASE + 2, early=True)
    source.timeline_gate = asyncio.Event()
    wanted = hass.async_create_task(history.async_ensure(BASE + 1))
    await asyncio.sleep(0)
    caplog.clear()
    assert await history.async_ensure(BASE + 3) is None
    assert await history.async_ensure(BASE + 2) == history.get(BASE + 2)
    assert await history.async_fetch_next() is None
    assert history_log(caplog) == [
        f": record {BASE + 3} not requested: past timeline request in flight",
        f": timeline of record {BASE + 2} not requested: past timeline request in "
        "flight",
        ": 1 records pending, fetch waits: past timeline request in flight",
    ]
    await history.async_stop()
    assert await wanted == CleanRecordDetail(begin=BASE + 1)
    assert source.timeline_cancelled
    assert f"timeline of record {BASE + 1} request abandoned" in caplog.text


async def test_ensure_returns_the_record_when_its_timeline_fails(
    hass: HomeAssistant,
) -> None:
    source = FakeRobot(BASE)
    source.timeline_failing = {BASE}
    history = await load(hass, source)
    assert await history.async_ensure(BASE) == CleanRecordDetail(begin=BASE)
    assert history.timeline(BASE) is None
    await history.async_stop()


async def test_ensure_respects_the_timeline_retry_delay(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(BASE)
    source.timeline_failing = {BASE}
    history = await load(hass, source)
    record = await history.async_ensure(BASE)
    assert await history.async_ensure(BASE) == record
    assert f"timeline of record {BASE} not requested: waiting for retry" in caplog.text
    assert source.requests.count(("timeline", BASE)) == 1
    for _ in range(3):
        clock.now += 1800
        assert await history.async_ensure(BASE) == record
    assert history.timeline_given_up(BASE)
    # Given up, it is still asked when opened, once per retry delay.
    caplog.clear()
    clock.now += 1800
    assert await history.async_ensure(BASE) == record
    assert await history.async_ensure(BASE) == record
    assert source.requests.count(("timeline", BASE)) == 5
    assert history_log(caplog) == [
        f": timeline of record {BASE} was given up; asking again",
        f": fetching timeline of record {BASE}",
        f": timeline of record {BASE} failed (attempt 5): TimeoutError",
        f": giving up on timeline of record {BASE} after 5 attempts; it is asked "
        "again in 6 hours at the earliest, or when a client opens it",
        f": timeline of record {BASE} not requested: waiting for retry",
    ]
    await history.async_stop()


async def test_ensure_reads_no_timeline_of_an_unlisted_record_or_after_the_stop(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(BASE)
    history = await load(hass, source)
    record = await history.async_ensure(BASE, early=True)
    source.ids = []  # an empty list says nothing: no request
    assert await history.async_ensure(BASE) == record
    assert not history.wants_timeline(BASE)
    await drain(history, 2)
    assert f"timeline of record {BASE} not requested: not listed by the robot" in (
        caplog.text
    )
    source.ids = [BASE]
    await history.async_stop()
    assert await history.async_ensure(BASE) == record
    assert f"timeline of record {BASE} not requested: history not ready" in caplog.text
    assert source.requests == [("record", BASE)]


async def test_ensure_beyond_retention_reads_no_timeline(hass: HomeAssistant) -> None:
    source = FakeRobot(*ids(11))
    history = await load(hass, source, retention=10)
    await drain(history)
    source.requests.clear()
    assert await history.async_ensure(BASE + 1) == CleanRecordDetail(begin=BASE + 1)
    assert source.requests == [R(1)]
    assert not history.wants_timeline(BASE + 1)
    await history.async_stop()


# --- abandoned reads ---------------------------------------------------------


class Pages:
    """A command channel with a past timeline of two pages; the second waits."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, Any]] = []
        self.gate: asyncio.Event | None = asyncio.Event()

    async def send(self, command: str, params: Any) -> Any:
        self.sent.append((command, params))
        if command == "get_clean_record":
            return [{"begin": params[0]}]
        if command != "get_clean_detail":
            return {}
        if params["from"] == 0:
            return page(0, 2, more=1)
        if self.gate is not None:
            await self.gate.wait()
        return page(2, 1)

    @property
    def offsets(self) -> list[int]:
        return [p["from"] for command, p in self.sent if command == "get_clean_detail"]


def make_manager(
    hass: HomeAssistant, channel: Pages, listed: list[int], *, live: bool = True
) -> tuple[VacuumManager, FakeCoordinator]:
    api = make_properties_api(FakeStatus(**IDLE), live=live)
    api.command = channel
    api.clean_summary.records = listed
    core = FakeCoordinator(api, DUID)
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    return VacuumManager(hass, entry, core), core


async def test_cancelled_multi_page_read_stores_nothing(
    hass: HomeAssistant, hass_storage: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    channel = Pages()
    api = make_properties_api()
    api.command = channel
    api.clean_summary.records = [BASE]
    history = await load(hass, RawCommandSource(api))
    await history.async_fetch_next()
    fetch = hass.async_create_task(history.async_fetch_next())
    await cancelled()
    assert channel.offsets == [0, 2]
    fetch.cancel()
    with pytest.raises(asyncio.CancelledError):
        await fetch
    assert history.timeline(BASE) is None
    assert history.wants_timeline(BASE)  # not a failure
    assert f"timeline of record {BASE} request abandoned" in caplog.text
    # The next job reads it from the start.
    channel.gate = None
    await history.async_fetch_next()
    assert channel.offsets == [0, 2, 0, 2]
    assert len(history.timeline(BASE) or ()) == 3
    await history.async_stop()


async def test_a_new_clean_lets_a_timeline_read_run_and_a_stop_abandons_it(
    hass: HomeAssistant, hass_storage: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    channel = Pages()
    manager, core = make_manager(hass, channel, [BASE])
    await manager.async_start()
    assert "Vacuum ...1234 reports history timelines: True" in caplog.text
    await poll(hass, core)  # the record
    assert channel.offsets == []  # one history request per update
    core.poll()
    await cancelled()
    assert channel.offsets == [0, 2]
    core.poll(**ACTIVE)
    await cancelled()
    assert "Abandoning" not in caplog.text
    assert "Live timeline of ...1234 waits for the past timeline request" in (
        caplog.messages
    )
    await manager.async_stop()
    assert "Abandoning the past timeline request of ...1234: stop" in caplog.text
    assert f"timeline of record {BASE} request abandoned" in caplog.text
    assert manager.history.timeline(BASE) is None
    assert manager.history.get(BASE) is not None
    assert "timeline" not in stored_items(hass_storage)[BASE]


async def test_a_record_asked_by_a_client_survives_its_abandoned_timeline(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    channel = Pages()
    manager, _ = make_manager(hass, channel, ids(2))
    await manager.async_start()
    wanted = hass.async_create_task(manager.async_get_record(BASE + 1))
    await cancelled()
    assert channel.offsets == [0, 2]
    assert await manager.async_get_record(BASE + 2) is None
    assert (
        f"Record {BASE + 2} of ...1234 not requested: past timeline request in flight"
        in caplog.text
    )
    await manager.async_refresh_live(force=True)  # abandons the timeline read
    assert await wanted == CleanRecordDetail(begin=BASE + 1)
    assert manager.history.timeline(BASE + 1) is None
    await manager.async_stop()


async def test_a_robot_without_either_feature_is_sent_no_detail_request(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    channel = Pages()
    manager, core = make_manager(hass, channel, ids(2), live=False)
    await manager.async_start()
    assert "Vacuum ...1234 reports history timelines: False" in caplog.text
    assert await manager.async_get_record(BASE + 1) is not None
    for _ in range(4):
        await poll(hass, core)
    assert await manager.history.async_ensure(BASE + 1) is not None
    assert [command for command, _ in channel.sent] == ["get_clean_record"] * 2
    await manager.async_stop()


async def test_a_timeline_answer_after_the_stop_is_discarded(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRobot(BASE)

    async def stubborn(begin: int) -> CleanTimeline:
        with contextlib.suppress(asyncio.CancelledError):
            await asyncio.Event().wait()
        return make_timeline(1, begin)

    source.timeline = stubborn
    history = await load(hass, source)
    wanted = hass.async_create_task(history.async_ensure(BASE))
    await cancelled()
    await history.async_stop()
    assert await wanted == CleanRecordDetail(begin=BASE)
    assert history.timeline(BASE) is None
    assert f"timeline of record {BASE} answer discarded after the stop" in caplog.text


# --- through the manager, around a clean --------------------------------------


class LiveRobot(FakeRobot):
    """A robot that also answers the live timeline."""

    supports_live = True
    supports_dust_count = False

    def __init__(self) -> None:
        super().__init__()
        self.current = CleanTimeline(None, [])

    async def live_timeline(self, current: CleanTimeline | None) -> CleanTimeline:
        return self.current

    def watch_map_saves(self, callback: object) -> None:
        return None

    def room_names(self) -> dict[int, str]:
        return {}

    def current_map_flag(self) -> int | None:
        return None

    def known_map_flags(self) -> tuple[int, ...]:
        return ()

    def map_name(self, map_flag: int) -> str | None:
        return None


@pytest.mark.usefixtures("existing")
async def test_the_timeline_of_a_clean_is_read_after_the_dock_work(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core = make_manager(hass, Pages(), [])
    source = LiveRobot()
    manager.source = manager.history.source = source
    await manager.async_start()

    async def update(values: dict[str, Any], seconds: float = 30) -> None:
        clock.now += seconds
        await poll(hass, core, values)

    await update(ACTIVE)
    source.current = CleanTimeline(
        BASE,
        [timeline_event(CleanTimelineEventType.task_end, BASE + 1)],
    )
    source.ids = [BASE]
    await update(RETURNING)
    for _ in range(3):
        await update(DOCKING)
    assert await manager.async_get_record(BASE) is not None
    assert source.requests == [("record", BASE)]
    assert ": 1 timelines pending, fetch waits: the dock still works" in history_log(
        caplog
    )
    await update(IDLE, seconds=200)
    await update(IDLE)
    await update(IDLE)
    assert source.requests == [("record", BASE), ("timeline", BASE), ("record", BASE)]
    await manager.async_stop()


# --- the store ----------------------------------------------------------------


async def test_timelines_survive_a_reload(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    source = FakeRobot(*ids(2))
    source.counts[BASE + 1] = 0
    history = await load(hass, source)
    await drain(history)
    await history.async_stop()
    assert stored_items(hass_storage)[BASE + 2]["timeline"] == raw_steps(2, BASE + 2)

    source.requests.clear()
    history = await load(hass, source)
    assert history.timeline(BASE + 2) == steps(2, BASE + 2)
    assert history.timeline(BASE + 1) == ()
    await drain(history, 3)
    assert source.requests == []
    await history.async_stop()


@pytest.mark.parametrize(
    "damaged",
    [None, "junk", {"t": 1}, [None], [{"t": 1}], [{"t": "x", "i": 1}]],
)
async def test_a_damaged_stored_timeline_drops_only_itself(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    damaged: Any,
) -> None:
    good = raw_steps(1, BASE + 1)
    store(hass_storage, ids(2), timelines={BASE + 1: good, BASE + 2: damaged})
    source = FakeRobot(*ids(2))
    history = await load(hass, source)
    assert cached(history) == [BASE + 2, BASE + 1]
    assert history.timeline(BASE + 1) == steps(1, BASE + 1)
    assert history.timeline(BASE + 2) is None
    assert history.wants_timeline(BASE + 2)
    assert "History of ...1234: 1 unusable timelines dropped" in caplog.text
    assert "unusable entries" not in caplog.text
    await drain(history, 3)
    assert source.requests == [T(2)]
    await history.async_stop()
    assert stored_items(hass_storage)[BASE + 2]["timeline"] == raw_steps(2, BASE + 2)


async def test_a_later_stored_entry_of_an_id_does_not_keep_the_earlier_timeline(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store(hass_storage, ids(1), timelines={BASE + 1: raw_steps(1, BASE + 1)})
    hass_storage[KEY]["data"]["records"].append(
        {"id": BASE + 1, "record": {"begin": BASE + 1}}
    )
    history = await load(hass, FakeRobot(*ids(1)))
    assert history.timeline(BASE + 1) is None
    assert history.wants_timeline(BASE + 1)
    await history.async_stop()


@pytest.mark.parametrize("on_load", [False, True])
async def test_pruned_records_lose_their_timeline(
    hass: HomeAssistant, hass_storage: dict[str, Any], on_load: bool
) -> None:
    source = FakeRobot(*ids(10))
    history = await load(hass, source, retention=20 if on_load else 10)
    await drain(history)
    source.ids.append(BASE + 11)
    await drain(history)
    if on_load:
        await history.async_stop()
        history = await load(hass, source, retention=10)
    assert history.get(BASE + 1) is None
    assert history.timeline(BASE + 1) is None
    assert history.timeline(BASE + 2) is not None
    await history.async_stop()
    assert BASE + 1 not in stored_items(hass_storage)


async def test_an_unlisted_record_keeps_its_timeline(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    data = {1: raw_steps(1, BASE + 1)}
    store(hass_storage, ids(2), reread=ids(2), timelines={BASE + 1: data[1]})
    before = copy.deepcopy(data[1])
    source = FakeRobot()
    history = await load(hass, source)
    await drain(history, 2)  # an empty list: nothing is asked or forgotten
    assert source.requests == []
    source.ids = [BASE + 9]
    await drain(history)
    assert history.timeline(BASE + 1) == steps(1, BASE + 1)
    assert history.timeline(BASE + 2) is None
    assert source.requests == [R(9), T(9)]
    await history.async_stop()
    assert stored_items(hass_storage)[BASE + 1]["timeline"] == before


async def test_a_history_loads_with_a_change_for_its_listeners(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store(hass_storage, [BASE], timelines={BASE: []})
    history = CleanHistory(hass, DUID, FakeRobot(BASE), 30)
    seen: list[Any] = []
    history.add_change_listener(lambda: seen.append(history.timeline(BASE)))
    await history.async_load()
    assert seen == [()]
    await history.async_stop()
