"""Set core's Roborock integration and ours up on a simulated vacuum.

Core's `async_setup_entry` runs unchanged: only public functions of
`roborock.devices.device_manager` are replaced: `create_v1_channel` (the
simulator's channel instead of MQTT and the local connection) and
`create_web_api_wrapper` (a fake of the cloud's home data), and with a wet-dry
vacuum `create_mqtt_channel` too. Everything above them is real: the device manager,
the RPC encoding, every trait, core's coordinators and entities, the map parser, and
our integration.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Sequence
from contextlib import ExitStack
from dataclasses import dataclass, field
from typing import Any
from unittest.mock import patch

from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed
from roborock.data import HomeData, HomeDataRoom
from roborock.devices import device_manager
from roborock.roborock_message import RoborockMessage
from roborock.testing.channel import FakeChannel
from roborock.testing.cloud import DEFAULT_USER_DATA

from custom_components.roborock_dashboard.const import DOMAIN
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within
from tests.sim.wet_dry import SimulatedWetDry

# The instant the simulated tests run at (the card's mockup guard uses it too);
# the history of `tests.sim.history` ends before it.
FROZEN_AT = "2026-12-07T19:30:00+00:00"

# The functions of roborock.devices.device_manager that are replaced.
SEAMS: tuple[str, ...] = (
    "create_v1_channel",
    "create_web_api_wrapper",
    "create_mqtt_channel",
)

# Core's config flow writes this version (homeassistant/components/roborock).
CORE_VERSION = (1, 2)


# The private members of the library's ``FakeChannel`` that the helpers below use.
CHANNEL_MEMBERS: tuple[str, ...] = ("_is_connected", "_subscribe")


def mark_connected(channel: FakeChannel) -> None:
    """Make a channel connected, without the wait of its own ``connect``."""
    channel._is_connected = True


async def subscribe_unmocked(
    channel: FakeChannel, callback: Callable[[RoborockMessage], None]
) -> Callable[[], None]:
    """Subscribe from inside a side effect of the channel's mocked ``subscribe``."""
    return await channel._subscribe(callback)


def check_seams() -> None:
    """Fail naming the seam that python-roborock no longer has."""
    channel = FakeChannel()
    for name in CHANNEL_MEMBERS:
        assert hasattr(channel, name), f"FakeChannel.{name} is gone, which tests use"
    for name in SEAMS:
        assert hasattr(device_manager, name), (
            f"roborock.devices.device_manager.{name} is gone: the simulated "
            "vacuum cannot be put in place of core's connection"
        )


class SimulatedWebApi:
    """The cloud's answers about the home: the simulated vacuum and its rooms."""

    def __init__(self, vacuum: SimulatedVacuum) -> None:
        self.vacuum = vacuum

    def rooms(self) -> list[HomeDataRoom]:
        return [
            HomeDataRoom(id=room.iot_id, name=room.name) for room in self.vacuum.rooms
        ]

    async def get_home_data(self) -> HomeData:
        return HomeData(
            id=1,
            name="Demo home",
            products=[self.vacuum.product],
            devices=[self.vacuum.device_info],
            rooms=self.rooms(),
        )

    async def get_rooms(self) -> list[HomeDataRoom]:
        return self.rooms()

    async def get_routines(self, duid: str) -> list[Any]:
        return []


@dataclass
class Simulated:
    """Core's entry and ours, set up on a simulated vacuum."""

    vacuum: SimulatedVacuum
    core_entry: ConfigEntry
    entry: ConfigEntry
    coordinator: Any
    vacuum_entity_id: str
    # "" for a robot without a map, which gets no image entity of core's.
    map_entity_id: str
    patches: ExitStack = field(default_factory=ExitStack, repr=False)

    def stop(self) -> None:
        """Put the replaced functions of python-roborock back."""
        self.patches.close()


def _start_patches(vacuum: SimulatedVacuum) -> ExitStack:
    check_seams()
    patches = ExitStack()
    for replaced in (
        patch.object(
            device_manager,
            "create_v1_channel",
            side_effect=lambda *args, **kwargs: vacuum.v1_channel,
        ),
        patch.object(
            device_manager,
            "create_web_api_wrapper",
            side_effect=lambda *args, **kwargs: SimulatedWebApi(vacuum),
        ),
    ):
        patches.enter_context(replaced)
    return patches


