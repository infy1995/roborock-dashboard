"""What Now says that is no fault, from core's objects to the clients."""

from __future__ import annotations

import logging
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from roborock import RoborockStateCode

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.control import ControlResult, async_control
from custom_components.roborock_dashboard.notes import StatusNotes
from custom_components.roborock_dashboard.parsing.device_settings import DeviceValues
from custom_components.roborock_dashboard.source import RawCommandSource
from tests.live_helpers import ACTIVE, IDLE, set_update_success
from tests.parsing.test_device_settings import DND, QUIET
from tests.photo_robot import SHORT, Setup
from tests.sim.core import Simulated
from tests.sim.vacuum import SimulatedVacuum

PACKAGE = "custom_components.roborock_dashboard"
LINE = f"Notes of {SHORT}: "
NIGHT = ("22:00", "07:00")
PAUSED = ACTIVE | {"state": RoborockStateCode.paused}
# Bit 14 of the upper half of the feature number: the robot says why its map is
# not saved.
TELLS_MAP = 1 << (32 + 14)
# What the robot answers for its own settings, but for do not disturb.
ANSWERS = {
    "voice_assistant": 1,
    "assistant_light": 0,
    "button_light": 1,
    "offline_map": 0,
}
GOES_ON = replace(QUIET, actions=(("resume", 0),))


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


def said(caplog: pytest.LogCaptureFixture, line: str = LINE) -> list[str]:
    return [m.removeprefix(line) for m in caplog.messages if m.startswith(line)]


