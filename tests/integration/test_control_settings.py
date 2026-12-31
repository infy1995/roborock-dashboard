"""The row ``set_setting``: the cleaning settings and passes, Saros 10R first.

What each setting and mode button sends, compared with the app plugin; the
checks before anything goes; the robot's cleaning sequence (``seq_type``), our
own ``get_status`` read; and the settings the live payload shows.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
from pathlib import Path
from typing import Any

import pytest
from roborock.data.v1.v1_code_mappings import RoborockStateCode

from custom_components.roborock_dashboard import control as control_module
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import (
    CONTROL_SPACING_SECONDS,
    SEQUENCE_FRESH_SECONDS,
)
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.live import LiveClean
from custom_components.roborock_dashboard.source import (
    CleanStatus,
    ControlAnswerError,
    ControlFeatures,
    ControlTimeout,
    RobotTimeout,
)
from tests.live_helpers import NEWER_STATES, set_update_success
from tests.parsing.test_clean_modes import SAROS_10R
from tests.photo_robot import SHORT, Setup

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Control set_setting of " + SHORT + ": {}"
SAROS = "roborock.vacuum.a144"
# Vac and mop, max, the slider at 225, the standard route, one pass.
VAC_AND_MOP = {
    "state": RoborockStateCode.charging,
    "fan_power": 104,
    "water_box_mode": 225,
    "mop_mode": 300,
    "repeat": 1,
}
SLIDER = list(range(221, 251))


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


def saros_features(model: str | None = SAROS, **changes: bool) -> ControlFeatures:
    return ControlFeatures(
        segment_clean_options=True,
        clean_modes=dataclasses.replace(SAROS_10R, **changes),
        model=model,
    )


@pytest.fixture
async def saros(setup: Setup) -> Setup:
    """A Saros 10R in vac and mop (``seq_type`` 0), charging, nothing in flight."""
    setup.robot.refs = []
    setup.robot.camera = 0x400
    setup.robot.control_features = saros_features()
    setup.robot.sequence = 0
    await setup.poll(VAC_AND_MOP)
    return setup


async def send(setup: Setup, setting: str, option: str, **extra: Any):
    async with asyncio.timeout(5):
        return await async_control(
            setup.manager,
            "set_setting",
            {"setting": setting, "option": option, **extra},
        )


def later(setup: Setup) -> None:
    """Move the clock past the spacing of controls."""
    setup.clock.now += CONTROL_SPACING_SECONDS


def reads(setup: Setup) -> list[str]:
    return [request for request in setup.robot.requests if request == "sequence"]


# Single settings


@pytest.mark.parametrize(
    ("setting", "option", "command"),
    [
        ("fan", "103", ("set_custom_mode", [103])),
        ("water", "240", ("set_water_box_custom_mode", [240])),
        ("route", "304", ("set_mop_mode", [304])),
        ("passes", "2", ("set_clean_repeat_times", {"repeat": 2})),
    ],
)
async def test_a_single_setting_sends_its_own_command(
    saros: Setup,
    caplog: pytest.LogCaptureFixture,
    setting: str,
    option: str,
    command: tuple[str, object],
) -> None:
    assert await send(saros, setting, option) == ControlResult("ok")
    await saros.settle()

    assert saros.robot.sent == [command]
    # The sequence was read first, once, and core reads the robot back once.
    assert reads(saros) == ["sequence"]
    assert saros.core.refreshes == 1
    assert LINE.format("reads the cleaning sequence first") in caplog.messages
    assert f"Cleaning sequence of {SHORT} read: 0" in caplog.messages
    assert LINE.format(f"sent ({command[0]})") in caplog.messages
    assert LINE.format("ok") in caplog.messages
    # No value of the request is logged.
    assert not [line for line in caplog.messages if option in line.split(": ", 1)[-1]]


async def test_a_sequence_read_a_moment_ago_is_not_read_again(saros: Setup) -> None:
    assert await send(saros, "fan", "103") == ControlResult("ok")
    later(saros)
    assert await send(saros, "water", "230") == ControlResult("ok")
    assert reads(saros) == ["sequence"]

    saros.clock.now += SEQUENCE_FRESH_SECONDS
    assert await send(saros, "fan", "102") == ControlResult("ok")
    assert reads(saros) == ["sequence", "sequence"]


async def test_a_model_without_vac_then_mop_reads_no_sequence(saros: Setup) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False
    )

    assert await send(saros, "fan", "101") == ControlResult("ok")

    assert reads(saros) == []
    assert saros.robot.sent == [("set_custom_mode", [101])]


# Mode buttons


def motor(fan: int, water: int, route: int) -> tuple[str, list[dict[str, int]]]:
    """The whole set in one command (the shake mop, the Saros's own)."""
    params = {"fan_power": fan, "water_box_mode": water, "mop_mode": route}
    return ("set_clean_motor_mode", [params])


@pytest.mark.parametrize(
    ("option", "last", "command"),
    [
        # Within one side of vac then mop: the whole set in one command.
        ("mop", None, motor(105, 225, 300)),
        ("vacuum", None, motor(104, 200, 300)),
        ("smart_mode", None, motor(110, 209, 306)),
        ("custom", None, motor(106, 204, 302)),
        # The last values the card kept win over the current ones.
        (
            "vac_and_mop",
            {"fan": 101, "water": 240, "route": 304},
            motor(101, 240, 304),
        ),
        (
            "mop",
            {"water": 250, "route": 303},
            motor(105, 250, 303),
        ),
        # A last value the mode does not offer gives way to its default.
        (
            "vac_and_mop",
            {"fan": 108, "water": 200, "route": 306},
            motor(102, 235, 300),
        ),
    ],
)
async def test_each_mode_button_sends_the_values_of_its_mode(
    saros: Setup, option: str, last: dict[str, int] | None, command: tuple
) -> None:
    extra = {} if last is None else {"last": last}

    assert await send(saros, "mode", option, **extra) == ControlResult("ok")

    assert saros.robot.sent == [command]


async def test_entering_and_leaving_vac_then_mop_use_the_sequence_command(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await send(saros, "mode", "vac_then_mop") == ControlResult("ok")
    assert saros.robot.sent == [
        (
            "app_set_clean_sequence_type",
            {
                "type": 1,
                "fan_power": 104,
                "water_box_mode": 225,
                "mop_mode": 300,
                "repeat": 1,
            },
        )
    ]
    # The card shows vac then mop at once, without another read.
    assert saros.manager.live.cleaning is not None
    assert saros.manager.live.cleaning.mode == "vac_then_mop"
    assert f"Cleaning settings of {SHORT}: mode vac_then_mop" in (caplog.messages)

    later(saros)
    saros.robot.sent.clear()
    assert await send(saros, "mode", "vacuum") == ControlResult("ok")
    assert saros.robot.sent == [
        (
            "app_set_clean_sequence_type",
            {"type": 0, "fan_power": 104, "water_box_mode": 200, "mop_mode": 300},
        )
    ]
    assert reads(saros) == ["sequence"]
    assert saros.manager.clean_sequence == 0


@pytest.mark.parametrize(
    "error",
    [ControlTimeout("a control request timed out"), ControlAnswerError("X")],
)
async def test_a_sequence_command_that_did_not_go_through_leaves_it_unknown(
    saros: Setup, error: Exception
) -> None:
    saros.robot.errors["control"] = [error]

    result = await send(saros, "mode", "vac_then_mop")

    assert result.code in {"timeout", "failed"}
    assert saros.manager.clean_sequence is None
    assert saros.manager.live.cleaning is not None
    assert saros.manager.live.cleaning.mode is None
    # Not within 10 s of the last read, answered or not: busy until then.
    later(saros)
    saros.robot.sequence = 1
    assert await send(saros, "passes", "1") == ControlResult("busy")
    assert reads(saros) == ["sequence"]
    # Then the next control reads it again.
    saros.clock.now += SEQUENCE_FRESH_SECONDS
    assert await send(saros, "passes", "1") == ControlResult("ok")
    assert reads(saros) == ["sequence", "sequence"]


@pytest.mark.parametrize(
    ("changes", "route", "commands"),
    [
        # Feature 118 without the shake mop: suction and water, then the route
        # (only to reset SmartPlan's or custom's).
        (
            {"is_shake_mop_set_supported": False},
            306,
            ["set_clean_motor_mode", "set_mop_mode"],
        ),
        ({"is_shake_mop_set_supported": False}, 300, ["set_clean_motor_mode"]),
        # Neither: one command each, as the app sends them.
        (
            {
                "is_shake_mop_set_supported": False,
                "is_set_clean_motor_mode_supported": False,
            },
            306,
            ["set_custom_mode", "set_water_box_custom_mode", "set_mop_mode"],
        ),
    ],
)
async def test_the_commands_of_a_mode_button_follow_the_model(
    saros: Setup, changes: dict[str, bool], route: int, commands: list[str]
) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False, **changes
    )
    await saros.poll(VAC_AND_MOP | {"mop_mode": route})

    assert await send(saros, "mode", "vacuum") == ControlResult("ok")

    assert [name for name, _ in saros.robot.sent] == commands


async def test_a_partial_mode_button_is_partial_and_read_back(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False,
        is_shake_mop_set_supported=False,
        is_set_clean_motor_mode_supported=False,
    )
    # SmartPlan's route, which the button resets: three commands.
    await saros.poll(VAC_AND_MOP | {"mop_mode": 306})
    saros.robot.errors["control"] = [
        None,
        ControlTimeout("a control request timed out"),
    ]

    assert await send(saros, "mode", "vacuum") == ControlResult(
        "partial", applied=("fan",), unconfirmed=("water", "route")
    )
    await saros.settle()

    # The first went, the second did not answer, the third was not sent.
    assert [name for name, _ in saros.robot.sent] == [
        "set_custom_mode",
        "set_water_box_custom_mode",
    ]
    assert saros.core.refreshes == 1
    assert LINE.format("partial (1 of 3 sent, then timeout)") in caplog.messages


async def test_a_motor_mode_button_whose_set_mop_mode_times_out_answers_partial(
    saros: Setup,
) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False,
        is_shake_mop_set_supported=False,
    )
    # SmartPlan's route, which the button resets: motor mode, then the route.
    await saros.poll(VAC_AND_MOP | {"mop_mode": 306})
    saros.robot.errors["control"] = [
        None,
        ControlTimeout("a control request timed out"),
    ]

    result = await send(saros, "mode", "vacuum")

    assert result == ControlResult(
        "partial", applied=("fan", "water"), unconfirmed=("route",)
    )
    assert result.payload() == {
        "code": "partial",
        "applied": ["fan", "water"],
        "unconfirmed": ["route"],
    }
    assert [name for name, _ in saros.robot.sent] == [
        "set_clean_motor_mode",
        "set_mop_mode",
    ]


