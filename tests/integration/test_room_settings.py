"""The read of the settings of each room, for the card.

One ``get_customize_clean_mode`` in the control slot, on a client's request only,
by the rules of the cleaning order (``test_clean_order.py``): at most one within
``MAP_READ_FRESH_SECONDS``, in memory only, with the map and the version of its
rooms. A read that failed is never answered as rooms without settings.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import MAP_READ_FRESH_SECONDS
from custom_components.roborock_dashboard.live import ActionFeatures
from custom_components.roborock_dashboard.manager import RoomSettingsAnswer
from custom_components.roborock_dashboard.map_bound import Kept, MapChangedError
from custom_components.roborock_dashboard.parsing import MapRooms
from custom_components.roborock_dashboard.parsing.clean_modes import (
    has_smart_plan_code,
)
from custom_components.roborock_dashboard.parsing.room_settings import RoomTable
from custom_components.roborock_dashboard.source import (
    RawCommandSource,
    RobotTimeout,
)
from custom_components.roborock_dashboard.websocket import room_settings_payload
from tests.integration.test_control_order import (
    DOCKED,
    FEATURES,
    ROOMS,
    docked,  # noqa: F401 - a fixture
    send,
    show_map,
)
from tests.live_helpers import set_update_success
from tests.parsing.test_device_settings import CARPETS
from tests.photo_robot import SHORT, Setup

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Room settings of " + SHORT + " {}"
REGION = "device robot_location"
OTHER_VERSION = dataclasses.replace(ROOMS, version="fedcba9876543210")
OTHER_MAP = dataclasses.replace(ROOMS, map=1)


def entry(segment: int, **more: object) -> dict[str, object]:
    return {
        "segment": segment,
        "fan_power": 103,
        "water_box_mode": 245,
        "mop_mode": 300,
        "repeat": 2,
        "seq_type": 0,
    } | more


# Room 25 is on no map of the test; a field we do not know goes along.
TABLE: RoomTable = (entry(3, hint=7), entry(5), entry(25))


def answer(table: RoomTable = TABLE, rooms: MapRooms = ROOMS) -> RoomSettingsAnswer:
    return RoomSettingsAnswer("ok", Kept(rooms.map, rooms.version, table))


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


@pytest.fixture
async def robot(docked: Setup) -> Setup:  # noqa: F811 - the fixture imported above
    """A Saros 10R on its dock whose rooms 3 and 5 have settings, without bit 47."""
    docked.robot.table = TABLE
    docked.robot.device_answers["robot_location"] = "de"
    docked.robot.requests.clear()
    return docked


async def read(setup: Setup) -> RoomSettingsAnswer:
    async with asyncio.timeout(5):
        return await setup.manager.async_read_room_settings()


def reads(setup: Setup) -> int:
    return setup.robot.requests.count("room settings")


def later(setup: Setup) -> None:
    setup.clock.now += MAP_READ_FRESH_SECONDS


async def steps() -> None:
    for _ in range(10):
        await asyncio.sleep(0)


async def held(setup: Setup, kind: str, job: Any) -> asyncio.Task[Any]:
    """A read or a control whose request stays in flight until it is let go."""
    setup.robot.held = {kind}
    setup.robot.gate = asyncio.Event()
    task = asyncio.ensure_future(job)
    await steps()
    assert not task.done()
    return task


# The read


async def test_the_whole_table_is_read_once_in_ten_seconds(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    task = await held(robot, "room settings", read(robot))
    assert robot.manager.job_in_flight == "room settings read"
    await robot.release()
    assert await task == answer()

    robot.robot.table = ()
    robot.clock.now += MAP_READ_FRESH_SECONDS - 1
    assert await read(robot) == answer()
    assert reads(robot) == 1
    robot.clock.now += 1
    # No settings of any room is an answer too.
    assert await read(robot) == answer(())
    assert reads(robot) == 2

    told = [m for m in caplog.messages if m.startswith(LINE.format(""))]
    assert told == [
        LINE.format("asked"),
        LINE.format("read: 2 room(s) of the map, 1 not on it"),
        LINE.format("asked"),
        LINE.format("read: 0 room(s) of the map, 0 not on it"),
    ]


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (RobotTimeout("a room settings request timed out"), "timeout"),
        (RoborockException("unknown"), "failed"),
        (ValueError("a room twice"), "failed"),
    ],
)
async def test_a_failed_read_is_never_rooms_without_settings(
    robot: Setup, caplog: pytest.LogCaptureFixture, error: Exception, code: Any
) -> None:
    robot.robot.errors["room settings"] = [error]

    assert await read(robot) == RoomSettingsAnswer(code)
    assert LINE.format(f"not read: {type(error).__name__}") in caplog.messages

    assert await read(robot) == RoomSettingsAnswer("busy")
    assert LINE.format("not asked: asked less than 10s ago") in caplog.messages
    assert reads(robot) == 1
    later(robot)
    assert await read(robot) == answer()


async def test_a_table_of_other_rooms_only_is_unavailable(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    robot.robot.table = (entry(25), entry(26))

    assert await read(robot) == RoomSettingsAnswer("unavailable")
    assert LINE.format("not kept: none of its 2 room(s) on the map") in caplog.messages
    assert await read(robot) == RoomSettingsAnswer("busy")


@pytest.mark.parametrize(
    ("flag", "rooms"),
    [(1, OTHER_MAP), (0, OTHER_VERSION), (0, None)],
    ids=["another map", "another version", "no rooms"],
)
async def test_rooms_that_changed_during_the_read_keep_nothing(
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    flag: int,
    rooms: MapRooms | None,
) -> None:
    task = await held(robot, "room settings", read(robot))
    show_map(robot, flag, rooms)
    await robot.poll(DOCKED, seconds=0)
    await robot.release()

    assert await task == RoomSettingsAnswer("unavailable")
    assert LINE.format("not kept: the map or its rooms changed") in caplog.messages


@pytest.mark.parametrize(
    "changes",
    [{"is_custom_mode_supported": False}, {"is_support_water_mode": False}],
    ids=["no such mode", "cannot mop"],
)
async def test_a_robot_without_the_mode_customize_is_not_asked(
    robot: Setup, changes: dict[str, bool]
) -> None:
    robot.robot.control_features = dataclasses.replace(
        FEATURES, clean_modes=dataclasses.replace(FEATURES.clean_modes, **changes)
    )

    assert await read(robot) == RoomSettingsAnswer("unsupported")
    assert reads(robot) == 0


async def test_a_vacuum_that_is_away_is_not_asked(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await read(robot) == answer()
    set_update_success(robot.core, False)

    # Not from memory either.
    assert await read(robot) == RoomSettingsAnswer("unavailable")
    assert LINE.format("not asked: last core update failed") in caplog.messages
    assert reads(robot) == 1


async def test_nothing_reads_them_by_itself(robot: Setup) -> None:
    await robot.poll(DOCKED, seconds=3600)
    await robot.reload()
    await robot.poll(DOCKED, seconds=3600)

    assert reads(robot) == 0


async def test_a_reload_forgets_them(robot: Setup) -> None:
    await read(robot)
    await robot.reload()

    assert await read(robot) == answer()
    assert reads(robot) == 2


# For a control


async def test_a_control_reads_them_without_the_ten_seconds(robot: Setup) -> None:
    assert robot.manager.room_settings_answer() == RoomSettingsAnswer("unavailable")
    await read(robot)
    robot.robot.table = (entry(4),)

    table = await robot.manager.async_control(robot.manager.async_read_room_table)

    assert table == (entry(4),)
    assert reads(robot) == 2
    # A client is answered with it, and it stays known without a request.
    assert await read(robot) == answer((entry(4),))
    later(robot)
    assert robot.manager.room_settings_answer() == answer((entry(4),))
    assert reads(robot) == 2


async def test_a_control_is_told_why_there_is_no_table(robot: Setup) -> None:
    robot.robot.errors["room settings"] = [RobotTimeout("timed out")]
    with pytest.raises(RobotTimeout):
        await robot.manager.async_read_room_table()
    robot.robot.table = (entry(25),)
    with pytest.raises(MapChangedError):
        await robot.manager.async_read_room_table()

    assert robot.manager.room_settings_answer() == RoomSettingsAnswer("unavailable")


# The card's reads wait for each other


async def test_the_reads_of_the_card_wait_and_a_control_goes_between(
    robot: Setup,
) -> None:
    robot.robot.order = [5, 2]
    first = await held(robot, "room settings", read(robot))
    again = asyncio.ensure_future(read(robot))
    order = asyncio.ensure_future(robot.manager.async_read_clean_order())
    cleaning = asyncio.ensure_future(robot.manager.async_read_cleaning())
    await steps()
    assert not again.done()
    assert not order.done()
    assert not cleaning.done()
    # Later than they, but a user's own.
    control = asyncio.ensure_future(send(robot))
    await steps()

    assert robot.robot.gate is not None
    robot.robot.gate.set()
    assert (await control).code == "ok"
    assert await first == answer()
    # Answered by the first one's read.
    assert await again == answer()
    # The control stored an order: known, so not asked.
    assert (await order).segments == (5, 2, 4)
    assert await cleaning == "ok"
    robot.robot.gate = None

    assert robot.robot.requests == [
        "room settings",
        "control set_clean_sequence",
        "sequence",
    ]


async def test_a_read_gives_up_waiting_after_its_own_time(
    robot: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    first = await held(robot, "order", robot.manager.async_read_clean_order())
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.02)

    assert await read(robot) == RoomSettingsAnswer("busy")

    assert LINE.format("not asked: cleaning order read in flight") in caplog.messages
    await robot.release()
    await first
    assert reads(robot) == 0


async def test_a_read_out_of_time_names_what_holds_the_slot_then(
    robot: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    first = await held(robot, "order", robot.manager.async_read_clean_order())
    control = asyncio.ensure_future(send(robot))
    await steps()
    monkeypatch.setattr(manager_module, "CONTROL_WAIT_SECONDS", 0.1)
    waiting = asyncio.ensure_future(read(robot))
    await steps()
    order_gate = robot.robot.gate
    assert order_gate is not None
    # The order is read; the control has the slot before the waiting read.
    robot.robot.held, robot.robot.gate = {"control"}, asyncio.Event()
    order_gate.set()

    assert await waiting == RoomSettingsAnswer("busy")

    assert LINE.format("not asked: control in flight") in caplog.messages
    await robot.release()
    await first
    assert (await control).code == "ok"
    assert reads(robot) == 0


async def test_a_read_that_waits_as_core_is_lost_is_unavailable(robot: Setup) -> None:
    first = await held(robot, "order", robot.manager.async_read_clean_order())
    waiting = asyncio.ensure_future(read(robot))
    await steps()
    set_update_success(robot.core, False)
    await robot.release()

    assert await waiting == RoomSettingsAnswer("unavailable")
    await first
    assert reads(robot) == 0


async def test_a_read_that_waits_as_the_integration_stops_is_unavailable(
    robot: Setup,
) -> None:
    first = await held(robot, "order", robot.manager.async_read_clean_order())
    waiting = asyncio.ensure_future(read(robot))
    await steps()

    await robot.manager.async_stop()

    assert await waiting == RoomSettingsAnswer("unavailable")
    await first
    assert reads(robot) == 0


async def test_behind_a_control_a_read_is_busy_at_once(robot: Setup) -> None:
    ends = asyncio.Event()
    running = asyncio.ensure_future(robot.manager.async_control(ends.wait))
    await steps()

    async with asyncio.timeout(1):
        assert await read(robot) == RoomSettingsAnswer("busy")

    ends.set()
    await running


# The robot's region


@pytest.fixture
async def starts(robot: Setup) -> Setup:
    """The robot that also takes a start of rooms with their own settings."""
    robot.robot.control_features = dataclasses.replace(
        FEATURES, is_exact_custom_mode_supported=True
    )
    await robot.poll(DOCKED)
    robot.robot.requests.clear()
    return robot


async def test_the_region_is_read_after_the_first_settings_once(
    starts: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # The robot has no carpets, so no row that asks for it.
    starts.robot.errors["room settings"] = [RobotTimeout("timed out")]
    await read(starts)
    await starts.settle()
    assert starts.robot.requests == ["room settings"]
    later(starts)

    assert await read(starts) == answer()
    await starts.settle()

    assert starts.robot.requests == ["room settings"] * 2 + [REGION]
    assert starts.robot.location() == "de"
    assert LINE.format("").strip() + ": the robot's region is asked once" in (
        caplog.messages
    )
    later(starts)
    await read(starts)
    await starts.settle()
    assert starts.robot.requests.count(REGION) == 1


async def test_a_region_that_failed_is_not_asked_again_in_the_run(
    starts: Setup,
) -> None:
    starts.robot.errors["device"] = [RobotTimeout("timed out")]
    assert await read(starts) == answer()
    await starts.settle()
    await starts.reload()

    assert await read(starts) == answer()
    await starts.settle()

    assert starts.robot.requests.count(REGION) == 1


async def test_a_region_whose_read_never_went_is_still_to_come(starts: Setup) -> None:
    async def lost() -> None:
        await starts.manager.async_read_room_table()
        # Before the read of the region had the slot.
        set_update_success(starts.core, False)
        starts.manager._lose_device_reads()

    await starts.manager.async_control(lost)
    await starts.settle()
    assert REGION not in starts.robot.requests
    set_update_success(starts.core, True)
    later(starts)

    await read(starts)
    await starts.settle()

    assert starts.robot.requests.count(REGION) == 1


async def test_a_region_that_waited_through_a_reload_is_still_to_come(
    starts: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    async def twice() -> None:
        await starts.manager.async_read_room_table()
        # It waits for this control, so it is not asked for again.
        await starts.manager.async_read_room_table()
        await asyncio.Event().wait()

    control = asyncio.ensure_future(starts.manager.async_control(twice))
    await steps()
    told = [m for m in caplog.messages if m.endswith("region is asked once")]
    assert len(told) == 1
    await starts.reload()
    await control
    assert REGION not in starts.robot.requests

    await read(starts)
    await starts.settle()

    assert starts.robot.requests.count(REGION) == 1


async def test_a_region_that_failed_as_core_was_lost_is_not_asked_again(
    starts: Setup,
) -> None:
    starts.robot.errors["device"] = [RobotTimeout("timed out")]
    starts.robot.held, starts.robot.gate = {"device"}, asyncio.Event()
    await read(starts)
    await steps()
    assert starts.robot.requests.count(REGION) == 1
    set_update_success(starts.core, False)
    starts.manager._lose_device_reads()
    await starts.release()
    set_update_success(starts.core, True)
    later(starts)

    assert await read(starts) == answer()
    await starts.settle()

    assert starts.robot.requests.count(REGION) == 1


async def test_the_region_asked_for_the_carpets_counts(starts: Setup) -> None:
    starts.robot.errors["device"] = [RobotTimeout("timed out")]
    starts.manager.request_device_reads(["robot_location"])
    await starts.settle()

    await read(starts)
    await starts.settle()

    assert starts.robot.requests.count(REGION) == 1


def carpet_mode(setup: Setup) -> str:
    """Where the row that needs the region stands."""
    [row] = [r for r in setup.manager.live.device_settings if r.key == "carpet_mode"]
    return row.status


@pytest.fixture
async def carpets(starts: Setup) -> Setup:
    """The same robot with carpets, whose region is not known."""
    starts.robot.facts = dataclasses.replace(CARPETS, location=None)
    await starts.poll(DOCKED)
    starts.robot.requests.clear()
    assert carpet_mode(starts) == "unasked"
    return starts


async def test_a_region_that_failed_for_the_rooms_is_no_failure_of_the_carpets(
    carpets: Setup,
) -> None:
    carpets.robot.errors["device"] = [RobotTimeout("timed out")]
    await read(carpets)
    await carpets.settle()

    assert carpets.robot.requests == ["room settings", REGION]
    assert carpet_mode(carpets) == "unasked"
    assert carpets.manager.device_read_counts()["unread"] == 0

    # Their own read of it goes at once, not ten seconds later.
    assert carpets.manager.async_read_device_settings("carpet") == "ok"
    await carpets.settle()
    assert carpets.robot.requests.count(REGION) == 2


async def test_a_region_not_sent_for_the_rooms_is_no_failure_of_the_carpets(
    carpets: Setup,
) -> None:
    async def lost() -> None:
        await carpets.manager.async_read_room_table()
        set_update_success(carpets.core, False)
        carpets.manager._lose_device_reads()

    await carpets.manager.async_control(lost)
    await carpets.settle()

    assert REGION not in carpets.robot.requests
    assert carpets.manager.device_read_counts()["unread"] == 0


@pytest.mark.parametrize("row", [None, "carpet_mode"])
async def test_a_region_that_failed_as_the_carpets_asked_too_is_theirs(
    carpets: Setup, row: str | None
) -> None:
    # The other reads of the row have their answers: only the region is missing.
    carpets.robot.device_answers |= {"carpet_clean_mode": 3, "switch_status": 19}
    carpets.robot.errors["device"] = [RobotTimeout("timed out")]
    carpets.robot.held, carpets.robot.gate = {"device"}, asyncio.Event()
    await read(carpets)
    await steps()
    assert carpets.robot.requests.count(REGION) == 1

    assert carpets.manager.async_read_device_settings("carpet", row) == "ok"
    await carpets.release()

    assert carpets.robot.requests.count(REGION) == 1
    assert carpet_mode(carpets) == "unread"


async def test_the_region_is_not_read_without_a_need(robot: Setup) -> None:
    # Without the start of rooms with their own settings.
    await read(robot)
    await robot.settle()
    # With it, when the carpets had it read already.
    robot.robot.control_features = dataclasses.replace(
        FEATURES, is_exact_custom_mode_supported=True
    )
    robot.robot.facts = dataclasses.replace(CARPETS, location="de")
    later(robot)
    await read(robot)
    await robot.settle()

    assert REGION not in robot.robot.requests


# What the card is told


async def test_the_live_state_says_what_the_robot_takes(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    line = f"Settings of each room of {SHORT}: {{}}, rooms started with them: {{}}"
    for mode, exact in ((True, True), (False, True), (True, False)):
        robot.robot.control_features = dataclasses.replace(
            FEATURES,
            clean_modes=dataclasses.replace(
                FEATURES.clean_modes, is_custom_mode_supported=mode
            ),
            is_exact_custom_mode_supported=exact,
        )
        caplog.clear()
        await robot.poll(DOCKED)
        await robot.poll(DOCKED)
        starts = mode and exact
        assert robot.manager.live.control_features == ActionFeatures(
            order=True, room_settings=mode, custom_start=starts
        )
        assert caplog.messages.count(line.format(mode, starts)) == 1


def test_the_payload_has_every_room_of_the_map() -> None:
    few = dataclasses.replace(ROOMS, labels=(ROOMS.labels[4], ROOMS.labels[2]))
    features = dataclasses.replace(FEATURES, is_custom_clean_mode_count_supported=True)
    table: RoomTable = (entry(3, seq_type=1, repeat=1), entry(25))

    payload = room_settings_payload(answer(table), features, few)

    assert payload["rooms"] == [
        {
            "id": 3,
            "own": True,
            "mode": "vac_then_mop",
            "fan": 103,
            "water": 245,
            "route": 300,
            "passes": 1,
        },
        {
            "id": 5,
            "own": False,
            "mode": "vac_and_mop",
            "fan": 102,
            "water": 235,
            "route": 300,
            "passes": 1,
        },
    ]


@pytest.mark.parametrize("counts", [True, False])
def test_the_payload_offers_the_passes_only_where_a_room_keeps_them(
    counts: bool,
) -> None:
    features = dataclasses.replace(
        FEATURES, is_custom_clean_mode_count_supported=counts
    )

    modes = room_settings_payload(answer(), features, ROOMS)["modes"]

    assert [one["mode"] for one in modes] == [
        "vac_then_mop",
        "vac_and_mop",
        "mop",
        "vacuum",
    ]
    offered = {}
    for one in modes:
        assert [s["key"] for s in one["settings"]] == [
            "fan",
            "water",
            "route",
            "passes",
        ]
        passes = one["settings"][3]
        assert passes["default"] == 1
        offered[one["mode"]] = passes["options"]
    assert bool(offered["vac_and_mop"]) is counts
    assert bool(offered["vac_then_mop"]) is counts


@pytest.mark.parametrize(
    ("entries", "many", "free"),
    [(0, False, 16), (3, False, 13), (17, False, 0), (3, True, None)],
)
def test_the_payload_says_how_many_more_rooms_may_have_settings(
    entries: int, many: bool, free: int | None
) -> None:
    features = dataclasses.replace(FEATURES, is_max_zone_opened_supported=many)
    # Those that are not on this map count too: the robot keeps one table.
    table: RoomTable = tuple(entry(room) for room in range(1, entries + 1))

    assert room_settings_payload(answer(table), features, ROOMS)["free_rooms"] == free


def test_an_answer_for_other_rooms_than_those_of_now_is_none() -> None:
    for rooms in (None, OTHER_MAP, OTHER_VERSION):
        payload = room_settings_payload(answer(), FEATURES, rooms)
        assert set(payload) == {"code", "modes"}
        assert payload["code"] == "unavailable"
    # Nor can anything be said without the features.
    assert room_settings_payload(answer(), None, ROOMS) == {"code": "unavailable"}


# The source


def _source(answered: AsyncMock, *, routes: bool = True) -> RawCommandSource:
    return RawCommandSource(
        SimpleNamespace(
            command=SimpleNamespace(send=answered),
            device_features=SimpleNamespace(is_clean_route_setting_supported=routes),
        )
    )


async def test_the_source_reads_the_table() -> None:
    answered = AsyncMock(return_value=[entry(3)])

    assert await _source(answered).room_settings() == (entry(3),)
    answered.assert_awaited_once_with("get_customize_clean_mode", [])

    # The route is a must only where the robot has routes.
    bare = {"segment": 3, "fan_power": 102, "water_box_mode": 200}
    answered = AsyncMock(return_value=[bare])
    assert await _source(answered, routes=False).room_settings() == (bare,)
    with pytest.raises(ValueError, match="mop_mode"):
        await _source(answered).room_settings()


async def test_the_source_tells_an_unanswered_table_apart() -> None:
    error = RoborockException("Command timed out after 10.0s")
    with pytest.raises(RobotTimeout, match="a room settings request timed out"):
        await _source(AsyncMock(side_effect=error)).room_settings()


async def test_the_source_tells_the_region_once_it_was_read() -> None:
    region = [{"local_info": {"location": "US"}}]
    source = _source(AsyncMock(return_value=region))
    assert source.location() is None

    await source.async_read_device("robot_location")

    assert source.location() == "us"


# SmartPlan, whose table is a plan of the robot and not the user's

SMART_PLAN = {"fan_power": 110, "water_box_mode": 209, "mop_mode": 306}
CUSTOM = {"fan_power": 106, "water_box_mode": 204, "mop_mode": 302}
WHY = "the robot may be in SmartPlan"


@pytest.mark.parametrize(
    "values",
    [
        SMART_PLAN,
        {"fan_power": 110},
        {"water_box_mode": 209},
        # The route decides only where one of the two others is not known.
        {"fan_power": None, "mop_mode": 306},
        {"water_box_mode": None, "mop_mode": 306},
    ],
    ids=["all", "suction", "water", "route, no suction", "route, no water"],
)
async def test_in_smart_plan_the_robot_is_not_asked(
    robot: Setup, caplog: pytest.LogCaptureFixture, values: dict[str, int]
) -> None:
    await robot.poll(DOCKED | CUSTOM | values)
    robot.robot.requests.clear()

    assert await read(robot) == RoomSettingsAnswer("unavailable")

    assert robot.robot.requests == []
    assert LINE.format(f"not asked: {WHY}") in caplog.messages
    # Nor in a control, whose read goes past the client's limits.
    with pytest.raises(MapChangedError, match=WHY):
        await robot.manager.async_read_room_table()
    assert reads(robot) == 0


@pytest.mark.parametrize(
    "values",
    [DOCKED, DOCKED | CUSTOM, DOCKED | CUSTOM | {"mop_mode": 306}],
    ids=["plain", "custom", "an old route of SmartPlan"],
)
async def test_outside_smart_plan_the_table_is_the_user_s(
    robot: Setup, values: dict[str, Any]
) -> None:
    await robot.poll(values)

    assert await read(robot) == answer()


async def test_smart_plan_that_comes_during_the_read_keeps_nothing(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    task = await held(robot, "room settings", read(robot))
    await robot.poll(DOCKED | SMART_PLAN, seconds=0)
    await robot.release()

    assert await task == RoomSettingsAnswer("unavailable")
    assert LINE.format(f"not kept: {WHY}") in caplog.messages
    assert robot.manager.room_settings_answer().kept is None

    # The next read asks at once, not only after the ten seconds.
    await robot.poll(DOCKED, seconds=0)
    assert await read(robot) == answer()
    assert reads(robot) == 2


async def test_smart_plan_makes_the_table_forgotten(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await read(robot) == answer()

    await robot.poll(DOCKED | SMART_PLAN, seconds=0)

    assert robot.manager.room_settings_answer() == RoomSettingsAnswer("unavailable")
    assert LINE.format(f"forgotten: {WHY}") in caplog.messages
    await robot.poll(DOCKED, seconds=0)
    robot.robot.table = ()
    assert await read(robot) == answer(())


async def test_smart_plan_that_only_our_own_answer_told_counts(robot: Setup) -> None:
    """Our ``get_status`` may be newer than core's."""
    robot.robot.status_values = SMART_PLAN
    await robot.manager.async_read_clean_status()

    assert robot.manager.may_be_in_smart_plan()

    # One update of core's may still be older than that answer, a second not.
    await robot.poll(DOCKED, seconds=0)
    assert robot.manager.may_be_in_smart_plan()
    await robot.poll(DOCKED, seconds=0)
    assert not robot.manager.may_be_in_smart_plan()


