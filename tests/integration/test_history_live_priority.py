"""A live timeline read waits for the history request in flight, then yields."""

import asyncio
import logging
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard import history as history_module
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import DOMAIN, HISTORY_YIELD_SECONDS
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
DUID = "duid-priority-1234"

# A finished clean, another one, and the clean in progress.
OLDER = BASE - 6000
PREV = BASE - 3000
NOW = BASE

WAITS = "Live timeline of ...1234 waits for the {} request"
YIELDED = "History of ...1234: the {} request of {} yielded to the live timeline"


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
    """A robot whose record and past timeline answers can be held back."""

    supports_history = True
    supports_past_maps = False
    dock_has_tray = False
    supports_dust_count = False
    supports_live = True

    def __init__(self) -> None:
        self.ids: list[int] = []
        self.current = CleanTimeline(None, [])
        self.requests: list[str] = []
        # Holds the answer to a record or past timeline request while set.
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
        return self.current

    async def _held(self) -> None:
        if self.gate is not None:
            await self.gate.wait()

    async def record(self, record_id: int) -> CleanRecordDetail:
        self.requests.append(f"record {record_id}")
        await self._held()
        return CleanRecordDetail(begin=record_id)

    async def timeline(self, begin: int) -> CleanTimeline:
        self.requests.append(f"timeline {begin}")
        await self._held()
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

    async def settle(self) -> None:
        await self.hass.async_block_till_done(wait_background_tasks=True)

    async def poll(self, values: dict[str, Any], seconds: float = 30) -> list[str]:
        """One core update; returns the requests it led to."""
        before = len(self.robot.requests)
        self.clock.now += seconds
        self.core.poll(**values)
        if self.robot.gate is None:
            await self.settle()
        else:
            for _ in range(5):  # what is held back stays in flight
                await asyncio.sleep(0)
        return self.robot.requests[before:]

    async def hold(self, values: dict[str, Any], seconds: float = 30) -> list[str]:
        """A core update whose history request stays in flight."""
        self.robot.gate = asyncio.Event()
        return await self.poll(values, seconds)

    async def release(self) -> list[str]:
        """Answer the request held back; returns the requests that followed."""
        assert self.robot.gate is not None
        before = len(self.robot.requests)
        self.robot.gate.set()
        self.robot.gate = None
        await self.settle()
        return self.robot.requests[before:]


@pytest.fixture
async def setup(hass: HomeAssistant, clock: SimpleNamespace):
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    manager = VacuumManager(hass, entry, core)
    robot = Robot()
    manager.source = manager.history.source = robot
    await manager.async_start()
    await hass.async_block_till_done(wait_background_tasks=True)
    result = Setup(hass, clock, manager, core, robot)
    yield result
    if robot.gate is not None:
        robot.gate.set()
    await manager.async_stop()


def finished(begin: int) -> CleanTimeline:
    """The timeline of a clean whose task ended."""
    return CleanTimeline(
        begin,
        [
            timeline_event(CleanTimelineEventType.clean_start, begin),
            timeline_event(CleanTimelineEventType.task_end, begin + 1),
        ],
    )


async def timeline_in_flight(setup: Setup, record_id: int = OLDER) -> None:
    """Read the record idle, then hold its timeline request during a clean."""
    setup.robot.ids = [record_id]
    assert await setup.poll(IDLE) == [f"record {record_id}"]
    setup.robot.current = make_timeline(2, NOW)
    # The live read goes first and gives the begin; then the timeline is asked.
    assert await setup.hold(ACTIVE) == ["live", f"timeline {record_id}"]


