"""The kept maps of past cleans of one vacuum on disk: files, index, pruning."""

from __future__ import annotations

import asyncio
import json
import logging
import shutil
import threading
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers import storage
from homeassistant.util.file import WriteError

from custom_components.roborock_dashboard import past_map_store
from custom_components.roborock_dashboard.const import PAST_MAP_MAX_BYTES
from custom_components.roborock_dashboard.parsing import (
    MapObstacle,
    MapObstacles,
    PatrolPoint,
    photo_uid,
)
from custom_components.roborock_dashboard.past_map_store import (
    PastMapStore,
    StoredMap,
    async_delete_past_maps,
)
from custom_components.roborock_dashboard.photo_store import vacuum_hash

# Taken at import, before the test plugin swaps in its in-memory storage.
REAL_STORE_IO = storage._FileStoreIO

DUID = "fake-duid-0001"
VACUUM = vacuum_hash(DUID)
OTHER = vacuum_hash("fake-duid-0002")
PNG = b"\x89PNG\r\n\x1a\n not a real map"
NOW = 1_800_000_000
FIRST, SECOND, THIRD = 1_700_000_000, 1_700_100_000, 1_700_200_000
RAW_PHOTO_ID = "RAW-PHOTO-ID-OF-THE-ROBOT"
UID = photo_uid(RAW_PHOTO_ID)
UNREADABLE = f"Past map index {VACUUM[:6]} unreadable: "
OBSTACLES = MapObstacles(
    width=100,
    height=200,
    obstacles=(
        MapObstacle(RAW_PHOTO_ID, UID, UID, 49, 86, 0.25, 0.5),
        MapObstacle(None, None, "abcdef", None, None, 0.75, 0.125),
    ),
)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def real_store_files(hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch) -> None:
    """Read and write real store files: broken ones are part of what is tested."""
    monkeypatch.setattr(storage, "_FileStoreIO", REAL_STORE_IO)


@pytest.fixture(autouse=True)
def debug_log(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=past_map_store.__name__)


def _folder(tmp_path: Path, vacuum: str = VACUUM) -> Path:
    return tmp_path / "roborock_dashboard" / "maps" / vacuum


def _index(tmp_path: Path, vacuum: str = VACUUM) -> Path:
    return tmp_path / ".storage" / f"roborock_dashboard.maps.{vacuum}"


def _stored(tmp_path: Path) -> dict[str, Any]:
    return json.loads(_index(tmp_path).read_text())["data"]


def _files(tmp_path: Path, vacuum: str = VACUUM) -> dict[str, bytes]:
    folder = _folder(tmp_path, vacuum)
    if not folder.is_dir():
        return {}
    return {path.name: path.read_bytes() for path in folder.iterdir()}


