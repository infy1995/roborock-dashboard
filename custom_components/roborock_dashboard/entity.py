"""Shared base for the entities of one vacuum, fed by its manager."""

from __future__ import annotations

import logging
from abc import abstractmethod
from collections.abc import Callable
from typing import TYPE_CHECKING

from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN, ROBOROCK_DOMAIN, SIGNAL_MANAGER_ADDED
from .live import LiveClean
from .manager import VacuumManager
from .parsing import CleanTimelineEvent
from .util import short_id

if TYPE_CHECKING:
    # The package itself imports this module, by way of the wet-dry manager.
    from . import DashboardConfigEntry

_LOGGER = logging.getLogger(__name__)


class DashboardEntity(Entity):
    """An entity on the core device of a vacuum, fed by a listener."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(
        self, manager: VacuumManager, key: str, device: dr.DeviceEntry
    ) -> None:
        self._manager = manager
        self._attr_unique_id = f"{DOMAIN}_{manager.duid}_{key}"
        self._attr_translation_key = key
        # The device is owned by the core integration. A device belongs to one
        # config entry, so it cannot be described by a device info (that would
        # create a second device of ours); the entity is linked to it instead.
        self.device_entry = device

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
    """Add entities for the managers that exist and for those attached later.

    A manager is only ever handled once, however often it is announced. Its
    entities wait until core has registered the vacuum's device, as they belong
    on that device.
    """
    handled: set[str] = set()
    waiting: dict[str, Callable[[], None]] = {}

    @callback
    def add(manager: VacuumManager) -> bool:
        device = async_get_core_device(hass, manager.duid)
        if device is None:
            return False
        async_add_entities(factory(manager, device))
        return True

    @callback
    def wait_for_device(manager: VacuumManager) -> None:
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
    def handle(manager: VacuumManager) -> None:
        if manager.duid in handled:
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

    for manager in entry.runtime_data:
        handle(manager)
    entry.async_on_unload(stop_waiting)
    entry.async_on_unload(
        async_dispatcher_connect(
            hass, SIGNAL_MANAGER_ADDED.format(entry.entry_id), handle
        )
    )
