"""The per-vacuum clean history: cache, gentle backfill and persistence."""

import asyncio
import contextlib
import copy
import hashlib
import logging
from datetime import timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import EVENT_HOMEASSISTANT_FINAL_WRITE
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util.file import WriteError
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed
from roborock import RoborockStateCode

from custom_components.roborock_dashboard import history as history_module
from custom_components.roborock_dashboard import history_file as history_file_module
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard import record_retries as record_retries_module
from custom_components.roborock_dashboard.const import DOMAIN, MAX_RETENTION
from custom_components.roborock_dashboard.history import CleanHistory
from custom_components.roborock_dashboard.history_entry import HistoryEntry
from custom_components.roborock_dashboard.history_file import history_store_key
from custom_components.roborock_dashboard.history_jobs import HistoryJob
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import CleanRecordDetail
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_properties_api,
    make_timeline,
)
from tests.timeline_helpers import BASE

PACKAGE = "custom_components.roborock_dashboard"
DUID = "duid-history-1234"
KEY = history_store_key(DUID)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """A controllable ``time`` for the retry delay and the tail of a clean."""
    fake = SimpleNamespace(now=5000.0)
    fake.monotonic = lambda: fake.now
    monkeypatch.setattr(history_module, "time", fake)
    monkeypatch.setattr(manager_module, "time", fake)
    return fake


class FakeRecords:
    """The record side of a ``CleanDataSource``, of a robot without timelines."""

    supports_history = False
    supports_past_maps = False
    dock_has_tray = False

    def __init__(self, *ids: int) -> None:
        self.ids = list(ids)
        self.calls: list[int] = []
        self.failing: set[int] = set()
        # A record whose begin is not the requested id.
        self.begins: dict[int, int] = {}
        self.gate: asyncio.Event | None = None
        self.cancelled = False
        # Whether the robot's summary was read and says it has no cleans.
        self.no_cleans = False

    def record_ids(self) -> list[int]:
        return sorted(self.ids, reverse=True)

    def lists_no_cleans(self) -> bool:
        return self.no_cleans and not self.ids

    async def record(self, record_id: int) -> CleanRecordDetail:
        self.calls.append(record_id)
        if self.gate is not None:
            try:
                await self.gate.wait()
            except asyncio.CancelledError:
                self.cancelled = True
                raise
        if record_id in self.failing:
            raise TimeoutError("SECRET-TOKEN-1f9d")
        return CleanRecordDetail(begin=self.begins.get(record_id, record_id))


def ids(count: int, first: int = 1) -> list[int]:
    """``count`` record ids, oldest first."""
    return [BASE + number for number in range(first, first + count)]


async def load(
    hass: HomeAssistant,
    source: Any,
    *,
    retention: int = 30,
    duid: str = DUID,
) -> CleanHistory:
    history = CleanHistory(hass, duid, source, retention)
    await history.async_load()
    return history


def listen(history: CleanHistory) -> list[tuple[list[int], bool]]:
    """Record the ids and the silent flag of every notification."""
    calls: list[tuple[list[int], bool]] = []
    history.add_listener(
        lambda new, silent: calls.append(([e.record_id for e in new], silent))
    )
    return calls


async def drain(history: CleanHistory, limit: int = 50) -> None:
    for _ in range(limit):
        await history.async_fetch_next()


def cached(history: CleanHistory) -> list[int]:
    return [entry.record_id for entry in history.entries()]


def stored_ids(hass_storage: dict[str, Any], key: str = KEY) -> list[int]:
    return [item["id"] for item in hass_storage[key]["data"]["records"]]


async def fire_save_delay(hass: HomeAssistant, freezer: FrozenDateTimeFactory) -> None:
    """Let the time of any delayed save pass."""
    freezer.tick(timedelta(seconds=60))
    async_fire_time_changed(hass)
    await hass.async_block_till_done(wait_background_tasks=True)


def test_store_key_holds_a_hash_of_the_device_id() -> None:
    digest = hashlib.sha256(DUID.encode()).hexdigest()[:16]
    assert history_store_key(DUID) == f"roborock_dashboard.history.{digest}"
    assert DUID not in history_store_key(DUID)
    assert history_store_key("another") != history_store_key(DUID)


@pytest.mark.parametrize("listed", [None, []])
async def test_no_ids_no_request_and_nothing_stored(
    hass: HomeAssistant, hass_storage: dict[str, Any], listed: list[int] | None
) -> None:
    source = FakeRecords()
    if listed is None:
        source.record_ids = lambda: []  # the source turns None into no ids
    history = await load(hass, source)
    assert await history.async_fetch_next() is None
    await history.async_stop()
    assert source.calls == []
    assert history.records() == []
    assert KEY not in hass_storage


async def test_a_broken_summary_is_treated_as_no_ids(hass: HomeAssistant) -> None:
    source = FakeRecords()

    def broken() -> list[int]:
        raise AttributeError("clean_summary")

    source.record_ids = broken
    history = await load(hass, source)
    assert await history.async_fetch_next() is None
    assert source.calls == []
    await history.async_stop()


