"""The obstacle photos of one vacuum on disk: files, index, pruning, deletion."""

from __future__ import annotations

import asyncio
import json
import logging
import shutil
import threading
from pathlib import Path
from typing import Any

import pytest
from homeassistant.const import EVENT_HOMEASSISTANT_FINAL_WRITE
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers import storage
from homeassistant.util.file import WriteError

from custom_components.roborock_dashboard import photo_store
from custom_components.roborock_dashboard.history_file import history_store_key
from custom_components.roborock_dashboard.parsing import photo_uid
from custom_components.roborock_dashboard.photo_store import (
    KeptByStarError,
    PhotoStore,
    SavedPhoto,
    async_delete_photos,
    vacuum_hash,
)

# Taken at import, before the test plugin swaps in its in-memory storage.
REAL_STORE_IO = storage._FileStoreIO

DUID = "fake-duid-0001"
VACUUM = vacuum_hash(DUID)
OTHER = vacuum_hash("fake-duid-0002")
UID = photo_uid("p1")
UID_2 = photo_uid("p2")
UID_3 = photo_uid("p3")
JPEG = b"\xff\xd8\xff\xe0 picture"
PNG = b"\x89PNG\r\n\x1a\n picture"
DAY = 86400
NOW = 1_800_000_000
UNREADABLE = f"Obstacle photo index {VACUUM[:6]} unreadable: "


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def real_store_files(hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch) -> None:
    """Read and write real store files: broken ones are part of what is tested."""
    monkeypatch.setattr(storage, "_FileStoreIO", REAL_STORE_IO)


@pytest.fixture(autouse=True)
def debug_log(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=photo_store.__name__)


def _folder(tmp_path: Path, vacuum: str = VACUUM) -> Path:
    return tmp_path / "roborock_dashboard" / "photos" / vacuum


def _index(tmp_path: Path, vacuum: str = VACUUM) -> Path:
    return tmp_path / ".storage" / f"roborock_dashboard.photos.{vacuum}"


def _stored(tmp_path: Path) -> dict[str, Any]:
    return json.loads(_index(tmp_path).read_text())["data"]


def _files(tmp_path: Path, vacuum: str = VACUUM) -> dict[str, bytes]:
    folder = _folder(tmp_path, vacuum)
    if not folder.is_dir():
        return {}
    return {path.name: path.read_bytes() for path in folder.iterdir()}


def _all_paths(tmp_path: Path) -> list[str]:
    return [str(path.relative_to(tmp_path)) for path in tmp_path.rglob("*")]


def _leave_unlisted(tmp_path: Path) -> None:
    """Add what a crash between two writes can leave behind."""
    (_folder(tmp_path) / f"{UID_3}.jpg").write_bytes(JPEG)
    (_folder(tmp_path) / f"{UID_3}.jpg.tmp").write_bytes(JPEG)


