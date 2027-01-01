"""The rows ``set_device_setting``: a setting of the vacuum or its dock changes.

What the robot gets for every option, compared with the app plugin; that drying
is read right before it is written and its other half goes back as read; when
nothing goes, for the carpets and some rows of the floors also while a clean runs;
and what the card shows until core or our own read has the value.
"""

from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import replace
from datetime import timedelta
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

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
    DND,
    DND_KEYS,
    DRYER,
    EMPTIES_ONLY,
    FLOOR_KEYS,
    FLOORS,
    NO_DOCK,
    QUIET,
    ROBOT,
    ROBOT_COMMANDS,
    ROBOT_KEYS,
    ROBOT_VALUES,
    SAROS_10R,
)
from tests.photo_robot import SHORT, Setup
from tests.sim.commands import WRITES, check_received
from tests.sim.core import Simulated
from tests.sim.vacuum import RobotError, SimulatedVacuum

PACKAGE = "custom_components.roborock_dashboard"
FIXTURES = Path(__file__).parents[1] / "fixtures" / "websocket"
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
DRY_TIME = ("dry_time", "7200")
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


def group_of(setting: str) -> str:
    if setting in FLOOR_KEYS:
        return "floor"
    if setting in ROBOT_KEYS + DND_KEYS:
        return "robot"
    return "carpet" if setting in CARPET_KEYS else "dock"


async def change(
    setup: Setup, setting: str, option: str, time: str | None = None
) -> ControlResult:
    data = {"group": group_of(setting), "setting": setting, "option": option}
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


async def core_shows(
    setup: Setup, seconds: float = 1, **values: int | str | None
) -> None:
    """A core update with these values of the vacuum or its dock."""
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
        ("dry_status", "1", "22:00-07:00"),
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


@pytest.mark.parametrize("answer", [None, 2, {"status": 1}])
@pytest.mark.parametrize(("setting", "option"), [("dry_status", "0"), DRY_TIME])
async def test_drying_is_built_only_from_the_read_of_its_own_request(  # noqa: PLR0913, PLR0917 - fixtures and a row of the table
    dock: Setup,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
    setting: str,
    option: str,
    answer: object,
) -> None:
    """Without an answer of its kind the one kept from an earlier read never goes."""
    read = AsyncMock(return_value=answer)
    monkeypatch.setattr(dock.manager, "async_read_device_setting", read)
    # The card shows the setting as an earlier read answered it.
    assert row(dock, setting).status == "ready"

    assert await change(dock, setting, option) == refused("not_offered")
    await dock.settle()

    read.assert_awaited_once_with("dryer")
    assert dock.robot.sent == []
    assert LINE.format("refused (not_offered: not read)") in caplog.messages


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


async def simulated_change(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    setting: str,
    option: str,
    **time: str,
) -> ControlResult:
    """The answer of a change on the simulated vacuum, its spacing passed."""
    [manager] = async_get_managers(hass)
    data = {
        "group": group_of(setting),
        "setting": setting,
        "option": option,
        **time,
    }
    answer = asyncio.ensure_future(async_control(manager, "set_device_setting", data))
    for _tick in range(200):
        if answer.done():
            break
        # The spacing of the controls.
        freezer.tick(timedelta(seconds=1))
        async_fire_time_changed(hass)
        for _ in range(10):
            await asyncio.sleep(0)
    return await answer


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
            answer = await simulated_change(hass, freezer, setting, option, **time)
            assert answer == ControlResult("ok")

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
SET_MODE = "set_carpet_clean_mode"
SET_CROSS = "app_set_cross_carpet_cleaning_status"
SIDE_BRUSH = "disable_sidebrush_lift_status"
WIRES = "nearbycarpet_detecting_wire_status"
# Every option of every row and exactly what the robot gets for it, in this order.
CARPET_COMMANDS: list[tuple[str, str, list[tuple[str, Any]]]] = [
    *(
        (
            "carpet_mode",
            option,
            [(SET_MODE, {"carpet_clean_mode": code}), (SET_CROSS, {"status": 0})],
        )
        for option, code in (("vacuum", 3), ("mop", 2), ("avoid", 0))
    ),
    ("carpet_mode", "cross", [(SET_CROSS, {"status": 1})]),
    *(
        (key, str(code), [(command, params(code))])
        for key, command, params in (
            (
                "carpet_first",
                "app_set_priority_carpet_cleaning_status",
                lambda code: {"status": code},
            ),
            ("carpet_boost", "set_carpet_mode", lambda code: [{"enable": code}]),
            (
                "carpet_deep_clean",
                "app_set_carpet_deep_clean_status",
                lambda code: {"status": code},
            ),
            (
                "carpet_side_brush",
                "app_set_robot_setting",
                lambda code: {"name": SIDE_BRUSH, "status": code},
            ),
            (
                "carpet_wires",
                "app_set_robot_setting",
                lambda code: {"name": WIRES, "status": code},
            ),
        )
        for code in (0, 1)
    ),
]
# What is read back after a change of each row, whatever became of it: another mode
# may turn the other rows off.
CARPET_READ_BACK = {
    "carpet_mode": [
        "device carpet_clean_mode",
        "device switch_status",
        "device carpet_side_brush",
        "device carpet_wires",
    ],
    "carpet_first": ["device switch_status"],
    "carpet_boost": ["device carpet_boost"],
    "carpet_deep_clean": ["device carpet_deep_clean"],
    "carpet_side_brush": ["device carpet_side_brush"],
    "carpet_wires": ["device carpet_wires"],
}
# Per row what the robot of the fixture does not have, of the modes one of a pair and
# the one that is a single command.
CARPET_NEWS = {
    ("carpet_mode", "avoid"),
    ("carpet_mode", "cross"),
    ("carpet_first", "1"),
    ("carpet_boost", "0"),
    ("carpet_deep_clean", "1"),
    ("carpet_side_brush", "0"),
    ("carpet_wires", "1"),
}
SILENCE = ControlTimeout("a control request timed out")
REFUSAL = ControlAnswerError("RoborockException")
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


# What goes to the robot for the carpets, and what is read back


@pytest.mark.parametrize(
    ("setting", "option", "commands"),
    CARPET_COMMANDS,
    ids=[f"{c[0]} {c[1]}" for c in CARPET_COMMANDS],
)
async def test_every_option_of_the_carpets_sends_its_commands(
    carpets: Setup, setting: str, option: str, commands: list[tuple[str, Any]]
) -> None:
    assert await change(carpets, setting, option) == ControlResult("ok")

    names = [name for name, _ in commands]
    assert carpets.robot.sent == commands
    assert carpets.robot.sent_once == names
    # Shown at once, before the read-back.
    assert shown(carpets, setting) == option
    await carpets.settle()
    # One read before, nothing between the commands, and each read-back once, also
    # of what the status told a moment ago.
    assert carpets.robot.requests == [
        "status",
        *(f"control {name}" for name in names),
        *CARPET_READ_BACK[setting],
    ]


def test_every_command_of_a_carpet_row_is_written_out() -> None:
    for (group, key), rule in control.DEVICE_RULES.items():
        if group == "carpet":
            written = [sent for row_, _, sent in CARPET_COMMANDS if row_ == key]
            assert {name for sent in written for name, _ in sent} == rule.sends


