"""The reads of the dock's settings that core does not have, for the card.

On a client's request only: one command after another in the control slot, a
second apart, a user's command and a due live read first; at most one series in
ten seconds. The rows and their values go with the live payload.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Callable
from dataclasses import replace
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import (
    DEVICE_FRESH_SECONDS,
    DEVICE_READ_GAP_SECONDS,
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
from custom_components.roborock_dashboard.parsing import ObstaclePhotoRef
from custom_components.roborock_dashboard.parsing.device_settings import (
    DeviceValues,
    DryerSetting,
)
from custom_components.roborock_dashboard.source import RobotTimeout
from custom_components.roborock_dashboard.websocket import live_payload
from tests.integration.test_control_order import FEATURES, ROOMS, show_map
from tests.integration.test_control_settings import saros_features
from tests.json_helpers import as_json
from tests.live_helpers import ACTIVE, IDLE, set_update_success
from tests.parsing.test_device_settings import (
    ALL_KEYS,
    DRYER,
    EMPTIES_ONLY,
    NO_DOCK,
    SAROS_10R,
)
from tests.photo_robot import IDS, OLDER, SHORT, Setup
from tests.sim.commands import READ_ONLY
from tests.sim.core import Simulated
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Dock settings of " + SHORT + ": {}"
FIXTURES = Path(__file__).parents[1] / "fixtures" / "websocket"
READS = ["device wash_water_temperature", "device cleaning_fluid", "device dryer"]
OWN_ROWS = ["wash_water_temperature", "cleaning_fluid", "dry_status", "dry_time"]
CORE = DeviceValues(
    smart_wash=1, wash_interval=1200, wash_mode=10, dust_switch=2, dust_mode=4
)
# The pause between two reads in these tests, in real seconds.
GAP = 0.05
# The event loop may fire a timer earlier by its clock's resolution.
CLOCK_RESOLUTION = 0.01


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
    monkeypatch.setattr(manager_module, "DEVICE_READ_GAP_SECONDS", GAP)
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


def ask(setup: Setup, row: str | None = None) -> str:
    return setup.manager.async_read_device_settings("dock", row)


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


async def test_the_reads_go_one_by_one_a_gap_apart(
    dock: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert DEVICE_READ_GAP_SECONDS == 1
    loop = asyncio.get_running_loop()
    begun: list[float] = []
    ended: list[float] = []
    kinds: list[str | None] = []
    read = dock.robot.async_read_device

    async def timed(name: Any) -> Any:
        begun.append(loop.time())
        kinds.append(dock.manager.job_in_flight)
        answer = await read(name)
        ended.append(loop.time())
        return answer

    monkeypatch.setattr(dock.robot, "async_read_device", timed)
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

    assert dock.robot.requests == READS
    assert kinds == ["dock setting read"] * 3
    for end, begin in zip(ended, begun[1:], strict=False):
        assert begin - end >= GAP - CLOCK_RESOLUTION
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
    lines = [m for m in caplog.messages if m.startswith("Dock settings")]
    assert lines == [
        LINE.format("reading 3"),
        LINE.format("wash_water_temperature read"),
        LINE.format("cleaning_fluid read"),
        LINE.format("dryer read"),
    ]


async def test_a_control_sent_during_a_read_goes_before_the_next(dock: Setup) -> None:
    await held_read(dock)
    sent = control(dock)
    await steps()
    assert not sent.done()

    let_go(dock)
    assert await sent == "sent"
    await dock.settle()

    assert dock.robot.requests == [READS[0], "a control", *READS[1:]]


async def test_a_control_in_the_gap_goes_at_once(dock: Setup) -> None:
    ask(dock)
    await until(lambda: own(dock)[0] == "ready")

    assert await control(dock) == "sent"

    assert dock.robot.requests == [READS[0], "a control"]
    await dock.settle()
    assert dock.robot.requests == [READS[0], "a control", *READS[1:]]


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
    await asyncio.sleep(GAP * 3)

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
    assert dock.robot.requests[:2] == [first, READS[0]]
    assert sorted(dock.robot.requests[2:]) == sorted(
        [second, f"record {OLDER}", *READS[1:]]
    )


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
    monkeypatch.setattr(manager_module, "DEVICE_SERIES_SECONDS", GAP)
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
    assert LINE.format("not asked: the robot has no such row now") in caplog.messages


# The limits


async def test_a_second_client_joins_the_series(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await held_read(dock)
    assert ask(dock) == "ok"
    let_go(dock)
    await until(lambda: own(dock)[1] == "ready")
    # Also when its first read is long over.
    later(dock)
    assert ask(dock) == "ok"
    await dock.settle()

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
    ask(dock)
    await until(lambda: own(dock)[1] == "ready")
    later(dock)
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


async def test_a_stop_in_the_gap_sends_nothing_more(dock: Setup) -> None:
    ask(dock)
    await until(lambda: own(dock)[0] == "ready")
    task = dock.manager._device_read_task
    assert task is not None

    await dock.manager.async_stop()
    assert task.done()
    await asyncio.sleep(GAP * 2)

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
    await asyncio.sleep(GAP * 2)
    assert dock.robot.requests == READS[:1]


async def test_a_stop_before_the_first_read_sends_nothing(dock: Setup) -> None:
    ask(dock)
    task = dock.manager._device_read_task
    assert task is not None

    await dock.manager.async_stop()
    assert task.done()
    await asyncio.sleep(GAP * 2)

    assert dock.robot.requests == []


async def test_a_lost_vacuum_ends_the_series(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    ask(dock)
    await until(lambda: own(dock)[0] == "ready")
    set_update_success(dock.core, False)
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
    assert dock.manager.job_in_flight == "dock setting read"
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
    line = LINE.format("rows not known: ZeroDivisionError")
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


async def test_a_control_may_read_the_last_setting_of_the_series(dock: Setup) -> None:
    ask(dock, "dry_time")
    await dock.settle()
    dock.robot.requests.clear()
    # Asked again at once, as after a write: it waits for the gap.
    dock.manager._queue_device_reads(["dryer"])
    task = dock.manager._device_read_task
    assert task is not None
    await steps()

    async def job() -> DryerSetting | int:
        return await dock.manager.async_read_device_setting("dryer")

    await dock.manager.async_control(job)
    await dock.settle()

    assert dock.robot.requests == READS[2:]
    assert task.done()
    assert task.exception() is None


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

    sent = live_payload(dock.manager.live, photos_tab=False)

    let_go(dock)
    assert as_json(sent) == as_json(example)
    found = {r["status"] for r in example["device_settings"]["dock"]["rows"]}
    assert found == {"ready", "reading", "unread"}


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
        freezer: FrozenDateTimeFactory,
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
        for count, (key, value) in enumerate(
            (
                ("wash_water_temperature", "2"),
                ("cleaning_fluid", "1"),
                ("dry_time", "10800"),
            ),
            start=1,
        ):
            await live.until(lambda p, k=key, v=value: found(p)[k] == ("ready", v), key)
            # The next one only after the gap on the frozen clock.
            await steps()
            assert asked() == commands[:count]
            freezer.tick(timedelta(seconds=1))
            async_fire_time_changed(hass)
        await hass.async_block_till_done(wait_background_tasks=False)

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
