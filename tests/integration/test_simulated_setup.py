"""Core's Roborock integration on python-roborock's simulated vacuum.

The `simulated` fixture (tests/integration/conftest.py) sets up core's real
`roborock` entry on `tests.sim.SimulatedVacuum` and ours on top of it. These
tests pin that the setup works, that only read-only commands reach the robot,
and that a library or core change that breaks the simulation fails at once,
naming what broke, instead of hanging.
"""

from __future__ import annotations

import asyncio
import struct
from datetime import timedelta
from http import HTTPStatus
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import async_fire_time_changed
from roborock.data import HomeDataScene
from roborock.devices import device_manager
from roborock.exceptions import RoborockException
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol
from roborock.roborock_typing import RoborockCommand
from roborock.testing import DyadSimulator, V1VacuumSimulator

from custom_components.roborock_dashboard import control
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlRefused,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.parsing.timers import CleanTimer
from custom_components.roborock_dashboard.source import RobotTimeout
from tests.sim.commands import CONTROL_WRITES, READ_ONLY, WRITES, check_received
from tests.sim.core import SEAMS, Simulated, SimulatedWebApi, check_seams
from tests.sim.house import OFFICE
from tests.sim.script import RoomSettings, Script
from tests.sim.vacuum import SIMULATOR_MEMBERS, SimulatedVacuum
from tests.sim.websocket import within
from tests.sim.wet_dry import WET_DRY_MEMBERS

pytestmark = pytest.mark.timeout(30)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    # The files of saved photos and kept maps go here, their index into the
    # test's own storage: a folder shared by the tests would hold files of an
    # earlier test without their index (the `simulated` fixture checks it).
    return str(tmp_path)


PNG = b"\x89PNG\r\n\x1a\n"

# The id of the first request of a test: python-roborock counts its request
# ids in a process-wide counter (the first is 10001 % 32767 + 10000), which
# the fixture starts anew.
FIRST_REQUEST_ID = 20001


async def test_core_sets_up_on_the_simulator(
    hass: HomeAssistant, simulated: Simulated, hass_client
) -> None:
    assert simulated.core_entry.state is ConfigEntryState.LOADED
    assert simulated.entry.state is ConfigEntryState.LOADED
    vacuum = hass.states.get(simulated.vacuum_entity_id)
    assert vacuum is not None
    assert vacuum.state == "docked"
    picture = hass.states.get(simulated.map_entity_id)
    assert picture is not None
    client = await hass_client()
    response = await client.get(f"/api/image_proxy/{simulated.map_entity_id}")
    assert response.status == HTTPStatus.OK
    assert (await response.read()).startswith(PNG)
    managers = async_get_managers(hass)
    assert [m.coordinator for m in managers] == [simulated.coordinator]


async def test_only_read_only_commands(
    hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
) -> None:
    # A robot that has not cleaned yet: core reads no record, ours none either.
    assert simulated.vacuum.clean_summary.records == []
    assert not any(m == "get_clean_record" for m, _ in simulated.vacuum.sent)
    # One clean: core's polls and ours (the record and its timeline).
    script = Script(hass, simulated, freezer)
    await script.start([OFFICE], RoomSettings(fan_power=3, water_level=2, route=1))
    await script.enter(OFFICE)
    await script.room_done(OFFICE)
    await script.finish()
    await script.dock()
    sent = [method for method, _ in simulated.vacuum.sent]
    assert [m for m in sent if m not in READ_ONLY] == []
    assert simulated.vacuum.unknown_commands() == []
    assert {"get_status", "get_map_v1", "get_clean_summary"} <= set(sent)
    record_id = script.record_id
    assert ("get_clean_record", [record_id]) in simulated.vacuum.sent
    timeline = {"begin": record_id, "type": 0, "id": 0, "from": 0}
    assert ("get_clean_detail", timeline) in simulated.vacuum.sent


async def test_unkept_record_is_refused(simulated: Simulated) -> None:
    trait = simulated.coordinator.properties_api.clean_summary
    with pytest.raises(RoborockException, match="param error"):
        await trait.get_clean_record(1765100000)


