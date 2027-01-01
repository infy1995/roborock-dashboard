"""The kept maps of the past cleans of one vacuum: their files and the index.

The pictures lie under ``<config>/roborock_dashboard/maps/<vacuum hash>/`` as
``<record id>.png``, and a ``Store`` lists them with the obstacles of each map. Beside
the picture of a patrol with photos, ``<record id>.photos.json`` has their places: what
the robot is asked for them by, without its names of the photos. The index knows nothing
of that file, and a map without it is as good as one with it.
A record id is the begin time of its clean. Which map is read from the robot, and
when, is not decided here, and nothing here ever asks the robot.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN, PAST_MAP_MAX_BYTES, PAST_MAP_STORAGE_VERSION
from .parsing import MAX_PATROL_POINTS, MAX_POINT_PHOTOS, PatrolPoint
from .parsing.obstacles import MAX_ACCURACY, MapObstacles
from .photo_store import (
    _PNG_MAGIC,
    _file_names,
    _is_uid,
    _remove_folder,
    _unlink,
    _write,
    is_vacuum_hash,
)

_LOGGER = logging.getLogger(__name__)

_ITEM_KEYS = {"key", "id", "code", "accuracy", "x", "y"}


@dataclass(frozen=True)
class StoredMap:
    """One kept map of the index."""

    record_id: int
    # The obstacles as plain JSON, each with our photo uid at most: never the
    # robot's own photo id. ``None`` where they could not be placed.
    obstacles: dict[str, Any] | None
    # When it was kept, in unix seconds.
    saved: int
    # The places with photos of a patrol, from the file beside its picture.
    points: tuple[PatrolPoint, ...] = field(default=(), repr=False)


def _folder(hass: HomeAssistant, vacuum: str) -> Path:
    return Path(hass.config.path(DOMAIN, "maps", vacuum))


def _store(hass: HomeAssistant, vacuum: str) -> Store[dict[str, Any]]:
    return Store(
        hass,
        PAST_MAP_STORAGE_VERSION,
        f"{DOMAIN}.maps.{vacuum}",
        atomic_writes=True,
    )


def _file_name(record_id: int) -> str:
    return f"{record_id}.png"


def _points_name(record_id: int) -> str:
    return f"{record_id}.photos.json"


def _points_text(points: tuple[PatrolPoint, ...]) -> bytes:
    return json.dumps([[p.task_id, p.x, p.y, p.photos] for p in points]).encode()


def _parse_points(text: bytes) -> tuple[PatrolPoint, ...]:
    """Return the places of a file; raise ``ValueError`` if anything is not ours."""
    items = json.loads(text)
    if not isinstance(items, list) or not 0 < len(items) <= MAX_PATROL_POINTS:
        raise ValueError("not a list of places")
    for item in items:
        if (
            not isinstance(item, list)
            or len(item) != 4  # noqa: PLR2004 - the fields of a place
            or not all(type(value) is int and value >= 0 for value in item)
            or not 0 < item[3] <= MAX_POINT_PHOTOS
        ):
            raise ValueError("not a place")
    return tuple(PatrolPoint(*item) for item in items)


def _read_points(
    folder: Path, record_ids: list[int]
) -> tuple[dict[int, tuple[PatrolPoint, ...]], set[str]]:
    """Return the places of these records, and the kinds of errors of the others."""
    found, errors = {}, set()
    for record_id in record_ids:
        try:
            found[record_id] = _parse_points(
                (folder / _points_name(record_id)).read_bytes()
            )
        except (OSError, ValueError, RecursionError) as err:
            errors.add(type(err).__name__)
    return found, errors


def _is_record_id(value: Any) -> bool:
    # ``type`` rather than ``isinstance``: a boolean is no id, and the id names
    # the file.
    return type(value) is int and value > 0


def _number(value: Any) -> bool:
    return type(value) in (int, float)


def _obstacles_dict(found: MapObstacles | None) -> dict[str, Any] | None:
    """Return the obstacles as plain JSON, without the robot's photo ids."""
    if found is None:
        return None
    return {
        "width": found.width,
        "height": found.height,
        "items": [
            {
                "key": item.key,
                "id": item.uid,
                "code": item.code,
                "accuracy": item.accuracy,
                "x": item.x,
                "y": item.y,
            }
            for item in found.obstacles
        ],
    }


def _is_item(item: Any) -> bool:
    return (
        isinstance(item, dict)
        and item.keys() == _ITEM_KEYS
        and isinstance(item["key"], str)
        and (item["id"] is None or _is_uid(item["id"]))
        and (item["code"] is None or type(item["code"]) is int)
        and (
            item["accuracy"] is None
            or (type(item["accuracy"]) is int and 1 <= item["accuracy"] <= MAX_ACCURACY)
        )
        and _number(item["x"])
        and _number(item["y"])
    )


def _is_obstacles(value: Any) -> bool:
    if value is None:
        return True
    return (
        isinstance(value, dict)
        and value.keys() == {"width", "height", "items"}
        and type(value["width"]) is int
        and type(value["height"]) is int
        and isinstance(value["items"], list)
        and all(map(_is_item, value["items"]))
    )


