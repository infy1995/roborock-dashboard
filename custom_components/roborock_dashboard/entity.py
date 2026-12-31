"""Shared bases for the entities of one vacuum, fed by its manager."""

from __future__ import annotations

import logging
from abc import abstractmethod
from collections.abc import Callable, Iterable
from typing import TYPE_CHECKING

from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import (
    DOMAIN,
    ROBOROCK_DOMAIN,
    SIGNAL_MANAGER_ADDED,
    SIGNAL_WET_DRY_ADDED,
    WET_DRY_MANAGERS,
)
from .live import LiveClean
from .manager import VacuumManager
from .parsing import CleanTimelineEvent
from .util import short_id

if TYPE_CHECKING:
    # The package itself imports this module, by way of the wet-dry manager.
    from . import DashboardConfigEntry
    from .wet_dry_manager import WetDryManager

_LOGGER = logging.getLogger(__name__)


class _DeviceEntity(Entity):
    """An entity on the core device of a vacuum."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, duid: str, key: str, device: dr.DeviceEntry) -> None:
        self._attr_unique_id = f"{DOMAIN}_{duid}_{key}"
        self._attr_translation_key = key
        # The device is owned by the core integration. A device belongs to one
        # config entry, so it cannot be described by a device info (that would
        # create a second device of ours); the entity is linked to it instead.
        self.device_entry = device


class DashboardEntity(_DeviceEntity):
    """An entity on the core device of a robot, fed by a listener."""

    def __init__(
        self, manager: VacuumManager, key: str, device: dr.DeviceEntry
    ) -> None:
        super().__init__(manager.duid, key, device)
        self._manager = manager

    @property
    def available(self) -> bool:
        """Available exactly when core's entities of the vacuum are."""
        return self._manager.entities_available

    async def async_added_to_hass(self) -> None:
        """Listen until the entity is removed."""
        self.async_on_remove(self._subscribe())
        self.async_on_remove(
            self._manager.add_availability_listener(self._handle_availability)
        )

    @callback
    def _handle_availability(self, available: bool) -> None:
        """Write the state on a change of the vacuum's availability."""
        self.async_write_ha_state()

    @abstractmethod
    @callback
    def _subscribe(self) -> Callable[[], None]:
        """Add the entity's listener and return the function that removes it."""


class LiveDashboardEntity(DashboardEntity):
    """An entity that follows the live listener of its vacuum's manager."""

    @callback
    def _subscribe(self) -> Callable[[], None]:
        return self._manager.add_live_listener(self._handle_live)

    @abstractmethod
    @callback
    def _handle_live(
        self, live: LiveClean, events: tuple[CleanTimelineEvent, ...]
    ) -> None:
        """Take a live update; ``events`` is empty for a status-only change."""


class WetDryEntity(_DeviceEntity):
    """An entity on the core device of a wet-dry vacuum, for automations.

    It follows what its manager hears: it asks the vacuum nothing and has no timer.
    """

    _attr_entity_registry_enabled_default = False

    def __init__(
        self, manager: WetDryManager, key: str, device: dr.DeviceEntry
    ) -> None:
        super().__init__(manager.duid, key, device)
        self._manager = manager
        # What the last written state is made of.
        self._facts: tuple[object, ...] = ()

    @property
    def available(self) -> bool:
        """Available while the vacuum can be heard.

        One that is asleep or offline by itself keeps its state.
        """
        return self._manager.reachable

    async def async_added_to_hass(self) -> None:
        """Listen until the entity is removed."""
        self._facts = self._take()
        self.async_on_remove(self._manager.add_listener(self._handle_change))

    @callback
    def _take(self) -> tuple[object, ...]:
        """Take what the manager knows, and return what the state is made of."""
        return (self.available,)

    @callback
    def _handle_change(self) -> None:
        """Write the state when it is another one; the manager tells every message."""
        facts = self._take()
        if facts != self._facts:
            self._facts = facts
            self.async_write_ha_state()


