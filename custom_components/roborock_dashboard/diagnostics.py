"""Diagnostics of the integration, as Home Assistant offers them for download.

The download is meant to be attached to a public issue, so it holds counts,
flags and states only: no device id (a vacuum is named by the first characters
of its hash and by its `short_id`, the last four characters of its id), no record
id or time, no photo uid or link, no room or device name, no entity id, no entry
data, nothing of a schedule but how many there are, and no bytes of a picture or a map.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.core import HomeAssistant
from homeassistant.loader import async_get_integration

from . import DashboardConfigEntry
from .activity import read_attr
from .const import DOMAIN, ROBOROCK_DOMAIN
from .entity import async_get_core_device
from .history import CleanHistory
from .manager import VacuumManager
from .map_view import MapDrawingNone
from .options import (
    change_camera_settings,
    change_device_settings,
    keep_past_maps,
    photo_days,
    retention,
    save_photos,
)
from .photo_store import vacuum_hash
from .util import short_id
from .wet_dry_manager import WET_DRY_MANAGERS, WetDryManager

_LOGGER = logging.getLogger(__name__)

# A second guard: keys that must never carry a value into the download, should a
# later change add one of them (a device's dict, an entry's data).
TO_REDACT = {
    "connections",
    "data",
    "device_id",
    "duid",
    "entry_id",
    "identifiers",
    "mac",
    "name",
    "record_id",
    "rooms",
    "serial_number",
    "title",
    "uid",
    "unique_id",
}


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, entry: DashboardConfigEntry
) -> dict[str, Any]:
    """Return the diagnostics of the entry, in whatever state it is."""
    integration = await async_get_integration(hass, DOMAIN)
    # Not set before a setup that succeeded (a retrying entry) or after an unload.
    managers: list[VacuumManager] = getattr(entry, "runtime_data", None) or []
    diagnostics = {
        "version": str(integration.version),
        "state": entry.state.value,
        "options": {
            "retention_cleans": retention(entry.options),
            "save_obstacle_photos": save_photos(entry.options),
            "photo_retention_days": photo_days(entry.options),
            "keep_past_maps": keep_past_maps(entry.options),
            "change_device_settings": change_device_settings(entry.options),
            "change_camera_settings": change_camera_settings(entry.options),
        },
        "core_entries": [
            {"state": core.state.value, "disabled": core.disabled_by is not None}
            for core in hass.config_entries.async_entries(ROBOROCK_DOMAIN)
        ],
        "vacuums": {
            vacuum_hash(manager.duid)[:6]: _vacuum(hass, manager)
            for manager in managers
        },
        "wet_dry": {
            vacuum_hash(manager.duid)[:6]: _wet_dry(manager)
            for manager in hass.data.get(WET_DRY_MANAGERS, {}).get(entry.entry_id, [])
        },
    }
    return async_redact_data(diagnostics, TO_REDACT)


def _vacuum(hass: HomeAssistant, manager: VacuumManager) -> dict[str, Any]:
    """Return what is known of one vacuum, each part on its own."""
    readers: dict[str, Callable[[], Any]] = {
        "model": lambda: getattr(
            async_get_core_device(hass, manager.duid), "model", None
        ),
        "features": lambda: _features(manager),
        "shared": lambda: manager.source.is_shared,
        "live": lambda: _live(manager),
        "map_drawing": lambda: _map_drawing(manager),
        "history": lambda: _history(manager),
        "photos": lambda: _photos(manager),
        "past_maps": lambda: _past_maps(manager),
        "layers": lambda: _layers(manager),
        "clean_rows": lambda: _clean_rows(manager),
        "statistics": lambda: _statistics(manager),
        "device_settings": manager.device_read_counts,
        "schedules": lambda: _schedules(manager),
        "job_in_flight": lambda: manager.job_in_flight,
    }
    return {
        "short_id": short_id(manager.duid),
        **{name: _part(manager, name, read) for name, read in readers.items()},
    }


def _wet_dry(manager: WetDryManager) -> dict[str, Any]:
    """Return what is known of one wet-dry vacuum: no time, no value but its phase."""
    readers: dict[str, Callable[[], Any]] = {
        "model": lambda: manager.model,
        "basic": lambda: manager.features.basic,
        # False: the start could not subscribe, so no message comes until a reload.
        "listening": lambda: manager.listening,
        "online": lambda: manager.online,
        "fresh": lambda: manager.fresh,
        "phase": lambda: manager.phase,
        "queries_sent": lambda: manager.queries_sent,
        "schedule": lambda: _app_schedule(manager),
        "sessions": lambda: _sessions(manager),
    }
    return {
        "short_id": short_id(manager.duid),
        **{name: _part(manager, name, read) for name, read in readers.items()},
    }


def _app_schedule(manager: WetDryManager) -> str:
    """Whether the schedule of the app is on, never when it runs."""
    if manager.schedule is None:
        return "unknown"
    return "on" if manager.schedule.on else "off"


def _sessions(manager: WetDryManager) -> dict[str, Any]:
    store = manager.store
    return {
        "readable": store.readable,
        "count": store.count if store.readable else None,
    }


def _part(
    manager: VacuumManager | WetDryManager, name: str, read: Callable[[], Any]
) -> Any:
    """Return what ``read`` gives, or the type of its error; never raise."""
    try:
        return read()
    except Exception as err:
        # Only the type: the message of an error could hold an id.
        error = type(err).__name__
        _LOGGER.debug(
            "Diagnostics of %s: %s not read: %s", short_id(manager.duid), name, error
        )
        return {"error": error}


def _features(manager: VacuumManager) -> dict[str, bool]:
    source = manager.source
    return {
        "live": source.supports_live,
        "history_timelines": source.supports_history,
        "dust_count": source.supports_dust_count,
        "photos": source.supports_photos,
        "patrol_photos": source.supports_patrol_photos,
        "past_maps": source.supports_past_maps,
        "clean_order": source.features().is_order_clean_supported,
        "room_settings": source.features().room_settings,
    }


def _live(manager: VacuumManager) -> dict[str, Any]:
    live = manager.live
    return {
        "supported": live.supports_live,
        "cleaning": live.active,
        "state": live.state,
        "events": len(live.timeline.events),
        "core_update_success": (
            read_attr(manager.coordinator, "last_update_success") is True
        ),
    }


def _map_drawing(manager: VacuumManager) -> dict[str, Any]:
    """Counts of the map that the card draws, or why there is none; never a place."""
    view = manager.map_view
    found = view.drawing
    if isinstance(found, MapDrawingNone):
        return {"none": found.reason}
    return {
        "held": view.held,
        "room_count": found.room_count,
        "points": None if found.route is None else len(found.route),
        "blocks_missing": list(found.missing_blocks),
        "blocks_odd": {str(one.type): one.reason for one in found.odd_blocks},
        "unknown_cells": {
            str(kind): count for kind, count in found.unknown_cells.items()
        },
    }


def _listed(history: CleanHistory) -> int | None:
    """Return how many cleans the robot lists; ``None`` if the list is unreadable."""
    try:
        return len(history.source.record_ids())
    except Exception:
        return None


def _history(manager: VacuumManager) -> dict[str, Any]:
    history = manager.history
    return {
        "readable": history.readable,
        "complete": history.complete,
        "records": len(history.entries()),
        "listed": _listed(history),
    }


def _photos(manager: VacuumManager) -> dict[str, Any]:
    photos = manager.photos
    store = photos.store
    saved = store.photos()
    # An unreadable store holds nothing: that is no count of zero.
    readable = store.readable
    return {
        "supported": photos.supported,
        "save": save_photos(manager.entry.options),
        "capture_off": photos.capture_off,
        # Where it was read: core's status, the question, or not known yet; and
        # the status's raw camera status (bit 14 is the pet photos).
        "capture_source": photos.capture_source,
        "camera_status": photos.camera_status,
        # The pause of photo and map requests: its step and how long it lasts.
        "pause_level": photos.pause.level,
        "pause_seconds_left": photos.pause_seconds_left(),
        "maps_stopped": photos.maps_stopped,
        "has_saved": photos.has_saved(),
        "store_readable": readable,
        "saved": len(saved) if readable else None,
        "starred": sum(photo.starred for photo in saved) if readable else None,
    }


def _past_maps(manager: VacuumManager) -> dict[str, Any]:
    store = manager.past_maps
    return {
        "keep": keep_past_maps(manager.entry.options),
        "readable": store.readable,
        "count": store.count if store.readable else None,
    }


def _layers(manager: VacuumManager) -> dict[str, Any]:
    store = manager.layers
    return {
        "readable": store.readable,
        "count": store.count if store.readable else None,
        "stopped": manager.layers_stopped,
        "back_reads_stopped": manager.back_reads_stopped,
    }


def _clean_rows(manager: VacuumManager) -> dict[str, Any]:
    store = manager.clean_rows
    return {
        "readable": store.readable,
        "count": store.count if store.readable else None,
    }


def _statistics(manager: VacuumManager) -> dict[str, Any] | None:
    """How many periods the figures have; ``None`` when the rows are not readable."""
    view = manager.statistics()
    if not view.readable:
        return None
    return {"weeks": len(view.weeks), "months": len(view.months)}


def _schedules(manager: VacuumManager) -> dict[str, Any] | None:
    """Counts and flags only; ``None`` for a robot without a list to read."""
    view = manager.live.schedules
    if view is None:
        return None
    return {
        "status": view.status,
        "on_robot": manager.source.schedules_on_robot(),
        "entries": len(view.entries),
        "unread": sum(entry.state is None for entry in view.entries),
        "zone_known": view.zone is not None,
        "zone_differs": view.zone_differs,
    }
