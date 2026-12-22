"""The row ``order``: the cleaning order of the rooms of the current map.

What the robot gets, compared with the app plugin (``set_clean_sequence`` with
the room ids in their order, an empty list for no order), and the checks the
integration makes itself before anything goes: the robot has the feature and
waits idle or on its dock, the map and its rooms are the current ones, and the
rooms are rooms of it, each once.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import RoborockStateCode

from custom_components.roborock_dashboard.const import CONTROL_SPACING_SECONDS
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.parsing import MapRooms
from custom_components.roborock_dashboard.parsing.map_rooms import (
    MapFrame,
    RoomLabel,
)
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlFeatures,
    ControlTimeout,
)
from tests.parsing.test_clean_modes import SAROS_10R
from tests.photo_robot import SHORT, Setup
from tests.sim.commands import WRITES, check_received
from tests.sim.core import Simulated

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Control order of " + SHORT + ": {}"
# Charging, vac and mop: max, the slider at 225, standard, one pass.
DOCKED: dict[str, Any] = {
    "state": RoborockStateCode.charging,
    "in_cleaning": RoborockInCleaning.complete,
    "fan_power": 104,
    "water_box_mode": 225,
    "mop_mode": 300,
    "repeat": 1,
}
# Seventeen rooms, one more than an order takes.
ROOMS = MapRooms(
    map=0,
    version="0123456789abcdef",
    width=17,
    height=1,
    cells="a17",
    labels=tuple(RoomLabel(room, 0.5, 0.5) for room in range(1, 18)),
    frame=MapFrame(a=850.0, b=0.0, c=0.0, d=0.0, e=-50.0, f=0.0),
)
DATA: dict[str, object] = {
    "map": 0,
    "map_rooms_version": ROOMS.version,
    "segments": [5, 2, 4],
}
FEATURES = ControlFeatures(
    segment_clean_options=True,
    clean_modes=SAROS_10R,
    model="roborock.vacuum.a144",
    is_order_clean_supported=True,
)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


def show_map(setup: Setup, flag: int | None, rooms: MapRooms | None) -> None:
    """Core's current map: its flag, and the rooms read from its bytes."""
    raw = object()  # other bytes: the manager reads the rooms again
    setup.robot.current_map_flag = lambda: flag  # type: ignore[method-assign]
    setup.robot.map_rooms_origin = lambda: (None, raw)  # type: ignore[attr-defined]
    setup.robot.map_rooms = lambda: rooms  # type: ignore[attr-defined]


@pytest.fixture
async def docked(setup: Setup) -> Setup:
    """A Saros 10R on its dock, map 0 with its rooms, nothing in flight."""
    setup.robot.refs = []
    setup.robot.camera = 0x400
    setup.robot.control_features = FEATURES
    show_map(setup, 0, ROOMS)
    await setup.poll(DOCKED)
    return setup


async def send(
    setup: Setup, data: Mapping[str, object] = DATA, action: str = "order"
) -> ControlResult:
    async with asyncio.timeout(5):
        return await async_control(setup.manager, action, data)


# What goes


def test_the_row_sends_only_the_order() -> None:
    assert COMMANDS["order"].sends == frozenset({"set_clean_sequence"})
    # No cleaning setting: what is known of the settings stays.
    assert COMMANDS["order"].cleaning is False


@pytest.mark.parametrize("segments", [[5, 2, 4], [], list(range(16, 0, -1))])
async def test_the_order_goes_as_given_and_an_empty_one_clears_it(
    docked: Setup, caplog: pytest.LogCaptureFixture, segments: list[int]
) -> None:
    assert await send(docked, {**DATA, "segments": segments}) == ControlResult("ok")
    await docked.settle()

    assert docked.robot.sent == [("set_clean_sequence", segments)]
    # Nothing is read first, and no clean of ours is watched after it.
    assert "sequence" not in docked.robot.requests
    assert docked.manager.start_watched is False
    # The count only, never the ids.
    assert LINE.format(f"{len(segments)} room(s) in order") in caplog.messages
    assert LINE.format("sent (set_clean_sequence)") in caplog.messages
    assert not [m for m in caplog.messages if "5, 2" in m]


@pytest.mark.parametrize(
    "state",
    [
        RoborockStateCode.idle,
        RoborockStateCode.charging,
        RoborockStateCode.charging_complete,
    ],
)
async def test_idle_or_on_the_dock_the_order_goes(
    docked: Setup, state: RoborockStateCode
) -> None:
    # Also without a suction in the status, which only a clean needs.
    await docked.poll(DOCKED | {"state": state, "fan_power": None})

    assert await send(docked) == ControlResult("ok")


# The robot


@pytest.mark.parametrize(
    ("values", "detail"),
    [
        ({"state": RoborockStateCode.returning_home}, "state returning_home"),
        ({"state": RoborockStateCode.paused}, "state paused"),
        ({"state": RoborockStateCode.emptying_the_bin}, "state emptying_the_bin"),
        ({"state": None}, "no state"),
        # On the dock in the middle of a clean.
        (
            {"in_cleaning": RoborockInCleaning.segment_clean_not_complete},
            "a clean is open",
        ),
        ({"is_locating": 1}, "being located"),
    ],
)
async def test_a_robot_that_does_not_wait_is_robot_busy(
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    values: dict[str, Any],
    detail: str,
) -> None:
    await docked.poll(DOCKED | values)

    assert await send(docked) == ControlResult("refused", "robot_busy")

    assert docked.robot.sent == []
    assert LINE.format(f"refused (robot_busy: {detail})") in caplog.messages


