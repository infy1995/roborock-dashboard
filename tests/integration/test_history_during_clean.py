"""The history of finished cleans, read while another clean runs."""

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
    make_timeline,
    timeline_event,
)
from tests.timeline_helpers import BASE

PACKAGE = "custom_components.roborock_dashboard"
DUID = "duid-during-1234"

# A finished clean, the one before it, the clean in progress and the next one.
OLDER = BASE - 6000
PREV = BASE - 3000
NOW = BASE
NEXT = BASE + 3000
# An id the robot lists at or above the begin of the clean in progress.
LATER = NOW + 60

# The robot pushed its cleaning state; core has not polled ``in_cleaning`` yet.
PUSHED = {**IDLE, "state": RoborockStateCode.segment_cleaning}
UNKNOWN = "fetch waits: clean begin unknown"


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
    """A robot with a live timeline, a list of past cleans and their timelines."""

    supports_history = True
    supports_past_maps = False
    dock_has_tray = False
    supports_dust_count = False

    def __init__(self) -> None:
        self.supports_live = True
        self.ids: list[int] = []
        self.current = CleanTimeline(None, [])
        self.requests: list[str] = []
        self.gate: asyncio.Event | None = None

    def record_ids(self) -> list[int]:
        return sorted(self.ids, reverse=True)

    def watch_map_saves(self, callback: object) -> None:
        return None

    def lists_no_cleans(self) -> bool:
        return False

    def room_names(self) -> dict[int, str]:
        return {}

    def current_map_flag(self) -> int | None:
        return None

    def known_map_flags(self) -> tuple[int, ...]:
        return ()

    def map_name(self, map_flag: int) -> str | None:
        return None

    async def live_timeline(self, current: CleanTimeline | None) -> CleanTimeline:
        self.requests.append("live")
        answer = self.current
        if self.gate is not None:
            await self.gate.wait()
        return answer

    async def record(self, record_id: int) -> CleanRecordDetail:
        self.requests.append(f"record {record_id}")
        return CleanRecordDetail(begin=record_id)

    async def timeline(self, begin: int) -> CleanTimeline:
        self.requests.append(f"timeline {begin}")
        return make_timeline(2, begin)


class Setup:
    def __init__(
        self,
        hass: HomeAssistant,
        clock: SimpleNamespace,
        manager: VacuumManager,
        core: FakeCoordinator,
        robot: Robot,
    ) -> None:
        self.hass = hass
        self.clock = clock
        self.manager = manager
        self.core = core
        self.robot = robot

    async def start(self) -> None:
        await self.manager.async_start()
        await self.hass.async_block_till_done(wait_background_tasks=True)

    async def poll(self, values: dict[str, Any], seconds: float = 30) -> list[str]:
        """One core update; returns the requests it led to."""
        before = len(self.robot.requests)
        self.clock.now += seconds
        self.core.poll(**values)
        await self.hass.async_block_till_done(wait_background_tasks=True)
        return self.robot.requests[before:]


def make_setup(
    hass: HomeAssistant, clock: SimpleNamespace, values: dict[str, Any] = IDLE
) -> Setup:
    core = FakeCoordinator(make_properties_api(FakeStatus(**values)), DUID)
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    manager = VacuumManager(hass, entry, core)
    robot = Robot()
    manager.source = manager.history.source = robot
    return Setup(hass, clock, manager, core, robot)


@pytest.fixture
async def setup(hass: HomeAssistant, clock: SimpleNamespace):
    result = make_setup(hass, clock)
    await result.start()
    yield result
    await result.manager.async_stop()


def limit_line(begin: int) -> str:
    return (
        f"History of ...1234: records from {begin} on belong to the clean in progress"
    )