async def test_vacuum_only_has_another_code_elsewhere(carpets: Setup) -> None:
    carpets.robot.facts = replace(CARPETS, location="cn")

    assert await change(carpets, "carpet_mode", "vacuum") == ControlResult("ok")

    assert carpets.robot.sent == [
        (SET_MODE, {"carpet_clean_mode": 1}),
        (SET_CROSS, {"status": 0}),
    ]


async def test_only_what_the_robot_has_is_sent_and_read_back(carpets: Setup) -> None:
    carpets.robot.facts = replace(
        CARPETS,
        is_carpet_custom_clean_supported=False,
        is_setting_carpet_first_supported=False,
        is_side_brush_lift_carpet_supported=False,
    )

    assert await change(carpets, "carpet_mode", "avoid") == ControlResult("ok")
    await carpets.settle()

    assert carpets.robot.requests == [
        "status",
        f"control {SET_MODE}",
        "device carpet_clean_mode",
        "device carpet_wires",
    ]


@pytest.mark.parametrize(
    ("error", "why"), [(SILENCE, "timeout"), (REFUSAL, "failed")], ids=str
)
async def test_the_second_command_fails(
    carpets: Setup, caplog: pytest.LogCaptureFixture, error: Exception, why: str
) -> None:
    carpets.robot.errors["control"] = [None, error]
    # The robot took the mode, and still only crosses the carpets.
    carpets.robot.device_answers |= {"carpet_clean_mode": 0, "switch_status": 32}

    answer = await change(carpets, "carpet_mode", "avoid")

    commands = json.loads((FIXTURES / "commands.json").read_text())
    example = commands["answers"]["control"]["device_setting"]["partial"]
    assert answer.payload() == example
    assert LINE.format(f"partial (1 of 2 sent, then {why})") in caplog.messages
    # Nothing is noted: the row keeps what it had until the robot tells.
    assert shown(carpets, "carpet_mode") == "vacuum"
    await carpets.settle()
    assert carpets.robot.requests == [
        "status",
        f"control {SET_MODE}",
        f"control {SET_CROSS}",
        *CARPET_READ_BACK["carpet_mode"],
    ]
    assert carpets.robot.sent_once == [SET_MODE, SET_CROSS]
    assert shown(carpets, "carpet_mode") == "cross"


@pytest.mark.parametrize(
    ("setting", "option", "commands"),
    [c for c in CARPET_COMMANDS if (c[0], c[1]) in CARPET_NEWS],
    ids=lambda value: value if isinstance(value, str) else "",
)
@pytest.mark.parametrize(
    ("error", "code"), [(SILENCE, "timeout"), (REFUSAL, "failed")], ids=str
)
async def test_the_first_command_does_not_go_through(  # noqa: PLR0913, PLR0917 - a row of the table
    carpets: Setup,
    setting: str,
    option: str,
    commands: list[tuple[str, Any]],
    error: Exception,
    code: Any,
) -> None:
    before = shown(carpets, setting)
    assert before != option
    carpets.robot.errors["control"] = [error]

    assert await change(carpets, setting, option) == ControlResult(code)

    assert shown(carpets, setting) == before
    await carpets.settle()
    # A second command never goes; the robot tells what became of the first.
    assert carpets.robot.sent == commands[:1]
    assert carpets.robot.requests == [
        "status",
        f"control {commands[0][0]}",
        *CARPET_READ_BACK[setting],
    ]
    assert shown(carpets, setting) == before


async def test_both_commands_are_one_control(carpets: Setup) -> None:
    carpets.robot.held = {"control"}
    carpets.robot.gate = gate = asyncio.Event()
    first = asyncio.ensure_future(change(carpets, "carpet_mode", "avoid"))
    for _ in range(10):
        await asyncio.sleep(0)
    second = asyncio.ensure_future(change(carpets, "smart_wash", "600"))
    for _ in range(10):
        await asyncio.sleep(0)
    # A clean that shows now comes too late: the pair is not judged again between.
    await carpets.poll(TASK_BY_CORE, settle=False)
    assert carpets.robot.requests == ["status", f"control {SET_MODE}"]

    gate.set()

    assert await first == await second == ControlResult("ok")
    assert carpets.robot.requests[1:4] == [
        f"control {SET_MODE}",
        f"control {SET_CROSS}",
        "control set_smart_wash_params",
    ]


@pytest.mark.parametrize("key", [key for key in CARPET_KEYS if key != "carpet_mode"])
@pytest.mark.parametrize(
    "answers",
    [
        {"carpet_clean_mode": 2},
        {"carpet_clean_mode": 0},
        {"switch_status": 51},
        None,
    ],
    ids=["mop", "avoid", "cross", "not read"],
)
async def test_the_other_rows_go_only_while_the_robot_vacuums_carpets(
    carpets: Setup, key: str, answers: dict[str, int] | None
) -> None:
    if answers is None:
        del carpets.manager._device_answers["carpet_clean_mode"]
    else:
        carpets.manager._device_answers |= answers  # type: ignore[arg-type]

    assert await change(carpets, key, "1") == refused("not_offered")
    await carpets.settle()

    assert carpets.robot.requests == []


