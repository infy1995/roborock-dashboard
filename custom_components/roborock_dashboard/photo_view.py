"""The obstacle photos over HTTP, for signed-in users only.

They are camera pictures of a home: nothing but a file the index of a vacuum
lists, or a picture a tap left in memory, is ever served, and no part of a
request goes into a path.
"""

from __future__ import annotations

import logging
from http import HTTPStatus
from pathlib import Path

from aiohttp import web
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.http import (
    KEY_AUTHENTICATED,
    KEY_HASS,
    HomeAssistantView,
)

from .const import DOMAIN
from .manager import VacuumManager, async_get_managers
from .photo_store import picture_extension

_LOGGER = logging.getLogger(__name__)


def photo_url(vacuum: str, uid: str) -> str:
    """Return the path of one picture; Home Assistant can sign it."""
    return f"/api/{DOMAIN}/photo/{vacuum}/{uid}"


def content_type(path: Path) -> str:
    """Return the type of a saved picture, which its extension says."""
    return "image/png" if path.suffix == ".png" else "image/jpeg"


def _picture(content: bytes, kind: str) -> web.Response:
    return web.Response(
        body=content, content_type=kind, headers={"Cache-Control": "private"}
    )


@callback
def async_find_manager(hass: HomeAssistant, vacuum: str) -> VacuumManager | None:
    """Return the manager of the vacuum with this hash, if it is loaded."""
    return next(
        (m for m in async_get_managers(hass) if m.photos.vacuum == vacuum), None
    )


class PhotoView(HomeAssistantView):
    """Serves the picture of an obstacle photo, saved or held in memory."""

    url = f"/api/{DOMAIN}/photo/{{vacuum}}/{{uid}}"
    name = f"api:{DOMAIN}:photo"
    # Checked in ``get``. With ``True`` Home Assistant would count a card's old
    # link (every restart makes one) as a failed login, and its warning would
    # quote the link, which names the photo.
    requires_auth = False

    async def get(self, request: web.Request, vacuum: str, uid: str) -> web.Response:
        """Return the file the store names for this photo, else the picture a
        tap left in memory, or 404."""
        # Home Assistant's middleware sets this for a valid token or signed path.
        if not request.get(KEY_AUTHENTICATED, False):
            return _not_found("not signed in")
        hass = request.app[KEY_HASS]
        if (manager := async_find_manager(hass, vacuum)) is None:
            return _not_found("unknown vacuum")
        if (path := manager.photos.store.path(uid)) is None:
            if (held := manager.photos.held(uid)) is None:
                return _not_found("no such file")
            kind = "png" if picture_extension(held) == "png" else "jpeg"
            return _picture(held, f"image/{kind}")
        try:
            content = await hass.async_add_executor_job(path.read_bytes)
        except OSError as err:
            return _not_found(type(err).__name__)
        return _picture(content, content_type(path))


def _not_found(reason: str) -> web.Response:
    # Nothing of the request is logged: it may name a photo.
    _LOGGER.debug("Obstacle photo not served: %s", reason)
    return web.Response(status=HTTPStatus.NOT_FOUND)
