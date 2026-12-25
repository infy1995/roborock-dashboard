"""The kept maps of past cleans over HTTP, for signed-in users only.

A map is the floor plan of a home: nothing but a file the index of a vacuum
lists, for a clean the history still holds, is ever served, and no part of a
request goes into a path.
"""

from __future__ import annotations

import logging
from http import HTTPStatus
from typing import TYPE_CHECKING

from aiohttp import web
from homeassistant.helpers.http import (
    KEY_AUTHENTICATED,
    KEY_HASS,
    HomeAssistantView,
)

from .const import DOMAIN
from .photo_view import async_find_manager

if TYPE_CHECKING:
    from .manager import VacuumManager

_LOGGER = logging.getLogger(__name__)

# More digits than any begin time has: such a path is no record.
_MAX_ID_DIGITS = 12


def past_map_url(vacuum: str, record_id: int) -> str:
    """Return the path of the map of one record; Home Assistant can sign it."""
    return f"/api/{DOMAIN}/past_map/{vacuum}/{record_id}"


class PastMapView(HomeAssistantView):
    """Serves the picture of the kept map of a past clean."""

    url = f"/api/{DOMAIN}/past_map/{{vacuum}}/{{record_id}}"
    name = f"api:{DOMAIN}:past_map"
    # Checked in ``get``. With ``True`` Home Assistant would count a card's old
    # link (every restart makes one) as a failed login, and its warning would
    # quote the link, which names the clean.
    requires_auth = False

    async def get(  # noqa: PLR0911 - one return per reason of a 404
        self, request: web.Request, vacuum: str, record_id: str
    ) -> web.Response:
        """Return the picture the store names for this record, else 404."""
        # Home Assistant's middleware sets this for a valid token or signed path.
        if not request.get(KEY_AUTHENTICATED, False):
            return _not_found("not signed in")
        hass = request.app[KEY_HASS]
        if (manager := async_find_manager(hass, vacuum)) is None:
            return _not_found("unknown vacuum")
        # Digits only, and ASCII: ``int`` also takes signs, spaces and other
        # scripts' digits.
        if not (
            record_id.isascii()
            and record_id.isdecimal()
            and len(record_id) <= _MAX_ID_DIGITS
        ):
            return _not_found("bad record id")
        record = int(record_id)
        if reason := _refusal(manager, record):
            return _not_found(reason)
        if (path := manager.past_maps.path(record)) is None:
            return _not_found("no such map")
        try:
            content = await hass.async_add_executor_job(path.read_bytes)
        except OSError as err:
            return _not_found(type(err).__name__)
        # The read awaited: a new record may have pushed this one out meanwhile, or
        # a new read of it told that it is a patrol.
        if reason := _refusal(manager, record):
            return _not_found(reason)
        return web.Response(
            body=content,
            content_type="image/png",
            headers={"Cache-Control": "private"},
        )


def _refusal(manager: VacuumManager, record: int) -> str | None:
    """Why no map of this record is served, or None."""
    # Pruning runs only when the manager starts: a map outlives its record until then.
    if manager.history.get(record) is None:
        return "record gone"
    # A past version may have kept one: the card shows none of a patrol.
    if manager.history.is_patrol(record):
        return "a patrol"
    return None


def _not_found(reason: str) -> web.Response:
    # Nothing of the request is logged: it may name a clean.
    _LOGGER.debug("Past map not served: %s", reason)
    return web.Response(status=HTTPStatus.NOT_FOUND)
