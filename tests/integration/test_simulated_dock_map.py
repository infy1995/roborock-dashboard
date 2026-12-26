"""The map refresh after a clean on the simulated vacuum, with core's real code.

Core's ``update_map`` runs unchanged on python-roborock's simulator, so what
reaches the robot is what a real one would get: the reads of one refresh, and
nothing for a robot whose maps core does not all hold (else the library would
switch them with ``load_multi_map``, which ``tests/sim/commands.py`` lists in
neither ``READ_ONLY`` nor ``WRITES``).
"""

from __future__ import annotations

import json
import logging
from dataclasses import replace
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from roborock import RoborockInCleaning, RoborockStateCode
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol

from custom_components.roborock_dashboard import source as source_module
from tests.sim.core import Simulated
from tests.sim.history import build_history
from tests.sim.house import HOUSE, KITCHEN
from tests.sim.script import RoomSettings, Script
from tests.sim.vacuum import SimulatedVacuum

pytestmark = pytest.mark.timeout(30)

LOGGER = "custom_components.roborock_dashboard"
SHORT = "...0001"
SETTINGS = RoomSettings(fan_power=3, water_level=2, route=1)
# What core's `update_map` reads: the map list, the current map, its rooms.
MAP_READS = ("get_multi_maps_list", "get_map_v1", "get_room_mapping")


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=LOGGER)


def two_maps(vacuum: SimulatedVacuum) -> None:
    """Two maps, and a clean in progress when Home Assistant starts.

    Core does not discover the home of a cleaning robot (that would switch its
    maps), so its cache stays empty and it makes no image entity.
    """
    vacuum.handle(
        "get_multi_maps_list",
        lambda params: [
            {
                "max_multi_map": 4,
                "max_bak_map": 1,
                "multi_map_count": 2,
                "map_info": [
                    {
                        "mapFlag": flag,
                        "add_time": 1765000000 + flag,
                        "length": len(name),
                        "name": name,
                        "bak_maps": [],
                    }
                    for flag, name in ((0, "Downstairs"), (1, "Upstairs"))
                ],
            }
        ],
    )
    vacuum.status.state = RoborockStateCode.cleaning
    vacuum.clean_task = RoborockInCleaning.global_clean_not_complete
    vacuum.has_map = False


@pytest.fixture
def simulated_vacuum(request: pytest.FixtureRequest) -> SimulatedVacuum:
    vacuum = SimulatedVacuum()
    if getattr(request, "param", None) == "two maps":
        two_maps(vacuum)
    elif getattr(request, "param", None) == "history":
        build_history(vacuum, 7)
    return vacuum


def counts(simulated: Simulated, *methods: str) -> dict[str, int]:
    sent = [method for method, _ in simulated.vacuum.sent]
    return {method: sent.count(method) for method in methods}


