"""Sensors derived from the live clean timeline."""

from __future__ import annotations

from abc import abstractmethod
from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntry
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import DashboardConfigEntry
from .entity import LiveDashboardEntity, async_add_manager_entities
from .event import EVENT_TYPES
from .live import LiveClean
from .manager import VacuumManager
from .parsing import CleanTimelineEvent

# Entities are pushed by the live clean and have no update method.
PARALLEL_UPDATES = 0

type Snapshot = tuple[Any, dict[str, Any]]


# The event type "unknown" would read as Home Assistant's unknown state.
def _option(event_type: str) -> str:
    return "unknown_event" if event_type == "unknown" else event_type


async def async_setup_entry(
    hass: HomeAssistant,
    entry: DashboardConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Add the timeline sensors of every vacuum."""
    async_add_manager_entities(
        hass,
        entry,
        async_add_entities,
        lambda m, device: [
            LastCleanEventSensor(m, device),
            LiveTimelineEventsSensor(m, device),
        ],
    )


class _TimelineSensor(LiveDashboardEntity, SensorEntity):
    """A sensor that writes its state only when its value or attributes change."""

    def __init__(self, manager: VacuumManager, key: str, device: DeviceEntry) -> None:
        super().__init__(manager, key, device)
        self._snapshot = self._take(manager.live)

    @abstractmethod
    def _take(self, live: LiveClean) -> Snapshot:
        """Return the value and attributes for this live state."""

    @property
    def native_value(self) -> Any:
        return self._snapshot[0]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return self._snapshot[1]

    async def async_added_to_hass(self) -> None:
        # The live state may have moved on since the entity was built.
        self._snapshot = self._take(self._manager.live)
        await super().async_added_to_hass()

    @callback
    def _handle_live(
        self, live: LiveClean, events: tuple[CleanTimelineEvent, ...]
    ) -> None:
        snapshot = self._take(live)
        if snapshot != self._snapshot:
            self._snapshot = snapshot
            self.async_write_ha_state()


class LastCleanEventSensor(_TimelineSensor):
    """The type of the latest event of the live clean timeline."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = [_option(name) for name in EVENT_TYPES]  # noqa: RUF012 - HA declares it per instance, so no ClassVar

    def __init__(self, manager: VacuumManager, device: DeviceEntry) -> None:
        super().__init__(manager, "last_clean_event", device)

    def _take(self, live: LiveClean) -> Snapshot:
        event = live.last_event if live.supports_live else None
        return (
            None if event is None else _option(event.event_type.name),
            {
                "event_time": None
                if event is None
                else event.time_datetime.isoformat(),
                "segment_id": None if event is None else event.segment_id,
                "battery": None if event is None else event.battery,
                "supports_live": live.supports_live,
                "room_id": live.room_id,
            },
        )


class LiveTimelineEventsSensor(_TimelineSensor):
    """How many events the live clean timeline holds."""

    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_entity_registry_enabled_default = False
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, manager: VacuumManager, device: DeviceEntry) -> None:
        super().__init__(manager, "live_timeline_events", device)

    def _take(self, live: LiveClean) -> Snapshot:
        count = len(live.timeline.events) if live.supports_live else None
        return count, {"supports_live": live.supports_live}