def _entity_id(hass: HomeAssistant, entry: ConfigEntry, domain: str) -> str:
    ids = [
        e.entity_id
        for e in er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id)
        if e.domain == domain
    ]
    assert len(ids) == 1, f"core's entry has {len(ids)} {domain} entities: {ids}"
    return ids[0]


def _core_entry() -> MockConfigEntry:
    major, minor = CORE_VERSION
    return MockConfigEntry(
        domain="roborock",
        title="demo@example.invalid",
        version=major,
        minor_version=minor,
        unique_id=DEFAULT_USER_DATA.rruid,
        # No polls of core's own timer: a test moves the frozen clock by
        # whole steps, after which the timer would poll at a moment of its
        # own choosing, so a test polls with `coordinator.async_refresh()`
        # (tests.sim.script does so once per step). Pushes still arrive.
        pref_disable_polling=True,
        data={
            "username": "demo@example.invalid",
            "user_data": DEFAULT_USER_DATA.as_dict(),
            "base_url": "https://api.example.invalid",
        },
    )


async def setup_simulated(
    hass: HomeAssistant,
    vacuum: SimulatedVacuum,
    *,
    options: dict[str, Any] | None = None,
) -> Simulated:
    """Set core's `roborock` entry up on `vacuum`, then ours.

    The replaced functions stay in place until `Simulated.stop()`, so that a
    reload of core's entry finds the simulated vacuum again.
    """
    vacuum.connect()
    patches = _start_patches(vacuum)
    try:
        core_entry = _core_entry()
        core_entry.add_to_hass(hass)
        added = asyncio.Event()

        @callback
        def coordinator_added(coordinator: Any) -> None:
            # A callback: a plain function would run in the executor.
            added.set()

        unsubscribe = async_dispatcher_connect(
            hass,
            f"roborock_coordinator_added_{core_entry.entry_id}",
            coordinator_added,
        )
        try:
            assert await hass.config_entries.async_setup(core_entry.entry_id), (
                f"core's roborock entry did not set up: {core_entry.state}"
            )
            # Core sets the device up in a background task; others of the
            # library's run for good, so wait for the announcement only (a
            # vacuum that never gets there ends at the wall-clock limit, here).
            await within(added.wait(), lambda: "core's coordinator announcement")
            await hass.async_block_till_done()
        finally:
            unsubscribe()
        (coordinator,) = core_entry.runtime_data.v1

        entry = MockConfigEntry(domain=DOMAIN, options=options or {})
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
        assert entry.state is ConfigEntryState.LOADED
        return Simulated(
            vacuum=vacuum,
            core_entry=core_entry,
            entry=entry,
            coordinator=coordinator,
            vacuum_entity_id=_entity_id(hass, core_entry, "vacuum"),
            map_entity_id=(
                _entity_id(hass, core_entry, "image") if vacuum.has_map else ""
            ),
            patches=patches,
        )
    except BaseException:
        patches.close()
        raise


class SimulatedWetDryWebApi:
    """The cloud's answers about a home with wet-dry vacuums, and maybe a robot."""

    def __init__(
        self, devices: Sequence[SimulatedWetDry], robot: SimulatedVacuum | None
    ) -> None:
        self.devices = devices
        self.robot = SimulatedWebApi(robot) if robot is not None else None

    async def get_home_data(self) -> HomeData:
        home = (
            await self.robot.get_home_data()
            if self.robot is not None
            else HomeData(id=1, name="Demo home", products=[], devices=[], rooms=[])
        )
        home.products += [device.product for device in self.devices]
        home.devices += [device.device_info for device in self.devices]
        return home

    async def get_rooms(self) -> list[HomeDataRoom]:
        return self.robot.rooms() if self.robot is not None else []

    async def get_routines(self, duid: str) -> list[Any]:
        return []