async def test_a_three_command_button_that_stops_after_the_first_names_the_rest(
    saros: Setup,
) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False,
        is_shake_mop_set_supported=False,
        is_set_clean_motor_mode_supported=False,
    )
    await saros.poll(VAC_AND_MOP | {"mop_mode": 306})
    saros.robot.errors["control"] = [None, ControlAnswerError("RoborockException")]

    assert await send(saros, "mode", "vacuum") == ControlResult(
        "partial", applied=("fan",), unconfirmed=("water", "route")
    )


async def test_a_button_that_sends_no_route_never_names_it(saros: Setup) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False,
        is_shake_mop_set_supported=False,
        is_set_clean_motor_mode_supported=False,
    )
    # The standard route stays: two commands, suction and water.
    await saros.poll(VAC_AND_MOP)
    saros.robot.errors["control"] = [None, ControlAnswerError("RoborockException")]

    result = await send(saros, "mode", "vacuum")

    assert result == ControlResult("partial", applied=("fan",), unconfirmed=("water",))
    assert [name for name, _ in saros.robot.sent] == [
        "set_custom_mode",
        "set_water_box_custom_mode",
    ]


async def test_a_single_setting_with_the_mode_unknown_after_the_read_is_still_refused(
    saros: Setup,
) -> None:
    # The sequence is read (vac and mop), but the robot reports a suction no
    # mode knows: the mode stays unknown. The card may show rows for it; a
    # control is checked against the options of a known mode only.
    saros.robot.status_values = {
        "fan_power": 999,
        "water_box_mode": 225,
        "mop_mode": 300,
    }

    assert await send(saros, "fan", "102") == ControlResult("refused", "not_offered")
    later(saros)
    assert await send(saros, "water", "230") == ControlResult("refused", "not_offered")
    assert saros.robot.sent == []


async def test_the_commands_of_one_control_go_one_after_the_other(
    saros: Setup, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0.05)
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False,
        is_shake_mop_set_supported=False,
        is_set_clean_motor_mode_supported=False,
    )
    # SmartPlan's route, which the button resets: three commands.
    await saros.poll(VAC_AND_MOP | {"mop_mode": 306})
    saros.robot.held = {"control"}
    saros.robot.gate = asyncio.Event()
    task = asyncio.ensure_future(send(saros, "mode", "vacuum"))
    for _ in range(10):
        await asyncio.sleep(0)

    # The second waits for the robot's answer to the first.
    assert [name for name, _ in saros.robot.sent] == ["set_custom_mode"]

    await saros.release()
    assert await task == ControlResult("ok")
    assert len(saros.robot.sent) == 3
    assert not [m for m in caplog.messages if " after the last one" in m]
    # And the next control of the vacuum only after the spacing.
    assert await send(saros, "mode", "vacuum") == ControlResult("ok")
    assert [m for m in caplog.messages if " after the last one" in m]
    # Two commands: the first control set the route already.
    assert [name for name, _ in saros.robot.sent[3:]] == [
        "set_custom_mode",
        "set_water_box_custom_mode",
    ]


# Refusals


@pytest.mark.parametrize(
    ("setting", "option"),
    [
        # Max+ is only in vacuum; the deep routes only in mopping.
        ("fan", "108"),
        ("route", "303"),
        ("water", "200"),
        ("water", "251"),
        ("passes", "3"),
        ("fan", "balanced"),
        ("fan", "0104"),
        ("fan", "\uff11\uff10\uff14"),  # full-width digits
        ("fan", "-1"),
        ("mode", "turbo"),
        ("mode", "102"),
    ],
)
async def test_an_option_not_in_the_list_is_refused_not_offered(
    saros: Setup, caplog: pytest.LogCaptureFixture, setting: str, option: str
) -> None:
    result = await send(saros, setting, option)

    assert result == ControlResult("refused", "not_offered")
    assert saros.robot.sent == []
    assert saros.core.refreshes == 0
    assert LINE.format("refused (not_offered)") in caplog.messages


@pytest.mark.parametrize(
    ("values", "seq_type"),
    [
        # SmartPlan and custom set everything themselves.
        ({"fan_power": 110, "water_box_mode": 209, "mop_mode": 306}, 0),
        ({"fan_power": 106, "water_box_mode": 204, "mop_mode": 302}, 0),
        # Vac then mop has one pass.
        ({}, 1),
    ],
)
async def test_a_setting_its_mode_does_not_offer_is_refused(
    saros: Setup, values: dict[str, int], seq_type: int
) -> None:
    saros.robot.sequence = seq_type
    await saros.poll(VAC_AND_MOP | values)

    assert await send(saros, "passes", "2") == ControlResult("refused", "not_offered")
    later(saros)
    if seq_type == 0:
        assert await send(saros, "fan", "102") == ControlResult(
            "refused", "not_offered"
        )
    assert saros.robot.sent == []


async def test_a_mode_the_model_does_not_offer_is_refused(saros: Setup) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False, is_custom_mode_supported=False
    )

    assert await send(saros, "mode", "vac_then_mop") == ControlResult(
        "refused", "not_offered"
    )
    later(saros)
    assert await send(saros, "mode", "custom") == ControlResult(
        "refused", "not_offered"
    )
    assert saros.robot.sent == []


@pytest.mark.parametrize("stored", [True, False])
async def test_passes_go_only_to_a_robot_that_stores_them(
    saros: Setup, stored: bool
) -> None:
    saros.robot.control_features = saros_features(
        is_clean_count_setting_supported=stored
    )

    result = await send(saros, "passes", "2")

    if stored:
        assert result == ControlResult("ok")
        assert saros.robot.sent == [("set_clean_repeat_times", {"repeat": 2})]
    else:
        # The card keeps them and sends them with a room or zone clean.
        assert result == ControlResult("refused", "not_offered")
        assert saros.robot.sent == []