TIMERS = [
    ["1766570000000", "on", ["30 17 * * 1", ["start_clean", {"repeat": 1}]]],
    ["1766570000001", "off", ["0 9 * * 6", ["start_clean"]]],
]


async def test_the_schedules_the_robot_keeps(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    [manager] = async_get_managers(hass)
    source, vacuum = manager.source, simulated.vacuum
    assert source.features().is_support_fetch_timer_summary
    assert source.features().is_multi_map_segment_timer_supported
    vacuum.with_schedules(*TIMERS)

    await source.async_robot_init()
    assert source.schedules_on_robot() is True
    assert await source.async_timezone() == "Europe/Warsaw"
    ids = await source.async_timer_ids()
    assert ids == ("1766570000000", "1766570000001")
    assert [await source.async_timer(timer_id) for timer_id in ids] == [
        CleanTimer(ids[0], "on", "30 17 * * 1", "start_clean", {"repeat": 1}),
        CleanTimer(ids[1], "off", "0 9 * * 6", "start_clean", None),
    ]
    assert await source.async_timer("1") is None
    vacuum.timer_missing = "error"
    with pytest.raises(RoborockException, match="param error"):
        await source.async_timer("1")
    check_received(vacuum)


async def test_the_default_robot_refuses_the_list_of_schedules(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    [manager] = async_get_managers(hass)
    await manager.source.async_robot_init()
    assert manager.source.schedules_on_robot() is False
    assert await manager.source.async_timezone() == "US/Pacific"
    with pytest.raises(RoborockException, match="param error"):
        await manager.source.async_timer_ids()


async def test_a_silent_read_of_a_schedule_is_silent_on_both_connections(
    hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
) -> None:
    [manager] = async_get_managers(hass)
    vacuum = simulated.vacuum.with_schedules(*TIMERS)
    first, second = (timer[0] for timer in TIMERS)
    vacuum.timer_silent = {first: 1}
    # Not a task of hass: async_block_till_done would wait for it for good.
    read = asyncio.ensure_future(manager.source.async_timer(first))
    for _connection in ("local", "cloud"):
        await hass.async_block_till_done()
        assert not read.done()
        freezer.tick(timedelta(seconds=11))
        async_fire_time_changed(hass)
    with pytest.raises(RobotTimeout):
        await read
    assert vacuum.sent[-2:] == [("get_timer_detail", [first])] * 2
    # The next one is answered, and another schedule always was.
    assert await manager.source.async_timer(first) is not None
    assert await manager.source.async_timer(second) is not None


def test_seams_exist() -> None:
    check_seams()
    missing = [name for name in SEAMS if not hasattr(device_manager, name)]
    assert missing == [], (
        f"roborock.devices.device_manager has no {', '.join(missing)}: the "
        "simulated vacuum cannot replace core's channel or web API"
    )
    simulator = V1VacuumSimulator()
    absent = [name for name in SIMULATOR_MEMBERS if not hasattr(simulator, name)]
    assert absent == [], (
        f"V1VacuumSimulator has no {', '.join(absent)}, which tests/sim uses"
    )
    dyad = DyadSimulator()
    absent = [name for name in WET_DRY_MEMBERS if not hasattr(dyad, name)]
    assert absent == [], (
        f"DyadSimulator has no {', '.join(absent)}, which tests/sim uses"
    )


def test_seams_name_what_is_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    from tests.sim import core  # noqa: PLC0415 - the module under test

    monkeypatch.delattr(device_manager, "create_web_api_wrapper")
    with pytest.raises(AssertionError, match="create_web_api_wrapper"):
        core.check_seams()


async def test_unknown_command_fails(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Listed as read only, so that only the check for unknown commands fails.
    monkeypatch.setitem(READ_ONLY, "get_test_only_method", frozenset({"ours"}))
    vacuum = SimulatedVacuum()
    vacuum.connect()
    channel = vacuum.v1_channel
    unsubscribe = await channel.subscribe(lambda message: None)
    try:
        with pytest.raises(RoborockException, match="Method not found"):
            await channel.rpc_channel.send_command("get_test_only_method")
    finally:
        unsubscribe()
        vacuum.close()
    assert vacuum.unknown_commands() == ["get_test_only_method"]
    with pytest.raises(
        AssertionError, match=r"does not know \['get_test_only_method'\]"
    ):
        check_received(vacuum)


async def test_write_outside_the_allowlist_fails(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    vacuum = SimulatedVacuum()
    vacuum.connect()
    channel = vacuum.v1_channel
    unsubscribe = await channel.subscribe(lambda message: None)
    try:
        # The card has no Stop, so no allowlist will hold this write.
        await channel.rpc_channel.send_command("app_stop")
    finally:
        unsubscribe()
        vacuum.close()
    # The four that core sends for the card's start, pause, dock and locate, and the
    # writes of our allowlist.
    assert {
        "app_pause": frozenset({"core on tap"}),
        "app_charge": frozenset({"core on tap"}),
        "find_me": frozenset({"core on tap"}),
        "app_stop_wash": frozenset({"core on tap"}),
        **dict.fromkeys(CONTROL_WRITES, frozenset({"ours"})),
        # Core starts (and resumes) with it, and our whole home clean.
        "app_start": frozenset({"core on tap", "ours"}),
    } == WRITES
    assert "app_stop" not in WRITES
    with pytest.raises(AssertionError, match=r"reached the robot: \['app_stop'\]"):
        check_received(vacuum)
    # A write that is listed passes.
    monkeypatch.setitem(WRITES, "app_stop", frozenset({"ours"}))
    check_received(vacuum)


async def test_unreadable_request_fails(hass: HomeAssistant) -> None:
    vacuum = SimulatedVacuum()
    vacuum.connect()
    try:
        # A payload in an encoding the simulator cannot read, and one without
        # a payload, which carries no request and is not counted.
        unreadable = RoborockMessage(
            protocol=RoborockMessageProtocol.RPC_REQUEST, payload=b"\x00not json"
        )
        await vacuum.mqtt_channel.publish(unreadable)
        await vacuum.mqtt_channel.publish(
            RoborockMessage(protocol=RoborockMessageProtocol.RPC_REQUEST)
        )
    finally:
        vacuum.close()
    assert vacuum.undecoded == [unreadable]
    assert vacuum.sent == []
    with pytest.raises(AssertionError, match="could not read 1 request"):
        check_received(vacuum)


async def test_unanswered_request_times_out(
    hass: HomeAssistant, simulated: Simulated, freezer: FrozenDateTimeFactory
) -> None:
    # Answered on the RPC channel only: the map channel waits for map bytes
    # that never come, as from a robot that keeps no maps of past cleans.
    simulated.vacuum.handle("get_clean_record_map", lambda params: "ok")
    map_content = simulated.coordinator.properties_api.map_content
    # Not a task of hass: async_block_till_done would wait for it for good.
    request = asyncio.ensure_future(
        map_content.rpc_channel.send_command(
            RoborockCommand.GET_CLEAN_RECORD_MAP, params={"start_time": 1765100000}
        )
    )
    await hass.async_block_till_done()
    assert not request.done()
    assert ("get_clean_record_map", {"start_time": 1765100000}) in (
        simulated.vacuum.sent
    )
    freezer.tick(timedelta(seconds=11))
    async_fire_time_changed(hass)
    with pytest.raises(RoborockException, match="timed out"):
        await request
    assert simulated.vacuum.unknown_commands() == []


async def test_answer_map_frames_bytes_as_a_map(simulated: Simulated) -> None:
    vacuum = simulated.vacuum
    data = vacuum.build_map_bytes()
    vacuum.answer_map("get_clean_record_map", lambda params: data)
    channel = simulated.coordinator.properties_api.map_content.rpc_channel
    answer = await channel.send_command(
        RoborockCommand.GET_CLEAN_RECORD_MAP, params={"start_time": 1765100000}
    )
    assert answer == data
    assert vacuum.sent[-1] == ("get_clean_record_map", {"start_time": 1765100000})


async def test_answer_blob_frames_bytes_as_a_photo(simulated: Simulated) -> None:
    picture = PNG + b"made-up picture"
    # One block of type 3 (the picture): type, header size, payload size.
    block = struct.pack("<HHI", 3, 8, len(picture)) + picture
    asked: list[object] = []

    def build(params: object) -> bytes:
        asked.append(params)
        return block

    simulated.vacuum.answer_blob("get_photo", build)
    trait = simulated.coordinator.properties_api.obstacle_photos
    photo = await trait.get_photo("made_up_photo_1")
    assert photo.image_content == picture
    methods = [m for m, _ in simulated.vacuum.sent]
    assert methods[-2:] == ["get_random_pkey", "get_photo"]
    (params,) = asked
    assert params["data_filter"] == {"img_id": "made_up_photo_1", "type": 1}


@pytest.mark.parametrize("run", [1, 2])
async def test_two_setups_in_one_session(
    hass: HomeAssistant, simulated: Simulated, run: int
) -> None:
    # A smoke test: the second of two setups in one session (same device id)
    # has its entities too, and its requests the same ids as the first: the
    # fixture starts python-roborock's request counter anew for each test.
    assert hass.states.get(simulated.vacuum_entity_id) is not None
    assert hass.states.get(simulated.map_entity_id) is not None
    assert len(simulated.entry.runtime_data) == 1
    assert simulated.vacuum.request_ids[0] == FIRST_REQUEST_ID


async def test_entity_ids(hass: HomeAssistant, simulated: Simulated) -> None:
    assert simulated.vacuum_entity_id == "vacuum.demo_robot"
    assert simulated.map_entity_id == "image.demo_robot_downstairs"
    assert hass.states.get("vacuum.demo_robot") is not None
    assert hass.states.get("image.demo_robot_downstairs") is not None


async def test_wait_in_vain_says_what_it_waited_for(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    # The loop's clock is frozen, so the limit is kept by a thread's timer.
    never = asyncio.Event()
    with pytest.raises(AssertionError, match=r"waited 0\.05 s in vain for a sign"):
        await within(never.wait(), lambda: "a sign", seconds=0.05)
    assert await within(asyncio.sleep(0, "done"), lambda: "a sleep") == "done"


async def test_core_services_of_the_card_reach_the_robot(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    """The card's three services (start, pause, to the dock) send the tap writes.

    Nothing of ours writes (``test_only_read_only_commands`` holds every command
    of a whole clean to the reads), so these names reach the robot only through
    core's own services, on a user's tap.
    """
    target = {"entity_id": simulated.vacuum_entity_id}
    sent = simulated.vacuum.sent
    assert not any(m in WRITES for m, _ in sent)
    # The simulator has no handler for a pause: answer plainly, as a robot does.
    simulated.vacuum.handle("app_pause", lambda params: "ok")
    await hass.services.async_call("vacuum", "start", target, blocking=True)
    await hass.services.async_call("vacuum", "pause", target, blocking=True)
    await hass.services.async_call("vacuum", "return_to_base", target, blocking=True)
    methods = [method for method, _ in sent if method in WRITES]
    assert methods == ["app_start", "app_pause", "app_charge"]
    check_received(simulated.vacuum)


async def test_find_the_robot_of_the_card_reaches_it_once_then_core_reads(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    """``vacuum.locate`` of core sends ``find_me`` once, then core reads the status.

    The card calls it on a user's tap and asks for no refresh of its own: core
    brings its poll forward itself after the command.
    """
    # The simulator has no handler for it: answer plainly, as a robot does.
    simulated.vacuum.handle("find_me", lambda params: ["ok"])
    sent = simulated.vacuum.sent
    before = len(sent)

    await hass.services.async_call(
        "vacuum",
        "locate",
        {"entity_id": simulated.vacuum_entity_id},
        blocking=True,
    )

    methods = [method for method, _ in sent[before:]]
    assert methods.count("find_me") == 1
    assert "get_status" in methods[methods.index("find_me") + 1 :]
    assert [method for method in methods if method in WRITES] == ["find_me"]
    check_received(simulated.vacuum)


async def test_the_plain_buttons_of_the_vacuum_are_its_routines(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    """What the card takes for a routine (card/src/data/routines.ts).

    A button of core's on the vacuum's device with neither a translation key nor
    a category: exactly the app's routines, among all buttons core sets up there.
    """
    routines = [
        HomeDataScene(id=11, name="After dinner"),
        HomeDataScene(id=12, name="Whole flat"),
    ]
    # Core reads them as it sets up, so it sets up again with some.
    with patch.object(
        SimulatedWebApi, "get_routines", AsyncMock(return_value=routines)
    ):
        await hass.config_entries.async_reload(simulated.core_entry.entry_id)
        await hass.async_block_till_done(wait_background_tasks=True)

    registry = er.async_get(hass)
    vacuum = registry.async_get(simulated.vacuum_entity_id)
    assert vacuum is not None
    assert vacuum.device_id is not None
    buttons = [
        entry
        for entry in er.async_entries_for_device(
            registry, vacuum.device_id, include_disabled_entities=True
        )
        if entry.domain == "button" and entry.platform == "roborock"
    ]
    plain = [
        entry.original_name
        for entry in buttons
        if entry.translation_key is None and entry.entity_category is None
    ]
    assert sorted(str(name) for name in plain) == ["After dinner", "Whole flat"]
    # There are other buttons to be told from them.
    assert len(buttons) > len(plain)


async def test_a_room_clean_reaches_the_simulated_robot(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    """A control of rooms goes over core's command channel as the app's command.

    Through the real source, on the rooms of the map core holds: the robot (the
    simulator lists feature 114) gets ``app_segment_clean`` with the rooms in
    the order of the taps and the passes, and nothing else of ours, and the command
    passes the check of the allowed writes.
    """
    [manager] = async_get_managers(hass)
    assert manager.source.features().segment_clean_options is True
    rooms = manager.map_rooms
    assert rooms is not None
    chosen = [label.id for label in reversed(rooms.labels)]
    before = len(simulated.vacuum.sent)

    data = {
        "map": rooms.map,
        "map_rooms_version": rooms.version,
        "segments": chosen,
        "repeat": 2,
    }
    assert await async_control(manager, "rooms", data) == ControlResult("ok")

    writes = [item for item in simulated.vacuum.sent[before:] if item[0] in WRITES]
    entry = {"clean_mop": 0, "segments": chosen, "repeat": 2, "clean_order_mode": 0}
    assert writes == [("app_segment_clean", [entry])]
    check_received(simulated.vacuum)
    # The start is watched after core's read-back (the simulated robot stays on
    # its dock): the row refuses a second one (the spacing of controls aside).
    await hass.async_block_till_done()
    assert manager.start_watched
    assert manager.live.active is False
    with pytest.raises(ControlRefused) as refused:
        COMMANDS["rooms"].build(control._context(manager), data)
    assert (refused.value.reason, refused.value.detail) == (
        "robot_busy",
        "a start is being watched",
    )


async def test_a_zone_clean_reaches_the_simulated_robot(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    """A control of zones goes over core's command channel as the app's command.

    Through the real source, on the frame of the map core holds: a zone over
    the whole picture reaches the robot as ``app_zoned_clean`` with the
    picture's edges in mm (the grid's cell edges) and the passes, and the
    command passes the check of the allowed writes.
    """
    [manager] = async_get_managers(hass)
    rooms = manager.map_rooms
    assert rooms is not None
    frame = rooms.frame
    before = len(simulated.vacuum.sent)

    data = {
        "map": rooms.map,
        "map_rooms_version": rooms.version,
        "zones": [[0.0, 0.0, 1.0, 1.0]],
        "repeat": 1,
    }
    assert await async_control(manager, "zones", data) == ControlResult("ok")

    writes = [item for item in simulated.vacuum.sent[before:] if item[0] in WRITES]
    # The top edge of the picture is one cell above the place of its top row.
    top = round(frame.f) + 50
    zone = [round(frame.c), top + round(frame.e), round(frame.c + frame.a), top, 1]
    assert writes == [("app_zoned_clean", [zone])]
    check_received(simulated.vacuum)
