"""Websocket commands that serve the live clean and the history to the card."""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any

import probatio
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .const import MAX_RETENTION, ROBOROCK_DOMAIN, SIGNAL_MANAGER_ADDED
from .history import CleanHistory
from .history_entry import HistoryEntry
from .live import LiveClean
from .manager import RecordNotListed, VacuumManager, async_get_managers

_LOGGER = logging.getLogger(__name__)

COMMAND_LIVE = "roborock_dashboard/live"
COMMAND_SUBSCRIBE_LIVE = "roborock_dashboard/subscribe_live"
COMMAND_HISTORY = "roborock_dashboard/history"
COMMAND_SUBSCRIBE_HISTORY = "roborock_dashboard/subscribe_history"
COMMAND_RECORD = "roborock_dashboard/record"

DEFAULT_HISTORY_LIMIT = 50
ERR_UNAVAILABLE = "unavailable"


def summary_payload(entry: HistoryEntry) -> dict[str, object]:
    """Return a clean in short: its summary and how it ended.

    The "Clean finished" entity gives the latter as its event type.
    """
    return entry.summary() | {"result": entry.result}


def history_payload(history: CleanHistory, limit: int) -> dict[str, Any]:
    """Return the newest cached cleans in short, by when they began."""
    entries = sorted(history.entries(), key=lambda e: e.begin_order, reverse=True)
    return {
        "records": [summary_payload(entry) for entry in entries[:limit]],
        "total": len(entries),
        "complete": history.complete,
    }


def record_payload(entry: HistoryEntry, dust_count_supported: bool) -> dict[str, Any]:
    """Return everything known about one clean, as plain JSON.

    The summary, plus the other fields of the record and whether its dust value
    is a count on this vacuum.
    """
    data = entry.record.to_dict()
    # The summary gives these in readable units.
    for name in ("duration", "area", "cleaned_area"):
        del data[name]
    return (
        data | summary_payload(entry) | {"dust_count_supported": dust_count_supported}
    )


def live_payload(live: LiveClean) -> dict[str, Any]:
    """Return the live clean as plain JSON: no device ids, no raw device dicts."""
    return {
        "supports_live": live.supports_live,
        "active": live.active,
        "state": live.state,
        "battery": live.battery,
        "area_m2": live.area_m2,
        "duration_s": live.duration_s,
        "begin": live.timeline.begin,
        "room_id": live.room_id,
        "rooms": {str(room_id): name for room_id, name in live.rooms.items()},
        "events": [
            {
                "time": event.time,
                "type": event.event_type.name,
                "raw_type": event.raw_type,
                "values": {str(int(key)): value for key, value in event.values.items()},
            }
            for event in live.timeline.events
        ],
    }


@callback
def _find_manager(hass: HomeAssistant, entity_id: str) -> VacuumManager | None:
    """Return the manager of the vacuum the entity belongs to.

    The entity may be core's vacuum entity or one of ours: both sit on the
    vacuum's device, whose Roborock identifier is the device id of the vacuum.
    """
    entity = er.async_get(hass).async_get(entity_id)
    if entity is None or entity.device_id is None:
        return None
    device = dr.async_get(hass).async_get(entity.device_id)
    if device is None:
        return None
    duids = {
        identifier[1]
        for identifier in device.identifiers
        if identifier[0] == ROBOROCK_DOMAIN
    }
    return next((m for m in async_get_managers(hass) if m.duid in duids), None)


def _require_manager(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> VacuumManager | None:
    manager = _find_manager(hass, msg["entity_id"])
    if manager is None:
        _LOGGER.debug("No vacuum found for %s", msg["entity_id"])
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Vacuum not found"
        )
    return manager


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_LIVE,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_live(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the live clean of a vacuum once."""
    manager = _require_manager(hass, connection, msg)
    if manager is not None:
        connection.send_result(msg["id"], live_payload(manager.live))


@callback
def _subscribe_manager(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    attach: Callable[[VacuumManager, Callable[[], None]], Callable[[], None]],
    payload: Callable[[VacuumManager], dict[str, Any]],
) -> None:
    """Subscribe a websocket client to a manager and follow it across reloads."""
    manager = _require_manager(hass, connection, msg)
    if manager is None:
        return
    msg_id = msg["id"]
    # The listener moves to the manager that replaces this one after a reload
    # (options change, core entry reload): the same config entry announces it.
    # Limitation: a manager that stops and is not replaced does not tell its
    # listeners, so a subscriber then keeps its last payload until the card
    # resubscribes; the card should resubscribe when the connection drops.
    current = manager

    @callback
    def push() -> None:
        connection.send_message(websocket_api.event_message(msg_id, payload(current)))

    remove_listener = attach(manager, push)

    @callback
    def manager_added(added: VacuumManager) -> None:
        nonlocal current, remove_listener
        if added.duid != manager.duid or added is current:
            return
        remove_listener()
        current = added
        remove_listener = attach(added, push)
        push()

    remove_dispatcher = async_dispatcher_connect(
        hass, SIGNAL_MANAGER_ADDED.format(manager.entry.entry_id), manager_added
    )

    @callback
    def unsubscribe() -> None:
        remove_dispatcher()
        remove_listener()

    connection.subscriptions[msg_id] = unsubscribe
    connection.send_result(msg_id)
    push()


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_SUBSCRIBE_LIVE,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_subscribe_live(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the live clean now and again on every update, until cancelled."""
    _subscribe_manager(
        hass,
        connection,
        msg,
        lambda manager, push: manager.add_live_listener(lambda _live, _events: push()),
        lambda manager: live_payload(manager.live),
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_SUBSCRIBE_HISTORY,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Optional("limit", default=DEFAULT_HISTORY_LIMIT): probatio.All(
            int, probatio.Range(min=1, max=MAX_RETENTION)
        ),
    }
)
@websocket_api.async_response
async def ws_subscribe_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the cached cleans now and again on every change, until cancelled."""
    limit = msg["limit"]
    _subscribe_manager(
        hass,
        connection,
        msg,
        lambda manager, push: manager.history.add_change_listener(push),
        lambda manager: history_payload(manager.history, limit),
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_HISTORY,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Optional("limit", default=DEFAULT_HISTORY_LIMIT): probatio.All(
            int, probatio.Range(min=1, max=MAX_RETENTION)
        ),
    }
)
@websocket_api.async_response
async def ws_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the cached cleans of a vacuum; no request goes to the robot."""
    manager = _require_manager(hass, connection, msg)
    if manager is not None:
        connection.send_result(
            msg["id"], history_payload(manager.history, msg["limit"])
        )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_RECORD,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Required("record_id"): int,
    }
)
@websocket_api.async_response
async def ws_record(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send one clean of a vacuum, read from the robot if it is not cached."""
    manager = _require_manager(hass, connection, msg)
    if manager is None:
        return
    record_id = msg["record_id"]
    try:
        record = await manager.async_get_record(record_id)
    except RecordNotListed:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Record not found"
        )
        return
    if record is None:
        connection.send_error(
            msg["id"], ERR_UNAVAILABLE, "Record not available now; try again later"
        )
        return
    connection.send_result(
        msg["id"],
        record_payload(
            HistoryEntry(record_id, record), manager.source.supports_dust_count
        ),
    )


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    """Register the commands (once per Home Assistant start)."""
    websocket_api.async_register_command(hass, ws_live)
    websocket_api.async_register_command(hass, ws_subscribe_live)
    websocket_api.async_register_command(hass, ws_history)
    websocket_api.async_register_command(hass, ws_subscribe_history)
    websocket_api.async_register_command(hass, ws_record)
