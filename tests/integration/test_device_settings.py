"""The reads of the dock's settings that core does not have, for the card.

On a client's request only: one command after another in the control slot, a
user's command and a due live read between them; at most one series of a group in
ten seconds. The rows and their values go with the live payload.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Callable
from dataclasses import asdict, replace
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest
from homeassistant.core import HomeAssistant

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import (
    DEVICE_FRESH_SECONDS,
    DEVICE_GIVE_WAY_SECONDS,
    DEVICE_SERIES_SECONDS,
    HISTORY_YIELD_SECONDS,
)
from custom_components.roborock_dashboard.diagnostics import _vacuum
from custom_components.roborock_dashboard.live import DeviceRow
from custom_components.roborock_dashboard.manager import (
    CleanOrderAnswer,
    ControlSlotRefusal,
    async_get_managers,
)
from custom_components.roborock_dashboard.parsing import (
    ObstaclePhotoRef,
    device_settings,
)
from custom_components.roborock_dashboard.parsing.device_settings import (
    DEVICE_SETTINGS,
    DeviceFacts,
    DeviceSetting,
    DeviceValues,
    DryerSetting,
)
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.source import RobotTimeout
from custom_components.roborock_dashboard.websocket import (
    device_settings_payload,
    live_payload,
)
from tests.integration.test_control_order import FEATURES, ROOMS, show_map
from tests.integration.test_control_settings import saros_features
from tests.json_helpers import as_json
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_properties_api,
    set_update_success,
)
from tests.parsing.test_device_settings import (
    ALL_KEYS,
    CARPET_KEYS,
    CARPETS,
    DND,
    DND_KEYS,
    DRYER,
    EMPTIES_ONLY,
    FLOOR_KEYS,
    FLOORS,
    NO_DOCK,
    QUIET,
    ROBOT,
    ROBOT_KEYS,
    SAROS_10R,
)
from tests.photo_robot import IDS, OLDER, SHORT, Setup
from tests.sim.commands import READ_ONLY
from tests.sim.core import Simulated
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Settings (dock) of " + SHORT + ": {}"
FIXTURES = Path(__file__).parents[1] / "fixtures" / "websocket"
# A line that cannot name the groups of its reads names all of them.
ALL_GROUPS = LINE.replace("dock", "dock, carpet, floor, robot, camera")
READS = ["device wash_water_temperature", "device cleaning_fluid", "device dryer"]
OWN_ROWS = ["wash_water_temperature", "cleaning_fluid", "dry_status", "dry_time"]
CORE = DeviceValues(
    smart_wash=1, wash_interval=1200, wash_mode=10, dust_switch=2, dust_mode=4
)
# How long a read that gave way waits in these tests, in real seconds.
GIVE_WAY = 0.05


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


@pytest.fixture
async def dock(setup: Setup, monkeypatch: pytest.MonkeyPatch) -> Setup:
    """A Saros 10R on its dock, whose settings nobody asked for yet."""
    monkeypatch.setattr(manager_module, "DEVICE_GIVE_WAY_SECONDS", GIVE_WAY)
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)
    robot = setup.robot
    robot.refs = []
    robot.camera = 0x400
    robot.facts = SAROS_10R
    robot.core_values = CORE
    robot.device_answers = {
        "wash_water_temperature": 2,
        "cleaning_fluid": 1,
        "dryer": DRYER,
    }
    await setup.poll()
    robot.requests.clear()
    return setup


async def steps() -> None:
    for _ in range(10):
        await asyncio.sleep(0)


async def until(what: Callable[[], object]) -> None:
    for _ in range(5000):
        if what():
            return
        await asyncio.sleep(0.001)
    raise AssertionError("waited in vain")


def when(setup: Setup, shown: Callable[[], bool], act: Callable[[], object]) -> None:
    """Do this once, right after the push that first shows that.

    A read pushes its answer while it still holds the slot, so this runs before the
    next read is sent.
    """
    done: list[bool] = []

    def pushed(_live: object, _events: object) -> None:
        if not done and shown():
            done.append(True)
            asyncio.get_running_loop().call_soon(act)

    setup.manager.add_live_listener(pushed)


def ask(setup: Setup, row: str | None = None, group: str = "dock") -> str:
    return setup.manager.async_read_device_settings(group, row)  # type: ignore[arg-type]


def statuses(setup: Setup) -> dict[str, str]:
    return {row.key: row.status for row in setup.manager.live.device_settings}


def own(setup: Setup) -> list[str]:
    """Where the rows of our own reads stand, in their order."""
    return [statuses(setup)[key] for key in OWN_ROWS]


def row(setup: Setup, key: str) -> DeviceRow:
    return next(r for r in setup.manager.live.device_settings if r.key == key)


def hold(setup: Setup, *kinds: str) -> None:
    setup.robot.held = set(kinds)
    setup.robot.gate = asyncio.Event()


def let_go(setup: Setup) -> None:
    assert setup.robot.gate is not None
    setup.robot.gate.set()
    setup.robot.gate = None
    setup.robot.held = set()


async def held_read(setup: Setup) -> None:
    """A series whose first read is in flight until ``let_go``."""
    hold(setup, "device")
    assert ask(setup) == "ok"
    await steps()
    assert setup.robot.requests == READS[:1]


def control(setup: Setup, *, waits: bool = True) -> asyncio.Future[Any]:
    """A user's control; ``waits``: a change of a setting, which may wait in turn."""

    async def job() -> str:
        setup.robot.requests.append("a control")
        return "sent"

    return asyncio.ensure_future(setup.manager.async_control(job, waits=waits))


def later(setup: Setup, seconds: float = DEVICE_FRESH_SECONDS) -> None:
    setup.clock.now += seconds


# The series


