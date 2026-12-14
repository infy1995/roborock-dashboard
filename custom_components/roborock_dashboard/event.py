"""The event entities: the clean timeline and finished cleans."""

from __future__ import annotations

import logging
from collections.abc import Callable

from homeassistant.components.event import EventEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntry
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import DashboardConfigEntry
from .entity import DashboardEntity, LiveDashboardEntity, async_add_manager_entities
from .history_entry import COMPLETED, INTERRUPTED, HistoryEntry
from .live import LiveClean
from .manager import VacuumManager
from .parsing import CleanTimelineEvent, CleanTimelineEventType
from .util import short_id

_LOGGER = logging.getLogger(__name__)

# Entities are pushed by the live clean and the history, with no update method.
PARALLEL_UPDATES = 0

EVENT_TYPES = [t.name for t in CleanTimelineEventType]


async def async_setup_entry(
    hass: HomeAssistant,
    entry: DashboardConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Add the event entities of every vacuum."""
    async_add_manager_entities(
        hass,
        entry,
        async_add_entities,
        lambda m, device: [
            CleanTimelineEventEntity(m, device),
            CleanFinishedEventEntity(m, device),
        ],
    )


class CleanTimelineEventEntity(LiveDashboardEntity, EventEntity):
    """Fires one event for every new event of the live clean timeline."""

    _attr_event_types = EVENT_TYPES

    def __init__(self, manager: VacuumManager, device: DeviceEntry) -> None:
        super().__init__(manager, "clean_timeline", device)

    @callback
    def _handle_live(
        self, live: LiveClean, events: tuple[CleanTimelineEvent, ...]
    ) -> None:
        if not events:
            return
        for event in events:
            self._trigger_event(
                event.event_type.name,
                {
                    "time": event.time_datetime.isoformat(),
                    "segment_id": event.segment_id,
                    "battery": event.battery,
                    "raw_type": event.raw_type,
                    "values": {str(k): v for k, v in event.values.items()},
                },
            )
            # One state change per event, so automations see every one.
            self.async_write_ha_state()


class CleanFinishedEventEntity(DashboardEntity, EventEntity):
    """Fires one event for every clean newly recorded in the history.

    The records of one notification fire in the order their cleans began. The
    history fetches new cleans oldest first, one per core update, so those it has
    to catch up on fire in the order they happened. Only a record that had to be
    retried, or a newer one asked for over the websocket before its turn, breaks
    that order.
    """

    _attr_event_types = [COMPLETED, INTERRUPTED]  # noqa: RUF012 - HA declares it per instance, so no ClassVar

    def __init__(self, manager: VacuumManager, device: DeviceEntry) -> None:
        super().__init__(manager, "clean_finished", device)

    @callback
    def _subscribe(self) -> Callable[[], None]:
        return self._manager.history.add_listener(self._handle_records)

    @callback
    def _handle_records(self, new: tuple[HistoryEntry, ...], silent: bool) -> None:
        for entry in sorted(new, key=lambda item: item.begin_order):
            if silent:
                _LOGGER.debug(
                    "Clean finished of %s: record %s is not news (silent); no event",
                    short_id(self._manager.duid),
                    entry.record_id,
                )
                continue
            event_type = entry.result
            self._trigger_event(event_type, entry.summary())
            # One state change per record, so automations see every one.
            self.async_write_ha_state()
            _LOGGER.debug(
                "Clean finished of %s: record %s fired as %s",
                short_id(self._manager.duid),
                entry.record_id,
                event_type,
            )