class TestSimulatedCarpets:
    """Over the real source, on a robot that turns settings off by itself."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        return SimulatedVacuum().with_settings()

    @pytest.fixture
    async def read(
        self, hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
    ) -> Simulated:
        [manager] = async_get_managers(hass)
        assert manager.async_read_device_settings("carpet") == "ok"
        await self.settled(hass)
        assert self.rows(hass) == {
            "carpet_mode": "vacuum",
            "carpet_first": "1",
            "carpet_boost": "1",
            "carpet_deep_clean": "0",
            "carpet_side_brush": "1",
            "carpet_wires": "1",
        }
        return simulated

    @staticmethod
    async def settled(hass: HomeAssistant) -> None:
        [manager] = async_get_managers(hass)
        async with asyncio.timeout(10):
            while (task := manager._device_read_task) is not None:
                await asyncio.wait({task})
        await hass.async_block_till_done()

    @staticmethod
    def rows(hass: HomeAssistant) -> dict[str, str | None]:
        [manager] = async_get_managers(hass)
        found = manager.live.device_settings
        return {r.key: r.value for r in found if r.group == "carpet"}

    async def test_avoid_turns_the_other_options_off(
        self, hass: HomeAssistant, read: Simulated, freezer: FrozenDateTimeFactory
    ) -> None:
        vacuum = read.vacuum
        status = ("get_prop", ["get_status"])
        reads = [
            ("get_carpet_clean_mode", []),
            status,
            ("app_get_robot_setting", {"name": SIDE_BRUSH}),
            ("app_get_robot_setting", {"name": WIRES}),
        ]
        for option, code in (("avoid", 0), ("vacuum", 3)):
            before = len(vacuum.sent)
            answer = await simulated_change(hass, freezer, "carpet_mode", option)
            assert answer == ControlResult("ok")
            await self.settled(hass)
            assert vacuum.sent[before:] == [
                status,
                (SET_MODE, {"carpet_clean_mode": code}),
                (SET_CROSS, {"status": 0}),
                *reads,
            ]
            if option == "avoid":
                assert self.rows(hass) == {"carpet_mode": "avoid"}

        # The robot did not turn them on again.
        assert self.rows(hass) == {
            "carpet_mode": "vacuum",
            "carpet_first": "0",
            "carpet_boost": "1",
            "carpet_deep_clean": "0",
            "carpet_side_brush": "0",
            "carpet_wires": "0",
        }
        check_received(vacuum)

    async def test_the_robot_refuses_one_row(
        self, hass: HomeAssistant, read: Simulated, freezer: FrozenDateTimeFactory
    ) -> None:
        # The app made it avoid carpets; we still show the mode of before.
        read.vacuum.custom_handlers[SET_MODE]({"carpet_clean_mode": 0})
        # Its status, read before the change, tells that carpets first is off.
        for setting in ("carpet_first", "carpet_side_brush"):
            answer = await simulated_change(hass, freezer, setting, "1")
            assert answer == ControlResult("failed")
            await self.settled(hass)
            assert self.rows(hass)[setting] == "0"
        check_received(read.vacuum)

    async def test_nothing_is_sent_during_a_clean_core_does_not_know(
        self, hass: HomeAssistant, read: Simulated, freezer: FrozenDateTimeFactory
    ) -> None:
        read.vacuum.clean_task = RoborockInCleaning.segment_clean_not_complete
        before = len(read.vacuum.sent)

        answer = await simulated_change(hass, freezer, "carpet_mode", "avoid")

        assert answer == refused("task_running")
        assert read.vacuum.sent[before:] == [("get_prop", ["get_status"])]


@pytest.mark.parametrize(
    ("task", "state", "fresh"),
    [
        (None, RoborockStateCode.charging, 1),
        (None, RoborockStateCode.cleaning, 0),
        (
            RoborockInCleaning.segment_clean_not_complete,
            RoborockStateCode.washing_the_mop_2,
            0,
        ),
        # Its rooms are done, the task ends on the dock.
        (RoborockInCleaning.complete, RoborockStateCode.returning_home, 0),
    ],
)
def test_the_simulated_vacuum_tells_that_a_task_runs(
    task: RoborockInCleaning | None, state: RoborockStateCode, fresh: int
) -> None:
    vacuum = SimulatedVacuum()
    vacuum.clean_task = task
    vacuum.status.state = state
    assert vacuum.get_status_dict()["in_fresh_state"] == fresh


# The floors: five rows go at any time, four not while a clean runs

CLEAN_DIRECTION = "clean_direction_status"
REMOVE_MOP = "enable_remove_mop_status"
# Every option of every row and the one command the robot gets for it.
FLOOR_COMMANDS: list[tuple[str, str, str, dict[str, Any]]] = [
    (key, str(code), command, {**extra, "status": code})
    for key, codes, command, extra in (
        (
            "clean_direction",
            (0, 1, 2),
            "app_set_robot_setting",
            {"name": CLEAN_DIRECTION},
        ),
        ("remove_mop", (0, 1), "app_set_robot_setting", {"name": REMOVE_MOP}),
        ("side_brush_reach", (0, 1), "set_right_brush_stretch_status", {}),
        ("mop_reach", (0, 1), "set_stretch_tag_status", {}),
        ("gap_clean", (0, 1), "set_gap_deep_clean_status", {}),
        ("mop_again", (0, 1), "app_set_dirty_replenish_clean_status", {}),
        ("heavy_dirt", (0, 1), "set_dirty_object_detect_status", {}),
        ("pet_things", (0, 1), "set_pet_supplies_deep_clean_status", {}),
        ("collision", (0, 1, 2), "set_collision_avoid_status", {}),
    )
    for code in codes
]
FLOOR_IDS = [f"{c[0]} {c[1]}" for c in FLOOR_COMMANDS]
HELD_BACK = {"gap_clean", "mop_again", "heavy_dirt", "pet_things"}
# What the robot of the fixture has.
FLOOR_HAS = {
    "clean_direction": "2",
    "remove_mop": "1",
    "side_brush_reach": "1",
    "mop_reach": "0",
    "gap_clean": "0",
    "mop_again": "1",
    "heavy_dirt": "1",
    "pet_things": "0",
    "collision": "1",
}
# One change of each row to what it does not have.
FLOOR_NEWS = [
    (key, option, command)
    for key, option, command, _ in FLOOR_COMMANDS
    if option == ("0" if FLOOR_HAS[key] != "0" else "1")
]


def floor_read(setting: str) -> list[str]:
    """Our own read of a row; of the collisions core has the value."""
    if setting == "collision":
        return []
    return [f"device {'switch_status' if setting == 'mop_again' else setting}"]


@pytest.fixture
async def floors(unread: Setup) -> Setup:
    """The robot on its dock without a task, its carpets and floors read."""
    robot = unread.robot
    robot.facts = FLOORS
    robot.core_values = replace(CORE, collision=1)
    robot.device_answers |= {
        "carpet_clean_mode": 3,
        "switch_status": 19,
        "carpet_boost": 1,
        "carpet_deep_clean": 0,
        "carpet_side_brush": 1,
        "carpet_wires": 0,
        "clean_direction": 2,
        "remove_mop": 1,
        "side_brush_reach": 1,
        "mop_reach": 0,
        "gap_clean": 0,
        "heavy_dirt": 1,
        "pet_things": 0,
    }
    await unread.poll(NO_TASK)
    for group in ("carpet", "floor"):
        assert unread.manager.async_read_device_settings(group) == "ok"  # type: ignore[arg-type]
    await unread.settle()
    robot.requests.clear()
    return unread


def floor_blocks(setup: Setup) -> dict[str, str | None]:
    rows = setup.manager.live.device_settings
    return {r.key: r.blocked for r in rows if r.group == "floor"}


@pytest.mark.parametrize(
    ("setting", "option", "command", "params"), FLOOR_COMMANDS, ids=FLOOR_IDS
)
async def test_every_option_of_the_floors_sends_its_command(
    floors: Setup, setting: str, option: str, command: str, params: dict[str, Any]
) -> None:
    assert shown(floors, setting) == FLOOR_HAS[setting]

    assert await change(floors, setting, option) == ControlResult("ok")

    assert floors.robot.sent == [(command, params)]
    held = setting in HELD_BACK
    # A late second send could fall into a clean; the others may go again, as the
    # plain settings of the dock.
    assert floors.robot.sent_once == ([command] if held else [])
    assert shown(floors, setting) == option
    await floors.settle()
    assert floors.robot.requests == [
        *(["status"] if held else []),
        f"control {command}",
        *floor_read(setting),
    ]
    # Core is asked only for what it has.
    assert floors.core.refreshes == (1 if setting == "collision" else 0)


def test_the_floor_commands_are_written_out() -> None:
    for (group, key), rule in control.DEVICE_RULES.items():
        if group == "floor":
            assert {c[2] for c in FLOOR_COMMANDS if c[0] == key} == rule.sends
            assert (rule.before is not None) is (key in HELD_BACK)
    assert [key for key, _, _ in FLOOR_NEWS] == FLOOR_KEYS


@pytest.mark.parametrize("by", ["core", "the robot"])
@pytest.mark.parametrize(("setting", "option", "command"), FLOOR_NEWS)
async def test_only_four_floor_rows_wait_for_the_end_of_a_clean(  # noqa: PLR0913, PLR0917 - a row of the table
    floors: Setup,
    caplog: pytest.LogCaptureFixture,
    setting: str,
    option: str,
    command: str,
    by: str,
) -> None:
    floors.robot.own_status = RobotStatus(18, 3, 0, 19)
    if by == "core":
        await floors.poll(TASK_BY_CORE)
    known = "task_running" if by == "core" else None
    assert floor_blocks(floors) == {
        key: known if key in HELD_BACK else None for key in FLOOR_KEYS
    }
    floors.robot.requests.clear()

    answer = await change(floors, setting, option)

    if setting not in HELD_BACK:
        assert answer == ControlResult("ok")
        # Without a question whether it cleans.
        assert floors.robot.requests[0] == f"control {command}"
        return
    commands = json.loads((FIXTURES / "commands.json").read_text())
    example = commands["answers"]["control"]["device_setting"]["task_running"]
    assert answer.payload() == example
    assert floors.robot.requests == ([] if by == "core" else ["status"])
    why = "" if by == "core" else ": the robot's own status"
    assert LINE.format(f"refused (task_running{why})") in caplog.messages


@pytest.mark.parametrize("status", [NO_TASK, TASK_BY_CORE], ids=["free", "in a clean"])
async def test_without_obstacle_recognition_the_collisions_are_blocked(
    floors: Setup, caplog: pytest.LogCaptureFixture, status: dict[str, Any]
) -> None:
    floors.robot.facts = replace(FLOORS, recognizes_obstacles=False)
    await floors.poll(status)
    blocked = floor_blocks(floors)
    assert blocked["collision"] == "recognition_off"
    assert "recognition_off" not in [blocked[key] for key in FLOOR_KEYS[:-1]]
    # Its value and its choice are still told.
    assert shown(floors, "collision") == "1"
    assert row(floors, "collision").options == ("0", "1", "2")
    floors.robot.requests.clear()

    answer = await change(floors, "collision", "2")
    await floors.settle()

    commands = json.loads((FIXTURES / "commands.json").read_text())
    example = commands["answers"]["control"]["device_setting"]["recognition_off"]
    assert answer.payload() == example

    assert floors.robot.requests == []
    assert floors.core.refreshes == 0
    assert LINE.format("refused (recognition_off)") in caplog.messages


@pytest.mark.parametrize("told", [True, None], ids=["on", "not told"])
async def test_with_recognition_or_no_word_of_it_the_collisions_change(
    floors: Setup, told: bool | None
) -> None:
    floors.robot.facts = replace(FLOORS, recognizes_obstacles=told)
    await floors.poll(NO_TASK)
    assert floor_blocks(floors)["collision"] is None

    assert await change(floors, "collision", "2") == ControlResult("ok")


async def test_floors_do_not_need_a_saved_map(floors: Setup) -> None:
    floors.robot.facts = replace(FLOORS, saves_map=False)
    await floors.poll(NO_TASK)
    assert set(floor_blocks(floors).values()) == {None}
    assert await change(floors, "gap_clean", "1") == ControlResult("ok")


@pytest.mark.parametrize("state", ["updating", "device_offline"])
@pytest.mark.parametrize(("setting", "option", "command"), FLOOR_NEWS)
async def test_a_robot_that_cannot_take_a_floor_setting_gets_nothing(
    floors: Setup, setting: str, option: str, command: str, state: str
) -> None:
    await floors.poll(NO_TASK | {"state": RoborockStateCode[state]})
    floors.robot.requests.clear()
    assert await change(floors, setting, option) == refused("robot_busy")
    assert floors.robot.requests == []


@pytest.mark.parametrize("setting", FLOOR_KEYS)
async def test_a_floor_row_or_option_the_robot_lacks_is_not_offered(
    floors: Setup, setting: str
) -> None:
    assert await change(floors, setting, "3") == refused("not_offered")
    floors.robot.facts = CARPETS
    assert await change(floors, setting, "1") == refused("not_offered")
    assert floors.robot.requests == []


async def test_two_gears_with_a_stored_zero_have_no_choice(floors: Setup) -> None:
    floors.robot.facts = replace(FLOORS, is_two_gears_no_collision_supported=True)
    floors.robot.core_values = replace(CORE, collision=0)
    await floors.poll(NO_TASK)
    assert row(floors, "collision") == DeviceRow("floor", "collision", "ready", "0")
    for option in ("0", "1"):
        assert await change(floors, "collision", option) == refused("not_offered")

    floors.robot.core_values = replace(CORE, collision=1)
    await floors.poll(NO_TASK)
    assert row(floors, "collision").options == ("1", "2")
    assert await change(floors, "collision", "0") == refused("not_offered")
    assert floors.robot.sent == []


@pytest.mark.parametrize(
    ("error", "code"), [(SILENCE, "timeout"), (REFUSAL, "failed")], ids=str
)
@pytest.mark.parametrize(("setting", "option", "command"), FLOOR_NEWS)
async def test_a_floor_change_that_did_not_go_through(  # noqa: PLR0913, PLR0917 - a row of the table
    floors: Setup, setting: str, option: str, command: str, error: Exception, code: Any
) -> None:
    before = shown(floors, setting)
    assert before != option
    floors.robot.errors["control"] = [error]

    assert await change(floors, setting, option) == ControlResult(code)

    assert shown(floors, setting) == before
    await floors.settle()
    # The robot tells of our own reads what became of it; core's next poll of its.
    assert floors.robot.requests == [
        *(["status"] if setting in HELD_BACK else []),
        f"control {command}",
        *floor_read(setting),
    ]
    assert floors.core.refreshes == 0


async def test_the_collisions_are_held_until_core_has_them(floors: Setup) -> None:
    assert await change(floors, "collision", "2") == ControlResult("ok")

    # Core's poll of before the change, then its own of it.
    await floors.poll(NO_TASK, seconds=DEVICE_HOLD_SECONDS - 1)
    assert shown(floors, "collision") == "2"
    floors.robot.core_values = replace(CORE, collision=0)
    await floors.poll(NO_TASK, seconds=0)
    assert shown(floors, "collision") == "0"

    # The robot that never took it: the hold ends.
    assert await change(floors, "collision", "1") == ControlResult("ok")
    await floors.poll(NO_TASK, seconds=DEVICE_HOLD_SECONDS)
    assert shown(floors, "collision") == "0"


async def test_a_bit_changed_in_one_group_keeps_the_other_group(floors: Setup) -> None:
    def switches() -> int | None:
        return floors.manager.known_device_values().switch_status

    assert await change(floors, "mop_again", "0") == ControlResult("ok")
    assert switches() == 3
    assert (shown(floors, "mop_again"), shown(floors, "carpet_first")) == ("0", "0")

    # The other way, from what the robot tells right before.
    floors.robot.own_status = RobotStatus(8, 0, 1, 19)
    assert await change(floors, "carpet_first", "1") == ControlResult("ok")
    assert switches() == 27
    assert (shown(floors, "mop_again"), shown(floors, "carpet_first")) == ("1", "1")

    # Only crossing the carpets keeps it too.
    floors.robot.own_status = RobotStatus(8, 0, 1, 27)
    assert await change(floors, "carpet_mode", "cross") == ControlResult("ok")
    assert switches() == 59
    assert shown(floors, "mop_again") == "1"


@pytest.mark.parametrize(
    ("asked", "first", "changed", "option", "before", "after", "kept"),
    [
        ("floor", "clean_direction", "carpet_first", "1", 19, 27, "mop_again"),
        ("carpet", "carpet_clean_mode", "mop_again", "0", 27, 11, "carpet_first"),
    ],
)
async def test_a_change_in_one_group_while_the_other_waits_for_the_switches(  # noqa: PLR0913, PLR0917 - a row of the table
    floors: Setup,
    asked: Any,
    first: str,
    changed: str,
    option: str,
    before: int,
    after: int,
    kept: str,
) -> None:
    floors.clock.now += DEVICE_FRESH_SECONDS
    floors.robot.own_status = RobotStatus(8, 0, 1, before)
    floors.robot.device_answers["switch_status"] = after
    floors.robot.held = {"device"}
    floors.robot.gate = gate = asyncio.Event()
    assert floors.manager.async_read_device_settings(asked) == "ok"
    for _ in range(10):
        await asyncio.sleep(0)
    assert floors.robot.requests == [f"device {first}"]
    assert "switch_status" in floors.manager._device_series[asked]
    waiting = asyncio.ensure_future(change(floors, changed, option))
    for _ in range(10):
        await asyncio.sleep(0)

    gate.set()
    assert await waiting == ControlResult("ok")

    # The status before the change was the read that the other group waited for.
    assert "switch_status" not in floors.manager._device_series[asked]
    assert floors.manager.known_device_values().switch_status == after
    await floors.settle()
    assert floors.robot.requests[1] == "status"
    # Once, as the read-back.
    assert floors.robot.requests.count("device switch_status") == 1
    assert (shown(floors, changed), shown(floors, kept)) == (option, "1")
    assert floors.manager._device_series == {}


class TestSimulatedFloors:
    """Over the real source and core's own refresh."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        return SimulatedVacuum().with_settings()

    async def test_every_floor_row_is_read_and_changed(
        self, hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
    ) -> None:
        vacuum = simulated.vacuum
        [manager] = async_get_managers(hass)

        def rows() -> dict[str, str | None]:
            found = manager.live.device_settings
            return {r.key: r.value for r in found if r.group == "floor"}

        assert manager.async_read_device_settings("floor") == "ok"
        await TestSimulatedCarpets.settled(hass)
        assert rows() == {
            "clean_direction": "2",
            "remove_mop": "1",
            "side_brush_reach": "1",
            "mop_reach": "1",
            "gap_clean": "0",
            "mop_again": "1",
            "heavy_dirt": "1",
            "pet_things": "0",
            "collision": "1",
        }

        wanted = {key: "0" if value != "0" else "1" for key, value in rows().items()}
        for setting, option in wanted.items():
            before = len(vacuum.sent)
            answer = await simulated_change(hass, freezer, setting, option)
            assert answer == ControlResult("ok"), setting
            await TestSimulatedCarpets.settled(hass)
            [(_, _, command, params)] = [
                c for c in FLOOR_COMMANDS if c[:2] == (setting, option)
            ]
            assert (command, params) in vacuum.sent[before:]
        await simulated.coordinator.async_refresh()
        # As the robot answers it, also the one that core polls.
        assert rows() == wanted
        assert vacuum.status.collision_avoid_status == 0
        assert vacuum.switch_status == 8
        check_received(vacuum)

    async def test_the_camera_status_of_core_blocks_the_collisions(
        self, hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
    ) -> None:
        simulated.vacuum.status.camera_status = 1 << 10
        await simulated.coordinator.async_refresh()

        answer = await simulated_change(hass, freezer, "collision", "2")

        assert answer == refused("recognition_off")
        check_received(simulated.vacuum)
        assert not [m for m, _ in simulated.vacuum.sent if m in WRITES]


