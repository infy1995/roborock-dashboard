"""The layers kept of the past cleans of one vacuum: one file per clean.

The files lie under ``<config>/roborock_dashboard/layers/<vacuum hash>/`` as
``<record id>.v<LAYERS_VERSION>.map.gz``: the layer file of a clean's map
(``parsing.map_layers``), gzip, with no index. A file of no bytes inside the
gzip says that the robot's answer was read and held none of the layers. Files
of another version are left alone. Which clean is read from the robot, and
when, is not decided here, and nothing here ever asks the robot.

The route, the mopped places and the grid are part of the owner's home: nothing of them
is ever logged, only sizes, counts and which layers a file holds.
"""

from __future__ import annotations

import asyncio
import gzip
import logging
import re
import zlib
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant

from .const import DOMAIN, LAYERS_MAX_BYTES
from .parsing.map_blocks import BlockType
from .parsing.map_file import MAX_MAP_BYTES, MapFile
from .parsing.map_layers import LAYERS_VERSION, has_mopped, read_layers
from .photo_store import _remove_folder, _unlink, _write, is_vacuum_hash

_LOGGER = logging.getLogger(__name__)

_SUFFIX = f".v{LAYERS_VERSION}.map.gz"
_NAME = re.compile(rf"([1-9][0-9]*){re.escape(_SUFFIX)}")
# Left by a write that was interrupted (``photo_store._write``).
_TEMPORARY = ".tmp"


def _folder(hass: HomeAssistant, vacuum: str) -> Path:
    return Path(hass.config.path(DOMAIN, "layers", vacuum))


def _file_name(record_id: int) -> str:
    return f"{record_id}{_SUFFIX}"


def _is_record_id(value: Any) -> bool:
    # ``type`` rather than ``isinstance``: a boolean is no id, and the id names
    # the file.
    return type(value) is int and value > 0


def _compress(content: bytes) -> bytes:
    # ``mtime=0``: the same layers give the same file.
    return gzip.compress(content, mtime=0)


# The file of a clean whose answer held none of the layers.
_NO_DATA = _compress(b"")


def _unpack(content: bytes) -> bytes | None:
    """Return what a whole gzip file holds, ``None`` for a damaged or a large one."""
    decompressor = zlib.decompressobj(16 + zlib.MAX_WBITS)
    try:
        data = decompressor.decompress(content, MAX_MAP_BYTES + 1)
    except zlib.error:
        return None
    if not decompressor.eof or decompressor.unused_data or len(data) > MAX_MAP_BYTES:
        return None
    return data


def _describe(layers: bytes) -> str:
    """Return which of grid, path and mopped places a layer file holds, as words."""
    found = read_layers(layers)
    if found is None:
        return "no data"
    words = [
        word
        for word, there in (
            ("grid", found.find(BlockType.GRID) is not None),
            ("path", found.find(BlockType.PATH) is not None),
            ("mopped", has_mopped(found)),
        )
        if there
    ]
    return " and ".join(words) if words else "none of grid, path and mopped"


def _pack(layers: bytes) -> tuple[bytes, str]:
    """Return the file of a layer file's bytes and the words of what it holds."""
    return _compress(layers), _describe(layers)


def _scan(folder: Path) -> tuple[set[int], int]:
    """Return the records with a whole file, and how many files were deleted.

    Deleted: what an interrupted write left (``*.tmp``) and a file of this
    version that is not a whole gzip file (a write cut off by a power loss).
    No folder is no file. Raises ``OSError`` when the folder cannot be listed
    or a file of it cannot be read (then nothing is deleted: a file that could
    not be read is no sign of a cut-off write).
    """
    try:
        paths = list(folder.iterdir())
    except FileNotFoundError:
        return set(), 0
    found: set[int] = set()
    damaged: list[Path] = []
    for path in paths:
        if path.name.endswith(_TEMPORARY):
            damaged.append(path)
            continue
        match = _NAME.fullmatch(path.name)
        if match is None:
            continue
        if _unpack(path.read_bytes()) is not None:
            found.add(int(match.group(1)))
        else:
            damaged.append(path)
    stayed = _unlink(damaged)
    return found, len(damaged) - len(stayed)


def _unpack_file(path: Path) -> bytes | None:
    try:
        return _unpack(path.read_bytes())
    except OSError:
        return None


def _read(path: Path) -> MapFile | None:
    data = _unpack_file(path)
    return None if data is None else read_layers(data)