def _parse(data: Any) -> dict[int, StoredMap]:
    """Return the maps of an index; raise if anything is not ours.

    Nothing is skipped: an entry left out would be lost with the next save.
    """
    items = data["maps"]
    if not isinstance(items, list):
        raise ValueError("not a map index")
    maps = {}
    for item in items:
        if item.keys() != {"id", "saved", "obstacles"}:
            raise ValueError("not a map")
        stored = StoredMap(item["id"], item["obstacles"], item["saved"])
        if (
            not _is_record_id(stored.record_id)
            or type(stored.saved) is not int
            or not _is_obstacles(stored.obstacles)
            or stored.record_id in maps
        ):
            raise ValueError("not a map, or one listed twice")
        maps[stored.record_id] = stored
    return maps


class PastMapStore:
    """The kept maps of one vacuum.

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
        self._maps: dict[int, StoredMap] = {}
        # The maps with a file of a patrol's places beside them, readable or not.
        self._with_points: set[int] = set()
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
        self._reported: set[Path] = set()
        self._lock = asyncio.Lock()
        self._listeners: list[Callable[[], None]] = []

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Call ``listener`` after each change of the maps; return its removal."""
        self._listeners.append(listener)

        def remove() -> None:
            # Harmless when called again.
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    @property
    def readable(self) -> bool:
        """Whether the index was read; without it nothing is saved or deleted."""
        return self._readable

    @property
    def count(self) -> int:
        """How many maps the index lists."""
        return len(self._maps)

    def get(self, record_id: int) -> StoredMap | None:
        """Return the kept map of a record, ``None`` also for a missing file."""
        if self.path(record_id) is None:
            return None
        return self._maps[record_id]

    def path(self, record_id: int) -> Path | None:
        """Return the picture of a kept map, never one of another id."""
        if not _is_record_id(record_id) or record_id not in self._maps:
            return None
        name = _file_name(record_id)
        return None if name in self._missing else self._folder / name

    async def async_load(self) -> None:
        """Read the index and bring the folder in line with it.

        An index that cannot be used leaves everything as it is: no index may
        mean that Home Assistant just moved a broken one aside, and no folder
        that it is only elsewhere for now. Otherwise an entry without its file is
        dropped, and files that no entry lists are deleted.
        """

        async def load() -> None:
            before = (self._readable, self._maps, self._missing)
            await self._async_load()
            # A reload reads the same again: telling it would make a subscriber
            # answer with the manager that is about to be replaced.
            if (self._readable, self._maps, self._missing) != before:
                self._notify()

        await self._async_change(load)

    async def async_add(
        self,
        record_id: int,
        png: bytes,
        obstacles: MapObstacles | None,
        now: float,
        points: tuple[PatrolPoint, ...] = (),
    ) -> bool:
        """Keep the map of a record; return whether it was kept.

        A kept map is left as it is, and without a readable index nothing is
        kept. Not kept either: a picture that is no PNG or larger than
        ``PAST_MAP_MAX_BYTES``. Raises ``OSError`` when it cannot be written, and
        ``ValueError`` for a ``record_id`` that is no positive integer: it names
        the file.

        ``points``: a patrol's places with photos. When they cannot be written the
        map is kept without them.
        """
        if not _is_record_id(record_id):
            raise ValueError("not a record id")

        async def add() -> bool:
            if not self._readable or record_id in self._maps:
                return False
            if not png.startswith(_PNG_MAGIC) or len(png) > PAST_MAP_MAX_BYTES:
                _LOGGER.debug(
                    "Past map index %s: a map of %d bytes refused, not a PNG or "
                    "too large",
                    self._name,
                    len(png),
                )
                return False
            if not self._indexed and not await self._async_save():
                raise OSError("the past map index cannot be written")
            stored = StoredMap(record_id, _obstacles_dict(obstacles), int(now))
            path = self._folder / _file_name(record_id)
            await self._hass.async_add_executor_job(_write, path, png)
            if points and await self._async_write_points(record_id, points):
                stored = replace(stored, points=points)
            self._maps[record_id] = stored
            # A file of this name that was to be deleted is this picture now.
            self._pending.discard(path)
            self._reported.discard(path)
            await self._async_save()
            _LOGGER.debug(
                "Past map index %s: a map kept, %d now", self._name, len(self._maps)
            )
            self._notify()
            return True

        return await self._async_change(add)

    async def async_prune(self, keep: set[int]) -> int:
        """Delete the maps of the records not in ``keep``; return how many.

        The index is written before the files are deleted. First it tries again
        what failed before: a write of the index, and the deletion of files.
        """

        async def prune() -> int:
            if not self._readable:
                return 0
            written = not self._unsaved or await self._async_save()
            if written and self._pending:
                self._pending = await self._async_delete_files(list(self._pending))
            expired = [record_id for record_id in self._maps if record_id not in keep]
            if not expired:
                return 0
            paths = [path for record_id in expired if (path := self.path(record_id))]
            paths += [
                self._folder / _points_name(record_id)
                for record_id in expired
                if record_id in self._with_points
            ]
            self._with_points.difference_update(expired)
            for record_id in expired:
                del self._maps[record_id]
            if await self._async_save():
                self._pending |= await self._async_delete_files(paths)
            else:
                self._pending.update(paths)
            _LOGGER.debug(
                "Past map index %s: %d maps of records no longer kept pruned, %d left",
                self._name,
                len(expired),
                len(self._maps),
            )
            self._notify()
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

        task = self._hass.async_create_task(
            locked(), f"{DOMAIN} past maps {self._name}"
        )
        return await asyncio.shield(task)

    async def _async_load(self) -> None:
        self._maps, self._missing = {}, set()
        self._readable = self._indexed = self._unsaved = False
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
            if parsed and names is None:
                self._log_unreadable("index but no folder")
                return
            self._maps = parsed
            self._indexed = True
        self._readable = True
        await self._async_tidy(names or set())

    async def _async_tidy(self, names: set[str]) -> None:
        """Bring the index and the folder, which holds ``names``, in line."""
        await self._async_load_points(names)
        dropped = [
            record_id for record_id in self._maps if _file_name(record_id) not in names
        ]
        for record_id in dropped:
            del self._maps[record_id]
        self._with_points.difference_update(dropped)
        if dropped:
            _LOGGER.debug(
                "Past map index %s: %d entries without a file dropped",
                self._name,
                len(dropped),
            )
            # Nothing is deleted before the index on disk says the same.
            if not await self._async_save():
                return
        listed = {_file_name(record_id) for record_id in self._maps}
        listed |= {_points_name(record_id) for record_id in self._with_points}
        # Left by a delete or a write that failed or was interrupted.
        if unlisted := names - listed:
            _LOGGER.debug(
                "Past map index %s: deleting %d unlisted files",
                self._name,
                len(unlisted),
            )
            self._pending = await self._async_delete_files(
                [self._folder / name for name in unlisted]
            )

    async def _async_load_points(self, names: set[str]) -> None:
        """Read the places with photos of the kept maps that have a file with them."""
        having = [r for r in self._maps if _points_name(r) in names]
        self._with_points = set(having)
        if not having:
            return
        found, errors = await self._hass.async_add_executor_job(
            _read_points, self._folder, having
        )
        for record_id, points in found.items():
            self._maps[record_id] = replace(self._maps[record_id], points=points)
        if errors:
            _LOGGER.debug(
                "Past map index %s: the places with photos of %d maps not read: %s",
                self._name,
                len(having) - len(found),
                ", ".join(sorted(errors)),
            )

    async def _async_write_points(
        self, record_id: int, points: tuple[PatrolPoint, ...]
    ) -> bool:
        """Write the places with photos beside a picture; return whether it worked."""
        path = self._folder / _points_name(record_id)
        try:
            await self._hass.async_add_executor_job(_write, path, _points_text(points))
        except OSError as err:
            _LOGGER.debug(
                "Past map index %s: the places with photos not written: %s",
                self._name,
                type(err).__name__,
            )
            return False
        self._with_points.add(record_id)
        self._pending.discard(path)
        self._reported.discard(path)
        return True

    def _notify(self) -> None:
        for listener in list(self._listeners):
            try:
                listener()
            except Exception as err:
                # The change is made; a listener cannot undo it.
                _LOGGER.debug(
                    "Past map index %s: a listener failed: %s",
                    self._name,
                    type(err).__name__,
                )

    def _log_unreadable(self, reason: str) -> None:
        _LOGGER.debug("Past map index %s unreadable: %s", self._name, reason)

    async def _async_delete_files(self, paths: list[Path]) -> set[Path]:
        """Delete these files; return those that stayed."""
        stayed = await self._hass.async_add_executor_job(_unlink, paths)
        # Not again for files already reported.
        if stayed.keys() - self._reported:
            _LOGGER.debug(
                "Past map index %s: %d files not deleted: %s",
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
            "maps": [
                {
                    "id": stored.record_id,
                    "saved": stored.saved,
                    "obstacles": stored.obstacles,
                }
                for stored in self._maps.values()
            ]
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
            _LOGGER.debug("Past map index %s not written: %s", self._name, reason)
        return written


async def async_delete_past_maps(hass: HomeAssistant, vacuum: str) -> None:
    """Delete all kept maps of a vacuum and their index."""
    if not is_vacuum_hash(vacuum):
        _LOGGER.debug("Not deleting past maps: not a vacuum hash")
        return
    try:
        await hass.async_add_executor_job(_remove_folder, _folder(hass, vacuum))
    except OSError as err:
        # The index stays with the files, so that they can still be handled.
        _LOGGER.debug("Past maps %s not deleted: %s", vacuum[:6], type(err).__name__)
        return
    await _store(hass, vacuum).async_remove()
    _LOGGER.debug("Deleted the past maps %s", vacuum[:6])