def _write_index(tmp_path: Path, data: Any, version: int = 1) -> None:
    path = _index(tmp_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    envelope = {"version": version, "minor_version": 1, "key": path.name, "data": data}
    path.write_text(json.dumps(envelope))


def _entry(uid: str = UID, **changes: Any) -> dict[str, Any]:
    return {
        "uid": uid,
        "code": 49,
        "seen": NOW,
        "extension": "jpg",
        "starred": False,
        **changes,
    }


async def _loaded(hass: HomeAssistant, vacuum: str = VACUUM) -> PhotoStore:
    store = PhotoStore(hass, vacuum)
    await store.async_load()
    return store


def _star(tmp_path: Path, uid: str) -> None:
    """Star a photo in the index file, behind the store's back."""
    data = _stored(tmp_path)
    for item in data["photos"]:
        if item["uid"] == uid:
            item["starred"] = True
    _write_index(tmp_path, data)


def test_hashes() -> None:
    assert len(VACUUM) == 16
    assert history_store_key(DUID).endswith(f".{VACUUM}")
    assert len(UID) == 20
    assert UID != UID_2


async def test_add_and_reload(hass: HomeAssistant, tmp_path: Path) -> None:
    store = await _loaded(hass)
    assert store.readable
    assert store.photos() == []

    await store.async_add(UID, 49, JPEG, NOW + 0.7)
    await store.async_add(UID_2, None, PNG, NOW + 5)
    await store.async_flush()

    again = await _loaded(hass)
    first = SavedPhoto(UID, 49, NOW, "jpg", False)
    second = SavedPhoto(UID_2, None, NOW + 5, "png", False)
    assert again.photos() == [second, first]
    assert again.get(UID) == first
    assert again.knows(UID)
    assert not again.knows(UID_3)
    assert _files(tmp_path) == {f"{UID}.jpg": JPEG, f"{UID_2}.png": PNG}
    assert again.path(UID) == _folder(tmp_path) / f"{UID}.jpg"


async def test_nothing_of_the_robot_is_stored(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)

    paths = _all_paths(tmp_path)
    assert any(UID in path for path in paths)
    text = " ".join(paths) + _index(tmp_path).read_text()
    assert DUID not in text
    assert "p1" not in text


async def test_add_says_whether_it_saved(hass: HomeAssistant) -> None:
    store = await _loaded(hass)

    assert await store.async_add(UID, 49, JPEG, NOW) is True
    assert await store.async_add(UID, 49, JPEG, NOW) is False
    # Nor a deleted one.
    await store.async_prune(NOW + 8 * DAY, 7)
    assert await store.async_add(UID, 49, JPEG, NOW) is False


async def test_adding_a_known_photo_changes_nothing(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)

    await store.async_add(UID, 50, PNG, NOW + DAY)

    assert store.photos() == [SavedPhoto(UID, 49, NOW, "jpg", False)]
    assert _files(tmp_path) == {f"{UID}.jpg": JPEG}


async def test_changes_at_the_same_time_are_all_written(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    """Adds, a star and a delete at once: one after the other, none lost."""
    store = await _loaded(hass)
    await store.async_add(UID_3, 49, JPEG, NOW)

    results = await asyncio.gather(
        store.async_add(UID, 49, JPEG, NOW),
        store.async_add(UID_2, None, PNG, NOW + 5),
        store.async_add(UID, 49, JPEG, NOW),
        store.async_set_starred(UID, True),
        store.async_delete(UID_3),
    )

    assert results == [True, True, False, True, True]
    await store.async_flush()
    again = await _loaded(hass)
    assert again.photos() == [
        SavedPhoto(UID_2, None, NOW + 5, "png", False),
        SavedPhoto(UID, 49, NOW, "jpg", True),
    ]
    assert _files(tmp_path) == {f"{UID}.jpg": JPEG, f"{UID_2}.png": PNG}


async def test_only_a_photo_uid_is_added(hass: HomeAssistant, tmp_path: Path) -> None:
    """Anything else would leave the folder, or make the index unreadable."""
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)

    for uid in ("p2", "../../x", ""):
        with pytest.raises(ValueError, match="not a photo uid"):
            await store.async_add(uid, 49, JPEG, NOW)

    assert _files(tmp_path) == {f"{UID}.jpg": JPEG}
    again = await _loaded(hass)
    assert again.readable
    assert [photo.uid for photo in again.photos()] == [UID]


async def test_prune_by_age_and_count(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 8 * DAY)
    await store.async_add(UID_2, 50, JPEG, NOW - 30 * DAY)
    _star(tmp_path, UID_2)
    store = await _loaded(hass)

    assert await store.async_prune(NOW, 7) == 1

    assert store.get(UID) is None
    assert store.knows(UID)
    assert store.get(UID_2).starred
    assert _files(tmp_path) == {f"{UID_2}.jpg": JPEG}
    assert (await _loaded(hass)).knows(UID)
    assert await store.async_prune(NOW, 7) == 0

    # The cap counts the unstarred ones only, and the newest of them stay.
    monkeypatch.setattr(photo_store, "PHOTO_MAX_UNSTARRED", 2)
    uids = [photo_uid(name) for name in ("a", "b", "c")]
    for age, uid in zip((3, 2, 1), uids, strict=True):
        await store.async_add(uid, None, JPEG, NOW - age)

    assert await store.async_prune(NOW, 7) == 1

    assert [photo.uid for photo in store.photos()] == [uids[2], uids[1], UID_2]
    assert f"{uids[0]}.jpg" not in _files(tmp_path)


async def test_the_deleted_ids_are_limited(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(photo_store, "PHOTO_MAX_GONE", 2)
    store = await _loaded(hass)
    for age, uid in zip((30, 20, 10), (UID, UID_2, UID_3), strict=True):
        await store.async_add(uid, None, JPEG, NOW - age * DAY)
        assert await store.async_prune(NOW, 7) == 1

    assert _stored(tmp_path)["gone"] == [UID_2, UID_3]
    assert not store.knows(UID)


@pytest.mark.parametrize("version", [0, 2])
async def test_unreadable_store_touches_nothing(
    hass: HomeAssistant,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
    version: int,
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 30 * DAY)
    _write_index(tmp_path, _stored(tmp_path), version)
    _leave_unlisted(tmp_path)
    index, files = _index(tmp_path).read_bytes(), _files(tmp_path)

    store = await _loaded(hass)

    assert not store.readable
    assert store.photos() == []
    assert store.get(UID) is None
    assert store.path(UID) is None
    assert await store.async_prune(NOW, 7) == 0
    assert await store.async_add(UID_2, 50, JPEG, NOW) is False
    await store.async_flush()
    assert _index(tmp_path).read_bytes() == index
    assert _files(tmp_path) == files
    assert UNREADABLE in caplog.text


async def test_broken_index_touches_nothing(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 30 * DAY)
    _index(tmp_path).write_text("{not json")
    files = _files(tmp_path)

    store = await _loaded(hass)

    assert not store.readable
    # Home Assistant moved the file aside and answered with nothing.
    assert list((tmp_path / ".storage").glob(f"{_index(tmp_path).name}.corrupt.*"))
    assert f"{UNREADABLE}no index but files" in caplog.text
    assert await store.async_prune(NOW, 7) == 0
    await store.async_add(UID_2, 50, JPEG, NOW)
    # Also on the next start, when there is no index file at all.
    assert not (await _loaded(hass)).readable
    assert not _index(tmp_path).exists()
    assert _files(tmp_path) == files


@pytest.mark.parametrize(
    "data",
    [
        [],
        {"photos": []},
        {"photos": {}, "gone": []},
        {"photos": [], "gone": {}},
        {"photos": [{"uid": UID}], "gone": []},
        {"photos": [_entry("../../secrets")], "gone": []},
        {"photos": [_entry(code="49")], "gone": []},
        {"photos": [_entry(seen=None)], "gone": []},
        {"photos": [_entry(extension="../x")], "gone": []},
        # The layout with two pictures was never released.
        {
            "photos": [
                {
                    "uid": UID,
                    "code": 49,
                    "seen": NOW,
                    "small": "jpg",
                    "large": None,
                    "starred": False,
                }
            ],
            "gone": [],
        },
        {"photos": [_entry(starred=1)], "gone": []},
        {"photos": [_entry(accuracy=0)], "gone": []},
        {"photos": [_entry(accuracy=101)], "gone": []},
        {"photos": [_entry(accuracy=86.5)], "gone": []},
        {"photos": [_entry(accuracy=True)], "gone": []},
        {"photos": [], "gone": [""]},
        {"photos": [], "gone": [5]},
        {"photos": [_entry()], "gone": [UID]},
        # One uid twice: keeping either entry could lose the star of the other.
        {"photos": [_entry(starred=True), _entry(extension="png")], "gone": []},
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
    await store.async_add(UID_2, 50, JPEG, NOW)
    assert _index(tmp_path).read_bytes() == index
    assert _files(tmp_path) == files
    assert UNREADABLE in caplog.text


async def test_nothing_happens_before_the_load(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = PhotoStore(hass, VACUUM)

    assert not store.readable
    await store.async_add(UID, 49, JPEG, NOW)
    assert await store.async_prune(NOW, 7) == 0
    assert not (tmp_path / "roborock_dashboard").exists()
    assert not _index(tmp_path).exists()


async def test_missing_file_drops_the_entry(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    await store.async_add(UID_2, 50, JPEG, NOW)
    (_folder(tmp_path) / f"{UID}.jpg").unlink()

    store = await _loaded(hass)

    assert store.readable
    assert store.get(UID) is None
    assert store.knows(UID)
    assert _stored(tmp_path)["gone"] == [UID]
    assert [item["uid"] for item in _stored(tmp_path)["photos"]] == [UID_2]
    assert _files(tmp_path) == {f"{UID_2}.jpg": JPEG}
    assert f"Obstacle photo index {VACUUM[:6]}: 1 entries without a file" in caplog.text


async def test_a_missing_folder_touches_nothing(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 30 * DAY)
    await store.async_add(UID_2, 50, JPEG, NOW - 30 * DAY)
    _star(tmp_path, UID_2)
    index, files = _index(tmp_path).read_bytes(), _files(tmp_path)
    away = tmp_path / "away"
    _folder(tmp_path).rename(away)

    store = await _loaded(hass)

    assert not store.readable
    assert f"{UNREADABLE}index but no folder" in caplog.text
    assert await store.async_prune(NOW, 7) == 0
    await store.async_add(UID_3, 50, JPEG, NOW)
    assert _index(tmp_path).read_bytes() == index
    assert not _folder(tmp_path).exists()

    away.rename(_folder(tmp_path))
    store = await _loaded(hass)
    assert {photo.uid for photo in store.photos()} == {UID, UID_2}
    assert _files(tmp_path) == files


async def test_no_folder_is_fine_while_no_photo_is_listed(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    _write_index(tmp_path, {"photos": [], "gone": [UID]})

    store = await _loaded(hass)

    assert store.readable
    await store.async_add(UID_2, 50, JPEG, NOW)
    assert _files(tmp_path) == {f"{UID_2}.jpg": JPEG}


async def test_a_starred_photo_with_a_missing_file_stays(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    _star(tmp_path, UID)
    (_folder(tmp_path) / f"{UID}.jpg").unlink()
    index = _index(tmp_path).read_bytes()

    for _ in range(2):
        store = await _loaded(hass)

        assert store.get(UID) == SavedPhoto(UID, 49, NOW, "jpg", True)
        assert store.path(UID) is None
        assert _index(tmp_path).read_bytes() == index
        assert _files(tmp_path) == {}
    assert (
        f"Obstacle photo index {VACUUM[:6]}: 1 files of saved photos are missing"
        in caplog.text
    )


async def test_a_starred_photo_keeps_all_its_pictures(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    """Also a file of its id that the index does not name."""
    _write_index(tmp_path, {"photos": [_entry(starred=True)], "gone": []})
    _folder(tmp_path).mkdir(parents=True)
    pictures = {f"{UID}.png": PNG, f"{UID}.other.jpg": JPEG}
    for name, content in pictures.items():
        (_folder(tmp_path) / name).write_bytes(content)
    # Temporary files, and a name that only begins like the id.
    for name in (f"{UID}.jpg.tmp", f"{UID}.png.tmp", f"{UID}-small.jpg"):
        (_folder(tmp_path) / name).write_bytes(JPEG)

    store = await _loaded(hass)

    assert store.get(UID).starred
    assert store.path(UID) is None
    assert _files(tmp_path) == pictures


async def test_unlisted_files_are_deleted_on_load(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    await store.async_add(UID_2, 50, JPEG, NOW)
    _leave_unlisted(tmp_path)
    # A second file of a listed id, which the entry does not name.
    (_folder(tmp_path) / f"{UID}.png").write_bytes(PNG)

    store = await _loaded(hass)

    assert _files(tmp_path) == {f"{UID}.jpg": JPEG, f"{UID_2}.jpg": JPEG}
    assert not store.knows(UID_3)
    assert (
        f"Obstacle photo index {VACUUM[:6]}: deleting 3 unlisted files" in caplog.text
    )


async def test_prune_saves_before_it_deletes(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 8 * DAY)

    def fail(self: Path, missing_ok: bool = False) -> None:
        raise PermissionError("denied")

    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", fail)
        assert await store.async_prune(NOW, 7) == 1
        assert _files(tmp_path) == {f"{UID}.jpg": JPEG}
        assert (
            f"Obstacle photo index {VACUUM[:6]}: 1 files not deleted: PermissionError"
            in caplog.text
        )

    # The next load knows the photo as deleted and finishes the job.
    store = await _loaded(hass)
    assert store.knows(UID)
    assert store.get(UID) is None
    assert _files(tmp_path) == {}


def _stuck(self: Path, missing_ok: bool = False) -> None:
    raise PermissionError("denied")


async def _no_write(self: Any, mode: str, json_data: str | bytes) -> None:
    raise WriteError("read-only file system")


async def test_a_delete_that_fails_after_the_write_did_is_logged(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 8 * DAY)
    with monkeypatch.context() as patched:
        patched.setattr(REAL_STORE_IO, "async_write", _no_write)
        assert await store.async_prune(NOW, 7) == 1  # no delete is tried
    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", _stuck)
        for _ in range(3):
            assert await store.async_prune(NOW, 7) == 0
    assert _files(tmp_path) == {f"{UID}.jpg": JPEG}
    assert caplog.text.count("1 files not deleted: PermissionError") == 1


async def test_a_file_that_stayed_is_deleted_by_a_later_prune(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 8 * DAY)
    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", _stuck)
        assert await store.async_prune(NOW, 7) == 1
        assert await store.async_prune(NOW, 7) == 0
    assert _files(tmp_path) == {f"{UID}.jpg": JPEG}
    # Logged once, not with every try.
    assert caplog.text.count("1 files not deleted: PermissionError") == 1

    assert await store.async_prune(NOW, 7) == 0

    assert _files(tmp_path) == {}


async def test_a_file_the_load_could_not_delete_is_tried_by_a_prune(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    _leave_unlisted(tmp_path)
    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", _stuck)
        store = await _loaded(hass)

    assert await store.async_prune(NOW, 7) == 0

    assert _files(tmp_path) == {f"{UID}.jpg": JPEG}


async def test_a_picture_saved_again_is_not_deleted(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A file left by a write is unknown, so its photo is asked and saved anew."""
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    _leave_unlisted(tmp_path)
    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", _stuck)
        store = await _loaded(hass)

    assert await store.async_add(UID_3, 49, JPEG, NOW) is True
    assert await store.async_prune(NOW, 7) == 0

    assert _files(tmp_path) == {f"{UID}.jpg": JPEG, f"{UID_3}.jpg": JPEG}


async def test_files_of_an_unwritten_prune_are_deleted_by_a_later_one(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 8 * DAY)
    with monkeypatch.context() as patched:
        patched.setattr(REAL_STORE_IO, "async_write", _no_write)
        assert await store.async_prune(NOW, 7) == 1
        assert await store.async_prune(NOW, 7) == 0
    # The index on disk still lists the photo, so its file stays.
    assert _files(tmp_path) == {f"{UID}.jpg": JPEG}
    assert caplog.text.count(f"{VACUUM[:6]} not written: the write failed") == 1

    assert await store.async_prune(NOW, 7) == 0

    assert _stored(tmp_path) == {"photos": [], "gone": [UID]}
    assert _files(tmp_path) == {}
    # A failure after a success is logged again.
    await store.async_add(UID_2, 49, JPEG, NOW - 8 * DAY)
    with monkeypatch.context() as patched:
        patched.setattr(REAL_STORE_IO, "async_write", _no_write)
        assert await store.async_prune(NOW, 7) == 1
    assert caplog.text.count(f"{VACUUM[:6]} not written: the write failed") == 2


async def test_no_file_for_a_pruned_uid(hass: HomeAssistant, tmp_path: Path) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 8 * DAY)
    await store.async_prune(NOW, 7)

    await store.async_add(UID, 49, JPEG, NOW)

    assert store.photos() == []
    assert _files(tmp_path) == {}


async def test_path_only_for_known(hass: HomeAssistant) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)

    assert store.path("../x") is None
    assert store.path(UID_2) is None


async def test_no_file_before_the_index_is_written(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)

    async def fail(self: Any, mode: str, json_data: str | bytes) -> None:
        raise WriteError("disk full")

    with monkeypatch.context() as patched:
        patched.setattr(REAL_STORE_IO, "async_write", fail)
        with pytest.raises(OSError, match="index cannot be written"):
            await store.async_add(UID, 49, JPEG, NOW)

    assert _files(tmp_path) == {}
    assert not store.knows(UID)
    assert f"Obstacle photo index {VACUUM[:6]} not written" in caplog.text


async def test_unwritten_index_keeps_the_files(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 8 * DAY)
    (_folder(tmp_path) / f"{UID_2}.jpg").write_bytes(JPEG)

    async def fail(self: Any, mode: str, json_data: str | bytes) -> None:
        raise OSError("read-only file system")

    with monkeypatch.context() as patched:
        patched.setattr(REAL_STORE_IO, "async_write", fail)
        assert await store.async_prune(NOW, 7) == 1
    assert f"{UID}.jpg" in _files(tmp_path)

    await store.async_flush()
    assert _stored(tmp_path) == {"photos": [], "gone": [UID]}


async def test_unwritten_index_after_dropping_an_entry(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    (_folder(tmp_path) / f"{UID}.jpg").unlink()
    _leave_unlisted(tmp_path)
    files = _files(tmp_path)

    async def fail(self: Any, mode: str, json_data: str | bytes) -> None:
        raise WriteError("disk full")

    monkeypatch.setattr(REAL_STORE_IO, "async_write", fail)
    store = await _loaded(hass)

    assert store.knows(UID)
    assert _files(tmp_path) == files


async def test_while_stopping_no_file_is_deleted(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    """Home Assistant writes a store later then, so the files must wait."""
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 8 * DAY)
    hass.set_state(CoreState.stopping)

    assert await store.async_prune(NOW, 7) == 1

    assert _files(tmp_path) == {f"{UID}.jpg": JPEG}


@pytest.mark.parametrize(
    ("change", "args"),
    [("async_set_starred", (UID, True)), ("async_delete", (UID,))],
)
async def test_a_change_refused_while_stopping_is_not_written_at_last(
    hass: HomeAssistant, tmp_path: Path, change: str, args: tuple[Any, ...]
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    before = _stored(tmp_path)
    hass.set_state(CoreState.stopping)

    with pytest.raises(OSError, match="index cannot be written"):
        await getattr(store, change)(*args)
    hass.set_state(CoreState.final_write)
    hass.bus.async_fire(EVENT_HOMEASSISTANT_FINAL_WRITE)
    await hass.async_block_till_done()

    assert _stored(tmp_path) == before


async def test_failed_file_write_leaves_nothing(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)

    def fail(self: Path, target: Path) -> None:
        raise OSError("disk full")

    with monkeypatch.context() as patched:
        patched.setattr(Path, "replace", fail)
        with pytest.raises(OSError, match="disk full"):
            await store.async_add(UID, 49, JPEG, NOW)

    assert _files(tmp_path) == {}
    assert not store.knows(UID)


async def test_a_cancelled_caller_leaves_no_file_without_its_entry(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    writing, go_on = threading.Event(), threading.Event()
    write = photo_store._write

    def slow(path: Path, content: bytes) -> None:
        writing.set()
        assert go_on.wait(5)
        write(path, content)

    monkeypatch.setattr(photo_store, "_write", slow)
    adding = hass.async_create_task(store.async_add(UID, 49, JPEG, NOW))
    assert await hass.async_add_executor_job(writing.wait, 5)
    adding.cancel()
    flushing = hass.async_create_task(store.async_flush())
    await asyncio.sleep(0)
    assert not flushing.done()

    go_on.set()
    await flushing

    assert adding.cancelled()
    assert [item["uid"] for item in _stored(tmp_path)["photos"]] == [UID]
    assert _files(tmp_path) == {f"{UID}.jpg": JPEG}


async def test_delete_photos(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    for vacuum in (VACUUM, OTHER):
        store = await _loaded(hass, vacuum)
        await store.async_add(UID, 49, JPEG, NOW)

    await async_delete_photos(hass, VACUUM)

    assert not _folder(tmp_path).exists()
    assert not _index(tmp_path).exists()
    assert _files(tmp_path, OTHER) == {f"{UID}.jpg": JPEG}
    assert _index(tmp_path, OTHER).exists()
    assert f"Deleted the obstacle photos {VACUUM[:6]}" in caplog.text
    # Nothing there: deleting again is fine.
    await async_delete_photos(hass, VACUUM)


@pytest.mark.parametrize("vacuum", ["", ".", "..", "../photos", "A" * 16])
async def test_delete_photos_needs_a_vacuum_hash(
    hass: HomeAssistant,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
    vacuum: str,
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)

    await async_delete_photos(hass, vacuum)

    assert _files(tmp_path) == {f"{UID}.jpg": JPEG}
    assert "Not deleting obstacle photos: not a vacuum hash" in caplog.text


async def test_delete_photos_keeps_the_index_if_files_stay(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)

    def fail(path: Path) -> None:
        raise PermissionError("denied")

    with monkeypatch.context() as patched:
        patched.setattr(shutil, "rmtree", fail)
        await async_delete_photos(hass, VACUUM)

    assert _index(tmp_path).exists()
    assert f"Obstacle photos {VACUUM[:6]} not deleted: PermissionError" in caplog.text


async def test_the_accuracy_is_kept(hass: HomeAssistant, tmp_path: Path) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 69, JPEG, NOW, 86)

    again = await _loaded(hass)

    assert again.photos() == [SavedPhoto(UID, 69, NOW, "jpg", False, 86)]
    assert _stored(tmp_path)["photos"][0]["accuracy"] == 86


async def test_an_entry_without_an_accuracy_is_read(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    """The index of the first version of the photo saving has none."""
    _write_index(tmp_path, {"photos": [_entry()], "gone": []})
    _folder(tmp_path).mkdir(parents=True)
    (_folder(tmp_path) / f"{UID}.jpg").write_bytes(JPEG)

    store = await _loaded(hass)

    assert store.readable
    assert store.photos() == [SavedPhoto(UID, 49, NOW, "jpg", False, None)]
    await store.async_add(UID_2, 50, JPEG, NOW)
    assert [item["accuracy"] for item in _stored(tmp_path)["photos"]] == [None, None]


@pytest.mark.parametrize("accuracy", [None, 1, 100])
async def test_a_stored_accuracy_in_range_is_read(
    hass: HomeAssistant, tmp_path: Path, accuracy: int | None
) -> None:
    _write_index(tmp_path, {"photos": [_entry(accuracy=accuracy)], "gone": []})
    _folder(tmp_path).mkdir(parents=True)
    (_folder(tmp_path) / f"{UID}.jpg").write_bytes(JPEG)

    store = await _loaded(hass)

    assert store.get(UID).accuracy == accuracy


def _fail_writes(patched: pytest.MonkeyPatch) -> None:
    def fail(*_: Any) -> None:
        raise WriteError("disk full")

    patched.setattr(REAL_STORE_IO, "async_write", fail)


def _heard(store: PhotoStore) -> list[None]:
    calls: list[None] = []
    store.add_listener(lambda: calls.append(None))
    return calls


async def test_a_star_is_kept_over_a_load(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)

    assert await store.async_set_starred(UID, True) is True

    assert store.get(UID).starred
    assert (await _loaded(hass)).get(UID).starred
    assert f"Obstacle photo index {VACUUM[:6]}: a photo starred" in caplog.text
    assert UID not in caplog.text


async def test_unstarred_again_it_expires_with_the_next_prune(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW - 8 * DAY)
    await store.async_set_starred(UID, True)
    assert await store.async_prune(NOW, 7) == 0

    assert await store.async_set_starred(UID, False) is True

    assert await store.async_prune(NOW, 7) == 1
    assert f"Obstacle photo index {VACUUM[:6]}: a photo unstarred" in caplog.text


async def test_a_star_that_alone_keeps_the_photo_stays_when_asked(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The rule is that of the pruning: just in time goes, just too late stays."""
    store = await _loaded(hass)
    due = (NOW, 7)
    for uid, seen in ((UID, NOW - 7 * DAY), (UID_2, NOW - 7 * DAY - 1)):
        await store.async_add(uid, 49, JPEG, seen)
        await store.async_set_starred(uid, True)

    assert await store.async_set_starred(UID, False, unless_due=lambda: due) is True
    before = _stored(tmp_path)
    with pytest.raises(KeptByStarError):
        await store.async_set_starred(UID_2, False, unless_due=lambda: due)

    assert store.get(UID_2).starred
    assert _stored(tmp_path) == before
    assert await store.async_prune(*due) == 0
    # A star is never refused, nor the wish that changes nothing.
    assert await store.async_set_starred(UID_2, True, unless_due=lambda: due) is True
    assert await store.async_set_starred(UID_2, False) is True
    assert await store.async_set_starred(UID_2, False, unless_due=lambda: due) is True

    # Too many newer ones without a star count as well, those with one do not.
    monkeypatch.setattr(photo_store, "PHOTO_MAX_UNSTARRED", 1)
    await store.async_add(UID_3, 49, JPEG, NOW)
    await store.async_set_starred(UID_3, True)
    await store.async_set_starred(UID, True)
    assert await store.async_set_starred(UID, False, unless_due=lambda: due) is True
    await store.async_set_starred(UID, True)
    await store.async_set_starred(UID_3, False)
    with pytest.raises(KeptByStarError):
        await store.async_set_starred(UID, False, unless_due=lambda: due)


async def test_delete_removes_it_for_good(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    await store.async_add(UID_2, 49, PNG, NOW)

    assert await store.async_delete(UID) is True

    assert [photo.uid for photo in store.photos()] == [UID_2]
    assert _files(tmp_path) == {f"{UID_2}.png": PNG}
    assert _stored(tmp_path)["gone"] == [UID]
    assert await store.async_add(UID, 49, JPEG, NOW) is False
    assert f"Obstacle photo index {VACUUM[:6]}: a photo deleted" in caplog.text


async def test_a_star_that_cannot_be_written_changes_nothing(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    # A client that subscribed during the write saw the star: it hears it go.
    heard: list[bool] = []
    store.add_listener(lambda: heard.append(store.get(UID).starred))

    with monkeypatch.context() as patched:
        _fail_writes(patched)
        with pytest.raises(OSError, match="index cannot be written"):
            await store.async_set_starred(UID, True)

    assert not store.get(UID).starred
    assert heard == [False]
    await store.async_flush()
    assert _stored(tmp_path)["photos"][0]["starred"] is False


async def test_a_delete_that_cannot_be_written_changes_nothing(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    for uid in (UID, UID_2, UID_3):
        await store.async_add(uid, 49, JPEG, NOW)
    # A client that subscribed during the write missed the photo: it hears it back.
    heard: list[bool] = []
    store.add_listener(lambda: heard.append(store.get(UID_2) is not None))

    with monkeypatch.context() as patched:
        _fail_writes(patched)
        with pytest.raises(OSError, match="index cannot be written"):
            await store.async_delete(UID_2)

    assert store.get(UID_2) is not None
    assert store.path(UID_2) is not None
    assert heard == [True]
    await store.async_flush()
    assert [item["uid"] for item in _stored(tmp_path)["photos"]] == [UID, UID_2, UID_3]
    assert _stored(tmp_path)["gone"] == []
    assert f"{UID_2}.jpg" in _files(tmp_path)


async def test_a_deleted_file_that_stays_goes_with_the_next_prune(
    hass: HomeAssistant, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)

    def refuse(self: Path, missing_ok: bool = False) -> None:
        raise PermissionError

    with monkeypatch.context() as patched:
        patched.setattr(Path, "unlink", refuse)
        assert await store.async_delete(UID) is True
    assert f"{UID}.jpg" in _files(tmp_path)

    await store.async_prune(NOW, 7)

    assert _files(tmp_path) == {}


async def test_a_deleted_starred_photo_loses_its_other_files_at_the_next_load(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    await store.async_set_starred(UID, True)
    (_folder(tmp_path) / f"{UID}.png").write_bytes(PNG)

    await store.async_delete(UID)
    await _loaded(hass)

    assert _files(tmp_path) == {}


async def test_a_starred_photo_without_its_file_can_be_deleted(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    await store.async_set_starred(UID, True)
    (_folder(tmp_path) / f"{UID}.jpg").unlink()
    again = await _loaded(hass)
    assert again.path(UID) is None

    assert await again.async_delete(UID) is True

    assert _stored(tmp_path) == {"photos": [], "gone": [UID]}


async def test_star_and_delete_of_an_unknown_photo_change_nothing(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    calls = _heard(store)

    assert await store.async_set_starred(UID_2, True) is False
    assert await store.async_delete(UID_2) is False

    assert calls == []
    assert _stored(tmp_path)["gone"] == []


async def test_star_and_delete_need_a_readable_index(hass: HomeAssistant) -> None:
    store = PhotoStore(hass, VACUUM)

    assert await store.async_set_starred(UID, True) is False
    assert await store.async_delete(UID) is False


async def test_listeners_hear_each_change_and_only_changes(
    hass: HomeAssistant,
) -> None:
    store = PhotoStore(hass, VACUUM)
    calls: list[None] = []
    remove = store.add_listener(lambda: calls.append(None))

    await store.async_load()
    assert len(calls) == 1
    await store.async_add(UID, 49, JPEG, NOW)
    await store.async_add(UID, 49, JPEG, NOW)
    assert len(calls) == 2
    await store.async_set_starred(UID, True)
    await store.async_set_starred(UID, True)
    assert len(calls) == 3
    await store.async_set_starred(UID, False)
    await store.async_prune(NOW, 7)
    assert len(calls) == 4
    await store.async_prune(NOW + 8 * DAY, 7)
    assert len(calls) == 5
    await store.async_add(UID_2, 49, JPEG, NOW)
    await store.async_delete(UID_2)
    assert len(calls) == 7

    remove()
    # A second removal is harmless.
    remove()
    await store.async_add(UID_3, 49, JPEG, NOW)
    assert len(calls) == 7


async def test_a_load_that_changes_nothing_tells_nobody(
    hass: HomeAssistant,
) -> None:
    store = await _loaded(hass)
    await store.async_add(UID, 49, JPEG, NOW)
    calls = _heard(store)

    await store.async_load()

    assert calls == []


async def test_a_failing_listener_stops_nothing(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    store = await _loaded(hass)

    def fail() -> None:
        raise KeyError(UID)

    store.add_listener(fail)
    calls = _heard(store)

    assert await store.async_add(UID, 49, JPEG, NOW) is True

    assert len(calls) == 1
    assert (
        f"Obstacle photo index {VACUUM[:6]}: a listener failed: KeyError" in caplog.text
    )
    assert UID not in caplog.text