# The robot's own settings: none waits for the end of a clean or for a read

ROBOT_IDS = [f"{c[0]} {c[1]}" for c in ROBOT_COMMANDS]
ROBOT_READS = {"voice_assistant", "assistant_light", "button_light", "offline_map"}
NIGHT = "22:00-07:00"
# Do not disturb, on a robot that has it as in ``QUIET``.
QUIET_ACTIONS = dict(QUIET.actions)
DND_COMMANDS: list[tuple[str, str, str | None, str, object]] = [
    ("dnd", "0", None, "close_dnd_timer", []),
    ("dnd", "1", "23:30-06:05", "set_dnd_timer", [23, 30, 6, 5]),
    *(
        (
            f"dnd_{key}",
            str(code),
            None,
            "set_dnd_timer_actions",
            QUIET_ACTIONS | {key: code},
        )
        for key in ("vol", "led", "dust", "dry", "resume")
        for code in (0, 1)
    ),
]
# One change of each row to what it does not have, with its time.
ROBOT_NEWS = [
    ("volume", "35", None),
    ("voice_assistant", "0", None),
    ("assistant_light", "1", None),
    ("child_lock", "0", None),
    ("button_light", "1", None),
    ("status_light", "0", None),
    ("off_peak", "1", NIGHT),
    ("offline_map", "0", None),
]


