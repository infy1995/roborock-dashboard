"""The rows ``set_device_setting``: a setting of the vacuum or its dock changes.

What the robot gets for every option, compared with the app plugin; that drying
is read right before it is written and its other half goes back as read; when
nothing goes, for the carpets also while a clean runs; and what the card shows until
core or our own read has the value.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import replace
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import async_fire_time_changed
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import RoborockStateCode

from custom_components.roborock_dashboard import control
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import (
    DEVICE_FRESH_SECONDS,
    DEVICE_HOLD_SECONDS,
    SEND_ONCE_SECONDS,
    START_WATCH_SECONDS,
)
from custom_components.roborock_dashboard.control import ControlResult, async_control
from custom_components.roborock_dashboard.live import DeviceRow
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.parsing.device_settings import (
    DeviceValues,
    DryerSetting,
    RobotStatus,
)
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlTimeout,
    RobotTimeout,
)
from tests.live_helpers import set_update_success
from tests.parsing.test_device_settings import (
    CARPET_KEYS,
    CARPETS,
    COMPLEX,
    DRYER,
    EMPTIES_ONLY,
    NO_DOCK,
    SAROS_10R,
)
from tests.photo_robot import SHORT, Setup
from tests.sim.commands import WRITES, check_received
from tests.sim.core import Simulated
from tests.sim.vacuum import SimulatedVacuum

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Control set_device_setting of " + SHORT + ": {}"
CORE = DeviceValues(
    smart_wash=1, wash_interval=1200, wash_mode=10, dust_switch=2, dust_mode=4
)
DOCKED: dict[str, Any] = {
    "state": RoborockStateCode.charging,
    "in_cleaning": RoborockInCleaning.complete,
    "fan_power": 104,
    "water_box_mode": 225,
    "mop_mode": 300,
    "repeat": 1,
}
# The rows whose value is read by us, and the request of that read.
OWN_READS = {
    "wash_water_temperature": "device wash_water_temperature",
    "cleaning_fluid": "device cleaning_fluid",
    "dry_status": "device dryer",
    "dry_time": "device dryer",
}
CRON = "33 13 * * *"
# Every option of every row and exactly what the robot gets for it; the robot is
# as in ``CORE`` and ``DRYER`` before: an interval of 1200 s, drying after a wash,
# 3 hours, a stored 13:33.
CHANGES: list[tuple[str, str, str | None, str, dict[str, Any]]] = [
    (
        "smart_wash",
        "room",
        None,
        "set_smart_wash_params",
        {"smart_wash": 1, "wash_interval": 1200},
    ),
    *(
        (
            "smart_wash",
            str(seconds),
            None,
            "set_smart_wash_params",
            {"smart_wash": 0, "wash_interval": seconds},
        )
        for seconds in (600, 900, 1200, 1500)
    ),
    *(
        ("wash_towel_mode", str(code), None, "set_wash_towel_mode", {"wash_mode": code})
        for code in (10, 0, 1, 2)
    ),
    *(
        (
            "wash_water_temperature",
            str(code),
            None,
            "set_wash_water_temperature",
            {"values": code},
        )
        for code in (0, 1, 2)
    ),
    *(
        (
            "cleaning_fluid",
            str(code),
            None,
            "set_auto_delivery_cleaning_fluid",
            {"status": code},
        )
        for code in (0, 1, 3)
    ),
    *(
        (
            "dust_collection_switch",
            str(code),
            None,
            "set_dust_collection_switch_status",
            {"status": code},
        )
        for code in (0, 1, 2)
    ),
    *(
        (
            "dust_collection_mode",
            str(code),
            None,
            "set_dust_collection_mode",
            {"mode": code},
        )
        for code in (0, 1, 2, 4)
    ),
    *(
        (
            "dry_status",
            str(status),
            time,
            "app_set_dryer_setting",
            {"on": {"dry_time": 10800}, "status": status, "cron": cron},
        )
        for status, time, cron in (
            (0, None, CRON),
            (1, None, CRON),
            (2, "07:05", "5 7 * * *"),
        )
    ),
    *(
        (
            "dry_time",
            str(seconds),
            None,
            "app_set_dryer_setting",
            {"on": {"dry_time": seconds}, "status": 1, "cron": CRON},
        )
        for seconds in (7200, 10800, 14400)
    ),
]
# One change of each row.
ONE_EACH = [
    ("smart_wash", "600"),
    ("wash_towel_mode", "0"),
    ("wash_water_temperature", "1"),
    ("cleaning_fluid", "3"),
    ("dust_collection_switch", "0"),
    ("dust_collection_mode", "1"),
    ("dry_status", "0"),
    ("dry_time", "7200"),
]


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


@pytest.fixture
async def unread(setup: Setup, monkeypatch: pytest.MonkeyPatch) -> Setup:
    """A Saros 10R on its dock; nobody asked for its own settings yet."""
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
    await setup.poll(DOCKED)
    robot.requests.clear()
    return setup


@pytest.fixture
async def dock(unread: Setup) -> Setup:
    """The same with every setting read."""
    assert unread.manager.async_read_device_settings("dock") == "ok"
    await unread.settle()
    unread.robot.requests.clear()
    return unread


async def change(
    setup: Setup, setting: str, option: str, time: str | None = None
) -> ControlResult:
    group = "carpet" if setting in CARPET_KEYS else "dock"
    data = {"group": group, "setting": setting, "option": option}
    if time is not None:
        data["time"] = time
    async with asyncio.timeout(5):
        return await async_control(setup.manager, "set_device_setting", data)


def row(setup: Setup, key: str) -> DeviceRow:
    return next(r for r in setup.manager.live.device_settings if r.key == key)


def shown(setup: Setup, key: str) -> str | None:
    return row(setup, key).value


def refused(reason: str) -> ControlResult:
    return ControlResult("refused", reason)  # type: ignore[arg-type]


async def core_shows(setup: Setup, seconds: float = 1, **values: int) -> None:
    """A core update with these values of the dock."""
    setup.robot.core_values = replace(setup.robot.core_values, **values)
    await setup.poll(DOCKED, seconds=seconds)


async def last_params(
    setup: Setup, setting: str, option: str, time: str | None = None
) -> object:
    """What the robot gets for a change that goes through."""
    assert await change(setup, setting, option, time) == ControlResult("ok")
    return setup.robot.sent[-1][1]


# What goes


def test_each_row_is_one_command_that_waits_its_turn() -> None:
    found = {
        key: (sorted(rule.sends), rule.once, rule.before is not None)
        for (group, key), rule in control.DEVICE_RULES.items()
        if group == "dock"
    }
    assert found == {
        "smart_wash": (["set_smart_wash_params"], False, False),
        "wash_towel_mode": (["set_wash_towel_mode"], False, False),
        "wash_water_temperature": (["set_wash_water_temperature"], False, False),
        "cleaning_fluid": (["set_auto_delivery_cleaning_fluid"], False, False),
        "dust_collection_switch": (
            ["set_dust_collection_switch_status"],
            False,
            False,
        ),
        "dust_collection_mode": (["set_dust_collection_mode"], False, False),
        "dry_status": (["app_set_dryer_setting"], True, True),
        "dry_time": (["app_set_dryer_setting"], True, True),
    }
    rules = control.DEVICE_RULES.values()
    assert {rule.action for rule in rules} == {"set_device_setting"}
    assert {(rule.cleaning, rule.waits, rule.follow) for rule in rules} == {
        (False, True, False)
    }


@pytest.mark.parametrize(
    ("setting", "option", "time", "command", "params"),
    CHANGES,
    ids=[f"{c[0]} {c[1]}" for c in CHANGES],
)
async def test_every_option_sends_its_one_command(  # noqa: PLR0913, PLR0917 - a row of the table
    dock: Setup,
    caplog: pytest.LogCaptureFixture,
    setting: str,
    option: str,
    time: str | None,
    command: str,
    params: dict[str, Any],
) -> None:
    pushed: list[str | None] = []
    dock.manager.add_live_listener(lambda _l, _e: pushed.append(shown(dock, setting)))
    before = shown(dock, setting)

    answer = await change(dock, setting, option, time)

    assert answer == ControlResult("ok")
    assert dock.robot.sent == [(command, params)]
    drying = command == "app_set_dryer_setting"
    assert dock.robot.sent_once == ([command] if drying else [])
    # Shown at once, though neither core nor the robot was asked again.
    assert shown(dock, setting) == option
    assert row(dock, setting).status == "ready"
    assert row(dock, setting).time == (
        (time or "13:33") if setting == "dry_status" else None
    )
    if option != before:
        assert pushed[-1] == option
    await dock.settle()
    own = OWN_READS.get(setting)
    # One read-back: core's, or the one read of ours.
    assert dock.robot.requests == [
        *([own] if drying else []),
        f"control {command}",
        *([own] if own else []),
    ]
    assert dock.core.refreshes == (0 if own else 1)
    lines = [m for m in caplog.messages if m.startswith("Control set_device")]
    assert lines == [
        LINE.format(f"building {setting}"),
        LINE.format(f"sent ({command})"),
        LINE.format("read back asked"),
        LINE.format("ok"),
    ]


@pytest.mark.parametrize(("kept", "sent"), [(1500, 1500), (2400, 2400), (None, 1200)])
async def test_after_each_room_keeps_the_interval_of_the_robot(
    dock: Setup, kept: int | None, sent: int
) -> None:
    dock.robot.core_values = replace(CORE, wash_interval=kept)

    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": sent,
    }


async def test_after_each_room_sends_back_the_interval_just_set(dock: Setup) -> None:
    await last_params(dock, "smart_wash", "600")

    # Core still has its 1200.
    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 600,
    }
    assert shown(dock, "smart_wash") == "room"


@pytest.mark.parametrize(
    "state",
    ["cleaning", "paused", "error", "washing_the_mop", "locked", "returning_home"],
)
@pytest.mark.parametrize("setting", ["dust_collection_mode", "dry_time"])
async def test_a_setting_changes_in_every_state(
    dock: Setup, state: str, setting: str
) -> None:
    await dock.poll(
        DOCKED
        | {
            "state": RoborockStateCode[state],
            "in_cleaning": RoborockInCleaning.global_clean_not_complete,
            "is_locating": 1,
        }
    )

    option = dict(ONE_EACH)[setting]
    assert await change(dock, setting, option) == ControlResult("ok")

    assert len(dock.robot.sent) == 1


# What does not go


@pytest.mark.parametrize("setting", ["dust_collection_mode", "dry_time"])
@pytest.mark.parametrize("state", [None, "updating", "device_offline"])
async def test_a_robot_that_cannot_take_it_gets_nothing(
    dock: Setup, caplog: pytest.LogCaptureFixture, state: str | None, setting: str
) -> None:
    await dock.poll(
        DOCKED | {"state": None if state is None else RoborockStateCode[state]}
    )
    dock.robot.requests.clear()

    answer = await change(dock, setting, dict(ONE_EACH)[setting])
    await dock.settle()

    assert answer == refused("robot_busy")
    # The drying is not even read.
    assert dock.robot.requests == []
    assert dock.core.refreshes == 0
    why = "no state" if state is None else f"state {state}"
    assert LINE.format(f"refused (robot_busy: {why})") in caplog.messages


@pytest.mark.parametrize("setting", ["dust_collection_mode", "dry_time"])
async def test_a_change_that_waited_while_an_update_began_is_not_sent(
    dock: Setup, setting: str
) -> None:
    ends = asyncio.Event()
    running = asyncio.ensure_future(dock.manager.async_control(ends.wait))
    waiting = asyncio.ensure_future(change(dock, setting, dict(ONE_EACH)[setting]))
    for _ in range(10):
        await asyncio.sleep(0)
    assert dock.manager._control_waiter is not None

    await dock.poll(DOCKED | {"state": RoborockStateCode.updating}, settle=False)
    ends.set()
    await running

    assert await waiting == refused("robot_busy")
    await dock.settle()
    # Neither sent nor read.
    assert dock.robot.requests == []


@pytest.mark.parametrize(("setting", "option"), ONE_EACH)
async def test_a_robot_without_the_row_gets_nothing(
    dock: Setup, caplog: pytest.LogCaptureFixture, setting: str, option: str
) -> None:
    dock.robot.facts = NO_DOCK

    assert await change(dock, setting, option) == refused("not_offered")
    assert dock.robot.requests == []
    assert LINE.format("refused (not_offered: no such row)") in caplog.messages


async def test_a_dock_that_only_empties_takes_only_that(dock: Setup) -> None:
    dock.robot.facts = EMPTIES_ONLY

    assert await change(dock, "wash_towel_mode", "0") == refused("not_offered")
    assert await change(dock, "dust_collection_mode", "0") == ControlResult("ok")
    assert dock.robot.sent == [("set_dust_collection_mode", {"mode": 0})]


@pytest.mark.parametrize(
    ("setting", "option"),
    [
        ("smart_wash", "1800"),
        ("smart_wash", "Room"),
        ("wash_towel_mode", "8"),
        ("wash_water_temperature", "3"),
        ("cleaning_fluid", "2"),
        ("dust_collection_switch", "3"),
        ("dust_collection_mode", "3"),
        ("dust_collection_mode", "04"),
        ("dry_status", "3"),
        ("dry_time", "3600"),
    ],
)
async def test_an_option_that_is_not_offered_is_not_sent(
    dock: Setup, caplog: pytest.LogCaptureFixture, setting: str, option: str
) -> None:
    assert await change(dock, setting, option) == refused("not_offered")
    await dock.settle()

    assert dock.robot.sent == []
    assert dock.core.refreshes == 0
    assert LINE.format("refused (not_offered: no such option)") in caplog.messages


async def test_a_value_the_card_cannot_show_is_not_replaced(unread: Setup) -> None:
    """Not read yet, or one that is not on the list: the row has no choice."""
    unread.robot.core_values = replace(CORE, smart_wash=0, wash_interval=2400)

    assert await change(unread, "cleaning_fluid", "3") == refused("not_offered")
    assert await change(unread, "smart_wash", "600") == refused("not_offered")
    assert unread.robot.requests == []


@pytest.mark.parametrize(
    ("setting", "option", "time"),
    [
        ("dry_status", "2", None),
        ("dry_status", "1", "07:05"),
        ("dry_time", "7200", "07:05"),
        ("smart_wash", "600", "07:05"),
    ],
)
async def test_a_time_goes_only_with_drying_at_a_set_time(
    dock: Setup,
    caplog: pytest.LogCaptureFixture,
    setting: str,
    option: str,
    time: str | None,
) -> None:
    assert await change(dock, setting, option, time) == refused("not_offered")

    # Known without the robot, which is not asked.
    assert dock.robot.requests == []
    why = "no time of day" if time is None else "a time of day"
    assert LINE.format(f"refused (not_offered: {why})") in caplog.messages


# Drying: the other half goes back as the robot has it now


@pytest.mark.parametrize("read_before", [True, False])
@pytest.mark.parametrize(
    ("setting", "option", "params"),
    [
        (
            "dry_time",
            "7200",
            {"on": {"dry_time": 7200}, "status": 2, "cron": "0 6 * * *"},
        ),
        (
            "dry_status",
            "0",
            {"on": {"dry_time": 14400}, "status": 0, "cron": "0 6 * * *"},
        ),
    ],
)
async def test_what_the_app_changed_meanwhile_goes_back_as_read(
    unread: Setup,
    read_before: bool,
    setting: str,
    option: str,
    params: dict[str, Any],
) -> None:
    if read_before:
        unread.manager.async_read_device_settings("dock")
        await unread.settle()
    unread.robot.device_answers["dryer"] = DryerSetting(2, 14400, "0 6 * * *")

    assert await last_params(unread, setting, option) == params
    assert len(unread.robot.sent) == 1
    # The one answer fills both rows.
    assert shown(unread, "dry_status") == str(params["status"])
    assert shown(unread, "dry_time") == str(params["on"]["dry_time"])


async def test_a_robot_without_a_schedule_gets_none(dock: Setup) -> None:
    dock.robot.device_answers["dryer"] = DryerSetting(1, 10800)

    assert await last_params(dock, "dry_time", "7200") == {
        "on": {"dry_time": 7200},
        "status": 1,
    }


@pytest.mark.parametrize(
    ("error", "name"),
    [
        (RobotTimeout("timed out"), "RobotTimeout"),
        (ValueError("no complete drying setting"), "ValueError"),
    ],
)
async def test_drying_that_is_not_read_is_not_written(
    dock: Setup, caplog: pytest.LogCaptureFixture, error: Exception, name: str
) -> None:
    dock.robot.errors["device"] = [error]

    assert await change(dock, "dry_time", "7200") == ControlResult("unavailable")
    await dock.settle()

    assert dock.robot.requests == ["device dryer"]
    assert row(dock, "dry_time").status == "unread"
    assert (
        LINE.format(f"unavailable (the read before it failed: {name})")
        in caplog.messages
    )


async def test_a_vacuum_lost_during_the_read_gets_nothing(dock: Setup) -> None:
    dock.robot.held = {"device"}
    dock.robot.gate = asyncio.Event()
    running = asyncio.ensure_future(change(dock, "dry_time", "7200"))
    for _ in range(10):
        await asyncio.sleep(0)
    assert dock.robot.requests == ["device dryer"]
    set_update_success(dock.core, False)
    dock.robot.gate.set()

    assert await running == ControlResult("unavailable")
    assert dock.robot.sent == []


async def test_a_schedule_the_card_cannot_show_is_never_overwritten(
    dock: Setup,
) -> None:
    dock.robot.device_answers["dryer"] = DryerSetting(1, 10800, COMPLEX)

    # The answer decides, not the plain schedule of the memory.
    assert await change(dock, "dry_status", "2", "07:05") == refused("not_offered")
    assert dock.robot.sent == []
    assert await last_params(dock, "dry_status", "0") == {
        "on": {"dry_time": 10800},
        "status": 0,
        "cron": COMPLEX,
    }


async def test_a_schedule_in_use_that_the_card_cannot_show_stays(dock: Setup) -> None:
    dock.robot.device_answers["dryer"] = DryerSetting(2, 10800, COMPLEX)

    assert await change(dock, "dry_status", "0") == refused("not_offered")
    assert dock.robot.sent == []


async def test_a_command_that_cannot_be_built_is_a_refusal(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # The websocket lets no such time through; it must not end in an error either.
    assert await change(dock, "dry_status", "2", "25:00") == refused("not_offered")
    assert dock.robot.sent == []
    assert LINE.format("refused (not_offered: not to be built)") in caplog.messages


# No answer, or an error


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (ControlTimeout("a control request timed out"), "timeout"),
        (ControlAnswerError("RoborockException"), "failed"),
    ],
)
@pytest.mark.parametrize(("setting", "option"), ONE_EACH)
async def test_a_change_that_did_not_go_through_is_not_shown_nor_repeated(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    dock: Setup,
    caplog: pytest.LogCaptureFixture,
    setting: str,
    option: str,
    error: Exception,
    code: str,
) -> None:
    before = shown(dock, setting)
    dock.robot.errors["control"] = [error]

    answer = await change(dock, setting, option)

    # One command, so never a part of it.
    assert answer == ControlResult(code)  # type: ignore[arg-type]
    assert shown(dock, setting) == before
    await dock.settle()
    await dock.poll(DOCKED)
    assert len(dock.robot.sent) == 1
    # Our own value is asked for again: the robot may have taken it.
    own = OWN_READS.get(setting)
    assert dock.robot.requests[-1:] == (
        [own] if own else [f"control {dock.robot.sent[0][0]}"]
    )
    assert dock.core.refreshes == 0
    if code == "timeout" and setting.startswith("dry"):
        late = f"{SEND_ONCE_SECONDS} s, given up before a second send"
        assert late in caplog.text


async def test_the_read_back_shows_what_the_robot_has(dock: Setup) -> None:
    # It did not take it after all.
    await last_params(dock, "cleaning_fluid", "3")
    assert shown(dock, "cleaning_fluid") == "3"

    await dock.settle()

    assert shown(dock, "cleaning_fluid") == "1"


async def test_a_read_back_that_fails_leaves_the_row_unread(dock: Setup) -> None:
    await last_params(dock, "cleaning_fluid", "3")
    dock.robot.errors["device"] = [RobotTimeout("timed out")]

    await dock.settle()

    assert row(dock, "cleaning_fluid") == DeviceRow("dock", "cleaning_fluid", "unread")


async def test_a_read_back_goes_within_ten_seconds_of_the_last_read(
    dock: Setup,
) -> None:
    """The limit is of the reads a client asks for (``dock`` just read them all)."""
    await last_params(dock, "wash_water_temperature", "0")
    await dock.settle()
    await last_params(dock, "wash_water_temperature", "1")
    await dock.settle()

    assert (
        dock.robot.requests
        == [
            "control set_wash_water_temperature",
            "device wash_water_temperature",
        ]
        * 2
    )


async def test_two_quick_changes_of_an_own_value_need_one_read_back(
    dock: Setup,
) -> None:
    first = asyncio.ensure_future(change(dock, "cleaning_fluid", "3"))
    second = asyncio.ensure_future(change(dock, "cleaning_fluid", "0"))
    assert [await first, await second] == [ControlResult("ok")] * 2
    await dock.settle()

    assert dock.robot.requests == [
        "control set_auto_delivery_cleaning_fluid",
        "control set_auto_delivery_cleaning_fluid",
        "device cleaning_fluid",
    ]


# A value of core's is shown until core has it


async def test_the_sent_value_stays_while_core_has_the_old_one(dock: Setup) -> None:
    await last_params(dock, "dust_collection_mode", "1")

    await core_shows(dock, seconds=DEVICE_HOLD_SECONDS - 1)

    assert shown(dock, "dust_collection_mode") == "1"
    # The robot never took it: the hold ends.
    await core_shows(dock, seconds=1)
    assert shown(dock, "dust_collection_mode") == "4"


async def test_without_a_core_update_what_is_shown_is_what_goes_back(
    dock: Setup,
) -> None:
    """The hold ends at a core update only, for the card and the next change alike."""
    await last_params(dock, "smart_wash", "600")
    dock.clock.now += DEVICE_HOLD_SECONDS + 5

    assert shown(dock, "smart_wash") == "600"
    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 600,
    }


@pytest.mark.parametrize("value", [1, 2])
async def test_another_value_of_core_ends_the_hold(dock: Setup, value: int) -> None:
    await last_params(dock, "dust_collection_mode", "1")
    await core_shows(dock, dust_mode=value)
    assert shown(dock, "dust_collection_mode") == str(value)

    # For good: the app may set the old one again.
    await core_shows(dock, dust_mode=4)

    assert shown(dock, "dust_collection_mode") == "4"


async def change_while_core_shows(
    setup: Setup, key: str, option: str, **values: int
) -> ControlResult:
    """Change a setting, with new values of core before the robot answers."""
    setup.robot.held = {"control"}
    setup.robot.gate = asyncio.Event()
    running = asyncio.ensure_future(change(setup, key, option))
    for _ in range(10):
        await asyncio.sleep(0)
    await core_shows(setup, **values)
    assert not running.done()
    setup.robot.gate.set()
    result = await running
    setup.robot.held = set()
    return result


async def test_what_core_showed_during_the_command_is_newer(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    result = await change_while_core_shows(
        dock, "dust_collection_mode", "1", dust_mode=2
    )
    assert result == ControlResult("ok")

    assert shown(dock, "dust_collection_mode") == "2"
    assert (
        f"Settings (dock) of {SHORT}: core showed a newer value (dust_collection_mode)"
        in caplog.messages
    )
    # For good: the app may set the old one again.
    await core_shows(dock, dust_mode=4)

    assert shown(dock, "dust_collection_mode") == "4"


@pytest.mark.parametrize(
    ("key", "chosen", "values"),
    [
        ("smart_wash", ("600", "900"), {"smart_wash": 0, "wash_interval": 600}),
        ("dust_collection_mode", ("1", "2"), {"dust_mode": 1}),
    ],
)
async def test_core_s_read_of_an_earlier_change_during_the_next_is_no_news(
    dock: Setup, key: str, chosen: tuple[str, str], values: dict[str, int]
) -> None:
    first, last = chosen
    await last_params(dock, key, first)

    result = await change_while_core_shows(dock, key, last, **values)

    assert result == ControlResult("ok")
    assert shown(dock, key) == last


@pytest.mark.parametrize("first", ["ok", "timeout"])
async def test_nor_does_it_end_the_unanswered_interval_after_it(
    dock: Setup, first: str
) -> None:
    timeout = ControlTimeout("a control request timed out")
    if first == "timeout":
        dock.robot.errors["control"] = [timeout]
    assert await change(dock, "smart_wash", "600") == ControlResult(first)
    dock.robot.errors["control"] = [timeout]

    result = await change_while_core_shows(
        dock, "smart_wash", "900", smart_wash=0, wash_interval=600
    )

    assert result == ControlResult("timeout")
    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 900,
    }


async def test_a_held_change_names_only_its_own_fields(dock: Setup) -> None:
    await last_params(dock, "dust_collection_mode", "1")

    await core_shows(dock, smart_wash=0, wash_interval=900)

    # What another row shows is core's, at once, and the change is still held.
    assert shown(dock, "smart_wash") == "900"
    assert shown(dock, "dust_collection_mode") == "1"


async def test_the_app_s_interval_shows_though_the_mode_was_changed_by_us(
    dock: Setup,
) -> None:
    """Both halves of the one setting are held together, or neither."""
    await core_shows(dock, smart_wash=0)
    await last_params(dock, "smart_wash", "room")

    await core_shows(dock, wash_interval=900)

    assert shown(dock, "smart_wash") == "900"


async def test_core_s_read_of_an_earlier_change_does_not_end_the_later_hold(
    dock: Setup,
) -> None:
    await last_params(dock, "smart_wash", "600")
    await last_params(dock, "smart_wash", "900")

    # Read back between the two.
    await core_shows(dock, smart_wash=0, wash_interval=600)

    assert shown(dock, "smart_wash") == "900"
    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 900,
    }


async def test_a_reload_forgets_what_is_held(dock: Setup) -> None:
    await last_params(dock, "dust_collection_mode", "1")

    await dock.reload()

    assert shown(dock, "dust_collection_mode") == "4"


# The interval after a change of it without an answer


async def test_wash_interval_after_a_timeout(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    dock.robot.errors["control"] = [ControlTimeout("a control request timed out")]
    assert await change(dock, "smart_wash", "600") == ControlResult("timeout")
    await dock.settle()
    assert shown(dock, "smart_wash") == "room"
    assert dock.robot.requests == ["control set_smart_wash_params"]
    assert (
        f"Settings (dock) of {SHORT}: smart_wash without an answer, its interval "
        "is kept for the next change" in caplog.messages
    )

    # Core still has its 1200, also after an update.
    await core_shows(dock)

    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 600,
    }
    await dock.settle()
    # Nothing was read for it.
    assert dock.robot.requests == ["control set_smart_wash_params"] * 2


@pytest.mark.parametrize(
    ("seconds", "values", "interval"),
    [
        (59, {}, 600),
        (60, {}, 1200),
        (1, {"wash_interval": 900}, 900),
        (1, {"smart_wash": 0}, 600),
    ],
)
async def test_the_unanswered_interval_counts_until_core_has_another_or_a_minute(
    dock: Setup, seconds: float, values: dict[str, int], interval: int
) -> None:
    dock.robot.errors["control"] = [ControlTimeout("a control request timed out")]
    await change(dock, "smart_wash", "600")

    await core_shows(dock, seconds=seconds, **values)

    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": interval,
    }


async def test_another_interval_of_core_ends_it_for_good(dock: Setup) -> None:
    dock.robot.errors["control"] = [ControlTimeout("a control request timed out")]
    await change(dock, "smart_wash", "600")
    await core_shows(dock, wash_interval=900)
    await core_shows(dock, wash_interval=1200)

    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 1200,
    }


async def test_an_interval_core_showed_during_the_command_ends_it_for_good(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    dock.robot.errors["control"] = [ControlTimeout("a control request timed out")]
    result = await change_while_core_shows(dock, "smart_wash", "600", wash_interval=900)
    assert result == ControlResult("timeout")
    assert (
        f"Settings (dock) of {SHORT}: core showed a newer value (smart_wash)"
        in caplog.messages
    )

    await core_shows(dock, wash_interval=1200)

    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 1200,
    }


async def test_a_minute_is_over_also_without_a_core_update(dock: Setup) -> None:
    dock.robot.errors["control"] = [ControlTimeout("a control request timed out")]
    await change(dock, "smart_wash", "600")
    dock.clock.now += 60

    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 1200,
    }


async def test_a_change_that_went_through_replaces_the_unanswered_interval(
    dock: Setup,
) -> None:
    dock.robot.errors["control"] = [ControlTimeout("a control request timed out")]
    await change(dock, "smart_wash", "600")
    await last_params(dock, "smart_wash", "900")

    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 900,
    }


async def test_the_unanswered_interval_outranks_the_one_held_before(
    dock: Setup,
) -> None:
    await last_params(dock, "smart_wash", "900")
    dock.robot.errors["control"] = [ControlTimeout("a control request timed out")]
    await change(dock, "smart_wash", "600")
    # Core's read of the change before it is no news either.
    await core_shows(dock, smart_wash=0, wash_interval=900)

    assert shown(dock, "smart_wash") == "900"
    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 600,
    }


async def test_a_refused_interval_is_not_kept(dock: Setup) -> None:
    dock.robot.errors["control"] = [ControlAnswerError("RoborockException")]
    assert await change(dock, "smart_wash", "600") == ControlResult("failed")

    assert await last_params(dock, "smart_wash", "room") == {
        "smart_wash": 1,
        "wash_interval": 1200,
    }


async def test_no_value_goes_into_the_log(
    dock: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.clear()
    await last_params(dock, "dry_status", "2", "07:05")
    await dock.settle()

    assert "07:05" not in caplog.text
    assert "10800" not in caplog.text
    assert "5 7 *" not in caplog.text


# On the simulated vacuum


class TestSimulated:
    """Over the real source, on a robot with the whole dock."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        return SimulatedVacuum().with_dock()

    async def test_only_a_request_changes_the_dock(
        self, hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
    ) -> None:
        vacuum = simulated.vacuum

        def writes() -> list[tuple[str, Any]]:
            return [item for item in vacuum.sent if item[0] in WRITES]

        vacuum.push()
        assert await hass.config_entries.async_reload(simulated.entry.entry_id)
        await hass.async_block_till_done()
        await simulated.coordinator.async_refresh()
        assert writes() == []

        [manager] = async_get_managers(hass)

        async def send(setting: str, option: str, **time: str) -> None:
            data = {"group": "dock", "setting": setting, "option": option, **time}
            answer = asyncio.ensure_future(
                async_control(manager, "set_device_setting", data)
            )
            for _tick in range(200):
                if answer.done():
                    break
                # The spacing of the controls.
                freezer.tick(timedelta(seconds=1))
                async_fire_time_changed(hass)
                for _ in range(10):
                    await asyncio.sleep(0)
            assert await answer == ControlResult("ok")

        await send("dry_status", "2", time="07:05")
        await send("dry_time", "7200")
        await send("smart_wash", "600")
        await send("smart_wash", "room")
        await send("dust_collection_switch", "1")

        assert writes() == [
            (
                "app_set_dryer_setting",
                {"on": {"dry_time": 10800}, "status": 2, "cron": "5 7 * * *"},
            ),
            (
                "app_set_dryer_setting",
                {"on": {"dry_time": 7200}, "status": 2, "cron": "5 7 * * *"},
            ),
            ("set_smart_wash_params", {"smart_wash": 0, "wash_interval": 600}),
            ("set_smart_wash_params", {"smart_wash": 1, "wash_interval": 600}),
            ("set_dust_collection_switch_status", {"status": 1}),
        ]
        await simulated.coordinator.async_refresh()
        rows = {r.key: r.value for r in manager.live.device_settings}
        assert (rows["smart_wash"], rows["dust_collection_switch"]) == ("room", "1")
        assert (rows["dry_status"], rows["dry_time"]) == ("2", "7200")
        check_received(vacuum)


