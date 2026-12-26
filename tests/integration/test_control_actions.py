"""The rows of the actions during a clean: ``skip`` and ``add_area``.

What the robot gets, compared with the app plugin, and the checks before it: a
clean runs, the place to skip is the one the robot's own timeline has just
named, and the area lies on the current map. Both go out once, and one read of
the live timeline follows them.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
from collections.abc import Awaitable, Callable, Mapping
from pathlib import Path
from types import SimpleNamespace
from typing import Any, NamedTuple

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import RoborockStateCode
from roborock.devices.rpc import v1_channel
from roborock.devices.rpc.v1_channel import RpcChannel, RpcStrategy
from roborock.exceptions import RoborockException
from roborock.protocols.v1_protocol import ResponseMessage
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol
from roborock.testing.channel import FakeChannel

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard import source as source_module
from custom_components.roborock_dashboard.const import (
    CONTROL_SPACING_SECONDS,
    MIN_ZONE_MM,
)
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.live import ActionFeatures
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEventType,
)
from custom_components.roborock_dashboard.parsing.map_blocks import MapGrid
from custom_components.roborock_dashboard.parsing.map_rooms import MapRooms, frame_of
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlTimeout,
    RawCommandSource,
)
from custom_components.roborock_dashboard.websocket import live_payload
from tests.integration.test_control_zones import ROOMS as ZONE_ROOMS
from tests.integration.test_control_zones import show_map
from tests.live_helpers import make_timeline, room_event
from tests.photo_robot import SHORT, Setup
from tests.sim.commands import WRITES, check_received
from tests.sim.core import Simulated
from tests.sim.house import KITCHEN
from tests.sim.script import RoomSettings, Script

PACKAGE = "custom_components.roborock_dashboard"
SKIP_LINE = "Control skip of " + SHORT + ": {}"
AREA_LINE = "Control add_area of " + SHORT + ": {}"
# A room clean that runs.
CLEANING: dict[str, Any] = {
    "state": RoborockStateCode.segment_cleaning,
    "in_cleaning": RoborockInCleaning.segment_clean_not_complete,
    "fan_power": 104,
    "water_box_mode": 225,
    "mop_mode": 300,
    "repeat": 1,
}
SKIP: tuple[str, dict[str, Any]] = ("app_skip_current_cleaning_area", {"source": 2})
# The grid of the zones' tests moved up: x from 25000 to 27000 mm, y from 23500
# to 25000; rooms below 24500, nothing above it.
ROOMS = dataclasses.replace(
    ZONE_ROOMS,
    frame=frame_of(MapGrid(top=470, left=500, height=30, width=40, cells=b"")),
)
AREA = [25000, 24000, 25800, 24800]
ADD: tuple[str, dict[str, Any]] = (
    "app_start_replenish_clean_area",
    {
        "zones": [[25000, 24800, 25800, 24800, 25800, 24000, 25000, 24000]],
        "source": 2,
    },
)
FEATURES = {
    "is_dynamically_skip_clean_zone_supported": True,
    "is_dynamically_add_clean_zones_supported": True,
}
# Where no clean runs, or not now: the status and why it is refused.
NOT_CLEANING: list[tuple[dict[str, Any], str]] = [
    ({"state": RoborockStateCode.paused}, "state paused"),
    ({"state": RoborockStateCode.returning_home}, "state returning_home"),
    (
        {"state": RoborockStateCode.going_to_wash_the_mop},
        "state going_to_wash_the_mop",
    ),
    ({"state": RoborockStateCode.washing_the_mop}, "state washing_the_mop"),
    ({"state": RoborockStateCode.emptying_the_bin}, "state emptying_the_bin"),
    (
        {
            "state": RoborockStateCode.charging,
            "in_cleaning": RoborockInCleaning.complete,
        },
        "state charging",
    ),
    ({"state": None}, "no state"),
    ({"in_cleaning": RoborockInCleaning.complete}, "no clean is open"),
    ({"in_cleaning": None}, "no clean is open"),
    ({"is_locating": 1}, "being located"),
]


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Files a test keeps go to its own folder, never into the repository."""
    return str(tmp_path)