@callback
def _is_creation(event_data: dr.EventDeviceRegistryUpdatedData) -> bool:
    return event_data["action"] == "create"


def async_get_core_device(hass: HomeAssistant, duid: str) -> dr.DeviceEntry | None:
    """Return the vacuum's device registered by the core integration, if any."""
    registry = dr.async_get(hass)
    for device in registry.async_get_devices(identifiers={(ROBOROCK_DOMAIN, duid)}):
        owner = hass.config_entries.async_get_entry(device.config_entry_id)
        if owner is not None and owner.domain == ROBOROCK_DOMAIN:
            return device
    return None


@callback
def async_add_manager_entities(
    hass: HomeAssistant,
    entry: DashboardConfigEntry,
    async_add_entities: AddEntitiesCallback,
    factory: Callable[[VacuumManager, dr.DeviceEntry], list[Entity]],
) -> None:
    """Add entities for the robots that exist and for those attached later."""
    _async_add_entities(
        hass,
        entry,
        async_add_entities,
        factory,
        entry.runtime_data,
        SIGNAL_MANAGER_ADDED.format(entry.entry_id),
    )


@callback
def async_add_wet_dry_entities(
    hass: HomeAssistant,
    entry: DashboardConfigEntry,
    async_add_entities: AddEntitiesCallback,
    factory: Callable[[WetDryManager, dr.DeviceEntry], list[Entity]],
) -> None:
    """As ``async_add_manager_entities``, for the wet-dry vacuums of the entry."""
    _async_add_entities(
        hass,
        entry,
        async_add_entities,
        factory,
        hass.data[WET_DRY_MANAGERS][entry.entry_id],
        # One signal for all entries, so each takes its own.
        SIGNAL_WET_DRY_ADDED,
        lambda manager: manager.entry.entry_id == entry.entry_id,
    )


@callback
def _async_add_entities[M: VacuumManager | WetDryManager](  # noqa: PLR0913, PLR0917 - what differs between the two kinds of vacuums
    hass: HomeAssistant,
    entry: DashboardConfigEntry,
    async_add_entities: AddEntitiesCallback,
    factory: Callable[[M, dr.DeviceEntry], list[Entity]],
    managers: Iterable[M],
    signal: str,
    is_own: Callable[[M], bool] = lambda manager: True,
) -> None:
    """Add entities for the managers given and for those that the signal brings.

    A manager is only ever handled once, however often it is announced. Its
    entities wait until core has registered the vacuum's device, as they belong
    on that device.
    """
    handled: set[str] = set()
    waiting: dict[str, Callable[[], None]] = {}

    @callback
    def add(manager: M) -> bool:
        device = async_get_core_device(hass, manager.duid)
        if device is None:
            return False
        async_add_entities(factory(manager, device))
        return True

    @callback
    def wait_for_device(manager: M) -> None:
        @callback
        def device_registry_updated(
            event: Event[dr.EventDeviceRegistryUpdatedData],
        ) -> None:
            if add(manager):
                waiting.pop(manager.duid)()

        waiting[manager.duid] = hass.bus.async_listen(
            dr.EVENT_DEVICE_REGISTRY_UPDATED,
            device_registry_updated,
            event_filter=_is_creation,
        )

    @callback
    def handle(manager: M) -> None:
        if manager.duid in handled or not is_own(manager):
            return
        handled.add(manager.duid)
        if not add(manager):
            _LOGGER.debug(
                "Core device of %s not registered yet; waiting", short_id(manager.duid)
            )
            wait_for_device(manager)

    @callback
    def stop_waiting() -> None:
        for unsubscribe in waiting.values():
            unsubscribe()
        waiting.clear()

    for manager in managers:
        handle(manager)
    entry.async_on_unload(stop_waiting)
    entry.async_on_unload(async_dispatcher_connect(hass, signal, handle))