@pytest.mark.parametrize(
    "model", [None, "roborock.vacuum.a170", "roborock.vacuum.test"]
)
async def test_every_model_changes_its_settings_by_its_own_rules(
    saros: Setup, caplog: pytest.LogCaptureFixture, model: str | None
) -> None:
    # Another model: no vac then mop, no shake mop, no motor command, no
    # stored passes. It goes by its own rules, as the app's for it.
    saros.robot.control_features = saros_features(
        model,
        is_clean_then_mop_mode_supported=False,
        is_shake_mop_set_supported=False,
        is_set_clean_motor_mode_supported=False,
        is_clean_count_setting_supported=False,
    )
    await saros.poll(VAC_AND_MOP | {"fan_power": 103})

    assert saros.manager.live.cleaning is not None
    assert saros.manager.live.cleaning.editable is True
    assert f"Cleaning settings of {SHORT}: mode vac_and_mop" in caplog.messages

    assert await send(saros, "fan", "102") == ControlResult("ok")
    later(saros)
    assert await send(saros, "mode", "vacuum") == ControlResult("ok")
    later(saros)
    # Its own rules still refuse what it does not offer.
    assert await send(saros, "passes", "2") == ControlResult("refused", "not_offered")

    assert saros.robot.sent == [
        ("set_custom_mode", [102]),
        # The suction just set, not core's old one (103).
        ("set_custom_mode", [102]),
        ("set_water_box_custom_mode", [200]),
    ]
    assert reads(saros) == []


@pytest.mark.parametrize(
    "values",
    [
        {"state": RoborockStateCode.updating},
        {"state": RoborockStateCode.mapping},
        {"state": RoborockStateCode.error},
        {"state": RoborockStateCode.unknown},
        {"state": RoborockStateCode.device_offline},
        {"state": RoborockStateCode.locked},
        {"state": RoborockStateCode.remote_control_active},
        {"state": RoborockStateCode.going_to_target},
        {"state": RoborockStateCode.in_call},
        {"state": RoborockStateCode.air_drying_stopping},
        {"state": RoborockStateCode.manual_mode},
        {"state": RoborockStateCode.patrol},
        {"state": RoborockStateCode.shutting_down},
        {"state": RoborockStateCode.egg_attack},
        {"is_locating": 1},
        # Unknown to the library of today, with a name in that of 2027.1.
        {"state": RoborockStateCode(37)},
        *({"state": state} for state in NEWER_STATES),
        {"state": None},
        {"fan_power": None},
        {"fan_power": "104"},
    ],
)
@pytest.mark.parametrize(("setting", "option"), [("fan", "102"), ("mode", "mop")])
async def test_everything_is_refused_by_the_state_check(
    saros: Setup, values: dict[str, Any], setting: str, option: str
) -> None:
    await saros.poll(VAC_AND_MOP | values)

    assert await send(saros, setting, option) == ControlResult("refused", "robot_busy")
    assert saros.robot.sent == []
    assert reads(saros) == []


@pytest.mark.parametrize(
    "state",
    [
        RoborockStateCode.cleaning,
        RoborockStateCode.paused,
        RoborockStateCode.returning_home,
        RoborockStateCode.washing_the_mop,
        RoborockStateCode.emptying_the_bin,
        RoborockStateCode.charging,
    ],
)
async def test_a_setting_may_change_during_a_clean_a_pause_and_dock_work(
    saros: Setup, state: RoborockStateCode
) -> None:
    await saros.poll(VAC_AND_MOP | {"state": state})

    assert await send(saros, "water", "230") == ControlResult("ok")
    assert saros.robot.sent == [("set_water_box_custom_mode", [230])]


@pytest.mark.parametrize(
    ("error", "line"),
    [
        (RobotTimeout("a request timed out"), "RobotTimeout"),
        (OSError("down"), "OSError"),
    ],
)
async def test_a_sequence_that_cannot_be_read_sends_nothing(
    saros: Setup, caplog: pytest.LogCaptureFixture, error: Exception, line: str
) -> None:
    saros.robot.errors["sequence"] = [error]

    assert await send(saros, "fan", "102") == ControlResult("unavailable")

    assert saros.robot.sent == []
    assert f"Cleaning sequence of {SHORT} not read: {line}" in caplog.messages
    assert LINE.format("unavailable (cleaning sequence not read)") in caplog.messages


async def test_an_answer_without_the_sequence_refuses_rather_than_guesses(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    saros.robot.sequence = None

    assert await send(saros, "fan", "102") == ControlResult("refused", "robot_busy")

    assert saros.robot.sent == []
    assert reads(saros) == ["sequence"]
    assert f"Cleaning sequence of {SHORT} read: none in the answer" in (caplog.messages)
    assert LINE.format("refused (robot_busy: no cleaning sequence)") in (
        caplog.messages
    )


@pytest.mark.parametrize(
    "case",
    [
        ({}, "fan", "103", ("set_custom_mode", [103])),
        # Read for the water too: core's is an old level.
        ({"water_box_mode": 202}, "mode", "mop", motor(105, 238, 300)),
    ],
)
async def test_a_slow_answer_of_the_status_still_builds_its_control(
    saros: Setup,
    monkeypatch: pytest.MonkeyPatch,
    case: tuple[dict[str, Any], str, str, tuple[str, Any]],
) -> None:
    """No local answer: the library asks over the cloud after 10 s."""
    values, setting, option, sent = case
    await saros.poll(VAC_AND_MOP | {"fan_power": 104} | values, seconds=0)
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 238,
        "mop_mode": 300,
    }
    read = saros.manager.source.clean_status

    async def slow() -> CleanStatus:
        answer = await read()
        saros.clock.now += SEQUENCE_FRESH_SECONDS + 1
        return answer

    monkeypatch.setattr(saros.manager.source, "clean_status", slow)

    assert await send(saros, setting, option) == ControlResult("ok")
    assert saros.robot.sent == [sent]
    assert reads(saros) == ["sequence"]


async def test_nothing_is_written_on_updates_and_no_sequence_is_read(
    saros: Setup,
) -> None:
    for values in (VAC_AND_MOP, VAC_AND_MOP | {"fan_power": 101}):
        await saros.poll(values)
    await saros.reload()
    await saros.poll(VAC_AND_MOP)

    assert saros.robot.sent == []
    assert reads(saros) == []


def test_the_row_sends_only_its_commands() -> None:
    rule = COMMANDS["set_setting"]
    assert rule.action == "set_setting"
    assert sorted(rule.sends) == [
        "app_set_clean_sequence_type",
        "set_clean_motor_mode",
        "set_clean_repeat_times",
        "set_custom_mode",
        "set_mop_mode",
        "set_water_box_custom_mode",
    ]


# The settings of the live payload


async def test_the_live_payload_shows_the_settings_once_the_sequence_is_read(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    cleaning = saros.manager.live.cleaning
    assert cleaning is not None
    # Before the read only SmartPlan and custom could be told: the mode is
    # unknown, and the rows of Vac & Mop show for display, the passes with none.
    assert (cleaning.mode, cleaning.editable) == (None, True)
    assert [(row.key, row.current, bool(row.options)) for row in cleaning.settings] == [
        ("fan", 104, True),
        ("water", 225, True),
        ("route", 300, True),
        ("passes", 1, False),
    ]
    line = f"Cleaning settings of {SHORT}: mode not known, rows shown for display only"
    # Logged once, when the saros fixture's poll showed them.
    assert [r.getMessage() for r in caplog.get_records("setup")].count(line) == 1
    pushed: list[LiveClean] = []
    saros.manager.add_live_listener(lambda live, _fired: pushed.append(live))

    assert await saros.manager.async_read_cleaning() == "ok"

    cleaning = saros.manager.live.cleaning
    assert cleaning is not None
    assert cleaning.mode == "vac_and_mop"
    assert [(row.key, row.current) for row in cleaning.settings] == [
        ("fan", 104),
        ("water", 225),
        ("route", 300),
        ("passes", 1),
    ]
    assert cleaning.settings[1].options == tuple(SLIDER)
    assert len(pushed) == 1
    assert f"Cleaning settings of {SHORT}: mode vac_and_mop" in (caplog.messages)


async def test_the_settings_are_logged_on_change_only(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await saros.manager.async_read_cleaning()
    caplog.clear()

    await saros.poll(VAC_AND_MOP | {"fan_power": 101})
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 240})

    assert [line for line in caplog.messages if "Cleaning settings" in line] == []
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 200})
    assert f"Cleaning settings of {SHORT}: mode vacuum" in caplog.messages


