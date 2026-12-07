"""The saved obstacle photos of one vacuum: their files and the index of them.

The pictures lie under ``<config>/roborock_dashboard/photos/<vacuum hash>/`` and
a ``Store`` lists them, with the ids of the deleted ones, which are never saved
again. Which photo is asked from the robot, and when, is not decided here.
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
from typing import Any, Literal

from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN, PHOTO_MAX_GONE, PHOTO_MAX_UNSTARRED, PHOTO_STORAGE_VERSION

_LOGGER = logging.getLogger(__name__)

# Both go into paths, so nothing but these hashes is ever accepted.
_VACUUM = re.compile(r"[0-9a-f]{16}")
_UID = re.compile(r"[0-9a-f]{20}")
_EXTENSIONS = ("jpg", "png")
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_DAY_SECONDS = 86400

type PhotoSize = Literal["small", "large"]


def vacuum_hash(duid: str) -> str:
    """Return the name of a vacuum in folders, store keys and URLs."""
    return hashlib.sha256(duid.encode()).hexdigest()[:16]


def is_vacuum_hash(value: Any) -> bool:
    """Whether a value is a ``vacuum_hash``, as anything put into a path must be."""
    return isinstance(value, str) and _VACUUM.fullmatch(value) is not None


def photo_uid(photo_id: str) -> str:
    """Return our id of a photo; the robot's own id is never kept."""
    return hashlib.sha256(photo_id.encode()).hexdigest()[:20]


@dataclass(frozen=True)
class SavedPhoto:
    """One photo of the index."""

    uid: str
    code: int | None
    # When it was first saved, in unix seconds.
    seen: int
    # The extension of the small picture.
    small: str
    # That of the large one; ``None``: not tried yet, ``False``: tried, none.
    large: str | Literal[False] | None
    starred: bool


def _folder(hass: HomeAssistant, vacuum: str) -> Path:
    return Path(hass.config.path(DOMAIN, "photos", vacuum))


def _store(hass: HomeAssistant, vacuum: str) -> Store[dict[str, Any]]:
    return Store(
        hass, PHOTO_STORAGE_VERSION, f"{DOMAIN}.photos.{vacuum}", atomic_writes=True
    )


def _file_name(uid: str, size: PhotoSize, extension: str) -> str:
    return f"{uid}-{size}.{extension}"


def _extension(content: bytes) -> str:
    return "png" if content.startswith(_PNG_MAGIC) else "jpg"


def _file_names(folder: Path) -> set[str] | None:
    """Return what the folder holds, ``None`` without one; raise if unlistable."""
    try:
        return {path.name for path in folder.iterdir()}
    except FileNotFoundError:
        return None


def _listed(photo: SavedPhoto) -> list[str]:
    """Return the names of the files an entry of the index lists."""
    names = [_file_name(photo.uid, "small", photo.small)]
    if photo.large:
        names.append(_file_name(photo.uid, "large", photo.large))
    return names