async def test_a_change_is_pushed_and_logged_once(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert setup.manager.live.notes == StatusNotes()
    pushed: list[StatusNotes] = []
    setup.manager.add_live_listener(lambda live, _events: pushed.append(live.notes))
    setup.robot.reports_unsaved_map = True

    await setup.poll(PAUSED | {"kct": 1500})
    await setup.poll(PAUSED)
    # The seconds count down: another number alone is no line of the log.
    await setup.poll(PAUSED | {"kct": 1501})
    moved = {"kct": 0, "unsave_map_reason": 1, "unsave_map_flag": 0}
    await setup.poll(PAUSED | moved)
    await setup.poll(PAUSED)
    await setup.poll(IDLE | {"unsave_map_reason": 0})

    told = [note for i, note in enumerate(pushed) if i == 0 or pushed[i - 1] != note]
    assert told == [
        StatusNotes(pause_minutes=25),
        StatusNotes(map="dock_moved"),
        StatusNotes(),
    ]
    assert said(caplog) == [
        "pause (kct 1500, map reason None)",
        "map (kct 0, map reason 1)",
        "none (kct 0, map reason 0)",
    ]


async def test_a_robot_that_goes_on_in_its_quiet_hours_says_so_once_read(
    setup: Setup, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(manager_module, "DEVICE_GIVE_WAY_SECONDS", 0.05)
    setup.robot.facts = DND
    setup.robot.quiet = NIGHT
    setup.robot.device_answers = ANSWERS | {"dnd": GOES_ON}
    await setup.poll()
    # Nobody asked for the settings yet, so nothing is known against it.
    assert setup.manager.live.notes == StatusNotes(quiet_hours=NIGHT)

    assert setup.manager.async_read_device_settings("robot") == "ok"
    await setup.settle()

    # Told with the answer, not at core's next update.
    assert setup.manager.live.notes == StatusNotes()
    # The hours are in no line.
    assert said(caplog) == [
        "quiet hours (kct None, map reason None)",
        "none (kct None, map reason None)",
    ]


async def test_a_vacuum_that_is_not_reached_is_promised_nothing(setup: Setup) -> None:
    robot = setup.robot
    robot.facts = DND
    robot.quiet, robot.off_peak_wait, robot.reports_unsaved_map = NIGHT, True, True
    robot.core_values = DeviceValues(off_peak=1, off_peak_time="22:00-07:00")
    moved = {"kct": 1500, "unsave_map_reason": 1, "unsave_map_flag": 0}
    await setup.poll(PAUSED | moved)
    told = setup.manager.live.notes
    assert told == StatusNotes(25, NIGHT, "dock_moved", True, "22:00")
    pushed: list[StatusNotes] = []
    setup.manager.add_live_listener(lambda live, _events: pushed.append(live.notes))

    # Core keeps its last status; what comes next is not known any more.
    set_update_success(setup.core, ok=False)
    await setup.settle()
    assert pushed[-1] == StatusNotes(quiet_hours=NIGHT, map="dock_moved")

    set_update_success(setup.core, ok=True)
    await setup.settle()
    assert pushed[-1] == told


async def test_a_pause_without_an_open_clean_ends_nothing(setup: Setup) -> None:
    await setup.poll(PAUSED | {"kct": 1500, "in_cleaning": 0})
    assert setup.manager.live.notes == StatusNotes()


async def test_a_robot_with_several_quiet_periods_tells_no_hours(setup: Setup) -> None:
    setup.robot.quiet = NIGHT
    setup.robot.facts = replace(DND, has_dnd_list=True)
    await setup.poll()
    assert setup.manager.live.notes == StatusNotes()


async def test_the_notes_are_there_from_the_start(setup: Setup) -> None:
    await setup.poll(PAUSED | {"kct": 1500})
    await setup.reload()
    assert setup.manager.live.notes == StatusNotes(pause_minutes=25)


async def test_an_answer_that_changes_no_row_changes_the_note(setup: Setup) -> None:
    """A robot whose rows do not show what do not disturb holds back."""
    setup.robot.facts = replace(DND, is_support_custom_dnd=False)
    setup.robot.quiet = NIGHT
    setup.robot.device_answers = ANSWERS | {"dnd": QUIET}
    await setup.poll()
    assert setup.manager.async_read_device_settings("robot") == "ok"
    await setup.settle()
    rows = setup.manager.live.device_settings
    assert setup.manager.live.notes == StatusNotes(quiet_hours=NIGHT)

    setup.robot.device_answers["dnd"] = GOES_ON
    setup.clock.now += 11
    assert setup.manager.async_read_device_settings("robot") == "ok"
    await setup.settle()
    assert setup.manager.live.device_settings == rows
    assert setup.manager.live.notes == StatusNotes()


@pytest.mark.parametrize(
    ("option", "time", "hours"),
    [("1", "21:00-06:00", ("21:00", "06:00")), ("0", None, None)],
)
async def test_hours_changed_here_count_until_core_has_new_data(
    setup: Setup,
    monkeypatch: pytest.MonkeyPatch,
    option: str,
    time: str | None,
    hours: tuple[str, str] | None,
) -> None:
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)
    changed = replace(QUIET, enabled=int(option), period=time or QUIET.period)
    setup.robot.facts, setup.robot.quiet = DND, NIGHT
    setup.robot.device_answers = ANSWERS | {"dnd": QUIET}
    setup.core.data = object()
    await setup.poll()
    assert setup.manager.async_read_device_settings("robot") == "ok"
    await setup.settle()
    setup.robot.device_answers["dnd"] = changed
    data = {"group": "robot", "setting": "dnd", "option": option}
    if time is not None:
        data["time"] = time

    result = await async_control(setup.manager, "set_device_setting", data)
    await setup.settle()

    assert result == ControlResult("ok")
    assert setup.manager.live.notes.quiet_hours == hours
    # An update that brought nothing: core still has the hours from before.
    await setup.poll()
    assert setup.manager.live.notes.quiet_hours == hours
    # Core read them itself: from here on its hours count, whatever they are.
    setup.robot.quiet = ("20:00", "05:00")
    setup.core.data = object()
    await setup.poll()
    assert setup.manager.live.notes.quiet_hours == ("20:00", "05:00")


async def test_hours_changed_here_count_also_without_their_read_back(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)
    setup.robot.facts, setup.robot.quiet = DND, NIGHT
    setup.robot.device_answers = ANSWERS | {"dnd": QUIET}
    setup.core.data = object()
    await setup.poll()
    assert setup.manager.async_read_device_settings("robot") == "ok"
    await setup.settle()
    send = setup.robot.async_send

    async def and_lose_the_robot(*args: object, **options: object) -> object:
        sent = await send(*args, **options)
        setup.robot.errors["device"] = [TimeoutError()]
        return sent

    monkeypatch.setattr(setup.robot, "async_send", and_lose_the_robot)

    data = {"group": "robot", "setting": "dnd", "option": "0"}
    await async_control(setup.manager, "set_device_setting", data)
    await setup.settle()

    assert setup.manager._device_answers.get("dnd") is None
    assert setup.manager.live.notes.quiet_hours is None
    setup.core.data = object()
    await setup.poll()
    assert setup.manager.live.notes.quiet_hours == NIGHT


async def test_facts_that_cannot_be_read_keep_what_was_told(
    setup: Setup, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.off_peak_wait = True
    setup.robot.core_values = DeviceValues(off_peak=1, off_peak_time="22:00-07:00")
    await setup.poll()
    waiting = StatusNotes(off_peak=True, off_peak_from="22:00")
    assert setup.manager.live.notes == waiting

    def broken() -> bool:
        raise ValueError("22:00")

    monkeypatch.setattr(setup.robot, "waits_off_peak", broken)
    await setup.poll()
    await setup.poll()

    assert setup.manager.live.notes == waiting
    assert said(caplog) == [
        "off-peak (kct None, map reason None)",
    ]
    assert said(caplog, f"Notes of {SHORT} not known: ") == ["ValueError"]


# What the source reads of core


def timer(**changes: object) -> SimpleNamespace:
    hours = {"start_hour": 22, "start_minute": 0, "end_hour": 7, "end_minute": 0}
    return SimpleNamespace(**(hours | {"enabled": 1} | changes))


@pytest.mark.parametrize(
    ("dnd", "hours"),
    [
        (timer(), NIGHT),
        (timer(enabled=0), None),
        (timer(enabled=None), None),
        (timer(enabled=True), None),
        (timer(end_hour=None), None),
        (timer(start_minute=60), None),
        # A period without a length.
        (timer(end_hour=22), None),
        (None, None),
    ],
)
def test_the_hours_of_do_not_disturb_while_it_is_on(
    dnd: object, hours: tuple[str, str] | None
) -> None:
    assert RawCommandSource(SimpleNamespace(dnd=dnd)).quiet_hours() == hours


@pytest.mark.parametrize("features", [None, SimpleNamespace()])
def test_a_robot_without_the_feature_does_not_tell_of_its_map(features: object) -> None:
    source = RawCommandSource(SimpleNamespace(device_features=features))
    assert source.reports_unsaved_map is False


class TestSimulated:
    """With core's own traits and the library's features."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        vacuum = SimulatedVacuum().with_robot_settings()
        vacuum.app_init.new_feature_info |= TELLS_MAP
        vacuum.status.battery = 80
        vacuum.waits_off_peak = True
        return vacuum

    async def test_the_notes_follow_core_without_a_request(
        self, simulated: Simulated
    ) -> None:
        vacuum, core = simulated.vacuum, simulated.coordinator
        [manager] = simulated.entry.runtime_data
        at_start = len(vacuum.sent)

        async def poll(**status: Any) -> StatusNotes:
            for name, value in status.items():
                setattr(vacuum.status, name, value)
            await core.async_refresh()
            notes: StatusNotes = manager.live.notes
            return notes

        # It waits, but the period in core is off: nothing is said.
        begin = await poll()
        assert begin.off_peak is False
        assert begin.quiet_hours is not None
        vacuum.off_peak, vacuum.off_peak_hours = 1, (22, 0, 7, 0)
        waiting = await poll()
        assert (waiting.off_peak, waiting.off_peak_from) == (True, "22:00")
        # A full battery waits for nothing.
        assert (await poll(battery=100)).off_peak is False
        assert (await poll(unsave_map_reason=1)).map == "dock_moved"
        assert (await poll(unsave_map_flag=-1)).map is None
        assert (await poll(unsave_map_reason=8)).map == "map_changed"
        # Nothing new was asked for them.
        assert {method for method, _ in vacuum.sent[at_start:]} <= {
            method for method, _ in vacuum.sent[:at_start]
        }