async def test_without_values_in_core_s_status_there_are_no_settings(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert setup.manager.live.cleaning is None
    setup.robot.control_features = saros_features()
    await setup.poll()
    assert setup.manager.live.cleaning is None


async def test_settings_that_cannot_be_read_are_none_and_logged_once(
    saros: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> ControlFeatures:
        raise ZeroDivisionError

    monkeypatch.setattr(saros.robot, "features", broken)
    await saros.poll(VAC_AND_MOP | {"fan_power": 101})
    await saros.poll(VAC_AND_MOP | {"fan_power": 102})

    assert saros.manager.live.cleaning is None
    line = f"Cleaning settings of {SHORT} not read: ZeroDivisionError"
    assert caplog.messages.count(line) == 1


# The card's read of the sequence


async def test_the_card_s_read_is_skipped_where_it_is_not_needed(
    saros: Setup,
) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False
    )

    assert await saros.manager.async_read_cleaning() == "not_needed"
    assert reads(saros) == []


async def test_the_card_s_read_goes_once_within_seconds(saros: Setup) -> None:
    assert await saros.manager.async_read_cleaning() == "ok"
    assert await saros.manager.async_read_cleaning() == "fresh"
    assert reads(saros) == ["sequence"]

    saros.clock.now += SEQUENCE_FRESH_SECONDS
    assert await saros.manager.async_read_cleaning() == "ok"
    assert reads(saros) == ["sequence", "sequence"]


@pytest.mark.parametrize(
    ("error", "answer"),
    [(RobotTimeout("a request timed out"), "timeout"), (OSError("x"), "failed")],
)
async def test_the_card_s_read_tells_its_failure(
    saros: Setup, error: Exception, answer: str
) -> None:
    saros.robot.errors["sequence"] = [error]

    assert await saros.manager.async_read_cleaning() == answer
    assert saros.manager.clean_sequence is None


async def test_the_card_s_read_that_cannot_read_the_features_is_unavailable(
    saros: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> ControlFeatures:
        raise ZeroDivisionError

    monkeypatch.setattr(saros.robot, "features", broken)

    assert await saros.manager.async_read_cleaning() == "unavailable"
    assert (
        f"Cleaning sequence of {SHORT} not asked: features not read: "
        "ZeroDivisionError" in caplog.messages
    )


async def test_a_control_waits_for_the_card_s_read(saros: Setup) -> None:
    saros.robot.held = {"sequence"}
    saros.robot.gate = asyncio.Event()
    task = asyncio.ensure_future(saros.manager.async_read_cleaning())
    for _ in range(10):
        await asyncio.sleep(0)

    assert saros.manager.job_in_flight == "cleaning sequence read"
    # A control meanwhile waits for it; the read is no control, so nothing is
    # spaced from it, and its answer serves the control.
    control = asyncio.ensure_future(send(saros, "fan", "102"))
    for _ in range(10):
        await asyncio.sleep(0)
    assert not control.done()
    assert saros.robot.sent == []
    await saros.release()
    assert await task == "ok"
    assert await control == ControlResult("ok")
    assert reads(saros) == ["sequence"]


async def test_waiter_is_checked_after_the_wait(
    saros: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The robot begins to update while the setting waits: it is refused."""
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)
    saros.robot.held = {"control"}
    saros.robot.gate = asyncio.Event()
    first = asyncio.ensure_future(send(saros, "fan", "102"))
    for _ in range(10):
        await asyncio.sleep(0)
    second = asyncio.ensure_future(send(saros, "water", "240"))
    for _ in range(10):
        await asyncio.sleep(0)
    assert not second.done()

    await saros.poll(VAC_AND_MOP | {"state": RoborockStateCode.updating}, seconds=0)
    await saros.release()

    assert await first == ControlResult("ok")
    assert await second == ControlResult("refused", "robot_busy")
    assert saros.robot.sent == [("set_custom_mode", [102])]


async def test_the_card_s_read_during_a_control_is_busy(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    saros.robot.held = {"control"}
    saros.robot.gate = asyncio.Event()
    control = asyncio.ensure_future(send(saros, "fan", "102"))
    for _ in range(10):
        await asyncio.sleep(0)
    # The control read the sequence; it is fresh, so force another read.
    saros.clock.now += SEQUENCE_FRESH_SECONDS

    assert await saros.manager.async_read_cleaning() == "busy"
    assert (
        f"Cleaning sequence of {SHORT} not asked: another control in flight"
        in caplog.messages
    )
    await saros.release()
    assert await control == ControlResult("ok")


async def test_the_card_s_read_does_not_abandon_a_history_request(
    saros: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    cancelled: list[str] = []
    monkeypatch.setattr(saros.manager, "_cancel_history", cancelled.append)
    history: asyncio.Future[None] = asyncio.get_running_loop().create_future()
    monkeypatch.setattr(saros.manager, "_history_task", history)
    monkeypatch.setattr(saros.manager, "_history_on_demand", False)
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.01)

    try:
        # It waits for that request instead, and is told busy.
        assert await saros.manager.async_read_cleaning() == "busy"
        assert cancelled == []
    finally:
        # The stop waits for the history request: end it whatever happened.
        history.set_result(None)


async def test_a_card_s_read_that_raises_in_the_slot_is_unavailable(
    saros: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def broken(*_args: Any, **_kwargs: Any) -> None:
        raise ZeroDivisionError

    monkeypatch.setattr(saros.manager, "async_control", broken)

    assert await saros.manager.async_read_cleaning() == "unavailable"


# The robot's own mode, one answer and few reads


async def test_the_vac_then_mop_button_in_vac_then_mop_sends_nothing(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    saros.robot.sequence = 1

    assert await send(saros, "mode", "vac_then_mop") == ControlResult("ok")
    await saros.settle()

    # The robot's own answer shows vac then mop: as the app, nothing goes and
    # nothing is read back.
    assert saros.robot.sent == []
    assert saros.core.refreshes == 0
    assert reads(saros) == ["sequence"]
    assert LINE.format("ok (already so, nothing sent)") in caplog.messages


async def test_the_vac_then_mop_button_reads_an_old_answer_again(
    saros: Setup,
) -> None:
    saros.robot.sequence = 1
    assert await saros.manager.async_read_cleaning() == "ok"
    saros.clock.now += SEQUENCE_FRESH_SECONDS

    assert await send(saros, "mode", "vac_then_mop") == ControlResult("ok")
    assert saros.robot.sent == []
    assert reads(saros) == ["sequence", "sequence"]


async def test_the_vac_then_mop_button_without_a_current_answer_sends(
    saros: Setup,
) -> None:
    saros.robot.sequence = 1
    assert await saros.manager.async_read_cleaning() == "ok"
    # A core update: the sequence is still known, the answer's values gave way.
    await saros.poll(VAC_AND_MOP, seconds=0)

    assert await send(saros, "mode", "vac_then_mop") == ControlResult("ok")
    assert saros.robot.sent == [motor(104, 225, 300)]
    assert reads(saros) == ["sequence"]


async def test_the_vac_then_mop_button_after_our_own_send_sends_again(
    saros: Setup,
) -> None:
    assert await send(saros, "mode", "vac_then_mop") == ControlResult("ok")
    later(saros)

    # The sequence command set the sequence; no answer shows the robot since.
    assert await send(saros, "mode", "vac_then_mop") == ControlResult("ok")
    assert len(saros.robot.sent) == 2
    assert reads(saros) == ["sequence"]


@pytest.mark.parametrize(
    ("option", "values"),
    [
        ("vac_and_mop", {}),
        ("vacuum", {"water_box_mode": 200}),
        ("mop", {"fan_power": 105}),
        ("smart_mode", {"fan_power": 110, "water_box_mode": 209, "mop_mode": 306}),
        ("custom", {"fan_power": 106, "water_box_mode": 204, "mop_mode": 302}),
    ],
)
async def test_any_other_mode_button_always_sends(
    saros: Setup, option: str, values: dict[str, int]
) -> None:
    # The robot's fresh answer shows it in that mode already: it sends all the
    # same (the same values again change nothing).
    await saros.poll(VAC_AND_MOP | values)
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 225,
        "mop_mode": 300,
    } | values

    assert await send(saros, "mode", option) == ControlResult("ok")
    assert len(saros.robot.sent) == 1
    assert saros.robot.sent[0][0] == "set_clean_motor_mode"


async def test_the_mode_is_decided_from_the_robot_s_answer_not_core_s(
    saros: Setup,
) -> None:
    # Core still shows vacuum only; the robot answers vac and mop.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 200})
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 225,
        "mop_mode": 300,
    }
    assert await send(saros, "mode", "vac_and_mop") == ControlResult("ok")
    # The answer's water 225 is kept; core's 200 would have given 235.
    assert saros.robot.sent == [motor(104, 225, 300)]
    saros.robot.sent.clear()

    # And the other way round: core shows vac and mop, the robot vacuum only.
    saros.clock.now += SEQUENCE_FRESH_SECONDS
    await saros.poll(VAC_AND_MOP)
    saros.robot.status_values = {
        "fan_power": 101,
        "water_box_mode": 200,
        "mop_mode": 304,
    }
    assert await send(saros, "mode", "vac_and_mop") == ControlResult("ok")
    # The values of the answer: suction 101 and route 304 are kept.
    assert saros.robot.sent == [motor(101, 235, 304)]
    assert reads(saros) == ["sequence", "sequence"]


async def test_the_options_follow_the_mode_of_the_robot_s_answer(
    saros: Setup,
) -> None:
    # The robot mops only (105); core still shows vac and mop.
    saros.robot.status_values = {
        "fan_power": 105,
        "water_box_mode": 225,
        "mop_mode": 300,
    }

    assert await send(saros, "fan", "102") == ControlResult("refused", "not_offered")
    assert saros.robot.sent == []


async def test_an_answer_without_values_refuses_rather_than_guesses(
    saros: Setup,
) -> None:
    saros.robot.status_values = {"water_box_mode": 225, "mop_mode": 300}

    assert await send(saros, "fan", "102") == ControlResult("refused", "robot_busy")
    assert saros.robot.sent == []


async def test_after_a_control_the_answer_s_values_give_way_to_core_s(
    saros: Setup,
) -> None:
    assert await send(saros, "fan", "101") == ControlResult("ok")
    # Core's read-back shows the new suction; the old answer had 104.
    await saros.poll(VAC_AND_MOP | {"fan_power": 101}, seconds=0)
    later(saros)

    assert await send(saros, "mode", "vacuum") == ControlResult("ok")
    assert saros.robot.sent[-1] == motor(101, 200, 300)
    assert reads(saros) == ["sequence"]


@pytest.mark.parametrize(
    ("error", "sequence", "first"),
    [
        (RobotTimeout("a status request timed out"), 0, "timeout"),
        (OSError("down"), 0, "failed"),
        (None, None, "ok"),
    ],
)
async def test_the_card_s_reads_ask_once_in_ten_seconds_answered_or_not(
    saros: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception | None,
    sequence: int | None,
    first: str,
) -> None:
    saros.robot.errors["sequence"] = [error]
    saros.robot.sequence = sequence

    answers = [await saros.manager.async_read_cleaning() for _ in range(5)]

    assert answers == [first, "fresh", "fresh", "fresh", "fresh"]
    assert reads(saros) == ["sequence"]
    assert (
        f"Cleaning sequence of {SHORT} not asked: asked less than "
        f"{SEQUENCE_FRESH_SECONDS}s ago" in caplog.messages
    )
    # A control meanwhile asks nothing either.
    assert await send(saros, "fan", "102") == ControlResult("busy")
    assert reads(saros) == ["sequence"]
    busy = "cleaning sequence asked less than 10 s ago, no sequence known"
    assert LINE.format(f"busy ({busy})") in caplog.messages

    saros.clock.now += SEQUENCE_FRESH_SECONDS
    saros.robot.sequence = 0
    assert await saros.manager.async_read_cleaning() == "ok"
    assert reads(saros) == ["sequence", "sequence"]


async def test_a_read_while_another_is_in_flight_asks_nothing(saros: Setup) -> None:
    saros.robot.held = {"sequence"}
    saros.robot.gate = asyncio.Event()
    first = asyncio.ensure_future(saros.manager.async_read_cleaning())
    for _ in range(10):
        await asyncio.sleep(0)
    saros.robot.held = set()

    # The second finds the first one's attempt.
    assert await saros.manager.async_read_cleaning() == "fresh"
    await saros.release()

    assert await first == "ok"
    assert reads(saros) == ["sequence"]


async def test_the_card_s_read_is_not_spaced_from_a_control(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # Vac then mop entered: the control keeps the sequence it set.
    assert await send(saros, "mode", "vac_then_mop") == ControlResult("ok")
    saros.clock.now += SEQUENCE_FRESH_SECONDS - 1
    assert await send(saros, "fan", "102") == ControlResult("ok")
    assert reads(saros) == ["sequence"]
    # Past the sequence's ten seconds, within a control's spacing.
    saros.clock.now += 1.5

    assert await saros.manager.async_read_cleaning() == "ok"
    assert reads(saros) == ["sequence", "sequence"]
    # Nor does the read space the next control: 2 s after the last one it goes.
    saros.clock.now += CONTROL_SPACING_SECONDS - 1.5
    assert await send(saros, "fan", "103") == ControlResult("ok")
    assert not [m for m in caplog.messages if " after the last one" in m]


async def test_a_model_whose_vac_then_mop_needs_a_mop_reads_no_sequence(
    saros: Setup,
) -> None:
    # The flag alone is not the tab: the app shows it only with the mop.
    saros.robot.control_features = saros_features(is_support_water_mode=False)

    assert await saros.manager.async_read_cleaning() == "not_needed"
    assert await send(saros, "fan", "102") == ControlResult("ok")
    assert reads(saros) == []


@pytest.mark.parametrize(
    ("setting", "option", "changes"),
    [
        ("fan", "balanced", {}),
        ("fan", "0104", {}),
        ("mode", "turbo", {}),
        ("mode", "custom", {"is_custom_mode_supported": False}),
        ("passes", "2", {"is_clean_count_setting_supported": False}),
    ],
)
async def test_what_needs_no_robot_is_refused_before_the_sequence_is_read(
    saros: Setup, setting: str, option: str, changes: dict[str, bool]
) -> None:
    saros.robot.control_features = saros_features(**changes)

    assert await send(saros, setting, option) == ControlResult("refused", "not_offered")
    assert reads(saros) == []


# Our own answer, our own sends and core's updates: the newest decides


@pytest.mark.parametrize("update", [False, True])
async def test_a_mode_button_after_a_send_core_does_not_show_yet_still_sends(
    saros: Setup, update: bool
) -> None:
    assert await send(saros, "mode", "vacuum") == ControlResult("ok")
    if update:
        # A core update whose status was read before the send (a poll that
        # started earlier, a push of another value): it still shows vac and mop.
        await saros.poll(VAC_AND_MOP, seconds=0)
    later(saros)

    assert await send(saros, "mode", "vac_and_mop") == ControlResult("ok")
    # From Vacuum, as the robot is now: the mode's default water, not core's
    # from before (225).
    assert saros.robot.sent == [motor(104, 200, 300), motor(104, 235, 300)]


async def test_a_core_update_after_the_card_s_read_decides_a_control(
    saros: Setup,
) -> None:
    assert await saros.manager.async_read_cleaning() == "ok"
    # Changed in the app: core's update is newer than our answer.
    await saros.poll(VAC_AND_MOP | {"fan_power": 101}, seconds=0)

    assert await send(saros, "mode", "vac_then_mop") == ControlResult("ok")
    assert saros.robot.sent == [
        (
            "app_set_clean_sequence_type",
            {
                "type": 1,
                "fan_power": 101,
                "water_box_mode": 225,
                "mop_mode": 300,
                "repeat": 1,
            },
        )
    ]
    assert reads(saros) == ["sequence"]


async def test_a_core_update_after_the_card_s_read_decides_the_mode(
    saros: Setup,
) -> None:
    assert await saros.manager.async_read_cleaning() == "ok"
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 200}, seconds=0)
    assert saros.manager.live.cleaning is not None
    assert saros.manager.live.cleaning.mode == "vacuum"

    assert await send(saros, "mode", "vac_and_mop") == ControlResult("ok")
    assert saros.robot.sent == [motor(104, 235, 300)]


async def test_the_card_shows_what_the_control_goes_by(saros: Setup) -> None:
    # The robot answers vacuum only; core still shows vac and mop.
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 200,
        "mop_mode": 300,
    }
    assert await saros.manager.async_read_cleaning() == "ok"
    assert saros.manager.live.cleaning is not None
    assert saros.manager.live.cleaning.mode == "vacuum"

    # A core update is newer: the card and the controls go by it again.
    await saros.poll(VAC_AND_MOP, seconds=0)
    assert saros.manager.live.cleaning.mode == "vac_and_mop"


async def test_the_card_shows_the_answer_s_route_and_passes(saros: Setup) -> None:
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 225,
        "mop_mode": 304,
        "repeat": 2,
    }
    assert await saros.manager.async_read_cleaning() == "ok"

    cleaning = saros.manager.live.cleaning
    assert cleaning is not None
    rows = {row.key: row.current for row in cleaning.settings}
    # Core still shows route 300 and one pass.
    assert rows["route"] == 304
    assert rows["passes"] == 2


async def test_a_failed_core_update_does_not_replace_the_answer(saros: Setup) -> None:
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 200,
        "mop_mode": 300,
    }
    assert await saros.manager.async_read_cleaning() == "ok"

    set_update_success(saros.core, False)
    await saros.settle()

    # Nothing newer came: the card still goes by the robot's answer.
    assert saros.manager.clean_status is not None
    assert saros.manager.clean_status.water_box_mode == 200


async def test_after_a_send_the_answer_gives_way_to_core_s_status(
    saros: Setup,
) -> None:
    # The robot answered water 240; core shows 225.
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 240,
        "mop_mode": 300,
    }
    assert await send(saros, "fan", "101") == ControlResult("ok")
    later(saros)

    # Whether a send went through is core's read-back to tell: until then a
    # control goes by core's status, as without an answer.
    assert await send(saros, "mode", "mop") == ControlResult("ok")
    assert saros.robot.sent[-1] == motor(105, 225, 300)


# Review of the pull request: the answer's locating flag, core failing meanwhile


async def test_a_robot_being_located_by_its_answer_is_busy(saros: Setup) -> None:
    # Core still shows it charging; the robot's own answer says it is located.
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 225,
        "mop_mode": 300,
        "is_locating": 1,
    }

    assert await send(saros, "fan", "102") == ControlResult("refused", "robot_busy")
    assert saros.robot.sent == []
    assert reads(saros) == ["sequence"]


async def test_the_answer_s_locating_flag_stands_for_core_s(saros: Setup) -> None:
    # Core's older status still says located; the robot's answer says not.
    await saros.poll(VAC_AND_MOP | {"is_locating": 1}, seconds=0)
    assert await send(saros, "fan", "102") == ControlResult("refused", "robot_busy")
    saros.clock.now += SEQUENCE_FRESH_SECONDS
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 225,
        "mop_mode": 300,
        "is_locating": 0,
    }
    assert await saros.manager.async_read_cleaning() == "ok"

    assert await send(saros, "fan", "102") == ControlResult("ok")
    assert saros.robot.sent == [("set_custom_mode", [102])]


async def test_core_s_locating_flag_stands_in_when_the_answer_has_none(
    saros: Setup,
) -> None:
    # Core says located; the robot's answer carries no locating flag at all.
    await saros.poll(VAC_AND_MOP | {"is_locating": 1}, seconds=0)
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 225,
        "mop_mode": 300,
    }
    assert await saros.manager.async_read_cleaning() == "ok"

    assert await send(saros, "fan", "102") == ControlResult("refused", "robot_busy")
    assert saros.robot.sent == []


async def test_core_failing_while_the_sequence_is_read_sends_nothing(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    saros.robot.held = {"sequence"}
    saros.robot.gate = asyncio.Event()
    control = asyncio.ensure_future(send(saros, "fan", "102"))
    for _ in range(10):
        await asyncio.sleep(0)

    set_update_success(saros.core, False)
    await saros.release()

    assert await control == ControlResult("unavailable")
    assert saros.robot.sent == []
    assert LINE.format("unavailable (last core update failed)") in caplog.messages


async def test_the_card_s_read_after_core_failed_is_unavailable(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await saros.manager.async_read_cleaning() == "ok"
    set_update_success(saros.core, False)
    await saros.settle()

    assert await saros.manager.async_read_cleaning() == "unavailable"
    assert reads(saros) == ["sequence"]
    assert (
        f"Cleaning sequence of {SHORT} not asked: last core update failed"
        in caplog.messages
    )


# The water of a slider model: an old level that the robot pushes (the rule of
# python-roborock 7.29.1, which core does not ship yet)


def water_shown(setup: Setup) -> int | None:
    cleaning = setup.manager.live.cleaning
    assert cleaning is not None
    # None: no water row (the mode is not known without it).
    return {row.key: row.current for row in cleaning.settings}.get("water")


def untrusted_line(source: str, what: str) -> str:
    return (
        f"Water of {SHORT} in {source} is an old level the slider cannot name: {what}"
    )


KEPT = untrusted_line("core's status", "the water shown before is kept")


# The modes that show water on the Saros: (suction, route, sequence).
WATER_MODES = {
    "vac_and_mop": (104, 300, 0),
    "mop": (105, 300, 0),
    "vac_then_mop": (104, 300, 1),
}


@pytest.mark.parametrize(
    "case",
    [
        ("vac_and_mop", "fan", "102", "vac_and_mop"),
        ("vac_and_mop", "route", "304", "vac_and_mop"),
        ("vac_and_mop", "mode", "mop", "mop"),
        ("vac_and_mop", "mode", "vac_then_mop", "vac_then_mop"),
        ("mop", "route", "304", "mop"),
        ("mop", "mode", "vac_and_mop", "vac_and_mop"),
        ("mop", "mode", "vac_then_mop", "vac_then_mop"),
        ("vac_then_mop", "fan", "102", "vac_then_mop"),
        ("vac_then_mop", "route", "304", "vac_then_mop"),
        ("vac_then_mop", "mode", "mop", "mop"),
        ("vac_then_mop", "mode", "vac_and_mop", "vac_and_mop"),
    ],
)
async def test_in_every_mode_with_water_a_pushed_old_level_keeps_the_step(
    saros: Setup,
    caplog: pytest.LogCaptureFixture,
    case: tuple[str, str, str, str],
) -> None:
    start, setting, option, after = case
    # As on the Saros 10R: step 15 (235), which our own answer also says;
    # after any send the robot pushes 202 until core's next status read.
    fan, route, sequence = WATER_MODES[start]
    values = {"fan_power": fan, "water_box_mode": 235, "mop_mode": route}
    saros.robot.sequence = sequence
    saros.robot.status_values = values
    await saros.poll(VAC_AND_MOP | values, seconds=0)
    assert await send(saros, setting, option) == ControlResult("ok")

    fan, route, sequence = WATER_MODES[after]
    saros.robot.sequence = sequence
    saros.manager.note_clean_sequence(sequence)
    values = {"fan_power": fan, "water_box_mode": 235, "mop_mode": route}
    await saros.poll(VAC_AND_MOP | values | {"water_box_mode": 202}, seconds=0)
    await saros.poll(VAC_AND_MOP | values | {"water_box_mode": 202}, seconds=0)

    assert water_shown(saros) == 235
    assert saros.manager.live.cleaning is not None
    assert saros.manager.live.cleaning.mode == after
    assert caplog.messages.count(KEPT) == 1

    # The card's read and the push show the same: the robot's step.
    pushed: list[LiveClean] = []
    saros.manager.add_live_listener(lambda live, _fired: pushed.append(live))
    # A route other than the one shown (core's 300 after its read-back), so that
    # the answer changes the payload.
    saros.robot.status_values = values | {"mop_mode": 304}
    saros.clock.now += 10
    assert await saros.manager.async_read_cleaning() == "ok"
    assert water_shown(saros) == 235
    assert pushed[-1].cleaning == saros.manager.live.cleaning

    # Core's next status read carries the robot's step again.
    await saros.poll(VAC_AND_MOP | values | {"water_box_mode": 240}, seconds=0)
    assert water_shown(saros) == 240


async def test_the_robot_s_answer_replaces_and_outlasts_a_pushed_old_level(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.control_features = saros_features()
    setup.robot.sequence = 0
    # Nothing known before: the water is not shown rather than guessed.
    await setup.poll(VAC_AND_MOP | {"water_box_mode": 202})
    assert water_shown(setup) is None
    assert setup.manager.live.cleaning is not None
    assert setup.manager.live.cleaning.mode is None
    assert untrusted_line("core's status", "not known") in caplog.messages

    setup.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 235,
        "mop_mode": 300,
    }
    assert await setup.manager.async_read_cleaning() == "ok"
    assert water_shown(setup) == 235

    # It stays past the 10 s and a later push of the level.
    await setup.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=60)
    assert water_shown(setup) == 235
    assert setup.manager.live.cleaning is not None
    assert setup.manager.live.cleaning.mode == "vac_and_mop"


async def test_a_model_without_the_slider_shows_its_level(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    saros.robot.control_features = saros_features(is_water_slide_mode_supported=False)
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    assert water_shown(saros) == 202
    assert KEPT not in caplog.messages


async def test_a_level_taken_without_features_is_not_kept_later(
    saros: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> ControlFeatures:
        raise ZeroDivisionError

    monkeypatch.setattr(saros.robot, "features", broken)
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    monkeypatch.undo()
    # The level taken while the rule could not be told is no water to keep.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 203}, seconds=0)

    assert water_shown(saros) is None


async def test_a_mode_button_reads_the_robot_while_core_shows_an_old_level(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # The robot is at step 18 (238); core shows the level it pushed.
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 238,
        "mop_mode": 300,
    }
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    saros.manager.note_clean_sequence(0)

    assert await send(saros, "mode", "mop") == ControlResult("ok")
    # The mode keeps the robot's own step, not the level's 235.
    assert saros.robot.sent == [motor(105, 238, 300)]
    assert reads(saros) == ["sequence"]
    assert (
        LINE.format("reads the robot's status first (core's water is an old level)")
        in caplog.messages
    )


async def test_a_single_setting_needs_no_read_for_an_old_level(
    saros: Setup,
) -> None:
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    saros.manager.note_clean_sequence(0)

    assert await send(saros, "fan", "102") == ControlResult("ok")
    assert saros.robot.sent == [("set_custom_mode", [102])]
    assert reads(saros) == []


async def test_a_pushed_level_after_water_off_shows_no_water(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # Vacuum only (water off); then the robot pushes a level, so the water is
    # on (Vac & Mop chosen in the app) at a step core does not show yet.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 200}, seconds=0)
    assert water_shown(saros) is None
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)

    assert water_shown(saros) is None
    assert saros.manager.live.cleaning is not None
    assert saros.manager.live.cleaning.mode is None
    assert untrusted_line("core's status", "not known") in caplog.messages


async def test_a_level_taken_without_features_is_not_shown_on_a_refresh(
    saros: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> ControlFeatures:
        raise ZeroDivisionError

    monkeypatch.setattr(saros.robot, "features", broken)
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    monkeypatch.undo()
    # No core update in between: the settings are built again from the codes
    # kept while the rule could not be told.
    saros.manager.note_clean_sequence(0)

    assert water_shown(saros) is None


async def test_a_mode_button_for_the_water_within_10_s_is_busy_and_says_why(
    saros: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await saros.manager.async_read_cleaning() == "ok"
    # Core's update drops our answer and shows the pushed level; the sequence
    # read a moment ago is still known.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)

    assert await send(saros, "mode", "mop") == ControlResult("busy")
    assert saros.robot.sent == []
    assert reads(saros) == ["sequence"]
    assert (
        LINE.format(
            "busy (robot's status asked less than 10 s ago, core's water is an "
            "old level)"
        )
        in caplog.messages
    )


@pytest.mark.parametrize("pushed", [203, 205, 202])
async def test_a_water_send_shows_the_sent_step_through_a_pushed_level(
    saros: Setup, caplog: pytest.LogCaptureFixture, pushed: int
) -> None:
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    pushes: list[LiveClean] = []
    saros.manager.add_live_listener(lambda live, _fired: pushes.append(live))

    assert await send(saros, "water", "245") == ControlResult("ok")
    # Shown at once, as the robot took it, before core reads anything back.
    assert water_shown(saros) == 245
    assert pushes
    assert pushes[-1].cleaning == saros.manager.live.cleaning
    assert (
        f"Cleaning settings of {SHORT}: showing what the control set (water)"
        in caplog.messages
    )

    # The robot pushes an old level right after; core keeps it until it polls.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": pushed}, seconds=0)
    assert water_shown(saros) == 245
    # The card's read a moment later asks nothing and shows the same.
    assert await saros.manager.async_read_cleaning() == "fresh"
    assert water_shown(saros) == 245


@pytest.mark.parametrize("seconds", [0.5, 2.0])
async def test_a_step_of_the_mode_just_chosen_goes(
    saros: Setup, monkeypatch: pytest.MonkeyPatch, seconds: float
) -> None:
    """The card offers the water of the new mode; core still shows Vacuum."""
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0.55)
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 200, "mop_mode": 300})
    assert await send(saros, "water", "240") == ControlResult("refused", "not_offered")
    saros.clock.now += CONTROL_SPACING_SECONDS
    assert await send(saros, "mode", "vac_and_mop") == ControlResult("ok")
    assert water_shown(saros) not in (None, 200)
    saros.clock.now += seconds

    assert await send(saros, "water", "240") == ControlResult("ok")
    assert saros.robot.sent[-1] == ("set_water_box_custom_mode", [240])


@pytest.mark.parametrize("seconds", [2, 9])
@pytest.mark.parametrize(
    ("setting", "option", "step"), [("water", "245", 245), ("mode", "vac_and_mop", 235)]
)
async def test_a_mode_right_after_a_water_change_knows_the_step(
    saros: Setup, setting: str, option: str, step: int, seconds: int
) -> None:
    """The robot pushes an old level after the change: no news of the water."""
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    assert await send(saros, setting, option) == ControlResult("ok")
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    saros.clock.now += seconds

    assert await send(saros, "mode", "mop") == ControlResult("ok")
    assert saros.robot.sent[-1] == motor(105, step, 300)
    assert reads(saros) == ["sequence"]


async def test_a_pushed_level_after_our_vacuum_is_news_of_the_water(
    saros: Setup,
) -> None:
    """Water off has no level: one that comes after it says that it is on."""
    assert await send(saros, "mode", "vacuum") == ControlResult("ok")
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)

    assert water_shown(saros) is None
    assert saros.manager.live.cleaning is not None
    assert saros.manager.live.cleaning.mode is None


async def test_the_water_sent_stays_known_for_one_core_update_only(
    saros: Setup,
) -> None:
    assert await send(saros, "water", "245") == ControlResult("ok")
    for _ in range(2):
        await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    later(saros)

    # Core's water is an old level again: the robot was asked a moment ago.
    assert await send(saros, "mode", "mop") == ControlResult("busy")


async def test_a_partial_mode_button_shows_only_what_went_through(
    saros: Setup,
) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False,
        is_shake_mop_set_supported=False,
        is_set_clean_motor_mode_supported=False,
    )
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235})
    saros.robot.errors["control"] = [
        None,
        ControlTimeout("a control request timed out"),
    ]

    result = await send(
        saros, "mode", "vacuum", last={"fan": 102, "water": 240, "route": 304}
    )

    assert result.code == "partial"
    # Only the suction went through: the water shown is still the robot's.
    cleaning = saros.manager.live.cleaning
    assert cleaning is not None
    rows = {row.key: row.current for row in cleaning.settings}
    assert saros.robot.sent[0] == ("set_custom_mode", [102])
    assert (rows["fan"], rows["water"]) == (102, 235)


def push_after_first_command(setup: Setup, values: dict[str, Any]) -> None:
    """Core shows these values once the first command went, before the next."""
    send_command = setup.robot.async_send

    async def sending(command: str, params: Any, *, once: bool = False) -> object:
        answer = await send_command(command, params, once=once)
        if len(setup.robot.sent) == 1:
            setup.core.poll(**values)
        return answer

    setup.robot.async_send = sending  # type: ignore[method-assign]


@pytest.mark.parametrize("water_fails", [False, True])
async def test_core_s_newer_value_during_a_mode_button_stays(
    saros: Setup, caplog: pytest.LogCaptureFixture, water_fails: bool
) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False,
        is_shake_mop_set_supported=False,
        is_set_clean_motor_mode_supported=False,
    )
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235})
    if water_fails:
        saros.robot.errors["control"] = [
            None,
            ControlTimeout("a control request timed out"),
        ]
    # The suction went (102); core shows 103 before the water's command ends.
    push_after_first_command(saros, {"fan_power": 103})

    result = await send(
        saros, "mode", "vac_and_mop", last={"fan": 102, "water": 240, "route": 304}
    )

    assert saros.robot.sent[:2] == [
        ("set_custom_mode", [102]),
        ("set_water_box_custom_mode", [240]),
    ]
    assert result.code == ("partial" if water_fails else "ok")
    assert rows_shown(saros)["fan"] == 103
    assert rows_shown(saros)["water"] == (235 if water_fails else 240)
    assert (
        f"Cleaning settings of {SHORT}: core showed a newer value during the "
        "control, kept (fan)"
    ) in caplog.messages
    # The push after it: core's own suction, never the one sent.
    await saros.poll(VAC_AND_MOP | {"fan_power": 103, "water_box_mode": 202}, 0)
    assert rows_shown(saros)["fan"] == 103


@pytest.mark.parametrize("pushed", [202, 245])
async def test_water_pushed_before_its_command_keeps_the_sent_water(
    saros: Setup, pushed: int
) -> None:
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=False,
        is_shake_mop_set_supported=False,
        is_set_clean_motor_mode_supported=False,
    )
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235})
    # After the suction's command, before the water's: an old level the robot
    # pushes, or a step set in the app, which the water's command then sets.
    push_after_first_command(saros, {"water_box_mode": pushed})

    assert (
        await send(
            saros, "mode", "vac_and_mop", last={"fan": 102, "water": 240, "route": 304}
        )
    ).code == "ok"

    assert (rows_shown(saros)["fan"], rows_shown(saros)["water"]) == (102, 240)
    # Another push of the same keeps both.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": pushed}, seconds=0)
    assert (rows_shown(saros)["fan"], rows_shown(saros)["water"]) == (102, 240)


async def test_an_old_level_pushed_before_the_answer_is_no_newer_water(
    saros: Setup,
) -> None:
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    # The robot pushes an old level before the answer of the water's command.
    push_after_first_command(saros, {"water_box_mode": 202})

    assert await send(saros, "water", "245") == ControlResult("ok")

    assert rows_shown(saros)["water"] == 245


async def test_the_hold_starts_from_core_s_code_before_the_command(
    saros: Setup,
) -> None:
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    # Core shows the route sent before the control ends.
    push_after_first_command(saros, {"mop_mode": 304})

    assert await send(saros, "route", "304") == ControlResult("ok")
    assert rows_shown(saros)["route"] == 304

    # A poll started before the command still holds the old route: the hold,
    # based on core's code from before the command, keeps the route sent.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    assert rows_shown(saros)["route"] == 304
    # The next update is core's own.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235, "mop_mode": 304})
    assert rows_shown(saros)["route"] == 304


def rows_shown(setup: Setup) -> dict[str, int | None]:
    cleaning = setup.manager.live.cleaning
    assert cleaning is not None
    return {row.key: row.current for row in cleaning.settings}


async def test_a_sent_route_survives_a_push_of_another_setting(saros: Setup) -> None:
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    assert await send(saros, "route", "304") == ControlResult("ok")

    # The robot pushes water (an old level); core still shows the route from
    # before the send.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    assert rows_shown(saros)["route"] == 304
    assert rows_shown(saros)["water"] == 235

    # Core's new route of its own ends the hold, and later routes show.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235, "mop_mode": 301})
    assert rows_shown(saros)["route"] == 301
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235, "mop_mode": 300})
    assert rows_shown(saros)["route"] == 300


async def test_a_sent_route_the_robot_did_not_keep_shows_with_our_answer(
    saros: Setup,
) -> None:
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    assert await send(saros, "route", "304") == ControlResult("ok")
    assert rows_shown(saros)["route"] == 304

    # The robot kept 300: our next answer tells it before core reads it back.
    saros.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 235,
        "mop_mode": 300,
    }
    saros.clock.now += 10
    assert await saros.manager.async_read_cleaning() == "ok"
    assert rows_shown(saros)["route"] == 300

    # The answer ended the hold: core's push does not bring 304 back.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    assert rows_shown(saros)["route"] == 300


async def test_passes_sent_show_at_once(saros: Setup) -> None:
    assert await send(saros, "passes", "2") == ControlResult("ok")
    assert rows_shown(saros)["passes"] == 2


async def test_a_motor_mode_button_shows_its_values_at_once(saros: Setup) -> None:
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    assert (await send(saros, "mode", "mop", last={"route": 303})) == ControlResult(
        "ok"
    )

    assert saros.robot.sent[-1] == motor(105, 235, 303)
    cleaning = saros.manager.live.cleaning
    assert cleaning is not None
    assert cleaning.mode == "mop"
    assert rows_shown(saros)["route"] == 303


@pytest.mark.parametrize(
    ("start", "target", "passes"),
    [(0, "vac_then_mop", 1), (1, "vac_and_mop", 2)],
)
async def test_the_sequence_command_shows_its_values_in_one_push(
    saros: Setup, start: int, target: str, passes: int
) -> None:
    saros.robot.sequence = start
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235, "repeat": 2}, seconds=0)
    saros.manager.note_clean_sequence(start)
    pushes: list[LiveClean] = []
    saros.manager.add_live_listener(lambda live, _fired: pushes.append(live))

    assert await send(saros, "mode", target) == ControlResult("ok")

    assert saros.robot.sent[-1][0] == "app_set_clean_sequence_type"
    # One push, with the new mode and what the command set: no state between.
    assert [push.cleaning.mode for push in pushes if push.cleaning] == [target]
    assert len(pushes) == 1
    assert rows_shown(saros)["passes"] == passes


@pytest.mark.parametrize("vac_then_mop", [True, False])
async def test_a_route_the_robot_did_not_take_shows_after_core_s_read_back(
    saros: Setup, vac_then_mop: bool
) -> None:
    # Also on a model whose card never reads our status: no hold lasts.
    saros.robot.control_features = saros_features(
        is_clean_then_mop_mode_supported=vac_then_mop
    )
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    assert await send(saros, "route", "304") == ControlResult("ok")

    # The robot's push first: the route just set stays.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    assert rows_shown(saros)["route"] == 304
    # Core's read-back: the robot kept 300, and so does the card from now on.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    assert rows_shown(saros)["route"] == 300
    for _ in range(5):
        await saros.poll(VAC_AND_MOP | {"water_box_mode": 235})
        assert rows_shown(saros)["route"] == 300


async def test_a_value_set_back_in_the_app_shows_after_core_s_read_back(
    saros: Setup,
) -> None:
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    assert await send(saros, "fan", "102") == ControlResult("ok")
    assert rows_shown(saros)["fan"] == 102

    # The app set 104 again before core read 102: core shows the code from
    # before the send, which ends the hold at core's read-back.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    assert rows_shown(saros)["fan"] == 104


async def test_a_route_is_still_known_after_two_changes_of_the_suction(
    saros: Setup,
) -> None:
    """The robot pushes each suction, never the route: core has not read it yet."""
    assert await send(saros, "route", "304") == ControlResult("ok")
    for fan in (102, 103):
        later(saros)
        assert await send(saros, "fan", str(fan)) == ControlResult("ok")
        await saros.poll(VAC_AND_MOP | {"fan_power": fan}, seconds=0)
    later(saros)

    assert rows_shown(saros)["route"] == 304
    assert await send(saros, "mode", "vac_and_mop") == ControlResult("ok")
    assert saros.robot.sent[-1] == motor(103, 225, 304)


async def test_a_second_control_starts_the_count_of_core_updates_again(
    saros: Setup,
) -> None:
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 235}, seconds=0)
    assert await send(saros, "route", "304") == ControlResult("ok")
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    later(saros)
    assert await send(saros, "fan", "102") == ControlResult("ok")

    # The push after the second control: both values just set stay.
    await saros.poll(VAC_AND_MOP | {"water_box_mode": 202}, seconds=0)
    assert (rows_shown(saros)["fan"], rows_shown(saros)["route"]) == (102, 304)


async def test_mode_button_keeps_the_suction_just_set(saros: Setup) -> None:
    """Core's status still shows the suction from before it."""
    assert await send(saros, "fan", "103") == ControlResult("ok")
    later(saros)
    assert saros.core.properties_api.status.fan_power == 104

    assert control_module._context(saros.manager).codes[0] == 103
    assert await send(saros, "mode", "vac_and_mop") == ControlResult("ok")

    assert saros.robot.sent[-1] == motor(103, 225, 300)


# How long an answer of ours counts


async def slow_status(setup: Setup, seconds: float) -> None:
    """One ``get_status`` for the card whose answer takes these seconds."""
    setup.robot.held = {"sequence"}
    setup.robot.gate = asyncio.Event()
    read = asyncio.ensure_future(setup.manager.async_read_cleaning())
    for _ in range(10):
        await asyncio.sleep(0)
    setup.clock.now += seconds
    await setup.release()
    assert await read == "ok"


async def test_sequence_expires_with_its_answer(saros: Setup) -> None:
    """Both count from the request: 10 s after it neither is known."""
    await slow_status(saros, 4)
    manager = saros.manager
    saros.clock.now += SEQUENCE_FRESH_SECONDS - 4 - 0.1
    assert manager.clean_status is not None
    assert manager.clean_sequence == 0

    saros.clock.now += 0.1

    assert manager.clean_status is None
    assert manager.clean_sequence is None
    # So the next read asks the robot instead of answering from half of it.
    assert await manager.async_read_cleaning() == "ok"
    assert reads(saros) == ["sequence"] * 2


async def test_a_sequence_set_by_a_control_counts_from_its_command(
    saros: Setup,
) -> None:
    await slow_status(saros, 4)
    assert await send(saros, "mode", "vac_then_mop") == ControlResult("ok")

    saros.clock.now += SEQUENCE_FRESH_SECONDS - 0.1

    assert saros.manager.clean_sequence == 1


async def test_failed_status_read_leaves_no_values(saros: Setup) -> None:
    """Back to the clean asks again within the 10 s: the older answer is gone."""
    assert await saros.manager.async_read_cleaning() == "ok"
    assert saros.manager.clean_status is not None
    saros.robot.errors["sequence"] = [RobotTimeout("a request timed out")]

    with pytest.raises(RobotTimeout):
        await saros.manager.async_read_clean_status()

    assert saros.manager.status_asked_recently
    assert saros.manager.clean_status is None