# The carpets, which a clean holds back

NO_TASK = DOCKED | {"in_fresh_state": 1}
TASK_BY_CORE = NO_TASK | {"in_fresh_state": 0}
# A change of each row that is one command.
CARPET_CHANGES = [
    ("carpet_mode", "cross", "app_set_cross_carpet_cleaning_status"),
    ("carpet_first", "1", "app_set_priority_carpet_cleaning_status"),
    ("carpet_boost", "0", "set_carpet_mode"),
    ("carpet_deep_clean", "1", "app_set_carpet_deep_clean_status"),
    ("carpet_side_brush", "0", "app_set_robot_setting"),
    ("carpet_wires", "1", "app_set_robot_setting"),
]


@pytest.fixture
async def carpets(unread: Setup) -> Setup:
    """The robot on its dock without a task, its settings of the carpets read."""
    robot = unread.robot
    robot.facts = CARPETS
    robot.device_answers |= {
        "carpet_clean_mode": 3,
        "switch_status": 19,
        "carpet_boost": 1,
        "carpet_deep_clean": 0,
        "carpet_side_brush": 1,
        "carpet_wires": 0,
    }
    await unread.poll(NO_TASK)
    assert unread.manager.async_read_device_settings("carpet") == "ok"
    await unread.settle()
    robot.requests.clear()
    return unread


