"""Which obstacle photo is asked from the robot next, and keeping the answers.

The collector sends nothing by itself: the manager runs its jobs in its request
slot, one at a time, after live reads and before the history. Which files are
kept is ``photo_store.py``'s matter.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

from homeassistant.util.hass_dict import HassKey

from .const import (
    DOMAIN,
    PHOTO_CAPTURE_CHECK_SECONDS,
    PHOTO_HELD_MAX,
    PHOTO_HELD_SECONDS,
    PHOTO_MAX_ATTEMPTS,
    PHOTO_TURN_SECONDS,
)
from .parsing import ObstaclePhotoRef, photo_uid
from .photo_store import PhotoStore, vacuum_hash
from .request_pause import RequestPause, retry_delay
from .source import (
    CleanDataSource,
    PhotoMissing,
    PhotoRefused,
    PhotosUnsupported,
    PhotoTimeout,
)
from .util import short_id

_LOGGER = logging.getLogger(__name__)

# Why a tap on an obstacle of the map gets no picture.
type PhotoError = Literal["not_found", "busy", "no_photo", "unavailable"]
# Of a patrol also: the robot confirmed the request, but no photo came.
type PatrolPhotoError = PhotoError | Literal["not_sent"]


@dataclass(frozen=True)
class PhotoAnswer:
    """What a tap on an obstacle gets: a picture, or why there is none.

    Without an error the picture is served by the photo view under the
    obstacle's uid, from the saved photos or from memory.
    """

    error: PatrolPhotoError | None = None
    # Why, for the log and the websocket's error message; never an id.
    reason: str | None = field(default=None, compare=False)


type PhotoJobKind = Literal["enabled", "photo"]
# ``"enabled"`` asks whether the robot takes photos and has no photo.
type PhotoJob = tuple[PhotoJobKind, ObstaclePhotoRef | None]


@dataclass
class LayerRun:
    """What the layers of one vacuum's past cleans showed in this run.

    Kept with ``PhotoRun``, so that a reload does not reset it.
    """

    # Whether layers are neither written nor read back again until a restart:
    # a write failed.
    stopped: bool = False
    # Whether the back-reads stopped until a restart: the robot does not know
    # the command or there is no map channel. Layers of past maps are still
    # written.
    reads_stopped: bool = False
    # Back-reads without an answer, by record: how many and when the record may
    # be asked again (``time.monotonic()``).
    retries: dict[int, tuple[int, float]] = field(default_factory=dict)
    # Back-reads that timed out, by record: how many, and the vacuum's signs that
    # MQTT works at the last one.
    timeouts: dict[int, tuple[int, int]] = field(default_factory=dict)


@dataclass
class PhotoRun:
    """What the photo requests of this Home Assistant run showed, for all vacuums.

    Kept in ``hass.data``, so that a reload does not reset it.
    """

    # The library's photo channel is not the one known: no photo is asked.
    unsupported: bool = False
    # Photos the robot answered for with an error or with none: vacuum hash ->
    # photo uid -> attempts.
    attempts: dict[str, dict[str, int]] = field(default_factory=dict)
    # The pause of each vacuum's photo and map requests, by vacuum hash, with
    # what its timeouts showed.
    pauses: dict[str, RequestPause] = field(default_factory=dict)
    # The one photo or map job in flight, of any vacuum: one request at a time
    # on the account's MQTT session.
    holder: object | None = None
    # The refused vacuums, the one that has waited longest first, with when
    # each was last refused.
    waiting: dict[str, float] = field(default_factory=dict)
    # What the map requests learned, by vacuum hash: the records not asked again,
    # and the vacuums whose maps are not asked any more (the robot does not know
    # the command, or has no past maps).
    maps_given_up: dict[str, dict[int, str]] = field(default_factory=dict)
    maps_stopped: set[str] = field(default_factory=set)
    # What the layers of past cleans showed, by vacuum hash.
    layers: dict[str, LayerRun] = field(default_factory=dict)

    def claim(self, vacuum: str, now: float, queue: bool = True) -> object | None:
        """Take the one photo job of the run for a vacuum, if it is free.

        The vacuum that has waited longest goes first, whoever asks; one not
        refused again within ``PHOTO_TURN_SECONDS`` waits no more. Without
        ``queue`` a refused vacuum does not wait for its turn (a tap, which is
        not asked again by itself). Returns the token to release.
        """
        self.waiting = self._still_waiting(now)
        if not self.would_grant(vacuum, now):
            if queue:
                self.waiting[vacuum] = now  # a vacuum that waits keeps its place
            return None
        self.waiting.pop(vacuum, None)
        self.holder = token = object()
        return token

    def would_grant(self, vacuum: str, now: float) -> bool:
        """Whether ``claim`` would give this vacuum the job now; changes nothing."""
        return (
            self.holder is None
            and next(iter(self._still_waiting(now)), vacuum) == vacuum
        )

    def _still_waiting(self, now: float) -> dict[str, float]:
        """The refused vacuums that still wait for their turn."""
        return {
            vacuum: since
            for vacuum, since in self.waiting.items()
            if now - since <= PHOTO_TURN_SECONDS
        }

    def release(self, token: object) -> None:
        """Free the photo job taken with this token; another one does nothing."""
        if self.holder is token:
            self.holder = None


PHOTO_RUN: HassKey[PhotoRun] = HassKey(f"{DOMAIN}_photo_run")

# Core's map not looked at yet.
_UNSEEN = object()
_ONOFF = {True: "on", False: "off"}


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
        expired = await store.async_prune(now, days)
    except Exception as err:
        _LOGGER.debug("Obstacle photos of %s not expired: %s", name, type(err).__name__)
        return
    if expired:
        _LOGGER.debug("Obstacle photos of %s: %d expired", name, expired)


class PhotoCollector:
    """Saves the obstacle photos of the current map of one vacuum.

    One photo request per job: whether the robot takes photos at all (asked
    again after ``PHOTO_CAPTURE_CHECK_SECONDS``), or the picture of a photo not
    saved or deleted yet. Neither the robot's photo id nor our uid is ever
    logged.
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
        self.maps_given_up = self._run.maps_given_up.setdefault(self.vacuum, {})
        self.layer_run = self._run.layers.setdefault(self.vacuum, LayerRun())
        self._pause = self._run.pauses.setdefault(self.vacuum, RequestPause())
        # Whether photos may be asked now: whether the robot takes photos (core's
        # status, or the answer to the question), ``None`` after a question that
        # failed; and when the question was last really asked
        # (``time.monotonic()``). The status never sets ``_asked``.
        self._enabled: bool | None = None
        self._asked: float | None = None
        # The last answer, which a failed question does not forget, and where it
        # came from (``status`` or ``question``). While core's status is known it
        # is the status's; when the status turns unknown, photos follow its last
        # value until the question answers.
        self._answer: bool | None = None
        self._source: str | None = None
        # What core's status said at the last update: on, off, ``None`` when it
        # has no camera status; ``_UNSEEN`` before the first update.
        self._from_status: bool | object | None = _UNSEEN
        # Whether the question is asked only for the Photos tab (logged on change).
        self._for_tab = False
        # What was last logged: the state, the capture answer, a map error.
        self._status: str | None = None
        self._capture: str | None = None
        self._map_error: str | None = None
        # Whether the last claim was refused (logged once per wait).
        self._refused = False
        self._listeners: list[Callable[[], None]] = []
        # Pictures asked by a tap and not saved: uid -> picture and when it came
        # (``time.monotonic()``), oldest first. Old ones go at the next use.
        self._held: dict[str, tuple[bytes, float]] = {}
        # The photos whose last request got no answer, and why (for a tap's
        # answer), and whether a photo of the map waits to be asked again.
        self._unanswered: dict[str, str] = {}
        self._waiting = False
        # Whether the request in flight is the probe of a pause.
        self._probe = False
        # Whether the robot answered the last job or tap that ran: with a
        # picture, without one, with an error or to the capture question.
        self.last_answered = False
        # Core's map response last seen, compared by identity: a new map from
        # the robot. Not seen yet at the start and after a reload: the first
        # value seen is no change.
        self._core_map: object = _UNSEEN

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Call ``listener`` when ``capture_off`` or ``supported`` changes."""
        self._listeners.append(listener)

        def remove() -> None:
            # Harmless when called again.
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    @property
    def capture_off(self) -> bool:
        """Whether the robot's last answer was that it takes no photos.

        A setting of the Roborock app, read from core's status or asked; false
        until it is known.
        """
        return self._answer is False

    @property
    def capture_source(self) -> str | None:
        """Where ``capture_off`` comes from: ``status``, ``question``, or ``None``."""
        return self._source

    @property
    def camera_status(self) -> int | None:
        """The raw camera status of core's status trait, if it has one."""
        return self.source.camera_status() if self.source.supports_photos else None

    @property
    def supported(self) -> bool:
        """Whether the vacuum has obstacle photos that this run can ask for."""
        return self.source.supports_photos and not self._run.unsupported

    @property
    def pause(self) -> RequestPause:
        """The pause of this vacuum's photo and map requests, kept for the run."""
        return self._pause

    def pause_seconds_left(self) -> int | None:
        """How long the step of a pause still lasts; ``None`` without a pause."""
        left = self._pause.seconds_left(time.monotonic())
        return None if left is None else round(left)

    def may_send(self, user: bool = False) -> bool:
        """Whether a photo or map request may go now: no pause, or its probe.

        ``user``: for a tap or an opened clean, which may be the probe of a step
        before it ends. The end of a step is logged once.
        """
        now = time.monotonic()
        if self._pause.newly_over(now):
            self._note_resumed("pause over")
        return self._pause.may_send(now, user)

    def pause_blocker(self, user: bool = True) -> str | None:
        """Why a request may not go now because of the pause, if it may not."""
        if self.may_send(user):
            return None
        return "requests paused: the robot did not answer"

    def start_request(self, what: str) -> bool:
        """A photo or map request starts; returns whether it is the probe."""
        probe = self._probe = self._pause.start_request()
        if probe:
            _LOGGER.debug(
                "Photo and map requests of %s: the probe goes: %s", self._short, what
            )
        return probe

    def give_back(self, probe: bool) -> None:
        """A request ended without an outcome (cancelled): its probe may go again."""
        self._pause.give_back(probe)

    def note_answer(self, proof: bool) -> None:
        """The robot answered a request: that ends the row of timeouts.

        ``proof``: the answer came over MQTT (a photo), a sign that it works.
        """
        if proof:
            self._pause.proofs += 1
        if self._pause.note_answer():
            self._note_resumed("answered")

    def note_timeout(self) -> None:
        """A photo or map request timed out: it counts towards the pause."""
        early = self._pause.early_end_due
        if (seconds := self._pause.note_timeout(time.monotonic())) is not None:
            _LOGGER.debug(
                "Photo and map requests of %s paused for %s after %d timeouts",
                self._short,
                _duration(seconds),
                self._pause.row,
            )
            if early:
                self._note_resumed("a new map from the robot")

    def note_no_outcome(self, probe: bool) -> None:
        """A request ended with a failure of ours, neither answered nor timed out.

        A probe that ends so starts its step again at the same level.
        """
        early = self._pause.early_end_due
        seconds = self._pause.note_no_outcome(time.monotonic(), probe)
        if seconds is not None:
            _LOGGER.debug(
                "Photo and map requests of %s paused for %s again: the probe "
                "failed without an answer",
                self._short,
                _duration(seconds),
            )
            if early:
                self._note_resumed("a new map from the robot")

    def observe_core_map(self) -> None:
        """Compare core's map with the last one seen; a new one ends a step once.

        Sends nothing. Its response object is compared by identity, which the
        library keeps while the map's bytes do not change; nothing is copied.
        """
        current = self.source.core_map_response()
        seen, self._core_map = self._core_map, current
        if seen is _UNSEEN or current is seen or current is None:
            return
        if self._pause.note_new_core_map(time.monotonic()):
            self._note_resumed("a new map from the robot")

    def observe_core_status(self) -> None:
        """Read whether the robot takes photos from its camera status; sends nothing.

        Core's, or after a change of the camera the one the robot told (``source``).
        On when bit 10 is set. While it answers, it
        replaces what the question found, the listeners are told of a change, and
        the question is not asked. It never counts for the pause: no request was
        sent, and it is no sign that MQTT works.
        """
        if not self.source.supports_photos:
            return
        value = self.source.capture_from_status()
        seen, self._from_status = self._from_status, value
        if value is None:
            if seen is not None:
                self._note_capture(
                    "core's status has no camera status; the question to the robot "
                    "is the fallback"
                )
            return
        before = self._known()
        self._enabled = self._answer = value
        self._source = "status"
        self._tell(before)
        self._note_capture(f"{_ONOFF[value]} (from the camera status)")

    def _note_resumed(self, why: str) -> None:
        _LOGGER.debug("Photo and map requests of %s resumed: %s", self._short, why)

    @property
    def maps_stopped(self) -> bool:
        """Whether the map requests of this vacuum are stopped for the run."""
        return self.vacuum in self._run.maps_stopped

    def stop_maps(self) -> None:
        """No map of this vacuum is asked again in this run."""
        self._run.maps_stopped.add(self.vacuum)

    def unanswered(self, uid: str) -> str | None:
        """Why the last request of this photo got no answer, if it got none.

        It is asked again later: the robot did not answer, or the request
        failed in Home Assistant or the library.
        """
        return self._unanswered.get(uid)

    def has_saved(self) -> bool:
        """Whether a saved photo has its file."""
        return any(
            self.store.path(photo.uid) is not None for photo in self.store.photos()
        )

    def next_job(self) -> PhotoJob | None:
        """Return the job to run now, if any; sends nothing.

        The capture question is the fallback for a status that has no camera
        status: asked before photos, and also when it alone decides the Photos
        tab (no photo saved and none to fetch), at most every
        ``PHOTO_CAPTURE_CHECK_SECONDS`` since it was last asked. While the status
        answers, nothing is asked and photos follow it. During a pause only when
        its step ended, and then a photo goes as the probe while the last answer
        was yes, without the question first: its answer is no sign that MQTT
        works.
        """
        status = self._state()
        self._note_status(status)
        if status != "on" or not self.may_send():
            return None
        paused = self._pause.paused
        probe_photo = paused and self._answer is True
        wanted = self._wanted(probe=paused)
        # Not while a photo of the map waits to be asked again: it is there.
        status_known = self._status_answers
        for_tab = (
            wanted is None
            and not self._waiting
            and not self.has_saved()
            and not status_known
        )
        if for_tab and not self._for_tab:
            _LOGGER.debug(
                "Obstacle photo capture of %s is asked for the Photos tab: "
                "no photo saved and none to fetch",
                self._short,
            )
        self._for_tab = for_tab
        if wanted is None and not for_tab:
            return None
        if probe_photo and wanted is not None:
            return wanted
        if not status_known and (
            self._asked is None
            or time.monotonic() - self._asked > PHOTO_CAPTURE_CHECK_SECONDS
        ):
            return "enabled", None
        return wanted if self._enabled else None

    def has_job(self) -> bool:
        """Whether a photo of the map could be asked now; sends nothing.

        The capture question counts where it goes before a wanted photo, not
        where it is asked only for the Photos tab. Logs as ``next_job``, on
        change only.
        """
        job = self.next_job()
        return job is not None and not (job[1] is None and self._for_tab)

    def would_grant(self) -> bool:
        """Whether this vacuum could take the run's photo job now."""
        return self._run.would_grant(self.vacuum, time.monotonic())

    def claim(self, queue: bool = True) -> object | None:
        """Take the one photo job of the run for this vacuum, if it is free.

        Whoever takes it releases it with ``release`` however the job ends.
        Without ``queue`` (a tap) a refusal leaves the turns of the vacuums as
        they are.
        """
        if not queue:
            return self._run.claim(self.vacuum, time.monotonic(), queue=False)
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

    @property
    def run_held(self) -> bool:
        """Whether a photo job of any vacuum is in flight in the run."""
        return self._run.holder is not None

    async def async_run(self, job: PhotoJob) -> None:
        """Send the one request of a job and keep its answer; never raises.

        A cancelled job counts nothing and stores nothing, unless the store had
        begun to write: that write goes on. The capture question is never the
        probe of a pause; a photo during a pause is.
        """
        _, ref = job
        self.last_answered = False
        if ref is None:
            await self._async_check_capture()
            return
        probe = self.start_request("obstacle photo")
        try:
            await self._async_photo(ref)
        except asyncio.CancelledError:
            self.give_back(probe)
            raise
        if self._run.unsupported:
            self.give_back(probe)  # nothing was sent

    async def async_expire(self, now: float) -> None:
        """Delete the photos that are too old or too many; never raises."""
        await async_expire_photos(self.store, now, self._days(), self._short)

    def find(self, uid: str) -> ObstaclePhotoRef | None:
        """Return the photo of the current map with this uid; sends nothing.

        Raises if the map cannot be read.
        """
        return next(
            (
                ref
                for ref in self.source.obstacle_photos()
                if photo_uid(ref.photo_id) == uid
            ),
            None,
        )

    def given_up(self, uid: str) -> bool:
        """Whether this photo is not asked again in the run, not even for a tap.

        The robot answered that it has none, or with an error too often. One
        that timed out is not given up: it is asked again later, and a tap asks
        for it at once.
        """
        return self._attempts.get(uid, 0) >= PHOTO_MAX_ATTEMPTS

    def tap_blocker(self) -> str | None:
        """Why no photo may be asked for a tap, if anything.

        Saving off, the store and the capture question do not matter: the map
        says the robot took the photo.
        """
        if not self.source.supports_photos:
            return "robot has no obstacle photos"
        if self._run.unsupported:
            return "library has another photo channel"
        return None

    def held(self, uid: str) -> bytes | None:
        """Return the picture a tap left in memory, if it is not too old."""
        self._drop_old()
        item = self._held.get(uid)
        return None if item is None else item[0]

    def clear_held(self) -> None:
        """Forget the pictures in memory (at the stop)."""
        self._held.clear()

    def _hold(self, uid: str, content: bytes, why: str) -> None:
        _LOGGER.debug("Obstacle photo of %s held in memory: %s", self._short, why)
        self._drop_old()
        self._held.pop(uid, None)
        self._held[uid] = (content, time.monotonic())
        while len(self._held) > PHOTO_HELD_MAX:
            del self._held[next(iter(self._held))]

    def _drop_old(self) -> None:
        now = time.monotonic()
        self._held = {
            uid: item
            for uid, item in self._held.items()
            if now - item[1] <= PHOTO_HELD_SECONDS
        }

    async def async_tap(self, ref: ObstaclePhotoRef) -> None:
        """Ask the robot for the photo of a tapped obstacle; never raises.

        Saved as any photo with saving on, else held in memory for a short
        while; nothing is written with saving off. Failures count as in a job.
        A picture that came ends the row of timeouts, saved or not. During a
        pause it is the probe.
        """
        uid = photo_uid(ref.photo_id)
        self.last_answered = False
        probe = self.start_request("obstacle photo tap")
        try:
            content = await self.source.photo(ref.photo_id)
            if not content:
                raise PhotoMissing("an empty picture")
        except asyncio.CancelledError:
            self.give_back(probe)
            raise
        except Exception as err:
            self._count_failure(ref, uid, err)
            if self._run.unsupported:
                self.give_back(probe)  # nothing was sent
            return
        self._came(uid)
        if not self._save():
            why = "saving off"
        elif not self.store.readable:
            why = "index unreadable"
        else:
            try:
                saved = await self.store.async_add(
                    uid, ref.code, content, unix_now(), ref.accuracy
                )
            except Exception as err:
                why = type(err).__name__
            else:
                if saved:
                    self._note_saved(ref)
                    return
                # Deleted before, or saved without its file.
                why = "known before"
        self._hold(uid, content, why)

    def _state(self) -> str:
        """Whether photos are saved for this vacuum, as logged."""
        if not self._save():
            return "off"
        if not self.store.readable:
            return "store unreadable"
        if not self.source.supports_photos:
            return "not supported"
        if self._run.unsupported:
            return "library has another photo channel"
        return "on"

    def _wanted(self, probe: bool = False) -> PhotoJob | None:
        """Return the photo to ask for, if the robot took one that is wanted.

        Not saved or deleted, not given up, and not waiting to be asked again
        after a timeout, unless it is for the probe of a pause, which tests the
        connection. Photos not asked yet go first. A photo no longer on the
        current map loses its timeouts.
        """
        self._waiting = False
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
        now = time.monotonic()
        retries = self._pause.photo_retries
        on_map: set[str] = set()
        wanted: list[tuple[tuple[int, int], ObstaclePhotoRef]] = []
        for ref in refs:
            on_map.add(uid := photo_uid(ref.photo_id))
            if self.store.knows(uid) or self.given_up(uid):
                continue
            timeouts, due = retries.get(uid, (0, now))
            if probe or now >= due:
                wanted.append(((timeouts, self._attempts.get(uid, 0)), ref))
            else:
                self._waiting = True
        for uid in set(retries) - on_map:
            del retries[uid]
        if not wanted:
            return None
        # The one that failed least; ``min`` keeps the map's order among equals.
        return "photo", min(wanted, key=lambda item: item[0])[1]

    async def _async_check_capture(self) -> None:
        try:
            enabled = await self.source.photos_enabled()
        except Exception as err:
            self._asked = time.monotonic()
            # Core's status may have answered while the question was out: it wins.
            if self._status_answers:
                if isinstance(err, PhotoTimeout):
                    self.note_timeout()
                return
            # No photo until it answers again; its last answer stands.
            self._enabled = None
            self._note_capture(type(err).__name__)
            if isinstance(err, PhotoTimeout):
                # Both of its paths failed, the local one and MQTT.
                self.note_timeout()
            return
        # The question is the fallback, for a status with no camera status. Asked
        # only for the tab, it is asked while no photo is saved and none is
        # to be fetched, so no picture comes to break the row: its answer does,
        # outside a pause. It goes over the local connection first, so it is no
        # sign that MQTT works: it ends no pause, and asked before a photo it
        # breaks nothing, so that photos that keep timing out still pause.
        if self._for_tab and not self._pause.paused:
            self.note_answer(proof=False)
        self.last_answered = True
        self._asked = time.monotonic()
        if self._status_answers:
            return
        known = self._known()
        self._enabled = self._answer = enabled
        self._source = "question"
        self._tell(known)
        self._note_capture(f"{_ONOFF[enabled]} (asked)")

    @property
    def _status_answers(self) -> bool:
        """Whether core's status says whether the robot takes photos."""
        return self._from_status is not None and self._from_status is not _UNSEEN

    def _known(self) -> tuple[bool, bool]:
        """What the listeners are told of."""
        return self.capture_off, self.supported

    def _tell(self, before: tuple[bool, bool]) -> None:
        """Tell the listeners if what they are told of changed since ``before``."""
        if self._known() == before:
            return
        for listener in list(self._listeners):
            try:
                listener()
            except Exception as err:
                _LOGGER.debug(
                    "Obstacle photo capture of %s: a listener failed: %s",
                    self._short,
                    type(err).__name__,
                )

    async def _async_photo(self, ref: ObstaclePhotoRef) -> None:
        uid = photo_uid(ref.photo_id)
        try:
            content = await self.source.photo(ref.photo_id)
        except Exception as err:
            self._count_failure(ref, uid, err)
            return
        # The picture came, which ends the row of timeouts, saved or not: a
        # picture held in memory is given to a tap that waits for it.
        self._came(uid)
        try:
            saved = await self.store.async_add(
                uid, ref.code, content, unix_now(), ref.accuracy
            )
        except Exception as err:
            # The robot answered: a write that fails counts an attempt.
            self._failed(ref, err)
            self._count_attempt(ref, uid)
            # A tap may wait for this very photo: the picture came.
            self._hold(uid, content, type(err).__name__)
            return
        if not saved:
            _LOGGER.debug(
                "Obstacle photo of %s not saved: already known or no store",
                self._short,
            )
            why = "known before" if self.store.readable else "index unreadable"
            self._hold(uid, content, why)
            return
        self._note_saved(ref)

    def _note_saved(self, ref: ObstaclePhotoRef) -> None:
        _LOGGER.debug(
            "Obstacle photo of %s saved: code %s, accuracy %s",
            self._short,
            ref.code,
            ref.accuracy,
        )

    def _came(self, uid: str) -> None:
        """The picture of a photo came: MQTT works, the row of timeouts ends."""
        self.last_answered = True
        self._unanswered.pop(uid, None)
        self._pause.photo_retries.pop(uid, None)
        self.note_answer(proof=True)

    def _count_failure(self, ref: ObstaclePhotoRef, uid: str, err: Exception) -> None:
        """Count a photo that did not come (or could not be written).

        Only the robot's answer is final: none (an empty answer) gives it up at
        once, an error answer counts an attempt; both break the row of
        timeouts. A photo with no answer is asked again, after the pause's steps
        while it is on the current map: silence (a timeout) counts towards the
        pause; a failure of ours (the library, the connection, a write) counts
        nothing, and a probe that ends so starts its step again.
        """
        self._failed(ref, err)
        self._unanswered.pop(uid, None)
        if isinstance(err, PhotosUnsupported):
            # Nothing was sent, and it says nothing about the photo.
            known = self._known()
            self._run.unsupported = True
            self._tell(known)
            return
        if not isinstance(err, (PhotoMissing, PhotoRefused)):
            timeouts = self._pause.photo_retries.get(uid, (0, 0.0))[0] + 1
            delay = retry_delay(timeouts)
            self._pause.photo_retries[uid] = (timeouts, time.monotonic() + delay)
            _LOGGER.debug(
                "Obstacle photo of %s asked again in %s while it is on the map: "
                "code %s",
                self._short,
                _duration(delay),
                ref.code,
            )
            if isinstance(err, PhotoTimeout):
                self._unanswered[uid] = "the robot did not answer"
                self.note_timeout()
            else:
                self._unanswered[uid] = f"the request failed: {type(err).__name__}"
                self.note_no_outcome(self._probe)
            return
        self._pause.photo_retries.pop(uid, None)
        self.last_answered = True
        if isinstance(err, PhotoMissing):
            self.note_answer(proof=True)  # the robot answered over MQTT
            self._attempts[uid] = PHOTO_MAX_ATTEMPTS
        else:
            # The robot answered (maybe the key, over the local connection).
            self.note_answer(proof=False)
            self._count_attempt(ref, uid)
            return
        _LOGGER.debug("Obstacle photo of %s given up: code %s", self._short, ref.code)

    def _failed(self, ref: ObstaclePhotoRef, err: Exception) -> None:
        _LOGGER.debug(
            "Obstacle photo of %s failed: code %s, %s",
            self._short,
            ref.code,
            type(err).__name__,
        )

    def _count_attempt(self, ref: ObstaclePhotoRef, uid: str) -> None:
        """The robot answered without a photo to keep: one attempt more."""
        attempts = self._attempts[uid] = self._attempts.get(uid, 0) + 1
        if attempts >= PHOTO_MAX_ATTEMPTS:
            _LOGGER.debug(
                "Obstacle photo of %s given up: code %s", self._short, ref.code
            )

    def _note_status(self, status: str) -> None:
        if status != self._status:
            self._status = status
            _LOGGER.debug("Obstacle photos of %s: %s", self._short, status)

    def _note_capture(self, answer: str) -> None:
        if answer != self._capture:
            self._capture = answer
            _LOGGER.debug("Obstacle photo capture of %s: %s", self._short, answer)


def _duration(seconds: float) -> str:
    """A step of the pause as logged, such as ``5 min``."""
    return f"{round(seconds / 60)} min"
