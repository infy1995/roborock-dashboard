"""The view that serves a saved obstacle photo, to signed-in users only."""

from __future__ import annotations

import logging
from datetime import timedelta
from http import HTTPStatus
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.components.http.auth import async_sign_path
from homeassistant.core import HomeAssistant

from custom_components.roborock_dashboard import photos as photos_module
from custom_components.roborock_dashboard.const import PHOTO_HELD_SECONDS
from custom_components.roborock_dashboard.photo_view import photo_url
from tests.integration.test_setup import _coordinator
from tests.photo_helpers import (
    DUID,
    JPG,
    PNG,
    UIDS,
    VACUUM,
    folder,
    photo,
    seed,
    seen_at,
    setup_integration,
)

PACKAGE = "custom_components.roborock_dashboard"
UNKNOWN_UID = "0" * 20


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


def _ours(caplog: pytest.LogCaptureFixture) -> str:
    """Return what the integration logged."""
    return "\n".join(
        record.getMessage()
        for record in caplog.records
        if record.name.startswith(PACKAGE)
    )


def test_photo_url_is_a_bare_path() -> None:
    # Home Assistant signs only a path without a query.
    assert photo_url("v", "u") == "/api/roborock_dashboard/photo/v/u"


async def test_view_serves_the_photo(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_client,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seen = seen_at(1, 12, 0)
    seed(
        hass,
        hass_storage,
        [photo(UIDS[0], seen), photo(UIDS[1], seen, extension="png")],
    )
    await setup_integration(hass)
    client = await hass_client()

    for uid, content, content_type in (
        (UIDS[0], JPG, "image/jpeg"),
        (UIDS[1], PNG, "image/png"),
    ):
        response = await client.get(photo_url(VACUUM, uid))
        assert response.status == HTTPStatus.OK
        assert response.content_type == content_type
        assert response.headers["Cache-Control"] == "private"
        assert response.headers["X-Content-Type-Options"] == "nosniff"
        assert await response.read() == content


async def test_old_url_with_a_size_is_not_served(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_client,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    await setup_integration(hass)
    client = await hass_client()

    for size in ("small", "large"):
        response = await client.get(f"{photo_url(VACUUM, UIDS[0])}/{size}")
        assert response.status == HTTPStatus.NOT_FOUND
        assert JPG not in await response.read()


async def test_view_needs_auth_and_counts_no_failed_login(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_client_no_auth,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A card with an old link must not look like someone guessing a password."""
    make_roborock_entry([_coordinator(DUID)])
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    await setup_integration(hass)
    client = await hass_client_no_auth()
    url = photo_url(VACUUM, UIDS[0])
    signed = async_sign_path(hass, url, timedelta(hours=1), use_content_user=True)
    expired = async_sign_path(hass, url, timedelta(hours=-1), use_content_user=True)
    assert (await client.get(signed)).status == HTTPStatus.OK

    for refused in (
        url,
        f"{url}?authSig=forged",
        expired,
        signed.replace(UIDS[0], UNKNOWN_UID),
        photo_url(VACUUM, UNKNOWN_UID),
    ):
        caplog.clear()
        response = await client.get(refused)
        assert response.status == HTTPStatus.NOT_FOUND, refused
        assert JPG not in await response.read()
        assert "Obstacle photo not served: not signed in" in _ours(caplog)
        assert UIDS[0] not in _ours(caplog)
        assert "authSig" not in _ours(caplog)
        # Home Assistant's ban part warns, quoting the link, for a failed login.
        assert not [
            record
            for record in caplog.records
            if record.name == "homeassistant.components.http.ban"
        ]
        assert "invalid authentication" not in caplog.text


async def test_view_only_reads(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_client,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    await setup_integration(hass)
    client = await hass_client()

    for method in (client.post, client.put, client.delete):
        response = await method(photo_url(VACUUM, UIDS[0]))
        assert response.status == HTTPStatus.METHOD_NOT_ALLOWED
    assert (folder(hass) / f"{UIDS[0]}.jpg").is_file()


async def test_view_404(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_client,
    caplog: pytest.LogCaptureFixture,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    # Starred, so it stays although its file is gone.
    seed(
        hass,
        hass_storage,
        [photo(UIDS[0], seen_at(1, 12, 0)), photo(UIDS[1], 0, starred=True)],
        without=(f"{UIDS[1]}.jpg",),
    )
    await setup_integration(hass)
    client = await hass_client()

    for vacuum, uid, reason in (
        ("0" * 16, UIDS[0], "unknown vacuum"),
        ("nonsense", UIDS[0], "unknown vacuum"),
        (VACUUM, UNKNOWN_UID, "no such file"),
        (VACUUM, "..%5C..%5Csecrets.yaml", "no such file"),
        (VACUUM, UIDS[1], "no such file"),
    ):
        caplog.clear()
        url = f"/api/roborock_dashboard/photo/{vacuum}/{uid}"
        response = await client.get(url)
        assert response.status == HTTPStatus.NOT_FOUND, url
        assert f"Obstacle photo not served: {reason}" in _ours(caplog)
        assert uid not in _ours(caplog)
        assert DUID not in _ours(caplog)


@pytest.mark.parametrize(
    "tail",
    [
        "..%2F..",
        f"{UIDS[0]}/..%2F..%2Fsecrets.yaml",
        "..%2F..%2F..%2Fsecrets.yaml",
    ],
)
async def test_view_refuses_a_path_out_of_the_folder(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_client,
    tail: str,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    await hass.async_add_executor_job(
        Path(hass.config.path("secrets.yaml")).write_text, "not for anyone"
    )
    await setup_integration(hass)
    client = await hass_client()

    response = await client.get(f"/api/roborock_dashboard/photo/{VACUUM}/{tail}")
    # Home Assistant's own filter answers 400 before any view sees such a path.
    assert response.status == HTTPStatus.BAD_REQUEST
    assert b"not for anyone" not in await response.read()


async def test_view_404_for_a_pruned_photo(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_client,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seen = seen_at(3, 12, 0)
    seed(hass, hass_storage, [photo(UIDS[0], seen)])
    entry = await setup_integration(hass)
    client = await hass_client()
    url = photo_url(VACUUM, UIDS[0])
    assert (await client.get(url)).status == HTTPStatus.OK

    await entry.runtime_data[0].photos.store.async_prune(seen + 2 * 86400, 1)

    assert (await client.get(url)).status == HTTPStatus.NOT_FOUND


async def test_view_404_for_a_file_gone_since_the_load(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_client,
    caplog: pytest.LogCaptureFixture,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    await setup_integration(hass)
    client = await hass_client()
    (folder(hass) / f"{UIDS[0]}.jpg").unlink()

    response = await client.get(photo_url(VACUUM, UIDS[0]))

    assert response.status == HTTPStatus.NOT_FOUND
    assert "Obstacle photo not served: FileNotFoundError" in _ours(caplog)
    assert UIDS[0] not in _ours(caplog)


async def test_view_404_for_a_starred_photo_without_files(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_client,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seed(
        hass,
        hass_storage,
        [photo(UIDS[0], seen_at(1, 12, 0), starred=True)],
        without=(f"{UIDS[0]}.jpg",),
    )
    # A picture of the id that the entry does not name is not served either.
    folder(hass).mkdir(parents=True, exist_ok=True)
    (folder(hass) / f"{UIDS[0]}.png").write_bytes(b"\x89PNG\r\n\x1a\n picture")
    await setup_integration(hass)
    client = await hass_client()

    response = await client.get(photo_url(VACUUM, UIDS[0]))
    assert response.status == HTTPStatus.NOT_FOUND


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """The clock by which the pictures in memory get old."""
    fake = SimpleNamespace(now=5000.0)
    fake.monotonic = lambda: fake.now
    fake.time = lambda: 1_800_000_000.0
    monkeypatch.setattr(photos_module, "time", fake)
    return fake


async def test_view_serves_a_photo_held_in_memory(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_client,
    hass_client_no_auth,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A picture a tap asked for and did not save, for a short while."""
    make_roborock_entry([_coordinator(DUID)])
    entry = await setup_integration(hass)
    photos = entry.runtime_data[0].photos
    photos._hold(UIDS[0], JPG, "saving off")
    photos._hold(UIDS[1], PNG, "saving off")
    client = await hass_client()
    for uid, content, content_type in (
        (UIDS[0], JPG, "image/jpeg"),
        (UIDS[1], PNG, "image/png"),
    ):
        response = await client.get(photo_url(VACUUM, uid))
        assert response.status == HTTPStatus.OK
        assert response.content_type == content_type
        assert response.headers["Cache-Control"] == "private"
        assert await response.read() == content
    # Nothing was written for it.
    assert not folder(hass).exists()

    url = photo_url(VACUUM, UIDS[0])
    no_auth = await hass_client_no_auth()
    signed = async_sign_path(hass, url, timedelta(hours=1), use_content_user=True)
    assert (await no_auth.get(signed)).status == HTTPStatus.OK
    assert (await no_auth.get(url)).status == HTTPStatus.NOT_FOUND

    clock.now += PHOTO_HELD_SECONDS + 1
    caplog.clear()
    response = await client.get(url)
    assert response.status == HTTPStatus.NOT_FOUND
    assert "Obstacle photo not served: no such file" in _ours(caplog)
    assert (await no_auth.get(signed)).status == HTTPStatus.NOT_FOUND
    assert all(uid not in _ours(caplog) for uid in UIDS)


async def test_view_404_for_a_photo_in_memory_after_the_unload(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_client,
    clock: SimpleNamespace,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    entry = await setup_integration(hass)
    photos = entry.runtime_data[0].photos
    photos._hold(UIDS[0], JPG, "saving off")
    client = await hass_client()
    assert (await client.get(photo_url(VACUUM, UIDS[0]))).status == HTTPStatus.OK

    assert await hass.config_entries.async_unload(entry.entry_id)

    response = await client.get(photo_url(VACUUM, UIDS[0]))
    assert response.status == HTTPStatus.NOT_FOUND
    assert photos.held(UIDS[0]) is None


async def test_view_404_once_the_integration_is_unloaded(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_client,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    entry = await setup_integration(hass)
    client = await hass_client()

    assert await hass.config_entries.async_unload(entry.entry_id)

    response = await client.get(photo_url(VACUUM, UIDS[0]))
    assert response.status == HTTPStatus.NOT_FOUND
