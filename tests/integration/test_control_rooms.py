"""The row ``rooms``: a clean of the chosen rooms of the current map.

What the robot gets, compared with the app plugin (with robot feature 114 the
room ids as chosen and the passes, without it the bare list of ids), and
the checks the integration makes itself before anything goes: the robot waits
idle or on its dock, the map is the current one, the rooms are rooms of it, and
no custom mode on a robot whose app cleans each room with its own settings.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
from collections.abc import Mapping
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import RoborockStateCode

from custom_components.roborock_dashboard import control
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import (
    CONTROL_SPACING_SECONDS,
    START_WATCH_SECONDS,
)
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlContext,
    ControlRefused,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.parsing import MapRooms
from custom_components.roborock_dashboard.parsing.clean_modes import CleanStatus
from custom_components.roborock_dashboard.parsing.map_rooms import (
    MapFrame,
    RoomLabel,
)
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlFeatures,
    ControlTimeout,
)
from custom_components.roborock_dashboard.websocket import cleaning_payload
from tests.live_helpers import set_update_success
from tests.parsing.test_clean_modes import SAROS_10R
from tests.photo_robot import SHORT, Setup

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Control rooms of " + SHORT + ": {}"
SAROS = "roborock.vacuum.a144"
# Docked and charged, vac and mop: max, the slider at 225, standard, one pass.
DOCKED: dict[str, Any] = {
    "state": RoborockStateCode.charging,
    "in_cleaning": RoborockInCleaning.complete,
    "fan_power": 104,
    "water_box_mode": 225,
    "mop_mode": 300,
    "repeat": 1,
}
# Custom mode: the three values are custom's own codes.
CUSTOM = {"fan_power": 106, "water_box_mode": 204, "mop_mode": 302}
# The rooms of the current map (flag 0) as the card was given them.
ROOMS = MapRooms(
    map=0,
    version="0123456789abcdef",
    width=6,
    height=1,
    cells="b2c2d2",
    labels=(
        RoomLabel(16, 0.1667, 0.5),
        RoomLabel(17, 0.5, 0.5),
        RoomLabel(18, 0.8333, 0.5),
    ),
    frame=MapFrame(a=300.0, b=0.0, c=0.0, d=0.0, e=-50.0, f=0.0),
)
# The hallway, then the kitchen, each cleaned twice.
DATA: dict[str, object] = {
    "map": 0,
    "map_rooms_version": ROOMS.version,
    "segments": [18, 16],
    "repeat": 2,
}
APP_ORDERED = (
    "app_segment_clean",
    [{"clean_mop": 0, "segments": [18, 16], "repeat": 2, "clean_order_mode": 0}],
)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


def features(
    *, order: bool = True, exact: bool = True, stored: bool = True
) -> ControlFeatures:
    """A Saros 10R; ``order``: robot feature 114, ``exact``: the exact custom
    mode, ``stored``: the robot keeps its passes (the clean count setting)."""
    return ControlFeatures(
        segment_clean_options=order,
        clean_modes=dataclasses.replace(
            SAROS_10R, is_clean_count_setting_supported=stored
        ),
        model=SAROS,
        is_exact_custom_mode_supported=exact,
    )


def show_map(setup: Setup, flag: int | None, rooms: MapRooms | None) -> None:
    """Core's current map: its flag, and the rooms read from its bytes."""
    raw = object()  # other bytes: the manager reads the rooms again
    setup.robot.current_map_flag = lambda: flag  # type: ignore[method-assign]
    setup.robot.map_rooms_origin = lambda: (None, raw)  # type: ignore[attr-defined]
    setup.robot.map_rooms = lambda: rooms  # type: ignore[attr-defined]


@pytest.fixture
async def docked(setup: Setup) -> Setup:
    """A Saros 10R on its dock, map 0 with three rooms, nothing in flight."""
    setup.robot.refs = []
    setup.robot.camera = 0x400
    setup.robot.control_features = features()
    show_map(setup, 0, ROOMS)
    await setup.poll(DOCKED)
    assert setup.manager.map_rooms == ROOMS
    return setup