async def test_history_is_read_during_a_clean(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.ids = [OLDER]
    setup.robot.current = make_timeline(2, NOW)
    assert await setup.poll(ACTIVE) == ["live", f"record {OLDER}"]
    assert await setup.poll(ACTIVE) == ["live", f"timeline {OLDER}"]
    assert await setup.poll(ACTIVE) == ["live"]
    assert setup.manager.history.timeline(OLDER) is not None
    assert f"History of ...1234: fetching record {OLDER}" in caplog.messages
    assert [m for m in caplog.messages if "records from" in m] == [limit_line(NOW)]
    assert "clean active" not in caplog.text
    assert DUID not in caplog.text


async def test_clean_in_progress_id_is_not_requested(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.ids = [OLDER, PREV, LATER]
    setup.robot.current = make_timeline(2, NOW)
    setup.core.last_update_success = False
    # The vacuum is unavailable: no live read, so the begin stays unknown.
    assert await setup.poll(ACTIVE) == []
    assert (
        "History of ...1234: 3 records pending, fetch waits: clean begin unknown"
        in caplog.messages
    )
    setup.core.last_update_success = True
    requests = []
    for _ in range(6):
        requests += await setup.poll(ACTIVE)
    assert [r for r in requests if r != "live"] == [
        f"record {PREV}",
        f"timeline {PREV}",
        f"record {OLDER}",
        f"timeline {OLDER}",
    ]
    # The robot lists the clean in progress only after its begin was taken.
    setup.robot.ids.append(NOW)
    sent = len(setup.robot.requests)
    for record_id in (LATER, NOW):
        assert await setup.manager.async_get_record(record_id) is None
        assert (
            f"Record {record_id} of ...1234 not requested: the clean in progress"
            in caplog.messages
        )
    assert setup.robot.requests[sent:] == []
    # The lasting reason is given also while another one holds requests back.
    caplog.clear()
    setup.core.last_update_success = False
    assert await setup.manager.async_get_record(NOW) is None
    assert caplog.messages == [
        f"Record {NOW} of ...1234 not requested: the clean in progress"
    ]
    setup.core.last_update_success = True
    # A stored record of that id (as if read before) gets no timeline either.
    robot = setup.robot
    robot.supports_history = False
    assert await setup.manager.history.async_ensure(NOW) is not None
    robot.supports_history = True
    assert setup.manager.history.wants_timeline(NOW)
    sent = len(robot.requests)
    assert await setup.manager.async_get_record(NOW) is not None
    assert (
        f"Timeline of record {NOW} of ...1234 not requested: the clean in progress"
        in caplog.messages
    )
    assert robot.requests[sent:] == []


async def test_begin_unknown_waits_after_restart_mid_clean(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    setup = make_setup(hass, clock, ACTIVE)
    setup.robot.ids = [OLDER, LATER]
    await setup.start()
    assert setup.robot.requests == ["live"]  # the baseline: no begin yet
    for _ in range(2):
        assert await setup.poll(ACTIVE) == ["live"]
    assert f"History of ...1234: 2 records pending, {UNKNOWN}" in caplog.messages
    assert await setup.manager.async_get_record(OLDER) is None
    assert f"Record {OLDER} of ...1234 not requested: clean begin unknown" in (
        caplog.messages
    )
    setup.robot.current = make_timeline(2, NOW)
    assert await setup.poll(ACTIVE) == ["live", f"record {OLDER}"]
    assert await setup.poll(ACTIVE) == ["live", f"timeline {OLDER}"]
    assert await setup.poll(ACTIVE) == ["live"]
    await setup.manager.async_stop()


def finished(begin: int) -> CleanTimeline:
    """The timeline of a clean whose task ended."""
    return CleanTimeline(
        begin,
        [
            timeline_event(CleanTimelineEventType.clean_start, begin),
            timeline_event(CleanTimelineEventType.task_end, begin + 1),
        ],
    )


@pytest.mark.parametrize("stale", ["listed", "cached", "from the state"])
async def test_stale_live_timeline_does_not_set_before(
    setup: Setup, caplog: pytest.LogCaptureFixture, stale: str
) -> None:
    robot = setup.robot
    values = ACTIVE
    if stale == "cached":
        robot.ids = [PREV]
        assert await setup.poll(IDLE) == [f"record {PREV}"]
        robot.ids = [OLDER, PREV]
    elif stale == "listed":
        robot.ids = [OLDER, PREV]
    else:
        # Not listed yet, but a clean seen from the state recognises the
        # finished timeline as the one from before it.
        robot.ids = [OLDER]
        values = PUSHED
    robot.current = finished(PREV)
    for _ in range(3):
        assert await setup.poll(values) == ["live"]
    assert setup.manager._clean_begin is None
    assert UNKNOWN in caplog.text
    refused = (
        f"Live timeline of ...1234 begins at {PREV}, a finished clean; "
        "the history waits"
    )
    assert caplog.messages.count(refused) == (0 if stale == "from the state" else 1)
    # Its own timeline, once it appears, sets the limit.
    robot.current = make_timeline(2, NOW)
    requests = await setup.poll(ACTIVE)
    assert requests[0] == "live"
    # Of the first fill the newest goes first; a clean listed later is news.
    first = PREV if stale == "listed" else OLDER
    assert requests[1:] == [f"record {first}"]
    assert setup.manager._clean_begin == NOW


async def test_robot_without_live_keeps_waiting(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.supports_live = False
    setup.robot.ids = [OLDER]
    for _ in range(3):
        assert await setup.poll(ACTIVE) == []
    assert f"History of ...1234: 1 records pending, {UNKNOWN}" in caplog.messages
    assert await setup.poll(IDLE) == []  # the tail of the clean
    assert await setup.poll(IDLE, seconds=120) == [f"record {OLDER}"]


async def test_timeline_of_older_record_during_clean(setup: Setup) -> None:
    setup.robot.ids = [PREV]
    assert await setup.poll(IDLE) == [f"record {PREV}"]
    assert setup.manager.history.wants_timeline(PREV)
    setup.robot.current = make_timeline(2, NOW)
    assert await setup.poll(ACTIVE) == ["live", f"timeline {PREV}"]
    assert setup.manager.history.timeline(PREV) is not None


async def test_routine_without_idle_between_cleans_raises_the_limit(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    robot = setup.robot
    robot.current = make_timeline(2, NOW)
    assert await setup.poll(ACTIVE) == ["live"]
    # The next clean of a routine starts at once: core never reports idle. The
    # robot lists the first clean before it answers with the next timeline.
    robot.ids = [NOW]
    assert await setup.poll(ACTIVE) == ["live"]
    robot.current = make_timeline(2, NEXT)
    assert await setup.poll(ACTIVE) == ["live", f"record {NOW}"]
    # A late answer with the first clean's timeline does not lower the limit.
    robot.current = make_timeline(3, NOW)
    assert await setup.poll(ACTIVE) == ["live", f"timeline {NOW}"]
    assert setup.manager._clean_begin == NEXT
    assert [m for m in caplog.messages if "records from" in m] == [
        limit_line(NOW),
        limit_line(NEXT),
    ]


async def test_the_limit_is_forgotten_when_the_clean_ends_and_starts(
    setup: Setup,
) -> None:
    setup.robot.current = make_timeline(2, NOW)
    await setup.poll(ACTIVE)
    assert setup.manager._clean_begin == NOW
    await setup.poll(IDLE)
    assert setup.manager._clean_begin is None
    await setup.poll(IDLE, seconds=300)
    setup.robot.current = finished(NOW)
    setup.robot.ids = [NOW]
    await setup.poll(ACTIVE)
    assert setup.manager._clean_begin is None


async def test_a_read_answered_after_the_clean_ended_sets_no_limit(
    setup: Setup,
) -> None:
    setup.robot.current = make_timeline(2, NOW)
    setup.robot.gate = asyncio.Event()
    setup.clock.now += 30
    setup.core.poll(**ACTIVE)
    await asyncio.sleep(0)
    setup.core.poll(**IDLE)  # the clean ends while its read is in flight
    setup.robot.gate.set()
    setup.robot.gate = None
    await setup.hass.async_block_till_done(wait_background_tasks=True)
    assert setup.manager.live.timeline.begin == NOW
    assert setup.manager._clean_begin is None


async def test_on_demand_timeline_of_the_clean_in_progress_is_refused(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    late = NOW + 10
    setup.robot.ids = [late]
    assert await setup.poll(IDLE) == [f"record {late}"]
    setup.robot.current = make_timeline(2, NOW)
    assert await setup.poll(ACTIVE) == ["live"]
    assert await setup.manager.async_get_record(late) is not None
    assert (
        f"Timeline of record {late} of ...1234 not requested: the clean in progress"
        in caplog.messages
    )
    assert f"timeline {late}" not in setup.robot.requests


async def test_the_previous_timeline_after_a_confirmed_start_sets_no_limit(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    robot = setup.robot
    robot.current = make_timeline(2, PREV)
    assert await setup.poll(ACTIVE) == ["live"]
    assert await setup.poll(IDLE) == ["live"]  # its tail; the dock still works
    # Core confirms the next clean at once, before the robot lists the first;
    # the robot still answers with the first clean's timeline.
    for _ in range(2):
        assert await setup.poll(ACTIVE) == ["live"]
    assert setup.manager._clean_begin is None
    assert (
        caplog.messages.count(
            f"Live timeline of ...1234 begins at {PREV}, a finished clean; "
            "the history waits"
        )
        == 1
    )
    robot.ids = [PREV]
    robot.current = make_timeline(2, NOW)
    assert await setup.poll(ACTIVE) == ["live", f"record {PREV}"]
    assert setup.manager._clean_begin == NOW


@pytest.mark.parametrize(
    "skew", [0, 1, 5], ids=["same second", "one second later", "the largest skew"]
)
async def test_a_restart_in_a_new_clean_recognises_the_finished_clean_by_its_record(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    skew: int,
) -> None:
    # The robot still answers with the timeline of the clean before this one,
    # and lists that clean's record a moment after its live begin.
    setup = make_setup(hass, clock, ACTIVE)
    setup.robot.ids = [OLDER, PREV + skew]
    setup.robot.current = finished(PREV)
    await setup.start()
    for _ in range(3):
        assert await setup.poll(ACTIVE) == ["live"]
    assert setup.manager._begin_before_clean is None
    assert setup.manager._clean_begin is None
    assert (
        f"Live timeline of ...1234 begins at {PREV}, a finished clean; "
        "the history waits"
    ) in caplog.messages
    await setup.manager.async_stop()


async def test_a_restart_in_a_new_clean_keeps_a_record_beyond_the_skew(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    # A record 6 s after the live begin is another clean: the limit is taken.
    setup = make_setup(hass, clock, ACTIVE)
    setup.robot.ids = [OLDER, PREV + 6]
    setup.robot.current = finished(PREV)
    await setup.start()
    for _ in range(3):
        await setup.poll(ACTIVE)
    assert setup.manager._clean_begin == PREV
    await setup.manager.async_stop()


async def test_a_restart_in_a_new_clean_recognises_a_held_record_by_its_skew(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The record is in the cache, whatever the robot lists now.
    setup = make_setup(hass, clock, IDLE)
    setup.robot.ids = [PREV + 1]
    await setup.start()
    assert await setup.poll(IDLE) == [f"record {PREV + 1}"]
    assert setup.manager.history.get(PREV + 1) is not None
    monkeypatch.setattr(setup.manager.history, "listed_ids", lambda: [])
    setup.manager._activity.was_active = True
    setup.manager._begin_before_clean = None
    setup.manager._take_clean_begin(PREV)
    assert setup.manager._clean_begin is None
    assert (
        f"Live timeline of ...1234 begins at {PREV}, a finished clean; "
        "the history waits"
    ) in caplog.messages
    await setup.manager.async_stop()
