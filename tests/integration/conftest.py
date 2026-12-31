"""Fixtures of the obstacle photo tests (``test_photos*.py``) and the simulated vacuum.

Only used where a test asks for them; a module's own fixture of the same name
takes precedence, as several of the other modules have one.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
import roborock.util
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.websocket_api import http as websocket_http
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed

from custom_components.roborock_dashboard import history as history_module
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard import map_bound as map_bound_module
from custom_components.roborock_dashboard import patrol_photos as patrol_photos_module
from custom_components.roborock_dashboard import photos as photos_module
from custom_components.roborock_dashboard.const import CONF_SAVE_PHOTOS, DOMAIN
from tests.live_helpers import IDLE, FakeCoordinator, FakeStatus, make_properties_api
from tests.photo_robot import DUID, DUID_2, WALL, Robot, Setup
from tests.sim.commands import check_received
from tests.sim.core import (
    FROZEN_AT,
    SetUpWetDry,
    Simulated,
    SimulatedWetDryHome,
    pass_time,
    setup_simulated,
    setup_simulated_wet_dry,
)
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import NoHeartbeat, Subscription

# The wall-clock limit of a test on the simulated vacuum: its clock is frozen,
# so a request nobody answers would otherwise wait forever.
SIMULATED_TIMEOUT = 30

LOGGER = "custom_components.roborock_dashboard"

# The data points that may reach a wet-dry vacuum in a command, by their numbers: on
# purpose not taken from the code that sends them.
WET_DRY_WRITES = frozenset(
    {
        # The work of the dock, its program and the counters of the parts.
        *(200, 203, 204, 218, 219, 223, 225, 239, 242),
        # The suction and the water.
        *(206, 207, 208, 244, 245),
        # What the vacuum does by itself.
        *(212, 213, 221, 222, 226, 227, 228, 238, 240, 241),
    }
)


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """Give every test that uses the simulated vacuum a wall-clock limit."""
    for item in items:
        if "simulated" in getattr(item, "fixturenames", ()) and not any(
            item.iter_markers("timeout")
        ):
            item.add_marker(pytest.mark.timeout(SIMULATED_TIMEOUT))


@pytest.fixture
def simulated_options() -> dict[str, Any]:
    """The options of our entry on the simulated vacuum: the defaults.

    A test overrides it with ``@pytest.mark.parametrize("simulated_options",
    [...])``, for example to save photos.
    """
    return {}


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    """The vacuum the `simulated` fixture sets up: one that has not cleaned yet.

    A test module overrides it to give the robot a past before Home Assistant
    starts (``tests.sim.history.build_history``).
    """
    return SimulatedVacuum()


@pytest.fixture
def simulated_start() -> str:
    """When Home Assistant starts, on the frozen clock: `FROZEN_AT`.

    A test overrides it to start earlier, so that what it plays ends by then.
    """
    return FROZEN_AT


@pytest.fixture
def frozen_websocket(monkeypatch: pytest.MonkeyPatch) -> None:
    """Let a websocket client live while a test moves the frozen clock."""
    # aiohttp's access log reads the local time zone offset, which freezegun's
    # frozen time lacks: each request the test client makes would log an
    # "Error in logging" TypeError. Requests are not what these tests check.
    monkeypatch.setattr(logging.getLogger("aiohttp.access"), "disabled", True)
    # A step moves the clock by minutes, which would end every websocket for a
    # missed heartbeat. This is aiohttp's own `web` module: the patch holds for
    # the whole process until the test ends, and Home Assistant's websocket
    # view reads it when a client connects.
    monkeypatch.setattr(websocket_http.web, "WebSocketResponse", NoHeartbeat)


@pytest.fixture
async def simulated(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    frozen_websocket: None,
    simulated_options: dict[str, Any],
    simulated_start: str,
    simulated_vacuum: SimulatedVacuum,
    tmp_path: Path,
) -> AsyncIterator[Simulated]:
    """Core's Roborock integration and ours on a simulated vacuum.

    Ours with ``simulated_options``, on ``simulated_vacuum``. The clock is
    frozen; a test moves it with ``freezer.tick`` and
    ``async_fire_time_changed``. At the end every request
    the vacuum received must be readable, known, and a read or an allowed
    write (``tests/sim/commands.py``).
    """
    # The files of the saved photos and kept maps go under the configuration
    # folder, the index of them into Home Assistant's mocked storage. Every
    # test has the same vacuum and times: a folder shared by the tests would
    # hold the files of an earlier one without their index, which makes the
    # index unreadable. `hass_config_dir` in tests/conftest.py sees to it.
    assert Path(hass.config.config_dir) == tmp_path, (
        "hass_config_dir must be the tmp_path of this test"
    )
    freezer.move_to(simulated_start)
    # Request ids come from a counter of python-roborock's that lives as long
    # as the process: start it anew, so that every test sees the same ids.
    roborock.util.counter_map.clear()
    result = await setup_simulated(hass, simulated_vacuum, options=simulated_options)
    try:
        yield result
        # A request still waiting (a test that ran into its wall-clock limit)
        # would block every async_block_till_done of the teardown for good:
        # move past the library's timeouts first, so that it ends, and let
        # what that sets off finish before the unload.
        freezer.tick(timedelta(minutes=1))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
        for entry in (result.entry, result.core_entry):
            if entry.state is ConfigEntryState.LOADED:
                await hass.config_entries.async_unload(entry.entry_id)
        await hass.async_block_till_done()
    finally:
        result.stop()
    check_received(result.vacuum)


@pytest.fixture
async def set_up(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    frozen_websocket: None,
    caplog: pytest.LogCaptureFixture,
) -> AsyncIterator[SetUpWetDry]:
    """Set a home with wet-dry vacuums up, and maybe a robot.

    At the end nothing else may have been published to anyone, and a command only to a
    vacuum whose test expects one (`expects_commands`), of `WET_DRY_WRITES` alone.
    """
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    freezer.move_to(FROZEN_AT)
    roborock.util.counter_map.clear()
    homes: list[SimulatedWetDryHome] = []

    async def start(*args: Any, **kwargs: Any) -> SimulatedWetDryHome:
        home = await setup_simulated_wet_dry(hass, *args, **kwargs)
        homes.append(home)
        return home

    yield start
    for home in homes:
        # As the `simulated` fixture: past the timeouts of a request still waiting.
        await pass_time(hass, freezer, 60)
        for entry in (home.entry, home.core_entry):
            if entry.state is ConfigEntryState.LOADED:
                await hass.config_entries.async_unload(entry.entry_id)
        await hass.async_block_till_done()
        home.stop()
        ours = [r.getMessage() for r in caplog.records if r.name.startswith(LOGGER)]
        for device in home.devices:
            assert device.others == []
            assert device.expects_commands or device.commands == []
            assert set().union(*device.commands) <= WET_DRY_WRITES
            assert device.listeners == 0
            assert not any(device.duid in line for line in ours)
        if home.robot is not None:
            check_received(home.robot)


@pytest.fixture
def subscribe(
    hass: HomeAssistant, simulated: Simulated, hass_ws_client: Any
) -> Callable[[str], Awaitable[Subscription]]:
    """Open a subscription of the simulated vacuum, on a client of its own."""

    async def open_subscription(command: str) -> Subscription:
        client = await hass_ws_client(hass)
        return await Subscription.open(client, command, simulated.vacuum_entity_id)

    return open_subscription


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    fake = SimpleNamespace(now=5000.0, wall=WALL)
    fake.monotonic = lambda: fake.now
    fake.time = lambda: fake.wall
    for module in (
        history_module,
        manager_module,
        map_bound_module,
        patrol_photos_module,
        photos_module,
    ):
        monkeypatch.setattr(module, "time", fake)
    return fake


@pytest.fixture
def options() -> dict[str, Any]:
    return {CONF_SAVE_PHOTOS: True}


@pytest.fixture
async def setup(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    options: dict[str, Any],
):
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    result = Setup(hass, clock, entry, core, Robot())
    await result.start()
    yield result
    if result.robot.gate is not None:
        result.robot.gate.set()
    await result.manager.async_stop()


@pytest.fixture
async def second(setup: Setup):
    """A second vacuum of the same account, with photos of its own."""
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID_2)
    result = Setup(setup.hass, setup.clock, setup.entry, core, Robot())
    await result.start()
    yield result
    if result.robot.gate is not None:
        result.robot.gate.set()
    await result.manager.async_stop()