def in_room(room: int | None) -> CleanTimeline:
    timeline = make_timeline(2)
    if room is not None:
        timeline.events[-1] = room_event(CleanTimelineEventType.segment_enter, room)
    return timeline


@pytest.fixture
async def cleaning(setup: Setup, monkeypatch: pytest.MonkeyPatch) -> Setup:
    """A room clean under way in room 16, on map 0 with two rooms."""
    # The read after an action goes at once; its wait has its own tests.
    monkeypatch.setattr(manager_module, "ACTION_READ_DELAY_SECONDS", 0)
    setup.robot.refs = []
    setup.robot.camera = 0x400
    setup.robot.control_features = dataclasses.replace(
        setup.robot.control_features, **FEATURES
    )
    setup.robot.current = in_room(16)
    show_map(setup, 0, ROOMS)
    await setup.poll(CLEANING)
    assert setup.manager.live.room_id == 16
    assert setup.manager.map_rooms == ROOMS
    setup.robot.requests.clear()
    return setup


async def send(setup: Setup, action: str, data: Mapping[str, object]) -> ControlResult:
    async with asyncio.timeout(5):
        return await async_control(setup.manager, action, data)


async def skip(setup: Setup, place: int = 16) -> ControlResult:
    return await send(setup, "skip", {"place": place})


async def add(
    setup: Setup, area: list[int] | None = None, flag: int = 0
) -> ControlResult:
    return await send(setup, "add_area", {"map": flag, "area": area or AREA})


type Act = Callable[[Setup], Awaitable[ControlResult]]


class Row(NamedTuple):
    """One of the two actions: how to ask it, what the robot gets, its log line."""

    act: Act
    command: tuple[str, dict[str, Any]]
    line: str


ACTIONS = [
    pytest.param(Row(skip, SKIP, SKIP_LINE), id="skip"),
    pytest.param(Row(add, ADD, AREA_LINE), id="add_area"),
]


def test_the_rows_send_one_command_each_and_once() -> None:
    assert COMMANDS["skip"].sends == frozenset({"app_skip_current_cleaning_area"})
    assert COMMANDS["add_area"].sends == frozenset({"app_start_replenish_clean_area"})
    for action in ("skip", "add_area"):
        rule = COMMANDS[action]
        assert rule.once
        assert rule.follow
        assert not rule.cleaning


# Skip