def _write(path: Path, content: bytes) -> None:
    """Write a file under a temporary name, so that it is whole or absent."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{path.name}.tmp")
    try:
        temporary.write_bytes(content)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def _unlink(paths: list[Path]) -> list[str]:
    """Delete these files; return the error type of each that stayed."""
    errors = []
    for path in paths:
        try:
            path.unlink(missing_ok=True)
        except OSError as err:
            errors.append(type(err).__name__)
    return errors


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
        and photo.small in _EXTENSIONS
        and (photo.large is None or photo.large is False or photo.large in _EXTENSIONS)
        and type(photo.starred) is bool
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
        photo = SavedPhoto(**{f.name: item[f.name] for f in fields(SavedPhoto)})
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
        # Whether the last write of the index failed.
        self._unsaved = False
        self._lock = asyncio.Lock()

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

    def path(self, uid: str, size: PhotoSize) -> Path | None:
        """Return the file of a saved photo, never one of another id.

        ``None`` also for a file that was missing at the load.
        """
        if (photo := self._photos.get(uid)) is None:
            return None
        extension = photo.small if size == "small" else photo.large
        if not extension:
            return None
        name = _file_name(photo.uid, size, extension)
        return None if name in self._missing else self._folder / name

    async def async_load(self) -> None:
        """Read the index and bring the folder in line with it.

        An index that cannot be used leaves everything as it is: no index may
        mean that Home Assistant just moved a broken one aside, and no folder
        that it is only elsewhere for now. Otherwise an unstarred photo without
        its small file is dropped, and files that no entry lists are deleted,
        but no picture of a starred photo.
        """
        await self._async_change(self._async_load)

    async def async_add(
        self, uid: str, code: int | None, content: bytes, now: float
    ) -> None:
        """Save the small picture of a new photo.

        A saved or deleted photo is left as it is. Raises ``OSError`` when it
        cannot be written, and ``ValueError`` for a ``uid`` that ``photo_uid``
        did not make: it names the file, and the index is only read with such.
        """
        if not _is_uid(uid):
            raise ValueError("not a photo uid")

        async def add() -> None:
            if not self._readable or self.knows(uid):
                return
            if not self._indexed and not await self._async_save():
                raise OSError("the photo index cannot be written")
            extension = _extension(content)
            await self._async_write(uid, "small", extension, content)
            self._photos[uid] = SavedPhoto(uid, code, int(now), extension, None, False)
            await self._async_save()

        await self._async_change(add)

    async def async_set_large(self, uid: str, content: bytes | None) -> None:
        """Save the large picture of a saved photo, or that there is none.

        Only the first answer counts. Raises ``OSError`` when the picture cannot
        be written.
        """

        async def set_large() -> None:
            photo = self._photos.get(uid)
            if photo is None or photo.large is not None:
                return
            large: str | Literal[False] = False
            if content is not None:
                large = _extension(content)
                await self._async_write(uid, "large", large, content)
            self._photos[uid] = replace(photo, large=large)
            await self._async_save()

        await self._async_change(set_large)

    async def async_prune(self, now: float, days: int) -> int:
        """Delete the unstarred photos that are too old or too many.

        Return how many were deleted. The index is written before the files are
        deleted, so that none of them is ever asked from the robot again.
        """

        async def prune() -> int:
            oldest = now - days * _DAY_SECONDS
            unstarred = [photo for photo in self.photos() if not photo.starred]
            expired = [
                photo
                for position, photo in enumerate(unstarred)
                if position >= PHOTO_MAX_UNSTARRED or photo.seen < oldest
            ]
            if not expired:
                return 0
            paths = [
                path
                for photo in expired
                for path in (
                    self.path(photo.uid, "small"),
                    self.path(photo.uid, "large"),
                )
                if path is not None
            ]
            for photo in expired:
                self._forget(photo.uid)
            if await self._async_save():
                await self._async_delete_files(paths)
            return len(expired)

        return await self._async_change(prune)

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
            if not photo.starred and _file_name(uid, "small", photo.small) not in names
        ]
        for uid in dropped:
            self._forget(uid)
        listed = {name for photo in self._photos.values() for name in _listed(photo)}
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
            f"{uid}-{size}."
            for uid, photo in self._photos.items()
            if photo.starred
            for size in ("small", "large")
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
            await self._async_delete_files([self._folder / name for name in unlisted])

    def _log_unreadable(self, reason: str) -> None:
        _LOGGER.debug("Obstacle photo index %s unreadable: %s", self._name, reason)

    def _forget(self, uid: str) -> None:
        """Take a photo out of the index and remember that it was deleted."""
        del self._photos[uid]
        self._gone[uid] = None
        while len(self._gone) > PHOTO_MAX_GONE:
            del self._gone[next(iter(self._gone))]

    async def _async_write(
        self, uid: str, size: PhotoSize, extension: str, content: bytes
    ) -> None:
        path = self._folder / _file_name(uid, size, extension)
        await self._hass.async_add_executor_job(_write, path, content)

    async def _async_delete_files(self, paths: list[Path]) -> None:
        if errors := await self._hass.async_add_executor_job(_unlink, paths):
            _LOGGER.debug(
                "Obstacle photo index %s: %d files not deleted: %s",
                self._name,
                len(errors),
                errors[0],
            )

    async def _async_save(self) -> bool:
        """Write the index; return whether it is on disk now.

        ``Store.async_save`` only logs a failed write, and while Home Assistant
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
        else:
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
