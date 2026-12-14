"""The history gate: a finished record is read once the timeline says it ended."""

import asyncio
import logging
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry
from roborock import RoborockStateCode

from custom_components.roborock_dashboard import history as history_module
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import DOMAIN
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    CleanTimeline,
    CleanTimelineEventType,
)
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_properties_api,
    timeline_event,
)
from tests.timeline_helpers import BASE

PACKAGE = "custom_components.roborock_dashboard"
DUID = "duid-gate-1234"

START = CleanTimelineEventType.clean_start
STATE = CleanTimelineEventType.state_change
WASHED = CleanTimelineEventType.mop_wash_end
END = CleanTimelineEventType.task_end
RESUME = CleanTimelineEventType.clean_resume

# The status right after a clean, and while the dock still works.
RETURNING = {**IDLE, "state": RoborockStateCode.returning_home}
DOCKING = {**IDLE, "state": RoborockStateCode.emptying_the_bin}

OLD = BASE - 5000
NEW = BASE + 2
# A clean that is in the history already when a test begins.
SEED = BASE - 90_000
# The next clean of back-to-back runs.
NEXT = BASE + 900
OPENED = "History gate of ...1234 opened by task end"
CLOSED = "History gate of ...1234 still closed: "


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


def timeline(*types: CleanTimelineEventType, begin: int = BASE) -> CleanTimeline:
    return CleanTimeline(
        begin, [timeline_event(kind, begin + i) for i, kind in enumerate(types)]
    )


class Source:
    """A robot with a live timeline and a list of past cleans."""

    supports_history = False
    supports_past_maps = False
    supports_live = True

    def __init__(self) -> None:
        self.ids: list[int] = []
        self.current = CleanTimeline(None, [])
        self.fail = False
        self.requests: list[str] = []
        # The duration a record reports; changes between reads in some tests.
        self.durations: dict[int, int] = {}
        self.failing: set[int] = set()
        self.gate: asyncio.Event | None = None
        # Runs while a gated timeline read is answered.
        self.on_answer: Any = None

    @property
    def records(self) -> list[int]:
        return [int(r[7:]) for r in self.requests if r.startswith("record ")]

    def record_ids(self) -> list[int]:
        return sorted(self.ids, reverse=True)

    def lists_no_cleans(self) -> bool:
        return False

    def current_map_flag(self) -> int | None:
        return None

    def map_name(self, map_flag: int) -> str | None:
        return None

    async def live_timeline(self, current: CleanTimeline | None) -> CleanTimeline:
        self.requests.append("timeline")
        answer, fail = self.current, self.fail
        if self.gate is not None:
            await self.gate.wait()
            if self.on_answer is not None:
                self.on_answer()
        if fail:
            raise TimeoutError
        return answer

    async def record(self, record_id: int) -> CleanRecordDetail:
        self.requests.append(f"record {record_id}")
        if record_id in self.failing:
            raise TimeoutError
        return CleanRecordDetail(
            begin=record_id, duration=self.durations.get(record_id)
        )


class Setup:
    def __init__(
        self,
        hass: HomeAssistant,
        clock: SimpleNamespace,
        manager: VacuumManager,
        core: FakeCoordinator,
        source: Source,
    ) -> None:
        self.hass = hass
        self.clock = clock
        self.manager = manager
        self.core = core
        self.source = source

    async def settle(self) -> None:
        await self.hass.async_block_till_done(wait_background_tasks=True)

    async def poll(self, values: dict[str, Any], seconds: float = 30) -> list[str]:
        """One core update; returns the requests it led to."""
        before = len(self.source.requests)
        self.clock.now += seconds
        self.core.poll(**values)
        await self.settle()
        return self.source.requests[before:]

    async def gated_poll(self, values: dict[str, Any], seconds: float = 30) -> None:
        """A core update whose timeline read stays in flight."""
        self.source.gate = asyncio.Event()
        self.clock.now += seconds
        self.core.poll(**values)
        await asyncio.sleep(0)

    async def release(self) -> None:
        assert self.source.gate is not None
        self.source.gate.set()
        self.source.gate = None
        await self.settle()


