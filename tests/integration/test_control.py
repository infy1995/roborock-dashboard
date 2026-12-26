"""The control command: the allowlist, the control slot and the answers.

Most tests register a stub rule of their own; which robot commands the real
rows send is pinned by their own tests (``test_control_settings.py``,
``test_control_rooms.py``, ``test_control_zones.py``,
``test_control_parts.py``).
"""

from __future__ import annotations

import asyncio
import contextlib
import copy
import dataclasses
import logging
from collections.abc import Callable, Iterator, Mapping
from pathlib import Path
from types import MappingProxyType, SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock

import pytest
from roborock.exceptions import RoborockException, RoborockTimeout

from custom_components.roborock_dashboard import control
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import (
    CONTROL_SPACING_SECONDS,
    CONTROL_WAIT_SECONDS,
)
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    DEVICE_RULES,
    RULES,
    CommandRule,
    ControlCode,
    ControlContext,
    ControlRefused,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.parsing import ObstaclePhotoRef
from custom_components.roborock_dashboard.parsing.clean_modes import (
    CleanModeFeatures,
)
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlFeatures,
    ControlTimeout,
    RawCommandSource,
    RobotTimeout,
)
from tests.live_helpers import ACTIVE, IDLE, make_timeline, set_update_success
from tests.photo_robot import IDS, OLDER, SHORT, Setup
from tests.sim.commands import CONTROL_WRITES, WRITES
from tests.timeline_helpers import BASE

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Control {} of " + SHORT + ": {}"
# A waiting test fails, rather than hangs, when nothing answers.
ANSWER_SECONDS = 5
# The spacing a control waits for in a test, and one longer than ANSWER_SECONDS:
# an answer that waited it out fails the test.
SHORT_SPACING = 0.2
ENDLESS_SPACING = 60
# The event loop may fire a timer earlier by its clock's resolution.
CLOCK_RESOLUTION = 0.01
WAITS = f"Control of {SHORT} waits {{:.1f}} s after the last one"
DATA = {"map": 0, "segments": [16], "repeat": 1}


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


@pytest.fixture(autouse=True)
def quiet(setup: Setup) -> None:
    """No photo on the map and the capture read from the status: no photo requests."""
    setup.robot.refs = []
    setup.robot.camera = 0x400


@pytest.fixture
def allow(monkeypatch: pytest.MonkeyPatch) -> Callable[..., CommandRule]:
    """Put a stub rule for ``rooms`` into the allowlist that sends these commands."""

    def allow_(
        *commands: str, action: str = "rooms", waits: bool = False
    ) -> CommandRule:
        rule = CommandRule(
            action=action,
            sends=frozenset(commands),
            build=lambda _context, _data: [(name, [1]) for name in commands],
            waits=waits,
        )
        monkeypatch.setattr(control, "COMMANDS", MappingProxyType({action: rule}))
        return rule

    return allow_


async def steps() -> None:
    for _ in range(10):
        await asyncio.sleep(0)


async def send(
    setup: Setup, action: str = "rooms", data: Mapping[str, object] = DATA
) -> ControlResult:
    async with asyncio.timeout(ANSWER_SECONDS):
        return await async_control(setup.manager, action, data)


def started(setup: Setup, action: str = "rooms") -> asyncio.Task[ControlResult]:
    return asyncio.ensure_future(send(setup, action))


def sent(setup: Setup) -> list[str]:
    return [name for name, _ in setup.robot.sent]


def held_control(setup: Setup) -> asyncio.Task[ControlResult]:
    """A control whose command stays in flight until ``setup.release``."""
    setup.robot.held = {"control"}
    setup.robot.gate = asyncio.Event()
    return started(setup)


def later(setup: Setup) -> None:
    """Move the clock past the spacing of controls."""
    setup.clock.now += CONTROL_SPACING_SECONDS


# The allowlist


def test_the_allowlist() -> None:
    """The rows allowed so far; each row comes with its own pull request."""
    assert sorted(COMMANDS) == [
        "add_area",
        "back_to_clean",
        "clean_tray",
        "custom_rooms",
        "custom_zones",
        "delete_schedule",
        "drain_tank",
        "order",
        "reset_part",
        "reset_room_settings",
        "rooms",
        "save_schedule",
        "set_room_settings",
        "set_setting",
        "skip",
        "switch_schedule",
        "whole_home",
        "zones",
    ]
    assert all(action == rule.action for action, rule in COMMANDS.items())
    assert isinstance(COMMANDS, MappingProxyType)
    # Of one action a row for each setting of the dock and of the vacuum.
    assert sorted(DEVICE_RULES) == [
        ("camera", "fill_light"),
        ("camera", "obstacle_photos"),
        ("camera", "obstacle_recognition"),
        ("camera", "pet_care"),
        ("camera", "pet_photos"),
        ("carpet", "carpet_boost"),
        ("carpet", "carpet_deep_clean"),
        ("carpet", "carpet_first"),
        ("carpet", "carpet_mode"),
        ("carpet", "carpet_side_brush"),
        ("carpet", "carpet_wires"),
        ("dock", "cleaning_fluid"),
        ("dock", "dry_status"),
        ("dock", "dry_time"),
        ("dock", "dust_collection_mode"),
        ("dock", "dust_collection_switch"),
        ("dock", "smart_wash"),
        ("dock", "wash_towel_mode"),
        ("dock", "wash_water_temperature"),
        ("floor", "clean_direction"),
        ("floor", "collision"),
        ("floor", "gap_clean"),
        ("floor", "heavy_dirt"),
        ("floor", "mop_again"),
        ("floor", "mop_reach"),
        ("floor", "pet_things"),
        ("floor", "remove_mop"),
        ("floor", "side_brush_reach"),
        ("robot", "assistant_light"),
        ("robot", "button_light"),
        ("robot", "child_lock"),
        ("robot", "dnd"),
        ("robot", "dnd_dry"),
        ("robot", "dnd_dust"),
        ("robot", "dnd_led"),
        ("robot", "dnd_resume"),
        ("robot", "dnd_vol"),
        ("robot", "off_peak"),
        ("robot", "offline_map"),
        ("robot", "status_light"),
        ("robot", "voice_assistant"),
        ("robot", "volume"),
    ]
    assert isinstance(DEVICE_RULES, MappingProxyType)
    assert (*COMMANDS.values(), *DEVICE_RULES.values()) == RULES
    # The robot commands the rows may send, and so the writes of ours the
    # simulated vacuum takes, written out here: every row adds its commands to
    # this literal list, so a new write is a visible edit.
    ours: list[str] = [
        "app_amethyst_self_check",
        "app_empty_inbuilt_water_tank",
        "app_resume",
        "app_segment_clean",
        "app_segment_clean_subdivision",
        "app_set_carpet_deep_clean_status",
        "app_set_clean_sequence_type",
        "app_set_cross_carpet_cleaning_status",
        "app_set_dirty_replenish_clean_status",
        "app_set_dryer_setting",
        "app_set_priority_carpet_cleaning_status",
        "app_set_robot_setting",
        "app_skip_current_cleaning_area",
        "app_start",
        "app_start_replenish_clean_area",
        "app_zoned_clean",
        "app_zoned_clean_subdivision",
        "change_sound_volume",
        "close_dnd_timer",
        "close_valley_electricity_timer",
        "del_timer",
        "reset_consumable",
        "resume_segment_clean",
        "resume_zoned_clean",
        "set_ap_mic_led_status",
        "set_auto_delivery_cleaning_fluid",
        "set_camera_status",
        "set_carpet_clean_mode",
        "set_carpet_mode",
        "set_child_lock_status",
        "set_clean_motor_mode",
        "set_clean_repeat_times",
        "set_clean_sequence",
        "set_collision_avoid_status",
        "set_custom_mode",
        "set_customize_clean_mode",
        "set_dirty_object_detect_status",
        "set_dnd_timer",
        "set_dnd_timer_actions",
        "set_dust_collection_mode",
        "set_dust_collection_switch_status",
        "set_flow_led_status",
        "set_gap_deep_clean_status",
        "set_led_status",
        "set_mop_mode",
        "set_offline_map_status",
        "set_pet_supplies_deep_clean_status",
        "set_right_brush_stretch_status",
        "set_smart_wash_params",
        "set_stretch_tag_status",
        "set_timer",
        "set_valley_electricity_timer",
        "set_voice_service_switch",
        "set_wash_towel_mode",
        "set_wash_water_temperature",
        "set_water_box_custom_mode",
        "upd_timer",
    ]
    assert sorted({name for rule in RULES for name in rule.sends}) == ours
    assert sorted(CONTROL_WRITES) == ours
    assert sorted(name for name, who in WRITES.items() if "ours" in who) == ours
    # What sent twice would do more than asked goes out once.
    assert sorted(action for action, rule in COMMANDS.items() if rule.once) == [
        "add_area",
        "back_to_clean",
        "clean_tray",
        "custom_rooms",
        "custom_zones",
        "delete_schedule",
        "drain_tank",
        "reset_room_settings",
        "save_schedule",
        "skip",
        "switch_schedule",
        "whole_home",
    ]
    assert sorted(key for key, rule in DEVICE_RULES.items() if rule.once) == [
        # A late second send could undo what the app changed in the word meanwhile.
        ("camera", "fill_light"),
        ("camera", "obstacle_photos"),
        ("camera", "obstacle_recognition"),
        ("camera", "pet_care"),
        ("camera", "pet_photos"),
        # A late second send could fall into a clean.
        ("carpet", "carpet_boost"),
        ("carpet", "carpet_deep_clean"),
        ("carpet", "carpet_first"),
        ("carpet", "carpet_mode"),
        ("carpet", "carpet_side_brush"),
        ("carpet", "carpet_wires"),
        ("dock", "dry_status"),
        ("dock", "dry_time"),
        ("floor", "gap_clean"),
        ("floor", "heavy_dirt"),
        ("floor", "mop_again"),
        ("floor", "pet_things"),
        ("robot", "dnd_dry"),
        ("robot", "dnd_dust"),
        ("robot", "dnd_led"),
        ("robot", "dnd_resume"),
        ("robot", "dnd_vol"),
    ]
    # Only a setting waits for another control: a start or an action done later
    # is not what the user asked for.
    assert [action for action, rule in COMMANDS.items() if rule.waits] == [
        "set_setting",
        "set_room_settings",
    ]
    assert all(rule.waits for rule in DEVICE_RULES.values())