@pytest.fixture
async def own(unread: Setup) -> Setup:
    """The robot with every setting of its own, all of them read."""
    robot = unread.robot
    robot.facts = ROBOT
    robot.core_values = replace(
        CORE, volume=50, child_lock=1, status_light=1, off_peak=0
    )
    robot.device_answers |= {
        "voice_assistant": 1,
        "assistant_light": 0,
        "button_light": 0,
        "offline_map": 1,
    }
    await unread.poll(NO_TASK)
    assert unread.manager.async_read_device_settings("robot") == "ok"
    await unread.settle()
    robot.requests.clear()
    return unread


def own_values(setup: Setup) -> dict[str, str | None]:
    rows = setup.manager.live.device_settings
    return {r.key: r.value for r in rows if r.group == "robot"}


@pytest.mark.parametrize(
    ("setting", "option", "time", "command", "params"), ROBOT_COMMANDS, ids=ROBOT_IDS
)
async def test_every_option_of_the_robot_sends_its_command(  # noqa: PLR0913, PLR0917 - a row of the table
    own: Setup,
    setting: str,
    option: str,
    time: str | None,
    command: str,
    params: object,
) -> None:
    assert own_values(own) == {s: str(getattr(ROBOT_VALUES, s)) for s in ROBOT_KEYS}

    assert await change(own, setting, option, time) == ControlResult("ok")

    assert own.robot.sent == [(command, params)]
    # Each carries the whole value, so a second send over the cloud changes nothing.
    assert own.robot.sent_once == []
    assert (row(own, setting).value, row(own, setting).time) == (option, time)
    await own.settle()
    # Nothing is asked before the command, and one read-back goes after it.
    read = setting in ROBOT_READS
    assert own.robot.requests == [
        f"control {command}",
        *([f"device {setting}"] if read else []),
    ]
    assert own.core.refreshes == (0 if read else 1)


def test_the_robot_s_commands_are_written_out() -> None:
    for (group, key), rule in control.DEVICE_RULES.items():
        if group == "robot":
            tried = ROBOT_COMMANDS + DND_COMMANDS
            assert {c[3] for c in tried if c[0] == key} == rule.sends
            one_of_many = key in DND_KEYS[1:]
            assert (rule.before is not None, rule.once) == (one_of_many,) * 2
    assert [key for key, _, _ in ROBOT_NEWS] == ROBOT_KEYS


@pytest.mark.parametrize(("setting", "option", "time"), ROBOT_NEWS)
async def test_the_robot_s_settings_change_during_a_clean(
    own: Setup, setting: str, option: str, time: str | None
) -> None:
    await own.poll(TASK_BY_CORE)
    assert row(own, setting).blocked is None

    assert await change(own, setting, option, time) == ControlResult("ok")

    assert len(own.robot.sent) == 1


