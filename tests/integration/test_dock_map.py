"""The one refresh of core's current map after a clean, once the robot docked.

On the photo robot of ``tests/photo_robot.py`` (its fixtures are in
``conftest.py``), with core's ``update_map`` and ``last_home_update`` on the
fake coordinator: the request is answered through the robot, as ``map``.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock, patch

import pytest
from homeassistant.util import dt as dt_util
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard.activity import DockMapRefresh, is_on_dock
from custom_components.roborock_dashboard.const import DOCK_MAP_DELAY_SECONDS
from custom_components.roborock_dashboard.manager import (
    REASON_DOCK_MAP,
    PhotoAnswer,
)
from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEventType,
    ObstaclePhotoRef,
)
from custom_components.roborock_dashboard.source import RawCommandSource
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeStatus,
    make_properties_api,
    timeline_event,
)
from tests.photo_robot import IDS, OLDER, SHORT, Setup, uid
from tests.timeline_helpers import BASE

PACKAGE = "custom_components.roborock_dashboard"
MAP = "current map"
DUE = f"Map of {SHORT}: charging after the clean; refresh due in 20 s"
ASKED = (
    f"Map of {SHORT}: refresh after the clean asked, {{}} s after charging was "
    "first seen"
)
DONE = f"Map of {SHORT} refreshed after the clean, {{}} s after charging was first seen"
FAILED = f"Map of {SHORT}: refresh after the clean failed: {{}}"
SKIPPED = f"Map of {SHORT}: refresh after the clean skipped: {{}}"
WAITS = f"Map of {SHORT}: refresh after the clean waits: {{}}"
RETURNING = {
    "in_cleaning": RoborockInCleaning.complete,
    "state": RoborockStateCode.returning_home,
}
WASHING = {
    "in_cleaning": RoborockInCleaning.complete,
    "state": RoborockStateCode.washing_the_mop,
}


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


class CoreMap:
    """Core's ``update_map`` on the fake coordinator.

    As core's: the home trait's update calls the coordinator's listeners
    inside the request (with a new map of the robot), then
    ``last_home_update`` is set. Held, failed and counted through the robot.
    """

    def __init__(self, setup: Setup) -> None:
        self.setup = setup
        # Whether core's listeners ran while the request was in flight, and
        # what was in flight then.
        self.inner: list[str | None] = []
        setup.core.last_home_update = None
        setup.core.update_map = self.update_map
        setup.robot.every_map = True
        # Quiet otherwise: the status says the robot takes photos (no question)
        # and there is none on the map, no record to read.
        setup.robot.camera = 1 << 10
        setup.robot.refs = []

    async def update_map(self) -> None:
        robot = self.setup.robot
        await robot._answer("map", MAP, None)
        robot.core_map = object()  # the robot's newest map
        self.setup.core.poll()
        self.inner.append(self.setup.manager.job_in_flight)
        self.setup.core.last_home_update = dt_util.utcnow()


@pytest.fixture
def core_map(setup: Setup) -> CoreMap:
    return CoreMap(setup)


async def docked(setup: Setup) -> None:
    """A clean that ends on the dock: its last read, then charging.

    Its timeline ends the task, so that the history may read in the tail.
    """
    assert await setup.poll(ACTIVE) == ["live"]
    setup.robot.current = CleanTimeline(
        BASE,
        [
            timeline_event(CleanTimelineEventType.clean_start, BASE),
            timeline_event(CleanTimelineEventType.task_end, BASE + 60),
        ],
    )
    assert await setup.poll(IDLE) == ["live"]


async def held_map(setup: Setup) -> None:
    """The map refresh is due and stays in flight until ``setup.release()``."""
    setup.robot.held = {"map"}
    setup.robot.gate = asyncio.Event()
    assert await setup.poll(seconds=30) == ["live", MAP]
    assert setup.manager.job_in_flight == "current map"


async def test_refreshed_once_at_the_first_update_20_s_after_charging(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    await docked(setup)
    assert caplog.messages.count(DUE) == 1
    # The interval read is due: the state read at charging did not move it.
    assert await setup.poll(seconds=10) == ["live"]
    # 20 s after charging: the map (the next live read is due 15 s after that one).
    assert await setup.poll(seconds=10) == [MAP]
    assert caplog.messages.count(ASKED.format(20)) == 1
    assert caplog.messages.count(DONE.format(20)) == 1
    for _ in range(3):
        assert MAP not in await setup.poll()
    assert caplog.messages.count(DUE) == 1
    assert setup.manager.job_in_flight is None


async def test_it_goes_after_a_live_read_that_answers_later(
    setup: Setup, core_map: CoreMap
) -> None:
    # A read that suspends ends in its done callback, which starts the map.
    setup.robot.live_suspends = True
    await docked(setup)
    assert await setup.poll(seconds=30) == ["live", MAP]


async def test_charging_is_the_robot_on_the_dock_not_the_end_of_the_clean(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll(ACTIVE) == ["live"]
    assert await setup.poll(RETURNING) == ["live"]
    assert DUE not in caplog.messages
    assert await setup.poll(RETURNING, seconds=25) == ["live"]
    assert await setup.poll(IDLE, seconds=25) == ["live"]
    assert caplog.messages.count(DUE) == 1
    assert await setup.poll(seconds=19) == ["live"]
    assert await setup.poll(seconds=1) == [MAP]


async def test_a_dock_activity_after_charging_does_not_hold_it(
    setup: Setup, core_map: CoreMap
) -> None:
    await docked(setup)
    assert await setup.poll(WASHING, seconds=25) == ["live", MAP]


async def test_nothing_without_a_finished_clean(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    for _ in range(3):
        assert await setup.poll() == []
    assert not [m for m in caplog.messages if m.startswith(f"Map of {SHORT}")]


async def test_skipped_when_core_read_the_map_after_docking(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    await docked(setup)
    setup.core.last_home_update = dt_util.utcnow() + timedelta(seconds=21)
    assert await setup.poll(seconds=30) == ["live"]
    assert SKIPPED.format("core read it") in caplog.messages
    assert MAP not in await setup.poll()


async def test_core_s_own_read_at_docking_does_not_skip_it(
    setup: Setup, core_map: CoreMap
) -> None:
    # Core reads the map at the change of state, which still lags.
    await docked(setup)
    setup.core.last_home_update = dt_util.utcnow() + timedelta(seconds=19)
    assert await setup.poll(seconds=30) == ["live", MAP]


async def test_skipped_unless_core_holds_every_map(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.every_map = False
    # Core read no map since docking: that alone does not let it go.
    setup.core.last_home_update = dt_util.utcnow() - timedelta(hours=1)
    await docked(setup)
    assert await setup.poll(seconds=30) == ["live"]
    assert SKIPPED.format("core does not hold every map") in caplog.messages
    setup.robot.every_map = True
    assert MAP not in await setup.poll()


async def test_skipped_while_the_vacuum_is_unavailable(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    await docked(setup)
    setup.core.last_update_success = False
    assert await setup.poll(seconds=25) == []
    assert SKIPPED.format("the vacuum is unavailable") in caplog.messages
    setup.core.last_update_success = True
    assert MAP not in await setup.poll()


async def test_a_new_clean_disarms_it(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    await docked(setup)
    assert await setup.poll(ACTIVE, seconds=15) == ["live"]
    assert SKIPPED.format("a new clean began") in caplog.messages
    assert await setup.poll(ACTIVE) == ["live"]
    # The next clean arms it again.
    assert await setup.poll(IDLE) == ["live"]
    assert await setup.poll(seconds=30) == ["live", MAP]


async def test_the_end_of_the_dock_tail_disarms_it(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    # Away from the dock: never charging, so never due, until the tail ends.
    assert await setup.poll(ACTIVE) == ["live"]
    idle_away = {"in_cleaning": RoborockInCleaning.complete, "state": 3}
    assert await setup.poll(idle_away) == ["live"]
    for _ in range(4):
        await setup.poll(idle_away)
    assert SKIPPED.format("the dock tail ended") in caplog.messages
    assert MAP not in await setup.poll(IDLE)
    assert DUE not in caplog.messages


async def test_a_failure_is_logged_by_type_and_not_retried(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["map"] = [RuntimeError("secret payload")]
    await docked(setup)
    assert await setup.poll(seconds=30) == ["live", MAP]
    assert FAILED.format("RuntimeError") in caplog.messages
    assert not any("secret payload" in m for m in caplog.messages)
    assert DONE.format(30) not in caplog.messages
    for _ in range(3):
        assert MAP not in await setup.poll()


async def test_a_failure_to_start_is_logged_by_type_and_not_retried(
    setup: Setup,
    core_map: CoreMap,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def broken() -> bool:
        raise RuntimeError("secret payload")

    monkeypatch.setattr(setup.robot, "core_holds_every_map", broken)
    await docked(setup)
    assert await setup.poll(seconds=30) == ["live"]
    assert (
        f"Map of {SHORT}: refresh after the clean not started: RuntimeError"
        in caplog.messages
    )
    monkeypatch.undo()
    assert MAP not in await setup.poll()


async def test_requests_after_it_that_fail_to_start_are_logged(
    setup: Setup,
    core_map: CoreMap,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await docked(setup)
    await held_map(setup)
    manager = setup.manager

    def broken() -> None:
        raise RuntimeError

    monkeypatch.setattr(manager, "_schedule_photos", broken)
    await setup.release()
    assert (
        f"Obstacle photo request of {SHORT} after the map refresh skipped: "
        "RuntimeError" in caplog.messages
    )
    monkeypatch.setattr(manager, "_schedule", broken)
    await held_map_again(setup)
    assert (
        f"Requests of {SHORT} after the map refresh skipped: RuntimeError"
        in caplog.messages
    )


async def test_a_task_that_cannot_be_created_is_logged_and_not_retried(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    await docked(setup)
    create = setup.entry.async_create_background_task

    def refuse_the_map(hass: Any, target: Any, name: str, **kwargs: Any) -> Any:
        if MAP in name:
            raise RuntimeError
        return create(hass, target, name, **kwargs)

    with patch.object(setup.entry, "async_create_background_task", refuse_the_map):
        assert await setup.poll(seconds=30) == ["live"]
    assert (
        f"Map of {SHORT}: refresh after the clean not started: RuntimeError"
        in caplog.messages
    )
    assert setup.manager._dock_map_task is None
    assert MAP not in await setup.poll()


async def test_it_waits_for_a_control(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    await docked(setup)
    with patch.object(manager, "_control_pending", True):
        assert MAP not in await setup.poll(seconds=25)
    assert WAITS.format("control in flight") in caplog.messages
    assert (await setup.poll(seconds=1))[-1] == MAP


async def held_map_again(setup: Setup) -> None:
    """A second clean whose map refresh ends at once."""
    manager = setup.manager
    manager._dock_map.arm()
    manager._dock_map.observe(setup.core.properties_api.status, 0.0, dt_util.utcnow())
    manager._schedule_dock_map()
    await setup.settle()


async def test_its_own_core_update_runs_with_it_in_flight_and_starts_nothing(
    setup: Setup, core_map: CoreMap
) -> None:
    await docked(setup)
    assert await setup.poll(seconds=30) == ["live", MAP]
    # Core's update came inside the request: the slot was taken, nothing else
    # started, and it was not asked again.
    assert core_map.inner == ["current map"]


async def test_its_new_map_ends_a_step_of_the_pause_and_counts_as_a_sign(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    await docked(setup)
    photos = setup.manager.photos
    for _ in range(3):
        photos.note_timeout()
    assert photos.pause.paused
    proofs = photos.pause.proofs
    # The pause does not hold it back, and it counts nothing towards it.
    assert await setup.poll(seconds=30) == ["live", MAP]
    assert not photos.pause.paused or photos.pause.step_over(setup.clock.now)
    assert photos.pause.proofs == proofs + 1
    assert photos.pause.row == 3


async def test_it_waits_for_a_request_in_flight_and_goes_after_it(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    await docked(setup)
    # A record of an older clean holds the slot when the map is due.
    setup.robot.ids = [OLDER]
    setup.robot.held = {"record"}
    setup.robot.gate = asyncio.Event()
    assert await setup.poll(seconds=10) == ["live", f"record {OLDER}"]
    assert await setup.poll(seconds=15) == []
    assert await setup.poll(seconds=5) == []
    # Logged once per reason, not on every update.
    assert caplog.messages.count(WAITS.format("history request in flight")) == 1
    # It goes as the history request ends, not at the next update.
    assert MAP in await setup.release()


async def test_it_goes_before_the_next_photo_of_a_chain(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    await docked(setup)
    # Two photos on the map: the first is in flight when the map is due.
    setup.robot.refs = [ObstaclePhotoRef(IDS[0], 49), ObstaclePhotoRef(IDS[1], 49)]
    setup.robot.held = {"photo"}
    setup.robot.gate = asyncio.Event()
    assert await setup.poll(seconds=10) == ["live", f"photo {IDS[0]}"]
    assert MAP not in await setup.poll(seconds=15)
    assert WAITS.format("obstacle photo request in flight") in caplog.messages
    after = await setup.release()
    # The answered photo would chain the next one at once: the map goes first.
    assert MAP in after
    assert f"photo {IDS[1]}" in after
    assert after.index(MAP) < after.index(f"photo {IDS[1]}")


async def test_it_goes_as_a_control_ends(setup: Setup, core_map: CoreMap) -> None:
    manager = setup.manager
    await docked(setup)
    setup.robot.held = {"control"}
    setup.robot.gate = asyncio.Event()

    async def job() -> str:
        await setup.robot.async_send("app_start", [])
        return "sent"

    control = asyncio.ensure_future(manager.async_control(job))
    for _ in range(10):
        await asyncio.sleep(0)
    assert MAP not in await setup.poll(seconds=25)
    before = len(setup.robot.requests)
    await setup.release()
    async with asyncio.timeout(5):
        assert await control == "sent"
    await setup.settle()
    # No core update in between: the end of the control let it go.
    assert MAP in setup.robot.requests[before:]


async def test_a_past_map_that_ends_lets_it_go_before_photos(setup: Setup) -> None:
    manager = setup.manager
    task = asyncio.get_running_loop().create_future()
    task.set_result(None)
    calls = Mock()
    with (
        patch.object(manager, "_map_task", task),
        patch.object(manager, "_schedule", calls.live),
        patch.object(manager, "_schedule_dock_map", calls.dock_map),
        patch.object(manager, "_schedule_photos", calls.photos),
        patch.object(manager, "_schedule_history", calls.history),
    ):
        manager._map_done(task)
    assert [name for name, _, _ in calls.mock_calls] == [
        "live",
        "dock_map",
        "photos",
        "history",
    ]


async def test_photos_and_the_history_go_after_it(
    setup: Setup, core_map: CoreMap
) -> None:
    await docked(setup)
    # Due only now: a photo on the map and a record of an older clean.
    setup.robot.ids = [OLDER]
    setup.robot.refs = [ObstaclePhotoRef(IDS[0], 49)]
    requests = await setup.poll(seconds=30)
    assert requests[:3] == ["live", MAP, f"photo {IDS[0]}"]
    assert f"record {OLDER}" in requests


async def test_no_second_request_while_it_runs(
    setup: Setup, core_map: CoreMap, caplog: pytest.LogCaptureFixture
) -> None:
    manager = setup.manager
    await docked(setup)
    await held_map(setup)
    # Core updates meanwhile: no live read, record or photo starts.
    setup.robot.ids = [OLDER]
    ref = ObstaclePhotoRef(IDS[0], 49)
    setup.robot.refs = [ref]
    assert await setup.poll(seconds=30) == []
    # A tap is told busy, an open of a record asks nothing.
    answer = await manager.async_obstacle_photo(uid(0))
    assert answer == PhotoAnswer("busy")
    assert answer.reason == REASON_DOCK_MAP
    assert await manager.async_get_record(OLDER) is None
    assert (
        f"Record {OLDER} of {SHORT} not requested: {REASON_DOCK_MAP}" in caplog.messages
    )
    assert setup.robot.requests[-1] == MAP
    after = await setup.release()
    assert after[:2] == ["live", f"photo {IDS[0]}"]
    assert f"record {OLDER}" in after


async def test_a_control_waits_for_it(setup: Setup, core_map: CoreMap) -> None:
    manager = setup.manager
    await docked(setup)
    await held_map(setup)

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


@pytest.mark.parametrize(
    "gate",
    [
        "record blocker",
        "tap",
        "photo gates",
        "live read",
        "forced live read",
        "control",
        "past map open",
    ],
)
async def test_every_gate_sees_it(setup: Setup, gate: str) -> None:
    manager = setup.manager
    pending = asyncio.get_running_loop().create_future()
    with patch.object(manager, "_dock_map_task", pending):
        if gate == "record blocker":
            assert manager._record_blocker() == REASON_DOCK_MAP
        elif gate == "tap":
            assert manager._tap_busy() == REASON_DOCK_MAP
        elif gate == "photo gates":
            assert not manager._photo_gates_open()
        elif gate == "live read":
            setup.core.poll(**ACTIVE)
            assert manager._task is None
        elif gate == "forced live read":
            assert manager._schedule(force=True) is None
        elif gate == "control":
            assert manager._control_waits_for() == {"current map refresh": pending}
        else:
            assert manager._on_demand_blocker(OLDER) == REASON_DOCK_MAP
    pending.cancel()


async def test_past_maps_wait_for_it(setup: Setup, core_map: CoreMap) -> None:
    manager = setup.manager
    pending = asyncio.get_running_loop().create_future()
    with (
        patch.object(manager, "_dock_map_task", pending),
        patch.object(manager, "_next_past_map") as next_map,
    ):
        manager._schedule_past_maps()
    next_map.assert_not_called()
    with patch.object(manager, "_next_past_map", return_value=None) as next_map:
        manager._schedule_past_maps()
    next_map.assert_called_once()
    pending.cancel()


async def test_stop_cancels_it_and_disarms(setup: Setup, core_map: CoreMap) -> None:
    manager = setup.manager
    await docked(setup)
    await held_map(setup)
    task = manager._dock_map_task
    assert task is not None
    await manager.async_stop()
    assert task.cancelled()
    assert not manager._dock_map.armed
    assert manager.job_in_flight is None


async def test_a_reload_forgets_it(setup: Setup, core_map: CoreMap) -> None:
    assert await setup.poll(ACTIVE) == ["live"]
    assert await setup.poll(IDLE) == ["live"]
    await setup.reload()
    assert MAP not in await setup.poll(seconds=25)


# --- The parts on their own --------------------------------------------------


def test_the_robot_is_on_the_dock_while_charging() -> None:
    assert is_on_dock(FakeStatus(state=RoborockStateCode.charging))
    assert is_on_dock(FakeStatus(state=RoborockStateCode.charging_complete))
    assert not is_on_dock(FakeStatus(state=RoborockStateCode.docking))
    assert not is_on_dock(FakeStatus(state=RoborockStateCode.idle))
    assert not is_on_dock(FakeStatus(state=None))


def test_the_refresh_is_due_20_s_after_the_first_charging() -> None:
    refresh = DockMapRefresh()
    utc = dt_util.utcnow()
    charging = FakeStatus(state=RoborockStateCode.charging)
    assert not refresh.observe(charging, 0.0, utc)  # not armed
    refresh.arm()
    assert not refresh.observe(FakeStatus(state=RoborockStateCode.docking), 1.0, utc)
    assert refresh.observe(charging, 2.0, utc)
    assert not refresh.observe(charging, 5.0, utc)  # the first one counts
    assert refresh.docked == (2.0, utc)
    assert not refresh.due(2.0 + DOCK_MAP_DELAY_SECONDS - 0.1)
    assert refresh.due(2.0 + DOCK_MAP_DELAY_SECONDS)
    assert refresh.disarm()
    assert not refresh.due(100.0)
    assert not refresh.disarm()


def _source(
    map_flags: list[Any] | None,
    info: dict[int, Any] | None,
    content: dict[int, Any] | None,
) -> RawCommandSource:
    maps = SimpleNamespace(
        map_info=None
        if map_flags is None
        else [SimpleNamespace(map_flag=flag) for flag in map_flags]
    )
    home = SimpleNamespace(home_map_info=info, home_map_content=content)
    return RawCommandSource(make_properties_api(maps=maps, home=home))


@pytest.mark.parametrize(
    ("flags", "info", "content", "holds"),
    [
        ([0, 1], {0: "a", 1: "b"}, {0: "a", 1: "b"}, True),
        ([0], {0: "a"}, {0: "a"}, True),
        ([0, 1], {0: "a"}, {0: "a", 1: "b"}, False),  # a map without its info
        ([0, 1], {0: "a", 1: "b"}, {1: "b"}, False),  # a map without content
        ([], {0: "a"}, {0: "a"}, False),  # no map list
        (None, {0: "a"}, {0: "a"}, False),
        ([0], None, {0: "a"}, False),
        ([0], {0: "a"}, None, False),
        ([0], {}, {}, False),  # a discovery that found no map
        ([True], {True: "a"}, {True: "a"}, False),  # not a flag
    ],
)
def test_core_holds_every_map_only_with_all_flags(
    flags: list[Any] | None,
    info: dict[int, Any] | None,
    content: dict[int, Any] | None,
    holds: bool,
) -> None:
    assert _source(flags, info, content).core_holds_every_map() is holds


def test_core_holds_no_map_without_the_traits() -> None:
    assert not RawCommandSource(make_properties_api()).core_holds_every_map()
