"""The photos of a patrol that a user asked for: asking for them, and keeping them.

Only a tap asks, for one place of a patrol at a time, in the manager's one request
slot. The pictures are kept in memory only, those of one patrol, for a short while;
nothing is written. Neither the place, the patrol nor a picture's id is ever logged.

The pause after requests that were not answered is that of the obstacle photos and the
maps (``PhotoCollector``); nothing else of theirs is touched here.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import time
from dataclasses import dataclass

from .const import (
    PATROL_PHOTO_HELD_BYTES,
    PATROL_PHOTO_HELD_MAX,
    PATROL_PHOTO_HELD_SECONDS,
)
from .parsing import PatrolPoint
from .photos import PatrolPhotoError, PhotoAnswer, PhotoCollector
from .source import (
    PhotoMissing,
    PhotoNotSent,
    PhotoRefused,
    PhotosUnsupported,
    PhotoTimeout,
)
from .util import short_id

_LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class PatrolPhotoAnswer(PhotoAnswer):
    """What a tap for the photos of a place gets: their ids, or why there are none."""

    uids: tuple[str, ...] = ()


def patrol_photo_uid(record_id: int, place: int, number: int) -> str:
    """Return our id of a photo; it has the form of an obstacle photo's."""
    name = f"patrol {record_id} {place} {number}"
    return hashlib.sha256(name.encode()).hexdigest()[:20]


class PatrolPhotos:
    """The photos of the patrol that was asked for last, by the number of the place."""

    def __init__(self, duid: str, collector: PhotoCollector) -> None:
        self._collector = collector
        self._short = short_id(duid)
        # The record whose photos are held or were asked for.
        self.record_id: int | None = None
        # Place -> pictures and when they came (``time.monotonic()``), oldest first.
        self._held: dict[int, tuple[tuple[bytes, ...], float]] = {}
        # Why the last request for a place brought nothing.
        self._refused: dict[int, tuple[PatrolPhotoError, str]] = {}

    @property
    def count(self) -> int:
        """How many pictures are in memory."""
        return sum(len(pictures) for pictures, _ in self._held.values())

    def uids(self, record_id: int, place: int) -> tuple[str, ...]:
        """Return the ids of the pictures held of a place; none: ask for them."""
        self.drop_old()
        if record_id != self.record_id or place not in self._held:
            return ()
        pictures, _ = self._held[place]
        return tuple(
            patrol_photo_uid(record_id, place, number)
            for number in range(len(pictures))
        )

    def held(self, uid: str) -> bytes | None:
        """Return a picture by its id, if it is still in memory."""
        self.drop_old()
        if self.record_id is None:
            return None
        return next(
            (
                picture
                for place, (pictures, _) in self._held.items()
                for number, picture in enumerate(pictures)
                if patrol_photo_uid(self.record_id, place, number) == uid
            ),
            None,
        )

    def refused(self, place: int) -> tuple[PatrolPhotoError, str]:
        """Why the last request for a place of this patrol brought nothing."""
        return self._refused.get(place, ("busy", "asked for another patrol"))

    def drop_old(self) -> None:
        """Forget the pictures that are held for too long."""
        now = time.monotonic()
        self._held = {
            place: item
            for place, item in self._held.items()
            if now - item[1] <= PATROL_PHOTO_HELD_SECONDS
        }

    def clear(self) -> None:
        """Forget all pictures: another patrol, a record that is gone, or the stop."""
        self.record_id = None
        self._held.clear()
        self._refused.clear()

    async def async_fetch(self, record_id: int, place: int, point: PatrolPoint) -> None:
        """Ask the robot for the photos of one place; never raises.

        A failure is told once and changes nothing else: it is not asked again by
        itself. Only silence counts towards the pause.
        """
        if record_id != self.record_id:
            self.clear()
            self.record_id = record_id
        collector = self._collector
        collector.last_answered = False
        probe = collector.start_request("patrol photos")
        try:
            pictures = await collector.source.patrol_photos(point)
        except asyncio.CancelledError:
            collector.give_back(probe)
            raise
        except Exception as err:
            self._refused[place] = self._failed(err, probe)
            return
        collector.last_answered = True
        collector.note_answer(proof=True)
        self._hold(place, pictures)

    def _failed(self, err: Exception, probe: bool) -> tuple[PatrolPhotoError, str]:
        """Note a request without a picture; return what the user is told."""
        kind = type(err).__name__
        _LOGGER.debug("Patrol photos of %s failed: %s", self._short, kind)
        collector = self._collector
        if isinstance(err, PhotosUnsupported):
            # Nothing was sent.
            collector.last_answered = True
            collector.give_back(probe)
            return "unavailable", "library has another photo channel"
        if isinstance(err, (PhotoMissing, PhotoNotSent, PhotoRefused)):
            collector.last_answered = True
            # The key may have come over the local connection, and an "ok" without the
            # photos rather says that pictures get lost: no sign that MQTT brings them.
            collector.note_answer(proof=isinstance(err, PhotoMissing))
            if isinstance(err, PhotoMissing):
                return "no_photo", "the robot gave none"
            if isinstance(err, PhotoNotSent):
                return "not_sent", "the robot sent none"
            return "unavailable", "the robot gave no key"
        if isinstance(err, PhotoTimeout):
            collector.note_timeout()
            return "busy", "the robot did not answer"
        collector.note_no_outcome(probe)
        return "busy", f"the request failed: {kind}"

    def _hold(self, place: int, pictures: tuple[bytes, ...]) -> None:
        self.drop_old()
        self._held.pop(place, None)
        self._held[place] = (pictures, time.monotonic())
        while len(self._held) > 1 and (
            self.count > PATROL_PHOTO_HELD_MAX
            or sum(len(p) for item in self._held.values() for p in item[0])
            > PATROL_PHOTO_HELD_BYTES
        ):
            del self._held[next(iter(self._held))]
        _LOGGER.debug(
            "Patrol photos of %s: %d came, %d in memory",
            self._short,
            len(pictures),
            self.count,
        )
