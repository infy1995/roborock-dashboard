"""Core's refresh that we ask for once per clean, when the dock is done.

The robot sits on its dock (charging) right after dock work while core still
reports the clean: core's own refresh then, instead of waiting for its next
poll. On the photo robot of ``tests/photo_robot.py`` (its fixtures are in
``conftest.py``); core's refresh is answered through the robot, as
``core refresh``. The simulated vacuum never reaches it: its clean is closed
at the return, before the wash.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import Any
from unittest.mock import Mock, patch

import pytest
from homeassistant.util import dt as dt_util
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard.const import STATE_REFRESH_SPACING_SECONDS
from custom_components.roborock_dashboard.manager import (
    REASON_CORE_REFRESH,
    PhotoAnswer,
)
from custom_components.roborock_dashboard.parsing import ObstaclePhotoRef
from tests.live_helpers import ACTIVE, IDLE
from tests.photo_robot import IDS, OLDER, SHORT, Setup, uid

PACKAGE = "custom_components.roborock_dashboard"
REFRESH = "core refresh"
MAP = "current map"
OPEN = RoborockInCleaning.global_clean_not_complete


def open_clean(state: RoborockStateCode) -> dict[str, Any]:
    """Core's status of a clean it still reports, in this state of the robot."""
    return {"in_cleaning": OPEN, "state": state}


WASHING = open_clean(RoborockStateCode.washing_the_mop)
CHARGING = open_clean(RoborockStateCode.charging)
CHARGING_COMPLETE = open_clean(RoborockStateCode.charging_complete)
# On the dock with core's clean closed.
DOCKED = {
    "in_cleaning": RoborockInCleaning.complete,
    "state": RoborockStateCode.charging,
}
DUE = f"State refresh of {SHORT} after dock work due: {{}} -> charging"
ASKED = f"State refresh of {SHORT} after dock work asked"
WAITS = f"State refresh of {SHORT} after dock work waits ({{}})"
NOT_ASKED = f"State refresh of {SHORT} after dock work not asked ({{}})"
DROPPED = f"State refresh of {SHORT} after dock work dropped: {{}}"
TOOK_END = f"State refresh of {SHORT}: core's state charging -> charging"


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


class CoreRefresh:
    """Core's ``async_refresh`` on the fake coordinator.

    As core's: its update calls the coordinator's listeners inside the
    refresh, by default with the clean closed (the robot had ended it). Held,
    failed and counted through the robot; core's ``update_map`` answers as
    ``current map``.
    """

    def __init__(self, setup: Setup) -> None:
        self.setup = setup
        # What core's refresh finds: the clean closed, unless set to ``False``.
        self.ends = True
        # What was in flight when core's listeners ran inside the refresh.
        self.inner: list[str | None] = []
        setup.core.on_refresh = self.refresh
        setup.core.update_map = self.update_map
        setup.core.last_home_update = None
        setup.robot.every_map = True
        # Quiet otherwise: the status says the robot takes photos (no question)
        # and there is none on the map, no record to read.
        setup.robot.camera = 1 << 10
        setup.robot.refs = []

    async def refresh(self) -> None:
        await self.setup.robot._answer("core", REFRESH, None)
        self.setup.core.poll(**(IDLE if self.ends else {}))
        self.inner.append(self.setup.manager.job_in_flight)

    async def update_map(self) -> None:
        await self.setup.robot._answer("map", MAP, None)
        self.setup.core.last_home_update = dt_util.utcnow()


@pytest.fixture
def core(setup: Setup) -> CoreRefresh:
    return CoreRefresh(setup)


async def washed(setup: Setup) -> None:
    """A clean that core reports, and the dock washing the mop after it."""
    assert await setup.poll(ACTIVE) == ["live"]
    assert await setup.poll(WASHING, seconds=10) == ["live"]


async def held(setup: Setup) -> None:
    """Core's refresh after dock work runs until ``setup.release()``."""
    await washed(setup)
    setup.robot.held = {"core"}
    setup.robot.gate = asyncio.Event()
    assert await setup.poll(CHARGING, seconds=5) == ["live", REFRESH]
    assert setup.manager.job_in_flight == "core refresh"