def blocks(setup: Setup) -> dict[str, set[str | None]]:
    """The reasons of the rows of each group."""
    found: dict[str, set[str | None]] = {}
    for r in setup.manager.live.device_settings:
        found.setdefault(r.group, set()).add(r.blocked)
    return found


@pytest.mark.parametrize(("setting", "option", "command"), CARPET_CHANGES)
async def test_a_carpet_row_is_not_changed_while_a_clean_runs(
    carpets: Setup,
    caplog: pytest.LogCaptureFixture,
    setting: str,
    option: str,
    command: str,
) -> None:
    await carpets.poll(TASK_BY_CORE)
    assert blocks(carpets) == {"dock": {None}, "carpet": {"task_running"}}
    # Its value and its choice are still told.
    assert row(carpets, setting).options != ()
    carpets.robot.requests.clear()

    assert await change(carpets, setting, option) == refused("task_running")
    await carpets.settle()

    # Known already: the robot is not even asked.
    assert carpets.robot.requests == []
    assert LINE.format("refused (task_running)") in caplog.messages


@pytest.mark.parametrize("state", ["charging", "washing_the_mop", "idle"])
@pytest.mark.parametrize(("setting", "option", "command"), CARPET_CHANGES)
async def test_a_carpet_row_is_changed_without_a_task(
    carpets: Setup, setting: str, option: str, command: str, state: str
) -> None:
    code = RoborockStateCode[state]
    await carpets.poll(NO_TASK | {"state": code})
    carpets.robot.own_status = RobotStatus(code, 0, 1, 19)
    assert blocks(carpets) == {"dock": {None}, "carpet": {None}}
    carpets.robot.requests.clear()

    assert await change(carpets, setting, option) == ControlResult("ok")

    # The robot's own status right before the one command, which goes once.
    assert carpets.robot.requests[:2] == ["status", f"control {command}"]
    assert [name for name, _ in carpets.robot.sent] == [command]
    assert carpets.robot.sent_once == [command]