async def test_live_read_waits_for_a_young_history_request(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await timeline_in_flight(setup)
    caplog.clear()
    assert await setup.poll(ACTIVE, seconds=5) == []
    assert await setup.poll(ACTIVE, seconds=25) == []
    assert caplog.messages.count(WAITS.format("past timeline")) == 1
    assert "Abandoning" not in caplog.text
    # The end of the history request starts the live read at once.
    assert await setup.release() == ["live"]
    assert setup.manager.history.timeline(OLDER) is not None
    assert setup.manager._yielded == set()


async def test_a_request_exactly_as_old_as_the_limit_still_waits(
    setup: Setup,
) -> None:
    await timeline_in_flight(setup)
    assert await setup.poll(ACTIVE, seconds=HISTORY_YIELD_SECONDS) == []
    assert await setup.release() == ["live"]


async def test_live_read_cancels_an_old_history_request_and_skips_its_id(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await timeline_in_flight(setup)
    caplog.clear()
    assert await setup.poll(ACTIVE, seconds=31) == ["live"]
    assert YIELDED.format("past timeline", OLDER) in caplog.messages
    assert (
        "Abandoning the past timeline request of ...1234: timeline read"
        in caplog.messages
    )
    assert setup.manager._yielded == {OLDER}
    setup.robot.gate = None
    await setup.settle()
    # Not asked again in the background while the clean runs.
    history = setup.manager.history
    assert history.async_next_due(False, *setup.manager._history_limits()) is None
    for _ in range(3):
        assert await setup.poll(ACTIVE) == ["live"]
    # The clean ends; once its tail is over the timeline is asked again.
    assert await setup.poll(IDLE) == ["live"]
    requests = await setup.poll(IDLE, seconds=300)
    assert f"timeline {OLDER}" in requests
    assert setup.manager._yielded == set()
    assert history.timeline(OLDER) is not None
    assert DUID not in caplog.text


async def test_forced_live_read_cancels_at_once(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await timeline_in_flight(setup)
    setup.clock.now += 1
    caplog.clear()
    await setup.manager.async_refresh_live(force=True)
    assert setup.robot.requests[-1] == "live"
    assert (
        "Abandoning the past timeline request of ...1234: timeline read"
        in caplog.messages
    )
    assert "yielded" not in caplog.text
    assert "waits for" not in caplog.text
    assert setup.manager._yielded == set()


async def test_new_clean_does_not_cancel_history(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.ids = [OLDER]
    setup.robot.current = make_timeline(2, NOW)
    assert await setup.hold(IDLE) == [f"record {OLDER}"]
    caplog.clear()
    # The clean starts while the record request is in flight; the first live
    # read of the clean waits for it.
    assert await setup.poll(ACTIVE, seconds=5) == []
    assert "Abandoning" not in caplog.text
    assert WAITS.format("record") in caplog.messages
    assert await setup.release() == ["live"]
    assert setup.manager.history.get(OLDER) is not None


async def test_yielded_kept_between_cleans_and_cleared_when_idle(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await timeline_in_flight(setup)
    assert await setup.poll(ACTIVE, seconds=31) == ["live"]
    setup.robot.gate = None
    await setup.settle()
    assert setup.manager._yielded == {OLDER}
    # The clean ends and the next one of a routine starts within its tail.
    assert await setup.poll(IDLE) == ["live"]
    assert setup.manager._yielded == {OLDER}
    assert await setup.poll(ACTIVE) == ["live"]
    assert setup.manager._yielded == {OLDER}
    assert await setup.poll(ACTIVE) == ["live"]
    assert setup.robot.requests.count(f"timeline {OLDER}") == 1  # the one cancelled
    # The routine ends; the robot is idle once the tail is over.
    caplog.clear()
    assert await setup.poll(IDLE) == ["live"]
    assert setup.manager._yielded == {OLDER}
    requests = await setup.poll(IDLE, seconds=300)
    assert requests == ["live", f"timeline {OLDER}"]
    assert setup.manager._yielded == set()
    cleared = "History of ...1234: idle again; 1 records that yielded are asked again"
    assert caplog.messages.count(cleared) == 1
    # Later idle updates log nothing more about it.
    await setup.poll(IDLE)
    assert caplog.messages.count(cleared) == 1


async def test_wait_line_logged_once_per_wait(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await timeline_in_flight(setup)
    caplog.clear()
    # Two updates with a live read due wait for the same request.
    for _ in range(2):
        assert await setup.poll(ACTIVE, seconds=15) == []
    assert caplog.messages.count(WAITS.format("past timeline")) == 1
    assert await setup.release() == ["live"]
    # The next request is another wait, logged once again.
    setup.robot.ids = [OLDER, PREV]
    assert await setup.hold(ACTIVE, seconds=30) == ["live", f"record {PREV}"]
    for _ in range(2):
        assert await setup.poll(ACTIVE, seconds=15) == []
    assert caplog.messages.count(WAITS.format("record")) == 1
    assert await setup.release() == ["live"]
    assert caplog.messages.count(WAITS.format("past timeline")) == 1


async def test_history_done_schedules_closing_read_and_never_raises(
    setup: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager = setup.manager
    robot = setup.robot
    robot.current = finished(NOW)
    assert await setup.poll(ACTIVE) == ["live"]
    # The clean ends; the timeline shows its task end, so its record may be
    # read early in the tail, once the robot lists it.
    assert await setup.poll(IDLE) == ["live"]
    robot.ids = [NOW]
    assert await setup.hold(IDLE, seconds=100) == ["live", f"record {NOW}"]
    # The tail ends while the record request is in flight: the closing read
    # waits for it and is not lost.
    caplog.clear()
    assert await setup.poll(IDLE, seconds=25) == []
    assert manager._activity.final_pending
    assert WAITS.format("record") in caplog.messages
    assert await setup.release() == ["live"]
    assert not manager._activity.final_pending

    # A finished task that is no longer the current one schedules nothing.
    calls: list[bool] = []
    real = manager._schedule

    def spy(force: bool = False) -> asyncio.Task[None] | None:
        calls.append(force)
        return real(force)

    monkeypatch.setattr(manager, "_schedule", spy)
    held = asyncio.Event()
    task = manager._start_history(held.wait())
    manager._history_task = None
    held.set()
    await task
    assert calls == []

    # Nor does one that ends after the stop began.
    held = asyncio.Event()
    task = manager._start_history(held.wait())
    manager._stopped = True
    held.set()
    await task
    assert calls == []
    manager._stopped = False

    # A failing schedule is logged by its type and not raised.
    def broken(force: bool = False) -> None:
        raise RuntimeError("SECRET-PAYLOAD")

    monkeypatch.setattr(manager, "_schedule", broken)
    held = asyncio.Event()
    task = manager._start_history(held.wait())
    held.set()
    await task
    assert (
        "Live timeline read of ...1234 after the history request skipped: "
        "RuntimeError" in caplog.messages
    )
    assert "SECRET" not in caplog.text


async def test_request_id_none_is_not_yielded(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    setup.robot.current = make_timeline(2, NOW)
    assert await setup.poll(ACTIVE) == ["live"]
    # A history job between its requests: no record is asked right now.
    held = asyncio.Event()
    manager._start_history(held.wait())
    assert manager.history.request_id is None
    assert await setup.poll(ACTIVE, seconds=31) == ["live"]
    assert manager._yielded == set()
    assert YIELDED.format("record", None) in caplog.messages
    held.set()


async def test_a_done_history_task_does_not_make_a_live_read_wait(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    task = asyncio.get_running_loop().create_future()
    task.set_result(None)
    manager._history_task = task  # type: ignore[assignment]  # done, callback pending
    manager._history_started = setup.clock.now - 1000
    caplog.clear()
    assert manager._waits_for_history(setup.clock.now) is False
    assert "waits for" not in caplog.text
    assert "yielded" not in caplog.text
    assert manager._yielded == set()
    manager._history_task = None


async def test_a_cancelled_history_task_schedules_nothing(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager = setup.manager
    calls: list[bool] = []
    monkeypatch.setattr(manager, "_schedule", lambda force=False: calls.append(force))
    held = asyncio.Event()
    task = manager._start_history(held.wait())
    manager._waited_for = task
    task.cancel()
    await asyncio.wait({task})
    assert calls == []
    assert manager._history_task is None
    assert manager._waited_for is None


async def test_the_wait_line_is_logged_again_for_a_new_request(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    now = setup.clock.now
    held = asyncio.Event()
    first = manager._start_history(held.wait())
    assert manager._waits_for_history(now) is True
    assert manager._waited_for is first
    # The request ends without a wait of its own; another one starts.
    held.set()
    await first
    assert manager._waited_for is None
    caplog.clear()
    second = manager._start_history(asyncio.Event().wait())
    assert manager._waits_for_history(now) is True
    assert caplog.messages.count(WAITS.format("record")) == 1
    # An abandoned request clears it too.
    manager._cancel_history("test")
    assert manager._waited_for is None
    await asyncio.wait({second})
    caplog.clear()
    manager._start_history(asyncio.Event().wait())
    assert manager._waits_for_history(now) is True
    assert caplog.messages.count(WAITS.format("record")) == 1


async def test_an_on_demand_timeline_read_yields_like_the_background(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    setup.robot.ids = [OLDER]
    assert await setup.poll(IDLE) == [f"record {OLDER}"]
    assert manager.history.wants_timeline(OLDER)
    setup.robot.current = make_timeline(2, NOW)
    setup.robot.gate = asyncio.Event()
    asked = asyncio.ensure_future(manager.async_get_record(OLDER))
    await asyncio.sleep(0)
    assert setup.robot.requests[-1] == f"timeline {OLDER}"
    caplog.clear()
    # Young: the live read of the clean waits for it.
    assert await setup.poll(ACTIVE, seconds=5) == []
    assert WAITS.format("past timeline") in caplog.messages
    # Old: it yields, and the caller gets the record without its timeline.
    assert await setup.poll(ACTIVE, seconds=26) == ["live"]
    record = await asked
    assert record is not None
    assert YIELDED.format("past timeline", OLDER) in caplog.messages
    assert manager._yielded == {OLDER}
    assert manager.history.wants_timeline(OLDER)