async def test_the_dock_done_with_the_clean_open_asks_core_once_after_the_read(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    await washed(setup)

    # The state read of the push first, then core's refresh, which closes the
    # clean: its closing read follows.
    assert await setup.poll(CHARGING, seconds=5) == ["live", REFRESH, "live"]

    assert setup.core.full_refreshes == 1
    assert caplog.messages.count(DUE.format("washing_the_mop")) == 1
    assert caplog.messages.count(ASKED) == 1
    # Whether it took the end: the clean is over (core's state name only).
    assert TOOK_END in caplog.messages
    assert f"Clean of {SHORT}: charging after the clean" not in caplog.messages
    assert setup.manager.live.active is False
    # Its own core update ran with it in flight.
    assert core.inner == ["core refresh"]
    # It writes nothing and sends no control.
    assert setup.robot.sent == []
    for _ in range(3):
        assert REFRESH not in await setup.poll()
    assert setup.core.full_refreshes == 1


@pytest.mark.parametrize(
    "work",
    [
        RoborockStateCode.washing_the_mop_2,
        RoborockStateCode.emptying_the_bin,
        RoborockStateCode.back_to_dock_washing_duster,
        RoborockStateCode.detaching_the_mop,
    ],
)
async def test_every_dock_work_counts(
    setup: Setup, core: CoreRefresh, work: RoborockStateCode
) -> None:
    assert await setup.poll(ACTIVE) == ["live"]
    await setup.poll(open_clean(work), seconds=10)
    assert REFRESH in await setup.poll(CHARGING, seconds=5)


@pytest.mark.parametrize(
    "before", [RoborockStateCode.returning_home, RoborockStateCode.docking]
)
async def test_charging_after_the_way_home_is_no_trigger(
    setup: Setup,
    core: CoreRefresh,
    caplog: pytest.LogCaptureFixture,
    before: RoborockStateCode,
) -> None:
    assert await setup.poll(ACTIVE) == ["live"]
    await setup.poll(open_clean(before), seconds=10)
    assert REFRESH not in await setup.poll(CHARGING, seconds=5)
    assert REFRESH not in await setup.poll(CHARGING_COMPLETE, seconds=5)
    assert setup.core.full_refreshes == 0
    assert not [m for m in caplog.messages if "after dock work" in m]


async def test_charging_complete_is_on_the_dock_too(
    setup: Setup, core: CoreRefresh
) -> None:
    await washed(setup)
    assert REFRESH in await setup.poll(CHARGING_COMPLETE, seconds=5)


async def test_once_per_clean_and_again_in_the_next(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    # Core's refresh still shows the clean (a recharge after a wash, a return
    # in the middle): the next dock done of the same clean asks nothing.
    core.ends = False
    await washed(setup)
    assert REFRESH in await setup.poll(CHARGING, seconds=5)
    assert REFRESH not in await setup.poll(WASHING, seconds=30)
    assert REFRESH not in await setup.poll(CHARGING, seconds=30)
    assert setup.core.full_refreshes == 1
    assert caplog.messages.count(DUE.format("washing_the_mop")) == 1
    # Core's poll ends it; the next clean has its own.
    await setup.poll(IDLE)
    core.ends = True
    await washed(setup)
    assert REFRESH in await setup.poll(CHARGING, seconds=5)
    assert setup.core.full_refreshes == 2


async def test_nothing_when_core_ended_the_clean_first(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    await washed(setup)
    # The dock-done push already shows the clean closed.
    assert REFRESH not in await setup.poll(IDLE, seconds=5)
    assert setup.core.full_refreshes == 0
    assert not [m for m in caplog.messages if "after dock work" in m]


async def test_nothing_for_a_clean_core_does_not_report(
    setup: Setup, core: CoreRefresh
) -> None:
    # A clean seen from the state only: core's status says complete.
    seen = {"in_cleaning": RoborockInCleaning.complete}
    assert await setup.poll({**seen, "state": RoborockStateCode.cleaning}) == ["live"]
    await setup.poll({**seen, "state": RoborockStateCode.washing_the_mop}, seconds=10)
    await setup.poll({**seen, "state": RoborockStateCode.charging}, seconds=5)
    assert setup.core.full_refreshes == 0


async def test_a_due_one_is_dropped_when_core_ends_the_clean(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    await washed(setup)
    with patch.object(manager, "_control_pending", True):
        assert await setup.poll(CHARGING, seconds=5) == []
        assert WAITS.format("control in flight") in caplog.messages
        await setup.poll(CHARGING, seconds=1)
        # Logged once per reason, not on every update.
        assert caplog.messages.count(WAITS.format("control in flight")) == 1
        await setup.poll(IDLE, seconds=1)
    assert DROPPED.format("core ended the clean") in caplog.messages
    assert REFRESH not in await setup.poll()
    assert setup.core.full_refreshes == 0


async def test_a_due_one_is_dropped_at_a_new_clean(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    await washed(setup)
    with patch.object(manager, "_control_pending", True):
        await setup.poll(CHARGING, seconds=5)
    manager._begin_clean()
    assert DROPPED.format("a new clean began") in caplog.messages
    assert not manager._core_refresh_due


async def test_within_ten_seconds_of_a_client_s_it_waits_and_goes_past_them(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    await washed(setup)
    core.ends = False
    assert await manager.async_refresh_state() == "ok"
    core.ends = True
    assert await setup.poll(CHARGING, seconds=6) == ["live"]
    assert (
        WAITS.format(f"within {STATE_REFRESH_SPACING_SECONDS} s of the last one")
        in caplog.messages
    )
    assert REFRESH not in await setup.poll(CHARGING, seconds=3)
    assert REFRESH in await setup.poll(CHARGING, seconds=1)
    assert setup.core.full_refreshes == 2


async def test_without_every_map_of_core_it_is_dropped_and_logged(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.every_map = False
    await washed(setup)
    assert REFRESH not in await setup.poll(CHARGING, seconds=5)
    assert NOT_ASKED.format("core does not hold every map") in caplog.messages
    setup.robot.every_map = True
    assert REFRESH not in await setup.poll(CHARGING, seconds=15)
    assert setup.core.full_refreshes == 0


async def test_a_failure_counts_for_the_spacing_and_is_not_retried(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["core"] = [RuntimeError("secret payload")]
    await washed(setup)
    assert REFRESH in await setup.poll(CHARGING, seconds=5)
    assert f"State refresh of {SHORT} failed: RuntimeError" in caplog.messages
    assert "secret payload" not in caplog.text
    assert await setup.manager.async_refresh_state() == "busy"
    assert REFRESH not in await setup.poll(CHARGING, seconds=15)
    assert setup.core.full_refreshes == 1


async def test_a_task_that_cannot_be_created_is_logged_and_not_retried(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    await washed(setup)
    create = setup.entry.async_create_background_task

    def refuse(hass: Any, target: Any, name: str, **kwargs: Any) -> Any:
        if REFRESH in name:
            raise RuntimeError
        return create(hass, target, name, **kwargs)

    with patch.object(setup.entry, "async_create_background_task", refuse):
        assert await setup.poll(CHARGING, seconds=5) == ["live"]
    assert (
        f"State refresh of {SHORT} after dock work not started: RuntimeError"
        in caplog.messages
    )
    assert setup.manager._core_refresh_task is None
    # Its gates were not taken: a client's refresh goes.
    assert await setup.manager.async_refresh_state() == "ok"
    assert REFRESH not in await setup.poll(CHARGING, seconds=15)


async def test_it_goes_after_a_live_read_that_answers_later(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    # A read that suspends ends in its done callback, which starts the refresh.
    setup.robot.live_suspends = True
    await washed(setup)
    assert await setup.poll(CHARGING, seconds=5) == ["live", REFRESH, "live"]
    assert WAITS.format("timeline request in flight") in caplog.messages


async def test_the_map_refresh_after_the_clean_goes_20_s_after_its_update(
    setup: Setup, core: CoreRefresh
) -> None:
    await washed(setup)
    assert await setup.poll(CHARGING, seconds=5) == ["live", REFRESH, "live"]
    # Its update closed the clean and was the first status on the dock.
    assert MAP not in await setup.poll(DOCKED, seconds=19)
    assert MAP in await setup.poll(DOCKED, seconds=1)


async def test_no_request_of_ours_while_it_runs(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    await held(setup)
    # Core updates meanwhile: no live read, record or photo starts.
    setup.robot.ids = [OLDER]
    setup.robot.refs = [ObstaclePhotoRef(IDS[0], 49)]
    assert await setup.poll(CHARGING, seconds=30) == []
    # A tap is told busy, an open of a record asks nothing.
    answer = await manager.async_obstacle_photo(uid(0))
    assert answer == PhotoAnswer("busy")
    assert answer.reason == REASON_CORE_REFRESH
    # A client's refresh is busy: one runs.
    assert await manager.async_refresh_state() == "busy"
    assert f"State refresh of {SHORT}: not asked (one runs)" in caplog.messages
    assert setup.robot.requests[-1] == REFRESH
    after = await setup.release()
    assert after[0] == "live"
    assert setup.core.full_refreshes == 1


async def test_a_control_waits_for_it_and_runs_after(
    setup: Setup, core: CoreRefresh
) -> None:
    manager = setup.manager
    await held(setup)

    async def job() -> str:
        await setup.robot.async_send("app_start", [])
        return "sent"

    control = asyncio.ensure_future(manager.async_control(job))
    for _ in range(10):
        await asyncio.sleep(0)
    assert setup.robot.sent == []
    assert manager.job_in_flight == "control"
    setup.robot.gate.set()
    async with asyncio.timeout(5):
        assert await control == "sent"
    setup.robot.gate = None
    setup.robot.held = set()
    assert setup.robot.sent == [("app_start", [])]


async def test_a_stop_waits_for_it_without_cancelling_core(
    setup: Setup, core: CoreRefresh
) -> None:
    manager = setup.manager
    await held(setup)
    task = manager._core_refresh_task
    assert task is not None
    stop = asyncio.ensure_future(manager.async_stop())
    for _ in range(10):
        await asyncio.sleep(0)
    assert not stop.done()
    setup.robot.gate.set()
    async with asyncio.timeout(5):
        await stop
    assert task.done()
    assert not task.cancelled()
    assert manager.job_in_flight is None
    assert not manager._core_refresh_due


async def test_a_stop_forgets_a_due_one(setup: Setup, core: CoreRefresh) -> None:
    manager = setup.manager
    await washed(setup)
    with patch.object(manager, "_control_pending", True):
        await setup.poll(CHARGING, seconds=5)
    assert manager._core_refresh_due
    await manager.async_stop()
    assert not manager._core_refresh_due
    assert setup.core.full_refreshes == 0


@pytest.mark.parametrize(
    "gate",
    [
        "slot holder",
        "record blocker",
        "tap",
        "photo gates",
        "live read",
        "forced live read",
        "control",
        "past map open",
        "map refresh after a clean",
        "diagnostics",
    ],
)
async def test_every_gate_sees_it(setup: Setup, gate: str) -> None:
    manager = setup.manager
    pending = asyncio.get_running_loop().create_future()
    with patch.object(manager, "_core_refresh_task", pending):
        if gate == "slot holder":
            assert manager._slot_holder() == "core's refresh"
        elif gate == "record blocker":
            assert manager._record_blocker() == REASON_CORE_REFRESH
        elif gate == "tap":
            assert manager._tap_busy() == REASON_CORE_REFRESH
        elif gate == "photo gates":
            assert not manager._photo_gates_open()
        elif gate == "live read":
            setup.core.poll(**ACTIVE)
            assert manager._task is None
        elif gate == "forced live read":
            assert manager._schedule(force=True) is None
        elif gate == "control":
            assert manager._control_waits_for() == {"core refresh": pending}
        elif gate == "past map open":
            assert manager._on_demand_blocker(OLDER) == REASON_CORE_REFRESH
        elif gate == "map refresh after a clean":
            assert manager._dock_map_blocker() == REASON_CORE_REFRESH
        else:
            assert manager.job_in_flight == "core refresh"
    pending.cancel()


async def test_past_maps_wait_for_it(setup: Setup) -> None:
    manager = setup.manager
    pending = asyncio.get_running_loop().create_future()
    with (
        patch.object(manager, "_core_refresh_task", pending),
        patch.object(manager, "_next_past_map") as next_map,
    ):
        manager._schedule_past_maps()
    next_map.assert_not_called()
    pending.cancel()


@pytest.mark.parametrize(
    "request_kind",
    ["_task", "_dock_map_task", "_history_task", "_photo_task", "_map_task"],
)
async def test_it_waits_for_a_request_of_ours_in_flight(
    setup: Setup, request_kind: str
) -> None:
    manager = setup.manager
    pending = asyncio.get_running_loop().create_future()
    with patch.object(manager, request_kind, pending):
        assert manager._core_refresh_blocker() is not None
    assert manager._core_refresh_blocker() is None
    pending.cancel()


@pytest.mark.parametrize(
    "done", ["_refresh_done", "_history_done", "_photo_done", "_map_done"]
)
async def test_a_request_that_ends_lets_it_go_before_the_map_refresh(
    setup: Setup, done: str
) -> None:
    manager = setup.manager
    task = asyncio.get_running_loop().create_future()
    task.set_result(None)
    owner = {
        "_refresh_done": "_task",
        "_history_done": "_history_task",
        "_photo_done": "_photo_task",
        "_map_done": "_map_task",
    }[done]
    calls = Mock()
    with (
        patch.object(manager, owner, task),
        patch.object(manager, "_delivered", True),
        patch.object(manager, "_schedule", calls.live),
        patch.object(manager, "_schedule_core_refresh", calls.core),
        patch.object(manager, "_schedule_dock_map", calls.dock_map),
        patch.object(manager, "_schedule_photos", calls.photos),
        patch.object(manager, "_schedule_history", calls.history),
    ):
        getattr(manager, done)(task)
    names = [name for name, _, _ in calls.mock_calls]
    # After a live read that waited, before the map refresh and records.
    after = [names.index(n) for n in ("photos", "history") if n in names]
    assert after
    assert names.index("core") < names.index("dock_map") < min(after)
    assert "live" not in names or names.index("live") < names.index("core")


@pytest.mark.parametrize("ended", ["control", "map refresh after a clean"])
async def test_a_control_or_the_map_refresh_that_ends_lets_it_go(
    setup: Setup, ended: str
) -> None:
    manager = setup.manager
    calls = Mock()
    with (
        patch.object(manager, "_schedule", calls.live),
        patch.object(manager, "_schedule_core_refresh", calls.core),
        patch.object(manager, "_schedule_dock_map", calls.dock_map),
        patch.object(manager, "_schedule_photos", calls.photos),
        patch.object(manager, "_schedule_history", calls.history),
    ):
        if ended == "control":
            manager._control_done()
        else:
            task = asyncio.get_running_loop().create_future()
            task.set_result(None)
            with patch.object(manager, "_dock_map_task", task):
                manager._dock_map_done(task)
    names = [name for name, _, _ in calls.mock_calls]
    assert names[:2] == ["live", "core"]
    assert names.index("core") < names.index("photos") < names.index("history")


async def test_requests_after_it_that_fail_to_start_are_logged(
    setup: Setup,
    core: CoreRefresh,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    manager = setup.manager

    def broken() -> None:
        raise RuntimeError

    monkeypatch.setattr(manager, "_schedule_photos", broken)
    await held(setup)
    await setup.release()
    assert (
        f"Obstacle photo request of {SHORT} after core's refresh skipped: "
        "RuntimeError" in caplog.messages
    )
    # The next clean, with the read after it broken as well.
    monkeypatch.setattr(manager, "_schedule", broken)
    manager._begin_clean()
    manager._core_refresh_due = True
    setup.clock.now += STATE_REFRESH_SPACING_SECONDS
    manager._schedule_core_refresh()
    await setup.settle()
    assert (
        f"Requests of {SHORT} after core's refresh skipped: RuntimeError"
        in caplog.messages
    )


async def test_one_cancelled_before_it_started_gives_the_gates_back(
    setup: Setup, core: CoreRefresh
) -> None:
    manager = setup.manager
    await washed(setup)
    with patch.object(manager, "_control_pending", True):
        await setup.poll(CHARGING, seconds=5)
    # Not started eagerly: cancelled before any of core's code ran.
    manager._schedule_core_refresh()
    task = manager._core_refresh_task
    assert task is not None
    task.cancel()
    for _ in range(5):  # its done callback
        await asyncio.sleep(0)
    assert task.cancelled()
    assert manager._core_refresh_task is None
    assert setup.core.full_refreshes == 0
    setup.clock.now += STATE_REFRESH_SPACING_SECONDS
    assert await manager.async_refresh_state() == "ok"


async def test_one_whose_clean_core_ended_before_it_started_asks_nothing(
    setup: Setup, core: CoreRefresh, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    await washed(setup)
    with patch.object(manager, "_control_pending", True):
        await setup.poll(CHARGING, seconds=5)
    # Created, not started yet (not eager); core's next update ends the clean.
    manager._schedule_core_refresh()
    assert manager._core_refresh_task is not None
    setup.core.poll(**IDLE)
    await setup.settle()
    assert setup.core.full_refreshes == 0
    assert REFRESH not in setup.robot.requests
    assert DROPPED.format("core ended the clean") in caplog.messages
    assert ASKED not in caplog.messages
    assert manager._core_refresh_task is None
    # The slot and the gates are given back: a client's refresh goes at once.
    assert manager.job_in_flight is None
    assert await manager.async_refresh_state() == "ok"