async def test_our_own_answer_without_smart_plan_ends_it(robot: Setup) -> None:
    """Also what an earlier answer told."""
    robot.robot.status_values = SMART_PLAN
    await robot.manager.async_read_clean_status()
    # The same codes as core's.
    robot.robot.status_values = None
    await robot.manager.async_read_clean_status()

    assert not robot.manager.may_be_in_smart_plan()


async def test_the_live_state_says_when_the_settings_are_withheld(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """From SmartPlan to Customize the suction is pushed first, then the water."""
    pushed: list[tuple[Any, bool]] = []
    robot.manager.add_live_listener(
        lambda live, _: pushed.append(
            (live.cleaning.mode, live.cleaning.room_settings_withheld)
        )
    )
    await robot.poll(DOCKED | SMART_PLAN)
    await robot.poll(DOCKED | SMART_PLAN | {"fan_power": 106}, seconds=0)
    assert await read(robot) == RoomSettingsAnswer("unavailable")
    await robot.poll(
        DOCKED | SMART_PLAN | {"fan_power": 106, "water_box_mode": 204}, seconds=0
    )

    assert list(dict.fromkeys(pushed)) == [
        ("smart_mode", True),
        ("custom", True),
        ("custom", False),
    ]
    assert await read(robot) == answer()
    lines = [m for m in caplog.messages if m.startswith(LINE.format("withheld"))]
    assert lines == [LINE.format("withheld: True"), LINE.format("withheld: False")]


async def test_core_that_is_behind_our_own_answer_withholds_them(robot: Setup) -> None:
    """Our ``get_status`` says Customize already, core still SmartPlan."""
    await robot.poll(DOCKED | SMART_PLAN)
    robot.robot.status_values = CUSTOM
    await robot.manager.async_read_clean_status()
    shown = robot.manager.live.cleaning

    assert shown is not None
    assert (shown.mode, shown.room_settings_withheld) == ("custom", True)
    await robot.poll(DOCKED | CUSTOM, seconds=0)
    assert robot.manager.live.cleaning is not None
    assert not robot.manager.live.cleaning.room_settings_withheld


async def test_a_read_in_smart_plan_does_not_take_the_slot(
    robot: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    """It neither waits for a request in flight nor holds one back."""
    await robot.poll(DOCKED | SMART_PLAN)
    slot = AsyncMock(side_effect=AssertionError("the slot was taken"))
    monkeypatch.setattr(robot.manager, "async_control", slot)

    assert await read(robot) == RoomSettingsAnswer("unavailable")
    slot.assert_not_awaited()


async def test_a_model_without_water_goes_by_the_suction(robot: Setup) -> None:
    robot.robot.control_features = dataclasses.replace(
        robot.robot.control_features,
        clean_modes=dataclasses.replace(
            robot.robot.control_features.clean_modes, is_support_water_mode=False
        ),
    )
    old_route = {"fan_power": 102, "water_box_mode": None, "mop_mode": 306}
    await robot.poll(DOCKED | old_route)
    assert not robot.manager.may_be_in_smart_plan()

    await robot.poll(DOCKED | old_route | {"fan_power": 110})
    assert robot.manager.may_be_in_smart_plan()


def test_the_suction_alone_decides_on_a_model_without_water() -> None:
    assert has_smart_plan_code(110, None, None, has_water=False)
    assert has_smart_plan_code(None, None, 306, has_water=False)
    assert not has_smart_plan_code(102, None, 306, has_water=False)
    assert not has_smart_plan_code(102, 209, 306, has_water=False)


async def test_the_suggestion_says_why_it_is_none_in_smart_plan(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await read(robot) == answer()
    await robot.poll(DOCKED | SMART_PLAN, seconds=0)

    assert robot.manager.room_advice(robot.robot.features()) is None
    assert f"Room advice of {SHORT}: none ({WHY})" in caplog.messages