@dataclass
class SimulatedWetDryHome:
    """Core's entry and ours, set up on simulated wet-dry vacuums and maybe a robot."""

    devices: Sequence[SimulatedWetDry]
    robot: SimulatedVacuum | None
    core_entry: ConfigEntry
    entry: ConfigEntry
    patches: ExitStack = field(default_factory=ExitStack, repr=False)

    def coordinator(self, duid: str) -> Any:
        """Core's coordinator of a device, of now: a reload of core makes new ones."""
        data = self.core_entry.runtime_data
        return next(c for c in (*data.v1, *data.a01) if c.duid == duid)

    def simulated_robot(self, hass: HomeAssistant) -> Simulated:
        """The robot as the tests of one alone have it, for a `Script`."""
        assert self.robot is not None
        return Simulated(
            vacuum=self.robot,
            core_entry=self.core_entry,
            entry=self.entry,
            coordinator=self.coordinator(self.robot.duid),
            vacuum_entity_id=_entity_id(hass, self.core_entry, "vacuum"),
            map_entity_id=_entity_id(hass, self.core_entry, "image"),
        )

    def stop(self) -> None:
        """Put the replaced functions of python-roborock back."""
        self.patches.close()


async def until(condition: Callable[[], bool], what: str) -> None:
    """Wait until something happened, within a wall-clock limit."""

    async def wait() -> None:
        # What it waits for changes inside core, the library or ours: no event tells.
        while not condition():  # noqa: ASYNC110 - see above
            await asyncio.sleep(0)

    await within(wait(), lambda: what)


async def pass_time(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, seconds: float
) -> None:
    """Move the clock and let the timers that are due fire."""
    freezer.tick(seconds)
    async_fire_time_changed(hass)
    await hass.async_block_till_done()


# As a test sets a home up: with what ``setup_simulated_wet_dry`` takes after ``hass``.
type SetUpWetDry = Callable[..., Awaitable[SimulatedWetDryHome]]


async def setup_simulated_wet_dry(
    hass: HomeAssistant,
    devices: Sequence[SimulatedWetDry],
    *,
    robot: SimulatedVacuum | None = None,
    late: Sequence[SimulatedWetDry] = (),
) -> SimulatedWetDryHome:
    """Set core's `roborock` entry up on the devices, then ours.

    All share one health counter, as they share the connection of the account. Core
    reaches those of `late` only once their channel lets it subscribe: the test makes
    them refuse, and nobody waits for them here.
    """
    check_seams()
    everyone = {device.duid: device for device in (*devices, *late)}
    health = next(iter(everyone.values())).mqtt_channel.health_manager
    for simulator in (*everyone.values(), *([robot] if robot is not None else [])):
        simulator.connect()
        simulator.mqtt_channel.health_manager = health
    api = SimulatedWetDryWebApi(tuple(everyone.values()), robot)
    patches = ExitStack()
    try:
        for name, replacement in (
            ("create_web_api_wrapper", lambda *args, **kwargs: api),
            (
                "create_mqtt_channel",
                lambda user, params, session, device: (
                    everyone[device.duid].mqtt_channel
                ),
            ),
        ):
            patches.enter_context(
                patch.object(device_manager, name, side_effect=replacement)
            )
        if robot is not None:
            patches.enter_context(
                patch.object(
                    device_manager,
                    "create_v1_channel",
                    side_effect=lambda *args, **kwargs: robot.v1_channel,
                )
            )
        core_entry = _core_entry()
        core_entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(core_entry.entry_id), (
            f"core's roborock entry did not set up: {core_entry.state}"
        )
        expected = len(devices) + (robot is not None)
        await wait_for_core(hass, core_entry, expected)

        entry = MockConfigEntry(domain=DOMAIN)
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
        assert entry.state is ConfigEntryState.LOADED
        return SimulatedWetDryHome(
            devices=tuple(everyone.values()),
            robot=robot,
            core_entry=core_entry,
            entry=entry,
            patches=patches,
        )
    except BaseException:
        patches.close()
        raise


async def wait_for_core(hass: HomeAssistant, core_entry: Any, expected: int) -> None:
    """Wait until core has set up as many devices, which it does in the background."""

    def ready() -> bool:
        data = core_entry.runtime_data
        return len(data.v1) + len(data.a01) >= expected

    await until(ready, f"{expected} coordinators of core")
    await hass.async_block_till_done()