async def send(
    setup: Setup, data: Mapping[str, object] = DATA, action: str = "rooms"
) -> ControlResult:
    async with asyncio.timeout(5):
        return await async_control(setup.manager, action, data)


def later(setup: Setup) -> None:
    """Move the clock past the spacing of controls."""
    setup.clock.now += CONTROL_SPACING_SECONDS


def room_cleans(setup: Setup) -> list[tuple[str, object]]:
    return [item for item in setup.robot.sent if item[0] == "app_segment_clean"]


# What goes


def test_the_row_sends_only_the_room_clean() -> None:
    assert COMMANDS["rooms"].sends == frozenset({"app_segment_clean"})


async def test_with_114_the_order_and_passes_are_sent(
    docked: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await send(docked) == ControlResult("ok")
    await docked.settle()

    # As chosen (not sorted), with the passes, as the app sends it.
    assert docked.robot.sent == [APP_ORDERED]
    # One read-back by core; no status read of ours first.
    assert docked.core.refreshes == 1
    assert "sequence" not in docked.robot.requests
    assert LINE.format("2 room(s), 2 pass(es) (feature 114)") in caplog.messages
    assert LINE.format("sent (app_segment_clean)") in caplog.messages
    assert LINE.format("ok") in caplog.messages
    assert LINE.format("read back asked") in caplog.messages
    # No room id of the request is logged.
    assert not [m for m in caplog.messages if "18" in m or "16" in m]


async def test_without_114_the_bare_list(
    docked: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    docked.robot.control_features = features(order=False)

    data = {**DATA, "segments": [17, 16], "repeat": 1}
    assert await send(docked, data) == ControlResult("ok")

    assert docked.robot.sent == [("app_segment_clean", [17, 16])]
    assert docked.core.refreshes == 1
    assert (
        LINE.format("2 room(s), as the bare list (no feature 114)") in caplog.messages
    )


async def test_without_114_more_than_one_pass_is_refused(
    docked: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # The bare list carries no passes: the robot would clean once.
    docked.robot.control_features = features(order=False)

    assert await send(docked) == ControlResult("refused", "not_offered")

    assert docked.robot.sent == []
    assert (
        LINE.format("refused (not_offered: passes without feature 114)")
        in caplog.messages
    )


async def test_the_passes_of_a_room_clean_are_not_the_robot_s_setting(
    docked: Setup,
) -> None:
    # The room clean's passes are that clean's: the card's passes stay core's.
    assert await send(docked) == ControlResult("ok")

    cleaning = docked.manager.live.cleaning
    assert cleaning is not None
    passes = next(s for s in cleaning.settings if s.key == "passes")
    assert passes.current == 1


async def test_the_live_cleaning_says_whether_rooms_take_passes(
    docked: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # The card sends passes with a room clean only with feature 114.
    for takes in (False, True):
        docked.robot.control_features = features(order=takes)
        await docked.poll(DOCKED)
        await docked.poll(DOCKED)

        cleaning = docked.manager.live.cleaning
        assert cleaning is not None
        assert cleaning_payload(cleaning)["rooms_take_passes"] is takes
        # Logged on change only.
        line = f"Room cleans of {SHORT} take passes: {takes}"
        assert caplog.messages.count(line) == 1


def test_the_values_of_a_control_come_from_the_setting_commands_only() -> None:
    assert control._sent_values([APP_ORDERED]) == {}
    assert control._settings_of([APP_ORDERED]) == ()
    # The passes command sets the robot's passes; a code that is no integer
    # sets nothing.
    passes = ("set_clean_repeat_times", {"repeat": 2})
    assert control._sent_values([passes]) == {"passes": 2}
    assert control._sent_values([("set_custom_mode", ["103"])]) == {}


# The map and the rooms


@pytest.mark.parametrize(
    ("flag", "rooms", "data", "detail"),
    [
        # The card chose on another map than the robot's current one.
        (0, ROOMS, {**DATA, "map": 1}, "not the current map"),
        # The robot switched maps; the card still shows the old one.
        (1, ROOMS, DATA, "not the current map"),
        # The current map's rooms are not known (rotated, no bytes).
        (0, None, DATA, "no rooms of the current map"),
        # Rooms of another map than the current one (not read again yet).
        (
            2,
            dataclasses.replace(ROOMS, map=3),
            {**DATA, "map": 2},
            "no rooms of the current map",
        ),
        # No map at all.
        (None, None, DATA, "not the current map"),
        # The same floor divided again in the app: the ids the card chose are
        # still rooms of it, but of another grid than the card's.
        (
            0,
            dataclasses.replace(ROOMS, version="fedcba9876543210"),
            DATA,
            "an older grid of the map",
        ),
        # A request without the grid it was chosen on.
        (
            0,
            ROOMS,
            {k: v for k, v in DATA.items() if k != "map_rooms_version"},
            "an older grid of the map",
        ),
    ],
)
async def test_another_map_is_refused_map_changed(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    flag: int | None,
    rooms: MapRooms | None,
    data: dict[str, object],
    detail: str,
) -> None:
    show_map(docked, flag, rooms)
    await docked.poll(DOCKED)

    assert await send(docked, data) == ControlResult("refused", "map_changed")

    assert docked.robot.sent == []
    assert docked.core.refreshes == 0
    assert LINE.format(f"refused (map_changed: {detail})") in caplog.messages


@pytest.mark.parametrize(
    ("segments", "detail"),
    [
        ([16, 19], "a room not on the map"),
        ([16, 16], "not a list of rooms"),
        ([], "not a list of rooms"),
        (list(range(1, 34)), "not a list of rooms"),
        ([16, "17"], "not a list of rooms"),
        ([16, True], "not a list of rooms"),
        ([[16]], "not a list of rooms"),
        ("16", "not a list of rooms"),
    ],
)
async def test_an_unknown_room_is_refused(
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    segments: object,
    detail: str,
) -> None:
    data = {**DATA, "segments": segments}

    assert await send(docked, data) == ControlResult("refused", "not_offered")

    assert docked.robot.sent == []
    assert LINE.format(f"refused (not_offered: {detail})") in caplog.messages


@pytest.mark.parametrize(
    ("stored", "repeat"),
    [
        # A model that keeps its passes takes 1 or 2, as its own setting.
        (True, 3),
        (True, 0),
        # Another takes 1 to 3, the app's cycle button.
        (False, 4),
        (False, 0),
        (False, "2"),
        (False, 1.0),
        (False, True),
        (False, None),
    ],
)
async def test_passes_out_of_range_are_refused(
    docked: Setup, caplog: pytest.LogCaptureFixture, stored: bool, repeat: object
) -> None:
    docked.robot.control_features = features(stored=stored)

    assert await send(docked, {**DATA, "repeat": repeat}) == ControlResult(
        "refused", "not_offered"
    )

    assert docked.robot.sent == []
    assert LINE.format("refused (not_offered: passes out of range)") in caplog.messages


@pytest.mark.parametrize(
    ("stored", "repeat"), [(True, 1), (True, 2), (False, 1), (False, 3)]
)
async def test_the_passes_go_as_the_app_sends_them(
    docked: Setup, stored: bool, repeat: int
) -> None:
    docked.robot.control_features = features(stored=stored)

    assert await send(docked, {**DATA, "repeat": repeat}) == ControlResult("ok")
    [(_, [entry])] = docked.robot.sent
    assert entry["repeat"] == repeat


@pytest.mark.parametrize(
    ("sequence", "repeat", "refused"),
    [
        # Vac then mop takes one pass, as in the app.
        (1, 2, True),
        (1, 1, False),
        # Not in vac then mop, or the sequence not known: nothing is read.
        (0, 2, False),
        (None, 2, False),
    ],
)
def test_vac_then_mop_takes_one_pass(
    sequence: int | None, repeat: int, refused: bool
) -> None:
    rule = COMMANDS["rooms"]
    found = context(sequence=sequence)
    data = {**DATA, "repeat": repeat}
    if not refused:
        [(_, [entry])] = rule.build(found, data)
        assert entry["repeat"] == repeat
        return
    with pytest.raises(ControlRefused) as caught:
        rule.build(found, data)
    assert (caught.value.reason, caught.value.detail) == (
        "not_offered",
        "one pass in vac then mop",
    )


# Custom mode


async def test_custom_on_an_exact_custom_mode_model_is_refused_custom_per_room(
    docked: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await docked.poll(DOCKED | CUSTOM)

    assert await send(docked) == ControlResult("refused", "custom_per_room")

    assert docked.robot.sent == []
    assert docked.core.refreshes == 0
    assert LINE.format("refused (custom_per_room)") in caplog.messages


@pytest.mark.parametrize(
    "values",
    [
        # One custom value is custom mode, as the app counts it.
        {"fan_power": 106},
        {"water_box_mode": 204},
        {"mop_mode": 302},
    ],
)
async def test_any_custom_value_is_custom_mode(
    docked: Setup, values: dict[str, int]
) -> None:
    await docked.poll(DOCKED | values)

    assert await send(docked) == ControlResult("refused", "custom_per_room")
    assert docked.robot.sent == []


async def test_custom_on_a_model_without_the_exact_custom_mode_goes(
    docked: Setup,
) -> None:
    # The app sends the plain room clean there, in custom mode too.
    docked.robot.control_features = features(exact=False)
    await docked.poll(DOCKED | CUSTOM)

    assert await send(docked) == ControlResult("ok")
    assert docked.robot.sent == [APP_ORDERED]


async def test_smart_mode_on_an_exact_custom_mode_model_goes(docked: Setup) -> None:
    await docked.poll(
        DOCKED | {"fan_power": 110, "water_box_mode": 209, "mop_mode": 306}
    )

    assert await send(docked) == ControlResult("ok")
    assert docked.robot.sent == [APP_ORDERED]


# A control right before it: core's status does not show what that one set yet


def after_a_control(
    setup: Setup, monkeypatch: pytest.MonkeyPatch, seconds: float
) -> None:
    """So long after the last control; within the spacing a control waits first."""
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0.55)
    setup.clock.now += seconds


async def send_mode(setup: Setup, mode: str) -> str:
    data = {"setting": "mode", "option": mode}
    return (await send(setup, data, "set_setting")).code


# Within the spacing (the control waits) and past it.
QUICK = pytest.mark.parametrize("seconds", [0.5, 2.0])


@QUICK
async def test_rooms_right_after_customize_are_refused(
    docked: Setup, monkeypatch: pytest.MonkeyPatch, seconds: float
) -> None:
    assert await send_mode(docked, "custom") == "ok"
    after_a_control(docked, monkeypatch, seconds)

    assert await send(docked) == ControlResult("refused", "custom_per_room")
    assert room_cleans(docked) == []


@QUICK
async def test_rooms_right_after_leaving_customize_go(
    docked: Setup, monkeypatch: pytest.MonkeyPatch, seconds: float
) -> None:
    await docked.poll(DOCKED | CUSTOM)
    assert await send_mode(docked, "vac_and_mop") == "ok"
    after_a_control(docked, monkeypatch, seconds)

    assert await send(docked) == ControlResult("ok")
    assert room_cleans(docked) == [APP_ORDERED]


@QUICK
async def test_what_went_through_of_a_partial_control_counts(
    docked: Setup, monkeypatch: pytest.MonkeyPatch, seconds: float
) -> None:
    """The suction of Customize went, its water did not: custom, as the app counts."""
    known = features()
    docked.robot.control_features = dataclasses.replace(
        known,
        clean_modes=dataclasses.replace(
            known.clean_modes,
            is_shake_mop_set_supported=False,
            is_set_clean_motor_mode_supported=False,
        ),
    )
    docked.robot.errors["control"] = [None, ControlAnswerError("RoborockException")]
    assert await send_mode(docked, "custom") == "partial"
    after_a_control(docked, monkeypatch, seconds)

    assert await send(docked) == ControlResult("refused", "custom_per_room")


@QUICK
@pytest.mark.parametrize(
    ("error", "code"),
    [
        (ControlAnswerError("RoborockException"), "failed"),
        (ControlTimeout("a control request timed out"), "timeout"),
    ],
)
async def test_a_control_that_did_not_go_through_counts_for_nothing(
    docked: Setup,
    monkeypatch: pytest.MonkeyPatch,
    seconds: float,
    error: Exception,
    code: str,
) -> None:
    await docked.poll(DOCKED | CUSTOM)
    docked.robot.errors["control"] = [error]
    assert await send_mode(docked, "vac_and_mop") == code
    after_a_control(docked, monkeypatch, seconds)

    # Core's status alone: still custom.
    assert await send(docked) == ControlResult("refused", "custom_per_room")


@QUICK
async def test_a_mode_changed_elsewhere_after_a_control_counts(
    docked: Setup, monkeypatch: pytest.MonkeyPatch, seconds: float
) -> None:
    assert await send_mode(docked, "custom") == "ok"
    # Core's next update: the app chose other values meanwhile.
    changed = {"fan_power": 102, "water_box_mode": 240, "mop_mode": 304}
    await docked.poll(DOCKED | changed, seconds=0)
    cleaning = docked.manager.live.cleaning
    assert cleaning is not None
    assert cleaning.mode == "vac_and_mop"
    after_a_control(docked, monkeypatch, seconds)

    assert await send(docked) == ControlResult("ok")
    assert room_cleans(docked) == [APP_ORDERED]


async def test_a_newer_status_counts_before_core_tells_of_it(docked: Setup) -> None:
    """Core's status is read as it is, also before its listeners were called."""
    assert await send_mode(docked, "custom") == "ok"
    later(docked)
    status = docked.core.properties_api.status
    status.fan_power, status.water_box_mode, status.mop_mode = 102, 240, 304

    assert await send(docked) == ControlResult("ok")


async def test_core_s_own_status_counts_from_its_second_update_on(
    docked: Setup,
) -> None:
    """The robot did not keep the mode (or it was set back): core is believed."""
    await docked.poll(DOCKED | CUSTOM)
    assert await send_mode(docked, "vac_and_mop") == "ok"
    await docked.poll(DOCKED | CUSTOM)
    await docked.poll(DOCKED | CUSTOM)

    assert await send(docked) == ControlResult("refused", "custom_per_room")
    assert room_cleans(docked) == []


UNSURE = f"Cleaning settings of {SHORT}: a command got no answer, not sure of {{}}"


@pytest.mark.parametrize("error", [ControlTimeout("timed out"), OSError("x")])
async def test_customize_without_an_answer_after_another_mode_is_no_send(
    docked: Setup, caplog: pytest.LogCaptureFixture, error: Exception
) -> None:
    """The robot may be back in Customize, which core shows as before."""
    await docked.poll(DOCKED | CUSTOM)
    assert await send_mode(docked, "vac_and_mop") == "ok"
    later(docked)
    docked.robot.errors["control"] = [error]
    assert await send_mode(docked, "custom") == "timeout"
    assert UNSURE.format("fan, route, water") in caplog.messages
    later(docked)
    # Shown and checked as core has it, now and after its next update.
    cleaning = docked.manager.live.cleaning
    assert cleaning is not None
    assert cleaning.mode == "custom"
    assert await send(docked) == ControlResult("refused", "custom_per_room")
    await docked.poll(DOCKED | CUSTOM)

    assert await send(docked) == ControlResult("refused", "custom_per_room")
    assert room_cleans(docked) == []


async def test_leaving_customize_without_an_answer_is_refused_until_core_reads(
    docked: Setup,
) -> None:
    """Core shows no custom, the held value does: the robot may be in either."""
    assert await send_mode(docked, "custom") == "ok"
    # An update before the command without an answer does not count.
    await docked.poll(DOCKED, seconds=0)
    later(docked)
    docked.robot.errors["control"] = [ControlTimeout("timed out")]
    assert await send_mode(docked, "vac_and_mop") == "timeout"
    later(docked)
    cleaning = docked.manager.live.cleaning
    assert cleaning is not None
    assert cleaning.mode == "vac_and_mop"
    assert await send(docked) == ControlResult("refused", "custom_per_room")

    # Core's second update is its own read, as for any held value.
    await docked.poll(DOCKED)
    assert await send(docked) == ControlResult("refused", "custom_per_room")
    await docked.poll(DOCKED)
    assert await send(docked) == ControlResult("ok")


async def test_an_error_answer_leaves_the_mode_before_it_known(docked: Setup) -> None:
    """The robot answered that it did not do it: what it took before stands."""
    await docked.poll(DOCKED | CUSTOM)
    assert await send_mode(docked, "vac_and_mop") == "ok"
    later(docked)
    docked.robot.errors["control"] = [ControlAnswerError("RoborockException")]
    assert await send_mode(docked, "custom") == "failed"
    later(docked)

    assert await send(docked) == ControlResult("ok")


async def test_our_answer_ends_what_is_not_sure(docked: Setup) -> None:
    await docked.poll(DOCKED | CUSTOM)
    assert await send_mode(docked, "vac_and_mop") == "ok"
    later(docked)
    docked.robot.errors["control"] = [ControlTimeout("timed out")]
    assert await send_mode(docked, "custom") == "timeout"
    docked.clock.now += 10
    # The robot tells that it is in vac and mop; core still shows custom.
    docked.robot.status_values = {
        "fan_power": 104,
        "water_box_mode": 225,
        "mop_mode": 300,
    }
    assert await docked.manager.async_read_cleaning() == "ok"

    assert await send(docked) == ControlResult("ok")


async def test_a_later_control_does_not_keep_an_older_value_longer(
    docked: Setup,
) -> None:
    """Each setting counts core's updates since its own command."""
    await docked.poll(DOCKED | CUSTOM)
    assert await send_mode(docked, "vac_and_mop") == "ok"
    await docked.poll(DOCKED | CUSTOM, seconds=0)
    later(docked)
    data = {"setting": "fan", "option": "102"}
    assert await send(docked, data, "set_setting") == ControlResult("ok")
    # The second update since the mode, the first since the suction.
    await docked.poll(DOCKED | CUSTOM, seconds=0)
    later(docked)

    assert await send(docked) == ControlResult("refused", "custom_per_room")


@QUICK
async def test_the_state_of_the_robot_is_core_s_after_a_control(
    docked: Setup, monkeypatch: pytest.MonkeyPatch, seconds: float
) -> None:
    await docked.poll(DOCKED | CUSTOM)
    assert await send_mode(docked, "vac_and_mop") == "ok"
    cleaning = CUSTOM | {"state": RoborockStateCode.cleaning}
    await docked.poll(DOCKED | cleaning, seconds=0)
    after_a_control(docked, monkeypatch, seconds)

    assert await send(docked) == ControlResult("refused", "robot_busy")


# The robot's state


@pytest.mark.parametrize(
    ("values", "detail"),
    [
        (
            {
                "state": RoborockStateCode.segment_cleaning,
                "in_cleaning": RoborockInCleaning.segment_clean_not_complete,
            },
            "state segment_cleaning",
        ),
        (
            {
                "state": RoborockStateCode.cleaning,
                "in_cleaning": RoborockInCleaning.global_clean_not_complete,
            },
            "state cleaning",
        ),
        (
            {
                "state": RoborockStateCode.paused,
                "in_cleaning": RoborockInCleaning.global_clean_not_complete,
            },
            "state paused",
        ),
        ({"state": RoborockStateCode.returning_home}, "state returning_home"),
        ({"state": RoborockStateCode.docking}, "state docking"),
        ({"state": RoborockStateCode.emptying_the_bin}, "state emptying_the_bin"),
        ({"state": RoborockStateCode.washing_the_mop}, "state washing_the_mop"),
        (
            {"state": RoborockStateCode.going_to_wash_the_mop},
            "state going_to_wash_the_mop",
        ),
        ({"state": RoborockStateCode.updating}, "state updating"),
        ({"state": RoborockStateCode.mapping}, "state mapping"),
        ({"state": RoborockStateCode.error}, "state error"),
        ({"state": RoborockStateCode.unknown}, "state unknown"),
        # Off the dock with no clean: not one of the three states either.
        (
            {"state": RoborockStateCode.charger_disconnected},
            "state charger_disconnected",
        ),
        ({"state": RoborockStateCode.spot_cleaning}, "state spot_cleaning"),
        ({"state": None}, "no state"),
        # Docked in the middle of a clean (charging to resume, or washing).
        (
            {"in_cleaning": RoborockInCleaning.global_clean_not_complete},
            "a clean is open",
        ),
        ({"is_locating": 1}, "being located"),
        ({"fan_power": None}, "no suction"),
    ],
)
async def test_while_cleaning_returning_or_at_dock_work_refused_robot_busy(
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    values: dict[str, Any],
    detail: str,
) -> None:
    await docked.poll(DOCKED | values)

    assert await send(docked) == ControlResult("refused", "robot_busy")

    assert docked.robot.sent == []
    assert docked.core.refreshes == 0
    assert LINE.format(f"refused (robot_busy: {detail})") in caplog.messages


@pytest.mark.parametrize(
    "state",
    [
        RoborockStateCode.idle,
        RoborockStateCode.charging,
        RoborockStateCode.charging_complete,
    ],
)
async def test_idle_or_on_the_dock_the_rooms_go(
    docked: Setup, state: RoborockStateCode
) -> None:
    await docked.poll(DOCKED | {"state": state})

    assert await send(docked) == ControlResult("ok")
    assert docked.robot.sent == [APP_ORDERED]


def context(**changes: Any) -> ControlContext:
    """The context of a docked robot in vac and mop on map 0."""
    values = {
        "features": features(),
        "status": SimpleNamespace(**DOCKED),
        "map_flag": 0,
        "rooms": ROOMS,
    }
    return ControlContext(**(values | changes))


VAC_AND_MOP_ANSWER = CleanStatus(
    fan_power=104, water_box_mode=225, mop_mode=300, is_locating=0
)


@pytest.mark.parametrize(
    ("answer", "reason"),
    [
        # Our own answer of a moment ago wins over core's status.
        (VAC_AND_MOP_ANSWER, None),
        (
            dataclasses.replace(
                VAC_AND_MOP_ANSWER, fan_power=106, water_box_mode=204, mop_mode=302
            ),
            "custom_per_room",
        ),
        (dataclasses.replace(VAC_AND_MOP_ANSWER, fan_power=None), "robot_busy"),
        (dataclasses.replace(VAC_AND_MOP_ANSWER, is_locating=1), "robot_busy"),
        # An answer without the flag: core's (being located) decides.
        (dataclasses.replace(VAC_AND_MOP_ANSWER, is_locating=None), "robot_busy"),
    ],
)
def test_our_own_answer_decides_over_core_s_status(
    answer: CleanStatus, reason: str | None
) -> None:
    # Core shows custom mode and the robot being located; the answer is newer.
    status = SimpleNamespace(**(DOCKED | CUSTOM | {"is_locating": 1}))
    rule = COMMANDS["rooms"]
    found = context(status=status, answer=answer)
    if reason is None:
        assert rule.build(found, DATA) == [APP_ORDERED]
        return
    with pytest.raises(ControlRefused) as refused:
        rule.build(found, DATA)
    assert refused.value.reason == reason


# Only on a user's request, one at a time


async def test_nothing_is_sent_on_an_update_a_reconnect_or_a_reload(
    docked: Setup,
) -> None:
    assert await send(docked) == ControlResult("ok")
    await docked.settle()

    await docked.poll(DOCKED)
    set_update_success(docked.core, False)
    set_update_success(docked.core, True)
    await docked.poll(DOCKED, seconds=3600)
    await docked.reload()
    await docked.poll(DOCKED)

    assert room_cleans(docked) == [APP_ORDERED]
    assert docked.core.refreshes == 1


async def test_a_second_control_in_flight_is_busy(
    docked: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    docked.robot.held = {"control"}
    docked.robot.gate = asyncio.Event()
    first = asyncio.ensure_future(send(docked))
    for _ in range(10):
        await asyncio.sleep(0)

    assert await send(docked) == ControlResult("busy")

    await docked.release()
    assert await first == ControlResult("ok")
    assert room_cleans(docked) == [APP_ORDERED]


async def test_a_second_control_goes_past_the_watch_of_the_first(docked: Setup) -> None:
    assert await send(docked) == ControlResult("ok")

    # The robot never showed the first start (before that the next one is
    # refused, robot_busy: below).
    await docked.poll(DOCKED, seconds=START_WATCH_SECONDS)
    assert await send(docked) == ControlResult("ok")
    assert room_cleans(docked) == [APP_ORDERED, APP_ORDERED]


async def test_the_robot_is_checked_after_the_wait_for_the_spacing(
    docked: Setup, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """A clean that began while the control waited: nothing is sent into it."""
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0.2)
    # Not taken, so no start is watched: the state alone decides.
    docked.robot.errors["control"] = [ControlAnswerError("RoborockException")]
    assert await send(docked) == ControlResult("failed")
    waiting = asyncio.ensure_future(send(docked))
    for _ in range(10):
        await asyncio.sleep(0)
    assert not waiting.done()

    await docked.poll(DOCKED | {"state": RoborockStateCode.cleaning}, seconds=0)

    assert await waiting == ControlResult("refused", "robot_busy")
    assert LINE.format("refused (robot_busy: state cleaning)") in caplog.messages
    assert room_cleans(docked) == [APP_ORDERED]


@pytest.mark.parametrize("update", [True, False], ids=["core update", "no update"])
async def test_a_second_start_while_the_first_is_watched_is_robot_busy(
    docked: Setup, caplog: pytest.LogCaptureFixture, update: bool
) -> None:
    assert await send(docked) == ControlResult("ok")
    assert docked.manager.start_watched
    # Core's read-back still shows the robot on its dock; it may prepare there.
    later(docked)
    await docked.poll(DOCKED, seconds=0)

    assert await send(docked) == ControlResult("refused", "robot_busy")
    assert room_cleans(docked) == [APP_ORDERED]
    assert (
        LINE.format("refused (robot_busy: a start is being watched)") in caplog.messages
    )
    # 120 s after the start a start goes again: the watch is dropped at a core
    # update past it, and without one the request itself is judged by the time.
    if update:
        await docked.poll(DOCKED, seconds=START_WATCH_SECONDS)
    else:
        docked.clock.now += START_WATCH_SECONDS
    assert await send(docked) == ControlResult("ok")
    assert room_cleans(docked) == [APP_ORDERED, APP_ORDERED]


async def test_a_reload_forgets_a_watched_start(docked: Setup) -> None:
    assert await send(docked) == ControlResult("ok")
    await docked.poll(DOCKED | {"state": RoborockStateCode.attaching_the_mop})
    assert docked.manager.live.active is True

    await docked.reload()
    assert docked.manager.live.active is False
    assert docked.manager.start_watched is False
    # Back on the dock, a start goes: nothing of the first one is watched.
    await docked.poll(DOCKED)
    assert await send(docked) == ControlResult("ok")
    assert room_cleans(docked) == [APP_ORDERED, APP_ORDERED]


@pytest.mark.parametrize(
    ("error", "code", "why"),
    [
        (
            ControlTimeout("a control request timed out"),
            "timeout",
            "timeout (the robot did not answer)",
        ),
        (
            ControlAnswerError("RoborockException"),
            "failed",
            "failed (RoborockException)",
        ),
        (
            RuntimeError("no connection"),
            "timeout",
            "timeout (the request failed: RuntimeError)",
        ),
    ],
)
async def test_a_command_that_does_not_go_through_is_not_retried_nor_read_back(
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception,
    code: str,
    why: str,
) -> None:
    docked.robot.errors["control"] = [error]

    assert await send(docked) == ControlResult(code)  # type: ignore[arg-type]
    await docked.settle()
    await docked.poll(DOCKED)

    # Sent once, never again, and nothing read back nor watched.
    assert room_cleans(docked) == [APP_ORDERED]
    assert docked.core.refreshes == 0
    assert docked.manager.start_watched is False
    assert LINE.format(why) in caplog.messages
