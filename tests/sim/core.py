"""Set core's Roborock integration and ours up on a simulated vacuum.

Core's `async_setup_entry` runs unchanged: only two public functions of
`roborock.devices.device_manager` are replaced, `create_v1_channel` (the
simulator's channel instead of MQTT and the local connection) and
`create_web_api_wrapper` (a fake of the cloud's home data). Everything above
them is real: the device manager, the RPC encoding, every trait, core's
coordinator and entities, the map parser, and our integration.
"""

from __future__ import annotations

import asyncio
from contextlib import ExitStack
from dataclasses import dataclass, field
from typing import Any
from unittest.mock import patch

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from pytest_homeassistant.common import MockConfigEntry
from roborock.data import HomeData, HomeDataRoom
from roborock.devices import device_manager
from roborock.testing.cloud import DEFAULT_USER_DATA

from custom_components.roborock_dashboard.const import DOMAIN
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within

# The instant the simulated tests run at (the card's mockup guard uses it too);
# the history of `tests.sim.history` ends before it.
FROZEN_AT = "2026-12-07T19:30:00+00:00"

# The functions of roborock.devices.device_manager that are replaced.
SEAMS: tuple[str, ...] = ("create_v1_channel", "create_web_api_wrapper")

# Core's config flow writes this version (homeassistant/components/roborock).
CORE_VERSION = (1, 2)


def check_seams() -> None:
    """Fail naming the seam that python-roborock no longer has."""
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
        major, minor = CORE_VERSION
        core_entry = MockConfigEntry(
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
