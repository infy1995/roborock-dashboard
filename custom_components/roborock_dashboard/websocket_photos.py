"""The websocket commands of the obstacle photos.

They list, star and delete what is saved in Home Assistant, which asks nothing
of the robot, and give the link to the photo of a tapped obstacle, which may.
Neither a photo's uid nor its link is ever logged.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from datetime import timedelta
from typing import Any

import probatio
from homeassistant.components import websocket_api
from homeassistant.components.http.auth import async_sign_path
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv

from .const import PHOTO_MAX_UNSTARRED, PHOTO_URL_HOURS
from .manager import VacuumManager
from .options import photo_days, save_photos
from .parsing.obstacles import obstacle_type
from .photo_store import PhotoStore
from .photo_view import photo_url
from .photos import unix_now
from .websocket import ERR_UNAVAILABLE, require_manager, subscribe_manager

_LOGGER = logging.getLogger(__name__)

COMMAND_PHOTOS = "roborock_dashboard/photos"
COMMAND_SUBSCRIBE_PHOTOS = "roborock_dashboard/subscribe_photos"
COMMAND_PHOTO_UPDATE = "roborock_dashboard/photo_update"
COMMAND_PHOTO_DELETE = "roborock_dashboard/photo_delete"
COMMAND_OBSTACLE_PHOTO = "roborock_dashboard/obstacle_photo"

_UID = cv.matches_regex(r"[0-9a-f]{20}\Z")


class _Links:
    """The signed links of one client.

    A link is kept until half of its life is over, so that a push does not make
    the card load every picture again.
    """

    def __init__(self, hass: HomeAssistant, refresh_token_id: str | None) -> None:
        self._hass = hass
        self._token = refresh_token_id
        # Path of a photo -> its signed link and when it was signed.
        self._links: dict[str, tuple[str, float]] = {}

    def url(self, vacuum: str, uid: str) -> str:
        path = photo_url(vacuum, uid)
        now = unix_now()
        link = self._links.get(path)
        if link is None or now - link[1] > PHOTO_URL_HOURS * 3600 / 2:
            signed = async_sign_path(
                self._hass,
                path,
                timedelta(hours=PHOTO_URL_HOURS),
                # A push runs outside the connection that asked.
                refresh_token_id=self._token,
            )
            link = self._links[path] = (signed, now)
        return link[0]


@callback
def photos_payload(manager: VacuumManager, links: _Links) -> dict[str, Any]:
    """Return the saved photos of a vacuum that have a file, newest first."""
    store = manager.photos.store
    options = manager.entry.options
    return {
        "supported": manager.photos.supported,
        "saving": save_photos(options),
        # The robot's last answer: no photos, switched off in the Roborock app.
        "capture_off": manager.photos.capture_off,
        "readable": store.readable,
        "keep_days": photo_days(options),
        "max_unstarred": PHOTO_MAX_UNSTARRED,
        "photos": [
            {
                "uid": photo.uid,
                "type": obstacle_type(photo.code),
                "code": photo.code,
                "seen": photo.seen,
                "accuracy": photo.accuracy,
                "starred": photo.starred,
                "url": links.url(manager.photos.vacuum, photo.uid),
            }
            for photo in store.photos()
            if store.path(photo.uid) is not None
        ],
    }


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_PHOTOS,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_photos(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the saved photos of a vacuum once."""
    manager = require_manager(hass, connection, msg)
    if manager is not None:
        links = _Links(hass, connection.refresh_token_id)
        connection.send_result(msg["id"], photos_payload(manager, links))


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_SUBSCRIBE_PHOTOS,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_subscribe_photos(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the saved photos now and again on every change, until cancelled."""
    links = _Links(hass, connection.refresh_token_id)

    def attach(manager: VacuumManager, push: Callable[[], None]) -> Callable[[], None]:
        remove_photos = manager.photos.store.add_listener(push)
        # For ``capture_off``.
        remove_capture = manager.photos.add_listener(push)

        def remove() -> None:
            remove_photos()
            remove_capture()

        return remove

    subscribe_manager(
        hass,
        connection,
        msg,
        attach,
        lambda manager: photos_payload(manager, links),
    )


async def _async_change(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    change: Callable[[PhotoStore], Awaitable[bool]],
) -> None:
    """Run a change of one photo and answer how it went."""
    manager = require_manager(hass, connection, msg)
    if manager is None:
        return

    def refuse(code: str, reason: str) -> None:
        command = msg["type"].rsplit("/", 1)[1]
        _LOGGER.debug("%s of %s refused: %s", command, msg["entity_id"], reason)
        connection.send_error(msg["id"], code, reason)

    store = manager.photos.store
    if not store.readable:
        refuse(ERR_UNAVAILABLE, "the index is unreadable")
        return
    try:
        done = await change(store)
    except OSError:
        refuse(ERR_UNAVAILABLE, "the index was not written")
        return
    if not done:
        refuse(websocket_api.ERR_NOT_FOUND, "no such photo")
        return
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_PHOTO_UPDATE,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Required("uid"): _UID,
        probatio.Required("starred"): bool,
    }
)
@websocket_api.async_response
async def ws_photo_update(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Star or unstar a saved photo."""
    await _async_change(
        hass,
        connection,
        msg,
        lambda store: store.async_set_starred(msg["uid"], msg["starred"]),
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_PHOTO_DELETE,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Required("uid"): _UID,
    }
)
@websocket_api.async_response
async def ws_photo_delete(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Delete a saved photo for good."""
    await _async_change(
        hass, connection, msg, lambda store: store.async_delete(msg["uid"])
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_OBSTACLE_PHOTO,
        probatio.Required("entity_id"): cv.entity_id,
        # Not ``id``, which is the message's own.
        probatio.Required("uid"): _UID,
    }
)
@websocket_api.async_response
async def ws_obstacle_photo(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send a link to the photo of an obstacle on the map, for a tap.

    The robot may be asked for it; the picture itself never goes over the
    websocket, whose messages Home Assistant logs at debug level.
    """
    # A vacuum that is not loaded (a reload, say) is no answer about the photo.
    manager = require_manager(hass, connection, msg, ERR_UNAVAILABLE)
    if manager is None:
        return
    uid = msg["uid"]
    answer = await manager.async_obstacle_photo(uid)
    if answer.error is not None:
        connection.send_error(
            msg["id"], answer.error, f"No photo of this obstacle now: {answer.reason}"
        )
        return
    links = _Links(hass, connection.refresh_token_id)
    connection.send_result(msg["id"], {"url": links.url(manager.photos.vacuum, uid)})


@callback
def async_register_photo_commands(hass: HomeAssistant) -> None:
    """Register the commands (once per Home Assistant start)."""
    websocket_api.async_register_command(hass, ws_photos)
    websocket_api.async_register_command(hass, ws_subscribe_photos)
    websocket_api.async_register_command(hass, ws_photo_update)
    websocket_api.async_register_command(hass, ws_photo_delete)
    websocket_api.async_register_command(hass, ws_obstacle_photo)