def _write_index(tmp_path: Path, data: Any, version: int = 1) -> None:
    path = _index(tmp_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    envelope = {"version": version, "minor_version": 1, "key": path.name, "data": data}
    path.write_text(json.dumps(envelope))


def _entry(record_id: Any = FIRST, **changes: Any) -> dict[str, Any]:
    return {"id": record_id, "saved": NOW, "obstacles": None, **changes}


def _all_paths(tmp_path: Path) -> list[str]:
    return [str(path.relative_to(tmp_path)) for path in tmp_path.rglob("*")]


def _leave_unlisted(tmp_path: Path) -> None:
    """Add what a crash between two writes can leave behind."""
    (_folder(tmp_path) / f"{THIRD}.png").write_bytes(PNG)
    (_folder(tmp_path) / f"{THIRD}.png.tmp").write_bytes(PNG)


async def _loaded(hass: HomeAssistant, vacuum: str = VACUUM) -> PastMapStore:
    store = PastMapStore(hass, vacuum)
    await store.async_load()
    return store


async def _no_write(self: Any, mode: str, json_data: str | bytes) -> None:
    raise WriteError("read-only file system")


def _stuck(self: Path, missing_ok: bool = False) -> None:
    raise PermissionError("denied")


async def test_add_then_get_roundtrip(hass: HomeAssistant, tmp_path: Path) -> None:
    store = await _loaded(hass)
    assert store.readable
    assert store.get(FIRST) is None

    assert await store.async_add(FIRST, PNG, OBSTACLES, NOW + 0.7) is True
    assert await store.async_add(SECOND, PNG, None, NOW + 5) is True

    expected = StoredMap(
        FIRST,
        {
            "width": 100,
            "height": 200,
            "items": [
                {
                    "key": UID,
                    "id": UID,
                    "code": 49,
                    "accuracy": 86,
                    "x": 0.25,
                    "y": 0.5,
                },
                {
                    "key": "abcdef",
                    "id": None,
                    "code": None,
                    "accuracy": None,
                    "x": 0.75,
                    "y": 0.125,
                },
            ],
        },
        NOW,
    )
    assert store.get(FIRST) == expected
    assert store.get(SECOND) == StoredMap(SECOND, None, NOW + 5)
    assert store.path(FIRST) == _folder(tmp_path) / f"{FIRST}.png"
    assert _files(tmp_path) == {f"{FIRST}.png": PNG, f"{SECOND}.png": PNG}


async def test_index_survives_reload(hass: HomeAssistant, tmp_path: Path) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, OBSTACLES, NOW)
    await store.async_add(SECOND, PNG, None, NOW)
    await store.async_flush()

    again = await _loaded(hass)

    assert again.readable
    assert again.get(FIRST) == store.get(FIRST)
    assert again.get(SECOND) == store.get(SECOND)
    assert again.path(SECOND) == _folder(tmp_path) / f"{SECOND}.png"


async def test_add_twice_keeps_first(hass: HomeAssistant, tmp_path: Path) -> None:
    store = await _loaded(hass)
    assert await store.async_add(FIRST, PNG, OBSTACLES, NOW) is True

    assert await store.async_add(FIRST, PNG + b"2", None, NOW + DAY) is False

    assert store.get(FIRST).saved == NOW
    assert store.get(FIRST).obstacles is not None
    assert _files(tmp_path) == {f"{FIRST}.png": PNG}


DAY = 86400


