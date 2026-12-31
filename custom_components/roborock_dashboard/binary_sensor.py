"""The binary sensor of a wet-dry vacuum: whether it needs a self-clean."""

from __future__ import annotations

import logging

from homeassistant.components.binary_sensor import BinarySensorEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntry
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import DashboardConfigEntry
from .const import WET_DRY_SHORT_SECONDS
from .entity import WetDryEntity, async_add_wet_dry_entities
from .parsing.wet_dry_view import needs_self_clean
from .util import short_id
from .wet_dry_manager import WetDryManager

_LOGGER = logging.getLogger(__name__)

# Entities are pushed by their manager, with no update method.
PARALLEL_UPDATES = 0

_WORDS = {True: "yes", False: "no", None: "not known"}


async def async_setup_entry(
    hass: HomeAssistant,
    entry: DashboardConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Add the binary sensor of every wet-dry vacuum."""
    async_add_wet_dry_entities(
        hass,
        entry,
        async_add_entities,
        lambda m, device: [NeedsSelfCleanSensor(m, device)],
    )


class NeedsSelfCleanSensor(WetDryEntity, BinarySensorEntity):
    """On from the end of a clean until a self-clean begins or the next clean does.

    Unknown while a clean or a self-clean may have been missed, so also after a restart,
    and while the file of the sessions cannot be read, as then none is recorded.
    """

    def __init__(self, manager: WetDryManager, device: DeviceEntry) -> None:
        super().__init__(manager, "needs_self_clean", device)

    @callback
    def _take(self) -> tuple[object, ...]:
        manager = self._manager
        needs = (
            needs_self_clean(
                manager.sessions(),
                gap=manager.gap,
                self_clean=manager.self_clean,
                short=WET_DRY_SHORT_SECONDS,
            )
            if manager.store.readable
            else None
        )
        if needs is not self._attr_is_on:
            _LOGGER.debug(
                "Needs a self-clean of %s: %s", short_id(manager.duid), _WORDS[needs]
            )
        schedule_on = manager.schedule_on
        self._attr_is_on = needs
        self._attr_extra_state_attributes = {"schedule_on": schedule_on}
        return (*super()._take(), needs, schedule_on)