async def test_one_request_per_call_newest_first_and_cached_ids_skipped(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(*ids(3))
    history = await load(hass, source)
    record = await history.async_fetch_next()
    assert record == CleanRecordDetail(begin=BASE + 3)
    assert source.calls == [BASE + 3]
    await history.async_fetch_next()
    await history.async_fetch_next()
    assert await history.async_fetch_next() is None
    assert source.calls == [BASE + 3, BASE + 2, BASE + 1]
    assert [r.begin for r in history.records()] == [BASE + 3, BASE + 2, BASE + 1]
    assert history.get(BASE + 2) == CleanRecordDetail(begin=BASE + 2)
    assert history.get(BASE + 99) is None
    assert history.entries()[0] == HistoryEntry(
        BASE + 3, CleanRecordDetail(begin=BASE + 3)
    )
    await history.async_stop()


async def test_first_fill_is_silent_and_later_cleans_are_not(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(*ids(3))
    history = await load(hass, source)
    calls = listen(history)
    await drain(history)
    assert calls == [([BASE + 3], True), ([BASE + 2], True), ([BASE + 1], True)]

    source.ids.append(BASE + 4)
    await drain(history)
    assert calls[3:] == [([BASE + 4], False)]
    await history.async_stop()


async def test_a_clean_finished_during_the_first_fill_is_announced(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(*ids(3))
    history = await load(hass, source)  # the backlog is what is listed now
    calls = listen(history)
    source.ids.append(BASE + 4)
    await drain(history)
    assert calls[0] == ([BASE + 4], False)
    assert [silent for _, silent in calls[1:]] == [True, True, True]
    await history.async_stop()


async def test_cleans_caught_up_on_are_fetched_oldest_first(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(*ids(1))
    history = await load(hass, source)
    await drain(history)
    await history.async_stop()

    source = FakeRecords(*ids(4))  # three cleans finished while we were away
    history = await load(hass, source)
    calls = listen(history)
    await drain(history)
    assert source.calls == ids(3, first=2)
    assert calls == [([record_id], False) for record_id in ids(3, first=2)]
    await history.async_stop()


async def test_new_cleans_go_before_the_backlog_which_stays_newest_first(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(*ids(3))
    history = await load(hass, source)
    calls = listen(history)
    await history.async_fetch_next()  # the first fill is under way
    source.ids.extend(ids(2, first=4))
    await drain(history)
    assert source.calls == [BASE + 3, BASE + 4, BASE + 5, BASE + 2, BASE + 1]
    assert [silent for _, silent in calls] == [True, False, False, True, True]
    await history.async_stop()


async def test_a_failing_new_clean_does_not_hold_back_newer_ones(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    source = FakeRecords(*ids(2))
    history = await load(hass, source)
    await history.async_fetch_next()  # one of the backlog is still missing
    calls = listen(history)
    source.ids.extend(ids(3, first=3))
    source.failing = {BASE + 3}
    source.calls.clear()
    await drain(history)
    assert source.calls == [BASE + 3, BASE + 4, BASE + 5, BASE + 1]
    # Once it is due again it is asked first and, arriving late, announced late.
    clock.now += 1800
    source.failing = set()
    await drain(history)
    assert source.calls[4:] == [BASE + 3]
    assert [entry for entry in calls if not entry[1]] == [
        ([record_id], False) for record_id in (BASE + 4, BASE + 5, BASE + 3)
    ]
    await history.async_stop()


async def test_backlog_is_taken_when_the_list_first_appears(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords()
    history = await load(hass, source)
    calls = listen(history)
    source.ids = ids(2)
    history.async_observe()
    source.ids.append(BASE + 3)
    await drain(history)
    assert calls == [([BASE + 3], False), ([BASE + 2], True), ([BASE + 1], True)]
    await history.async_stop()


async def test_a_robot_without_cleans_gets_an_empty_backlog_and_its_first_clean_is_news(
    hass: HomeAssistant, hass_storage: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords()
    source.no_cleans = True
    history = await load(hass, source)
    calls = listen(history)
    history.async_observe()
    history.async_observe()
    assert history.complete
    source.ids = ids(1)
    await drain(history)
    assert calls == [([BASE + 1], False)]
    await history.async_stop()
    assert stored_ids(hass_storage) == [BASE + 1]
    line = ": new history, the robot lists no cleans, the backlog is empty"
    assert history_log(caplog).count(line) == 1


async def test_an_empty_backlog_survives_a_restart(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    source = FakeRecords()
    source.no_cleans = True
    history = await load(hass, source)
    history.async_observe()
    await history.async_stop()
    assert hass_storage[KEY]["data"]["known"] == []

    # The robot does not list its first clean yet when the history is loaded.
    source = FakeRecords()
    history = await load(hass, source)
    calls = listen(history)
    history.async_observe()
    source.ids = ids(1)
    await drain(history)
    assert calls == [([BASE + 1], False)]
    await history.async_stop()


@pytest.mark.parametrize(
    "summary",
    ["not read", "unreadable", "broken"],
)
async def test_no_backlog_without_a_summary_that_says_there_are_no_cleans(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    summary: str,
) -> None:
    source = FakeRecords()
    if summary == "unreadable":
        source.no_cleans = True  # it would say so, but the list cannot be read

        def unreadable() -> list[int]:
            raise AttributeError("clean_summary")

        source.record_ids = unreadable
    elif summary == "broken":

        def broken() -> bool:
            raise AttributeError("clean_count")

        source.lists_no_cleans = broken
    history = await load(hass, source)
    history.async_observe()
    history.async_observe()
    assert not history.complete
    await history.async_stop()
    assert KEY not in hass_storage
    assert not any("backlog" in line for line in history_log(caplog))
    unreadable = "Clean count of ...1234 unreadable: AttributeError"
    expected = 1 if summary == "broken" else 0
    assert caplog.messages.count(unreadable) == expected

    # The first clean listed is then the backlog, as before.
    source = FakeRecords(*ids(1))
    history = await load(hass, source)
    calls = listen(history)
    await drain(history)
    assert calls == [([BASE + 1], True)]
    await history.async_stop()


async def test_restart_loads_the_cache_and_fetches_only_what_is_missing(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    source = FakeRecords(*ids(4))
    history = await load(hass, source)
    await history.async_fetch_next()
    await history.async_fetch_next()
    await history.async_stop()  # in the middle of the first fill
    assert stored_ids(hass_storage) == [BASE + 4, BASE + 3]

    source = FakeRecords(*ids(5))  # a clean finished while we were away
    history = await load(hass, source)
    calls = listen(history)
    assert cached(history) == [BASE + 4, BASE + 3]
    assert history.get(BASE + 3) == CleanRecordDetail(begin=BASE + 3)
    await drain(history)
    assert source.calls == [BASE + 5, BASE + 2, BASE + 1]
    # The new clean is announced once; the rest of the first fill stays silent.
    assert calls == [([BASE + 5], False), ([BASE + 2], True), ([BASE + 1], True)]
    await history.async_stop()

    source = FakeRecords(*ids(5))
    history = await load(hass, source)
    calls = listen(history)
    await drain(history)
    assert (source.calls, calls) == ([], [])
    await history.async_stop()


async def test_a_cache_without_records_still_counts_as_existing(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    history = await load(hass, FakeRecords(*ids(2)))
    await history.async_stop()  # nothing was fetched yet
    assert stored_ids(hass_storage) == []

    history = await load(hass, FakeRecords(*ids(3)))
    calls = listen(history)
    await drain(history)
    assert [silent for _, silent in calls] == [False, True, True]
    await history.async_stop()


async def test_record_whose_begin_differs_is_keyed_by_the_requested_id(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(BASE)
    source.begins[BASE] = BASE + 2
    history = await load(hass, source)
    new: list[HistoryEntry] = []
    history.add_listener(lambda entries, silent: new.extend(entries))
    await drain(history)
    assert new == [HistoryEntry(BASE, CleanRecordDetail(begin=BASE + 2))]
    assert history.get(BASE) == CleanRecordDetail(begin=BASE + 2)
    assert history.get(BASE + 2) is None
    await history.async_stop()

    history = await load(hass, source)
    await drain(history)
    assert source.calls == [BASE]
    await history.async_stop()


async def test_retention_keeps_the_newest_and_never_refetches_pruned_ids(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    source = FakeRecords(*ids(15))
    history = await load(hass, source, retention=10)
    await drain(history)
    newest = list(reversed(ids(10, first=6)))
    assert source.calls == newest
    assert cached(history) == newest

    source.ids.append(BASE + 16)
    await drain(history)
    assert source.calls[10:] == [BASE + 16]
    assert cached(history) == list(reversed(ids(10, first=7)))
    await history.async_stop()
    assert stored_ids(hass_storage) == cached(history)


async def test_records_the_robot_dropped_still_count_towards_retention(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(*ids(10, first=11))
    history = await load(hass, source, retention=10)
    await drain(history)
    source.ids = ids(5)  # only older ids are listed now
    await drain(history)
    assert len(source.calls) == 10
    await history.async_stop()


async def test_changed_retention_prunes_on_load_and_refills_silently(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    source = FakeRecords(*ids(11))
    history = await load(hass, source)
    await drain(history)
    source.ids.append(BASE + 12)
    await drain(history)  # an announced record
    await history.async_stop()

    source.ids.extend(ids(10, first=13))
    history = await load(hass, source, retention=10)
    assert cached(history) == list(reversed(ids(10, first=3)))
    await drain(history)
    await history.async_stop()
    assert stored_ids(hass_storage) == list(reversed(ids(10, first=13)))

    source.calls.clear()
    history = await load(hass, source)
    calls = listen(history)
    await drain(history)
    assert source.calls == list(reversed(ids(12)))
    # Records that were cached before are never announced again.
    assert [silent for _, silent in calls] == [True] * 12
    await history.async_stop()


async def test_failing_id_is_retried_after_thirty_minutes_three_times(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(*ids(2))
    source.failing = {BASE + 2}
    history = await load(hass, source)
    assert await history.async_fetch_next() is None
    await history.async_fetch_next()  # the next id is not held up
    assert source.calls == [BASE + 2, BASE + 1]
    for _ in range(3):
        clock.now += 1799
        assert await history.async_fetch_next() is None
        clock.now += 1
        await history.async_fetch_next()
    assert source.calls.count(BASE + 2) == 4  # the first try and three retries
    assert f"record {BASE + 2} failed (attempt 4): TimeoutError" in caplog.text
    assert "SECRET" not in caplog.text
    assert DUID not in caplog.text
    assert [r for r in caplog.records if r.levelno >= logging.WARNING] == []
    await history.async_stop()


async def test_a_given_up_record_is_asked_again_every_six_hours(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(*ids(2))
    source.failing = {BASE + 2}
    history = await load(hass, source)
    calls = listen(history)
    changes: list[bool] = []
    history.add_change_listener(lambda: changes.append(history.complete))
    await drain(history, 2)
    for _ in range(3):
        clock.now += 1800
        await drain(history, 2)
    assert source.calls.count(BASE + 2) == 4
    assert history.complete
    assert changes == [False, True]  # the other record, then complete
    caplog.clear()
    # Not before six hours after the last failure, however many updates come.
    clock.now += 21599
    await drain(history)
    assert source.calls.count(BASE + 2) == 4
    assert history_log(caplog) == []
    clock.now += 1
    assert history.complete  # also while it is due again
    await drain(history)
    assert source.calls.count(BASE + 2) == 5  # one request, then six hours again
    assert history.complete
    assert changes == [False, True]
    assert history_log(caplog) == [
        f": record {BASE + 2} was given up; asking again",
        f": fetching record {BASE + 2}",
        f": record {BASE + 2} failed (attempt 5): TimeoutError",
        f": giving up on record {BASE + 2} after 5 attempts; it is asked again in "
        "6 hours at the earliest, or when a client opens it",
    ]
    clock.now += 21600
    source.failing = set()
    await drain(history)
    assert source.calls.count(BASE + 2) == 6
    assert calls == [([BASE + 1], True), ([BASE + 2], True)]
    assert hass.data[record_retries_module.FAILURES][KEY] == {}
    assert "SECRET" not in caplog.text
    assert DUID not in caplog.text
    assert [r for r in caplog.records if r.levelno >= logging.WARNING] == []
    await history.async_stop()


async def test_retry_limit_holds_across_reloads_and_success_clears_it(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    source = FakeRecords(BASE)
    source.failing = {BASE}
    history = await load(hass, source)
    await history.async_fetch_next()
    await history.async_stop()

    history = await load(hass, source)  # as after an options change
    await history.async_fetch_next()
    assert source.calls == [BASE]
    clock.now += 1800
    source.failing = set()
    assert await history.async_fetch_next() is not None
    assert source.calls == [BASE, BASE]
    assert hass.data[record_retries_module.FAILURES][KEY] == {}
    await history.async_stop()


async def test_the_failed_record_of_the_first_fill_stays_silent(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    source = FakeRecords(BASE)
    source.failing = {BASE}
    history = await load(hass, source)
    calls = listen(history)
    await history.async_fetch_next()
    clock.now += 1800
    source.failing = set()
    await history.async_fetch_next()
    assert calls == [([BASE], True)]
    await history.async_stop()


def ours(caplog: pytest.LogCaptureFixture, text: str) -> list[logging.LogRecord]:
    return [
        r
        for r in caplog.records
        if r.name.startswith(PACKAGE) and text in r.getMessage()
    ]


@pytest.mark.parametrize(
    "data",
    [
        ["foreign"],
        "text",
        {},
        {"records": {}, "known": []},
        {"records": [], "known": 7},
    ],
)
async def test_a_foreign_content_is_replaced_by_a_new_history(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    data: Any,
) -> None:
    hass_storage[KEY] = {"key": KEY, "version": 1, "minor_version": 1, "data": data}
    source = FakeRecords(BASE)
    history = await load(hass, source)
    calls = listen(history)
    assert history.records() == []
    assert [r.levelno for r in ours(caplog, "starting empty")] == [logging.DEBUG]
    assert [r for r in ours(caplog, "") if r.levelno >= logging.WARNING] == []
    await drain(history)
    assert calls == [([BASE], True)]
    await history.async_stop()
    assert stored_ids(hass_storage) == [BASE]


async def assert_kept_and_never_written(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Run a history over a store that cannot be read."""
    source = FakeRecords(*ids(2))
    history = await load(hass, source, retention=10)
    calls = listen(history)
    assert history.records() == []
    await drain(history, 3)
    await fire_save_delay(hass, freezer)
    # The history works in memory for this run, silently as a new one.
    assert cached(history) == list(reversed(ids(2)))
    assert [silent for _, silent in calls] == [True, True]
    await history.async_stop()
    unreadable = ours(caplog, "unreadable")
    assert [r.levelno for r in unreadable] == [logging.DEBUG]
    assert "the file is kept and nothing is saved" in unreadable[0].getMessage()
    assert ours(caplog, "writing") == []
    assert ours(caplog, "stopped (the stored file is kept)")
    assert [r for r in ours(caplog, "") if r.levelno >= logging.WARNING] == []


@pytest.mark.parametrize(
    "stored",
    [
        {"version": 99, "data": {"records": [], "known": [], "new": 1}},
        {"version": 0, "data": {"records": [], "known": []}},
        {"version": 1},
    ],
)
async def test_a_store_of_another_version_is_not_overwritten(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    freezer: FrozenDateTimeFactory,
    stored: dict[str, Any],
) -> None:
    hass_storage[KEY] = {"key": KEY, "minor_version": 1} | stored
    before = copy.deepcopy(hass_storage[KEY])
    await assert_kept_and_never_written(hass, caplog, freezer)
    assert hass_storage[KEY] == before


async def test_a_store_that_cannot_be_read_is_not_overwritten(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    writes: list[str] = []

    async def failing_load(self: Any) -> None:
        raise HomeAssistantError("disk")

    async def save(self: Any, data: Any) -> None:
        writes.append("save")

    monkeypatch.setattr(history_file_module.Store, "async_load", failing_load)
    monkeypatch.setattr(history_file_module.Store, "async_save", save)
    monkeypatch.setattr(
        history_file_module.Store,
        "async_delay_save",
        lambda *args: writes.append("delay"),
    )
    await assert_kept_and_never_written(hass, caplog, freezer)
    assert writes == []


async def test_a_store_written_by_0_4_1_loads_and_a_second_read_keeps_its_shape(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    """The literal shape of 0.4.1: every record field, ``known`` and ``reread``."""
    empty = dict.fromkeys(
        (
            "end duration area error complete start_type clean_type finish_reason "
            "dust_collection_status avoid_count wash_count map_flag cleaned_area "
            "clean_times manual_replenish dirty_replenish task_id extra_time "
            "sub_source wash_time clean_mop has_omission is_replenish area_ids "
            "raw_start_type raw_clean_type raw_finish_reason"
        ).split()
    )
    full = empty | {
        "begin": BASE + 1,
        "end": BASE + 601,
        "duration": 600,
        "area": 12_500_000,
        "complete": 1,
        "area_ids": [3, 4],
    }
    data = {
        "records": [
            {"id": BASE + 1, "record": full},
            {"id": BASE, "record": empty | {"begin": BASE}},
        ],
        "known": [BASE + 1, BASE],
        "reread": [BASE + 1],
    }
    stored = {"key": KEY, "version": 1, "minor_version": 1, "data": data}
    hass_storage[KEY] = copy.deepcopy(stored)
    history = await load(hass, FakeRecords(BASE, BASE + 1))
    assert cached(history) == [BASE + 1, BASE]
    assert history.complete
    # The second read of the stored id saves the history.
    await history.async_fetch_next()
    await history.async_stop()
    written = hass_storage[KEY]
    assert (written["key"], written["version"], written["minor_version"]) == (KEY, 1, 1)
    assert written["data"]["known"] == data["known"]
    assert written["data"]["reread"] == []
    assert written["data"]["records"] == [
        {"id": BASE + 1, "record": empty | {"begin": BASE + 1}},
        data["records"][1],
    ]


async def test_unusable_entries_are_dropped_and_the_rest_is_kept(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    good = {"id": BASE, "record": {"begin": BASE, "new_key": 1}}
    hass_storage[KEY] = {
        "key": KEY,
        "version": 1,
        "minor_version": 1,
        "data": {
            "records": [
                good,
                "junk",
                {"id": "1", "record": {"begin": BASE}},
                {"id": True, "record": {"begin": BASE}},
                {"id": BASE + 1},
                {"id": BASE + 2, "record": {"begin": 0}},
            ],
            # JSON's true and false are not the ids 1 and 0.
            "known": [BASE, BASE + 1, BASE + 2, "junk", [1], None, True, False],
        },
    }
    source = FakeRecords(*ids(3, first=0))
    history = await load(hass, source)
    calls = listen(history)
    assert cached(history) == [BASE]
    assert "History of ...1234: 5 unusable entries dropped" in caplog.text
    await drain(history)
    assert calls == [([BASE + 2], True), ([BASE + 1], True)]
    await history.async_stop()
    assert hass_storage[KEY]["data"]["known"] == [BASE + 2, BASE + 1, BASE]


async def test_the_known_ids_written_are_the_newest_that_fit(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    """A store that knows more ids than kept writes back only the newest."""
    known = list(range(BASE, BASE + MAX_RETENTION + 5))
    data = {"records": [], "known": known}
    hass_storage[KEY] = {"key": KEY, "version": 1, "minor_version": 1, "data": data}
    history = await load(hass, FakeRecords(BASE + MAX_RETENTION + 4))
    await history.async_fetch_next()
    await history.async_stop()
    written = hass_storage[KEY]["data"]["known"]
    assert written == sorted(known, reverse=True)[:MAX_RETENTION]


async def test_changes_are_saved_with_a_delay(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    freezer: FrozenDateTimeFactory,
) -> None:
    history = await load(hass, FakeRecords(BASE))
    await history.async_fetch_next()
    assert KEY not in hass_storage
    await fire_save_delay(hass, freezer)
    assert stored_ids(hass_storage) == [BASE]
    assert hass_storage[KEY]["data"]["known"] == [BASE]
    await history.async_stop()


async def test_stop_writes_the_pending_save_at_once(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    freezer: FrozenDateTimeFactory,
) -> None:
    history = await load(hass, FakeRecords(BASE))
    await history.async_fetch_next()
    await history.async_stop()
    assert stored_ids(hass_storage) == [BASE]
    del hass_storage[KEY]
    await history.async_stop()  # again: nothing more is written
    await fire_save_delay(hass, freezer)
    assert KEY not in hass_storage


async def test_stop_writes_again_after_a_delayed_write(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    freezer: FrozenDateTimeFactory,
) -> None:
    history = await load(hass, FakeRecords(BASE))
    await history.async_fetch_next()
    await fire_save_delay(hass, freezer)  # handed to the store
    del hass_storage[KEY]
    # The store may still be writing it; only a save of our own can tell.
    await history.async_stop()
    assert stored_ids(hass_storage) == [BASE]
    del hass_storage[KEY]
    await history.async_stop()
    assert KEY not in hass_storage


async def test_stop_waits_for_a_delayed_write_in_progress(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    source = FakeRecords(BASE)
    history = await load(hass, source)
    await history.async_fetch_next()
    await fire_save_delay(hass, freezer)
    source.ids.append(BASE + 1)
    await history.async_fetch_next()  # a new clean, announced

    write = history_file_module.Store._async_write_data
    writing, finish = asyncio.Event(), asyncio.Event()

    async def slow_write(store: Any, *args: Any) -> None:
        # Like the real store: the data is taken first, the file is written later.
        data = args[-1]
        if "data_func" in data:
            data["data"] = data.pop("data_func")()
        writing.set()
        await finish.wait()
        await write(store, *args)

    monkeypatch.setattr(history_file_module.Store, "_async_write_data", slow_write)
    freezer.tick(timedelta(seconds=60))
    async_fire_time_changed(hass)
    await writing.wait()
    assert stored_ids(hass_storage) == [BASE]  # the old file

    stopping = hass.async_create_task(history.async_stop())
    for _ in range(5):
        await asyncio.sleep(0)
    assert not stopping.done()  # or a reload would load the old file
    finish.set()
    await stopping
    assert stored_ids(hass_storage) == [BASE + 1, BASE]

    history = await load(hass, source)
    calls = listen(history)
    await drain(history)
    assert calls == []
    await history.async_stop()


async def _no_write(store: Any, *args: Any) -> None:
    raise WriteError("read-only file system")


async def test_a_write_that_failed_is_not_reported_as_written(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """``Store.async_save`` only logs a failed write: the file is read back."""
    history = await load(hass, FakeRecords(BASE))
    await history.async_fetch_next()
    with monkeypatch.context() as patched:
        patched.setattr(history_file_module.Store, "_async_write_data", _no_write)
        await history.async_stop()
    assert KEY not in hass_storage
    assert not ours(caplog, "stopped (changes written)")
    assert ours(caplog, "stopped (changes not written: the write failed)")

    # The changes stayed pending: the next stop writes them.
    await history.async_stop()
    assert stored_ids(hass_storage) == [BASE]
    assert ours(caplog, "stopped (changes written)")


async def test_a_read_back_that_fails_is_logged_by_its_type_only(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    history = await load(hass, FakeRecords(BASE))
    await history.async_fetch_next()

    async def unreadable(store: Any) -> None:
        raise OSError("SECRET-TOKEN-1f9d")

    monkeypatch.setattr(history_file_module.Store, "async_load", unreadable)
    await history.async_stop()
    assert ours(caplog, "stopped (changes not written: OSError)")
    assert "SECRET-TOKEN-1f9d" not in caplog.text


async def test_while_stopping_the_write_is_left_to_the_final_write(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The store holds the data and writes it at the end: no read-back."""
    history = await load(hass, FakeRecords(BASE))
    await history.async_fetch_next()
    hass.set_state(CoreState.stopping)
    await history.async_stop()
    assert KEY not in hass_storage
    assert ours(caplog, "stopped (changes left to Home Assistant's final write)")

    hass.set_state(CoreState.final_write)
    hass.bus.async_fire(EVENT_HOMEASSISTANT_FINAL_WRITE)
    await hass.async_block_till_done()
    assert stored_ids(hass_storage) == [BASE]


async def test_a_write_that_fails_as_home_assistant_stops_is_not_left_to_it(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The store has given up the data by then: the final write has none."""
    history = await load(hass, FakeRecords(BASE))
    await history.async_fetch_next()

    async def stops_then_fails(store: Any, *args: Any) -> None:
        hass.set_state(CoreState.stopping)
        raise WriteError("read-only file system")

    monkeypatch.setattr(
        history_file_module.Store, "_async_write_data", stops_then_fails
    )
    await history.async_stop()
    assert ours(caplog, "stopped (changes not written: the write failed)")
    assert not ours(caplog, "final write")


async def test_stop_writes_nothing_when_nothing_changed(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    history = await load(hass, FakeRecords())
    await history.async_stop()
    assert KEY not in hass_storage
    assert ours(caplog, "stopped (nothing to write)")


async def test_a_reload_without_changes_writes_nothing(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    history = await load(hass, FakeRecords(BASE))
    await history.async_stop()
    hass_storage[KEY]["data"]["mark"] = 1  # a write would drop it
    history = await load(hass, FakeRecords(BASE))
    await history.async_stop()
    assert hass_storage[KEY]["data"]["mark"] == 1


async def test_stop_during_a_fetch_leaves_no_task_and_writes_nothing_after(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    freezer: FrozenDateTimeFactory,
) -> None:
    source = FakeRecords(*ids(2))
    history = await load(hass, source)
    calls = listen(history)
    source.gate = asyncio.Event()
    fetch = hass.async_create_task(history.async_fetch_next())
    waiter = hass.async_create_task(history.async_ensure(BASE + 1))
    await asyncio.sleep(0)
    assert source.calls == [BASE + 2]

    await history.async_stop()
    assert source.cancelled
    assert await fetch is None
    assert await waiter is None
    written = dict(hass_storage[KEY])
    source.gate.set()
    await fire_save_delay(hass, freezer)
    assert hass_storage[KEY] == written
    assert source.calls == [BASE + 2]
    assert calls == []
    assert await history.async_fetch_next() is None
    assert await history.async_ensure(BASE + 1) is None
    history.async_observe()


async def test_a_request_that_ignores_the_cancellation_is_discarded(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(BASE)

    async def stubborn(record_id: int) -> CleanRecordDetail:
        with contextlib.suppress(asyncio.CancelledError):
            await asyncio.Event().wait()
        return CleanRecordDetail(begin=record_id)

    source.record = stubborn
    history = await load(hass, source)
    fetch = hass.async_create_task(history.async_fetch_next())
    await asyncio.sleep(0)
    await history.async_stop()
    assert await fetch is None
    assert history.records() == []


async def test_a_cancelled_caller_cancels_its_request_and_counts_no_failure(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(BASE)
    source.gate = asyncio.Event()
    history = await load(hass, source)
    fetch = hass.async_create_task(history.async_fetch_next())
    await asyncio.sleep(0)
    fetch.cancel()
    with pytest.raises(asyncio.CancelledError):
        await fetch
    assert source.cancelled
    source.gate = None
    assert await history.async_fetch_next() is not None
    await history.async_stop()


async def test_stop_while_loading_writes_nothing(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    freezer: FrozenDateTimeFactory,
) -> None:
    gate = asyncio.Event()

    async def slow_load(self: Any) -> None:
        await gate.wait()

    monkeypatch.setattr(history_file_module.Store, "async_load", slow_load)
    source = FakeRecords(BASE)
    history = CleanHistory(hass, DUID, source, 30)
    loading = hass.async_create_task(history.async_load())
    await asyncio.sleep(0)
    assert await history.async_fetch_next() is None  # not loaded yet
    assert await history.async_ensure(BASE) is None
    history.async_observe()
    await history.async_stop()
    gate.set()
    await loading
    await fire_save_delay(hass, freezer)
    assert source.calls == []
    assert KEY not in hass_storage


async def test_ensure_reads_the_cache_first_and_fetches_once(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(*ids(3))
    history = await load(hass, source)
    source.gate = asyncio.Event()
    first = hass.async_create_task(history.async_ensure(BASE + 1))
    await asyncio.sleep(0)
    # One request at a time: neither another caller nor the fill waits for it.
    assert await history.async_ensure(BASE + 2) is None
    assert f": record {BASE + 2} not requested: record request in flight" in (
        history_log(caplog)
    )
    assert await history.async_fetch_next() is None
    source.gate.set()
    assert await first == CleanRecordDetail(begin=BASE + 1)
    assert await history.async_ensure(BASE + 1) == await first
    assert source.calls == [BASE + 1]
    await history.async_stop()


async def test_ensure_sends_nothing_for_unlisted_or_blocked_ids(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    source = FakeRecords(BASE)
    source.failing = {BASE}
    history = await load(hass, source)
    assert await history.async_ensure(BASE + 77) is None
    assert source.calls == []
    assert await history.async_ensure(BASE) is None
    assert await history.async_ensure(BASE) is None
    assert source.calls == [BASE]
    await history.async_stop()


async def test_ensure_beyond_retention_returns_the_record_without_keeping_it(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(*ids(11))
    history = await load(hass, source, retention=10)
    await drain(history)
    calls = listen(history)
    assert await history.async_ensure(BASE + 1) == CleanRecordDetail(begin=BASE + 1)
    assert history.get(BASE + 1) is None
    assert calls == []
    await history.async_stop()


async def test_listeners_can_be_removed_and_a_broken_one_is_contained(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    history = await load(hass, FakeRecords(*ids(2)))

    def broken(new: tuple[HistoryEntry, ...], silent: bool) -> None:
        raise RuntimeError("listener bug")

    history.add_listener(broken)
    removed: list[Any] = []
    remove = history.add_listener(lambda *args: removed.append(args))
    calls = listen(history)
    await history.async_fetch_next()
    remove()
    remove()
    await history.async_fetch_next()
    assert (len(removed), len(calls)) == (1, 2)
    assert "A clean history listener failed" in caplog.text
    await history.async_stop()


async def test_two_vacuums_are_independent(
    hass: HomeAssistant, hass_storage: dict[str, Any], clock: SimpleNamespace
) -> None:
    one, two = FakeRecords(BASE), FakeRecords(BASE)
    one.failing = {BASE}
    first = await load(hass, one, duid="vacuum-one")
    second = await load(hass, two, duid="vacuum-two")
    await first.async_fetch_next()
    assert await second.async_fetch_next() is not None
    await first.async_stop()
    await second.async_stop()
    assert stored_ids(hass_storage, history_store_key("vacuum-one")) == []
    assert stored_ids(hass_storage, history_store_key("vacuum-two")) == [BASE]


# --- filled by the manager from core updates ---------------------------------


class FakeRobot:
    """The command channel of a robot: record requests and empty timelines.

    ``timelines`` counts the reads of the live timeline; those of past cleans
    are answered with a timeline without steps.
    """

    def __init__(self) -> None:
        self.records: list[int] = []
        self.failing = False
        self.timelines = 0
        self.record_gate: asyncio.Event | None = None
        self.timeline_gate: asyncio.Event | None = None
        self.cancelled = False

    async def send(self, command: str, params: Any) -> Any:
        if command == "get_clean_detail":
            return {}
        if command != "get_clean_record":
            self.timelines += 1
            if self.timeline_gate is not None:
                await self.timeline_gate.wait()
            return {}
        self.records.append(params[0])
        if self.record_gate is not None:
            try:
                await self.record_gate.wait()
            except asyncio.CancelledError:
                self.cancelled = True
                raise
        if self.failing:
            raise TimeoutError
        return [{"begin": params[0]}]


def make_manager(
    hass: HomeAssistant,
    listed: list[int] | None,
    *,
    status: FakeStatus | None = None,
    live: bool = True,
    options: dict[str, Any] | None = None,
) -> tuple[VacuumManager, FakeCoordinator, FakeRobot]:
    api = make_properties_api(status or FakeStatus(**IDLE), live=live)
    robot = FakeRobot()
    api.command = robot
    api.clean_summary.records = listed
    core = FakeCoordinator(api, DUID)
    entry = MockConfigEntry(domain=DOMAIN, options=options or {})
    entry.add_to_hass(hass)
    return VacuumManager(hass, entry, core), core, robot


async def cancelled() -> None:
    """Let an abandoned request unwind (it passes through two tasks)."""
    for _ in range(5):
        await asyncio.sleep(0)


async def poll(
    hass: HomeAssistant, core: FakeCoordinator, values: dict[str, Any] | None = None
) -> None:
    core.poll(**(values or {}))
    await hass.async_block_till_done(wait_background_tasks=True)


DOCKING = {**IDLE, "state": RoborockStateCode.emptying_the_bin}


@pytest.mark.parametrize(
    ("options", "expected"),
    [
        ({}, 30),
        ({"retention_cleans": 50.0}, 50),
        ({"retention_cleans": 5}, 10),
        ({"retention_cleans": 5000}, 1000),
        ({"retention_cleans": None}, 30),
        ({"retention_cleans": "many"}, 30),
        ({"retention_cleans": float("inf")}, 30),
    ],
)
async def test_retention_option_is_cast_and_clamped(
    hass: HomeAssistant, options: dict[str, Any], expected: int
) -> None:
    manager, _, _ = make_manager(hass, None, options=options)
    assert manager.history.retention == expected


async def test_one_record_request_per_core_update(hass: HomeAssistant) -> None:
    # Without either feature there are records only.
    manager, core, robot = make_manager(hass, ids(3), live=False)
    await manager.async_start()
    await hass.async_block_till_done(wait_background_tasks=True)
    assert robot.records == []  # only core updates cause requests
    for count in (1, 2, 3, 3):
        await poll(hass, core)
        assert len(robot.records) == count
    assert [r.begin for r in manager.history.records()] == list(reversed(ids(3)))
    assert robot.timelines == 0
    await manager.async_stop()


async def test_no_record_request_during_a_clean_and_its_tail(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    # The live timeline has no begin here, so no id can be told older than the
    # clean in progress: the history waits (`clean begin unknown`).
    manager, core, robot = make_manager(hass, [], status=FakeStatus(**ACTIVE))
    await manager.async_start()
    calls = listen(manager.history)
    core.properties_api.clean_summary.records = ids(2)
    await poll(hass, core)  # the backlog is noted while the robot cleans
    core.properties_api.clean_summary.records = ids(3)  # the id of this clean
    for values in (ACTIVE, DOCKING, DOCKING):
        clock.now += 30
        await poll(hass, core, values)
    clock.now += 100
    await poll(hass, core, IDLE)
    assert robot.records == []
    timelines = robot.timelines
    clock.now += 20  # the tail ends: the closing timeline read, then a record
    await poll(hass, core)
    assert robot.timelines == timelines + 1
    assert robot.records == [BASE + 3]
    assert calls == [([BASE + 3], False)]
    await manager.async_stop()


async def test_robot_without_live_timeline_fills_the_history_too(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, robot = make_manager(hass, ids(3), live=False)
    await manager.async_start()
    await poll(hass, core)
    await poll(hass, core, ACTIVE)
    await poll(hass, core, IDLE)
    assert len(robot.records) == 1
    clock.now += 120
    await poll(hass, core)
    assert len(robot.records) == 2
    assert robot.timelines == 0
    await manager.async_stop()


async def test_record_requests_wait_for_the_timeline_request(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, robot = make_manager(hass, ids(2))
    await manager.async_start()
    await poll(hass, core, ACTIVE)
    robot.timeline_gate = asyncio.Event()
    core.poll(**IDLE)
    clock.now += 120
    core.poll()  # the tail ends while the closing timeline read is in flight
    await asyncio.sleep(0)
    assert robot.records == []
    robot.timeline_gate.set()
    await hass.async_block_till_done(wait_background_tasks=True)
    assert robot.records == [BASE + 2]  # right after the read, no update needed
    await manager.async_stop()


async def test_only_one_record_request_is_in_flight(hass: HomeAssistant) -> None:
    manager, core, robot = make_manager(hass, ids(3), live=False)
    await manager.async_start()
    robot.record_gate = asyncio.Event()
    core.poll()
    core.poll()
    await asyncio.sleep(0)
    assert robot.records == [BASE + 3]
    robot.record_gate.set()
    await hass.async_block_till_done(wait_background_tasks=True)
    await poll(hass, core)
    assert robot.records == [BASE + 3, BASE + 2]
    await manager.async_stop()


@pytest.mark.parametrize("forced", [False, True])
async def test_a_timeline_read_abandons_the_record_request(
    hass: HomeAssistant, clock: SimpleNamespace, forced: bool
) -> None:
    manager, core, robot = make_manager(hass, [BASE])
    await manager.async_start()
    robot.record_gate = asyncio.Event()
    core.poll()
    await asyncio.sleep(0)
    if forced:
        await manager.async_refresh_live(force=True)
    else:
        # A live read due more than 30 seconds after the request started.
        clock.now += 31
        core.poll(**ACTIVE)
    await cancelled()
    assert robot.cancelled
    assert robot.timelines == 1
    assert manager.history.records() == []

    # An abandoned request is not a failure: the next idle update asks again.
    robot.record_gate = None
    await poll(hass, core, IDLE)
    clock.now += 120
    await poll(hass, core)
    assert robot.records == [BASE, BASE]
    assert manager.history.get(BASE) is not None
    await manager.async_stop()


async def test_a_new_clean_keeps_the_record_request_without_live_support(
    hass: HomeAssistant,
) -> None:
    manager, core, robot = make_manager(hass, [BASE], live=False)
    await manager.async_start()
    robot.record_gate = asyncio.Event()
    core.poll()
    await asyncio.sleep(0)
    core.poll(**ACTIVE)
    await cancelled()
    assert not robot.cancelled
    robot.record_gate.set()
    await hass.async_block_till_done(wait_background_tasks=True)
    assert manager.history.get(BASE) is not None
    await manager.async_stop()


async def test_manager_stop_during_a_record_request(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    freezer: FrozenDateTimeFactory,
) -> None:
    manager, core, robot = make_manager(hass, [BASE])
    await manager.async_start()
    calls = listen(manager.history)
    robot.record_gate = asyncio.Event()
    core.poll()
    await asyncio.sleep(0)
    update = core.listeners[0]
    await manager.async_stop()
    assert robot.cancelled
    written = dict(hass_storage[KEY])
    assert written["data"]["records"] == []
    robot.record_gate.set()
    update()  # a late call from core
    await fire_save_delay(hass, freezer)
    assert hass_storage[KEY] == written
    assert robot.records == [BASE]
    assert calls == []


async def test_start_loads_the_cache_and_stop_during_the_load_is_safe(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager, core, robot = make_manager(hass, [BASE])
    await manager.async_start()
    await poll(hass, core)
    await manager.async_stop()

    manager, core, robot = make_manager(hass, [BASE])
    await manager.async_start()
    assert manager.history.get(BASE) is not None
    await poll(hass, core)
    assert robot.records == []
    await manager.async_stop()

    gate = asyncio.Event()

    async def slow_load(self: Any) -> None:
        await gate.wait()

    monkeypatch.setattr(history_file_module.Store, "async_load", slow_load)
    manager, core, _ = make_manager(hass, [BASE])
    starting = hass.async_create_task(manager.async_start())
    await asyncio.sleep(0)
    await manager.async_stop()
    gate.set()
    await starting
    assert core.listeners == []


# --- the decisions in the log ------------------------------------------------


def history_log(caplog: pytest.LogCaptureFixture) -> list[str]:
    """The history's debug lines, without the common prefix."""
    lines = []
    for item in caplog.records:
        if item.name == f"{PACKAGE}.history":
            assert item.levelno == logging.DEBUG
            lines.append(item.getMessage().removeprefix("History of ...1234").strip())
    return lines


async def test_a_first_fill_is_traceable_in_the_log(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(*ids(2))
    history = await load(hass, source)
    await drain(history, 2)
    for _ in range(5):
        history.async_observe()
        await history.async_fetch_next()
    await history.async_stop()
    old, new = ids(2)
    assert history_log(caplog) == [
        f"loaded: 0 records (store {KEY})",
        ": new history, 2 listed records form the silent backlog",
        ": 2 records missing",
        f": fetching record {new}",
        f": record {new} fetched (silent), 1 cached",
        ": 1 records missing",
        f": fetching record {old}",
        f": record {old} fetched (silent), 2 cached",
        ": 0 records missing",
        ": first fill finished, 2 cached",
        ": writing 2 records",
        "stopped (changes written)",
    ]

    caplog.clear()
    source.ids.append(BASE + 3)
    history = await load(hass, source)
    await drain(history, 3)
    await history.async_stop()
    assert history_log(caplog) == [
        f"loaded: 2 records (store {KEY})",
        ": 1 records missing",
        f": fetching record {BASE + 3}",
        f": record {BASE + 3} fetched (new), 3 cached",
        ": 0 records missing",
        ": writing 3 records",
        "stopped (changes written)",
    ]


async def test_retries_and_giving_up_are_logged_once(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(BASE)
    source.failing = {BASE}
    history = await load(hass, source)
    caplog.clear()
    await drain(history, 5)
    assert history_log(caplog) == [
        f": fetching record {BASE}",
        f": record {BASE} failed (attempt 1): TimeoutError",
        f": record {BASE} will be asked again in 30 minutes at the earliest",
        ": 1 records pending, fetch waits: waiting for retry",
    ]
    for _ in range(2):
        clock.now += 1800
        await drain(history, 5)
    caplog.clear()
    clock.now += 1800
    await drain(history, 5)
    assert history_log(caplog) == [
        f": fetching record {BASE}",
        f": record {BASE} failed (attempt 4): TimeoutError",
        f": giving up on record {BASE} after 4 attempts; it is asked again in 6 hours "
        "at the earliest, or when a client opens it",
        ": first fill finished, 0 cached",
    ]
    await history.async_stop()


async def test_pruning_refusals_and_discards_are_logged(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(*ids(12))
    history = await load(hass, source)
    await drain(history)
    await history.async_stop()
    caplog.clear()
    history = await load(hass, source, retention=10)
    assert ": 2 records beyond the retention of 10 pruned" in history_log(caplog)
    await history.async_ensure(BASE + 1)
    assert f": record {BASE + 1} is older than the retention; not kept" in (
        history_log(caplog)
    )
    caplog.clear()
    await history.async_ensure(BASE + 77)
    source.failing = {BASE + 2}
    await history.async_ensure(BASE + 2)
    await history.async_ensure(BASE + 2)
    lines = history_log(caplog)
    assert lines[0] == f": record {BASE + 77} not requested: not listed by the robot"
    assert lines[-1] == f": record {BASE + 2} not requested: waiting for retry"

    source.ids.append(BASE + 13)
    source.gate = asyncio.Event()
    fetch = hass.async_create_task(history.async_fetch_next())
    await asyncio.sleep(0)
    caplog.clear()
    await history.async_fetch_next()
    await history.async_fetch_next()
    assert history_log(caplog) == [
        ": 1 records pending, fetch waits: record request in flight"
    ]
    caplog.clear()
    await history.async_stop()
    await fetch
    assert f": record {BASE + 13} request abandoned" in history_log(caplog)


async def test_a_discarded_answer_is_logged(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(BASE)

    async def stubborn(record_id: int) -> CleanRecordDetail:
        with contextlib.suppress(asyncio.CancelledError):
            await asyncio.Event().wait()
        return CleanRecordDetail(begin=record_id)

    source.record = stubborn
    history = await load(hass, source)
    fetch = hass.async_create_task(history.async_fetch_next())
    await asyncio.sleep(0)
    await history.async_stop()
    await fetch
    assert f": record {BASE} answer discarded after the stop" in history_log(caplog)


async def test_an_unreadable_list_is_logged_once_per_error(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(BASE)
    errors: list[type[Exception] | None] = [AttributeError]

    def listing() -> list[int]:
        if errors[0] is not None:
            raise errors[0]("SECRET-TOKEN-1f9d")
        return []

    source.record_ids = listing
    history = await load(hass, source)
    for error in (AttributeError, KeyError, KeyError, None, KeyError):
        errors[0] = error
        history.async_observe()
    await history.async_stop()
    unreadable = [r.getMessage() for r in caplog.records if "Record list" in r.message]
    assert unreadable == [
        f"Record list of ...1234 unreadable: {name}"
        for name in ("AttributeError", "KeyError", "KeyError")
    ]
    assert "SECRET" not in caplog.text


async def test_the_reasons_for_waiting_are_logged_when_they_change(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, robot = make_manager(hass, ids(2), status=FakeStatus(**ACTIVE))
    await manager.async_start()
    caplog.clear()
    for values in (ACTIVE, ACTIVE, ACTIVE, DOCKING, DOCKING):
        clock.now += 30
        await poll(hass, core, values)

    def waits() -> list[str]:
        return [line for line in history_log(caplog) if "fetch waits" in line]

    assert waits() == [
        f": 2 records pending, fetch waits: {reason}"
        for reason in ("clean begin unknown", "dock tail")
    ]

    caplog.clear()
    robot.timeline_gate = asyncio.Event()
    clock.now += 200
    for _ in range(3):  # the tail ends; its closing read hangs
        core.poll(**IDLE)
    await asyncio.sleep(0)
    assert waits() == [": 2 records pending, fetch waits: timeline request in flight"]
    robot.record_gate = asyncio.Event()
    caplog.clear()
    robot.timeline_gate.set()  # the record is asked right after the read
    await cancelled()
    assert robot.records == [BASE + 2]
    for _ in range(4):
        core.poll()
    await asyncio.sleep(0)
    assert waits() == [": 2 records pending, fetch waits: record request in flight"]

    caplog.clear()
    clock.now += 15
    core.poll(**ACTIVE)  # a new clean lets the request run; the live read waits
    await cancelled()
    assert "Abandoning" not in caplog.text
    assert "Live timeline of ...1234 waits for the record request" in caplog.messages
    await manager.async_stop()
    assert "Abandoning the record request of ...1234: stop" in caplog.text
    assert f": record {BASE + 2} request abandoned" in history_log(caplog)
    assert DUID not in "\n".join(
        r.getMessage() for r in caplog.records if r.name.startswith(PACKAGE)
    )


@pytest.mark.parametrize(
    ("forced", "reason"), [(True, "timeline read"), (False, "stop")]
)
async def test_the_reason_for_abandoning_a_record_request_is_logged(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
    forced: bool,
    reason: str,
) -> None:
    manager, core, robot = make_manager(hass, [BASE])
    await manager.async_start()
    robot.record_gate = asyncio.Event()
    core.poll()
    await asyncio.sleep(0)
    if forced:
        await manager.async_refresh_live(force=True)
        await cancelled()
    await manager.async_stop()
    assert f"Abandoning the record request of ...1234: {reason}" in caplog.text


async def test_idle_updates_of_a_full_history_log_nothing(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, _ = make_manager(hass, [BASE])
    await manager.async_start()
    await poll(hass, core)
    await poll(hass, core)
    caplog.clear()
    for _ in range(5):
        await poll(hass, core)
    assert history_log(caplog) == []
    await manager.async_stop()


async def test_a_wait_is_logged_again_after_nothing_was_pending(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(BASE)
    source.failing = {BASE}
    history = await load(hass, source)
    caplog.clear()
    for listed in ([BASE], [BASE], [], [BASE]):
        source.ids = listed
        history.async_note_wait("clean begin unknown")
    assert (
        history_log(caplog)
        == [": 1 records pending, fetch waits: clean begin unknown"] * 2
    )

    for _ in range(4):
        await history.async_ensure(BASE)
        clock.now += 1800
    caplog.clear()
    history.async_note_wait("clean begin unknown")  # a given up record is not pending
    assert history_log(caplog) == []
    await history.async_stop()


async def test_an_open_asks_a_given_up_record_once_before_six_hours(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(BASE)
    source.failing = {BASE}
    history = await load(hass, source)
    for _ in range(4):
        await history.async_ensure(BASE)
        clock.now += 1800
    assert source.calls == [BASE] * 4
    assert history.complete
    caplog.clear()
    assert await history.async_ensure(BASE) is None
    assert source.calls == [BASE] * 5
    # The retry delay still holds for the next open.
    assert await history.async_ensure(BASE) is None
    assert source.calls == [BASE] * 5
    assert history_log(caplog) == [
        f": record {BASE} was given up; asking again",
        f": fetching record {BASE}",
        f": record {BASE} failed (attempt 5): TimeoutError",
        f": giving up on record {BASE} after 5 attempts; it is asked again in 6 hours "
        "at the earliest, or when a client opens it",
        f": record {BASE} not requested: waiting for retry",
    ]
    clock.now += 1800
    source.failing = set()
    assert await history.async_ensure(BASE) is not None
    assert hass.data[record_retries_module.FAILURES][KEY] == {}
    await history.async_stop()


async def test_nothing_due_starts_no_history_task(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, robot = make_manager(hass, [BASE], live=False)
    await manager.async_start()
    started: list[None] = []
    fetch_next = manager.history.async_fetch_next

    async def counted(*args: Any) -> Any:
        started.append(None)
        return await fetch_next(*args)

    manager.history.async_fetch_next = counted
    for _ in range(4):
        await poll(hass, core)
    assert (len(started), len(robot.records)) == (1, 1)

    # A failed record that is not due yet starts nothing either.
    core.properties_api.clean_summary.records = [BASE, BASE + 1]
    robot.failing = True
    caplog.clear()
    for _ in range(4):
        await poll(hass, core)
    assert (len(started), len(robot.records)) == (2, 2)
    assert [line for line in history_log(caplog) if "fetch waits" in line] == [
        ": 1 records pending, fetch waits: waiting for retry"
    ]
    clock.now += 1800
    await poll(hass, core)
    assert len(started) == 3
    await manager.async_stop()


async def test_no_record_request_after_a_failed_core_update(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, robot = make_manager(hass, ids(2))
    await manager.async_start()
    core.last_update_success = False
    for _ in range(3):
        await poll(hass, core)
    assert robot.records == []
    assert [line for line in history_log(caplog) if "fetch waits" in line] == [
        ": 2 records pending, fetch waits: last core update failed"
    ]
    core.last_update_success = True
    await poll(hass, core)
    assert robot.records == [BASE + 2]
    await manager.async_stop()


async def test_an_on_demand_request_holds_back_the_fill(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, robot = make_manager(hass, ids(2))
    await manager.async_start()
    robot.record_gate = asyncio.Event()
    wanted = hass.async_create_task(manager.history.async_ensure(BASE + 1))
    await asyncio.sleep(0)
    core.poll()
    assert robot.records == [BASE + 1]
    assert ": 2 records pending, fetch waits: record request in flight" in (
        history_log(caplog)
    )
    robot.record_gate.set()
    assert await wanted is not None
    await poll(hass, core)
    assert robot.records == [BASE + 1, BASE + 2]
    await manager.async_stop()


async def test_listed_ids_beyond_the_retention_are_logged_on_change(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(*ids(12))
    history = await load(hass, source, retention=10)
    await drain(history)
    source.ids.append(BASE + 13)
    await drain(history)
    await history.async_stop()
    assert [line for line in history_log(caplog) if "not fetched" in line] == [
        f": {count} listed records are older than the newest 10 kept and not fetched"
        for count in (2, 3)
    ]


# --- records read early, to be read again -----------------------------------


def pending_again(hass_storage: dict[str, Any]) -> list[int]:
    return hass_storage[KEY]["data"]["reread"]


@pytest.fixture
def existing(hass_storage: dict[str, Any]) -> None:
    """A history that exists already, so what the robot lists is news."""
    data: dict[str, Any] = {"records": [], "known": []}
    hass_storage[KEY] = {"key": KEY, "version": 1, "minor_version": 1, "data": data}


@pytest.mark.parametrize("asked", [False, True])
async def test_an_early_record_of_the_backlog_is_not_read_again(
    hass: HomeAssistant, hass_storage: dict[str, Any], asked: bool
) -> None:
    source = FakeRecords(BASE)
    history = await load(hass, source)  # the first list: not news
    if asked:
        await history.async_ensure(BASE, early=True)
    else:
        await history.async_fetch_next(early=True)
    assert await history.async_fetch_next() is None
    assert source.calls == [BASE]
    await history.async_stop()
    assert pending_again(hass_storage) == []


@pytest.mark.usefixtures("existing")
async def test_an_early_record_waits_in_the_store_to_be_read_again(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    source = FakeRecords(BASE)
    history = await load(hass, source)
    await history.async_fetch_next(early=True)
    assert await history.async_fetch_next(early=True) is None
    await history.async_stop()
    assert pending_again(hass_storage) == [BASE]

    history = await load(hass, source)
    calls = listen(history)
    assert await history.async_fetch_next(early=True) is None
    source.begins = {BASE: BASE + 2}
    await history.async_fetch_next()
    assert await history.async_fetch_next() is None
    assert source.calls == [BASE, BASE]
    assert history.get(BASE) == CleanRecordDetail(begin=BASE + 2)
    assert calls == []
    await history.async_stop()
    assert pending_again(hass_storage) == []
    assert hass_storage[KEY]["data"]["records"][0]["record"]["begin"] == BASE + 2


@pytest.mark.usefixtures("existing")
async def test_an_unchanged_second_read_notifies_nobody(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    history = await load(hass, FakeRecords(BASE))
    await history.async_fetch_next(early=True)
    calls = listen(history)
    await history.async_fetch_next()
    assert calls == []
    assert f"record {BASE} read again, unchanged" in caplog.text
    await history.async_stop()


@pytest.mark.parametrize(
    ("reread", "expected"),
    [
        (None, []),  # a store written before records were read again
        ("junk", []),
        ({"id": BASE}, []),
        ([BASE, "1", True, [BASE], BASE + 50], [BASE]),
    ],
)
async def test_older_or_odd_pending_second_reads_keep_the_history(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    reread: Any,
    expected: list[int],
) -> None:
    data: dict[str, Any] = {
        "records": [{"id": BASE, "record": {"begin": BASE}}],
        "known": [BASE],
    }
    if reread is not None:
        data["reread"] = reread
    hass_storage[KEY] = {"key": KEY, "version": 1, "minor_version": 1, "data": data}
    source = FakeRecords(BASE)
    history = await load(hass, source)
    assert cached(history) == [BASE]
    await drain(history, 3)
    assert source.calls == expected
    await history.async_stop()


@pytest.mark.usefixtures("existing")
@pytest.mark.parametrize("on_load", [False, True])
async def test_a_pruned_record_is_not_read_again(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    on_load: bool,
) -> None:
    source = FakeRecords(BASE)
    history = await load(hass, source, retention=20 if on_load else 10)
    await history.async_fetch_next(early=True)
    source.ids += ids(10)
    for _ in range(10):
        await history.async_fetch_next(early=True)
    if on_load:
        await history.async_stop()
        history = await load(hass, source, retention=10)
    assert BASE not in cached(history)
    assert f"record {BASE} will not be read again: pruned" in caplog.text
    await history.async_stop()
    assert BASE not in pending_again(hass_storage)


@pytest.mark.usefixtures("existing")
async def test_a_record_the_robot_no_longer_lists_is_not_read_again(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    source = FakeRecords(BASE)
    history = await load(hass, source)
    await history.async_fetch_next(early=True)
    source.ids = []  # an empty or unreadable list says nothing
    assert await history.async_fetch_next() is None
    source.ids = [BASE + 1]
    await drain(history, 3)
    assert source.calls == [BASE, BASE + 1]
    assert f"record {BASE} will not be read again: not listed" in caplog.text
    assert cached(history) == [BASE + 1, BASE]
    await history.async_stop()
    assert pending_again(hass_storage) == []


@pytest.mark.usefixtures("existing")
async def test_an_early_record_beyond_the_retention_is_not_pending(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    source = FakeRecords(*ids(11))
    history = await load(hass, source, retention=10)
    await drain(history)  # the ten newest fill the history
    assert await history.async_ensure(BASE + 1, early=True) is not None
    await history.async_stop()
    assert pending_again(hass_storage) == []


async def test_a_failed_early_request_waits_for_the_dock_and_costs_nothing(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(BASE, BASE + 1)
    source.failing = {BASE + 1}
    history = await load(hass, source)
    assert await history.async_fetch_next(early=True) is None
    assert f"record {BASE + 1} failed while the dock works (TimeoutError)" in (
        caplog.text
    )
    # Not asked again while the dock works, by the fill or a client; others are.
    assert await history.async_fetch_next(early=True) is not None
    assert await history.async_fetch_next(early=True) is None
    assert await history.async_ensure(BASE + 1, early=True) is None
    assert f"record {BASE + 1} not requested: waiting for the end of the dock" in (
        caplog.text
    )
    assert source.calls == [BASE + 1, BASE]
    # After the dock work it is asked at once, with all its attempts left.
    source.calls.clear()
    for _ in range(6):
        await history.async_fetch_next()
        clock.now += 1800
    assert source.calls.count(BASE + 1) == 4
    assert "attempt 1)" in caplog.text
    await history.async_stop()


async def test_a_given_up_record_due_again_waits_for_the_end_of_the_dock_work(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    source = FakeRecords(BASE)
    source.failing = {BASE}
    history = await load(hass, source)
    for _ in range(4):
        await history.async_fetch_next()
        clock.now += 1800
    assert source.calls == [BASE] * 4
    clock.now += 21600
    # Due again, but not asked while the dock works ...
    for _ in range(3):
        assert await history.async_fetch_next(early=True) is None
        clock.now += 60
    assert source.calls == [BASE] * 4
    # ... then once after it, and not again for six hours.
    await drain(history, 5)
    clock.now += 600
    await drain(history, 5)
    assert source.calls == [BASE] * 5
    await history.async_stop()


@pytest.mark.usefixtures("existing")
async def test_a_given_up_second_read_is_asked_again_after_six_hours(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    source = FakeRecords(BASE)
    history = await load(hass, source)
    assert await history.async_fetch_next(early=True) is not None  # news, early
    source.failing = {BASE}
    for _ in range(4):
        await history.async_fetch_next()
        clock.now += 1800
    assert source.calls == [BASE] * 5  # the early read and four second reads
    assert history.get(BASE) is not None
    assert not history.is_final(BASE)
    clock.now += 21600 - 1800 - 1
    await drain(history, 5)
    assert source.calls == [BASE] * 5
    clock.now += 1
    source.failing = set()
    await drain(history, 5)
    assert source.calls == [BASE] * 6
    assert history.is_final(BASE)
    await history.async_stop()


async def test_change_listener_fires_on_add_and_prune(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(BASE + 10)
    history = await load(hass, source, retention=1)
    changes = 0
    broken_calls = 0

    def on_change() -> None:
        nonlocal changes
        changes += 1

    def broken() -> None:
        nonlocal broken_calls
        broken_calls += 1
        raise RuntimeError("boom")

    remove_broken = history.add_change_listener(broken)
    remove = history.add_change_listener(on_change)

    # No-op observe does not fire.
    history.async_observe()
    assert changes == 0

    # Adding a record fires.
    assert await history.async_fetch_next() is not None
    assert changes == 1
    assert broken_calls == 1
    assert "A clean history change listener failed" in caplog.text
    remove_broken()

    # Adding a newer record prunes the first (retention=1) and fires once.
    source.ids = [BASE + 20, BASE + 10]
    history.async_observe()
    assert changes == 1
    assert await history.async_fetch_next() is not None
    assert changes == 2

    # Unsubscribe stops notifications.
    remove()
    remove()  # idempotent
    source.ids = [BASE + 30, BASE + 20]
    assert await history.async_fetch_next() is not None
    assert changes == 2
    await history.async_stop()


async def test_change_listener_fires_on_give_up(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    source = FakeRecords(BASE + 40)
    source.failing = {BASE + 40}
    history = await load(hass, source)
    changes = 0

    def on_change() -> None:
        nonlocal changes
        changes += 1

    history.add_change_listener(on_change)

    # Failing without giving up does not change records or complete.
    assert await history.async_fetch_next() is None
    assert changes == 0

    for _ in range(2):
        clock.now += 1800
        assert await history.async_fetch_next() is None
    assert changes == 0

    # 4th attempt gives up -> complete becomes True -> fires!
    clock.now += 1800
    assert await history.async_fetch_next() is None
    assert history.complete is True
    assert changes == 1
    await history.async_stop()
    history.async_observe()  # stopped -> not ready


async def test_change_listener_added_before_the_load_hears_of_it(
    hass: HomeAssistant,
) -> None:
    source = FakeRecords(BASE + 1)
    first = await load(hass, source)
    assert await first.async_fetch_next() is not None
    await first.async_stop()

    history = CleanHistory(hass, DUID, source, 30)
    seen: list[tuple[int, bool]] = []
    history.add_change_listener(
        lambda: seen.append((len(history.entries()), history.complete))
    )
    await history.async_load()
    assert seen == [(1, True)]
    await history.async_stop()


def store_cached(
    hass_storage: dict[str, Any], records: list[int], reread: list[int] | None = None
) -> None:
    """A stored history of records without timelines."""
    items = [{"id": i, "record": {"begin": i}} for i in records]
    data = {"records": items, "known": list(records), "reread": reread or []}
    hass_storage[KEY] = {"key": KEY, "version": 1, "minor_version": 1, "data": data}


async def test_next_due_leaves_out_ids_from_before(hass: HomeAssistant) -> None:
    history = await load(hass, FakeRecords(*ids(2)))
    assert history.async_next_due() == HistoryJob(BASE + 2)
    assert history.async_next_due(before=BASE + 2) == HistoryJob(BASE + 1)
    assert history.async_next_due(before=BASE + 1) is None
    await history.async_stop()


async def test_next_due_leaves_out_skipped_ids(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store_cached(hass_storage, ids(3))
    source = FakeRecords(*ids(3))
    source.supports_history = True
    history = await load(hass, source)
    assert history.async_next_due() == HistoryJob(BASE + 3, timeline=True)
    skip = frozenset({BASE + 3})
    assert history.async_next_due(skip=skip) == HistoryJob(BASE + 2, timeline=True)
    assert history.async_next_due(skip=frozenset(ids(3))) is None
    await history.async_stop()


async def test_next_due_before_applies_to_rereads_and_timelines(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store_cached(hass_storage, ids(3), reread=[BASE + 2])
    source = FakeRecords(*ids(3))
    source.supports_history = True
    history = await load(hass, source)
    assert history.async_next_due() == HistoryJob(BASE + 2)
    # The second read and the timelines from BASE + 2 up are left out.
    assert history.async_next_due(before=BASE + 2) == HistoryJob(
        BASE + 1, timeline=True
    )
    assert history.async_next_due(before=BASE + 1) is None
    await history.async_stop()


async def test_note_wait_counts_only_ids_below_before(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    history = await load(hass, FakeRecords(*ids(3)))
    caplog.clear()
    history.async_note_wait("clean begin unknown", before=BASE + 3)
    assert history_log(caplog) == [
        ": 2 records pending, fetch waits: clean begin unknown"
    ]
    caplog.clear()
    history.async_note_wait("another reason")
    assert history_log(caplog) == [": 3 records pending, fetch waits: another reason"]
    await history.async_stop()


async def test_next_due_leaves_out_a_skipped_record(hass: HomeAssistant) -> None:
    history = await load(hass, FakeRecords(*ids(2)))
    assert history.async_next_due(skip=frozenset({BASE + 2})) == HistoryJob(BASE + 1)
    await history.async_stop()


async def test_next_due_leaves_out_a_skipped_reread(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store_cached(hass_storage, ids(3), reread=[BASE + 2])
    history = await load(hass, FakeRecords(*ids(3)))
    assert history.async_next_due() == HistoryJob(BASE + 2)
    assert history.async_next_due(skip=frozenset({BASE + 2})) is None
    await history.async_stop()


async def test_note_wait_counts_rereads_and_timelines_below_before(
    hass: HomeAssistant, hass_storage: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    store_cached(hass_storage, ids(3), reread=[BASE + 2])
    source = FakeRecords(*ids(3))
    source.supports_history = True
    history = await load(hass, source)
    caplog.clear()
    history.async_note_wait("first")
    assert history_log(caplog) == [": 1 records to read again, wait: first"]
    caplog.clear()
    # The reread is left out; only the timeline of BASE + 1 is below.
    history.async_note_wait("second", before=BASE + 2)
    assert history_log(caplog) == [": 1 timelines pending, fetch waits: second"]
    caplog.clear()
    history.async_note_wait("third", before=BASE + 1)
    assert history_log(caplog) == []
    await history.async_stop()


async def test_note_wait_counts_leave_out_skipped_ids(
    hass: HomeAssistant, hass_storage: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    store_cached(hass_storage, ids(3), reread=[BASE + 2])
    source = FakeRecords(*ids(4))
    source.supports_history = True
    history = await load(hass, source)
    caplog.clear()
    history.async_note_wait("records")
    assert history_log(caplog) == [": 1 records pending, fetch waits: records"]
    caplog.clear()
    # Without the pending record, the reread of BASE + 2 is what waits.
    history.async_note_wait("rereads", skip=frozenset({BASE + 4}))
    assert history_log(caplog) == [": 1 records to read again, wait: rereads"]
    caplog.clear()
    # Without the reread too, the timelines of the other two wait.
    history.async_note_wait("timelines", skip=frozenset({BASE + 4, BASE + 2}))
    assert history_log(caplog) == [": 2 timelines pending, fetch waits: timelines"]
    caplog.clear()
    history.async_note_wait("none", skip=frozenset(ids(4)))
    assert history_log(caplog) == []
    await history.async_stop()


async def test_the_wait_paths_pass_skip_on(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    source = FakeRecords(*ids(2))
    history = await load(hass, source)
    caplog.clear()
    assert history.async_next_due(skip=frozenset(ids(2))) is None
    assert history_log(caplog) == []
    source.gate = asyncio.Event()
    fetch = hass.async_create_task(history.async_fetch_next())
    await asyncio.sleep(0)
    caplog.clear()
    assert await history.async_fetch_next(skip=frozenset(ids(2))) is None
    assert history_log(caplog) == []
    source.gate.set()
    await fetch
    await history.async_stop()


async def test_request_id_is_none_when_the_task_cannot_be_created(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    history = await load(hass, FakeRecords(BASE + 1))

    def broken(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("no task")

    monkeypatch.setattr(hass, "async_create_background_task", broken)
    with pytest.raises(RuntimeError):
        await history.async_fetch_next()
    assert history.request_id is None
    await history.async_stop()


async def timeline_source(gate: asyncio.Event) -> Any:
    source = FakeRecords(BASE + 1)
    source.supports_history = True

    async def timeline(begin: int) -> Any:
        await gate.wait()
        return make_timeline(2, begin)

    source.timeline = timeline
    return source


async def test_request_id_of_a_timeline_request(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store_cached(hass_storage, ids(1))
    gate = asyncio.Event()
    history = await load(hass, await timeline_source(gate))
    fetch = hass.async_create_task(history.async_fetch_next())
    await asyncio.sleep(0)
    assert history.request_id == BASE + 1
    gate.set()
    await fetch
    assert history.request_id is None
    await history.async_stop()


async def test_request_id_is_none_after_an_abandoned_request(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store_cached(hass_storage, ids(1))
    history = await load(hass, await timeline_source(asyncio.Event()))
    fetch = hass.async_create_task(history.async_fetch_next())
    await asyncio.sleep(0)
    assert history.request_id == BASE + 1
    await history.async_stop()
    await fetch
    assert history.request_id is None


async def test_request_id_is_none_after_a_failed_request(hass: HomeAssistant) -> None:
    source = FakeRecords(BASE + 1)
    source.failing.add(BASE + 1)
    history = await load(hass, source)
    assert await history.async_fetch_next() is None
    assert source.calls == [BASE + 1]
    assert history.request_id is None
    await history.async_stop()


async def test_request_id_is_the_id_in_flight(hass: HomeAssistant) -> None:
    source = FakeRecords(BASE + 1)
    history = await load(hass, source)
    assert history.request_id is None
    source.gate = asyncio.Event()
    fetch = hass.async_create_task(history.async_fetch_next())
    await asyncio.sleep(0)
    assert history.request_id == BASE + 1
    source.gate.set()
    assert await fetch is not None
    assert history.request_id is None
    await history.async_stop()