@pytest.mark.parametrize(("setting", "option", "time"), ROBOT_NEWS)
@pytest.mark.parametrize("state", [None, "updating", "device_offline"])
async def test_a_robot_that_cannot_take_its_own_setting_gets_nothing(
    own: Setup, state: str | None, setting: str, option: str, time: str | None
) -> None:
    await own.poll(
        NO_TASK | {"state": None if state is None else RoborockStateCode[state]}
    )
    own.robot.requests.clear()

    assert await change(own, setting, option, time) == refused("robot_busy")
    await own.settle()

    assert own.robot.requests == []


@pytest.mark.parametrize(("setting", "option", "time"), ROBOT_NEWS)
async def test_a_robot_without_its_own_row_gets_nothing(
    own: Setup, setting: str, option: str, time: str | None
) -> None:
    own.robot.facts = SAROS_10R
    own.robot.core_values = CORE

    assert await change(own, setting, option, time) == refused("not_offered")

    assert own.robot.requests == []


@pytest.mark.parametrize("option", ["5", "105", "33", "0", "050", "loud"])
async def test_a_volume_that_is_no_step_is_not_sent(own: Setup, option: str) -> None:
    assert await change(own, "volume", option) == refused("not_offered")
    assert own.robot.requests == []


async def test_a_volume_of_core_that_is_no_step_can_be_changed(own: Setup) -> None:
    await core_shows(own, volume=33)
    assert row(own, "volume").value == "33"
    assert "35" in row(own, "volume").options

    assert await last_params(own, "volume", "35") == [35]


@pytest.mark.parametrize(
    ("setting", "option", "time", "why"),
    [
        ("off_peak", "1", None, "no time of day"),
        ("off_peak", "0", NIGHT, "a time of day"),
        ("volume", "35", NIGHT, "a time of day"),
        ("off_peak", "1", "22:00", "the other form of time"),
        ("dry_status", "2", NIGHT, "the other form of time"),
        ("dry_status", "2", "00:00-00:00", "the other form of time"),
        # Too short, and equal ends.
        ("off_peak", "1", "22:00-03:59", "not to be built"),
        ("off_peak", "1", "00:00-00:00", "not to be built"),
    ],
)
async def test_a_time_that_does_not_fit_the_row_sends_nothing(  # noqa: PLR0913, PLR0917 - a row of the table
    own: Setup,
    caplog: pytest.LogCaptureFixture,
    setting: str,
    option: str,
    time: str | None,
    why: str,
) -> None:
    assert own.manager.async_read_device_settings("dock") == "ok"
    await own.settle()
    own.robot.requests.clear()

    assert await change(own, setting, option, time) == refused("not_offered")

    # Known without the robot: the drying is not read for it either.
    assert own.robot.requests == []
    assert LINE.format(f"refused (not_offered: {why})") in caplog.messages


async def test_a_new_period_stays_until_core_has_it(own: Setup) -> None:
    await core_shows(own, off_peak=1, off_peak_time=NIGHT)
    assert row(own, "off_peak").time == NIGHT

    assert await last_params(own, "off_peak", "1", "21:30-06:00") == [21, 30, 6, 0]

    # Core's poll of before the change.
    await core_shows(own)
    assert row(own, "off_peak").time == "21:30-06:00"
    # Its own of the change ends the hold: then the app's hours show at once.
    await core_shows(own, off_peak_time="21:30-06:00")
    await core_shows(own, off_peak_time=NIGHT)
    assert row(own, "off_peak").time == NIGHT


async def test_after_off_new_hours_of_core_are_news(own: Setup) -> None:
    """On with the hours from before is core's old value; with others it is not."""
    await core_shows(own, off_peak=1, off_peak_time=NIGHT)
    assert await change(own, "off_peak", "0") == ControlResult("ok")
    await core_shows(own)
    assert row(own, "off_peak").value == "0"

    await core_shows(own, off_peak_time="20:00-05:00")

    found = row(own, "off_peak")
    assert (found.value, found.time) == ("1", "20:00-05:00")


async def test_off_and_on_again_with_other_hours(own: Setup) -> None:
    """Each change on top of one that core has not shown yet, and core comes later."""
    await core_shows(own, off_peak=1, off_peak_time=NIGHT)

    def shows() -> tuple[str | None, str | None]:
        found = row(own, "off_peak")
        return found.value, found.time

    assert await change(own, "off_peak", "0") == ControlResult("ok")
    assert shows() == ("0", None)
    await core_shows(own)
    assert shows() == ("0", None)
    assert await change(own, "off_peak", "1", "21:00-06:00") == ControlResult("ok")
    assert shows() == ("1", "21:00-06:00")

    # The hours of before, then the time in between, when it was off.
    await core_shows(own)
    assert shows() == ("1", "21:00-06:00")
    await core_shows(own, off_peak=0, off_peak_time=None)
    assert shows() == ("1", "21:00-06:00")
    # Hours nobody sent from here are news.
    await core_shows(own, off_peak=1, off_peak_time="20:00-05:00")
    assert shows() == ("1", "20:00-05:00")


@pytest.mark.parametrize(
    ("error", "outcome"),
    [(ControlTimeout("timed out"), "timeout"), (ControlAnswerError("x"), "failed")],
)
@pytest.mark.parametrize(("setting", "option", "time"), ROBOT_NEWS)
async def test_a_setting_of_the_robot_that_did_not_go_through(  # noqa: PLR0913, PLR0917 - a row of the table
    own: Setup,
    setting: str,
    option: str,
    time: str | None,
    error: Exception,
    outcome: str,
) -> None:
    before = own_values(own)
    own.robot.errors["control"] = [error]

    answer = await change(own, setting, option, time)
    await own.settle()

    assert answer.payload()["code"] == outcome
    assert own_values(own) == before
    # Not sent again; only our own reads tell what the robot has now.
    assert len(own.robot.sent) == 1
    reads = [r for r in own.robot.requests if r.startswith("device")]
    assert reads == ([f"device {setting}"] if setting in ROBOT_READS else [])


@pytest.mark.parametrize("known", [1, 0, None])
async def test_the_voice_assistant_is_never_turned_on(
    own: Setup, caplog: pytest.LogCaptureFixture, known: int | None
) -> None:
    """Refused before any read or send, whatever is known of it."""
    if known is None:
        own.robot.errors["device"] = [RobotTimeout("timed out")]
    else:
        own.robot.device_answers["voice_assistant"] = known
    own.manager.request_device_reads(["voice_assistant"])
    await own.settle()
    own.robot.requests.clear()
    found = row(own, "voice_assistant")
    shown_now = None if known is None else str(known)
    assert (found.value, found.blocked) == (
        shown_now,
        "app_only" if known == 0 else None,
    )

    answer = await change(own, "voice_assistant", "1")
    await own.settle()

    commands = json.loads((FIXTURES / "commands.json").read_text())
    example = commands["answers"]["control"]["device_setting"]["app_only"]
    assert answer.payload() == example
    assert own.robot.requests == []
    assert LINE.format("refused (app_only)") in caplog.messages


async def test_the_voice_assistant_turned_off_here_and_on_in_the_app(
    own: Setup,
) -> None:
    def shows() -> tuple[str | None, str | None]:
        found = row(own, "voice_assistant")
        return found.value, found.blocked

    assert shows() == ("1", None)
    own.robot.device_answers["voice_assistant"] = 0
    assert await change(own, "voice_assistant", "0") == ControlResult("ok")
    assert shows() == ("0", "app_only")
    await own.settle()
    assert shows() == ("0", "app_only")

    own.robot.device_answers["voice_assistant"] = 1
    own.manager.request_device_reads(["voice_assistant"])
    await own.settle()

    assert shows() == ("1", None)
    assert await change(own, "voice_assistant", "0") == ControlResult("ok")
    assert own.robot.sent == [("set_voice_service_switch", {"data": 0})] * 2