@pytest.mark.parametrize("action", ["app_stop", "app_zoned_clean"])
async def test_an_action_without_a_row_is_not_allowed_and_nothing_is_sent(
    setup: Setup, caplog: pytest.LogCaptureFixture, action: str
) -> None:
    before = list(setup.robot.requests)

    assert await send(setup, action) == ControlResult("not_allowed")

    assert setup.robot.requests == before
    assert setup.robot.sent == []
    assert setup.core.refreshes == 0
    assert LINE.format(action, "not allowed") in caplog.messages
    # No slot was taken: the next control is not spaced.
    assert setup.manager._control_ended is None


async def test_a_rule_that_builds_a_command_outside_its_own_is_not_sent(
    setup: Setup, allow: Callable[..., CommandRule], monkeypatch: pytest.MonkeyPatch
) -> None:
    rule = allow("app_segment_clean")
    sneaky = dataclasses.replace(rule, build=lambda _c, _d: [("app_stop", [])])
    monkeypatch.setattr(control, "COMMANDS", MappingProxyType({"rooms": sneaky}))

    assert await send(setup) == ControlResult("not_allowed")
    assert setup.robot.sent == []


async def test_a_rule_that_builds_nothing_sends_nothing(
    setup: Setup, allow: Callable[..., CommandRule], monkeypatch: pytest.MonkeyPatch
) -> None:
    rule = allow("app_segment_clean")
    empty = dataclasses.replace(rule, build=lambda _c, _d: [])
    monkeypatch.setattr(control, "COMMANDS", MappingProxyType({"rooms": empty}))

    assert await send(setup) == ControlResult("not_allowed")
    assert setup.robot.sent == []