@pytest.mark.parametrize("setting", ["carpet_mode", "carpet_wires"])
@pytest.mark.parametrize(
    "own",
    [
        RobotStatus(8, 0, 0, 19),
        RobotStatus(33, 0, 0, 19),
        RobotStatus(18, 0, 1, 19),
        RobotStatus(8, 3, None, 19),
        RobotStatus(8, None, None, 19),
    ],
    ids=["docked", "attaching", "cleaning", "open", "not told"],
)
async def test_a_clean_started_elsewhere_is_seen_by_the_read(
    carpets: Setup, caplog: pytest.LogCaptureFixture, setting: str, own: RobotStatus
) -> None:
    carpets.robot.own_status = own
    assert not carpets.manager.task_running

    for option in ("mop", "cross") if setting == "carpet_mode" else ("1",):
        carpets.robot.requests.clear()
        assert await change(carpets, setting, option) == refused("task_running")
        await carpets.settle()
        assert carpets.robot.requests == ["status"]

    line = LINE.format("refused (task_running: the robot's own status)")
    assert line in caplog.messages


@pytest.mark.parametrize("in_read", [False, True], ids=["for the slot", "for the read"])
async def test_a_change_that_waited_is_judged_again(
    carpets: Setup, in_read: bool
) -> None:
    ends = asyncio.Event()
    if in_read:
        carpets.robot.held = {"status"}
        carpets.robot.gate = ends
    else:
        running = asyncio.ensure_future(carpets.manager.async_control(ends.wait))
        await asyncio.sleep(0)
    waiting = asyncio.ensure_future(change(carpets, "carpet_wires", "1"))
    for _ in range(10):
        await asyncio.sleep(0)
    assert carpets.robot.requests == (["status"] if in_read else [])

    # The clean shows to core meanwhile, and the robot's answer is older than that.
    await carpets.poll(TASK_BY_CORE, settle=False)
    ends.set()
    if not in_read:
        await running

    assert await waiting == refused("task_running")
    await carpets.settle()
    assert carpets.robot.requests == (["status"] if in_read else [])