async def test_a_clean_that_ends_on_the_dock_reads_the_map_once_more(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    script = Script(hass, simulated, freezer)
    await script.start([KITCHEN], SETTINGS)
    await script.enter(KITCHEN)
    await script.room_done(KITCHEN)
    # Back on the dock: core reads the map at the change of state.
    await script.finish()
    before = counts(simulated, *MAP_READS)
    await script.wait(30)
    assert counts(simulated, *MAP_READS) == {
        method: count + 1 for method, count in before.items()
    }
    lines = caplog.messages
    assert lines.count(f"Map of {SHORT}: charging after the clean; refresh due in 20 s")
    done = (
        f"Map of {SHORT} refreshed after the clean, 30 s after charging was first seen"
    )
    assert lines.count(done) == 1
    after = counts(simulated, *MAP_READS)
    for _ in range(3):
        await script.wait(30)
    assert counts(simulated, *MAP_READS) == after


@pytest.mark.parametrize("simulated_vacuum", ["two maps"], indirect=True)
async def test_a_robot_with_maps_core_does_not_hold_gets_no_request(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    api: Any = simulated.coordinator.properties_api
    # Core refreshes the current map of a cleaning robot only, without
    # discovering the home: it then holds one of the two maps.
    await api.home.refresh()
    assert [info.map_flag for info in api.maps.map_info] == [0, 1]
    assert set(api.home.home_map_info) == {0}
    assert not simulated.vacuum.unknown_commands()
    # A map read of core's long ago says nothing about what its cache holds.
    simulated.coordinator.last_home_update = dt_util.utcnow() - timedelta(hours=1)

    script = Script(hass, simulated, freezer)
    vacuum = simulated.vacuum
    before = counts(simulated, *MAP_READS, "load_multi_map")
    # The clean ends on the dock. No poll of core's (at this change of state it
    # would discover the home itself): its status trait reads the status, and
    # core's coordinator tells its listeners, as at a push of the robot.
    vacuum.clean_task = RoborockInCleaning.complete
    vacuum.status.state = RoborockStateCode.charging
    coordinator = simulated.coordinator
    for seconds in (0, 25):
        freezer.tick(timedelta(seconds=seconds))
        await api.status.refresh()
        coordinator.async_update_listeners()
        await script.settle()

    assert counts(simulated, *MAP_READS, "load_multi_map") == before
    skipped = (
        f"Map of {SHORT}: refresh after the clean skipped: core does not hold every map"
    )
    assert caplog.messages.count(skipped) == 1
    assert not vacuum.unknown_commands()


def push_props(vacuum: SimulatedVacuum, value: int) -> None:
    """The robot pushes a value of ``ADDITIONAL_PROPS`` (128) over MQTT."""
    vacuum.mqtt_channel.notify_subscribers(
        RoborockMessage(
            protocol=RoborockMessageProtocol.GENERAL_RESPONSE,
            payload=json.dumps({"dps": {"128": value}, "t": 1}).encode(),
        )
    )


async def test_a_wall_drawn_in_the_app_shows_while_the_robot_rests(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    script = Script(hass, simulated, freezer)
    await script.settle()
    manager, vacuum = script.manager(), simulated.vacuum
    before = manager.live.map_limits
    assert before is not None
    assert before.walls is not None
    house = replace(HOUSE, walls=(*HOUSE.walls, HOUSE.walls[0][::-1]))
    vacuum.answer_map("get_map_v1", lambda params: house.map_bytes(vacuum.map_state))
    reads = counts(simulated, *MAP_READS, "load_multi_map")

    async def poll(seconds: int) -> None:
        """A poll of core's so many seconds later; the robot's state is the same."""
        freezer.tick(timedelta(seconds=seconds))
        await simulated.coordinator.async_refresh()
        await script.settle()

    push_props(vacuum, 4)
    push_props(vacuum, 0)
    # Core itself reads no map of a robot that rests.
    await poll(9)
    assert counts(simulated, *MAP_READS, "load_multi_map") == reads
    assert manager.live.map_limits == before
    await poll(1)

    after = manager.live.map_limits
    assert after is not None
    assert after.walls is not None
    assert len(after.walls) == len(before.walls) + 1
    assert counts(simulated, *MAP_READS, "load_multi_map") == {
        method: count + (method in MAP_READS) for method, count in reads.items()
    }
    done = (
        f"Map of {SHORT} refreshed after a save of the map, 10 s after the last save "
        "was told"
    )
    assert caplog.messages.count(done) == 1
    assert not vacuum.unknown_commands()


@pytest.mark.parametrize("simulated_vacuum", ["history"], indirect=True)
async def test_a_map_kept_without_its_layers_is_read_once_more(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
) -> None:
    """The one-time back-read of the layers, with core's real channel."""
    script = Script(hass, simulated, freezer)
    manager = script.manager()
    record_id = max(simulated.vacuum.records)

    def broken(data: bytes) -> bytes:
        raise RuntimeError("cut failed")

    # As by a version before the layers: the map is kept without them.
    with pytest.MonkeyPatch.context() as patched:
        patched.setattr(source_module, "cut_layers", broken)
        for _ in range(100):
            if manager.past_maps.get(record_id) is not None:
                break
            await script.wait(30)
    path = manager.past_maps.path(record_id)
    assert path is not None
    picture = path.read_bytes()
    assert not manager.layers.has(record_id)

    for _ in range(20):
        if manager.layers.has(record_id):
            break
        await script.wait(30)

    asked = [
        params
        for method, params in simulated.vacuum.sent
        if method == "get_clean_record_map" and params == {"start_time": record_id}
    ]
    assert len(asked) == 2
    layers = await manager.layers.async_read(record_id)
    assert layers is not None
    assert layers.find(2) is not None  # the grid
    assert path.read_bytes() == picture
    for _ in range(3):
        await script.wait(30)
    assert [
        params
        for method, params in simulated.vacuum.sent
        if method == "get_clean_record_map" and params == {"start_time": record_id}
    ] == asked
    assert not simulated.vacuum.unknown_commands()