async def test_a_refusal_of_the_rule_sends_nothing(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    seen: list[ControlContext] = []

    def refuse(context: ControlContext, data: Mapping[str, object]) -> list[Any]:
        seen.append(context)
        raise ControlRefused("robot_busy")

    rule = dataclasses.replace(allow("app_segment_clean"), build=refuse)
    monkeypatch.setattr(control, "COMMANDS", MappingProxyType({"rooms": rule}))

    result = await send(setup)

    assert result == ControlResult("refused", "robot_busy")
    assert result.payload() == {"code": "refused", "reason": "robot_busy"}
    assert setup.robot.sent == []
    assert setup.core.refreshes == 0
    assert LINE.format("rooms", "refused (robot_busy)") in caplog.messages
    # The rule sees the robot as core reports it, and nothing more.
    (context,) = seen
    assert context.features == setup.robot.control_features
    assert context.status is setup.core.properties_api.status
    assert context.map_flag is None
    assert context.sequence is None


async def test_a_context_that_cannot_be_read_is_unavailable(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    allow("app_segment_clean")
    monkeypatch.setattr(setup.robot, "features", lambda: 1 / 0)

    assert await send(setup) == ControlResult("unavailable")
    assert setup.robot.sent == []
    assert (
        LINE.format("rooms", "unavailable (features not read: ZeroDivisionError)")
        in caplog.messages
    )


def test_the_payload_of_an_answer_has_its_code_and_a_refusal_its_reason() -> None:
    assert ControlResult("ok").payload() == {"code": "ok"}
    assert ControlResult("refused", "map_changed").payload() == {
        "code": "refused",
        "reason": "map_changed",
    }
    assert ControlResult(
        "partial", applied=("fan",), unconfirmed=("water", "route")
    ).payload() == {
        "code": "partial",
        "applied": ["fan"],
        "unconfirmed": ["water", "route"],
    }
    # The two lists are only a part of a partial answer.
    assert ControlResult("ok", applied=("fan",)).payload() == {"code": "ok"}


def test_the_settings_of_commands_come_from_their_parameters() -> None:
    motor = ("set_clean_motor_mode", [{"fan_power": 104, "water_box_mode": 225}])
    route = ("set_clean_motor_mode", [{"fan_power": 104, "mop_mode": 300}])
    sequence = (
        "app_set_clean_sequence_type",
        {"type": 1, "fan_power": 104, "water_box_mode": 225, "repeat": 1},
    )
    assert control._settings_of([motor]) == ("fan", "water")
    assert control._settings_of([route]) == ("fan", "route")
    assert control._settings_of([sequence]) == ("fan", "water")
    assert control._settings_of([("set_mop_mode", [300]), motor]) == (
        "fan",
        "water",
        "route",
    )
    # What carries none of them names none.
    assert control._settings_of([("set_clean_repeat_times", {"repeat": 2})]) == ()
    assert control._settings_of([("set_clean_motor_mode", [5])]) == ()


# Success and failures


async def test_success_asks_one_refresh(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    allow("app_segment_clean")

    assert await send(setup) == ControlResult("ok")
    await setup.settle()

    assert setup.robot.sent == [("app_segment_clean", [1])]
    assert setup.core.refreshes == 1
    assert LINE.format("rooms", "sent (app_segment_clean)") in caplog.messages
    assert LINE.format("rooms", "read back asked") in caplog.messages
    assert LINE.format("rooms", "ok") in caplog.messages


@pytest.mark.parametrize(
    ("action", "watched"),
    [("rooms", True), ("zones", True), ("whole_home", True), ("set_setting", False)],
)
async def test_only_a_start_that_went_through_is_watched(
    setup: Setup,
    allow: Callable[..., CommandRule],
    caplog: pytest.LogCaptureFixture,
    action: str,
    watched: bool,
) -> None:
    allow("app_segment_clean", action=action)

    assert await send(setup, action) == ControlResult("ok")

    assert setup.manager.start_watched is watched
    line = (
        "Clean of " + SHORT + ": start sent by a control; watched from the "
        "robot's next state"
    )
    assert (line in caplog.messages) is watched


@pytest.mark.parametrize(
    "error",
    [
        ControlTimeout("a control request timed out"),
        ControlAnswerError("RoborockException"),
    ],
    ids=["timeout", "failed"],
)
async def test_a_start_that_did_not_go_through_is_not_watched(
    setup: Setup, allow: Callable[..., CommandRule], error: Exception
) -> None:
    allow("app_segment_clean")
    setup.robot.errors["control"] = [error]

    assert (await send(setup)).code != "ok"

    assert setup.manager.start_watched is False


async def test_a_refused_start_is_not_watched(
    setup: Setup, allow: Callable[..., CommandRule], monkeypatch: pytest.MonkeyPatch
) -> None:
    def refuse(context: ControlContext, data: Mapping[str, object]) -> list[Any]:
        raise ControlRefused("robot_busy")

    rule = dataclasses.replace(allow("app_segment_clean"), build=refuse)
    monkeypatch.setattr(control, "COMMANDS", MappingProxyType({"rooms": rule}))

    assert await send(setup) == ControlResult("refused", "robot_busy")
    assert setup.manager.start_watched is False


async def test_a_read_back_that_cannot_be_asked_leaves_the_answer(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    allow("app_segment_clean")
    monkeypatch.setattr(setup.manager, "request_refresh", Mock(side_effect=OSError))

    assert await send(setup) == ControlResult("ok")

    assert sent(setup) == ["app_segment_clean"]
    assert LINE.format("rooms", "read back not asked: OSError") in caplog.messages


async def test_a_partial_control_keeps_its_answer_when_the_read_back_fails(
    setup: Setup, allow: Callable[..., CommandRule], monkeypatch: pytest.MonkeyPatch
) -> None:
    allow("set_custom_mode", "set_water_box_custom_mode")
    setup.robot.errors["control"] = [None, ControlAnswerError("RoborockException")]
    monkeypatch.setattr(setup.manager, "request_refresh", Mock(side_effect=OSError))

    assert await send(setup) == ControlResult(
        "partial", applied=("fan",), unconfirmed=("water",)
    )


@pytest.mark.parametrize(
    "built",
    [
        "app_segment_clean",
        [("app_segment_clean",)],
        [["app_segment_clean", [1]]],
        [("app_segment_clean", "16")],
        [(16, [1])],
        [("app_segment_clean", [1]), None],
        None,
    ],
)
async def test_a_malformed_build_sends_nothing(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    built: object,
) -> None:
    rule = dataclasses.replace(allow("app_segment_clean"), build=lambda _c, _d: built)
    monkeypatch.setattr(control, "COMMANDS", MappingProxyType({"rooms": rule}))

    assert await send(setup) == ControlResult("not_allowed")
    assert setup.robot.sent == []
    assert (
        LINE.format("rooms", "not allowed (built outside its rule)") in caplog.messages
    )


async def test_a_build_that_raises_sends_nothing_and_logs_the_type_only(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    def broken(_context: ControlContext, data: Mapping[str, object]) -> list[Any]:
        raise KeyError(f"secret {data['segments']}")

    rule = dataclasses.replace(allow("app_segment_clean"), build=broken)
    monkeypatch.setattr(control, "COMMANDS", MappingProxyType({"rooms": rule}))

    assert await send(setup, data={"segments": ["SECRET-ROOM"]}) == ControlResult(
        "not_allowed"
    )
    assert setup.robot.sent == []
    assert LINE.format("rooms", "not allowed (build failed: KeyError)") in (
        caplog.messages
    )
    assert "SECRET-ROOM" not in caplog.text


@pytest.mark.parametrize("case", [(False, "unavailable"), (True, "timeout")])
async def test_an_error_of_the_slot_is_an_answer_not_a_raise(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    case: tuple[bool, ControlCode],
) -> None:
    """Whether a command went out first decides the answer."""
    sent_first, code = case
    allow("app_segment_clean")
    manager_control = setup.manager.async_control

    async def failing(job: Callable[[], Any], *, waits: bool) -> Any:
        if sent_first:
            await manager_control(job)
        raise RuntimeError("SECRET")

    monkeypatch.setattr(setup.manager, "async_control", failing)

    assert await send(setup) == ControlResult(code)
    assert LINE.format("rooms", f"{code} (an error: RuntimeError)") in caplog.messages
    assert "SECRET" not in caplog.text


async def test_a_failed_read_back_is_logged_and_the_answer_stays(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    allow("app_segment_clean")
    monkeypatch.setattr(
        setup.core, "async_request_refresh", AsyncMock(side_effect=RuntimeError)
    )

    assert await send(setup) == ControlResult("ok")
    await setup.settle()

    assert (
        f"Read back of {SHORT} after the control failed: RuntimeError"
        in caplog.messages
    )


async def test_a_timeout_answers_timeout_and_is_not_retried(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    allow("app_segment_clean")
    setup.robot.errors["control"] = [ControlTimeout("a control request timed out")]

    assert await send(setup) == ControlResult("timeout")
    await setup.settle()
    later(setup)
    await setup.poll()

    assert sent(setup) == ["app_segment_clean"]
    assert setup.core.refreshes == 0
    assert LINE.format("rooms", "timeout (the robot did not answer)") in caplog.messages


async def test_a_library_failure_answers_timeout(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    """A publish that failed: whether it reached the robot is unknown."""
    allow("app_segment_clean")
    setup.robot.errors["control"] = [
        RoborockException("Failed to publish MQTT message: no route")
    ]

    assert await send(setup) == ControlResult("timeout")

    assert setup.core.refreshes == 0
    assert (
        LINE.format("rooms", "timeout (the request failed: RoborockException)")
        in caplog.messages
    )
    # Nothing of the library's message.
    assert "no route" not in caplog.text


async def test_the_robot_s_error_answer_is_failed_logged_by_type(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    allow("app_segment_clean")
    setup.robot.errors["control"] = [ControlAnswerError("RoborockInvalidStatus")]

    assert await send(setup) == ControlResult("failed")
    await setup.settle()

    assert setup.core.refreshes == 0
    assert LINE.format("rooms", "failed (RoborockInvalidStatus)") in caplog.messages


@pytest.mark.parametrize(
    ("error", "outcome"),
    [
        (ControlTimeout("a control request timed out"), "timeout"),
        (ControlAnswerError("RoborockException"), "failed"),
    ],
)
async def test_two_commands_second_fails_is_partial_and_a_refresh(
    setup: Setup,
    allow: Callable[..., CommandRule],
    caplog: pytest.LogCaptureFixture,
    error: Exception,
    outcome: str,
) -> None:
    allow("set_custom_mode", "set_water_box_custom_mode")
    setup.robot.errors["control"] = [None, error]

    assert await send(setup) == ControlResult(
        "partial", applied=("fan",), unconfirmed=("water",)
    )
    await setup.settle()

    assert sent(setup) == ["set_custom_mode", "set_water_box_custom_mode"]
    assert setup.core.refreshes == 1
    assert LINE.format("rooms", "sent (set_custom_mode)") in caplog.messages
    assert (
        LINE.format("rooms", f"partial (1 of 2 sent, then {outcome})")
        in caplog.messages
    )


async def test_the_first_of_two_failing_sends_nothing_more(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("set_custom_mode", "set_water_box_custom_mode")
    setup.robot.errors["control"] = [ControlTimeout("a control request timed out")]

    assert await send(setup) == ControlResult("timeout")
    assert sent(setup) == ["set_custom_mode"]


async def test_a_control_s_timeout_does_not_count_in_the_request_pause(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    # Core's status says the robot takes photos: no photo request of ours is
    # due, so what the controls do is all that could touch the pause.
    assert await setup.poll() == []
    pause = setup.manager.photos.pause
    # One timeout of a photo already in the row: a control's timeout would make
    # it two, and an answer would break it.
    pause.note_timeout(setup.clock.now)
    before = copy.deepcopy(vars(pause))
    assert before["row"] == 1
    for _ in range(3):
        setup.robot.errors["control"] = [ControlTimeout("a control request timed out")]
        assert await send(setup) == ControlResult("timeout")
        later(setup)
    assert vars(pause) == before
    # Nor is an answer a proof that breaks the row.
    assert await send(setup) == ControlResult("ok")
    assert vars(pause) == before


async def test_a_paused_vacuum_still_takes_a_control(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    pause = setup.manager.photos.pause
    for _ in range(3):
        pause.note_timeout(setup.clock.now)
    assert pause.paused

    assert await send(setup) == ControlResult("ok")


async def test_nothing_is_sent_on_an_update_a_reconnect_or_a_reload(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    await setup.poll()
    await setup.poll(ACTIVE)
    set_update_success(setup.core, False)
    set_update_success(setup.core, True)
    await setup.settle()
    await setup.reload()
    await setup.poll()

    assert setup.robot.sent == []
    assert setup.core.refreshes == 0


# Who may be asked


async def test_an_unavailable_vacuum_is_unavailable(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    allow("app_segment_clean")
    set_update_success(setup.core, False)

    assert await send(setup) == ControlResult("unavailable")
    assert setup.robot.sent == []
    assert (
        LINE.format("rooms", "unavailable (last core update failed)") in caplog.messages
    )


async def test_a_stopped_manager_is_unavailable(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    await setup.manager.async_stop()

    assert await send(setup) == ControlResult("unavailable")
    assert setup.robot.sent == []


# The slot


def spacing(monkeypatch: pytest.MonkeyPatch, seconds: float) -> None:
    """Another spacing of controls: the wait for it runs on the real clock."""
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", seconds)


async def test_a_second_control_waits_for_the_rest_of_the_spacing(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The manager's clock stands still here: the wait is the loop's real one."""
    assert CONTROL_SPACING_SECONDS == 2
    spacing(monkeypatch, SHORT_SPACING * 2)
    allow("app_segment_clean")
    loop = asyncio.get_running_loop()
    robot_send = setup.robot.async_send
    went: list[float] = []

    async def timed(command: str, params: Any, *, once: bool = False) -> object:
        went.append(loop.time())
        return await robot_send(command, params, once=once)

    monkeypatch.setattr(setup.robot, "async_send", timed)
    assert await send(setup) == ControlResult("ok")

    # Half of the spacing passed: only the rest is waited for.
    setup.clock.now += SHORT_SPACING
    asked = loop.time()
    second = started(setup)
    await steps()
    assert not second.done()
    assert setup.manager.job_in_flight == "control"
    assert WAITS.format(SHORT_SPACING) in caplog.messages

    # The slot is taken while it waits: a third one is not queued.
    assert await send(setup) == ControlResult("busy")
    assert LINE.format("rooms", "busy (another control in flight)") in caplog.messages

    assert await second == ControlResult("ok")
    assert went[1] - asked >= SHORT_SPACING - CLOCK_RESOLUTION
    assert sent(setup) == ["app_segment_clean"] * 2
    assert setup.manager.job_in_flight is None


async def test_a_control_past_the_spacing_does_not_wait_for_it(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    spacing(monkeypatch, ENDLESS_SPACING)
    allow("app_segment_clean")
    assert await send(setup) == ControlResult("ok")

    setup.clock.now += ENDLESS_SPACING
    assert await send(setup) == ControlResult("ok")
    assert not [
        message for message in caplog.messages if " after the last one" in message
    ]


async def test_the_spacing_and_a_read_in_flight_share_one_budget(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    budget = SHORT_SPACING * 2
    spacing(monkeypatch, SHORT_SPACING)
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", budget)
    allow("app_segment_clean")
    assert await send(setup) == ControlResult("ok")
    read: asyncio.Future[None] = asyncio.get_running_loop().create_future()
    monkeypatch.setattr(setup.manager, "_photo_task", read)
    # How long the read may be waited for: what the spacing left of the budget.
    lefts: list[float] = []
    wait = asyncio.wait

    async def spied(tasks: Any, *, timeout: float | None = None) -> Any:  # noqa: ASYNC109 - asyncio's own
        if timeout is not None:
            lefts.append(timeout)
        return await wait(tasks, timeout=timeout)

    monkeypatch.setattr(asyncio, "wait", spied)
    loop = asyncio.get_running_loop()
    asked = loop.time()

    try:
        assert await send(setup) == ControlResult("busy")
    finally:
        read.set_result(None)

    assert loop.time() - asked >= budget - CLOCK_RESOLUTION
    assert all(left <= budget - SHORT_SPACING + CLOCK_RESOLUTION for left in lefts)
    assert (
        LINE.format("rooms", "busy (obstacle photo request in flight)")
        in caplog.messages
    )
    assert sent(setup) == ["app_segment_clean"]


async def test_stop_ends_the_wait_for_the_spacing_at_once(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Not at the end of the spacing: ``send`` gives up long before that."""
    spacing(monkeypatch, ENDLESS_SPACING)
    allow("app_segment_clean")
    assert await send(setup) == ControlResult("ok")
    waiting = started(setup)
    await steps()
    assert not waiting.done()

    await setup.manager.async_stop()

    assert await waiting == ControlResult("unavailable")
    assert LINE.format("rooms", "unavailable (stopping)") in caplog.messages
    assert sent(setup) == ["app_segment_clean"]
    assert setup.manager.job_in_flight is None


async def test_core_lost_during_the_wait_for_the_spacing_is_unavailable(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    spacing(monkeypatch, SHORT_SPACING)
    allow("app_segment_clean")
    assert await send(setup) == ControlResult("ok")
    waiting = started(setup)
    await steps()
    assert not waiting.done()

    set_update_success(setup.core, False)

    assert await waiting == ControlResult("unavailable")
    assert (
        LINE.format("rooms", "unavailable (last core update failed)") in caplog.messages
    )
    assert sent(setup) == ["app_segment_clean"]
    assert setup.manager.job_in_flight is None


async def test_a_caller_that_goes_away_during_the_spacing_frees_the_slot(
    setup: Setup, allow: Callable[..., CommandRule], monkeypatch: pytest.MonkeyPatch
) -> None:
    """The client's request is cancelled: nothing goes, the next one is taken."""
    spacing(monkeypatch, ENDLESS_SPACING)
    allow("app_segment_clean")
    assert await send(setup) == ControlResult("ok")
    waiting = started(setup)
    await steps()
    assert setup.manager.job_in_flight == "control"

    waiting.cancel()
    await steps()

    assert waiting.cancelled()
    assert setup.manager.job_in_flight is None
    assert sent(setup) == ["app_segment_clean"]
    setup.clock.now += ENDLESS_SPACING
    assert await send(setup) == ControlResult("ok")
    assert sent(setup) == ["app_segment_clean"] * 2


async def test_a_control_while_another_is_in_flight_is_busy(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    allow("app_segment_clean")
    first = held_control(setup)
    await steps()
    assert setup.manager.job_in_flight == "control"

    assert await send(setup) == ControlResult("busy")
    assert LINE.format("rooms", "busy (another control in flight)") in caplog.messages

    await setup.release()
    assert await first == ControlResult("ok")
    assert sent(setup) == ["app_segment_clean"]
    assert setup.manager.job_in_flight is None


# The waiting place


WAITS_FOR = f"Control of {SHORT} waits for {{}}"


async def test_setting_waits_for_another_control(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """It goes once, the whole spacing after the first one ended."""
    spacing(monkeypatch, SHORT_SPACING)
    allow("app_segment_clean", waits=True)
    first = held_control(setup)
    await steps()
    second = started(setup)
    await steps()
    assert not second.done()
    assert WAITS_FOR.format("another control") in caplog.messages
    assert sent(setup) == ["app_segment_clean"]

    loop = asyncio.get_running_loop()
    ended = loop.time()
    assert setup.robot.gate is not None
    setup.robot.gate.set()
    setup.robot.gate = None
    assert await first == ControlResult("ok")
    assert sent(setup) == ["app_segment_clean"]
    assert await second == ControlResult("ok")

    assert loop.time() - ended >= SHORT_SPACING - CLOCK_RESOLUTION
    assert WAITS.format(SHORT_SPACING) in caplog.messages
    assert sent(setup) == ["app_segment_clean"] * 2
    assert setup.manager.job_in_flight is None


async def test_setting_gives_up_waiting_at_the_end_of_its_budget(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    assert CONTROL_WAIT_SECONDS == 5
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.05)
    allow("app_segment_clean", waits=True)
    first = held_control(setup)
    await steps()

    assert await send(setup) == ControlResult("busy")

    assert LINE.format("rooms", "busy (another control in flight)") in caplog.messages
    await setup.release()
    assert await first == ControlResult("ok")
    assert sent(setup) == ["app_segment_clean"]
    assert setup.manager.job_in_flight is None


async def test_the_wait_for_the_slot_uses_up_the_budget_of_the_reads(
    setup: Setup, allow: Callable[..., CommandRule], monkeypatch: pytest.MonkeyPatch
) -> None:
    """One budget from the arrival: a read after the wait gets no new one."""
    budget = SHORT_SPACING * 2
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", budget)
    spacing(monkeypatch, 0)
    allow("app_segment_clean", waits=True)
    first = held_control(setup)
    await steps()
    loop = asyncio.get_running_loop()
    asked = loop.time()
    second = started(setup)
    await asyncio.sleep(SHORT_SPACING)
    read: asyncio.Future[None] = loop.create_future()
    monkeypatch.setattr(setup.manager, "_photo_task", read)
    assert setup.robot.gate is not None
    setup.robot.gate.set()
    setup.robot.gate = None
    assert await first == ControlResult("ok")

    try:
        assert await second == ControlResult("busy")
        assert loop.time() - asked < budget + SHORT_SPACING / 2
    finally:
        read.set_result(None)


async def test_second_waiter_is_busy(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    spacing(monkeypatch, 0)
    allow("app_segment_clean", waits=True)
    first = held_control(setup)
    await steps()
    second = started(setup)
    await steps()

    assert await send(setup) == ControlResult("busy")

    assert LINE.format("rooms", "busy (another control waits)") in caplog.messages
    await setup.release()
    assert await first == await second == ControlResult("ok")
    assert sent(setup) == ["app_segment_clean"] * 2


@pytest.mark.parametrize(
    "action", sorted(action for action, rule in COMMANDS.items() if not rule.waits)
)
async def test_start_is_refused_while_a_control_runs(
    setup: Setup, caplog: pytest.LogCaptureFixture, action: str
) -> None:
    """The real rows: at once, so that nothing is done later or twice."""
    ends = asyncio.Event()
    running = asyncio.ensure_future(setup.manager.async_control(ends.wait))
    await steps()

    answer = started(setup, action)
    await steps()

    assert answer.done()
    assert await answer == ControlResult("busy")
    assert LINE.format(action, "busy (another control in flight)") in caplog.messages
    ends.set()
    await running
    assert sent(setup) == []


@pytest.mark.parametrize("waits", [True, False])
async def test_start_waits_for_a_card_read(
    setup: Setup,
    allow: Callable[..., CommandRule],
    caplog: pytest.LogCaptureFixture,
    waits: bool,
) -> None:
    """A read for the card holds no start back but for its own length."""
    allow("app_segment_clean", waits=waits)
    ends = asyncio.Event()
    read = asyncio.ensure_future(
        setup.manager.async_control(ends.wait, kind="cleaning order read")
    )
    await steps()
    # Another read for the card waits too, and goes after the start.
    other = AsyncMock(return_value="read")
    asked = asyncio.ensure_future(
        setup.manager.async_control(other, kind="cleaning sequence read")
    )
    await steps()
    assert not asked.done()
    waiting = started(setup)
    await steps()
    assert not waiting.done()
    assert WAITS_FOR.format("cleaning order read") in caplog.messages

    ends.set()

    assert await waiting == ControlResult("ok")
    assert await read is True
    assert await asked == "read"
    # The read is no control: nothing is spaced from it.
    assert not [m for m in caplog.messages if " after the last one" in m]


async def test_stop_ends_the_wait_for_another_control(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    """At once, also when the control that holds the slot is slow to be cancelled."""
    allow("app_segment_clean", waits=True)
    ends = asyncio.Event()

    async def slow() -> None:
        with contextlib.suppress(asyncio.CancelledError):
            await ends.wait()
        await ends.wait()

    holder = asyncio.ensure_future(setup.manager.async_control(slow))
    await steps()
    waiting = started(setup)
    await steps()

    await setup.manager.async_stop()
    await steps()

    assert waiting.done()
    assert await waiting == ControlResult("unavailable")
    assert LINE.format("rooms", "unavailable (stopping)") in caplog.messages
    ends.set()
    await holder
    assert sent(setup) == []
    assert setup.manager.job_in_flight is None


@pytest.mark.parametrize("in_time", [True, False])
async def test_core_lost_during_the_wait_for_another_control_is_unavailable(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    in_time: bool,
) -> None:
    if not in_time:
        monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.05)
    allow("app_segment_clean", waits=True)
    first = held_control(setup)
    await steps()
    waiting = started(setup)
    await steps()

    set_update_success(setup.core, False)
    if not in_time:
        assert await waiting == ControlResult("unavailable")
    await setup.release()

    assert await waiting == ControlResult("unavailable")
    await first
    assert sent(setup) == ["app_segment_clean"]
    assert setup.manager.job_in_flight is None


async def test_a_caller_that_goes_away_frees_the_waiting_place(
    setup: Setup, allow: Callable[..., CommandRule], monkeypatch: pytest.MonkeyPatch
) -> None:
    spacing(monkeypatch, 0)
    allow("app_segment_clean", waits=True)
    first = held_control(setup)
    await steps()
    gone = started(setup)
    await steps()

    gone.cancel()
    await steps()
    assert gone.cancelled()
    # The slot is still the first one's, and the place is free again.
    assert setup.manager.job_in_flight == "control"
    second = started(setup)
    await steps()
    assert not second.done()

    await setup.release()
    assert await first == await second == ControlResult("ok")
    assert sent(setup) == ["app_segment_clean"] * 2


async def test_nothing_slips_in_before_the_waiter(
    setup: Setup, allow: Callable[..., CommandRule], monkeypatch: pytest.MonkeyPatch
) -> None:
    spacing(monkeypatch, 0)
    allow("app_segment_clean", waits=True)
    photos_due(setup)
    setup.robot.current = make_timeline(1, BASE)
    first = held_control(setup)
    await steps()
    assert await setup.poll(ACTIVE) == []
    second = started(setup)
    await steps()
    first_done: list[object] = []
    read = AsyncMock()

    async def card_read() -> None:
        # In the turn the first one ends: the slot is not seen free.
        await first
        first_done.append(
            await setup.manager.async_control(read, kind="cleaning order read")
        )

    asking = asyncio.ensure_future(card_read())
    before = len(setup.robot.requests)
    await setup.release()

    assert await second == ControlResult("ok")
    await asking
    await setup.settle()
    after = setup.robot.requests[before:]
    assert after[0] == "control app_segment_clean"
    assert after[1] == "live"
    assert f"photo {IDS[0]}" in after
    assert first_done == [
        manager_module.ControlSlotRefusal("busy", "another control in flight")
    ]
    read.assert_not_called()


async def slot_works(setup: Setup) -> None:
    """The slot is not lost: a due live read goes, and then a control."""
    assert setup.manager.job_in_flight is None
    assert await setup.poll(ACTIVE) == ["live"]
    assert await send(setup) == ControlResult("ok")
    await setup.settle()


@pytest.mark.parametrize("release_first", [True, False])
async def test_waiter_cancelled_as_the_slot_is_handed_over(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    release_first: bool,
) -> None:
    spacing(monkeypatch, 0)
    allow("app_segment_clean", waits=True)
    setup.robot.current = make_timeline(1, BASE)
    first = held_control(setup)
    await steps()
    waiting = started(setup)
    await steps()
    release = setup.manager._control_release
    ended: list[float] = []

    def both(**kwargs: Any) -> None:
        monkeypatch.setattr(setup.manager, "_control_release", release)
        ended.append(setup.clock.now)
        if not release_first:
            waiting.cancel()
        release(**kwargs)
        if release_first:
            waiting.cancel()
        setup.clock.now += 1

    monkeypatch.setattr(setup.manager, "_control_release", both)
    await setup.release()

    assert await first == ControlResult("ok")
    assert waiting.cancelled()
    assert sent(setup) == ["app_segment_clean"]
    # The spacing counts from the control that ran, not from the one that left.
    assert setup.manager._control_ended == ended[0]
    await slot_works(setup)


@pytest.mark.parametrize("release_first", [True, False])
async def test_waiter_times_out_as_the_slot_is_handed_over(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    release_first: bool,
) -> None:
    """The timeout ends the wait, but the slot is its own: it goes on."""
    spacing(monkeypatch, 0)
    allow("app_segment_clean", waits=True)
    setup.robot.current = make_timeline(1, BASE)
    timed_out: asyncio.Future[None] = asyncio.get_running_loop().create_future()
    wait = asyncio.wait

    async def timing_out(tasks: Any, *, timeout: float | None = None) -> Any:  # noqa: ASYNC109 - asyncio's own
        if setup.manager._control_waiter in tasks:
            await timed_out
            return set(), tasks
        return await wait(tasks, timeout=timeout)

    monkeypatch.setattr(asyncio, "wait", timing_out)
    first = held_control(setup)
    await steps()
    waiting = started(setup)
    await steps()
    release = setup.manager._control_release

    def both(**kwargs: Any) -> None:
        monkeypatch.setattr(setup.manager, "_control_release", release)
        if not release_first:
            timed_out.set_result(None)
        release(**kwargs)
        if release_first:
            timed_out.set_result(None)

    monkeypatch.setattr(setup.manager, "_control_release", both)
    await setup.release()

    assert await first == await waiting == ControlResult("ok")
    assert sent(setup) == ["app_segment_clean"] * 2
    await slot_works(setup)


async def test_a_background_history_read_is_abandoned(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    allow("app_segment_clean")
    setup.robot.ids = [OLDER]
    assert await setup.hold("record") == [f"record {OLDER}"]
    fill = setup.manager._history_task
    assert fill is not None

    assert await send(setup) == ControlResult("ok")

    assert fill.cancelling() or fill.cancelled()
    assert f"Abandoning the record request of {SHORT}: control" in caplog.messages
    await setup.release()


async def test_the_control_goes_only_once_the_abandoned_read_is_cancelled(
    setup: Setup, allow: Callable[..., CommandRule], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Never two requests of ours at once: the history read cleans up first."""
    allow("app_segment_clean")
    setup.robot.ids = [OLDER]
    assert await setup.hold("record") == [f"record {OLDER}"]
    fill = setup.manager._history_task
    assert fill is not None
    robot_send = setup.robot.async_send
    read_done: list[bool] = []

    async def checked(command: str, params: Any, *, once: bool = False) -> object:
        read_done.append(fill.done())
        return await robot_send(command, params, once=once)

    monkeypatch.setattr(setup.robot, "async_send", checked)

    assert await send(setup) == ControlResult("ok")

    assert read_done == [True]
    await setup.release()


async def test_an_abandoned_read_that_does_not_end_makes_the_control_busy(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.05)
    allow("app_segment_clean")
    gate = asyncio.Event()

    async def stubborn() -> None:
        try:
            await asyncio.sleep(3600)
        except asyncio.CancelledError:
            await gate.wait()  # its own request is slow to be cancelled

    read = asyncio.ensure_future(stubborn())
    await steps()
    setup.manager._history_task = read

    assert await send(setup) == ControlResult("busy")

    assert setup.robot.sent == []
    assert setup.manager._history_task is None
    assert (
        LINE.format("rooms", "busy (abandoned history request in flight)")
        in caplog.messages
    )
    gate.set()
    await read


type Stubborn = Callable[[], tuple[asyncio.Event, asyncio.Task[None]]]


@pytest.fixture
def stubborn(setup: Setup) -> Iterator[Stubborn]:
    """Put a history request in flight that ends only at its event, not on a cancel."""
    ends = asyncio.Event()

    async def request() -> None:
        while not ends.is_set():
            with contextlib.suppress(asyncio.CancelledError):
                await ends.wait()

    def start() -> tuple[asyncio.Event, asyncio.Task[None]]:
        task = asyncio.ensure_future(request())
        setup.manager._history_task = task
        task.add_done_callback(setup.manager._history_done)
        return ends, task

    yield start
    ends.set()  # also after a failed test, whose stop would wait for it


async def test_abandoned_history_request_keeps_the_slot(
    setup: Setup,
    stubborn: Stubborn,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """After ``busy`` nothing starts beside the request that has not ended yet."""
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.05)
    spacing(monkeypatch, 0)
    allow("app_segment_clean")
    manager = setup.manager
    photos_due(setup)
    setup.robot.current = make_timeline(1, BASE)
    ends, _ = stubborn()
    await steps()

    assert await send(setup) == ControlResult("busy")
    before = list(setup.robot.requests)

    assert manager.job_in_flight == "abandoned history"
    # A live read, a photo and a record are due at the update.
    setup.robot.ids = [OLDER]
    setup.robot.gate = asyncio.Event()  # nothing is held: poll() must not settle
    assert await setup.poll(ACTIVE) == []
    # What a client asks for, and what waits its turn.
    busy = "abandoned history request in flight"
    assert manager._tap_busy() == busy
    assert manager._core_refresh_blocker() == busy
    assert manager._dock_map_blocker() == busy
    read = AsyncMock()
    answer = await manager.async_control(read, kind="cleaning sequence read")
    assert answer == manager_module.ControlSlotRefusal("busy", busy)
    read.assert_not_called()
    # A second control waits for it, and gives up as well.
    assert await send(setup) == ControlResult("busy")
    assert caplog.messages.count(LINE.format("rooms", f"busy ({busy})")) == 2
    assert setup.robot.requests == before
    ended = f"Abandoned history request of {SHORT} ended"
    assert ended not in caplog.messages

    ends.set()
    await steps()

    # What is due starts at once, without an update of core.
    assert setup.robot.requests[len(before)] == "live"
    assert ended in caplog.messages
    setup.robot.gate = None
    await setup.settle()
    assert manager.job_in_flight is None


async def test_past_map_waits_for_the_abandoned_history_request(
    setup: Setup,
    stubborn: Stubborn,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    allow("app_segment_clean")
    setup.robot.ids = [OLDER]
    assert await setup.poll() == [f"record {OLDER}"]
    assert await setup.poll() == [f"timeline {OLDER}"]
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.05)
    ends, _ = stubborn()
    await steps()
    assert await send(setup) == ControlResult("busy")
    setup.robot.supports_past_maps = True

    answer = await setup.manager.async_past_map(OLDER)

    assert answer.status == "busy"
    assert answer.reason == "abandoned history request in flight"
    # Nor does the background ask for it.
    started_reads: list[int] = []
    monkeypatch.setattr(
        setup.manager, "_next_past_map", lambda: started_reads.append(OLDER)
    )
    setup.manager._schedule_past_maps()
    assert started_reads == []
    setup.robot.supports_past_maps = False
    ends.set()
    await setup.settle()


async def test_abandoned_history_request_that_ends_in_time_is_not_logged(
    setup: Setup,
    stubborn: Stubborn,
    allow: Callable[..., CommandRule],
    caplog: pytest.LogCaptureFixture,
) -> None:
    allow("app_segment_clean")
    ends, _ = stubborn()
    await steps()
    waiting = started(setup)
    await steps()
    assert not waiting.done()

    ends.set()

    assert await waiting == ControlResult("ok")
    assert setup.manager.job_in_flight is None
    assert f"Abandoned history request of {SHORT} ended" not in caplog.messages


async def test_abandoned_history_request_outlives_a_caller_that_goes_away(
    setup: Setup, stubborn: Stubborn, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    setup.robot.current = make_timeline(1, BASE)
    ends, _ = stubborn()
    await steps()
    waiting = started(setup)
    await steps()

    waiting.cancel()
    await steps()

    assert waiting.cancelled()
    assert setup.manager.job_in_flight == "abandoned history"
    setup.robot.gate = asyncio.Event()
    assert await setup.poll(ACTIVE) == []
    ends.set()
    await steps()
    assert setup.robot.requests[-1] == "live"
    setup.robot.gate = None
    await setup.settle()
    assert setup.manager.job_in_flight is None


async def test_stop_waits_for_the_abandoned_history_request(
    setup: Setup,
    stubborn: Stubborn,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.05)
    allow("app_segment_clean")
    setup.robot.current = make_timeline(1, BASE)
    ends, request = stubborn()
    await steps()
    assert await send(setup) == ControlResult("busy")
    before = list(setup.robot.requests)

    stopping = asyncio.ensure_future(setup.manager.async_stop())
    await steps()
    assert not stopping.done()
    ends.set()
    async with asyncio.timeout(ANSWER_SECONDS):
        await stopping

    assert request.done()
    assert setup.robot.requests == before
    assert setup.manager.job_in_flight is None


async def test_core_lost_while_the_control_waited_too_long_is_unavailable(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Not busy: once core lost the vacuum, the read still in flight is moot."""
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.05)
    allow("app_segment_clean")
    gate = asyncio.Event()
    read = asyncio.ensure_future(gate.wait())
    setup.manager._photo_task = read
    waiting = started(setup)
    await steps()

    set_update_success(setup.core, False)

    assert await waiting == ControlResult("unavailable")
    assert setup.robot.sent == []
    assert (
        LINE.format("rooms", "unavailable (last core update failed)") in caplog.messages
    )
    gate.set()
    await read
    setup.manager._photo_task = None


@pytest.mark.parametrize(
    ("slot", "kind"),
    [
        ("_task", "live timeline read"),
        ("_photo_task", "obstacle photo request"),
        ("_map_task", "past map request"),
        ("_history_task", "record on demand"),
    ],
)
async def test_a_read_in_flight_is_waited_for_then_busy(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    slot: str,
    kind: str,
) -> None:
    """A read the control must not abandon: waited for, at most for a while."""
    assert CONTROL_WAIT_SECONDS == 5
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.05)
    allow("app_segment_clean")
    manager = setup.manager
    gate = asyncio.Event()
    read = asyncio.ensure_future(gate.wait())
    setattr(manager, slot, read)
    manager._history_on_demand = slot == "_history_task"

    assert await send(setup) == ControlResult("busy")

    assert not read.done()
    assert setup.robot.sent == []
    assert LINE.format("rooms", f"busy ({kind} in flight)") in caplog.messages
    gate.set()
    await read
    setattr(manager, slot, None)
    manager._history_on_demand = False
    # A control that waited and gave up is spaced like any other.
    spacing(monkeypatch, 0.05)
    assert await send(setup) == ControlResult("ok")
    assert [message for message in caplog.messages if " after the last one" in message]


@pytest.mark.parametrize("slot", ["_task", "_photo_task", "_map_task"])
async def test_a_read_that_ends_in_time_lets_the_control_go(
    setup: Setup, allow: Callable[..., CommandRule], slot: str
) -> None:
    allow("app_segment_clean")
    gate = asyncio.Event()
    read = asyncio.ensure_future(gate.wait())
    setattr(setup.manager, slot, read)
    waiting = started(setup)
    await steps()
    assert not waiting.done()
    assert setup.robot.sent == []

    gate.set()
    assert await waiting == ControlResult("ok")
    setattr(setup.manager, slot, None)


async def test_a_live_read_is_waited_for_and_starts_nothing_after_it(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    """The read's done callback sees the slot taken and starts no request."""
    allow("app_segment_clean")
    setup.robot.ids = [OLDER]
    setup.robot.current = make_timeline(1, BASE)
    assert await setup.hold("live", values=ACTIVE) == ["live"]
    waiting = started(setup)
    await steps()
    assert not waiting.done()
    assert setup.manager.job_in_flight == "control"

    setup.robot.gate.set()
    setup.robot.gate = None
    setup.robot.held = set()
    assert await waiting == ControlResult("ok")

    # The read answered; the record that was due waited for the control.
    requests = setup.robot.requests
    assert requests[requests.index("live") + 1] == "control app_segment_clean"
    assert any("control in flight" in message for message in caplog.messages), (
        caplog.messages
    )
    await setup.settle()


async def test_no_read_starts_while_a_control_is_in_flight(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    setup.robot.ids = [OLDER]
    setup.robot.current = make_timeline(1, BASE)
    control_task = held_control(setup)
    await steps()

    assert await setup.poll(ACTIVE) == []
    assert await setup.poll(ACTIVE, seconds=60) == []
    assert await setup.poll(IDLE, seconds=60) == []

    await setup.release()
    assert await control_task == ControlResult("ok")


async def test_after_a_control_the_due_live_read_starts_without_a_core_update(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    setup.robot.current = make_timeline(1, BASE)
    assert await setup.poll(ACTIVE) == ["live"]
    control_task = held_control(setup)
    await steps()
    # Due by the throttle, but held back by the control.
    assert await setup.poll(ACTIVE, seconds=30) == []

    assert await setup.release() == ["live"]
    assert await control_task == ControlResult("ok")


async def test_a_record_on_demand_and_a_past_map_open_are_told_busy(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    allow("app_segment_clean")
    setup.robot.ids = [OLDER]
    assert await setup.poll() == [f"record {OLDER}"]
    assert await setup.poll() == [f"timeline {OLDER}"]
    newer = OLDER + 3000
    setup.robot.ids = [newer, OLDER]
    control_task = held_control(setup)
    await steps()
    # The robot lists the newer one now; the update asks nothing.
    assert await setup.poll() == []

    assert await setup.manager.async_get_record(newer) is None
    assert (
        f"Record {newer} of {SHORT} not requested: control in flight" in caplog.messages
    )
    setup.robot.supports_past_maps = True
    answer = await setup.manager.async_past_map(OLDER)
    assert (answer.status, answer.reason) == ("busy", "control in flight")
    assert setup.robot.requests[-1] == "control app_segment_clean"

    setup.robot.supports_past_maps = False
    await setup.release()
    assert await control_task == ControlResult("ok")


def photos_due(setup: Setup) -> None:
    """Opt in: the map holds obstacle photos, which are saved (the option is on)."""
    setup.robot.refs = [ObstaclePhotoRef(photo_id, 49) for photo_id in IDS]


async def test_no_photo_starts_on_an_update_while_a_control_is_in_flight(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    photos_due(setup)
    control_task = held_control(setup)
    await steps()

    assert await setup.poll() == []

    # The photos were due all along: they go as the slot is freed, one by one,
    # without waiting for core's next update.
    assert await setup.release() == [f"photo {photo_id}" for photo_id in IDS]
    assert await control_task == ControlResult("ok")


async def test_a_photo_that_ends_while_a_control_waits_chains_no_photo(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    """The photo's done callback sees the slot taken: the control goes next."""
    allow("app_segment_clean")
    photos_due(setup)
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    waiting = started(setup)
    await steps()
    assert not waiting.done()

    assert setup.robot.gate is not None
    setup.robot.gate.set()
    setup.robot.gate = None
    setup.robot.held = set()
    assert await waiting == ControlResult("ok")
    await setup.settle()

    # The control went right after the photo; the next photos only after it,
    # as the slot was freed.
    requests = setup.robot.requests
    assert requests[requests.index(f"photo {IDS[0]}") + 1 :] == [
        "control app_segment_clean",
        *(f"photo {photo_id}" for photo_id in IDS[1:]),
    ]


async def test_a_vacuum_lost_while_the_control_waits_is_unavailable(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    """Core's update fails while a live read holds the control: nothing is sent."""
    allow("app_segment_clean")
    assert await setup.hold("live", values=ACTIVE) == ["live"]
    waiting = started(setup)
    await steps()
    assert not waiting.done()

    set_update_success(setup.core, False)
    assert setup.robot.gate is not None
    setup.robot.gate.set()  # the live read ends: the control would go now
    setup.robot.gate = None
    setup.robot.held = set()

    assert await waiting == ControlResult("unavailable")
    assert setup.robot.sent == []
    assert setup.manager.job_in_flight is None
    assert (
        LINE.format("rooms", "unavailable (last core update failed)") in caplog.messages
    )


async def test_a_tap_is_told_busy_while_a_control_is_in_flight(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    control_task = held_control(setup)
    await steps()

    assert setup.manager._tap_busy() == "control in flight"

    await setup.release()
    assert await control_task == ControlResult("ok")


async def test_stop_cancels_a_waiting_control(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    allow("app_segment_clean")
    assert await setup.hold("live", values=ACTIVE) == ["live"]
    waiting = started(setup)
    await steps()

    setup.robot.gate.set()  # the read ends with the stop anyway
    await setup.manager.async_stop()

    assert await waiting == ControlResult("unavailable")
    assert setup.robot.sent == []
    assert LINE.format("rooms", "unavailable (stopping)") in caplog.messages


async def test_stop_does_not_wait_for_a_sent_control(
    setup: Setup, allow: Callable[..., CommandRule], caplog: pytest.LogCaptureFixture
) -> None:
    """A command that went out may have been carried out: timeout, not unavailable."""
    allow("app_segment_clean")
    control_task = held_control(setup)
    await steps()
    assert sent(setup) == ["app_segment_clean"]

    async with asyncio.timeout(ANSWER_SECONDS):
        await setup.manager.async_stop()

    assert await control_task == ControlResult("timeout")
    assert setup.core.refreshes == 0
    assert LINE.format("rooms", "timeout (stopped after sending)") in caplog.messages


async def test_a_caller_that_goes_away_leaves_the_control_running(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    control_task = held_control(setup)
    await steps()
    control_task.cancel()
    await steps()
    assert setup.manager.job_in_flight == "control"

    await setup.release()
    assert setup.manager.job_in_flight is None
    assert setup.core.refreshes == 1


async def test_a_caller_that_goes_away_while_waiting_frees_the_slot(
    setup: Setup, allow: Callable[..., CommandRule]
) -> None:
    allow("app_segment_clean")
    assert await setup.hold("live", values=ACTIVE) == ["live"]
    waiting = started(setup)
    await steps()
    waiting.cancel()
    await steps()

    assert setup.manager.job_in_flight == "live timeline"
    await setup.release()
    assert setup.robot.sent == []


async def test_a_cancellation_inside_the_slot_is_not_answered(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A stop cancels the task: it propagates, never an unavailable or a timeout."""
    allow("app_segment_clean")

    async def cancelled(_job: object, *, waits: bool) -> object:
        raise asyncio.CancelledError

    monkeypatch.setattr(setup.manager, "async_control", cancelled)
    with pytest.raises(asyncio.CancelledError):
        await async_control(setup.manager, "rooms", DATA)

    assert setup.robot.sent == []
    assert not [m for m in caplog.messages if m.startswith("Control rooms of")]


async def test_a_control_that_cannot_start_frees_the_slot(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    allow("app_segment_clean")
    monkeypatch.setattr(
        setup.entry, "async_create_background_task", Mock(side_effect=RuntimeError)
    )
    assert await send(setup) == ControlResult("unavailable")
    assert setup.robot.sent == []
    assert setup.manager.job_in_flight is None
    assert (
        LINE.format("rooms", "unavailable (not started: RuntimeError)")
        in caplog.messages
    )


async def test_the_requests_after_a_control_that_fail_are_logged(
    setup: Setup,
    allow: Callable[..., CommandRule],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Each is logged on its own; one that fails holds the next ones not back."""
    allow("app_segment_clean")
    called: list[str] = []

    def broken(name: str) -> Callable[..., None]:
        def run(*_args: Any) -> None:
            called.append(name)
            raise ZeroDivisionError

        return run

    for name in ("_schedule", "_schedule_photos", "_schedule_history"):
        monkeypatch.setattr(setup.manager, name, broken(name))

    assert await send(setup) == ControlResult("ok")
    assert called == ["_schedule", "_schedule_photos", "_schedule_history"]
    for kind in ("Live timeline read", "Obstacle photo request", "History request"):
        assert (
            f"{kind} of {SHORT} after the control skipped: ZeroDivisionError"
            in caplog.messages
        )
    assert setup.manager._photo_failed
    setup.manager._photo_failed = False


# The source


def _api(send: AsyncMock, **features: Any) -> SimpleNamespace:
    return SimpleNamespace(
        command=SimpleNamespace(send=send),
        device_features=SimpleNamespace(**features),
    )


async def test_the_source_sends_over_core_s_command_channel() -> None:
    send = AsyncMock(return_value=["ok"])
    source = RawCommandSource(_api(send))

    assert await source.async_send("app_segment_clean", [16]) == ["ok"]
    send.assert_awaited_once_with("app_segment_clean", [16])


@pytest.mark.parametrize(
    ("error", "raised"),
    [
        (RoborockException("Command timed out after 10.0s"), ControlTimeout),
        (RoborockTimeout("timed out"), ControlTimeout),
        (RoborockException({"code": -10007, "message": "invalid status"}), None),
        (RoborockException("Failed to publish MQTT message: x"), RoborockException),
    ],
)
async def test_the_source_tells_a_timeout_and_the_robot_s_answer_apart(
    error: Exception, raised: type[Exception] | None
) -> None:
    source = RawCommandSource(_api(AsyncMock(side_effect=error)))
    with pytest.raises(raised or ControlAnswerError) as caught:
        await source.async_send("app_segment_clean", [16])
    assert type(caught.value) is (raised or ControlAnswerError)
    if raised is None:
        # The type only: the robot's message may hold anything.
        assert str(caught.value) == "RoborockException"
    if raised is ControlTimeout:
        assert issubclass(ControlTimeout, RobotTimeout)
        assert str(caught.value) == "a control request timed out"


def test_the_source_reads_the_features_of_the_controls() -> None:
    flags = {field.name: True for field in dataclasses.fields(CleanModeFeatures)}
    source = RawCommandSource(
        _api(
            AsyncMock(),
            **flags,
            feature_info=[111, 114, 118],
            is_exact_custom_mode_supported=True,
            is_order_clean_supported=True,
        ),
        "roborock.x.a144",
    )
    assert source.features() == ControlFeatures(
        segment_clean_options=True,
        # The Saros 10R has the custom mode and no gentle suction.
        clean_modes=dataclasses.replace(
            CleanModeFeatures(**flags), is_soft_clean_mode_supported=False
        ),
        model="roborock.x.a144",
        is_exact_custom_mode_supported=True,
        is_order_clean_supported=True,
    )


@pytest.mark.parametrize(
    ("model", "custom", "soft"),
    [
        # The models of the library's pull request 1055 that core's release
        # does not list: no custom mode, and the gentle suction.
        ("roborock.vacuum.a144", True, False),
        ("roborock.vacuum.a19", False, True),
        # A model the library does not know, or none: the library's own value.
        ("roborock.vacuum.zz9", "library", "library"),
        (None, "library", "library"),
    ],
)
@pytest.mark.parametrize("library", [True, False])
def test_the_model_lists_decide_the_custom_and_the_gentle_mode(
    model: str | None, custom: object, soft: object, library: bool
) -> None:
    source = RawCommandSource(
        _api(
            AsyncMock(),
            is_custom_mode_supported=library,
            is_soft_clean_mode_supported=library,
        ),
        model,
    )
    found = source.features().clean_modes
    assert found.is_custom_mode_supported is (
        library if custom == "library" else custom
    )
    assert found.is_soft_clean_mode_supported is (
        library if soft == "library" else soft
    )


@pytest.mark.parametrize(
    "features",
    [
        {},
        {
            "is_shake_mop_set_supported": 1,
            "is_clean_count_setting_supported": "yes",
            "is_exact_custom_mode_supported": 1,
            "is_order_clean_supported": 1,
            "feature_info": "114,118",
        },
        {"feature_info": [True, 114.0, "118"]},
    ],
)
def test_only_true_and_listed_ints_count_as_features(features: dict[str, Any]) -> None:
    source = RawCommandSource(_api(AsyncMock(), **features))
    assert source.features() == ControlFeatures(
        segment_clean_options=False, clean_modes=CleanModeFeatures(), model=None
    )
