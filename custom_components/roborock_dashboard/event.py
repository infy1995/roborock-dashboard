"""The event entities: the clean timeline, finished cleans and dryings."""

from __future__ import annotations

import logging
from collections.abc import Callable

from homeassistant.components.event import EventEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntry
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from . import DashboardConfigEntry
from .const import WET_DRY_DRIED_PERCENT
from .entity import (
    DashboardEntity,
    LiveDashboardEntity,
    WetDryEntity,
    async_add_manager_entities,
    async_add_wet_dry_entities,
)
from .history_entry import COMPLETED, INTERRUPTED, HistoryEntry
from .live import LiveClean
from .manager import VacuumManager
from .parsing import CleanTimelineEvent, CleanTimelineEventType
from .parsing.wet_dry_sessions import Session, SessionKind
from .parsing.wet_dry_view import is_complete
from .util import short_id
from .wet_dry_manager import WetDryManager

_LOGGER = logging.getLogger(__name__)

# Entities are pushed by their manager, with no update method.
PARALLEL_UPDATES = 0

EVENT_TYPES = [t.name for t in CleanTimelineEventType]
# The one type of the event of a finished drying.
FINISHED = "finished"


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
    async_add_wet_dry_entities(
        hass,
        entry,
        async_add_entities,
        # A basic model is never asked whether it tells the percent of a drying.
        lambda m, device: (
            [] if m.features.basic else [DryingFinishedEventEntity(m, device)]
        ),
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
        # No events come while the vacuum is unavailable: the manager abandons
        # the read in flight when it goes, and starts none until it is back.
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

    A record that arrives while the vacuum is unavailable (a request already in
    flight when it went) is held and fired when the vacuum is back, so that no
    event is lost in an unavailable state. Held records are kept in memory only:
    a restart or a reload of the integration during the outage loses them.

    A patrol is no clean: its record fires nothing.
    """

    _attr_event_types = [COMPLETED, INTERRUPTED]  # noqa: RUF012 - HA declares it per instance, so no ClassVar

    def __init__(self, manager: VacuumManager, device: DeviceEntry) -> None:
        super().__init__(manager, "clean_finished", device)
        self._held: list[HistoryEntry] = []

    @callback
    def _subscribe(self) -> Callable[[], None]:
        return self._manager.history.add_listener(self._handle_records)

    @callback
    def _handle_records(self, new: tuple[HistoryEntry, ...], silent: bool) -> None:
        for entry in sorted(new, key=lambda item: item.begin_order):
            if entry.is_patrol:
                _LOGGER.debug(
                    "Clean finished of %s: a record is a patrol; no event",
                    short_id(self._manager.duid),
                )
            elif silent:
                _LOGGER.debug(
                    "Clean finished of %s: record %s is not news (silent); no event",
                    short_id(self._manager.duid),
                    entry.record_id,
                )
            elif not self.available:
                self._held.append(entry)
                _LOGGER.debug(
                    "Clean finished of %s: record %s held until the vacuum is "
                    "available",
                    short_id(self._manager.duid),
                    entry.record_id,
                )
            else:
                self._fire(entry)

    @callback
    def _handle_availability(self, available: bool) -> None:
        # Back with the last event first, so that an automation that skips the
        # change from unavailable (as the documented one does) sees each held
        # record as its own change.
        super()._handle_availability(available)
        if not available:
            return
        held, self._held = self._held, []
        for entry in sorted(held, key=lambda item: item.begin_order):
            # One record that fails must not take the others with it.
            try:
                self._fire(entry)
            except Exception as err:
                _LOGGER.debug(
                    "Clean finished of %s: held record %s not fired: %s",
                    short_id(self._manager.duid),
                    entry.record_id,
                    type(err).__name__,
                )

    @callback
    def _fire(self, entry: HistoryEntry) -> None:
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


class DryingFinishedEventEntity(WetDryEntity, EventEntity):
    """Fires one event for every drying that was seen to go to its end.

    Any other one, as one that was stopped or whose end was missed, fires nothing: only
    the percent that the vacuum tells proves that it is dry.
    """

    _attr_event_types = [FINISHED]  # noqa: RUF012 - HA declares it per instance, so no ClassVar

    def __init__(self, manager: WetDryManager, device: DeviceEntry) -> None:
        super().__init__(manager, "drying_finished", device)

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        self.async_on_remove(self._manager.add_session_listener(self._handle_session))

    @callback
    def _handle_session(self, session: Session) -> None:
        if session.kind is not SessionKind.DRYING:
            return
        if session.end_unknown:
            why = "its end was not seen"
        elif session.percent is None:
            why = "no percent was told"
        elif not is_complete(session, WET_DRY_DRIED_PERCENT):
            why = "it stopped before its end"
        else:
            self._fire(session)
            why = "fired"
        _LOGGER.debug("Drying finished of %s: %s", short_id(self._manager.duid), why)

    @callback
    def _fire(self, session: Session) -> None:
        begun = None if session.start_unknown else session.start
        self._trigger_event(
            FINISHED,
            {
                "start": None if begun is None else _iso(begun),
                "end": _iso(session.last),
                "duration_s": None if begun is None else session.seconds,
            },
        )
        self.async_write_ha_state()


def _iso(at: int) -> str:
    return dt_util.utc_from_timestamp(at).isoformat()
