"""The read of the cleaning order of the rooms, for the card.

One ``get_clean_sequence`` in the control slot, on a client's request only, at
most one per vacuum within ``MAP_READ_FRESH_SECONDS``, kept in memory with the map
and the version of its rooms it was read (or stored by a control) for. A read
that failed is never answered as a robot without an order.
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
from homeassistant.core import HomeAssistant
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard.const import MAP_READ_FRESH_SECONDS
from custom_components.roborock_dashboard.control import ControlResult
from custom_components.roborock_dashboard.manager import (
    CleanOrderAnswer,
    async_get_managers,
)
from custom_components.roborock_dashboard.parsing import MapRooms
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlTimeout,
    RawCommandSource,
    RobotTimeout,
)
from tests.integration.test_control_order import (
    DOCKED,
    FEATURES,
    ROOMS,
    docked,  # noqa: F401 - a fixture
    send,
    show_map,
)
from tests.live_helpers import set_update_success
from tests.photo_robot import SHORT, Setup
from tests.sim.commands import WRITES, check_received
from tests.sim.core import Simulated

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Cleaning order of " + SHORT + " {}"
READ = CleanOrderAnswer("ok", 0, (5, 2, 4), ROOMS.version)
OTHER_VERSION = dataclasses.replace(ROOMS, version="fedcba9876543210")
OTHER_MAP = dataclasses.replace(ROOMS, map=1)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


@pytest.fixture
async def robot(docked: Setup) -> Setup:  # noqa: F811 - the fixture imported above
    """The docked robot of the row's tests, which keeps the order 5, 2, 4."""
    docked.robot.order = [5, 2, 4]
    return docked


async def read(setup: Setup) -> CleanOrderAnswer:
    async with asyncio.timeout(5):
        return await setup.manager.async_read_clean_order()


def reads(setup: Setup) -> int:
    return setup.robot.requests.count("order")


async def steps() -> None:
    for _ in range(10):
        await asyncio.sleep(0)


async def held(setup: Setup, kind: str, job: Any) -> asyncio.Task[Any]:
    """A read or a control whose request stays in flight until ``release``."""
    setup.robot.held = {kind}
    setup.robot.gate = asyncio.Event()
    task = asyncio.ensure_future(job)
    await steps()
    assert not task.done()
    return task


# One read


