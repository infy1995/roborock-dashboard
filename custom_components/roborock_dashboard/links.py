"""The signed links a websocket client gets to pictures that Home Assistant serves.

A link is signed for the user's session and stops working after a while, so one
is kept until half of its life is over: a push or a read again then gives the
card the same address, and it does not load a picture twice. Links are never
logged.
"""

from __future__ import annotations

from datetime import timedelta

from homeassistant.components import websocket_api
from homeassistant.components.http.auth import async_sign_path
from homeassistant.core import HomeAssistant, callback

from .const import DOMAIN, PHOTO_URL_HOURS
from .photos import unix_now

# Where a connection keeps its links, among its subscriptions: Home Assistant
# calls each of them when the connection closes, and the message ids it hands
# out are numbers, so no client can name this key.
_KEY = f"{DOMAIN}_signed_links"


class SignedLinks:
    """The signed links of one client, by the path they sign."""

    def __init__(self, hass: HomeAssistant, refresh_token_id: str | None) -> None:
        self._hass = hass
        self._token = refresh_token_id
        # Path of a picture -> its signed link and when it was signed.
        self._links: dict[str, tuple[str, float]] = {}

    def url(self, path: str) -> str:
        """Return the signed link of a path, signed anew after half its life."""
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

    def __call__(self) -> None:
        """Forget the links: the connection that held them is closed."""
        self._links.clear()


@callback
def connection_links(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection
) -> SignedLinks:
    """Return the links of a connection, made on first use and kept until it closes."""
    kept = connection.subscriptions.get(_KEY)
    if isinstance(kept, SignedLinks):
        return kept
    links = connection.subscriptions[_KEY] = SignedLinks(
        hass, connection.refresh_token_id
    )
    return links
