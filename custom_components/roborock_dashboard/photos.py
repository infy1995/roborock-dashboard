"""Which obstacle photo is asked from the robot next, and keeping the answers.

The collector sends nothing by itself: the manager runs its jobs in its request
slot, one at a time, after live reads and the history. Which files are kept is
``photo_store.py``'s matter.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

from homeassistant.util.hass_dict import HassKey

from .const import (
    DOMAIN,
    PHOTO_CAPTURE_CHECK_SECONDS,
    PHOTO_MAX_ATTEMPTS,
    PHOTO_MAX_TIMEOUTS,
    PHOTO_TURN_SECONDS,
)
from .parsing import ObstaclePhotoRef
from .photo_store import PhotoSize, PhotoStore, photo_uid, vacuum_hash
from .source import CleanDataSource, PhotoTimeout
from .util import short_id

_LOGGER = logging.getLogger(__name__)

type PhotoJobKind = Literal["enabled", "small", "large"]
# ``"enabled"`` asks whether the robot takes photos and has no photo.
type PhotoJob = tuple[PhotoJobKind, ObstaclePhotoRef | None]


@dataclass
class PhotoRun:
    """What the photo requests of this Home Assistant run showed, for all vacuums.

    Kept in ``hass.data``, so that a reload does not reset it.
    """

    # Timeouts since the last photo saved, of any vacuum.
    timeouts: int = 0
    # A large photo timed out: no large photo is asked again.
    large_stopped: bool = False
    # Failed small pictures: vacuum hash -> photo uid -> attempts.
    attempts: dict[str, dict[str, int]] = field(default_factory=dict)
    # The one photo job in flight, of any vacuum: the library restarts the
    # account's cloud session after three timeouts in a row, whichever vacuum's
    # and core's too, so photo requests alone never reach three.
    holder: object | None = None
    # The vacuum of the last job, and the vacuums refused since, with when.
    last: str | None = None
    waiting: dict[str, float] = field(default_factory=dict)

    @property
    def stopped(self) -> bool:
        """Whether no photo request is sent any more."""
        return self.timeouts >= PHOTO_MAX_TIMEOUTS

    def claim(self, vacuum: str, now: float) -> object | None:
        """Take the one photo job of the run for a vacuum, if it is free.

        The vacuum of the last job lets one that was refused within
        ``PHOTO_TURN_SECONDS`` go first. Returns the token to release.
        """
        others = any(
            other != vacuum and now - since <= PHOTO_TURN_SECONDS
            for other, since in self.waiting.items()
        )
        if self.holder is not None or (self.last == vacuum and others):
            self.waiting[vacuum] = now
            return None
        self.waiting.pop(vacuum, None)
        self.holder = token = object()
        self.last = vacuum
        return token

    def release(self, token: object) -> None:
        """Free the photo job taken with this token; another one does nothing."""
        if self.holder is token:
            self.holder = None


PHOTO_RUN: HassKey[PhotoRun] = HassKey(f"{DOMAIN}_photo_run")


def unix_now() -> float:
    """Return the time a photo is saved and expired by, in unix seconds."""
    return time.time()


async def async_expire_photos(
    store: PhotoStore, now: float, days: int, name: str
) -> None:
    """Delete the photos that are too old or too many; never raises.

    ``name`` stands for the vacuum in the log.
    """
    try:
        deleted = await store.async_prune(now, days)
    except Exception as err:
        _LOGGER.debug("Obstacle photos of %s not expired: %s", name, type(err).__name__)
        return
    if deleted:
        _LOGGER.debug("Obstacle photos of %s: %d expired and deleted", name, deleted)


class PhotoCollector:
    """Saves the obstacle photos of the current map of one vacuum.

    One photo request per job: whether the robot takes photos at all (asked
    again after ``PHOTO_CAPTURE_CHECK_SECONDS``), the small picture of a photo
    not saved or deleted yet, else the large one of a saved photo. Neither the
    robot's photo id nor our uid is ever logged.
    """

    def __init__(
        self,
        duid: str,
        source: CleanDataSource,
        store: PhotoStore,
        save: Callable[[], bool],
        days: Callable[[], int],
    ) -> None:
        self.source = source
        self.store = store
        self.vacuum = vacuum_hash(duid)
        self._short = short_id(duid)
        self._save = save
        self._days = days
        self._run = store.hass.data.setdefault(PHOTO_RUN, PhotoRun())
        self._attempts = self._run.attempts.setdefault(self.vacuum, {})
        # The robot's answer whether it takes photos (``None``: unknown), and
        # when it was asked (``time.monotonic()``).
        self._enabled: bool | None = None
        self._asked: float | None = None
        # What was last logged: the state, the capture answer, a map error.
        self._status: str | None = None
        self._capture: str | None = None
        self._map_error: str | None = None
        # Whether the last claim was refused (logged once per wait).
        self._refused = False

    def next_job(self) -> PhotoJob | None:
        """Return the job to run now, if any; sends nothing."""
        if not self._save():
            self._note_status("off")
            return None
        if not self.store.readable:
            self._note_status("store unreadable")
            return None
        if not self.source.supports_photos:
            self._note_status("not supported")
            return None
        self._note_status("on")
        if self._run.stopped or (wanted := self._wanted()) is None:
            return None
        if (
            self._asked is None
            or time.monotonic() - self._asked > PHOTO_CAPTURE_CHECK_SECONDS
        ):
            return "enabled", None
        return wanted if self._enabled else None

    def claim(self) -> object | None:
        """Take the one photo job of the run for this vacuum, if it is free.

        Whoever takes it releases it with ``release`` however the job ends.
        """
        token = self._run.claim(self.vacuum, time.monotonic())
        if (token is None) != self._refused:
            self._refused = token is None
            if self._refused:
                _LOGGER.debug(
                    "Obstacle photos of %s wait for the request of another vacuum",
                    self._short,
                )
        return token

    def release(self, token: object) -> None:
        self._run.release(token)

    async def async_run(self, job: PhotoJob) -> None:
        """Send the one request of a job and keep its answer; never raises.

        A cancelled job counts nothing and stores nothing, unless the store had
        begun to write: that write goes on.
        """
        kind, ref = job
        if ref is None:
            await self._async_check_capture()
        elif kind == "small":
            await self._async_small(ref)
        else:
            await self._async_large(ref)

    async def async_expire(self, now: float) -> None:
        """Delete the photos that are too old or too many; never raises."""
        await async_expire_photos(self.store, now, self._days(), self._short)

    def _wanted(self) -> PhotoJob | None:
        """Return the photo to ask for, if the robot took one that is wanted."""
        try:
            refs = self.source.obstacle_photos()
        except Exception as err:
            error = type(err).__name__
            if error != self._map_error:
                self._map_error = error
                _LOGGER.debug(
                    "Obstacle photos of %s unreadable: %s", self._short, error
                )
            return None
        self._map_error = None
        for ref in refs:
            uid = photo_uid(ref.photo_id)
            if (
                not self.store.knows(uid)
                and self._attempts.get(uid, 0) < PHOTO_MAX_ATTEMPTS
            ):
                return "small", ref
        if self._run.large_stopped:
            return None
        for ref in refs:
            saved = self.store.get(photo_uid(ref.photo_id))
            if saved is not None and saved.large is None:
                return "large", ref
        return None

    async def _async_check_capture(self) -> None:
        try:
            enabled = await self.source.photos_enabled()
        except Exception as err:
            self._asked, self._enabled = time.monotonic(), None
            self._note_capture(type(err).__name__)
            if isinstance(err, PhotoTimeout):
                self._note_timeout()
            return
        self._asked, self._enabled = time.monotonic(), enabled
        self._note_capture("on" if enabled else "off")

    async def _async_small(self, ref: ObstaclePhotoRef) -> None:
        uid = photo_uid(ref.photo_id)
        try:
            content = await self.source.photo(ref.photo_id)
            await self.store.async_add(uid, ref.code, content, unix_now())
        except Exception as err:
            self._failed("small", ref, err)
            attempts = self._attempts[uid] = self._attempts.get(uid, 0) + 1
            if attempts >= PHOTO_MAX_ATTEMPTS:
                _LOGGER.debug(
                    "Obstacle photo of %s given up: code %s", self._short, ref.code
                )
            return
        self._saved("small", ref)

    async def _async_large(self, ref: ObstaclePhotoRef) -> None:
        """Keep the large picture, or that there is none: one try per photo."""
        content: bytes | None
        try:
            content = await self.source.large_photo(ref.photo_id)
        except PhotoTimeout as err:
            # Kept as not tried: the timeout says nothing about the photo.
            self._failed("large", ref, err)
            self._run.large_stopped = True
            _LOGGER.debug(
                "Obstacle photos of %s: no more large photos until Home Assistant "
                "restarts",
                self._short,
            )
            return
        except Exception as err:
            self._failed("large", ref, err)
            content = None
        uid = photo_uid(ref.photo_id)
        try:
            await self.store.async_set_large(uid, content)
        except Exception as err:
            # Not written: there is none then, or it would be asked every time.
            self._failed("large", ref, err)
            await self.store.async_set_large(uid, None)
            return
        if content is not None:
            self._saved("large", ref)

    def _saved(self, size: PhotoSize, ref: ObstaclePhotoRef) -> None:
        self._run.timeouts = 0
        _LOGGER.debug(
            "Obstacle photo of %s saved: %s, code %s", self._short, size, ref.code
        )

    def _failed(self, size: PhotoSize, ref: ObstaclePhotoRef, err: Exception) -> None:
        _LOGGER.debug(
            "Obstacle photo of %s failed: %s, code %s, %s",
            self._short,
            size,
            ref.code,
            type(err).__name__,
        )
        if isinstance(err, PhotoTimeout):
            self._note_timeout()

    def _note_timeout(self) -> None:
        self._run.timeouts += 1
        if self._run.timeouts == PHOTO_MAX_TIMEOUTS:
            _LOGGER.debug(
                "Obstacle photos of %s: no more requests until Home Assistant restarts",
                self._short,
            )

    def _note_status(self, status: str) -> None:
        if status != self._status:
            self._status = status
            _LOGGER.debug("Obstacle photos of %s: %s", self._short, status)

    def _note_capture(self, answer: str) -> None:
        if answer != self._capture:
            self._capture = answer
            _LOGGER.debug("Obstacle photo capture of %s: %s", self._short, answer)