async def test_prune_removes_files_and_rows(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    for record_id in (FIRST, SECOND, THIRD):
        await store.async_add(record_id, PNG, None, NOW)
    heard = []
    store.add_listener(lambda: heard.append(None))

    assert await store.async_prune({SECOND}) == 2

    assert store.get(FIRST) is None
    assert store.get(SECOND) is not None
    assert [item["id"] for item in _stored(tmp_path)["maps"]] == [SECOND]
    assert _files(tmp_path) == {f"{SECOND}.png": PNG}
    assert heard == [None]
    assert f"Past map index {VACUUM[:6]}: 2 maps of records no longer kept" in (
        caplog.text
    )
    # Nothing more to prune: no change, nobody told.
    assert await store.async_prune({SECOND, 5}) == 0
    assert heard == [None]
    assert (await _loaded(hass)).get(FIRST) is None


async def test_png_over_limit_refused(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    just_fits = PNG + b"\0" * (PAST_MAP_MAX_BYTES - len(PNG))
    too_big = just_fits + b"\0"

    assert await store.async_add(FIRST, too_big, None, NOW) is False
    assert await store.async_add(SECOND, just_fits, None, NOW) is True

    assert store.get(FIRST) is None
    assert list(_files(tmp_path)) == [f"{SECOND}.png"]
    assert f"Past map index {VACUUM[:6]}: a map of {len(too_big)} bytes refused" in (
        caplog.text
    )


async def test_bytes_that_are_no_png_are_refused(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)

    assert await store.async_add(FIRST, b"\xff\xd8\xff jpeg", None, NOW) is False
    assert await store.async_add(FIRST, b"", None, NOW) is False

    assert store.get(FIRST) is None
    assert _files(tmp_path) == {}


@pytest.mark.parametrize("record_id", [0, -5, True, "17", 1.5, None, "../x"])
async def test_only_a_record_id_is_added(
    hass: HomeAssistant, tmp_path: Path, record_id: Any
) -> None:
    """Anything else would leave the folder, or make the index unreadable."""
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)

    with pytest.raises(ValueError, match="not a record id"):
        await store.async_add(record_id, PNG, None, NOW)

    assert store.path(record_id) is None
    assert store.get(record_id) is None
    assert _files(tmp_path) == {f"{FIRST}.png": PNG}
    assert (await _loaded(hass)).readable


async def test_unreadable_index_saves_nothing_and_prunes_nothing(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    _write_index(tmp_path, _stored(tmp_path), version=2)
    _leave_unlisted(tmp_path)
    index, files = _index(tmp_path).read_bytes(), _files(tmp_path)

    store = await _loaded(hass)

    assert not store.readable
    assert store.get(FIRST) is None
    assert store.path(FIRST) is None
    assert await store.async_prune(set()) == 0
    assert await store.async_add(SECOND, PNG, None, NOW) is False
    await store.async_flush()
    assert _index(tmp_path).read_bytes() == index
    assert _files(tmp_path) == files
    assert UNREADABLE in caplog.text


async def test_broken_index_touches_nothing(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    _index(tmp_path).write_text("{not json")
    files = _files(tmp_path)

    store = await _loaded(hass)

    assert not store.readable
    assert f"{UNREADABLE}no index but files" in caplog.text
    assert await store.async_prune(set()) == 0
    await store.async_add(SECOND, PNG, None, NOW)
    # Also on the next start, when there is no index file at all.
    assert not (await _loaded(hass)).readable
    assert not _index(tmp_path).exists()
    assert _files(tmp_path) == files


def _item(**changes: Any) -> dict[str, Any]:
    return {
        "key": "k",
        "id": None,
        "code": None,
        "accuracy": None,
        "x": 0.5,
        "y": 0.5,
        **changes,
    }


def _obstacles(*items: Any, **changes: Any) -> dict[str, Any]:
    return {"width": 10, "height": 10, "items": list(items), **changes}


@pytest.mark.parametrize(
    "data",
    [
        [],
        {},
        {"maps": {}},
        {"maps": [5]},
        {"maps": [{"id": FIRST}]},
        {"maps": [_entry(0)]},
        {"maps": [_entry(-3)]},
        {"maps": [_entry(True)]},
        {"maps": [_entry("17")]},
        {"maps": [_entry("../../secrets")]},
        {"maps": [_entry(saved=None)]},
        {"maps": [_entry(saved=1.5)]},
        {"maps": [_entry(), _entry()]},
        {"maps": [_entry(extra=1)]},
        {"maps": [_entry(obstacles=[])]},
        {"maps": [_entry(obstacles={"width": 1})]},
        {"maps": [_entry(obstacles=_obstacles(width="1"))]},
        {"maps": [_entry(obstacles=_obstacles(items="x"))]},
        {"maps": [_entry(obstacles=_obstacles(5))]},
        {"maps": [_entry(obstacles=_obstacles({"key": "k"}))]},
        {"maps": [_entry(obstacles=_obstacles(_item(key=5)))]},
        {"maps": [_entry(obstacles=_obstacles(_item(id=RAW_PHOTO_ID)))]},
        {"maps": [_entry(obstacles=_obstacles(_item(code="49")))]},
        {"maps": [_entry(obstacles=_obstacles(_item(accuracy=0)))]},
        {"maps": [_entry(obstacles=_obstacles(_item(accuracy=101)))]},
        {"maps": [_entry(obstacles=_obstacles(_item(accuracy=86.5)))]},
        {"maps": [_entry(obstacles=_obstacles(_item(x="0.5")))]},
        {"maps": [_entry(obstacles=_obstacles(_item(y=True)))]},
    ],
)
async def test_data_of_another_shape_touches_nothing(
    hass: HomeAssistant,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
    data: Any,
) -> None:
    _write_index(tmp_path, data)
    _folder(tmp_path).mkdir(parents=True)
    _leave_unlisted(tmp_path)
    index, files = _index(tmp_path).read_bytes(), _files(tmp_path)

    store = await _loaded(hass)

    assert not store.readable
    await store.async_add(SECOND, PNG, None, NOW)
    assert _index(tmp_path).read_bytes() == index
    assert _files(tmp_path) == files
    assert UNREADABLE in caplog.text


async def test_a_valid_index_with_obstacles_is_read(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    obstacles = _obstacles(_item(id=UID, code=49, accuracy=100, x=1, y=0.0))
    _write_index(tmp_path, {"maps": [_entry(obstacles=obstacles)]})
    _folder(tmp_path).mkdir(parents=True)
    (_folder(tmp_path) / f"{FIRST}.png").write_bytes(PNG)

    store = await _loaded(hass)

    assert store.readable
    assert store.get(FIRST) == StoredMap(FIRST, obstacles, NOW)


async def test_nothing_happens_before_the_load(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = PastMapStore(hass, VACUUM)

    assert not store.readable
    assert await store.async_add(FIRST, PNG, None, NOW) is False
    assert await store.async_prune(set()) == 0
    assert not (tmp_path / "roborock_dashboard").exists()
    assert not _index(tmp_path).exists()


async def test_file_missing_at_load_is_forgotten(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    await store.async_add(SECOND, PNG, None, NOW)
    (_folder(tmp_path) / f"{FIRST}.png").unlink()

    store = await _loaded(hass)

    assert store.readable
    assert store.get(FIRST) is None
    assert [item["id"] for item in _stored(tmp_path)["maps"]] == [SECOND]
    assert _files(tmp_path) == {f"{SECOND}.png": PNG}
    assert f"Past map index {VACUUM[:6]}: 1 entries without a file" in caplog.text


async def test_a_missing_folder_touches_nothing(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    index, files = _index(tmp_path).read_bytes(), _files(tmp_path)
    away = tmp_path / "away"
    _folder(tmp_path).rename(away)

    store = await _loaded(hass)

    assert not store.readable
    assert f"{UNREADABLE}index but no folder" in caplog.text
    assert await store.async_prune(set()) == 0
    await store.async_add(SECOND, PNG, None, NOW)
    assert _index(tmp_path).read_bytes() == index
    assert not _folder(tmp_path).exists()

    away.rename(_folder(tmp_path))
    store = await _loaded(hass)
    assert store.get(FIRST) is not None
    assert _files(tmp_path) == files


async def test_no_folder_is_fine_while_no_map_is_listed(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    _write_index(tmp_path, {"maps": []})

    store = await _loaded(hass)

    assert store.readable
    await store.async_add(FIRST, PNG, None, NOW)
    assert _files(tmp_path) == {f"{FIRST}.png": PNG}


async def test_unlisted_files_are_deleted_on_load(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    _leave_unlisted(tmp_path)
    (_folder(tmp_path) / "notes.txt").write_bytes(b"x")

    store = await _loaded(hass)

    assert _files(tmp_path) == {f"{FIRST}.png": PNG}
    assert store.get(THIRD) is None
    assert f"Past map index {VACUUM[:6]}: deleting 3 unlisted files" in caplog.text


async def test_a_reload_that_changes_nothing_tells_nobody(hass: HomeAssistant) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    heard = []
    store.add_listener(lambda: heard.append(None))

    await store.async_load()

    assert heard == []
    assert store.get(FIRST) is not None


async def test_prune_saves_before_it_deletes(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)

    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", _stuck)
        assert await store.async_prune(set()) == 1
        assert _files(tmp_path) == {f"{FIRST}.png": PNG}
        assert f"Past map index {VACUUM[:6]}: 1 files not deleted: PermissionError" in (
            caplog.text
        )

    # The next load finishes the job.
    store = await _loaded(hass)
    assert store.get(FIRST) is None
    assert _files(tmp_path) == {}


async def test_a_file_that_stayed_is_deleted_by_a_later_prune(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", _stuck)
        assert await store.async_prune(set()) == 1
        assert await store.async_prune(set()) == 0
    assert _files(tmp_path) == {f"{FIRST}.png": PNG}
    # Logged once, not with every try.
    assert caplog.text.count("1 files not deleted: PermissionError") == 1

    assert await store.async_prune(set()) == 0

    assert _files(tmp_path) == {}


async def test_a_file_the_load_could_not_delete_is_tried_by_a_prune(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    _leave_unlisted(tmp_path)
    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", _stuck)
        store = await _loaded(hass)

    assert await store.async_prune({FIRST}) == 0

    assert _files(tmp_path) == {f"{FIRST}.png": PNG}


async def test_a_picture_kept_again_is_not_deleted(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    _leave_unlisted(tmp_path)
    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", _stuck)
        store = await _loaded(hass)

    assert await store.async_add(THIRD, PNG, None, NOW) is True
    assert await store.async_prune({FIRST, THIRD}) == 0

    assert _files(tmp_path) == {f"{FIRST}.png": PNG, f"{THIRD}.png": PNG}


async def test_files_of_an_unwritten_prune_wait_for_the_index(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    with monkeypatch.context() as patched:
        patched.setattr(REAL_STORE_IO, "async_write", _no_write)
        assert await store.async_prune(set()) == 1
        assert await store.async_prune(set()) == 0
    # The index on disk still lists the map, so its file stays.
    assert _files(tmp_path) == {f"{FIRST}.png": PNG}
    assert caplog.text.count(f"{VACUUM[:6]} not written: the write failed") == 1

    assert await store.async_prune(set()) == 0

    assert _stored(tmp_path) == {"maps": []}
    assert _files(tmp_path) == {}


async def test_flush_repeats_a_write_that_failed(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    with monkeypatch.context() as patched:
        patched.setattr(REAL_STORE_IO, "async_write", _no_write)
        await store.async_add(SECOND, PNG, None, NOW)
    assert [item["id"] for item in _stored(tmp_path)["maps"]] == [FIRST]

    await store.async_flush()

    assert [item["id"] for item in _stored(tmp_path)["maps"]] == [FIRST, SECOND]
    # Nothing more to write.
    await store.async_flush()


async def test_while_stopping_no_file_is_deleted(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    """Home Assistant writes a store later then, so the files must wait."""
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    hass.set_state(CoreState.stopping)

    assert await store.async_prune(set()) == 1

    assert _files(tmp_path) == {f"{FIRST}.png": PNG}


async def test_no_file_before_the_index_is_written(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)

    with monkeypatch.context() as patched:
        patched.setattr(REAL_STORE_IO, "async_write", _no_write)
        with pytest.raises(OSError, match="index cannot be written"):
            await store.async_add(FIRST, PNG, None, NOW)

    assert _files(tmp_path) == {}
    assert store.get(FIRST) is None
    assert f"Past map index {VACUUM[:6]} not written" in caplog.text


async def test_failed_file_write_leaves_nothing(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)

    def fail(self: Path, target: Path) -> None:
        raise OSError("disk full")

    with monkeypatch.context() as patched:
        patched.setattr(Path, "replace", fail)
        with pytest.raises(OSError, match="disk full"):
            await store.async_add(FIRST, PNG, None, NOW)

    assert _files(tmp_path) == {}
    assert store.get(FIRST) is None


async def test_a_cancelled_caller_still_finishes_the_write(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    writing, go_on = threading.Event(), threading.Event()
    write = past_map_store._write

    def slow(path: Path, content: bytes) -> None:
        writing.set()
        assert go_on.wait(5)
        write(path, content)

    monkeypatch.setattr(past_map_store, "_write", slow)
    adding = hass.async_create_task(store.async_add(FIRST, PNG, None, NOW))
    assert await hass.async_add_executor_job(writing.wait, 5)
    adding.cancel()
    flushing = hass.async_create_task(store.async_flush())
    await asyncio.sleep(0)
    assert not flushing.done()

    go_on.set()
    await flushing

    assert adding.cancelled()
    assert [item["id"] for item in _stored(tmp_path)["maps"]] == [FIRST]
    assert _files(tmp_path) == {f"{FIRST}.png": PNG}


async def test_listeners_hear_of_a_kept_map_and_a_failing_one_is_harmless(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    heard: list[int | None] = []

    def failing() -> None:
        raise RuntimeError("boom")

    remove_failing = store.add_listener(failing)
    remove = store.add_listener(lambda: heard.append(1))

    assert await store.async_add(FIRST, PNG, None, NOW) is True

    assert heard == [1]
    assert f"Past map index {VACUUM[:6]}: a listener failed: RuntimeError" in (
        caplog.text
    )
    remove()
    remove()
    remove_failing()
    await store.async_add(SECOND, PNG, None, NOW)
    assert heard == [1]


async def test_no_device_id_in_key_or_folder(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, OBSTACLES, NOW)

    paths = _all_paths(tmp_path)
    assert any(VACUUM in path for path in paths)
    text = " ".join(paths) + _index(tmp_path).read_text()
    assert DUID not in text
    assert str(_index(tmp_path).name) == f"roborock_dashboard.maps.{VACUUM}"


async def test_raw_photo_id_never_stored(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, OBSTACLES, NOW)
    await store.async_flush()

    text = _index(tmp_path).read_text() + caplog.text
    assert RAW_PHOTO_ID not in text
    assert UID in text
    assert store.get(FIRST).obstacles["items"][0]["id"] == UID
    assert RAW_PHOTO_ID not in repr(store.get(FIRST))


async def test_delete_past_maps(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    for vacuum in (VACUUM, OTHER):
        store = await _loaded(hass, vacuum)
        await store.async_add(FIRST, PNG, None, NOW)

    await async_delete_past_maps(hass, VACUUM)

    assert not _folder(tmp_path).exists()
    assert not _index(tmp_path).exists()
    assert _files(tmp_path, OTHER) == {f"{FIRST}.png": PNG}
    assert _index(tmp_path, OTHER).exists()
    assert f"Deleted the past maps {VACUUM[:6]}" in caplog.text
    # Nothing there: deleting again is fine.
    await async_delete_past_maps(hass, VACUUM)


@pytest.mark.parametrize("vacuum", ["", ".", "..", "../maps", "A" * 16])
async def test_delete_past_maps_needs_a_vacuum_hash(
    hass: HomeAssistant,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
    vacuum: str,
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)

    await async_delete_past_maps(hass, vacuum)

    assert _files(tmp_path) == {f"{FIRST}.png": PNG}
    assert "Not deleting past maps: not a vacuum hash" in caplog.text


async def test_delete_past_maps_keeps_the_index_if_files_stay(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)

    def fail(path: Path) -> None:
        raise PermissionError("denied")

    with monkeypatch.context() as patched:
        patched.setattr(shutil, "rmtree", fail)
        await async_delete_past_maps(hass, VACUUM)

    assert _index(tmp_path).exists()
    assert f"Past maps {VACUUM[:6]} not deleted: PermissionError" in caplog.text


async def test_unwritten_index_after_dropping_an_entry_deletes_nothing(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)
    (_folder(tmp_path) / f"{FIRST}.png").unlink()
    _leave_unlisted(tmp_path)
    files = _files(tmp_path)
    monkeypatch.setattr(REAL_STORE_IO, "async_write", _no_write)

    store = await _loaded(hass)

    assert store.get(FIRST) is None
    assert _files(tmp_path) == files


async def test_a_save_that_raises_is_logged_by_its_type(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW)

    async def raising(data: Any) -> None:
        raise RuntimeError("secret detail")

    with monkeypatch.context() as patched:
        patched.setattr(store._store, "async_save", raising)
        assert await store.async_prune(set()) == 1

    assert f"Past map index {VACUUM[:6]} not written: RuntimeError" in caplog.text
    assert "secret detail" not in caplog.text
    assert _files(tmp_path) == {f"{FIRST}.png": PNG}


# The places with photos of a patrol, in a file beside its picture.
POINTS = (PatrolPoint(FIRST + 7, 4321, 8765, 2), PatrolPoint(FIRST + 7, 5, 6, 1))
PLACES = f"{FIRST}.photos.json"


async def test_the_places_of_a_patrol_lie_beside_its_picture(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    assert await store.async_add(FIRST, PNG, None, NOW, POINTS)
    assert await store.async_add(SECOND, PNG, None, NOW)
    # The index knows nothing of them: an older version reads it as before.
    assert _stored(tmp_path) == {"maps": [_entry(FIRST), _entry(SECOND)]}
    assert set(_files(tmp_path)) == {f"{FIRST}.png", PLACES, f"{SECOND}.png"}

    for kept in (store, await _loaded(hass)):
        first, second = kept.get(FIRST), kept.get(SECOND)
        assert first is not None
        assert second is not None
        assert (first.points, second.points) == (POINTS, ())
        assert "4321" not in repr(first)
    # What the loading deletes as not listed is not this one.
    assert set(_files(tmp_path)) == {f"{FIRST}.png", PLACES, f"{SECOND}.png"}
    assert "4321" not in caplog.text


async def test_the_places_go_with_the_picture(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW, POINTS)
    await store.async_add(SECOND, PNG, None, NOW)
    assert await store.async_prune({SECOND}) == 1
    assert set(_files(tmp_path)) == {f"{SECOND}.png"}


async def test_places_without_their_picture_are_deleted_on_load(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW, POINTS)
    await store.async_add(SECOND, PNG, None, NOW)
    (_folder(tmp_path) / f"{FIRST}.png").unlink()
    store = await _loaded(hass)
    assert store.get(FIRST) is None
    assert set(_files(tmp_path)) == {f"{SECOND}.png"}


async def test_places_that_cannot_be_written_cost_no_map(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    write = past_map_store._write

    def refuse(path: Path, content: bytes) -> None:
        if path.name == PLACES:
            raise PermissionError(str(path))
        write(path, content)

    monkeypatch.setattr(past_map_store, "_write", refuse)
    assert await store.async_add(FIRST, PNG, None, NOW, POINTS)
    kept = store.get(FIRST)
    assert kept is not None
    assert kept.points == ()
    assert (
        f"Past map index {VACUUM[:6]}: the places with photos not written: "
        "PermissionError"
    ) in caplog.messages


@pytest.mark.parametrize(
    "text",
    [
        "no json",
        "[" * 100_000,
        "{}",
        "[]",
        "[1]",
        "[[1, 2, 3]]",
        '[[1, 2, 3, "1"]]',
        "[[1, -2, 3, 1]]",
        "[[1, 2, 3, 0]]",
        "[[1, 2, 3, 9]]",
        json.dumps([[1, 2, 3, 1]] * 51),
    ],
)
async def test_a_damaged_file_of_places_costs_no_map(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture, text: str
) -> None:
    store = await _loaded(hass)
    await store.async_add(FIRST, PNG, None, NOW, POINTS)
    (_folder(tmp_path) / PLACES).write_text(text)
    kept = (await _loaded(hass)).get(FIRST)
    assert kept is not None
    assert kept.points == ()
    assert "the places with photos of 1 maps not read: " in caplog.text