class TestSimulatedRobot:
    """Over the real source and core's own refresh."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        return SimulatedVacuum().with_robot_settings()

    @staticmethod
    def rows(hass: HomeAssistant) -> dict[str, tuple[str | None, str | None]]:
        [manager] = async_get_managers(hass)
        found = manager.live.device_settings
        return {r.key: (r.value, r.time) for r in found if r.key in ROBOT_KEYS}

    async def test_every_row_of_the_robot_is_read_and_changed(
        self, hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
    ) -> None:
        vacuum = simulated.vacuum
        [manager] = async_get_managers(hass)
        assert manager.async_read_device_settings("robot") == "ok"
        await TestSimulatedCarpets.settled(hass)
        assert self.rows(hass) == {
            key: (str(getattr(ROBOT_VALUES, key)), None) for key in ROBOT_KEYS
        }

        for setting, option, time in ROBOT_NEWS:
            before = len(vacuum.sent)
            extra = {} if time is None else {"time": time}
            answer = await simulated_change(hass, freezer, setting, option, **extra)
            assert answer == ControlResult("ok"), setting
            await TestSimulatedCarpets.settled(hass)
            [wanted] = [
                (command, params)
                for key, code, _, command, params in ROBOT_COMMANDS
                if (key, code) == (setting, option)
            ]
            written = [item for item in vacuum.sent[before:] if item[0] in WRITES]
            assert written == [wanted]
        await simulated.coordinator.async_refresh()
        # As the robot answers it, also the ones that core polls.
        assert self.rows(hass) == {
            key: (option, time) for key, option, time in ROBOT_NEWS
        }
        assert manager._device_sent == {}
        check_received(vacuum)

        answer = await simulated_change(hass, freezer, "off_peak", "0")
        assert answer == ControlResult("ok")
        assert (vacuum.off_peak, vacuum.off_peak_hours) == (0, (22, 0, 7, 0))
        await simulated.coordinator.async_refresh()
        assert self.rows(hass)["off_peak"] == ("0", None)
        check_received(vacuum)


@pytest.mark.parametrize(
    ("command", "params"),
    [
        ("change_sound_volume", {"volume": 50}),
        ("change_sound_volume", [101]),
        ("set_voice_service_switch", {"status": 1}),
        ("set_ap_mic_led_status", [1]),
        ("set_child_lock_status", {"status": 1}),
        ("set_led_status", {"status": 1}),
        ("set_flow_led_status", {"status": 2}),
        ("set_offline_map_status", {"common_switch_status": 1}),
        ("set_valley_electricity_timer", [0, 0, 0, 0]),
        ("set_valley_electricity_timer", [22, 0, 7]),
        ("close_valley_electricity_timer", [0]),
    ],
)
def test_the_simulated_robot_refuses_a_wrong_shape(command: str, params: Any) -> None:
    vacuum = SimulatedVacuum().with_robot_settings()
    with pytest.raises(RobotError):
        vacuum.custom_handlers[command](params)


@pytest.mark.parametrize(
    "sent", [{"vol": 0}, {"resume": 0, "vol": 0, "led": 1, "dust": 0, "dry": 1}]
)
def test_the_simulated_robot_takes_the_actions_as_a_whole(sent: dict[str, int]) -> None:
    vacuum = SimulatedVacuum().with_robot_settings()
    vacuum.custom_handlers["set_dnd_timer_actions"](sent)
    [answer] = vacuum.custom_handlers["get_dnd_timer"]([])
    assert answer["actions"] == sent


# Do not disturb


@pytest.fixture
async def quiet(unread: Setup) -> Setup:
    """The robot with do not disturb on, read."""
    robot = unread.robot
    robot.facts = DND
    robot.device_answers |= {
        "voice_assistant": 1,
        "assistant_light": 0,
        "button_light": 0,
        "offline_map": 1,
        "dnd": QUIET,
    }
    await unread.poll(NO_TASK)
    assert unread.manager.async_read_device_settings("robot") == "ok"
    await unread.settle()
    robot.requests.clear()
    return unread


def quiet_rows(setup: Setup) -> dict[str, str | None]:
    rows = setup.manager.live.device_settings
    return {r.key: r.value for r in rows if r.key in DND_KEYS}


@pytest.mark.parametrize(
    ("setting", "option", "time", "command", "params"),
    DND_COMMANDS,
    ids=[f"{c[0]} {c[1]}" for c in DND_COMMANDS],
)
async def test_every_option_of_do_not_disturb_sends_its_command(  # noqa: PLR0913, PLR0917 - a row of the table
    quiet: Setup,
    setting: str,
    option: str,
    time: str | None,
    command: str,
    params: object,
) -> None:
    assert await change(quiet, setting, option, time) == ControlResult("ok")

    assert quiet.robot.sent == [(command, params)]
    assert shown(quiet, setting) == option
    fresh = setting != "dnd"
    assert quiet.robot.sent_once == ([command] if fresh else [])
    await quiet.settle()
    assert quiet.robot.requests == [
        *(["device dnd"] if fresh else []),
        f"control {command}",
        "device dnd",
    ]
    assert quiet.core.refreshes == 0


async def test_do_not_disturb_changes_during_a_clean(quiet: Setup) -> None:
    await quiet.poll(TASK_BY_CORE)
    assert await change(quiet, "dnd_vol", "1") == ControlResult("ok")
    assert await change(quiet, "dnd", "0") == ControlResult("ok")


async def test_off_hides_the_actions_and_on_brings_them_back(quiet: Setup) -> None:
    assert list(quiet_rows(quiet)) == DND_KEYS

    quiet.robot.device_answers["dnd"] = replace(QUIET, enabled=0)
    assert await change(quiet, "dnd", "0") == ControlResult("ok")
    assert quiet_rows(quiet) == {"dnd": "0"}
    # The form starts from the hours the robot keeps.
    assert row(quiet, "dnd").time == NIGHT
    assert await change(quiet, "dnd_vol", "1") == refused("not_offered")

    quiet.robot.device_answers["dnd"] = replace(QUIET, period="21:00-06:00")
    assert await change(quiet, "dnd", "1", "21:00-06:00") == ControlResult("ok")
    assert list(quiet_rows(quiet)) == DND_KEYS
    assert row(quiet, "dnd").time == "21:00-06:00"
    assert quiet.robot.sent == [
        ("close_dnd_timer", []),
        ("set_dnd_timer", [21, 0, 6, 0]),
    ]


async def test_equal_ends_are_no_quiet_hours(quiet: Setup) -> None:
    answer = await change(quiet, "dnd", "1", "22:00-22:00")
    assert answer == refused("not_offered")
    assert quiet.robot.requests == []


async def test_the_actions_are_built_from_the_fresh_answer(quiet: Setup) -> None:
    """The app changed another one after the card's read."""
    now = QUIET_ACTIONS | {"led": 0, "dust": 1}
    quiet.robot.device_answers["dnd"] = replace(QUIET, actions=tuple(now.items()))

    assert await change(quiet, "dnd_vol", "1") == ControlResult("ok")

    assert quiet.robot.sent == [("set_dnd_timer_actions", now | {"vol": 1})]