@pytest.fixture
async def setup(hass: HomeAssistant, clock: SimpleNamespace):
    api = make_properties_api(FakeStatus(**IDLE))
    core = FakeCoordinator(api, DUID)
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    manager = VacuumManager(hass, entry, core)
    source = Source()
    manager.source = manager.history.source = source
    await manager.async_start()
    result = Setup(hass, clock, manager, core, source)
    source.ids = [SEED]
    assert await result.poll(IDLE) == [f"record {SEED}"]
    source.requests.clear()
    yield result
    await manager.async_stop()


def lines(caplog: pytest.LogCaptureFixture, start: str) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.getMessage().startswith(start)]


async def test_the_record_is_read_as_soon_as_the_timeline_reports_the_end(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    source = setup.source
    source.current = timeline(START, STATE)
    assert await setup.poll(ACTIVE) == ["timeline"]
    # The clean ends; the dock washes the mop and no task end has come.
    assert await setup.poll(RETURNING) == ["timeline"]
    source.current = timeline(START, STATE, WASHED)
    assert await setup.poll(DOCKING) == ["timeline"]
    assert await setup.poll(DOCKING) == ["timeline"]
    assert lines(caplog, CLOSED) == [f"{CLOSED}no task end"]
    assert lines(caplog, OPENED) == []
    # The next read brings the end, and the robot lists the clean.
    source.current = timeline(START, STATE, WASHED, END)
    source.ids = [NEW]
    await setup.gated_poll(DOCKING)
    assert source.records == []  # one request at a time: the read goes first
    await setup.release()
    assert source.requests[-2:] == ["timeline", f"record {NEW}"]
    assert setup.manager.history.get(NEW) is not None
    assert lines(caplog, OPENED) == [OPENED]
    # Later reads of the tail do not repeat the line.
    assert await setup.poll(DOCKING) == ["timeline"]
    assert lines(caplog, OPENED) == [OPENED]
    assert DUID not in caplog.text


async def test_one_record_request_per_core_update(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    source = setup.source
    await setup.poll(ACTIVE)
    source.current = timeline(START, END)
    source.ids = [BASE + 1, BASE + 3]
    assert await setup.poll(RETURNING) == ["timeline", f"record {BASE + 1}"]
    # Another read before the next update does not bring a second record.
    source.gate = asyncio.Event()
    refresh = setup.hass.async_create_task(setup.manager.async_refresh_live(force=True))
    await asyncio.sleep(0)
    await setup.release()
    await refresh
    assert source.records == [BASE + 1]
    assert "fetch waits: one record request per core update" in caplog.text
    assert await setup.poll(DOCKING) == ["timeline", f"record {BASE + 3}"]


async def test_an_update_without_a_read_asks_while_the_gate_is_open(
    setup: Setup,
) -> None:
    await setup.poll(ACTIVE)
    setup.source.current = timeline(START, END)
    assert await setup.poll(RETURNING) == ["timeline"]
    setup.source.ids = [NEW]  # core learns of the clean a little later
    assert await setup.poll(DOCKING, seconds=1) == [f"record {NEW}"]


async def test_a_task_end_read_during_the_clean_counts_once_confirmed_after_it(
    setup: Setup,
) -> None:
    # Without a mop the task ends before core reports the end of the clean.
    setup.source.current = timeline(START, END)
    setup.source.ids = [NEW]
    assert await setup.poll(ACTIVE) == ["timeline"]
    assert await setup.poll(ACTIVE) == ["timeline"]
    assert await setup.poll(RETURNING) == ["timeline", f"record {NEW}"]


async def test_a_task_end_during_an_active_clean_asks_for_nothing(
    setup: Setup,
) -> None:
    setup.source.current = timeline(START, END)
    setup.source.ids = [NEW]
    # NEW is not before BASE, the begin of the clean in progress, so it is not
    # asked during the clean, also not on demand (`the clean in progress`).
    await setup.poll(ACTIVE)
    # The status turns idle while the read is answered, before any core update.
    status = setup.core.properties_api.status
    setup.source.on_answer = lambda: vars(status).update(IDLE)
    await setup.gated_poll(ACTIVE)
    await setup.release()
    assert setup.source.records == []
    assert await setup.manager.async_get_record(NEW) is None
    assert setup.source.records == []


async def test_a_read_started_during_the_clean_does_not_open_the_gate(
    setup: Setup,
) -> None:
    await setup.poll(ACTIVE)
    setup.source.current = timeline(START, END)
    setup.source.ids = [NEW]
    await setup.gated_poll(ACTIVE)
    setup.core.poll(**RETURNING)  # the clean ends while the read is in flight
    setup.source.fail = True  # and the read that follows it fails
    await setup.release()
    assert setup.manager.live.last_event is not None
    assert setup.source.records == []
    assert await setup.poll(DOCKING) == ["timeline"]


async def test_the_timeline_of_the_previous_clean_does_not_open_the_gate(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    source = setup.source
    source.current = timeline(START, END, begin=OLD)
    await setup.poll(ACTIVE)
    await setup.poll(RETURNING)
    await setup.poll(IDLE, seconds=200)
    await setup.poll(IDLE)
    caplog.clear()
    # The next clean: the robot still answers with the previous timeline.
    await setup.poll(ACTIVE)
    source.ids = [NEW]
    assert await setup.poll(RETURNING) == ["timeline"]
    assert await setup.poll(DOCKING) == ["timeline"]
    assert lines(caplog, CLOSED) == [f"{CLOSED}task end from before this clean"]
    # Its own timeline, once it appears, does.
    source.current = timeline(START, END)
    assert await setup.poll(DOCKING) == ["timeline", f"record {NEW}"]


async def test_the_end_of_an_earlier_part_of_a_resumed_clean_does_not_count(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    source = setup.source
    await setup.poll(ACTIVE)
    source.current = timeline(START, END)
    await setup.poll(RETURNING)
    # The same clean goes on and ends again; no new task end yet.
    await setup.poll(ACTIVE)
    source.ids = [NEW]
    assert await setup.poll(RETURNING) == ["timeline"]
    source.current = timeline(START, END, STATE)
    assert await setup.poll(DOCKING) == ["timeline"]
    assert lines(caplog, CLOSED)[-1] == f"{CLOSED}task end from before this clean"
    source.current = timeline(START, END, STATE, END)
    assert await setup.poll(DOCKING) == ["timeline", f"record {NEW}"]


@pytest.mark.parametrize("again", [RESUME, START])
async def test_a_task_end_followed_by_more_cleaning_does_not_count(
    setup: Setup, caplog: pytest.LogCaptureFixture, again: CleanTimelineEventType
) -> None:
    await setup.poll(ACTIVE)
    setup.source.current = timeline(START, END, again, STATE)
    setup.source.ids = [NEW]
    assert await setup.poll(RETURNING) == ["timeline"]
    assert lines(caplog, CLOSED) == [f"{CLOSED}cleaning resumed after the task end"]


async def test_a_new_clean_closes_the_gate_again(setup: Setup) -> None:
    await setup.poll(ACTIVE)
    setup.source.current = timeline(START, END)
    await setup.poll(RETURNING)
    await setup.poll(ACTIVE)
    setup.source.ids = [NEW]
    setup.source.fail = True
    assert await setup.poll(RETURNING) == ["timeline"]
    assert await setup.manager.async_get_record(NEW) is None
    assert setup.source.records == []


async def test_the_closing_read_of_the_tail_is_followed_by_the_record(
    setup: Setup,
) -> None:
    setup.source.current = timeline(START)
    await setup.poll(ACTIVE)
    await setup.poll(RETURNING)
    setup.source.ids = [NEW]
    assert await setup.poll(IDLE, seconds=200) == ["timeline", f"record {NEW}"]


async def test_a_failed_read_is_not_followed_by_a_record(setup: Setup) -> None:
    await setup.poll(ACTIVE)
    await setup.poll(RETURNING)
    setup.source.ids = [NEW]
    setup.source.fail = True
    await setup.gated_poll(IDLE, seconds=200)  # the closing read of the tail
    await setup.release()
    assert setup.source.requests[-1] == "timeline"
    assert await setup.poll(IDLE) == [f"record {NEW}"]


async def test_a_failed_core_update_holds_the_record_back(setup: Setup) -> None:
    await setup.poll(ACTIVE)
    setup.source.current = timeline(START, END)
    setup.source.ids = [NEW]
    setup.core.last_update_success = False
    assert await setup.poll(RETURNING) == ["timeline"]


@pytest.mark.parametrize("interruption", ["stop", "new clean"])
async def test_nothing_is_sent_if_interrupted_between_the_read_and_the_record(
    setup: Setup, interruption: str
) -> None:
    await setup.poll(ACTIVE)
    setup.source.current = timeline(START, END)
    setup.source.ids = [NEW]
    stopping: list[asyncio.Task[None]] = []

    def interrupt() -> None:
        if interruption == "stop":
            stopping.append(setup.hass.async_create_task(setup.manager.async_stop()))
        else:
            setup.core.poll(**ACTIVE)

    # Queued while the read answers, so it runs after the read has finished and
    # before what follows it.
    loop = asyncio.get_running_loop()
    setup.source.on_answer = lambda: loop.call_soon(interrupt)
    await setup.gated_poll(RETURNING)
    await setup.release()
    for task in stopping:
        await task
    assert setup.source.records == []


# --- back-to-back cleans ----------------------------------------------------


def announced(setup: Setup) -> list[tuple[int, bool]]:
    """The records announced by the history from now on, with their silent flag."""
    calls: list[tuple[int, bool]] = []
    setup.manager.history.add_listener(
        lambda new, silent: calls.extend((entry.record_id, silent) for entry in new)
    )
    return calls


def fired(setup: Setup) -> list[int]:
    """The times of the timeline events fired from now on."""
    times: list[int] = []
    setup.manager.add_live_listener(
        lambda live, events: times.extend(event.time for event in events)
    )
    return times


@pytest.mark.parametrize("pending", ["not listed yet", "request in flight"])
async def test_a_next_clean_starting_before_the_record_reads_it_once_its_begin_is_known(
    setup: Setup, caplog: pytest.LogCaptureFixture, pending: str
) -> None:
    source = setup.source
    calls = announced(setup)
    await setup.poll(ACTIVE)
    source.current = timeline(START, END, begin=NEW)
    if pending == "not listed yet":
        assert await setup.poll(RETURNING) == ["timeline"]
    else:
        source.ids = [SEED, NEW]
        record_gate = asyncio.Event()
        answer = source.record

        async def slow(record_id: int) -> CleanRecordDetail:
            await record_gate.wait()
            return await answer(record_id)

        source.record = slow
        setup.clock.now += 30
        setup.core.poll(**RETURNING)
        await asyncio.sleep(0)
    if pending == "not listed yet":
        # Clean B starts before the record of A is listed; the robot still
        # answers with the timeline of A, so nothing is read.
        assert await setup.poll(ACTIVE) == ["timeline"]
    else:
        # Clean B starts while the record of A is asked: the request goes on
        # and the live read waits for it, then follows at once.
        sent = len(source.requests)
        setup.clock.now += 30
        setup.core.poll(**ACTIVE)
        for _ in range(5):
            await asyncio.sleep(0)
        assert source.requests[sent:] == []
        assert "Abandoning" not in caplog.text
        record_gate.set()
        await setup.settle()
        assert source.requests[sent:] == [f"record {NEW}", "timeline"]
        assert calls == [(NEW, False)]
        source.record = answer
    source.ids = [SEED, NEW]
    assert await setup.poll(ACTIVE) == ["timeline"]
    # Read early in the tail of A, it is read again during B.
    assert source.records == ([] if pending == "not listed yet" else [NEW])
    # B's own timeline gives its begin: A is older and read during B.
    source.current = timeline(START, STATE, begin=NEXT)
    assert await setup.poll(ACTIVE) == ["timeline", f"record {NEW}"]
    for _ in range(3):
        assert await setup.poll(ACTIVE) == ["timeline"]
    assert calls == [(NEW, False)]
    # B ends: its own task end opens the gate for its record.
    assert await setup.poll(RETURNING) == ["timeline"]
    source.current = timeline(START, STATE, END, begin=NEXT)
    source.ids = [SEED, NEW, NEXT]
    assert await setup.poll(DOCKING) == ["timeline", f"record {NEXT}"]
    assert calls == [(NEW, False), (NEXT, False)]


async def test_a_next_clean_right_after_the_early_record_waits_for_its_own_end(
    setup: Setup,
) -> None:
    source = setup.source
    calls = announced(setup)
    await setup.poll(ACTIVE)
    source.current = timeline(START, END)
    source.ids = [SEED, NEW]
    assert await setup.poll(RETURNING) == ["timeline", f"record {NEW}"]
    # B starts at once; the robot still answers with the timeline of A.
    await setup.poll(ACTIVE)
    assert await setup.poll(RETURNING) == ["timeline"]
    source.ids = [SEED, NEW, NEXT]
    assert await setup.poll(DOCKING) == ["timeline"]
    # Then with its own timeline, which has not ended yet.
    source.current = timeline(START, STATE, begin=NEXT)
    assert await setup.poll(DOCKING) == ["timeline"]
    assert await setup.manager.async_get_record(NEXT) is None
    source.current = timeline(START, STATE, END, begin=NEXT)
    assert await setup.poll(DOCKING) == ["timeline", f"record {NEXT}"]
    assert calls == [(NEW, False), (NEXT, False)]


@pytest.mark.parametrize("end_seen", [True, False])
async def test_a_next_clean_starting_before_the_final_read_loses_no_record(
    setup: Setup, caplog: pytest.LogCaptureFixture, end_seen: bool
) -> None:
    source = setup.source
    calls = announced(setup)
    times = fired(setup)
    source.current = timeline(START)
    await setup.poll(ACTIVE)
    # A ends with two more steps, which no read delivers before B starts: the
    # read after the end is still in flight, or no update saw the end at all.
    source.current = timeline(START, WASHED, END)
    source.ids = [SEED, NEW]
    if end_seen:
        await setup.gated_poll(RETURNING)
        source.current = timeline(START, begin=NEXT)
        source.gate = None  # the read in flight is abandoned by clean B
    else:
        source.current = timeline(START, begin=NEXT)
    await setup.poll(ACTIVE)
    assert times == [BASE, NEXT]
    # B's own timeline gives its begin at once: A is older and read during B.
    assert source.records == [NEW]
    assert await setup.poll(RETURNING) == ["timeline"]
    source.current = timeline(START, END, begin=NEXT)
    source.ids = [SEED, NEW, NEXT]
    assert await setup.poll(DOCKING) == ["timeline", f"record {NEXT}"]
    assert calls == [(NEW, False), (NEXT, False)]
    assert not [r for r in caplog.records if r.levelno >= logging.ERROR]


# --- reading an early record again ------------------------------------------


# Long enough after the last dock activity for the tail to end.
OVER = 200


async def early(setup: Setup, record_id: int = NEW, begin: int | None = None) -> None:
    """A clean ends and its record is read while the dock still works.

    ``begin``: that of its timeline, by default not the record id.
    """
    await setup.poll(ACTIVE)
    begin = record_id - 2 if begin is None else begin
    setup.source.current = timeline(START, END, begin=begin)
    setup.source.ids = [*setup.source.ids, record_id]
    setup.source.durations[record_id] = 100
    assert await setup.poll(RETURNING) == ["timeline", f"record {record_id}"]


def duration(setup: Setup, record_id: int = NEW) -> int | None:
    record = setup.manager.history.get(record_id)
    assert record is not None
    return record.duration


async def test_an_early_record_is_read_once_more_after_the_dock_work(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    calls = announced(setup)
    await early(setup)
    assert f"record {NEW} read while the dock works" in caplog.text
    setup.source.durations[NEW] = 160
    for _ in range(3):  # not while the dock works
        assert await setup.poll(DOCKING) == ["timeline"]
    assert duration(setup) == 100
    caplog.clear()
    assert await setup.poll(IDLE, seconds=OVER) == ["timeline", f"record {NEW}"]
    assert duration(setup) == 160
    for _ in range(3):
        assert await setup.poll(IDLE) == []
    assert calls == [(NEW, False)]
    assert f"record {NEW} read again, updated" in caplog.text
    assert f"reading record {NEW} again after the dock work" in caplog.text
    assert DUID not in caplog.text


@pytest.mark.parametrize(("again", "pushed"), [(160, 1), (100, 0)])
async def test_a_second_read_tells_change_listeners_only_of_new_values(
    setup: Setup, again: int, pushed: int
) -> None:
    await early(setup)
    changes: list[int | None] = []
    setup.manager.history.add_change_listener(lambda: changes.append(duration(setup)))
    setup.source.durations[NEW] = again
    assert await setup.poll(IDLE, seconds=OVER) == ["timeline", f"record {NEW}"]
    assert changes == [again] * pushed


async def test_a_record_read_after_the_dock_work_is_not_read_again(
    setup: Setup,
) -> None:
    await setup.poll(ACTIVE)
    await setup.poll(RETURNING)
    setup.source.ids = [SEED, NEW]
    assert await setup.poll(IDLE, seconds=OVER) == ["timeline", f"record {NEW}"]
    for _ in range(3):
        assert await setup.poll(IDLE) == []


async def test_missing_records_go_before_a_record_to_be_read_again(
    setup: Setup,
) -> None:
    await early(setup)
    setup.source.ids = [SEED, NEW, NEXT]
    await setup.gated_poll(IDLE, seconds=OVER)
    await setup.release()
    assert setup.source.requests[-1] == f"record {NEXT}"
    assert await setup.poll(IDLE) == [f"record {NEW}"]
    assert await setup.poll(IDLE) == []


async def test_a_next_clean_makes_the_second_read_wait_without_holding_others(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    calls = announced(setup)
    await early(setup, begin=NEW)
    caplog.clear()
    # The next clean starts before the dock work is over; the robot still
    # answers with the previous timeline, so the begin of this one is unknown.
    for _ in range(3):
        assert await setup.poll(ACTIVE, seconds=OVER) == ["timeline"]
    assert lines(caplog, "History of ...1234: 1 records to read again, wait") == [
        "History of ...1234: 1 records to read again, wait: clean begin unknown"
    ]
    # Its record is read early as usual.
    setup.source.current = timeline(START, END, begin=NEXT)
    setup.source.ids = [SEED, NEW, NEXT]
    assert await setup.poll(RETURNING) == ["timeline", f"record {NEXT}"]
    # After its dock work both are read again, one per update, oldest first.
    assert await setup.poll(IDLE, seconds=OVER) == ["timeline", f"record {NEW}"]
    assert await setup.poll(IDLE) == [f"record {NEXT}"]
    assert await setup.poll(IDLE) == []
    assert calls == [(NEW, False), (NEXT, False)]


async def test_reread_during_next_clean(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    calls = announced(setup)
    await early(setup, begin=NEW)
    setup.source.durations[NEW] = 160
    caplog.clear()
    # In a routine the next clean starts at once: there is no tail to wait for.
    assert await setup.poll(ACTIVE, seconds=OVER) == ["timeline"]
    setup.source.current = timeline(START, STATE, begin=NEXT)
    assert await setup.poll(ACTIVE) == ["timeline", f"record {NEW}"]
    for _ in range(3):  # once
        assert await setup.poll(ACTIVE) == ["timeline"]
    assert duration(setup) == 160
    assert f"reading record {NEW} again after the dock work" in caplog.text
    assert "clean active" not in caplog.text
    assert calls == [(NEW, False)]


async def test_a_second_read_that_yields_to_the_live_timeline_stays_pending(
    setup: Setup,
) -> None:
    await early(setup)
    source = setup.source
    answer = source.record

    async def hang(record_id: int) -> CleanRecordDetail:
        await asyncio.Event().wait()
        raise AssertionError

    source.record = hang
    setup.clock.now += OVER
    setup.core.poll(**IDLE)
    await asyncio.sleep(0)
    source.record = answer
    # A new clean lets it run, and the live read waits for it; after 30
    # seconds the request yields to the live read.
    setup.clock.now += 5
    setup.core.poll(**ACTIVE)
    await asyncio.sleep(0)
    assert setup.manager._history_task is not None
    await setup.poll(ACTIVE, seconds=31)
    for _ in range(5):  # the abandoned request unwinds through two tasks
        await asyncio.sleep(0)
    assert setup.manager._yielded == {NEW}
    await setup.poll(RETURNING)
    assert await setup.poll(IDLE, seconds=OVER) == ["timeline", f"record {NEW}"]


async def test_a_failed_second_read_keeps_the_record_and_is_retried_as_usual(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    calls = announced(setup)
    await early(setup)
    setup.source.failing = {NEW}
    assert await setup.poll(IDLE, seconds=OVER) == ["timeline", f"record {NEW}"]
    assert duration(setup) == 100
    assert f"the cached record {NEW} is kept" in caplog.text
    assert await setup.poll(IDLE) == []  # not before the retry is due
    for _ in range(3):
        assert await setup.poll(IDLE, seconds=1800) == [f"record {NEW}"]
    assert await setup.poll(IDLE, seconds=1800) == []
    assert f"giving up on record {NEW}" in caplog.text
    assert duration(setup) == 100
    assert calls == [(NEW, False)]


async def test_the_second_read_survives_a_restart(
    hass: HomeAssistant, setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await early(setup)
    await setup.manager.async_stop()
    manager = VacuumManager(hass, setup.manager.entry, setup.core)
    manager.source = manager.history.source = setup.source
    await manager.async_start()
    assert "1 records to be read again after the dock work" in caplog.text
    calls: list[Any] = []
    manager.history.add_listener(lambda *args: calls.append(args))
    setup.source.durations[NEW] = 160
    assert await setup.poll(IDLE) == [f"record {NEW}"]
    record = manager.history.get(NEW)
    assert record is not None
    assert record.duration == 160
    assert await setup.poll(IDLE) == []
    assert calls == []
    await manager.async_stop()


async def test_a_record_asked_by_a_client_during_the_dock_work_is_read_again(
    setup: Setup,
) -> None:
    await setup.poll(ACTIVE)
    setup.source.current = timeline(START, END)
    await setup.poll(RETURNING)
    setup.source.ids = [SEED, NEW]
    assert await setup.manager.async_get_record(NEW) is not None
    await setup.settle()
    assert await setup.poll(IDLE, seconds=OVER) == ["timeline", f"record {NEW}"]


async def test_a_record_that_fails_during_the_dock_work_is_read_right_after_it(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await setup.poll(ACTIVE)
    setup.source.current = timeline(START, END)
    setup.source.ids = [SEED, NEW]
    setup.source.failing = {NEW}
    assert await setup.poll(RETURNING) == ["timeline", f"record {NEW}"]
    setup.source.failing = set()
    caplog.clear()
    for _ in range(3):
        assert await setup.poll(DOCKING) == ["timeline"]
    assert lines(caplog, "History of ...1234: 1 records pending") == []
    assert await setup.poll(IDLE, seconds=OVER) == ["timeline", f"record {NEW}"]
    assert setup.manager.history.get(NEW) is not None
    # It was read after the dock work, so once is enough.
    assert await setup.poll(IDLE) == []


async def test_an_error_after_a_timeline_read_is_contained_and_logged(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    errors: list[dict[str, Any]] = []
    asyncio.get_running_loop().set_exception_handler(
        lambda loop, context: errors.append(context)
    )
    await setup.poll(ACTIVE)
    setup.source.current = timeline(START, END)
    await setup.gated_poll(RETURNING)

    def broken(*args: Any) -> int | None:
        raise ValueError("SECRET-TOKEN-1f9d")

    setup.manager.history.async_next_due = broken
    await setup.release()
    assert errors == []
    assert "Record fetch of ...1234 after the timeline read skipped: ValueError" in (
        caplog.text
    )
    assert "SECRET" not in caplog.text