async def test_the_order_is_read_once_in_the_control_slot(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    task = await held(robot, "order", read(robot))

    assert robot.manager.job_in_flight == "cleaning order read"
    # Another client's read waits for it, and so does a control.
    again = asyncio.ensure_future(read(robot))
    await steps()
    control = asyncio.ensure_future(send(robot))
    await steps()
    assert not control.done()
    assert robot.robot.sent == []
    await robot.release()

    assert await task == READ
    assert reads(robot) == 1
    assert LINE.format("read: 3 room(s), 0 not on the map left out") in caplog.messages
    assert not [m for m in caplog.messages if "5, 2" in m]
    # It is no control: the one that waited goes at once after it, and the other
    # read is answered with what it stored.
    assert await control == ControlResult("ok")
    assert await again == READ
    assert reads(robot) == 1


async def test_within_ten_seconds_it_is_answered_from_memory(robot: Setup) -> None:
    assert await read(robot) == READ
    robot.robot.order = [4]

    # Whichever client asks.
    robot.clock.now += MAP_READ_FRESH_SECONDS - 1
    assert await read(robot) == READ
    assert reads(robot) == 1

    robot.clock.now += 1
    assert await read(robot) == CleanOrderAnswer("ok", 0, (4,), ROOMS.version)
    assert reads(robot) == 2


async def test_no_order_is_an_answer_too(robot: Setup) -> None:
    robot.robot.order = []

    assert await read(robot) == CleanOrderAnswer("ok", 0, (), ROOMS.version)


async def test_what_is_no_room_of_the_map_is_left_out(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    robot.robot.order = [30, 5, 5, 2, 31]

    assert await read(robot) == CleanOrderAnswer("ok", 0, (5, 2), ROOMS.version)
    assert LINE.format("read: 2 room(s), 2 not on the map left out") in caplog.messages


async def test_an_order_of_other_rooms_only_is_no_empty_order(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # The robot is on another map than core knows, or keeps rooms that are gone.
    robot.robot.order = [30, 31]

    assert await read(robot) == CleanOrderAnswer("unavailable")
    assert LINE.format("not kept: none of its 2 room(s) on the map") in caplog.messages
    assert await read(robot) == CleanOrderAnswer("busy")
    assert reads(robot) == 1


async def test_nothing_reads_it_by_itself(robot: Setup) -> None:
    await robot.poll(DOCKED, seconds=3600)
    set_update_success(robot.core, False)
    set_update_success(robot.core, True)
    await robot.reload()
    await robot.poll(DOCKED, seconds=3600)

    assert reads(robot) == 0


# No answer


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (RobotTimeout("a cleaning order request timed out"), "timeout"),
        (RoborockException("unknown"), "failed"),
        (ValueError("no list of rooms"), "failed"),
    ],
)
async def test_a_failed_read_is_no_empty_order_and_is_not_repeated(
    robot: Setup, caplog: pytest.LogCaptureFixture, error: Exception, code: str
) -> None:
    robot.robot.errors["order"] = [error]

    assert await read(robot) == CleanOrderAnswer(code)  # type: ignore[arg-type]
    assert LINE.format(f"not read: {type(error).__name__}") in caplog.messages

    # Asked, so not again within the ten seconds, and never answered as none.
    assert await read(robot) == CleanOrderAnswer("busy")
    assert LINE.format("not asked: asked less than 10s ago") in caplog.messages
    assert reads(robot) == 1
    robot.clock.now += MAP_READ_FRESH_SECONDS
    assert await read(robot) == READ


@pytest.mark.parametrize(
    ("error", "seconds", "first", "second"),
    [
        # Both connections of the library waited for an answer.
        (
            RobotTimeout("timed out"),
            20,
            CleanOrderAnswer("timeout"),
            CleanOrderAnswer("busy"),
        ),
        # A late answer is as good as a quick one.
        (None, 11, READ, READ),
    ],
    ids=["unanswered", "answered late"],
)
async def test_the_ten_seconds_run_from_the_end_of_a_slow_read(
    robot: Setup,
    error: Exception | None,
    seconds: int,
    first: CleanOrderAnswer,
    second: CleanOrderAnswer,
) -> None:
    robot.robot.errors["order"] = [error]
    task = await held(robot, "order", read(robot))
    robot.clock.now += seconds
    await robot.release()
    assert await task == first

    robot.clock.now += MAP_READ_FRESH_SECONDS - 1
    assert await read(robot) == second
    assert reads(robot) == 1

    robot.clock.now += 1
    assert await read(robot) == READ
    assert reads(robot) == 2


async def test_a_failed_read_forgets_the_order_before_it(robot: Setup) -> None:
    assert await read(robot) == READ
    robot.clock.now += MAP_READ_FRESH_SECONDS
    robot.robot.errors["order"] = [RobotTimeout("timed out")]

    assert await read(robot) == CleanOrderAnswer("timeout")
    assert await read(robot) == CleanOrderAnswer("busy")


async def test_a_robot_without_the_feature_is_not_asked(robot: Setup) -> None:
    robot.robot.control_features = dataclasses.replace(
        FEATURES, is_order_clean_supported=False
    )

    assert await read(robot) == CleanOrderAnswer("unsupported")
    assert reads(robot) == 0


async def test_a_vacuum_that_is_away_is_not_asked(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await read(robot) == READ
    set_update_success(robot.core, False)

    # Not from memory either.
    assert await read(robot) == CleanOrderAnswer("unavailable")
    assert LINE.format("not asked: last core update failed") in caplog.messages
    assert reads(robot) == 1


async def test_features_that_cannot_be_read_are_unavailable(
    robot: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> object:
        raise ZeroDivisionError

    monkeypatch.setattr(robot.robot, "features", broken)

    assert await read(robot) == CleanOrderAnswer("unavailable")
    assert (
        LINE.format("not asked: features not read: ZeroDivisionError")
        in caplog.messages
    )


async def test_an_error_of_the_slot_is_unavailable(
    robot: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        robot.manager, "async_control", AsyncMock(side_effect=ZeroDivisionError)
    )

    assert await read(robot) == CleanOrderAnswer("unavailable")
    assert LINE.format("not read: ZeroDivisionError") in caplog.messages


async def test_a_stop_during_the_read_is_unavailable(robot: Setup) -> None:
    task = await held(robot, "order", read(robot))

    await robot.manager.async_stop()

    assert await task == CleanOrderAnswer("unavailable")


# The map it belongs to


@pytest.mark.parametrize(
    ("flag", "rooms"),
    [(None, None), (0, None), (1, ROOMS)],
    ids=["no map", "no rooms", "rooms of another map"],
)
async def test_without_the_rooms_of_the_map_nothing_is_asked(
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    flag: int | None,
    rooms: MapRooms | None,
) -> None:
    show_map(robot, flag, rooms)
    await robot.poll(DOCKED)

    assert await read(robot) == CleanOrderAnswer("unavailable")
    assert reads(robot) == 0
    assert LINE.format("not asked: no rooms of the current map") in caplog.messages


async def test_a_map_that_went_while_the_read_waited_is_not_asked_about(
    robot: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def wait(*_args: object, **_kwargs: object) -> None:
        # A request of ours was in flight; meanwhile core switched its map.
        robot.robot.current_map_flag = lambda: 1  # type: ignore[method-assign]

    monkeypatch.setattr(robot.manager, "_control_wait", wait)

    assert await read(robot) == CleanOrderAnswer("unavailable")
    assert reads(robot) == 0
    assert LINE.format("not asked: no rooms of the current map") in caplog.messages


@pytest.mark.parametrize(
    ("flag", "rooms"),
    [(1, OTHER_MAP), (0, OTHER_VERSION), (0, None)],
    ids=["another map", "another version", "no rooms"],
)
async def test_a_map_that_changed_during_the_read_keeps_nothing(
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    flag: int,
    rooms: MapRooms | None,
) -> None:
    task = await held(robot, "order", read(robot))
    show_map(robot, flag, rooms)
    await robot.poll(DOCKED, seconds=0)
    await robot.release()

    assert await task == CleanOrderAnswer("unavailable")
    assert LINE.format("not kept: the map or its rooms changed") in caplog.messages
    # Not even for the map it was asked on, once that is back.
    show_map(robot, 0, ROOMS)
    await robot.poll(DOCKED, seconds=0)
    assert await read(robot) == CleanOrderAnswer("busy")


@pytest.mark.parametrize(
    ("flag", "rooms"),
    [(1, OTHER_MAP), (0, OTHER_VERSION)],
    ids=["another map", "another version"],
)
async def test_an_order_is_not_answered_for_another_map_or_version(
    robot: Setup, flag: int, rooms: MapRooms
) -> None:
    assert await read(robot) == READ
    show_map(robot, flag, rooms)
    await robot.poll(DOCKED, seconds=0)

    assert await read(robot) == CleanOrderAnswer("busy")
    assert reads(robot) == 1
    robot.clock.now += MAP_READ_FRESH_SECONDS
    assert await read(robot) == CleanOrderAnswer("ok", flag, (5, 2, 4), rooms.version)


async def test_core_s_map_flag_alone_ends_an_order(robot: Setup) -> None:
    # Core knows the new map before its rooms are read at the next update.
    assert await read(robot) == READ
    robot.robot.current_map_flag = lambda: 1  # type: ignore[method-assign]

    assert await read(robot) == CleanOrderAnswer("unavailable")


async def test_a_reload_forgets_the_order(robot: Setup) -> None:
    assert await read(robot) == READ

    await robot.reload()

    robot.robot.order = [2]
    assert await read(robot) == CleanOrderAnswer("ok", 0, (2,), ROOMS.version)
    assert reads(robot) == 2


# After a control stored one


@pytest.mark.parametrize("segments", [[4, 5], []])
async def test_an_order_that_went_through_is_the_one_kept(
    robot: Setup, caplog: pytest.LogCaptureFixture, segments: list[int]
) -> None:
    assert await read(robot) == READ
    data = {"map": 0, "map_rooms_version": ROOMS.version, "segments": segments}

    assert await send(robot, data) == ControlResult("ok")

    assert await read(robot) == CleanOrderAnswer(
        "ok", 0, tuple(segments), ROOMS.version
    )
    assert reads(robot) == 1
    assert LINE.format(f"kept as stored: {len(segments)} room(s)") in caplog.messages


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (ControlTimeout("a control request timed out"), "timeout"),
        (ControlAnswerError("RoborockException"), "failed"),
    ],
)
async def test_an_order_that_did_not_go_through_is_read_again_at_once(
    robot: Setup, error: Exception, code: str
) -> None:
    assert await read(robot) == READ
    robot.robot.errors["control"] = [error]
    data = {"map": 0, "map_rooms_version": ROOMS.version, "segments": [4]}
    assert await send(robot, data) == ControlResult(code)  # type: ignore[arg-type]

    # The robot may have taken it: asked, also within the ten seconds.
    robot.robot.order = [4]
    assert await read(robot) == CleanOrderAnswer("ok", 0, (4,), ROOMS.version)
    assert reads(robot) == 2


async def test_a_refused_order_leaves_the_one_known(robot: Setup) -> None:
    assert await read(robot) == READ
    data = {"map": 0, "map_rooms_version": ROOMS.version, "segments": [30]}

    assert await send(robot, data) == ControlResult("refused", "not_offered")

    assert await read(robot) == READ
    assert reads(robot) == 1


@pytest.mark.parametrize("known", [True, False])
async def test_a_read_during_a_write_never_gives_the_order_before_it(
    robot: Setup, known: bool
) -> None:
    if known:
        assert await read(robot) == READ
    data = {"map": 0, "map_rooms_version": ROOMS.version, "segments": [4]}
    task = await held(robot, "control", send(robot, data))

    assert await read(robot) == CleanOrderAnswer("busy")

    await robot.release()
    assert await task == ControlResult("ok")
    assert await read(robot) == CleanOrderAnswer("ok", 0, (4,), ROOMS.version)


@pytest.mark.parametrize(
    ("flag", "rooms"),
    [(1, OTHER_MAP), (0, OTHER_VERSION)],
    ids=["another map", "another version"],
)
async def test_a_map_that_changed_during_a_slow_write_keeps_nothing(
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    flag: int,
    rooms: MapRooms,
) -> None:
    data = {"map": 0, "map_rooms_version": ROOMS.version, "segments": [4]}
    task = await held(robot, "control", send(robot, data))
    show_map(robot, flag, rooms)
    await robot.poll(DOCKED, seconds=12)
    await robot.release()

    # It went through, for rooms that are not the current ones any more.
    assert await task == ControlResult("ok")
    assert LINE.format("not kept: the map or its rooms changed") in caplog.messages
    assert await read(robot) == CleanOrderAnswer("ok", flag, (5, 2, 4), rooms.version)
    assert reads(robot) == 1


# The live payload


async def test_the_live_state_says_whether_there_is_an_order(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert robot.manager.live.control_features.order is True
    pushed: list[bool] = []
    robot.manager.add_live_listener(
        lambda live, _events: pushed.append(live.control_features.order)
    )
    for supported in (False, True):
        robot.robot.control_features = dataclasses.replace(
            FEATURES, is_order_clean_supported=supported
        )
        await robot.poll(DOCKED)
        await robot.poll(DOCKED)

    assert pushed == [False, True]
    line = f"Cleaning order of {SHORT} supported: {{}}"
    assert caplog.messages.count(line.format(True)) == 1
    assert caplog.messages.count(line.format(False)) == 1


async def test_the_first_state_says_it_before_any_update(robot: Setup) -> None:
    await robot.reload()

    assert robot.manager.live.control_features.order is True


async def test_features_not_read_keep_what_the_card_was_told(
    robot: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> object:
        raise ZeroDivisionError

    monkeypatch.setattr(robot.robot, "features", broken)

    await robot.poll(DOCKED | {"battery": 41})

    assert robot.manager.live.control_features.order is True
    assert robot.manager.live.battery == 41


# The source


def _source(send_: AsyncMock) -> RawCommandSource:
    return RawCommandSource(SimpleNamespace(command=SimpleNamespace(send=send_)))


@pytest.mark.parametrize("answer", [[5, 2, 4], []])
async def test_the_source_reads_a_flat_list(answer: list[int]) -> None:
    send_ = AsyncMock(return_value=answer)

    assert await _source(send_).clean_order() == answer
    send_.assert_awaited_once_with("get_clean_sequence")


@pytest.mark.parametrize(
    "answer", [None, {}, "ok", 5, [[5, 2]], [5, "2"], [5, True], [5, 2.0], [{}]]
)
async def test_the_source_takes_nothing_else_for_an_order(answer: object) -> None:
    with pytest.raises(ValueError, match="no list of rooms") as caught:
        await _source(AsyncMock(return_value=answer)).clean_order()
    assert str(caught.value) == "no list of rooms"


async def test_the_source_tells_an_unanswered_order_apart() -> None:
    error = RoborockException("Command timed out after 10.0s")
    with pytest.raises(RobotTimeout, match="a cleaning order request timed out"):
        await _source(AsyncMock(side_effect=error)).clean_order()


# On the simulated vacuum


async def test_a_client_reads_what_the_robot_keeps(
    hass: HomeAssistant, simulated: Simulated, hass_ws_client: Any
) -> None:
    """Over the real source, library and websocket; an order stored by a client."""
    [manager] = async_get_managers(hass)
    rooms = manager.map_rooms
    assert rooms is not None
    first, second, *_ = [label.id for label in rooms.labels]
    simulated.vacuum.clean_sequence = [second, first]
    client = await hass_ws_client(hass)
    request = {
        "type": "roborock_dashboard/clean_order",
        "entity_id": simulated.vacuum_entity_id,
    }

    await client.send_json_auto_id(request)
    assert (await client.receive_json())["result"] == {
        "code": "ok",
        "map": rooms.map,
        "map_rooms_version": rooms.version,
        "segments": [second, first],
    }

    await client.send_json_auto_id(
        {
            "type": "roborock_dashboard/control",
            "entity_id": simulated.vacuum_entity_id,
            "action": "order",
            "map": rooms.map,
            "map_rooms_version": rooms.version,
            "segments": [first],
        }
    )
    assert (await client.receive_json())["result"] == {"code": "ok"}
    await client.send_json_auto_id(request)
    assert (await client.receive_json())["result"]["segments"] == [first]

    names = [name for name, _ in simulated.vacuum.sent]
    assert names.count("get_clean_sequence") == 1
    assert [name for name in names if name in WRITES] == ["set_clean_sequence"]
    check_received(simulated.vacuum)