async def test_turned_off_meanwhile_nothing_is_sent_and_the_actions_go(
    quiet: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    quiet.robot.device_answers["dnd"] = replace(QUIET, enabled=0)

    assert await change(quiet, "dnd_vol", "1") == refused("not_offered")
    await quiet.settle()

    assert quiet.robot.requests == ["device dnd"]
    assert quiet_rows(quiet) == {"dnd": "0"}
    assert LINE.format("refused (not_offered: no such row)") in caplog.messages


async def test_on_an_unknown_dock_only_off_and_the_hours_go(quiet: Setup) -> None:
    """The robot told ``dust`` and ``dry``: a command without them could undo them."""
    quiet.robot.facts = replace(
        DND,
        dock_type=None,
        is_dock_known=False,
        is_collectable=False,
        is_dryable=False,
    )
    await quiet.poll(NO_TASK)
    quiet.robot.requests.clear()
    assert row(quiet, "dnd_vol").options == ()

    for key in ("dnd_vol", "dnd_led", "dnd_resume", "dnd_dust", "dnd_dry"):
        assert await change(quiet, key, "1") == refused("not_offered")
        await quiet.settle()
    assert quiet.robot.sent == []

    assert await change(quiet, "dnd", "0") == ControlResult("ok")
    assert quiet.robot.sent == [("close_dnd_timer", [])]


async def test_an_action_the_robot_no_longer_tells_stops_the_others(
    quiet: Setup,
) -> None:
    told = tuple(item for item in QUIET.actions if item[0] != "resume")
    quiet.robot.device_answers["dnd"] = replace(QUIET, actions=told)

    assert await change(quiet, "dnd_vol", "1") == refused("not_offered")
    await quiet.settle()

    assert quiet.robot.requests == ["device dnd"]
    assert list(quiet_rows(quiet)) == DND_KEYS[:-1]
    assert row(quiet, "dnd_vol").options == ()


@pytest.mark.parametrize("answer", [None, 1, QUIET_ACTIONS, DRYER])
async def test_nothing_goes_without_this_requests_read(
    quiet: Setup,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
    answer: object,
) -> None:
    """No answer of its kind: the one of an earlier read, still shown, never goes."""
    read = AsyncMock(return_value=answer)
    monkeypatch.setattr(quiet.manager, "async_read_device_setting", read)
    assert row(quiet, "dnd_vol").status == "ready"

    assert await change(quiet, "dnd_vol", "1") == refused("not_offered")
    await quiet.settle()

    read.assert_awaited_once_with("dnd")
    assert quiet.robot.sent == []
    assert LINE.format("refused (not_offered: not read)") in caplog.messages


async def test_the_command_carries_the_answer_of_its_own_read(
    quiet: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Not what the card shows, should the two ever differ."""
    now = QUIET_ACTIONS | {"led": 0, "resume": 0}
    read = AsyncMock(return_value=replace(QUIET, actions=tuple(now.items())))
    monkeypatch.setattr(quiet.manager, "async_read_device_setting", read)

    assert await change(quiet, "dnd_vol", "1") == ControlResult("ok")

    assert quiet.robot.sent == [("set_dnd_timer_actions", now | {"vol": 1})]

    read.return_value = replace(QUIET, enabled=0)
    assert await change(quiet, "dnd_vol", "0") == refused("not_offered")
    assert len(quiet.robot.sent) == 1


@pytest.mark.parametrize("error", [RobotTimeout("timed out"), ValueError("no")])
async def test_actions_that_are_not_read_are_not_written(
    quiet: Setup, error: Exception
) -> None:
    quiet.robot.errors["device"] = [error]

    assert await change(quiet, "dnd_vol", "1") == ControlResult("unavailable")
    await quiet.settle()

    assert quiet.robot.requests == ["device dnd"]
    assert row(quiet, "dnd").status == "unread"
    # Nor is an earlier answer kept for the next change.
    assert await change(quiet, "dnd_vol", "1") == refused("not_offered")
    assert quiet.robot.sent == []


@pytest.mark.parametrize("setting", ["dnd", "dnd_vol"])
@pytest.mark.parametrize(
    ("error", "outcome"),
    [(ControlTimeout("timed out"), "timeout"), (ControlAnswerError("x"), "failed")],
)
async def test_a_change_of_do_not_disturb_without_success_is_read_back(
    quiet: Setup, setting: str, error: Exception, outcome: str
) -> None:
    """Sent once and not again; what the robot has then is what shows."""
    quiet.robot.errors["control"] = [error]
    option, time = ("1", "21:00-06:00") if setting == "dnd" else ("1", None)
    before = quiet_rows(quiet)

    answer = await change(quiet, setting, option, time)
    await quiet.settle()

    assert answer.payload() == {"code": outcome}
    assert len(quiet.robot.sent) == 1
    assert quiet.robot.requests[-1] == "device dnd"
    assert quiet.robot.requests.count("device dnd") == (1 if setting == "dnd" else 2)
    assert quiet_rows(quiet) == before


class TestSimulatedDoNotDisturb:
    """Over the real source, on a robot that keeps the actions."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        return SimulatedVacuum().with_settings()

    async def test_do_not_disturb_is_read_and_changed(
        self, hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
    ) -> None:
        vacuum = simulated.vacuum
        [manager] = async_get_managers(hass)

        def rows() -> dict[str, str | None]:
            found = manager.live.device_settings
            return {r.key: r.value for r in found if r.key in DND_KEYS}

        async def send(setting: str, option: str, **time: str) -> list[Any]:
            before = len(vacuum.sent)
            answer = await simulated_change(hass, freezer, setting, option, **time)
            assert answer == ControlResult("ok"), setting
            await TestSimulatedCarpets.settled(hass)
            return vacuum.sent[before:]

        assert manager.async_read_device_settings("robot") == "ok"
        await TestSimulatedCarpets.settled(hass)
        assert rows() == dict(zip(DND_KEYS, "110101", strict=True))

        read = ("get_dnd_timer", [])
        told = {"resume": 1, "vol": 1, "led": 0, "dust": 1, "dry": 0}
        assert await send("dnd_vol", "0") == [
            read,
            ("set_dnd_timer_actions", told | {"vol": 0}),
            read,
        ]
        assert await send("dnd", "0") == [("close_dnd_timer", []), read]
        assert rows() == {"dnd": "0"}
        assert await send("dnd", "1", time="23:00-05:30") == [
            ("set_dnd_timer", [23, 0, 5, 30]),
            read,
        ]
        assert rows() == dict(zip(DND_KEYS, "100101", strict=True))
        check_received(vacuum)


class TestSimulatedSeveralQuietPeriods:
    """A robot that keeps several periods: other commands set them."""

    @pytest.fixture
    def simulated_vacuum(self) -> SimulatedVacuum:
        vacuum = SimulatedVacuum().with_settings()
        bits = int(vacuum.app_init.new_feature_info_str, 16) | 1 << 140
        vacuum.app_init.new_feature_info_str = f"{bits:040x}"
        return vacuum

    async def test_it_has_no_row_of_do_not_disturb(
        self, hass: HomeAssistant, simulated: Simulated
    ) -> None:
        [manager] = async_get_managers(hass)
        assert manager.async_read_device_settings("robot") == "ok"
        await TestSimulatedCarpets.settled(hass)

        shown_rows = manager.live.device_settings
        assert [r.key for r in shown_rows if r.group == "robot"] == ROBOT_KEYS