async def test_a_start_being_watched_is_robot_busy(docked: Setup) -> None:
    rooms = {**DATA, "repeat": 1}
    assert await send(docked, rooms, "rooms") == ControlResult("ok")
    docked.clock.now += CONTROL_SPACING_SECONDS

    assert await send(docked) == ControlResult("refused", "robot_busy")
    assert [name for name, _ in docked.robot.sent] == ["app_segment_clean"]


# The map and the rooms


@pytest.mark.parametrize(
    ("flag", "rooms", "detail"),
    [
        (1, dataclasses.replace(ROOMS, map=1), "not the current map"),
        (0, None, "no rooms of the current map"),
        (
            0,
            dataclasses.replace(ROOMS, version="fedcba9876543210"),
            "an older grid of the map",
        ),
    ],
)
@pytest.mark.parametrize("segments", [[5, 2, 4], []])
async def test_another_map_or_version_is_map_changed(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    flag: int,
    rooms: MapRooms | None,
    detail: str,
    segments: list[int],
) -> None:
    show_map(docked, flag, rooms)
    await docked.poll(DOCKED)

    answer = await send(docked, {**DATA, "segments": segments})

    assert answer == ControlResult("refused", "map_changed")
    assert docked.robot.sent == []
    assert LINE.format(f"refused (map_changed: {detail})") in caplog.messages


@pytest.mark.parametrize(
    ("segments", "detail"),
    [
        ([5, 18], "a room not on the map"),
        ([5, 5], "not a list of rooms"),
        (list(range(1, 18)), "not a list of rooms"),
        ([5, True], "not a list of rooms"),
        ([[5]], "not a list of rooms"),
        (None, "not a list of rooms"),
    ],
)
async def test_what_is_no_order_of_the_map_s_rooms_is_not_offered(
    docked: Setup, caplog: pytest.LogCaptureFixture, segments: object, detail: str
) -> None:
    answer = await send(docked, {**DATA, "segments": segments})

    assert answer == ControlResult("refused", "not_offered")
    assert docked.robot.sent == []
    assert LINE.format(f"refused (not_offered: {detail})") in caplog.messages


async def test_a_robot_without_the_feature_is_not_offered(
    docked: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    docked.robot.control_features = dataclasses.replace(
        FEATURES, is_order_clean_supported=False
    )

    assert await send(docked) == ControlResult("refused", "not_offered")

    assert docked.robot.sent == []
    assert LINE.format("refused (not_offered: no feature 123)") in caplog.messages


# Once, however slow


async def test_a_slow_confirmation_holds_the_slot(docked: Setup) -> None:
    """The robot confirms an order over the cloud only: the send takes 10 to 13 s.

    The library sends the command again by itself after 10 s without an answer
    on the local connection; the same order twice changes nothing. We send once
    and wait, and no other control goes meanwhile.
    """
    docked.robot.held = {"control"}
    docked.robot.gate = asyncio.Event()
    slow = asyncio.ensure_future(send(docked))
    for _ in range(10):
        await asyncio.sleep(0)
    await docked.poll(DOCKED, seconds=12)

    assert await send(docked) == ControlResult("busy")
    assert not slow.done()

    await docked.release()
    assert await slow == ControlResult("ok")
    assert docked.robot.sent == [("set_clean_sequence", [5, 2, 4])]


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (ControlTimeout("a control request timed out"), "timeout"),
        # On the way to its dock the robot refuses an order (-10007).
        (ControlAnswerError("RoborockException"), "failed"),
    ],
)
async def test_an_order_that_did_not_go_through_is_not_sent_again(
    docked: Setup, error: Exception, code: str
) -> None:
    docked.robot.errors["control"] = [error]

    assert await send(docked) == ControlResult(code)  # type: ignore[arg-type]
    await docked.poll(DOCKED, seconds=3600)
    await docked.reload()
    await docked.poll(DOCKED)

    assert docked.robot.sent == [("set_clean_sequence", [5, 2, 4])]


# On the simulated vacuum


async def test_the_robot_keeps_the_order_it_was_sent(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    """Over the real source and library, an empty order too."""
    [manager] = async_get_managers(hass)
    rooms = manager.map_rooms
    assert rooms is not None
    order = [label.id for label in rooms.labels][::-1]
    assert len(order) > 1

    for segments in (order, []):
        data = {
            "map": rooms.map,
            "map_rooms_version": rooms.version,
            "segments": segments,
        }
        assert await async_control(manager, "order", data) == ControlResult("ok")
        assert simulated.vacuum.clean_sequence == segments
        manager._control_ended = None  # no wait for the spacing

    writes = [item for item in simulated.vacuum.sent if item[0] in WRITES]
    assert writes == [("set_clean_sequence", order), ("set_clean_sequence", [])]
    check_received(simulated.vacuum)
