"""Keeps what a robot answers about the photos of a patrol out of the library's log.

The library's device logs every message it gets at debug level, over both connections,
with the first kilobyte of its payload: the key a robot gave, the text of its error, the
header of a photo with the place in the home, and the start of the picture.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol

from .const import QUIET_REPLY_SECONDS

# The logger of the library's device, which logs the messages.
DEVICE_LOGGER = "roborock.devices.device"

# Runs an action once after so many seconds; returns what cancels it.
type Later = Callable[[float, Callable[[], None]], Callable[[], None]]

_PICTURE_FRAMES = (
    RoborockMessageProtocol.MAP_RESPONSE_PART,
    RoborockMessageProtocol.MAP_RESPONSE,
)
_REPLIES = (
    RoborockMessageProtocol.RPC_RESPONSE,
    RoborockMessageProtocol.GENERAL_RESPONSE,
)


def reply_id(message: RoborockMessage) -> int | None:
    """Return the id of the request that a reply is for; ``None``: it is no reply.

    Raises one of several errors for a reply that cannot be read.
    """
    if message.protocol not in _REPLIES or not message.payload:
        return None
    point = json.loads(message.payload)["dps"].get("102")
    if point is None:
        return None
    found = json.loads(point)["id"]
    if not isinstance(found, int):
        raise TypeError("a reply without the number of its request")
    return found


class QuietReplies(logging.Filter):
    """Drops the lines of some requests' answers, while they run and a while after.

    These are the replies to the requests noted here, and every frame of a picture or a
    map: only the first frame of a picture tells whose it is. A reply that cannot be
    read is dropped too, as nobody can say whose it was.

    An answer may come after its request was given up, so the filter goes only
    ``QUIET_REPLY_SECONDS`` after the last one ended, by one single wait.
    """

    def __init__(self, later: Later) -> None:
        super().__init__()
        self._later = later
        self._requests: set[int] = set()
        self._running = 0
        self._stop_waiting: Callable[[], None] | None = None

    @contextmanager
    def around(self) -> Iterator[None]:
        """Keep the answers of the requests noted meanwhile out of the log."""
        if self._stop_waiting is not None:
            self._stop_waiting()
            self._stop_waiting = None
        self._running += 1
        logging.getLogger(DEVICE_LOGGER).addFilter(self)
        try:
            yield
        finally:
            self._running -= 1
            if not self._running:
                self._stop_waiting = self._later(QUIET_REPLY_SECONDS, self._end)

    def note(self, request_id: int) -> None:
        """Note a request before it is sent."""
        self._requests.add(request_id)

    def _end(self) -> None:
        self._stop_waiting = None
        self._requests.clear()
        logging.getLogger(DEVICE_LOGGER).removeFilter(self)

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args if isinstance(record.args, tuple) else ()
        return not any(isinstance(a, RoborockMessage) and self._hides(a) for a in args)

    def _hides(self, message: RoborockMessage) -> bool:
        if message.protocol in _PICTURE_FRAMES:
            return True
        try:
            return reply_id(message) in self._requests
        except Exception:
            # Whatever it is, it must neither be logged nor fail the library's callback.
            return True
