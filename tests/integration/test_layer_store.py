"""The layer files of past cleans of one vacuum on disk: written, read, pruned."""

from __future__ import annotations

import asyncio
import gzip
import logging
import random
import re
import shutil
import threading
from pathlib import Path

import pytest
from homeassistant.core import HomeAssistant

from custom_components.roborock_dashboard import layer_store
from custom_components.roborock_dashboard.const import LAYERS_MAX_BYTES
from custom_components.roborock_dashboard.layer_store import (
    LayerStore,
    async_delete_layers,
)
from custom_components.roborock_dashboard.parsing import cut_layers, split_map_file
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from tests.map_helpers import block, layered_map_file, map_file

VACUUM = vacuum_hash("fake-duid-0001")
FIRST, SECOND, THIRD = 1_700_000_000, 1_700_100_000, 1_700_200_000
MOPPED = bytes([0] * 11 + [4])
LAYERS = cut_layers(layered_map_file(flags=MOPPED))
PREFIX = f"Layers {VACUUM[:6]}: "


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_log(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=layer_store.__name__)


def _folder(tmp_path: Path, vacuum: str = VACUUM) -> Path:
    return tmp_path / "roborock_dashboard" / "layers" / vacuum


def _names(tmp_path: Path) -> set[str]:
    folder = _folder(tmp_path)
    return {path.name for path in folder.iterdir()} if folder.is_dir() else set()


def _name(record_id: int) -> str:
    return f"{record_id}.v1.map.gz"


async def _loaded(hass: HomeAssistant) -> LayerStore:
    store = LayerStore(hass, VACUUM)
    await store.async_load()
    return store


async def test_written_layers_are_read_back(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)

    assert store.readable
    assert await store.async_write(FIRST, LAYERS)

    assert store.has(FIRST)
    assert not store.has(SECOND)
    assert store.count == 1
    assert _names(tmp_path) == {_name(FIRST)}
    assert await store.async_read(FIRST) == split_map_file(LAYERS)
    assert gzip.decompress((_folder(tmp_path) / _name(FIRST)).read_bytes()) == LAYERS
    # A new store over the same folder finds it.
    again = await _loaded(hass)
    assert again.has(FIRST)
    assert await again.async_read(FIRST) == split_map_file(LAYERS)


async def test_a_file_is_never_overwritten(hass: HomeAssistant, tmp_path: Path) -> None:
    store = await _loaded(hass)
    await store.async_write(FIRST, LAYERS)
    before = (_folder(tmp_path) / _name(FIRST)).read_bytes()

    assert not await store.async_write(FIRST, b"")

    assert (_folder(tmp_path) / _name(FIRST)).read_bytes() == before


async def test_no_data_is_a_file_read_as_none(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)

    assert await store.async_write(FIRST, b"")

    assert store.has(FIRST)
    assert gzip.decompress((_folder(tmp_path) / _name(FIRST)).read_bytes()) == b""
    assert await store.async_read(FIRST) is None
    assert await store.async_read(SECOND) is None