class LayerStore:
    """The layer files of one vacuum.

    Nothing is written or deleted before ``async_load`` listed the folder.
    Changes run one at a time, and each to its end also when its caller is
    cancelled. A file is never overwritten.
    """

    def __init__(self, hass: HomeAssistant, vacuum: str) -> None:
        """``vacuum`` is the ``vacuum_hash`` of the vacuum."""
        self._hass = hass
        # Enough to tell the vacuums apart in the log.
        self._name = vacuum[:6]
        self._folder = _folder(hass, vacuum)
        self._records: set[int] = set()
        self._readable = False
        self._lock = asyncio.Lock()

    @property
    def readable(self) -> bool:
        """Whether the folder was listed; without it nothing is written or deleted."""
        return self._readable

    @property
    def count(self) -> int:
        """How many records have a file."""
        return len(self._records)

    def has(self, record_id: int) -> bool:
        """Whether a record has a file, also one without data."""
        return _is_record_id(record_id) and record_id in self._records

    async def async_load(self) -> None:
        """List the folder, deleting what interrupted writes left."""

        async def load() -> None:
            self._records, self._readable = set(), False
            try:
                found, deleted = await self._hass.async_add_executor_job(
                    _scan, self._folder
                )
            except OSError as err:
                _LOGGER.debug(
                    "Layers %s: folder unreadable: %s", self._name, type(err).__name__
                )
                return
            if deleted:
                _LOGGER.debug(
                    "Layers %s: %d unfinished files deleted", self._name, deleted
                )
            self._records, self._readable = found, True

        await self._async_change(load)

    async def async_write(self, record_id: int, layers: bytes) -> bool:
        """Keep the layer file of a record; return whether it was written.

        ``b""`` keeps a file without data. A file larger than
        ``LAYERS_MAX_BYTES`` after compression is kept as one without data. Not
        written: without a readable folder, or for a record that has a file.
        Raises ``OSError`` when it cannot be written, and ``ValueError`` for a
        ``record_id`` that is no positive integer: it names the file.
        """
        if not _is_record_id(record_id):
            raise ValueError("not a record id")

        async def write() -> bool:
            if not self._readable or record_id in self._records:
                return False
            content, words = await self._hass.async_add_executor_job(_pack, layers)
            if len(content) > LAYERS_MAX_BYTES:
                _LOGGER.debug(
                    "Layers %s: too large (%d bytes), kept as no data",
                    self._name,
                    len(content),
                )
                content, words = _NO_DATA, "no data"
            path = self._folder / _file_name(record_id)
            await self._hass.async_add_executor_job(_write, path, content)
            self._records.add(record_id)
            _LOGGER.debug(
                "Layers %s: record kept, %d bytes, %s", self._name, len(content), words
            )
            return True

        return await self._async_change(write)

    async def async_read(self, record_id: int) -> MapFile | None:
        """Return the layers of a record; ``None`` without them or unreadable."""
        if not self.has(record_id):
            return None
        return await self._hass.async_add_executor_job(
            _read, self._folder / _file_name(record_id)
        )

    async def async_read_bytes(self, record_id: int) -> bytes | None:
        """Return the layer file of a record that has one, ``b""`` without data.

        ``None`` for one that cannot be read, or a record without a file.
        """
        if not self.has(record_id):
            return None
        return await self._hass.async_add_executor_job(
            _unpack_file, self._folder / _file_name(record_id)
        )

    async def async_prune(self, keep: set[int]) -> int:
        """Delete the files of the records not in ``keep``; return how many."""

        async def prune() -> int:
            if not self._readable:
                return 0
            expired = sorted(self._records - keep)
            if not expired:
                return 0
            paths = {
                self._folder / _file_name(record_id): record_id for record_id in expired
            }
            stayed = await self._hass.async_add_executor_job(_unlink, list(paths))
            deleted = [
                record_id for path, record_id in paths.items() if path not in stayed
            ]
            self._records.difference_update(deleted)
            if stayed:
                _LOGGER.debug(
                    "Layers %s: %d files not deleted: %s",
                    self._name,
                    len(stayed),
                    next(iter(stayed.values())),
                )
            _LOGGER.debug(
                "Layers %s: %d of other records pruned, %d left",
                self._name,
                len(deleted),
                len(self._records),
            )
            return len(deleted)

        return await self._async_change(prune)

    async def async_flush(self) -> None:
        """Wait for the changes under way, also those of a cancelled caller."""

        async def flush() -> None:
            return None

        await self._async_change(flush)

    async def _async_change[T](self, change: Callable[[], Awaitable[T]]) -> T:
        """Run a change on its own and to its end, also for a cancelled caller."""

        async def locked() -> T:
            async with self._lock:
                return await change()

        task = self._hass.async_create_task(locked(), f"{DOMAIN} layers {self._name}")
        return await asyncio.shield(task)


async def async_delete_layers(hass: HomeAssistant, vacuum: str) -> None:
    """Delete all layer files of a vacuum."""
    if not is_vacuum_hash(vacuum):
        _LOGGER.debug("Not deleting layers: not a vacuum hash")
        return
    try:
        await hass.async_add_executor_job(_remove_folder, _folder(hass, vacuum))
    except OSError as err:
        _LOGGER.debug("Layers %s: not deleted: %s", vacuum[:6], type(err).__name__)
        return
    _LOGGER.debug("Layers %s: deleted", vacuum[:6])
