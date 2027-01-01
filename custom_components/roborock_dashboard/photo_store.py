"""The saved obstacle photos of one vacuum: their files and the index of them.

The pictures lie under ``<config>/roborock_dashboard/photos/<vacuum hash>/`` and
a ``Store`` lists them, with the ids of the last ``PHOTO_MAX_GONE`` deleted ones,
which are not saved again. Which photo is asked from the robot, and when, is not
decided here.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
import shutil
from collections.abc import Awaitable, Callable
from contextlib import suppress
from dataclasses import asdict, dataclass, fields, replace
from pathlib import Path
from typing import Any

from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN, PHOTO_MAX_GONE, PHOTO_MAX_UNSTARRED, PHOTO_STORAGE_VERSION
from .parsing.obstacles import MAX_ACCURACY

_LOGGER = logging.getLogger(__name__)

# Both go into paths, so nothing but these hashes is ever accepted.
_VACUUM = re.compile(r"[0-9a-f]{16}")
_UID = re.compile(r"[0-9a-f]{20}")
_EXTENSIONS = ("jpg", "png")
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_DAY_SECONDS = 86400


def vacuum_hash(duid: str) -> str:
    """Return the name of a vacuum in folders, store keys and URLs."""
    return hashlib.sha256(duid.encode()).hexdigest()[:16]


def is_vacuum_hash(value: Any) -> bool:
    """Whether a value is a ``vacuum_hash``, as anything put into a path must be."""
    return isinstance(value, str) and _VACUUM.fullmatch(value) is not None


class KeptByStarError(Exception):
    """Only its star keeps the photo: without it the next pruning deletes it."""


@dataclass(frozen=True)
class SavedPhoto:
    """One photo of the index."""

    uid: str
    code: int | None
    # When it was first saved, in unix seconds.
    seen: int
    # The extension of its picture.
    extension: str
    starred: bool
    # How sure the robot was of the obstacle type, in whole percent.
    accuracy: int | None = None


def _folder(hass: HomeAssistant, vacuum: str) -> Path:
    return Path(hass.config.path(DOMAIN, "photos", vacuum))


def _store(hass: HomeAssistant, vacuum: str) -> Store[dict[str, Any]]:
    return Store(
        hass, PHOTO_STORAGE_VERSION, f"{DOMAIN}.photos.{vacuum}", atomic_writes=True
    )


def _file_name(uid: str, extension: str) -> str:
    return f"{uid}.{extension}"


def picture_extension(content: bytes) -> str:
    """Return the extension of a picture, by its first bytes."""
    return "png" if content.startswith(_PNG_MAGIC) else "jpg"


def _file_names(folder: Path) -> set[str] | None:
    """Return what the folder holds, ``None`` without one; raise if unlistable."""
    try:
        return {path.name for path in folder.iterdir()}
    except FileNotFoundError:
        return None


def _write(path: Path, content: bytes) -> None:
    """Write a file under a temporary name, so that it is whole or absent."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{path.name}.tmp")
    try:
        temporary.write_bytes(content)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def _unlink(paths: list[Path]) -> dict[Path, str]:
    """Delete these files; return those that stayed, each with its error type."""
    stayed = {}
    for path in paths:
        try:
            path.unlink(missing_ok=True)
        except OSError as err:
            stayed[path] = type(err).__name__
    return stayed


def _remove_folder(folder: Path) -> None:
    with suppress(FileNotFoundError):
        shutil.rmtree(folder)


def _is_uid(value: Any) -> bool:
    return isinstance(value, str) and _UID.fullmatch(value) is not None


def _is_photo(photo: SavedPhoto) -> bool:
    return (
        _is_uid(photo.uid)
        and (photo.code is None or type(photo.code) is int)
        and type(photo.seen) is int
        and photo.extension in _EXTENSIONS
        and type(photo.starred) is bool
        and (
            photo.accuracy is None
            or (type(photo.accuracy) is int and 1 <= photo.accuracy <= MAX_ACCURACY)
        )
    )


def _parse(data: Any) -> tuple[dict[str, SavedPhoto], dict[str, None]]:
    """Return the photos and the deleted ids; raise if anything is not ours.

    Nothing is skipped: an entry left out would be lost with the next save, also
    a starred one.
    """
    items, gone = data["photos"], data["gone"]
    if not isinstance(items, list) or not isinstance(gone, list):
        raise ValueError("not a photo index")
    photos = {}
    for item in items:
        # The first photo saving, never released, wrote no accuracy.
        entry: dict[str, Any] = {"accuracy": None, **item}
        photo = SavedPhoto(**{f.name: entry[f.name] for f in fields(SavedPhoto)})
        if not _is_photo(photo) or photo.uid in photos:
            raise ValueError("not a photo, or one listed twice")
        photos[photo.uid] = photo
    if not all(map(_is_uid, gone)) or photos.keys() & set(gone):
        raise ValueError("not a list of deleted photos")
    return photos, dict.fromkeys(gone)


