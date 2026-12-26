"""The websocket commands of the obstacle photos.

They list, star and delete what is saved in Home Assistant, which asks nothing
of the robot, and give the links to the photo of a tapped obstacle and to those of a
place of a patrol, which may.
Neither a photo's uid nor its link is ever logged. Who may delete a photo is
asked here (``locked_groups``): the store knows no user.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Any

import probatio
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv

from .const import PHOTO_MAX_UNSTARRED
from .links import SignedLinks
from .manager import VacuumManager
from .options import CAMERA_GROUP, photo_days, save_photos
from .parsing.obstacles import obstacle_type
from .photo_store import KeptByStarError, PhotoStore
from .photo_view import photo_url
from .photos import unix_now
from .websocket import (
    ADMINS_ONLY,
    ERR_UNAVAILABLE,
    locked_groups,
    require_manager,
    subscribe_manager,
)

_LOGGER = logging.getLogger(__name__)

COMMAND_PHOTOS = "roborock_dashboard/photos"
COMMAND_SUBSCRIBE_PHOTOS = "roborock_dashboard/subscribe_photos"
COMMAND_PHOTO_UPDATE = "roborock_dashboard/photo_update"
COMMAND_PHOTO_DELETE = "roborock_dashboard/photo_delete"
COMMAND_OBSTACLE_PHOTO = "roborock_dashboard/obstacle_photo"
COMMAND_PATROL_PHOTOS = "roborock_dashboard/patrol_photos"

_ADMINS_DELETE = "only an administrator may delete photos"
_UID = cv.matches_regex(r"[0-9a-f]{20}\Z")


@callback
def photos_payload(manager: VacuumManager, links: SignedLinks) -> dict[str, Any]:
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
                "url": links.url(photo_url(manager.photos.vacuum, photo.uid)),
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
        links = SignedLinks(hass, connection.refresh_token_id)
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
    links = SignedLinks(hass, connection.refresh_token_id)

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
    change: Callable[
        [PhotoStore, Callable[[], tuple[float, int]] | None], Awaitable[bool]
    ],
    *,
    deletes: bool = False,
) -> None:
    """Run a change of one photo and answer how it went.

    A user who may not delete photos is refused a change that ``deletes`` before
    anything else. Any other change of theirs can ask for the time and the days a
    photo is kept, so that the store does not take a star that alone keeps its photo.

    A vacuum that is not loaded is ``unavailable``: ``not_found`` would say that
    the photo is gone, which nothing checked.
    """
    manager = require_manager(hass, connection, msg, ERR_UNAVAILABLE)
    if manager is None:
        return

    def refuse(code: str, reason: str) -> None:
        command = msg["type"].rsplit("/", 1)[1]
        _LOGGER.debug("%s of %s refused: %s", command, msg["entity_id"], reason)
        connection.send_error(msg["id"], code, reason)

    def due() -> tuple[float, int]:
        return unix_now(), photo_days(manager.entry.options)

    may_not_delete = CAMERA_GROUP in locked_groups(manager, connection)
    if deletes and may_not_delete:
        refuse(ADMINS_ONLY, _ADMINS_DELETE)
        return
    store = manager.photos.store
    if not store.readable:
        refuse(ERR_UNAVAILABLE, "the index is unreadable")
        return
    try:
        done = await change(store, due if may_not_delete else None)
    except KeptByStarError:
        refuse(ADMINS_ONLY, _ADMINS_DELETE)
        return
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
    """Star or unstar a saved photo.

    To take the star that alone keeps a photo is to delete it: only for a user who may.
    """
    await _async_change(
        hass,
        connection,
        msg,
        lambda store, unless_due: store.async_set_starred(
            msg["uid"], msg["starred"], unless_due=unless_due
        ),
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
        hass,
        connection,
        msg,
        lambda store, _: store.async_delete(msg["uid"]),
        deletes=True,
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
    links = SignedLinks(hass, connection.refresh_token_id)
    connection.send_result(
        msg["id"], {"url": links.url(photo_url(manager.photos.vacuum, uid))}
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_PATROL_PHOTOS,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Required("record"): cv.positive_int,
        # The number of the place in the ``photos`` of the patrol's map.
        probatio.Required("point"): cv.positive_int,
    }
)
@websocket_api.async_response
async def ws_patrol_photos(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the links to the photos that a patrol took at one place, for a tap.

    The robot may be asked for them, once per tap; they are not saved.
    """
    manager = require_manager(hass, connection, msg, ERR_UNAVAILABLE)
    if manager is None:
        return
    answer = await manager.async_patrol_photos(msg["record"], msg["point"])
    if answer.error is not None:
        connection.send_error(
            msg["id"], answer.error, f"No photos of this patrol now: {answer.reason}"
        )
        return
    links = SignedLinks(hass, connection.refresh_token_id)
    vacuum = manager.photos.vacuum
    connection.send_result(
        msg["id"], {"urls": [links.url(photo_url(vacuum, uid)) for uid in answer.uids]}
    )


@callback
def async_register_photo_commands(hass: HomeAssistant) -> None:
    """Register the commands (once per Home Assistant start)."""
    websocket_api.async_register_command(hass, ws_photos)
    websocket_api.async_register_command(hass, ws_subscribe_photos)
    websocket_api.async_register_command(hass, ws_photo_update)
    websocket_api.async_register_command(hass, ws_photo_delete)
    websocket_api.async_register_command(hass, ws_obstacle_photo)
    websocket_api.async_register_command(hass, ws_patrol_photos)