async def test_the_place_just_read_is_skipped(
    cleaning: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await skip(cleaning) == ControlResult("ok")

    assert cleaning.robot.requests[:2] == [
        "live",
        "control app_skip_current_cleaning_area",
    ]
    assert cleaning.robot.sent == [SKIP]
    assert cleaning.robot.sent_once == ["app_skip_current_cleaning_area"]
    assert SKIP_LINE.format("skip") in caplog.messages
    assert SKIP_LINE.format("ok") in caplog.messages
    # One read follows it, and core's read-back.
    await cleaning.settle()
    assert cleaning.core.refreshes == 1
    assert cleaning.robot.requests.count("live") == 2
    # The place is in no line of the control.
    assert not [m for m in caplog.messages if "Control skip" in m and "16" in m]


async def test_the_robot_moved_on_since_the_tap(
    cleaning: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """The card saw room 16; the read finds the robot in room 17."""
    cleaning.robot.current = in_room(17)

    assert await skip(cleaning) == ControlResult("refused", "place_changed")

    assert cleaning.robot.sent == []
    assert cleaning.core.refreshes == 0
    assert (
        SKIP_LINE.format("refused (place_changed: the robot is at another place)")
        in caplog.messages
    )
    # The card has the new place from that read.
    assert cleaning.manager.live.room_id == 17


async def test_no_place_now_is_a_changed_place(
    cleaning: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    cleaning.robot.current = in_room(None)

    assert await skip(cleaning) == ControlResult("refused", "place_changed")

    assert cleaning.robot.sent == []
    assert SKIP_LINE.format("refused (place_changed: no place is known)") in (
        caplog.messages
    )


async def test_an_added_area_can_be_skipped(cleaning: Setup) -> None:
    cleaning.robot.current = in_room(36)

    assert await skip(cleaning, 36) == ControlResult("ok")
    assert cleaning.robot.sent == [SKIP]


@pytest.mark.parametrize("zone", [41, 45])
async def test_a_zone_is_a_place_that_is_no_room_of_the_map(
    cleaning: Setup, zone: int
) -> None:
    """The robot reports a zone like a room, from 41 up, whoever numbered it."""
    cleaning.robot.current = in_room(zone)
    await cleaning.poll(
        CLEANING
        | {
            "state": RoborockStateCode.zoned_cleaning,
            "in_cleaning": RoborockInCleaning.zone_clean_not_complete,
        }
    )
    assert await skip(cleaning, zone) == ControlResult("ok")

    live = live_payload(cleaning.manager.live, False, locked=(), can_reset_rooms=True)
    assert live["room_id"] == zone
    assert str(zone) not in live["rooms"]
    assert live["task_rooms"] is None
    cleaning.clock.now += CONTROL_SPACING_SECONDS
    assert await add(cleaning) == ControlResult("ok")
    assert cleaning.robot.sent == [SKIP, ADD]


async def test_a_read_without_an_answer_skips_nothing(
    cleaning: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """The place shown is the tapped one, but the robot did not confirm it now."""
    cleaning.robot.errors["live"] = [TimeoutError()]

    assert await skip(cleaning) == ControlResult("unavailable")

    assert cleaning.manager.live.room_id == 16
    assert cleaning.robot.sent == []
    assert SKIP_LINE.format("unavailable (the read before it failed)") in (
        caplog.messages
    )


async def test_a_read_cut_short_skips_nothing(
    cleaning: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """The robot may be further than the last step that came: in the next room."""
    cleaning.robot.current = dataclasses.replace(in_room(16), complete=False)

    assert await skip(cleaning) == ControlResult("unavailable")

    await cleaning.settle()
    assert cleaning.robot.sent == []
    assert cleaning.robot.requests == ["live"]
    # What came is still shown.
    assert cleaning.manager.live.room_id == 16
    assert SKIP_LINE.format("unavailable (the read before it failed)") in (
        caplog.messages
    )
    assert (
        f"Live timeline of {SHORT}: the read before a control was not complete"
        in caplog.messages
    )


async def test_core_without_the_vacuum_after_the_read_skips_nothing(
    cleaning: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    read = cleaning.manager.async_read_live_for_control

    async def read_then_lost() -> bool:
        answered = await read()
        cleaning.core.last_update_success = False
        return answered

    monkeypatch.setattr(cleaning.manager, "async_read_live_for_control", read_then_lost)

    assert await skip(cleaning) == ControlResult("unavailable")

    assert cleaning.robot.sent == []
    assert SKIP_LINE.format("unavailable (last core update failed)") in caplog.messages


async def test_a_read_that_raises_skips_nothing(
    cleaning: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def broken() -> bool:
        raise ZeroDivisionError

    monkeypatch.setattr(cleaning.manager, "async_read_live_for_control", broken)

    assert await skip(cleaning) == ControlResult("unavailable")

    assert cleaning.robot.sent == []
    assert (
        SKIP_LINE.format("unavailable (the read before it failed: ZeroDivisionError)")
        in caplog.messages
    )


async def test_features_that_cannot_be_read_ask_the_robot_nothing(
    cleaning: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> object:
        raise ZeroDivisionError

    monkeypatch.setattr(cleaning.robot, "features", broken)

    assert await skip(cleaning) == ControlResult("unavailable")

    assert cleaning.robot.requests == []
    assert SKIP_LINE.format("unavailable (features not read: ZeroDivisionError)") in (
        caplog.messages
    )


async def test_a_state_that_changed_during_the_read_skips_nothing(
    cleaning: Setup,
) -> None:
    cleaning.robot.held = {"live"}
    cleaning.robot.gate = asyncio.Event()
    waiting = asyncio.ensure_future(skip(cleaning))
    for _ in range(10):
        await asyncio.sleep(0)
    await cleaning.poll(CLEANING | {"state": RoborockStateCode.paused}, seconds=0)
    await cleaning.release()

    assert await waiting == ControlResult("refused", "robot_busy")
    assert cleaning.robot.sent == []


# Both: when


@pytest.mark.parametrize("row", ACTIONS)
@pytest.mark.parametrize(("values", "detail"), NOT_CLEANING)
async def test_without_a_running_clean_nothing_goes(
    cleaning: Setup,
    caplog: pytest.LogCaptureFixture,
    row: Row,
    values: dict[str, Any],
    detail: str,
) -> None:
    await cleaning.poll(CLEANING | values)
    cleaning.robot.requests.clear()

    assert await row.act(cleaning) == ControlResult("refused", "robot_busy")

    # Not even the read: core's status already says it.
    assert cleaning.robot.requests == []
    assert cleaning.robot.sent == []
    assert row.line.format(f"refused (robot_busy: {detail})") in caplog.messages


@pytest.mark.parametrize("row", ACTIONS)
@pytest.mark.parametrize(
    ("state", "task"),
    [
        (RoborockStateCode.cleaning, RoborockInCleaning.global_clean_not_complete),
        (RoborockStateCode.zoned_cleaning, RoborockInCleaning.zone_clean_not_complete),
        (
            RoborockStateCode.segment_mopping,
            RoborockInCleaning.segment_clean_not_complete,
        ),
    ],
)
async def test_any_running_clean_takes_them(
    cleaning: Setup, row: Row, state: Any, task: Any
) -> None:
    await cleaning.poll(CLEANING | {"state": state, "in_cleaning": task})

    assert await row.act(cleaning) == ControlResult("ok")
    assert cleaning.robot.sent == [row.command]


@pytest.mark.parametrize(
    ("act", "line", "feature"),
    [
        (skip, SKIP_LINE, "is_dynamically_skip_clean_zone_supported"),
        (add, AREA_LINE, "is_dynamically_add_clean_zones_supported"),
    ],
)
async def test_without_its_feature_nothing_goes(
    cleaning: Setup,
    caplog: pytest.LogCaptureFixture,
    act: Act,
    line: str,
    feature: str,
) -> None:
    cleaning.robot.control_features = dataclasses.replace(
        cleaning.robot.control_features, **{feature: False}
    )

    assert await act(cleaning) == ControlResult("refused", "not_offered")

    assert cleaning.robot.requests == []
    assert line.format("refused (not_offered: no such feature)") in caplog.messages


@pytest.mark.parametrize("row", ACTIONS)
@pytest.mark.parametrize(
    ("error", "code"),
    [
        # It may have been carried out: look where the robot goes.
        (ControlTimeout("a control request timed out"), "timeout"),
        (ControlAnswerError("RoborockException"), "failed"),
    ],
)
async def test_a_command_that_does_not_go_through_is_not_sent_again(
    cleaning: Setup,
    caplog: pytest.LogCaptureFixture,
    row: Row,
    error: Exception,
    code: Any,
) -> None:
    cleaning.robot.errors["control"] = [error]

    assert await row.act(cleaning) == ControlResult(code)
    await cleaning.settle()

    assert cleaning.robot.sent == [row.command]
    sent_at = cleaning.robot.requests.index(f"control {row.command[0]}")
    assert cleaning.robot.requests[sent_at + 1 :] == ["live"] * (code == "timeout")
    assert cleaning.core.refreshes == 0
    given_up = "the robot did not answer in 9 s, given up before a second send"
    logged = row.line.format(f"timeout ({given_up})") in caplog.messages
    assert logged is (code == "timeout")


# An added area


async def test_an_area_goes_as_its_four_corners(
    cleaning: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await add(cleaning) == ControlResult("ok")

    # No read before it.
    assert cleaning.robot.requests[0] == "control app_start_replenish_clean_area"
    assert cleaning.robot.sent == [ADD]
    assert cleaning.robot.sent_once == ["app_start_replenish_clean_area"]
    assert AREA_LINE.format("1 area") in caplog.messages
    await cleaning.settle()
    assert cleaning.core.refreshes == 1
    assert cleaning.robot.requests.count("live") == 1
    assert not [m for m in caplog.messages if "25000" in m or "24800" in m]


async def test_a_grid_that_changed_since_still_takes_the_area(cleaning: Setup) -> None:
    """The robot redraws the map as it cleans; the area is in its own mm."""
    show_map(cleaning, 0, dataclasses.replace(ROOMS, version="fedcba9876543210"))
    await cleaning.poll(CLEANING)

    assert await add(cleaning) == ControlResult("ok")
    assert cleaning.robot.sent == [ADD]


@pytest.mark.parametrize(
    ("flag", "rooms", "detail"),
    [
        (1, ROOMS, "not the current map"),
        (0, None, "no rooms of the current map"),
    ],
)
async def test_another_map_or_no_grid_is_map_changed(
    cleaning: Setup,
    caplog: pytest.LogCaptureFixture,
    flag: int,
    rooms: MapRooms | None,
    detail: str,
) -> None:
    show_map(cleaning, 0, rooms)
    await cleaning.poll(CLEANING)

    assert await add(cleaning, flag=flag) == ControlResult("refused", "map_changed")

    assert cleaning.robot.sent == []
    assert AREA_LINE.format(f"refused (map_changed: {detail})") in caplog.messages


@pytest.mark.parametrize(
    ("area", "reason"),
    [
        ([25000, 24000, 25450, 24800], "too_small"),
        ([25000, 24000, 25800, 24450], "too_small"),
        # Past each edge of the picture.
        ([24950, 24000, 25800, 24800], "outside_map"),
        ([26500, 24000, 27050, 24800], "outside_map"),
        ([25000, 23450, 25800, 24000], "outside_map"),
        ([25000, 24000, 25800, 25050], "outside_map"),
        # Far away, where a slice of the grid would wrap round.
        ([10000, 24000, 10800, 24800], "outside_map"),
        # On the picture, on no room.
        ([25000, 24500, 25800, 25000], "outside_map"),
    ],
)
async def test_an_area_the_robot_should_not_get(
    cleaning: Setup, area: list[int], reason: Any
) -> None:
    assert await add(cleaning, area) == ControlResult("refused", reason)
    assert cleaning.robot.sent == []


@pytest.mark.parametrize(
    "area",
    [
        [25000, 24000, 25000 + MIN_ZONE_MM, 24000 + MIN_ZONE_MM],
        # The whole picture, edge to edge.
        [25000, 23500, 27000, 25000],
    ],
)
async def test_the_smallest_and_the_largest_area_go(
    cleaning: Setup, area: list[int]
) -> None:
    assert await add(cleaning, area) == ControlResult("ok")


@pytest.mark.parametrize(
    ("area", "answer"),
    [
        ([25000, 24500, 25800, 25000], ControlResult("ok")),
        ([24950, 24500, 25800, 25000], ControlResult("refused", "outside_map")),
    ],
)
async def test_a_map_without_rooms_takes_an_area_anywhere_on_it(
    cleaning: Setup, area: list[int], answer: ControlResult
) -> None:
    show_map(cleaning, 0, dataclasses.replace(ROOMS, labels=()))
    await cleaning.poll(CLEANING)

    assert await add(cleaning, area) == answer


# What the card is told


async def test_the_card_is_told_which_actions_the_robot_has(
    cleaning: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    both = ActionFeatures(skip=True, add_area=True)
    assert cleaning.manager.live.control_features == both
    line = f"Actions during a clean of {SHORT}: skip {{}}, add an area {{}}"
    for add_area in (False, True):
        cleaning.robot.control_features = dataclasses.replace(
            cleaning.robot.control_features,
            is_dynamically_add_clean_zones_supported=add_area,
        )
        await cleaning.poll(CLEANING)
        await cleaning.poll(CLEANING)
        assert cleaning.manager.live.control_features == ActionFeatures(
            skip=True, add_area=add_area
        )

    assert caplog.messages.count(line.format(True, False)) == 1
    assert caplog.messages.count(line.format(True, True)) == 1


@pytest.mark.parametrize(
    ("reported", "expected"),
    [
        (dict.fromkeys(FEATURES, True), True),
        (dict.fromkeys(FEATURES, False), False),
        (dict.fromkeys(FEATURES, 1), False),
        ({}, False),
    ],
)
def test_the_source_reads_the_features(
    reported: dict[str, object], expected: bool
) -> None:
    api = SimpleNamespace(device_features=SimpleNamespace(**reported))
    found = RawCommandSource(api).features()

    assert found.is_dynamically_skip_clean_zone_supported is expected
    assert found.is_dynamically_add_clean_zones_supported is expected


# Once: the library's own channel, the local connection first, then the cloud


@dataclasses.dataclass
class Wire:
    """Core's command trait on the library's channel with two connections."""

    source: RawCommandSource
    local: FakeChannel
    cloud: FakeChannel

    @property
    def published(self) -> tuple[int, int]:
        return len(self.local.published_messages), len(self.cloud.published_messages)


@pytest.fixture
def wire(monkeypatch: pytest.MonkeyPatch) -> Wire:
    """The local connection is silent, the cloud answers ``ok``."""
    monkeypatch.setattr(source_module, "SEND_ONCE_SECONDS", 0.05)
    monkeypatch.setattr(v1_channel, "_TIMEOUT", 0.2)
    local, cloud = FakeChannel(is_local=True), FakeChannel()
    asked: list[int] = []

    def encode(request: Any) -> RoborockMessage:
        asked.append(request.request_id)
        return RoborockMessage(
            protocol=RoborockMessageProtocol.RPC_REQUEST, payload=b"{}"
        )

    def decode(_message: RoborockMessage) -> ResponseMessage:
        return ResponseMessage(request_id=asked[-1], data=["ok"])  # type: ignore[arg-type]

    async def answer(message: RoborockMessage) -> None:
        cloud.notify_subscribers(message)

    cloud.publish_handler = answer
    strategies = [
        RpcStrategy(name, channel, encode, decode)  # type: ignore[arg-type]
        for name, channel in (("local", local), ("mqtt", cloud))
    ]
    channel = RpcChannel(
        lambda: strategies,
        logging.getLogger("tests.wire"),  # type: ignore[arg-type]
    )

    async def send_command(command: str, params: Any = None) -> Any:
        return await channel.send_command(command, params=params)

    trait = SimpleNamespace(send=send_command)
    return Wire(RawCommandSource(SimpleNamespace(command=trait)), local, cloud)


async def test_once_gives_up_before_the_library_sends_it_again(wire: Wire) -> None:
    with pytest.raises(ControlTimeout, match="a control request timed out"):
        await wire.source.async_send(*SKIP, once=True)

    await asyncio.sleep(0.3)  # past the library's own wait
    assert wire.published == (1, 0)


async def test_without_once_the_library_sends_it_again(wire: Wire) -> None:
    assert await wire.source.async_send("app_segment_clean", [16]) == ["ok"]
    assert wire.published == (1, 1)


async def test_once_still_goes_over_the_cloud_when_the_local_one_fails(
    wire: Wire,
) -> None:
    """Only silence is cut off: nothing went out over the connection that failed."""
    wire.local.publish.side_effect = RoborockException("not connected")

    assert await wire.source.async_send(*SKIP, once=True) == ["ok"]
    assert wire.published == (0, 1)


# On the simulated vacuum


async def test_the_actions_reach_the_simulated_robot(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Over the real source, core's channel and the library's features."""
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)
    monkeypatch.setattr(manager_module, "ACTION_READ_DELAY_SECONDS", 0)
    script = Script(hass, simulated, freezer)
    await script.start([KITCHEN], RoomSettings(fan_power=3, water_level=2, route=1))
    await script.enter(KITCHEN)
    await script.settle()
    [manager] = async_get_managers(hass)
    rooms = manager.map_rooms
    assert rooms is not None
    before = len(simulated.vacuum.sent)
    # The middle of the kitchen, 1 m by 1 m.
    [label] = [label for label in rooms.labels if label.id == KITCHEN]
    x, y = (50 * round(mm / 50) for mm in rooms.frame.to_mm(label.x, label.y))
    x1, y1, x2, y2 = area = [x - 500, y - 500, x + 500, y + 500]

    answers = [
        await async_control(manager, "add_area", {"map": rooms.map, "area": area}),
        await async_control(manager, "skip", {"place": KITCHEN}),
    ]

    assert answers == [ControlResult("ok"), ControlResult("ok")]
    writes = [item for item in simulated.vacuum.sent[before:] if item[0] in WRITES]
    assert writes == [
        (
            "app_start_replenish_clean_area",
            {"zones": [[x1, y2, x2, y2, x2, y1, x1, y1]], "source": 2},
        ),
        SKIP,
    ]
    check_received(simulated.vacuum)
    await hass.async_block_till_done(wait_background_tasks=True)