async def test_reads_follow_at_once(
    dock: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    slept: list[float] = []
    sleep = asyncio.sleep

    async def noted(delay: float, *args: Any) -> Any:
        if delay > 0:
            slept.append(delay)
        return await sleep(delay, *args)

    monkeypatch.setattr(asyncio, "sleep", noted)
    running: list[str] = []
    kinds: list[str | None] = []
    read = dock.robot.async_read_device

    async def alone(name: Any) -> Any:
        assert running == []
        running.append(name)
        kinds.append(dock.manager.job_in_flight)
        answer = await read(name)
        running.remove(name)
        return answer

    monkeypatch.setattr(dock.robot, "async_read_device", alone)
    pushed: list[list[str]] = []
    dock.manager.add_live_listener(lambda _live, _events: pushed.append(own(dock)))
    assert own(dock) == ["unasked"] * 4
    assert statuses(dock)["smart_wash"] == "ready"

    assert ask(dock) == "ok"

    # Told before the answer, and nothing went yet.
    assert own(dock) == ["reading"] * 4
    assert pushed == [["reading"] * 4]
    assert dock.robot.requests == []
    await dock.settle()

    assert slept == []
    assert dock.robot.requests == READS
    assert kinds == ["setting read"] * 3
    # Each answer is shown at once; the drying one gives two rows.
    assert pushed[1:] == [
        ["ready", "reading", "reading", "reading"],
        ["ready", "ready", "reading", "reading"],
        ["ready"] * 4,
    ]
    assert [r.key for r in dock.manager.live.device_settings] == ALL_KEYS
    assert row(dock, "dry_status") == DeviceRow(
        "dock", "dry_status", "ready", "1", ("0", "1", "2"), "13:33"
    )
    assert row(dock, "dry_time") == DeviceRow(
        "dock", "dry_time", "ready", "10800", ("7200", "10800", "14400")
    )
    assert dock.manager.job_in_flight is None
    assert dock.manager._device_read_task is None
    lines = [m for m in caplog.messages if m.startswith("Settings (")]
    assert lines == [
        LINE.format("reading 3"),
        LINE.format("wash_water_temperature read"),
        LINE.format("cleaning_fluid read"),
        LINE.format("dryer read"),
    ]


@pytest.mark.parametrize("waits", [False, True], ids=["a command", "a setting"])
async def test_a_control_goes_between_two_reads_without_a_pause(
    dock: Setup, waits: bool
) -> None:
    await held_read(dock)
    sent = control(dock, waits=waits)
    await steps()
    assert not sent.done()

    let_go(dock)
    assert await sent == "sent"
    await dock.settle()

    assert dock.robot.requests == [READS[0], "a control", *READS[1:]]


async def test_a_control_asked_as_a_value_shows_goes_before_the_next_read(
    dock: Setup,
) -> None:
    sent: list[asyncio.Future[Any]] = []
    when(
        dock,
        lambda: own(dock)[0] == "ready",
        lambda: sent.append(control(dock, waits=False)),
    )
    ask(dock)
    await dock.settle()

    assert await sent[0] == "sent"
    assert dock.robot.requests == [READS[0], "a control", *READS[1:]]


async def test_giving_way_does_not_spin(
    dock: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A live read that is due and does not start holds a read back, not the loop."""
    assert DEVICE_GIVE_WAY_SECONDS == 1
    slept: list[float] = []
    wakes = asyncio.Event()
    sleep = asyncio.sleep

    async def held(delay: float, *args: Any) -> Any:
        if delay == 0:
            return await sleep(0, *args)
        slept.append(delay)
        wakes.clear()
        return await wakes.wait()

    def told() -> int:
        line = LINE.format("wash_water_temperature waits (a live read goes first)")
        return caplog.messages.count(line)

    with monkeypatch.context() as patched:
        patched.setattr(asyncio, "sleep", held)
        patched.setattr(dock.manager, "_live_read_due", lambda _now: True)
        patched.setattr(dock.manager, "_schedule", lambda: None)
        ask(dock)
        for count in (1, 2, 3):
            await steps()
            await steps()
            # One wait per attempt; the reason, which stays the same, is told once.
            assert (told(), slept) == (1, [GIVE_WAY] * count)
            wakes.set()
        await steps()
        await steps()
        assert dock.robot.requests == []
    wakes.set()
    await dock.settle()

    assert dock.robot.requests == READS


@pytest.mark.parametrize("dropped", [False, True])
async def test_photos_and_history_wait_for_the_whole_series(
    dock: Setup, caplog: pytest.LogCaptureFixture, dropped: bool
) -> None:
    await held_read(dock)
    dock.robot.refs = [ObstaclePhotoRef(IDS[0], 49)]
    dock.robot.ids = [OLDER]
    # Both are due from this update on.
    assert await dock.poll() == []
    if dropped:
        dock.robot.facts = NO_DOCK

    let_go(dock)
    await dock.settle()

    reads = READS[:1] if dropped else READS
    assert dock.robot.requests == [*reads, f"photo {IDS[0]}", f"record {OLDER}"]
    assert "fetch waits: settings first" in caplog.text


async def test_a_series_waits_for_a_control_without_its_waiting_place(
    dock: Setup,
) -> None:
    ends = asyncio.Event()
    running = asyncio.ensure_future(dock.manager.async_control(ends.wait))
    await steps()
    ask(dock)
    await steps()
    assert dock.robot.requests == []
    # The one place is free for a user's setting, which is handed the slot.
    waits = control(dock)
    await steps()
    assert not waits.done()

    ends.set()
    await running
    assert await waits == "sent"
    await dock.settle()

    assert dock.robot.requests == ["a control", *READS]


@pytest.mark.parametrize("waits", [False, True], ids=["a command", "a setting"])
async def test_a_control_abandons_a_silent_history_request_that_a_series_waits_for(
    dock: Setup, waits: bool
) -> None:
    dock.robot.ids = [OLDER]
    assert await dock.hold("record") == [f"record {OLDER}"]
    history = dock.manager._history_task
    assert history is not None
    assert ask(dock) == "ok"
    await steps()
    # The series only waits: the slot is free, also for a tap on an obstacle.
    assert dock.manager.job_in_flight == "history"
    assert dock.manager._tap_busy() is None

    sent = control(dock, waits=waits)
    await steps()

    # At once, as without a series, which goes on after it.
    assert history.cancelled()
    assert dock.robot.requests[:2] == [f"record {OLDER}", "a control"]
    assert await sent == "sent"
    await dock.settle()
    assert dock.robot.requests == [f"record {OLDER}", "a control", *READS]


async def test_a_live_read_abandons_a_silent_history_request_that_a_series_waits_for(
    dock: Setup,
) -> None:
    dock.robot.ids = [OLDER]
    assert await dock.hold("record") == [f"record {OLDER}"]
    ask(dock)
    await steps()

    # Due, and once the history had its time it goes, as without a series.
    assert await dock.poll(ACTIVE) == []
    assert (await dock.poll(ACTIVE, seconds=HISTORY_YIELD_SECONDS))[0] == "live"
    await dock.release()

    assert dock.robot.requests == [f"record {OLDER}", "live", *READS]


async def test_a_series_abandons_no_history_request(
    dock: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Longer than a control would wait; told once.
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.02)
    dock.robot.ids = [OLDER]
    await dock.hold("record")
    history = dock.manager._history_task
    assert history is not None
    ask(dock)
    await asyncio.sleep(0.15)

    assert not history.done()
    assert dock.robot.requests == [f"record {OLDER}"]
    assert own(dock) == ["reading"] * 4
    waits = LINE.format("wash_water_temperature waits (history)")
    assert [m for m in caplog.messages if " waits (" in m] == [waits]

    await dock.release()
    assert not history.cancelled()
    assert dock.robot.requests == [f"record {OLDER}", *READS]


async def test_background_photos_do_not_keep_a_waiting_read_from_its_turn(
    dock: Setup,
) -> None:
    dock.robot.refs = [ObstaclePhotoRef(photo_id, 49) for photo_id in IDS[:2]]
    dock.robot.ids = [OLDER]
    first, second = (f"photo {photo_id}" for photo_id in IDS[:2])
    assert await dock.hold("photo") == [first]
    ask(dock)
    await steps()
    assert dock.robot.requests == [first]

    await dock.release()

    # The photo that was in flight, not the one after it nor the history.
    assert dock.robot.requests == [first, *READS, second, f"record {OLDER}"]


async def test_the_wait_for_a_silent_request_ends_with_a_stop(dock: Setup) -> None:
    dock.robot.ids = [OLDER]
    await dock.hold("record")
    ask(dock)
    await steps()
    task = dock.manager._device_read_task
    assert task is not None

    await dock.manager.async_stop()

    assert task.done()
    assert dock.robot.requests == [f"record {OLDER}"]


async def test_the_wait_for_a_silent_request_ends_with_a_lost_vacuum(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    dock.robot.ids = [OLDER]
    await dock.hold("record")
    ask(dock)
    await steps()

    set_update_success(dock.core, False)
    await steps()

    assert own(dock) == ["unread"] * 4
    assert dock.manager._device_read_task is None
    assert LINE.format("not asked: last core update failed") in caplog.messages
    # Back again, the tab asks anew.
    set_update_success(dock.core, True)
    await dock.release()
    assert ask(dock, "dry_time") == "ok"
    await dock.settle()
    assert [r for r in dock.robot.requests if r in READS] == READS[2:]


async def test_the_wait_for_a_silent_request_ends_in_time(
    dock: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(manager_module, "DEVICE_SERIES_SECONDS", 0.05)
    dock.robot.ids = [OLDER]
    await dock.hold("record")
    ask(dock)
    task = dock.manager._device_read_task
    assert task is not None

    async with asyncio.timeout(1):
        await asyncio.wait({task})
    await steps()

    assert own(dock) == ["unread"] * 4
    await dock.release()
    assert dock.robot.requests == [f"record {OLDER}"]


async def test_a_photo_that_a_series_held_back_goes_once_it_gave_up(
    dock: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(manager_module, "DEVICE_SERIES_SECONDS", 0.05)
    other: asyncio.Future[None] = asyncio.get_running_loop().create_future()
    monkeypatch.setattr(dock.manager, "_map_task", other)
    dock.robot.refs = [ObstaclePhotoRef(IDS[0], 49)]
    ask(dock)
    await steps()
    monkeypatch.setattr(dock.manager, "_map_task", None)
    dock.manager._schedule_photos()
    assert dock.robot.requests == []

    # Its request never ends, for the series: it gives up.
    await dock.settle()

    assert own(dock) == ["unread"] * 4
    assert dock.robot.requests == [f"photo {IDS[0]}"]


async def test_a_live_read_that_became_due_goes_before_the_next_read(
    dock: Setup,
) -> None:
    await held_read(dock)
    # Core shows a clean: its first live read is due and waits for the slot.
    await dock.poll(ACTIVE)
    assert dock.robot.requests == READS[:1]

    let_go(dock)
    await dock.settle()

    assert dock.robot.requests == [READS[0], "live", *READS[1:]]


async def test_a_live_read_that_became_due_while_the_read_waited_goes_first(
    dock: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    photo: asyncio.Future[None] = asyncio.get_running_loop().create_future()
    monkeypatch.setattr(dock.manager, "_photo_task", photo)
    ask(dock)
    await steps()
    hold(dock)
    await dock.poll(ACTIVE)
    assert dock.robot.requests == []

    monkeypatch.setattr(dock.manager, "_photo_task", None)
    photo.set_result(None)
    let_go(dock)
    await dock.settle()

    assert dock.robot.requests == ["live", *READS]


async def test_a_read_waits_for_the_live_read_in_flight(dock: Setup) -> None:
    await dock.hold("live", values=ACTIVE)
    assert dock.robot.requests == ["live"]
    ask(dock)
    await steps()
    assert dock.robot.requests == ["live"]

    let_go(dock)
    await dock.settle()

    assert dock.robot.requests == ["live", *READS]


# What is asked


@pytest.mark.parametrize(
    ("facts", "asked"),
    [
        (replace(SAROS_10R, has_cleaning_fluid=False), [READS[0], READS[2]]),
        (replace(SAROS_10R, is_hot_wash_towel_supported=False), READS[1:]),
        (
            replace(SAROS_10R, is_dryable=False, is_supported_drying=False),
            READS[:2],
        ),
        # Its rows are core's: nothing to ask.
        (EMPTIES_ONLY, []),
    ],
    ids=["no fluid", "cold water", "no drying", "empties only"],
)
async def test_only_what_the_robot_has_is_asked(
    dock: Setup, facts: Any, asked: list[str]
) -> None:
    dock.robot.facts = facts

    assert ask(dock) == "ok"
    await dock.settle()

    assert dock.robot.requests == asked


async def test_a_group_with_nothing_to_read_says_so(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    nothing = LINE.format("not asked: nothing to read")
    assert ask(dock, "smart_wash") == "ok"
    assert caplog.messages.count(nothing) == 1

    # A row whose read waits already is another thing.
    ask(dock)
    assert ask(dock, "dry_time") == "ok"
    assert LINE.format("its reads are asked already") in caplog.messages
    await dock.settle()

    dock.robot.facts = EMPTIES_ONLY
    later(dock)
    assert ask(dock) == "ok"
    assert caplog.messages.count(nothing) == 2


async def test_a_robot_without_a_dock_offers_nothing(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    dock.robot.facts = NO_DOCK
    await dock.poll()

    assert ask(dock) == ask(dock, "dry_time") == "not_offered"
    assert dock.manager.live.device_settings == ()
    assert LINE.format("rows none") in caplog.messages
    assert LINE.format("not asked: the robot has no such row") in caplog.messages


async def test_nothing_is_asked_without_a_request(dock: Setup) -> None:
    await dock.poll(IDLE, seconds=3600)
    set_update_success(dock.core, False)
    set_update_success(dock.core, True)
    await dock.reload()
    await dock.poll(IDLE, seconds=3600)

    assert [r for r in dock.robot.requests if r.startswith("device")] == []
    assert own(dock) == ["unasked"] * 4


async def test_a_reload_forgets_all(dock: Setup) -> None:
    ask(dock)
    await dock.settle()
    dock.robot.requests.clear()

    await dock.reload()

    assert own(dock) == ["unasked"] * 4
    assert dock.robot.requests == []
    assert ask(dock) == "ok"
    await dock.settle()
    assert dock.robot.requests == READS


async def test_the_row_goes_with_the_fluid_of_the_dock(dock: Setup) -> None:
    ask(dock)
    await dock.settle()

    dock.robot.facts = replace(SAROS_10R, has_cleaning_fluid=False)
    await dock.poll()

    assert "cleaning_fluid" not in statuses(dock)
    assert ask(dock, "cleaning_fluid") == "not_offered"


async def test_a_row_that_goes_during_the_series_is_not_asked(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await held_read(dock)
    dock.robot.facts = replace(SAROS_10R, has_cleaning_fluid=False)

    let_go(dock)
    await dock.settle()

    assert dock.robot.requests == [READS[0], READS[2]]
    line = ALL_GROUPS.format("not asked: the robot has no such row now")
    assert line in caplog.messages


# The limits


async def test_a_second_client_joins_the_series(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await held_read(dock)
    assert ask(dock) == "ok"
    answers: list[str] = []

    def again() -> None:
        # Also when its first read is long over.
        later(dock)
        answers.append(ask(dock))

    when(dock, lambda: own(dock)[1] == "ready", again)
    let_go(dock)
    await dock.settle()

    assert answers == ["ok"]
    assert dock.robot.requests == READS
    assert LINE.format("not asked: a series runs") in caplog.messages


async def test_within_ten_seconds_of_a_series_nothing_is_asked(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert DEVICE_FRESH_SECONDS == 10
    ask(dock)
    await dock.settle()
    dock.robot.device_answers["wash_water_temperature"] = 0

    later(dock, 9.9)
    assert ask(dock) == "ok"
    await dock.settle()
    assert dock.robot.requests == READS
    assert LINE.format("not asked: read less than 10s ago") in caplog.messages

    later(dock, 0.1)
    assert ask(dock) == "ok"
    await dock.settle()
    assert dock.robot.requests == READS * 2
    assert row(dock, "wash_water_temperature").value == "0"


async def test_the_ten_seconds_run_from_the_end_of_the_series(dock: Setup) -> None:
    when(dock, lambda: own(dock)[1] == "ready", lambda: later(dock))
    ask(dock)
    await dock.settle()

    later(dock, 9.9)
    # The first reads ended longer ago; the series did not.
    assert ask(dock) == "ok"
    await dock.settle()

    assert dock.robot.requests == READS


async def test_a_known_value_stays_shown_while_it_is_read_again(dock: Setup) -> None:
    ask(dock)
    await dock.settle()
    later(dock)
    hold(dock, "device")

    ask(dock)
    await steps()

    assert own(dock) == ["ready"] * 4
    dock.robot.errors["device"] = [RobotTimeout("timed out")]
    let_go(dock)
    await dock.settle()
    # The robot may have another one: a failed read forgets it.
    assert row(dock, "wash_water_temperature") == DeviceRow(
        "dock", "wash_water_temperature", "unread"
    )
    assert own(dock)[1:] == ["ready"] * 3


@pytest.mark.parametrize("error", [RobotTimeout("timed out"), ValueError("no code")])
async def test_a_failed_read_leaves_the_others(
    dock: Setup, caplog: pytest.LogCaptureFixture, error: Exception
) -> None:
    dock.robot.errors["device"] = [None, error]

    ask(dock)
    await dock.settle()

    assert dock.robot.requests == READS
    assert own(dock) == ["ready", "unread", "ready", "ready"]
    line = LINE.format(f"cleaning_fluid not read: {type(error).__name__}")
    assert line in caplog.messages
    assert dock.manager.device_read_counts() == {"read": 2, "unread": 1}


async def test_a_tap_asks_for_its_own_read_once_in_ten_seconds(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    dock.robot.errors["device"] = [None, None, RobotTimeout("timed out")]
    ask(dock)
    await dock.settle()
    dock.robot.requests.clear()
    assert own(dock) == ["ready", "ready", "unread", "unread"]

    later(dock, 9.9)
    assert ask(dock, "dry_time") == "busy"
    assert LINE.format("not asked: asked less than 10s ago") in caplog.messages
    later(dock, 0.1)
    assert ask(dock, "dry_time") == "ok"
    # The other row of the same read, meanwhile.
    assert own(dock)[2:] == ["reading", "reading"]
    assert ask(dock, "dry_status") == "ok"
    await dock.settle()

    assert dock.robot.requests == READS[2:]
    assert own(dock) == ["ready"] * 4


@pytest.mark.parametrize("key", ["wash_water_temperature", "smart_wash"])
async def test_a_tap_on_a_row_with_a_value_asks_nothing(dock: Setup, key: str) -> None:
    ask(dock)
    await dock.settle()
    later(dock)

    assert ask(dock, key) == "ok"
    await dock.settle()

    assert dock.robot.requests == READS


async def test_a_tab_opened_after_a_tap_asks_for_the_rest(dock: Setup) -> None:
    hold(dock, "device")
    assert ask(dock, "dry_time") == "ok"
    await steps()
    assert own(dock) == ["unasked", "unasked", "reading", "reading"]

    # The tap is no series: the tab adds what is missing.
    assert ask(dock) == "ok"
    assert own(dock) == ["reading"] * 4
    let_go(dock)
    await dock.settle()

    assert dock.robot.requests == [READS[2], *READS[:2]]


async def test_a_tab_does_not_repeat_a_read_of_a_moment_ago(dock: Setup) -> None:
    ask(dock, "dry_time")
    await dock.settle()

    assert ask(dock) == "ok"
    await dock.settle()

    assert dock.robot.requests == [READS[2], *READS[:2]]


async def test_a_read_asked_as_the_task_ends_goes_too(
    dock: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    done = dock.manager._device_reads_done
    asked: list[str] = []

    def ending(task: asyncio.Task[None]) -> None:
        if not asked:
            asked.append(ask(dock, "dry_time"))
        done(task)

    monkeypatch.setattr(dock.manager, "_device_reads_done", ending)
    ask(dock, "cleaning_fluid")
    await dock.settle()

    assert asked == ["ok"]
    assert dock.robot.requests == [READS[1], READS[2]]
    assert dock.manager._device_read_task is None


# An end of the series


async def test_a_stop_between_two_reads_sends_nothing_more(dock: Setup) -> None:
    stops: list[asyncio.Future[None]] = []
    when(
        dock,
        lambda: own(dock)[0] == "ready",
        lambda: stops.append(asyncio.ensure_future(dock.manager.async_stop())),
    )
    ask(dock)
    task = dock.manager._device_read_task
    assert task is not None

    await until(lambda: stops)
    await stops[0]
    assert task.done()
    assert dock.manager._device_series == {}
    await asyncio.sleep(0.05)

    assert dock.robot.requests == READS[:1]
    assert ask(dock) == "unavailable"


async def test_a_stop_during_a_read_frees_the_slot(dock: Setup) -> None:
    await held_read(dock)
    task = dock.manager._device_read_task
    assert task is not None

    await dock.manager.async_stop()
    await steps()

    assert task.done()
    assert dock.manager.job_in_flight is None
    let_go(dock)
    await asyncio.sleep(0.05)
    assert dock.robot.requests == READS[:1]


async def test_a_stop_before_the_first_read_sends_nothing(dock: Setup) -> None:
    ask(dock)
    task = dock.manager._device_read_task
    assert task is not None

    await dock.manager.async_stop()
    assert task.done()
    await asyncio.sleep(0.05)

    assert dock.robot.requests == []


async def test_a_lost_vacuum_ends_the_series(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    when(
        dock,
        lambda: own(dock)[0] == "ready",
        lambda: set_update_success(dock.core, False),
    )
    ask(dock)
    await dock.settle()

    assert dock.robot.requests == READS[:1]
    assert own(dock) == ["ready", "unread", "unread", "unread"]
    assert LINE.format("not asked: last core update failed") in caplog.messages
    assert ask(dock) == "unavailable"
    # Never asked, so a tap may ask at once when it is back.
    set_update_success(dock.core, True)
    assert ask(dock, "dry_time") == "ok"
    await dock.settle()
    assert dock.robot.requests == [READS[0], READS[2]]


async def test_a_read_given_up_forgets_the_value_before_it(dock: Setup) -> None:
    ask(dock)
    await dock.settle()
    assert own(dock) == ["ready"] * 4
    later(dock)

    ask(dock)
    set_update_success(dock.core, False)
    await dock.settle()

    # The robot may have other ones by now.
    assert dock.robot.requests == READS
    assert own(dock) == ["unread"] * 4
    # The group is not asked again within ten seconds, not even now.
    set_update_success(dock.core, True)
    assert ask(dock) == "ok"
    await dock.settle()
    assert dock.robot.requests == READS


async def test_a_vacuum_lost_during_a_read_keeps_the_slot_until_its_answer(
    dock: Setup,
) -> None:
    await held_read(dock)

    set_update_success(dock.core, False)
    await steps()

    assert own(dock) == ["unread"] * 4
    assert dock.manager.job_in_flight == "setting read"
    # Back again before the answer: the next read waits for it.
    set_update_success(dock.core, True)
    assert ask(dock, "dry_time") == "ok"
    await steps()
    assert dock.robot.requests == READS[:1]
    let_go(dock)
    await dock.settle()
    assert dock.robot.requests == [READS[0], READS[2]]
    assert own(dock) == ["ready", "unread", "ready", "ready"]


async def test_a_read_without_a_turn_in_time_is_given_up(
    dock: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert DEVICE_SERIES_SECONDS == 60
    monkeypatch.setattr(manager_module, "DEVICE_SERIES_SECONDS", 0.05)
    ends = asyncio.Event()
    running = asyncio.ensure_future(dock.manager.async_control(ends.wait))
    await steps()

    ask(dock)
    await until(lambda: dock.manager._device_read_task is None)

    assert own(dock) == ["unread"] * 4
    assert LINE.format("not asked: no turn in time") in caplog.messages
    ends.set()
    await running
    await dock.settle()
    assert dock.robot.requests == []


async def test_a_series_that_fails_leaves_its_rows_unread(
    dock: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def broken(*_args: object, **_kwargs: object) -> None:
        raise ZeroDivisionError

    monkeypatch.setattr(dock.manager, "async_control", broken)
    ask(dock)
    await dock.settle()

    assert own(dock) == ["unread"] * 4
    assert LINE.format("not asked: ZeroDivisionError") in caplog.messages
    assert dock.manager._device_read_task is None


async def test_facts_that_cannot_be_read_during_a_series_end_it(
    dock: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> object:
        raise ZeroDivisionError

    await held_read(dock)
    with monkeypatch.context() as patched:
        patched.setattr(dock.robot, "device_facts", broken)
        let_go(dock)
        await dock.settle()

    # The lines of the log need the facts too, and must not fail with them.
    assert LINE.format("wash_water_temperature read") in caplog.messages
    assert ALL_GROUPS.format("not asked: ZeroDivisionError") in caplog.messages
    assert dock.robot.requests == READS[:1]
    assert dock.manager._device_queue == dock.manager._device_series == {}
    await dock.poll()
    assert own(dock) == ["ready", "unread", "unread", "unread"]


async def test_a_series_cancelled_from_outside_leaves_its_rows_unread(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    ask(dock)
    assert dock.manager._device_read_task is not None
    dock.manager._device_read_task.cancel()
    await until(lambda: dock.manager._device_read_task is None)

    assert own(dock) == ["unread"] * 4
    assert LINE.format("not asked: cancelled") in caplog.messages


async def test_a_series_that_does_not_start_leaves_its_rows_unread(
    dock: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*_args: object, **_kwargs: object) -> None:
        raise ZeroDivisionError

    with monkeypatch.context() as patched:
        patched.setattr(dock.entry, "async_create_background_task", broken)
        assert ask(dock) == "ok"

    assert own(dock) == ["unread"] * 4
    assert LINE.format("not asked: not started: ZeroDivisionError") in caplog.messages
    assert ask(dock) == "ok"
    await dock.settle()
    assert dock.robot.requests == READS


async def test_rows_that_cannot_be_read_stay_as_they_were(
    dock: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    before = dock.manager.live.device_settings

    def broken() -> object:
        raise ZeroDivisionError

    monkeypatch.setattr(dock.robot, "device_facts", broken)
    await dock.poll()
    await dock.poll()

    assert dock.manager.live.device_settings == before
    line = ALL_GROUPS.format("rows not known: ZeroDivisionError")
    assert caplog.messages.count(line) == 1
    assert ask(dock) == "unavailable"
    assert (
        LINE.format("not asked: rows not known: ZeroDivisionError") in caplog.messages
    )


async def test_a_control_may_read_a_setting_that_waits_its_turn(dock: Setup) -> None:
    """A read of a control's own fills the rows and takes it off the series."""
    ends = asyncio.Event()

    async def job() -> DryerSetting | int:
        await ends.wait()
        return await dock.manager.async_read_device_setting("wash_water_temperature")

    running = asyncio.ensure_future(dock.manager.async_control(job))
    await steps()
    ask(dock)
    await steps()
    ends.set()

    assert await running == 2
    assert own(dock)[0] == "ready"
    await dock.settle()
    assert dock.robot.requests == READS


@pytest.mark.parametrize("again", [False, True], ids=["read", "and asked again"])
async def test_a_read_whose_time_ran_out_after_a_control_made_it_keeps_its_answer(
    dock: Setup,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
    again: bool,
) -> None:
    """A change of the drying reads it first, and asks for its read-back."""
    begins, time_over = asyncio.Event(), asyncio.Event()
    turn = dock.manager._device_turn
    ends: list[float] = []

    async def first_without_a_turn(name: Any, end: float) -> bool:
        ends.append(end)
        if len(ends) > 1:
            return await turn(name, end)
        await time_over.wait()
        return False

    monkeypatch.setattr(dock.manager, "_device_turn", first_without_a_turn)

    async def job() -> None:
        await begins.wait()
        await dock.manager.async_read_device_setting("dryer")
        if again:
            # Later than the first request, so with a later end.
            monkeypatch.setattr(manager_module, "DEVICE_SERIES_SECONDS", 90)
            dock.manager.request_device_reads(["dryer"])
        time_over.set()
        await steps()

    running = asyncio.ensure_future(dock.manager.async_control(job))
    await steps()
    ask(dock, "dry_time")
    await steps()
    assert len(ends) == 1
    begins.set()
    await running
    await dock.settle()

    assert row(dock, "dry_time").status == "ready"
    assert dock.robot.requests == READS[2:] * (2 if again else 1)
    assert LINE.format("not asked: no turn in time") not in caplog.messages


async def test_a_control_may_read_the_last_setting_of_the_series(dock: Setup) -> None:
    ask(dock, "dry_time")
    await dock.settle()
    dock.robot.requests.clear()
    # Asked again at once, as after a write; the control comes before its turn.
    dock.manager.request_device_reads(["dryer"])
    task = dock.manager._device_read_task
    assert task is not None

    async def job() -> DryerSetting | int:
        return await dock.manager.async_read_device_setting("dryer")

    await dock.manager.async_control(job)
    await dock.settle()

    assert dock.robot.requests == READS[2:]
    assert task.done()
    assert task.exception() is None


# Several groups


def _second(key: str, *reads: str) -> DeviceSetting:
    """A row of a second group, which is there only in these tests.

    Its value is all of its reads together. The read ``extra`` answers into the
    wash interval, which no row of the dock shows while it washes after each room.
    """
    fields = {"cleaning_fluid": "cleaning_fluid", "extra": "wash_interval"}

    def value(_facts: DeviceFacts, values: DeviceValues) -> str | None:
        codes = [getattr(values, fields[name]) for name in reads]
        return None if None in codes else "-".join(map(str, codes))

    def sent(values: DeviceValues, commands: Any) -> DeviceValues:
        # One bit of a number, as known before.
        [(_, [bit])] = commands
        return replace(values, cleaning_fluid=(values.cleaning_fluid or 0) | bit)

    return DeviceSetting(
        group="second",  # type: ignore[arg-type]
        key=key,
        reads=lambda _facts: reads,  # type: ignore[arg-type, return-value]
        commands=frozenset({"set_second"}),
        present=lambda facts: facts.is_washable,
        options=lambda _facts, _values: (),
        value=value,
        build=lambda _option, _time, _facts, _values: (),
        sent=sent,
    )


FLUID_TOO = _second("fluid_too", "cleaning_fluid")
PAIR = _second("pair", "cleaning_fluid", "extra")
EXTRA = "device extra"


@pytest.fixture
async def groups(dock: Setup, monkeypatch: pytest.MonkeyPatch) -> Setup:
    """The robot whose table has a second group, with a read of the dock's too."""
    monkeypatch.setattr(
        device_settings, "DEVICE_SETTINGS", (*DEVICE_SETTINGS, FLUID_TOO, PAIR)
    )
    monkeypatch.setitem(
        device_settings.READ_FIELDS,  # type: ignore[arg-type]
        "extra",
        "wash_interval",
    )
    dock.robot.core_values = replace(CORE, wash_interval=None)
    dock.robot.device_answers["extra"] = 900  # type: ignore[index]
    await dock.poll()
    dock.robot.requests.clear()
    return dock


async def test_a_second_group_joins_the_end_of_the_queue(
    groups: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await held_read(groups)

    assert ask(groups, group="second") == "ok"
    assert ask(groups, group="second") == "ok"
    let_go(groups)
    await groups.settle()

    # The read of both groups once.
    assert groups.robot.requests == [*READS, EXTRA]
    assert set(statuses(groups).values()) == {"ready"}
    assert groups.manager._device_series == {}
    assert groups.manager._device_series_ended.keys() == {"dock", "second"}
    second = LINE.replace("dock", "second")
    both = LINE.replace("dock", "dock, second")
    for line in (
        second.format("reading 1"),
        second.format("not asked: a series runs"),
        both.format("cleaning_fluid read"),
        second.format("extra read"),
    ):
        assert line in caplog.messages


async def test_a_group_whose_reads_all_wait_already_asks_nothing_more(
    groups: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    hold(groups, "device")
    ask(groups, "pair", "second")

    assert ask(groups, group="second") == "ok"
    line = LINE.replace("dock", "second").format("its reads are asked already")
    assert line in caplog.messages
    let_go(groups)
    await groups.settle()

    assert groups.robot.requests == [READS[1], EXTRA]
    # A series all the same: its ten seconds count.
    assert groups.manager._device_series_ended.keys() == {"second"}


async def test_each_group_has_its_own_ten_seconds(groups: Setup) -> None:
    ask(groups)
    await groups.settle()
    assert groups.robot.requests == READS

    later(groups, 1)
    assert ask(groups, group="second") == "ok"
    await groups.settle()
    # Not the read that ended a second ago.
    assert groups.robot.requests == [*READS, EXTRA]
    groups.robot.requests.clear()

    later(groups, 8.9)
    assert ask(groups) == "ok"
    await groups.settle()
    assert groups.robot.requests == []

    later(groups, 0.1)
    assert ask(groups) == ask(groups, group="second") == "ok"
    await groups.settle()
    assert groups.robot.requests == READS


async def test_core_losing_the_vacuum_ends_every_series(groups: Setup) -> None:
    await held_read(groups)
    ask(groups, group="second")

    set_update_success(groups.core, False)
    await steps()

    assert groups.manager._device_queue == {}
    assert groups.manager._device_series == {}
    assert groups.manager._device_series_ended.keys() == {"dock", "second"}
    assert own(groups) == ["unread"] * 4
    assert [statuses(groups)[key] for key in ("fluid_too", "pair")] == ["unread"] * 2
    let_go(groups)
    await groups.settle()
    assert groups.robot.requests == READS[:1]


async def test_a_row_with_two_reads_is_ready_with_both(groups: Setup) -> None:
    pushed: list[tuple[str, str | None]] = []

    def note(_live: object, _events: object) -> None:
        pair = row(groups, "pair")
        pushed.append((pair.status, pair.value))

    assert statuses(groups)["pair"] == "unasked"
    groups.manager.add_live_listener(note)

    assert ask(groups, "pair", "second") == "ok"
    await groups.settle()

    assert groups.robot.requests == [READS[1], EXTRA]
    assert pushed == [("reading", None), ("reading", None), ("ready", "1-900")]


async def test_a_tap_on_a_row_with_two_reads_asks_for_the_missing_one(
    groups: Setup,
) -> None:
    groups.robot.errors["device"] = [RobotTimeout("timed out")]
    ask(groups, "pair", "second")
    await groups.settle()
    assert groups.robot.requests == [READS[1], EXTRA]
    assert row(groups, "pair").status == "unread"

    assert ask(groups, "pair", "second") == "busy"
    later(groups)
    assert ask(groups, "pair", "second") == "ok"
    await groups.settle()

    assert groups.robot.requests == [READS[1], EXTRA, READS[1]]
    assert row(groups, "pair").value == "1-900"


async def test_a_change_of_a_row_with_two_reads_shows_in_both(groups: Setup) -> None:
    ask(groups, group="second")
    await groups.settle()
    before = groups.manager.device_values_before(PAIR)

    # One of the two changes; the other stays as known.
    groups.manager.note_device_values(PAIR, [("set_second", [2])], before)

    assert row(groups, "pair").value == "3-900"
    assert row(groups, "fluid_too").value == "3"
    assert row(groups, "cleaning_fluid").value == "3"
    assert before.read_back == ("cleaning_fluid", "extra")


async def test_a_row_reads_back_what_it_names_and_the_robot_has(groups: Setup) -> None:
    names = replace(PAIR, read_back=("dryer", "extra"))
    assert groups.manager.device_values_before(names).read_back == ("dryer", "extra")

    groups.robot.facts = replace(SAROS_10R, is_dryable=False, is_supported_drying=False)

    assert groups.manager.device_values_before(names).read_back == ("extra",)


async def test_a_hidden_row_is_read_and_not_shown(
    groups: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    hidden = replace(PAIR, shown=lambda _facts, values: values.cleaning_fluid == 3)
    monkeypatch.setattr(device_settings, "DEVICE_SETTINGS", (FLUID_TOO, hidden))
    ask(groups, group="second")
    await groups.settle()
    assert groups.robot.requests == [READS[1], EXTRA]
    assert list(statuses(groups)) == ["fluid_too"]
    assert groups.manager.device_read_counts() == {"read": 2, "unread": 0}

    line = LINE.replace("dock", "second").format("rows fluid_too")
    assert line in caplog.messages

    groups.robot.device_answers["cleaning_fluid"] = 3
    groups.manager.request_device_reads(["cleaning_fluid"])
    await groups.settle()

    # At once, as its other read has its answer.
    assert row(groups, "pair").value == "3-900"


# The carpets


CARPET_READS = [
    "device robot_location",
    "device carpet_clean_mode",
    "device switch_status",
    "device carpet_boost",
    "device carpet_deep_clean",
    "device carpet_side_brush",
    "device carpet_wires",
]


@pytest.fixture
async def carpets(dock: Setup) -> Setup:
    """The robot with its settings of the carpets, whose location nobody read."""
    dock.robot.facts = replace(CARPETS, location=None)
    dock.robot.device_answers |= {
        "robot_location": "de",
        "carpet_clean_mode": 3,
        "switch_status": 19,
        "carpet_boost": 1,
        "carpet_deep_clean": 0,
        "carpet_side_brush": 1,
        "carpet_wires": 0,
    }
    await dock.poll()
    dock.robot.requests.clear()
    return dock


def carpet_rows(setup: Setup) -> dict[str, str | None]:
    rows = setup.manager.live.device_settings
    return {r.key: r.value for r in rows if r.group == "carpet"}


async def test_the_carpets_are_read_with_the_location_once(
    carpets: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert carpet_rows(carpets) == {"carpet_mode": None}

    assert ask(carpets, group="carpet") == "ok"
    await carpets.settle()

    assert carpets.robot.requests == CARPET_READS
    values = ["vacuum", "0", "1", "0", "1", "0"]
    assert carpet_rows(carpets) == dict(zip(CARPET_KEYS, values, strict=True))
    assert row(carpets, "carpet_mode").options == ("vacuum", "mop", "cross", "avoid")
    line = LINE.replace("dock", "carpet")
    assert line.format("rows " + ", ".join(CARPET_KEYS)) in caplog.messages
    # Which read, never what it answered; the location too with its group.
    assert line.format("robot_location read") in caplog.messages
    assert line.format("carpet_clean_mode read") in caplog.messages
    assert not [m for m in caplog.messages if "'de'" in m or "location de" in m]

    # Neither a later series nor a tap asks for the location again.
    later(carpets)
    carpets.robot.requests.clear()
    ask(carpets, group="carpet")
    await carpets.settle()
    assert carpets.robot.requests == CARPET_READS[1:]


async def test_a_failed_read_of_the_carpets_leaves_the_location_known(
    carpets: Setup,
) -> None:
    carpets.robot.errors["device"] = [None, RobotTimeout("timed out")]
    ask(carpets, group="carpet")
    await carpets.settle()
    assert row(carpets, "carpet_mode").status == "unread"
    later(carpets)
    carpets.robot.requests.clear()

    assert ask(carpets, "carpet_mode", "carpet") == "ok"
    await carpets.settle()

    assert carpets.robot.requests == ["device carpet_clean_mode"]
    assert carpet_rows(carpets)["carpet_mode"] == "vacuum"

    # Nor does core losing the vacuum.
    later(carpets)
    set_update_success(carpets.core, False)
    await steps()
    set_update_success(carpets.core, True)
    await carpets.poll()
    carpets.robot.requests.clear()
    ask(carpets, group="carpet")
    await carpets.settle()
    assert carpets.robot.requests == CARPET_READS[1:]


async def test_a_location_that_failed_is_read_by_a_tap(carpets: Setup) -> None:
    carpets.robot.errors["device"] = [RobotTimeout("timed out")]
    ask(carpets, group="carpet")
    await carpets.settle()
    assert carpets.robot.requests == CARPET_READS
    # The mode alone: no choice whose way back is not known.
    assert carpet_rows(carpets) == {"carpet_mode": None}
    assert row(carpets, "carpet_mode").status == "unread"
    later(carpets)
    carpets.robot.requests.clear()

    assert ask(carpets, "carpet_mode", "carpet") == "ok"
    await carpets.settle()

    assert carpets.robot.requests == ["device robot_location"]
    # The others were read, and show at once.
    assert list(carpet_rows(carpets)) == CARPET_KEYS


async def test_a_location_told_while_its_read_waited_is_not_asked(
    carpets: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """The read of where the robot keeps its schedules tells it too."""
    told = asyncio.Event()
    running = asyncio.ensure_future(carpets.manager.async_control(told.wait))
    await steps()
    ask(carpets, group="carpet")
    await steps()
    carpets.robot.facts = replace(carpets.robot.facts, location="de")
    told.set()
    await running
    await carpets.settle()

    assert carpets.robot.requests == CARPET_READS[1:]
    assert list(carpet_rows(carpets)) == CARPET_KEYS
    assert row(carpets, "carpet_mode").value == "vacuum"
    # Of no group: once the region is known, no row needs its read.
    told_so = "not asked: region known meanwhile"
    assert len([m for m in caplog.messages if m.endswith(told_so)]) == 1


async def test_a_reload_does_not_ask_for_the_location_again(
    hass: HomeAssistant, setup: Setup
) -> None:
    """Of the real source: kept for the run by the vacuum's hash, never its id."""

    async def answered(command: str, _params: object = None) -> object:
        if command == "app_get_init_status":
            return [{"local_info": {"location": "DE"}}]
        raise RobotTimeout("timed out")

    api = make_properties_api(FakeStatus(**IDLE))
    api.device_features.is_carpet_supported = True
    api.command.send = AsyncMock(side_effect=answered)

    async def opened(duid: str) -> tuple[str | None, int]:
        """What the group knows after one read of it, and the questions so far."""
        core = FakeCoordinator(api, duid)
        manager = manager_module.VacuumManager(hass, setup.entry, core)
        await manager.async_start()
        assert manager.async_read_device_settings("carpet") == "ok"
        await setup.settle()
        await manager.async_stop()
        asked = [call.args[0] for call in api.command.send.await_args_list]
        location = manager.source.device_facts().location
        return location, asked.count("app_get_init_status")

    assert await opened("fake-duid-a") == ("de", 1)
    assert await opened("fake-duid-a") == ("de", 1)
    # Another robot is asked for its own.
    assert await opened("fake-duid-b") == ("de", 2)

    runs = hass.data[manager_module.ROBOT_RUNS]
    assert {vacuum_hash("fake-duid-a"), vacuum_hash("fake-duid-b")} <= set(runs)
    assert "fake-duid" not in str(runs)


async def test_the_group_goes_with_a_location_that_has_no_carpets(
    carpets: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    carpets.robot.facts = replace(carpets.robot.facts, model="roborock.vacuum.a38")
    carpets.robot.device_answers["robot_location"] = "us"
    ask(carpets, group="carpet")
    await carpets.settle()

    assert carpets.robot.requests == CARPET_READS[:1]
    assert carpet_rows(carpets) == {}
    assert LINE.replace("dock", "carpet").format("rows none") in caplog.messages
    assert ask(carpets, group="carpet") == "not_offered"


# The floors


FLOOR_READS = [
    "device clean_direction",
    "device remove_mop",
    "device side_brush_reach",
    "device mop_reach",
    "device gap_clean",
    "device switch_status",
    "device heavy_dirt",
    "device pet_things",
]


@pytest.fixture
async def floors(carpets: Setup) -> Setup:
    """The robot with its settings of the floors too, its location known."""
    carpets.robot.facts = replace(FLOORS)
    carpets.robot.core_values = replace(CORE, collision=1)
    carpets.robot.device_answers |= {
        "clean_direction": 2,
        "remove_mop": 1,
        "side_brush_reach": 1,
        "mop_reach": 0,
        "gap_clean": 0,
        "heavy_dirt": 1,
        "pet_things": 0,
    }
    await carpets.poll()
    carpets.robot.requests.clear()
    return carpets


async def test_the_floors_are_read(
    floors: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    found = {r.key: (r.status, r.value) for r in floor_rows(floors)}
    assert found == {
        **dict.fromkeys(FLOOR_KEYS, ("unasked", None)),
        # Core has it.
        "collision": ("ready", "1"),
    }

    assert ask(floors, group="floor") == "ok"
    await floors.settle()

    assert floors.robot.requests == FLOOR_READS
    values = ["2", "1", "1", "0", "0", "1", "1", "0", "1"]
    assert [r.value for r in floor_rows(floors)] == values
    line = LINE.replace("dock", "floor")
    told = [record.getMessage() for record in caplog.get_records("setup")]
    assert line.format("rows " + ", ".join(FLOOR_KEYS)) in told
    assert line.format("gap_clean read") in caplog.messages
    # The one that serves the carpets as well.
    both = LINE.replace("dock", "carpet, floor")
    assert both.format("switch_status read") in caplog.messages


def floor_rows(setup: Setup) -> list[DeviceRow]:
    return [r for r in setup.manager.live.device_settings if r.group == "floor"]


@pytest.mark.parametrize("order", [("carpet", "floor"), ("floor", "carpet")])
@pytest.mark.parametrize("wait", [False, True], ids=["together", "one after the other"])
async def test_floors_after_carpets_read_switch_status_once(
    floors: Setup, order: tuple[str, str], wait: bool
) -> None:
    for group in order:
        assert ask(floors, group=group) == "ok"
        if wait:
            await floors.settle()
            floors.clock.now += DEVICE_FRESH_SECONDS - 1
    await floors.settle()

    reads = [*CARPET_READS[1:], *FLOOR_READS]
    assert sorted(floors.robot.requests) == sorted(set(reads))
    # Both groups show their bit of it.
    assert row(floors, "mop_again").value == "1"
    assert row(floors, "carpet_first").value == "0"

    # After the ten seconds it is asked again.
    later(floors)
    floors.robot.requests.clear()
    ask(floors, group="floor")
    await floors.settle()
    assert floors.robot.requests == FLOOR_READS


async def test_a_tap_on_the_collisions_reads_nothing(floors: Setup) -> None:
    assert ask(floors, "collision", "floor") == "ok"
    await floors.settle()
    assert floors.robot.requests == []


# The robot's own settings

ROBOT_READS = [
    "device voice_assistant",
    "device assistant_light",
    "device button_light",
    "device offline_map",
]


def robot_rows(setup: Setup) -> list[DeviceRow]:
    return [r for r in setup.manager.live.device_settings if r.group == "robot"]


async def test_the_robot_s_own_settings_are_read(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    dock.robot.facts = ROBOT
    dock.robot.core_values = replace(
        CORE, volume=33, child_lock=1, status_light=0, off_peak=0
    )
    dock.robot.device_answers |= {
        "voice_assistant": 1,
        "assistant_light": 0,
        "button_light": 1,
        "offline_map": 0,
    }
    await dock.poll()
    dock.robot.requests.clear()
    assert {r.key: r.value for r in robot_rows(dock)} == {
        **dict.fromkeys(ROBOT_KEYS),
        "volume": "33",
        "child_lock": "1",
        "status_light": "0",
        "off_peak": "0",
    }

    assert ask(dock, group="robot") == "ok"
    await dock.settle()

    assert dock.robot.requests == ROBOT_READS
    values = ["33", "1", "0", "1", "1", "0", "0", "0"]
    assert [r.value for r in robot_rows(dock)] == values
    line = LINE.replace("dock", "robot")
    assert line.format("offline_map read") in caplog.messages


async def test_a_vacuum_without_other_settings_has_the_group_robot(
    dock: Setup,
) -> None:
    dock.robot.facts = replace(NO_DOCK, has_dnd_list=False)
    dock.robot.core_values = DeviceValues(volume=50)
    await dock.poll()
    dock.robot.requests.clear()

    payload = device_settings_payload(dock.manager.live.device_settings, locked=())

    volumes = [str(volume) for volume in range(10, 101, 5)]
    volume = {
        "key": "volume",
        "status": "ready",
        "value": "50",
        "options": volumes,
        "time": None,
        "blocked": None,
    }
    dnd = volume | {"key": "dnd", "status": "unasked", "value": None, "options": []}
    assert payload == {"robot": {"rows": [volume, dnd], "actions": []}}
    # Core has the volume, and drops a part of the other.
    dock.robot.device_answers["dnd"] = replace(QUIET, actions=())
    assert ask(dock, group="robot") == "ok"
    await dock.settle()
    assert dock.robot.requests == ["device dnd"]
    assert statuses(dock) == {"volume": "ready", "dnd": "ready"}


async def test_opening_the_group_robot_is_at_most_five_reads(
    dock: Setup, hass: HomeAssistant
) -> None:
    dock.robot.facts = DND
    dock.robot.device_answers |= {
        "voice_assistant": 1,
        "assistant_light": 0,
        "button_light": 1,
        "offline_map": 0,
        "dnd": QUIET,
    }
    await dock.poll()
    dock.robot.requests.clear()

    assert ask(dock, group="robot") == "ok"
    await dock.settle()

    assert dock.robot.requests == [*ROBOT_READS, "device dnd"]
    assert [key for key in statuses(dock) if key in DND_KEYS] == DND_KEYS
    # Counts only: no hours, no names.
    counts = _vacuum(hass, dock.manager)["device_settings"]
    assert counts == {"read": 5, "unread": 0}


async def test_the_example_of_the_robot_is_what_the_integration_sends(
    dock: Setup,
) -> None:
    example = json.loads((FIXTURES / "live_robot_settings.json").read_text())
    dock.robot.facts = DND
    dock.robot.core_values = replace(
        CORE,
        volume=33,
        child_lock=1,
        status_light=0,
        off_peak=1,
        off_peak_time="21:30-06:00",
    )
    dock.robot.device_answers |= {
        "voice_assistant": 0,
        "assistant_light": 0,
        "button_light": 1,
        "offline_map": 0,
        "dnd": QUIET,
    }
    await dock.poll()
    ask(dock, group="robot")
    await dock.settle()

    rows = [r for r in dock.manager.live.device_settings if r.group == "robot"]
    sent = device_settings_payload(rows, locked=())

    assert as_json(sent) == as_json(example["device_settings"])


# The card's other reads


@pytest.fixture
async def reader(dock: Setup) -> Setup:
    """The robot that also has vac then mop and an order of its rooms."""
    dock.robot.control_features = replace(
        saros_features(), is_order_clean_supported=FEATURES.is_order_clean_supported
    )
    dock.robot.order = [5, 2, 4]
    show_map(dock, 0, ROOMS)
    await dock.poll()
    dock.robot.requests.clear()
    return dock


ORDER = CleanOrderAnswer("ok", 0, (5, 2, 4), ROOMS.version)


async def test_the_other_reads_wait_for_a_read_of_the_series(reader: Setup) -> None:
    await held_read(reader)
    manager = reader.manager
    cleaning = asyncio.ensure_future(manager.async_read_cleaning())
    order = asyncio.ensure_future(manager.async_read_clean_order())
    # Another client's: answered by the first one's read, not asked twice.
    again = asyncio.ensure_future(manager.async_read_cleaning())
    order_again = asyncio.ensure_future(manager.async_read_clean_order())
    await steps()
    assert not cleaning.done()
    # A user's setting takes the waiting place and goes first.
    setting = control(reader)
    await steps()

    let_go(reader)
    assert await setting == "sent"
    assert await cleaning == "ok"
    assert await order == ORDER
    assert await again == "fresh"
    assert await order_again == ORDER
    await reader.settle()

    assert reader.robot.requests[:2] == [READS[0], "a control"]
    assert sorted(reader.robot.requests[2:4]) == ["order", "sequence"]
    assert reader.robot.requests[4:] == READS[1:]


async def test_the_other_reads_wait_within_their_own_time(
    reader: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    await held_read(reader)
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.02)

    assert await reader.manager.async_read_cleaning() == "busy"
    assert await reader.manager.async_read_clean_order() == CleanOrderAnswer("busy")

    let_go(reader)
    await reader.settle()
    assert reader.robot.requests == READS


async def test_the_other_reads_are_busy_at_once_for_any_other_holder(
    reader: Setup,
) -> None:
    ends = asyncio.Event()
    running = asyncio.ensure_future(reader.manager.async_control(ends.wait))
    await steps()

    async with asyncio.timeout(1):
        assert await reader.manager.async_read_cleaning() == "busy"

    ends.set()
    await running


async def test_a_vacuum_lost_while_another_read_waits_is_unavailable(
    reader: Setup,
) -> None:
    await held_read(reader)
    cleaning = asyncio.ensure_future(reader.manager.async_read_cleaning())
    await steps()

    set_update_success(reader.core, False)
    let_go(reader)

    assert await cleaning == "unavailable"
    await reader.settle()
    assert reader.robot.requests == READS[:1]


async def test_a_stop_ends_the_wait_of_another_read(reader: Setup) -> None:
    await held_read(reader)
    waits = asyncio.ensure_future(
        reader.manager.async_control(asyncio.Event().wait, kind="cleaning order read")
    )
    await steps()

    await reader.manager.async_stop()

    assert await waits == ControlSlotRefusal("unavailable", "stopping")


# What the clients and the diagnostics are told


async def test_the_example_of_the_live_payload_is_what_the_integration_sends(
    dock: Setup,
) -> None:
    example = json.loads((FIXTURES / "live_dock_settings.json").read_text())
    dock.robot.control_features = replace(
        dock.robot.control_features,
        is_clean_carousel_self_clean_supported=True,
        is_left_water_drain_supported=True,
    )
    await dock.poll(IDLE | {"dss": 1 << 4})  # the dirty water tank is full
    ask(dock, "dry_time")
    await dock.settle()
    dock.robot.errors["device"] = [ValueError("no code")]
    ask(dock, "cleaning_fluid")
    await dock.settle()
    hold(dock, "device")
    ask(dock, "wash_water_temperature")
    await steps()

    sent = live_payload(dock.manager.live, photos_tab=False, locked=())

    let_go(dock)
    assert as_json(sent) == as_json(example)
    found = {r["status"] for r in example["device_settings"]["dock"]["rows"]}
    assert found == {"ready", "reading", "unread"}


async def test_the_example_of_the_carpets_is_what_the_integration_sends(
    carpets: Setup,
) -> None:
    """On its dock in the middle of a clean, on a dock without settings."""
    example = json.loads((FIXTURES / "live_carpet_settings.json").read_text())
    ask(carpets, group="carpet")
    await carpets.settle()
    of_carpets = {
        name: value
        for name, value in asdict(CARPETS).items()
        if "carpet" in name or name == "location"
    }
    carpets.robot.facts = replace(NO_DOCK, **of_carpets)
    await carpets.poll(IDLE | {"in_fresh_state": 0})

    sent = live_payload(carpets.manager.live, photos_tab=False, locked=())

    assert as_json(sent) == as_json(example)
    rows = example["device_settings"]["carpet"]["rows"]
    assert [r["key"] for r in rows] == CARPET_KEYS
    assert {r["blocked"] for r in rows} == {"task_running"}


async def test_the_example_of_the_floors_is_what_the_integration_sends(
    floors: Setup,
) -> None:
    """In the middle of a clean, without obstacle recognition, on no dock."""
    example = json.loads((FIXTURES / "live_floor_settings.json").read_text())
    ask(floors, group="floor")
    await floors.settle()
    # What the robot of the floors has and the one of the carpets lacks.
    lacking = asdict(CARPETS)
    of_floors = {n: v for n, v in asdict(FLOORS).items() if v != lacking[n]}
    floors.robot.facts = replace(NO_DOCK, **of_floors | {"recognizes_obstacles": False})
    await floors.poll(IDLE | {"in_fresh_state": 0})

    sent = live_payload(floors.manager.live, photos_tab=False, locked=())

    assert as_json(sent) == as_json(example)
    rows = example["device_settings"]["floor"]["rows"]
    assert [r["key"] for r in rows] == FLOOR_KEYS
    assert {r["blocked"] for r in rows} == {None, "task_running", "recognition_off"}


def test_the_reason_of_a_blocked_row_goes_with_it() -> None:
    row = DeviceRow("dock", "a_key", "ready", "0", ("0", "1"), blocked="task_running")

    payload = device_settings_payload([row], locked=())

    assert payload is not None
    assert payload["dock"]["rows"] == [
        {
            "key": "a_key",
            "status": "ready",
            "value": "0",
            "options": ["0", "1"],
            "time": None,
            "blocked": "task_running",
        }
    ]


async def test_the_diagnostics_only_count(hass: HomeAssistant, dock: Setup) -> None:
    dock.robot.errors["device"] = [RobotTimeout("timed out")]
    ask(dock)
    await dock.settle()

    assert _vacuum(hass, dock.manager)["device_settings"] == {"read": 2, "unread": 1}


# On the simulated vacuum


class TestSimulated:
    """Core's Roborock integration and ours on a robot with the whole dock."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        return SimulatedVacuum().with_dock()

    async def test_the_rows_come_one_by_one(
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        subscribe: Any,
        hass_ws_client: Any,
    ) -> None:
        commands = [
            "get_wash_water_temperature",
            "get_auto_delivery_cleaning_fluid",
            "app_get_dryer_setting",
        ]

        def asked() -> list[str]:
            return [name for name, _ in simulated.vacuum.sent if name in commands]

        def found(payload: dict[str, Any]) -> dict[str, tuple[str, str | None]]:
            rows = payload["device_settings"]["dock"]["rows"]
            return {r["key"]: (r["status"], r["value"]) for r in rows}

        live = await subscribe("subscribe_live")
        first = await live.until(lambda payload: True, "the first payload")
        assert found(first) == {
            "smart_wash": ("ready", "room"),
            "wash_towel_mode": ("ready", "10"),
            "wash_water_temperature": ("unasked", None),
            "cleaning_fluid": ("unasked", None),
            "dust_collection_switch": ("ready", "2"),
            "dust_collection_mode": ("ready", "4"),
            "dry_status": ("unasked", None),
            "dry_time": ("unasked", None),
        }
        assert asked() == []

        client = await hass_ws_client(hass)
        await client.send_json_auto_id(
            {
                "type": "roborock_dashboard/device_settings",
                "entity_id": simulated.vacuum_entity_id,
                "group": "dock",
            }
        )
        answer = await within(client.receive_json(), lambda: "the answer")
        assert answer["result"] == {"code": "ok"}
        # Without a tick of the clock.
        rows = [
            ("wash_water_temperature", "2"),
            ("cleaning_fluid", "1"),
            ("dry_time", "10800"),
        ]
        for count, (key, value) in enumerate(rows, start=1):
            payload = await live.until(
                lambda p, k=key, v=value: found(p)[k] == ("ready", v), key
            )
            assert [found(payload)[k][0] for k, _ in rows[count:]] == ["reading"] * (
                len(rows) - count
            )
        await hass.async_block_till_done(wait_background_tasks=False)
        assert asked() == commands

        (manager,) = async_get_managers(hass)
        dry = next(r for r in manager.live.device_settings if r.key == "dry_status")
        assert (dry.value, dry.time, dry.options) == ("1", "13:33", ("0", "1", "2"))
        assert {READ_ONLY[name] for name in commands} == {frozenset({"ours"})}


@pytest.mark.parametrize(
    ("command", "params", "read", "answer"),
    [
        (
            "set_smart_wash_params",
            {"smart_wash": 0, "wash_interval": 600},
            "get_smart_wash_params",
            {"smart_wash": 0, "wash_interval": 600},
        ),
        (
            "set_wash_towel_mode",
            {"wash_mode": 2},
            "get_wash_towel_mode",
            {"wash_mode": 2},
        ),
        (
            "set_wash_water_temperature",
            {"values": 1},
            "get_wash_water_temperature",
            {"wash_water_temperature": 1},
        ),
        (
            "set_auto_delivery_cleaning_fluid",
            {"status": 3},
            "get_auto_delivery_cleaning_fluid",
            {"status": 3},
        ),
        (
            "set_dust_collection_mode",
            {"mode": 1},
            "get_dust_collection_mode",
            {"mode": 1},
        ),
        (
            "app_set_dryer_setting",
            {"status": 0, "on": {"dry_time": 7200}, "cron": "5 7 * * *"},
            "app_get_dryer_setting",
            {"status": 0, "on": {"dry_time": 7200}, "cron": "5 7 * * *"},
        ),
    ],
)
def test_the_simulated_dock_keeps_what_it_is_sent(
    command: str, params: dict[str, Any], read: str, answer: dict[str, Any]
) -> None:
    vacuum = SimulatedVacuum().with_dock()
    assert vacuum.custom_handlers[read]([]) != answer

    assert vacuum.custom_handlers[command](params) == ["ok"]

    assert vacuum.custom_handlers[read]([]) == answer


def test_the_simulated_dock_keeps_when_it_empties_in_its_status() -> None:
    vacuum = SimulatedVacuum().with_dock()
    assert vacuum.get_status_dict()["auto_dust_collection"] == 2

    vacuum.custom_handlers["set_dust_collection_switch_status"]({"status": 0})

    assert vacuum.get_status_dict()["auto_dust_collection"] == 0