class PhotoStore:
    """The photos of one vacuum.

    Nothing is written or deleted before ``async_load`` succeeded. Changes run
    one at a time, and each to its end also when its caller is cancelled.
    """

    def __init__(self, hass: HomeAssistant, vacuum: str) -> None:
        """``vacuum`` is the ``vacuum_hash`` of the vacuum."""
        self._hass = hass
        # Enough to tell the vacuums apart in the log.
        self._name = vacuum[:6]
        self._folder = _folder(hass, vacuum)
        self._store = _store(hass, vacuum)
        self._photos: dict[str, SavedPhoto] = {}
        # The ids of the deleted photos, oldest first.
        self._gone: dict[str, None] = {}
        # Listed files that were not there at the load.
        self._missing: set[str] = set()
        self._readable = False
        # Whether there is an index on disk: it comes before the first file.
        self._indexed = False
        # Whether the last write of the index failed, and the reason logged.
        self._unsaved = False
        self._save_error: str | None = None
        # Files to delete that are still there; every prune tries them again.
        self._pending: set[Path] = set()
        # Those of them already logged as not deleted.
        self._reported: set[Path] = set()
        self._lock = asyncio.Lock()
        self._listeners: list[Callable[[], None]] = []

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Call ``listener`` after each change of the photos; return its removal."""
        self._listeners.append(listener)

        def remove() -> None:
            # Harmless when called again.
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    @property
    def hass(self) -> HomeAssistant:
        return self._hass

    @property
    def readable(self) -> bool:
        """Whether the index was read; without it nothing is saved or deleted."""
        return self._readable

    def photos(self) -> list[SavedPhoto]:
        """Return the saved photos, newest first."""
        return sorted(self._photos.values(), key=lambda photo: photo.seen, reverse=True)

    def get(self, uid: str) -> SavedPhoto | None:
        return self._photos.get(uid)

    def knows(self, uid: str) -> bool:
        """Whether this photo is saved now or was deleted before."""
        return uid in self._photos or uid in self._gone

    def path(self, uid: str) -> Path | None:
        """Return the file of a saved photo, never one of another id.

        ``None`` also for a file that was missing at the load.
        """
        if (photo := self._photos.get(uid)) is None:
            return None
        name = _file_name(photo.uid, photo.extension)
        return None if name in self._missing else self._folder / name

    async def async_load(self) -> None:
        """Read the index and bring the folder in line with it.

        An index that cannot be used leaves everything as it is: no index may
        mean that Home Assistant just moved a broken one aside, and no folder
        that it is only elsewhere for now. Otherwise an unstarred photo without
        its file is dropped, and files that no entry lists are deleted,
        but no picture of a starred photo.
        """

        async def load() -> None:
            before = (self._readable, self._photos, self._missing)
            await self._async_load()
            # A reload reads the same again: telling it would make a subscriber
            # answer with the manager that is about to be replaced.
            if (self._readable, self._photos, self._missing) != before:
                self._notify()

        await self._async_change(load)

    async def async_add(
        self,
        uid: str,
        code: int | None,
        content: bytes,
        now: float,
        accuracy: int | None = None,
    ) -> bool:
        """Save the picture of a new photo; return whether it was saved.

        A saved or deleted photo is left as it is, and without a readable index
        nothing is saved. Raises ``OSError`` when it cannot be written, and
        ``ValueError`` for a ``uid`` that ``photo_uid`` did not make: it names
        the file, and the index is only read with such.
        """
        if not _is_uid(uid):
            raise ValueError("not a photo uid")

        async def add() -> bool:
            if not self._readable or self.knows(uid):
                return False
            if not self._indexed and not await self._async_save():
                raise OSError("the photo index cannot be written")
            photo = SavedPhoto(
                uid, code, int(now), picture_extension(content), False, accuracy
            )
            path = self._folder / _file_name(uid, photo.extension)
            await self._hass.async_add_executor_job(_write, path, content)
            self._photos[uid] = photo
            # A file of this name that was to be deleted is this picture now.
            self._pending.discard(path)
            self._reported.discard(path)
            await self._async_save()
            self._notify()
            return True

        return await self._async_change(add)

    async def async_set_starred(
        self,
        uid: str,
        starred: bool,
        *,
        unless_due: Callable[[], tuple[float, int]] | None = None,
    ) -> bool:
        """Star or unstar a photo; ``False`` without such a photo.

        Raises ``OSError``, and changes nothing, when the index cannot be
        written: a photo shown as starred must not be pruned after a restart.
        With ``unless_due`` (gives ``now`` and ``days`` of ``async_prune``) a star
        that alone keeps the photo stays: ``KeptByStarError``. It is asked and judged
        in the change's own turn, so that neither another change nor the wait for
        that turn comes between.
        """

        async def star() -> bool:
            if not self._readable or (photo := self._photos.get(uid)) is None:
                return False
            if photo.starred == starred:
                return True
            if (
                not starred
                and unless_due is not None
                and photo in self._due(*unless_due(), without_star=uid)
            ):
                raise KeptByStarError
            self._photos[uid] = replace(photo, starred=starred)
            if not await self._async_save():
                self._photos[uid] = photo
                # While stopping, the store still holds the change for its
                # last write; give it the old state instead.
                await self._async_save()
                # A client that subscribed during the write was told the star.
                self._notify()
                raise OSError("the photo index cannot be written")
            _LOGGER.debug(
                "Obstacle photo index %s: a photo %s",
                self._name,
                "starred" if starred else "unstarred",
            )
            self._notify()
            return True

        return await self._async_change(star)

    async def async_delete(self, uid: str) -> bool:
        """Delete a photo for good; ``False`` without such a photo.

        The file goes once the index no longer lists the photo. Raises
        ``OSError``, and changes nothing, when the index cannot be written: a
        deleted photo must not come back after a restart.
        """

        async def delete() -> bool:
            if not self._readable or uid not in self._photos:
                return False
            photos, gone = dict(self._photos), dict(self._gone)
            path = self.path(uid)
            self._forget(uid)
            if not await self._async_save():
                self._photos, self._gone = photos, gone
                # As for a star: the last write must get the old state, and a
                # client that subscribed during the write hears the photo back.
                await self._async_save()
                self._notify()
                raise OSError("the photo index cannot be written")
            if path is not None:
                self._pending |= await self._async_delete_files([path])
            _LOGGER.debug("Obstacle photo index %s: a photo deleted", self._name)
            self._notify()
            return True

        return await self._async_change(delete)

    async def async_prune(self, now: float, days: int) -> int:
        """Delete the unstarred photos that are too old or too many.

        Return how many expired. The index is written before the files are
        deleted, so that none of them is asked from the robot again. First it
        tries again what failed before: a write of the index, and the deletion
        of files.
        """

        async def prune() -> int:
            written = not self._unsaved or await self._async_save()
            if written and self._pending:
                self._pending = await self._async_delete_files(list(self._pending))
            expired = self._due(now, days)
            if not expired:
                return 0
            paths = [
                path for photo in expired if (path := self.path(photo.uid)) is not None
            ]
            for photo in expired:
                self._forget(photo.uid)
            if await self._async_save():
                self._pending |= await self._async_delete_files(paths)
            else:
                self._pending.update(paths)
            self._notify()
            return len(expired)

        return await self._async_change(prune)

    def _due(
        self, now: float, days: int, *, without_star: str | None = None
    ) -> list[SavedPhoto]:
        """The photos a pruning would delete, as if ``without_star`` had no star."""
        oldest = now - days * _DAY_SECONDS
        unstarred = [
            photo
            for photo in self.photos()
            if not photo.starred or photo.uid == without_star
        ]
        return [
            photo
            for position, photo in enumerate(unstarred)
            if position >= PHOTO_MAX_UNSTARRED or photo.seen < oldest
        ]

    async def async_flush(self) -> None:
        """Wait for the changes under way and repeat a write that failed."""

        async def flush() -> None:
            if self._unsaved:
                await self._async_save()

        await self._async_change(flush)

    async def _async_change[T](self, change: Callable[[], Awaitable[T]]) -> T:
        """Run a change on its own and to its end.

        A cancelled caller must not leave a picture that the index does not list.
        """

        async def locked() -> T:
            async with self._lock:
                return await change()

        task = self._hass.async_create_task(locked(), f"{DOMAIN} photos {self._name}")
        return await asyncio.shield(task)

    async def _async_load(self) -> None:
        self._photos, self._gone, self._missing = {}, {}, set()
        self._readable = self._indexed = self._unsaved = False
        # The index read here may list those files again; the tidy below finds
        # the ones it does not.
        self._save_error, self._pending, self._reported = None, set(), set()
        try:
            data = await self._store.async_load()
            names = await self._hass.async_add_executor_job(_file_names, self._folder)
            parsed = None if data is None else _parse(data)
        except Exception as err:
            self._log_unreadable(type(err).__name__)
            return
        if parsed is None:
            if names:
                self._log_unreadable("no index but files")
                return
        else:
            if parsed[0] and names is None:
                self._log_unreadable("index but no folder")
                return
            self._photos, self._gone = parsed
            self._indexed = True
        self._readable = True
        await self._async_tidy(names or set())

    async def _async_tidy(self, names: set[str]) -> None:
        """Bring the index and the folder, which holds ``names``, in line."""
        dropped = [
            uid
            for uid, photo in self._photos.items()
            if not photo.starred and _file_name(uid, photo.extension) not in names
        ]
        for uid in dropped:
            self._forget(uid)
        listed = {
            _file_name(uid, photo.extension) for uid, photo in self._photos.items()
        }
        self._missing = listed - names
        if self._missing:
            _LOGGER.debug(
                "Obstacle photo index %s: %d files of saved photos are missing",
                self._name,
                len(self._missing),
            )
        if dropped:
            _LOGGER.debug(
                "Obstacle photo index %s: %d entries without a file dropped",
                self._name,
                len(dropped),
            )
            # Nothing is deleted before the index on disk says the same.
            if not await self._async_save():
                return
        # Left by a delete or a write that failed or was interrupted. A starred
        # photo keeps every picture of it, also one the index does not name.
        starred = tuple(
            f"{uid}." for uid, photo in self._photos.items() if photo.starred
        )
        if unlisted := {
            name
            for name in names - listed
            if name.endswith(".tmp") or not name.startswith(starred)
        }:
            _LOGGER.debug(
                "Obstacle photo index %s: deleting %d unlisted files",
                self._name,
                len(unlisted),
            )
            self._pending = await self._async_delete_files(
                [self._folder / name for name in unlisted]
            )

    def _notify(self) -> None:
        for listener in list(self._listeners):
            try:
                listener()
            except Exception as err:
                # The change is made; a listener cannot undo it.
                _LOGGER.debug(
                    "Obstacle photo index %s: a listener failed: %s",
                    self._name,
                    type(err).__name__,
                )

    def _log_unreadable(self, reason: str) -> None:
        _LOGGER.debug("Obstacle photo index %s unreadable: %s", self._name, reason)

    def _forget(self, uid: str) -> None:
        """Take a photo out of the index and remember that it was deleted."""
        del self._photos[uid]
        self._gone[uid] = None
        while len(self._gone) > PHOTO_MAX_GONE:
            del self._gone[next(iter(self._gone))]

    async def _async_delete_files(self, paths: list[Path]) -> set[Path]:
        """Delete these files; return those that stayed."""
        stayed = await self._hass.async_add_executor_job(_unlink, paths)
        # Not again for files already reported.
        if stayed.keys() - self._reported:
            _LOGGER.debug(
                "Obstacle photo index %s: %d files not deleted: %s",
                self._name,
                len(stayed),
                next(iter(stayed.values())),
            )
        self._reported = (self._reported - set(paths)) | stayed.keys()
        return set(stayed)

    async def _async_save(self) -> bool:
        """Write the index; return whether it is on disk now.

        ``Store.async_save`` raises for a failed write, but while Home Assistant
        stops it writes later, so the index is read back.
        """
        data = {
            "photos": [asdict(photo) for photo in self._photos.values()],
            "gone": list(self._gone),
        }
        reason = "Home Assistant is stopping"
        written = False
        try:
            await self._store.async_save(data)
            if self._hass.state is not CoreState.stopping:
                written = await self._store.async_load() == data
                reason = "the write failed"
        except Exception as err:
            reason = type(err).__name__
        self._unsaved = not written
        if written:
            self._indexed = True
            self._save_error = None
        elif reason != self._save_error:
            # Every prune tries again; the same failure is logged once.
            self._save_error = reason
            _LOGGER.debug("Obstacle photo index %s not written: %s", self._name, reason)
        return written


async def async_delete_photos(hass: HomeAssistant, vacuum: str) -> None:
    """Delete all photos of a vacuum, the starred ones too, and their index."""
    if not is_vacuum_hash(vacuum):
        _LOGGER.debug("Not deleting obstacle photos: not a vacuum hash")
        return
    try:
        await hass.async_add_executor_job(_remove_folder, _folder(hass, vacuum))
    except OSError as err:
        # The index stays with the files, so that they can still be handled.
        _LOGGER.debug(
            "Obstacle photos %s not deleted: %s", vacuum[:6], type(err).__name__
        )
        return
    await _store(hass, vacuum).async_remove()
    _LOGGER.debug("Deleted the obstacle photos %s", vacuum[:6])