async def test_a_start_of_ours_blocks_at_once_and_a_dropped_one_frees(
    carpets: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    pushed: list[tuple[bool, dict[str, set[str | None]]]] = []
    carpets.manager.add_live_listener(
        lambda live, _events: pushed.append((live.active, blocks(carpets)))
    )
    held = {"dock": {None}, "carpet": {"task_running"}}
    free = {"dock": {None}, "carpet": {None}}

    carpets.manager.note_start()
    assert pushed == [(False, held)]
    assert await change(carpets, "carpet_wires", "1") == refused("task_running")
    assert LINE.format("refused (task_running)") in caplog.messages
    assert carpets.robot.sent == []

    # It prepares: a clean by our start alone. Then it is back on its dock.
    pushed.clear()
    carpets.core.poll(**NO_TASK | {"state": RoborockStateCode.attaching_the_mop})
    assert pushed[0] == (True, held)
    pushed.clear()
    carpets.core.poll(**NO_TASK)
    assert pushed[0] == (False, free)
    await carpets.settle()
    assert await change(carpets, "carpet_wires", "1") == ControlResult("ok")


async def test_a_start_that_never_begins_frees_with_its_time(carpets: Setup) -> None:
    carpets.manager.note_start()
    await carpets.poll(NO_TASK, seconds=START_WATCH_SECONDS - 1)
    assert blocks(carpets)["carpet"] == {"task_running"}

    await carpets.poll(NO_TASK, seconds=1)

    assert blocks(carpets)["carpet"] == {None}


@pytest.mark.parametrize("state", ["cleaning", "attaching_the_mop"])
async def test_a_start_the_robot_shows_already_blocks_too(
    carpets: Setup, state: str
) -> None:
    # Shown by core while the command went: the clean, or its preparation.
    await carpets.poll(NO_TASK | {"state": RoborockStateCode[state]})

    carpets.manager.note_start()

    assert carpets.manager.live.active
    assert blocks(carpets)["carpet"] == {"task_running"}


async def test_a_start_not_begun_at_once_blocks_all_the_same(
    carpets: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(_now: float) -> bool:
        raise ZeroDivisionError

    await carpets.poll(NO_TASK | {"state": RoborockStateCode.attaching_the_mop})
    monkeypatch.setattr(carpets.manager, "_follow_clean", broken)

    carpets.manager.note_start()

    assert blocks(carpets)["carpet"] == {"task_running"}


async def test_the_update_of_a_clean_pushes_the_blocks_with_it(carpets: Setup) -> None:
    # The read that a clean begins pushes its steps on its own: held back here.
    carpets.robot.held = {"live"}
    carpets.robot.gate = asyncio.Event()
    pushed: list[tuple[bool, set[str | None]]] = []
    carpets.manager.add_live_listener(
        lambda live, _events: pushed.append((live.active, blocks(carpets)["carpet"]))
    )
    # Seen from the state alone, so only the clean that is followed tells it.
    paused = NO_TASK | {"state": RoborockStateCode.paused}

    carpets.core.poll(**NO_TASK)
    assert pushed == []
    carpets.core.poll(**NO_TASK | {"state": RoborockStateCode.cleaning})
    assert pushed == [(True, {"task_running"})]
    carpets.core.poll(**paused)
    assert pushed[1:] == [(True, {"task_running"})]
    carpets.core.poll(**paused)
    assert len(pushed) == 2
    carpets.core.poll(**NO_TASK)
    assert pushed[2:] == [(False, {None})]
    carpets.core.poll(**NO_TASK)
    assert len(pushed) == 3


@pytest.mark.parametrize(
    "error", [RobotTimeout("a status request timed out"), ValueError("no whole status")]
)
async def test_without_the_robot_s_status_nothing_goes(
    carpets: Setup, caplog: pytest.LogCaptureFixture, error: Exception
) -> None:
    before = carpets.manager.live.device_settings
    carpets.robot.errors["status"] = [error]

    assert await change(carpets, "carpet_first", "1") == ControlResult("unavailable")
    await carpets.settle()

    # Asked once, and what was known stays known.
    assert carpets.robot.requests == ["status"]
    assert carpets.manager.live.device_settings == before
    name = type(error).__name__
    line = LINE.format(f"unavailable (the read before it failed: {name})")
    assert line in caplog.messages


async def test_a_carpet_change_without_an_answer_is_not_sent_again(
    carpets: Setup,
) -> None:
    carpets.robot.errors["control"] = [ControlTimeout("a control request timed out")]

    assert await change(carpets, "carpet_wires", "1") == ControlResult("timeout")
    await carpets.settle()

    assert carpets.robot.sent_once == ["app_set_robot_setting"]
    assert len(carpets.robot.sent) == 1


async def test_without_saved_maps_the_carpets_are_blocked(carpets: Setup) -> None:
    carpets.robot.facts = replace(CARPETS, saves_map=False)
    # Also during a clean: that reason comes first.
    for status in (NO_TASK, TASK_BY_CORE):
        await carpets.poll(status)
        assert blocks(carpets) == {"dock": {None}, "carpet": {"map_not_saved"}}
        carpets.robot.requests.clear()
        answer = await change(carpets, "carpet_wires", "1")
        assert answer == refused("map_not_saved")
        assert carpets.robot.requests == []

    carpets.robot.facts = replace(CARPETS, saves_map=None)
    await carpets.poll(NO_TASK)
    assert blocks(carpets)["carpet"] == {None}


async def test_the_order_of_the_refusals(carpets: Setup) -> None:
    async def answer(option: str = "1") -> ControlResult:
        return await change(carpets, "carpet_wires", option)

    # An option it does not have is known without a read.
    assert await answer("7") == refused("not_offered")
    await carpets.poll(TASK_BY_CORE)
    assert await answer("7") == refused("task_running")
    await carpets.poll(TASK_BY_CORE | {"state": RoborockStateCode.updating})
    assert await answer("7") == refused("robot_busy")
    carpets.robot.facts = replace(CARPETS, is_detect_wire_carpet_supported=False)
    assert await answer() == refused("not_offered")
    assert "status" not in carpets.robot.requests
    assert carpets.robot.sent == []


async def test_the_other_bits_are_those_of_the_status_just_read(
    carpets: Setup,
) -> None:
    # The app cleared a bit since the group was read.
    carpets.robot.own_status = RobotStatus(8, 0, 1, 1)

    assert await change(carpets, "carpet_first", "1") == ControlResult("ok")

    # Before the read-back.
    assert carpets.manager.known_device_values().switch_status == 9
    assert shown(carpets, "carpet_first") == "1"


async def test_what_the_status_shows_of_another_setting_counts(carpets: Setup) -> None:
    # The app let the robot only cross the carpets: carpets first is gone.
    carpets.robot.own_status = RobotStatus(8, 0, 1, 32)

    assert await change(carpets, "carpet_first", "1") == refused("not_offered")

    assert carpets.robot.requests == ["status"]
    assert shown(carpets, "carpet_mode") == "cross"


async def test_the_status_is_also_the_read_of_the_switches_that_waits(
    carpets: Setup,
) -> None:
    carpets.clock.now += DEVICE_FRESH_SECONDS
    carpets.robot.held = {"device"}
    carpets.robot.gate = gate = asyncio.Event()
    assert carpets.manager.async_read_device_settings("carpet") == "ok"
    for _ in range(10):
        await asyncio.sleep(0)
    assert carpets.robot.requests == ["device carpet_clean_mode"]
    waiting = asyncio.ensure_future(change(carpets, "carpet_wires", "1"))
    for _ in range(10):
        await asyncio.sleep(0)

    gate.set()
    assert await waiting == ControlResult("ok")
    await carpets.settle()

    assert carpets.robot.requests[1:3] == ["status", "control app_set_robot_setting"]
    assert "device switch_status" not in carpets.robot.requests
    assert carpets.manager._device_series == {}


async def test_a_robot_without_the_switches_keeps_none_of_them(carpets: Setup) -> None:
    carpets.robot.facts = replace(
        CARPETS,
        is_carpet_custom_clean_supported=False,
        is_setting_carpet_first_supported=False,
    )
    carpets.robot.own_status = RobotStatus(8, 0, 1, 3)

    assert await change(carpets, "carpet_wires", "1") == ControlResult("ok")

    assert carpets.manager.known_device_values().switch_status == 19