async def test_too_large_a_file_is_kept_as_no_data(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    # Made-up bytes that do not compress.
    noise = random.Random(7).randbytes(LAYERS_MAX_BYTES + 1000)
    layers = cut_layers(map_file(block(3, noise)))

    assert await store.async_write(FIRST, layers)

    assert store.has(FIRST)
    assert gzip.decompress((_folder(tmp_path) / _name(FIRST)).read_bytes()) == b""
    assert await store.async_read(FIRST) is None
    assert re.search(rf"{PREFIX}too large \(\d+ bytes\), kept as no data", caplog.text)
    assert f"{PREFIX}record kept, 20 bytes, no data" in caplog.text


async def test_what_an_interrupted_write_left_is_deleted_on_load(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    whole = await _loaded(hass)
    await whole.async_write(SECOND, LAYERS)
    folder = _folder(tmp_path)
    # A temporary file, and a file of this version cut off by a power loss.
    (folder / f"{_name(FIRST)}.tmp").write_bytes(gzip.compress(LAYERS))
    (folder / _name(THIRD)).write_bytes(gzip.compress(LAYERS)[:30])

    store = await _loaded(hass)

    assert store.readable
    assert not store.has(FIRST)
    assert not store.has(THIRD)
    assert store.has(SECOND)
    assert _names(tmp_path) == {_name(SECOND)}
    assert f"{PREFIX}2 unfinished files deleted" in caplog.text
    # The damaged one can be written again.
    assert await store.async_write(THIRD, LAYERS)


async def test_a_file_that_cannot_be_read_on_load_makes_the_store_unreadable(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    folder = _folder(tmp_path)
    folder.mkdir(parents=True)
    (folder / _name(FIRST)).write_bytes(gzip.compress(LAYERS, mtime=0))
    (folder / _name(SECOND)).write_bytes(b"cut off")
    read_bytes = Path.read_bytes

    def denied(path: Path) -> bytes:
        if path.name == _name(FIRST):
            raise PermissionError("denied")
        return read_bytes(path)

    monkeypatch.setattr(Path, "read_bytes", denied)

    store = await _loaded(hass)

    # Nothing is deleted, the readable file neither, and nothing is written.
    assert not store.readable
    assert store.count == 0
    assert _names(tmp_path) == {_name(FIRST), _name(SECOND)}
    assert f"{PREFIX}folder unreadable: PermissionError" in caplog.text
    assert not await store.async_write(THIRD, LAYERS)


async def test_a_cancelled_caller_still_ends_with_a_whole_file(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    writing, go_on = threading.Event(), threading.Event()
    write = layer_store._write

    def slow(path: Path, content: bytes) -> None:
        writing.set()
        assert go_on.wait(5)
        write(path, content)

    monkeypatch.setattr(layer_store, "_write", slow)
    adding = hass.async_create_task(store.async_write(FIRST, LAYERS))
    assert await hass.async_add_executor_job(writing.wait, 5)
    adding.cancel()
    flushing = hass.async_create_task(store.async_flush())
    await asyncio.sleep(0)
    assert not flushing.done()

    go_on.set()
    await flushing

    assert adding.cancelled()
    assert store.has(FIRST)
    assert _names(tmp_path) == {_name(FIRST)}
    assert await store.async_read(FIRST) == split_map_file(LAYERS)


async def test_prune_keeps_the_kept_and_another_version(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    for record_id in (FIRST, SECOND, THIRD):
        await store.async_write(record_id, LAYERS)
    later = _folder(tmp_path) / f"{FIRST}.v2.map.gz"
    later.write_bytes(b"a later version's")
    store = await _loaded(hass)

    assert await store.async_prune({SECOND}) == 2

    assert _names(tmp_path) == {_name(SECOND), later.name}
    assert store.count == 1
    assert f"{PREFIX}2 of other records pruned, 1 left" in caplog.text
    assert await store.async_prune({SECOND}) == 0


async def test_a_file_that_cannot_be_deleted_stays_counted(
    hass: HomeAssistant,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = await _loaded(hass)
    await store.async_write(FIRST, LAYERS)

    def stuck(self: Path, missing_ok: bool = False) -> None:
        raise PermissionError("denied")

    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", stuck)
        assert await store.async_prune(set()) == 0

    assert store.has(FIRST)
    assert f"{PREFIX}1 files not deleted: PermissionError" in caplog.text


async def test_an_unlistable_folder_writes_and_prunes_nothing(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    folder = _folder(tmp_path)
    folder.parent.mkdir(parents=True)
    # A file where the folder belongs cannot be listed.
    folder.write_bytes(b"not a folder")

    store = await _loaded(hass)

    assert not store.readable
    assert not await store.async_write(FIRST, LAYERS)
    assert await store.async_prune(set()) == 0
    assert store.count == 0
    assert folder.read_bytes() == b"not a folder"
    assert f"{PREFIX}folder unreadable: NotADirectoryError" in caplog.text


async def test_a_write_that_fails_raises(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)

    def fail(path: Path, content: bytes) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(layer_store, "_write", fail)
    with pytest.raises(OSError, match="disk full"):
        await store.async_write(FIRST, LAYERS)

    assert not store.has(FIRST)


async def test_a_record_id_must_be_a_positive_integer(hass: HomeAssistant) -> None:
    store = await _loaded(hass)

    for record_id in (0, -1, True):
        with pytest.raises(ValueError, match="not a record id"):
            await store.async_write(record_id, LAYERS)
        assert not store.has(record_id)


async def test_a_file_unreadable_after_the_load_is_read_as_none(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)
    await store.async_write(FIRST, LAYERS)
    await store.async_write(SECOND, LAYERS)
    (_folder(tmp_path) / _name(FIRST)).unlink()
    (_folder(tmp_path) / _name(SECOND)).write_bytes(b"damaged")

    assert await store.async_read(FIRST) is None
    assert await store.async_read(SECOND) is None


async def test_delete_removes_the_folder(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_write(FIRST, LAYERS)

    await async_delete_layers(hass, VACUUM)
    await async_delete_layers(hass, VACUUM)

    assert not _folder(tmp_path).exists()
    assert f"{PREFIX}deleted" in caplog.text


async def test_delete_refuses_what_is_no_vacuum_hash(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    (tmp_path / "roborock_dashboard" / "layers").mkdir(parents=True)

    await async_delete_layers(hass, "..")

    assert (tmp_path / "roborock_dashboard" / "layers").is_dir()
    assert "Not deleting layers: not a vacuum hash" in caplog.text


async def test_a_delete_that_fails_is_logged_by_its_type(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = await _loaded(hass)
    await store.async_write(FIRST, LAYERS)

    def fail(path: Path) -> None:
        raise PermissionError("denied")

    monkeypatch.setattr(shutil, "rmtree", fail)
    await async_delete_layers(hass, VACUUM)

    assert f"{PREFIX}not deleted: PermissionError" in caplog.text


@pytest.mark.parametrize(
    ("layers", "words"),
    [
        (LAYERS, "grid and path and mopped"),
        (cut_layers(layered_map_file()), "grid and path"),
        (cut_layers(map_file(block(1, b"dock"))), "none of grid, path and mopped"),
        (b"", "no data"),
    ],
)
async def test_the_log_holds_only_fixed_words_and_numbers(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture, layers: bytes, words: str
) -> None:
    store = await _loaded(hass)
    await store.async_write(FIRST, layers)
    await store.async_prune(set())

    lines = [r.getMessage() for r in caplog.records if r.name == layer_store.__name__]
    assert len(lines) == 2
    assert re.fullmatch(
        rf"{PREFIX}record kept, \d+ bytes, {re.escape(words)}", lines[0]
    )
    assert lines[1] == f"{PREFIX}1 of other records pruned, 0 left"
    assert str(FIRST) not in caplog.text
