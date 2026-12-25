"""The view that serves the kept map of a past clean, to signed-in users only."""

from __future__ import annotations

import logging
from datetime import timedelta
from http import HTTPStatus
from pathlib import Path

import pytest
from homeassistant.components.http.auth import async_sign_path
from homeassistant.core import HomeAssistant

from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import CleanRecordDetail
from custom_components.roborock_dashboard.past_map_view import past_map_url
from tests.entity_helpers import manager_of
from tests.integration.test_setup import _coordinator
from tests.photo_helpers import DUID, VACUUM, setup_integration

PACKAGE = "custom_components.roborock_dashboard"
RECORD = 1_700_090_000
OTHER = 1_700_000_000
PNG = b"\x89PNG\r\n\x1a\n not a real map"
WALL = 1_800_000_000.0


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


async def _manager(hass: HomeAssistant, make_roborock_entry) -> VacuumManager:
    """A manager whose history holds ``RECORD`` and ``OTHER``; ``RECORD`` has a map."""
    make_roborock_entry([_coordinator(DUID)])
    manager = manager_of(await setup_integration(hass), DUID)
    manager.coordinator.properties_api.clean_summary.records = [RECORD, OTHER]
    manager.history.async_observe()
    for record_id in (RECORD, OTHER):
        manager.history._add(record_id, CleanRecordDetail(begin=record_id), False)
    assert await manager.past_maps.async_add(RECORD, PNG, None, WALL)
    return manager


def test_the_url_is_a_bare_path() -> None:
    # Home Assistant signs only a path without a query.
    assert past_map_url("v", 7) == "/api/roborock_dashboard/past_map/v/7"


async def test_view_serves_signed_in_only(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_client,
    hass_client_no_auth,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A card with an old link must not look like someone guessing a password."""
    await _manager(hass, make_roborock_entry)
    url = past_map_url(VACUUM, RECORD)

    signed_in = await (await hass_client()).get(url)
    assert signed_in.status == HTTPStatus.OK
    assert signed_in.content_type == "image/png"
    assert signed_in.headers["Cache-Control"] == "private"
    assert signed_in.headers["X-Content-Type-Options"] == "nosniff"
    assert await signed_in.read() == PNG

    client = await hass_client_no_auth()
    signed = async_sign_path(hass, url, timedelta(hours=1), use_content_user=True)
    expired = async_sign_path(hass, url, timedelta(hours=-1), use_content_user=True)
    assert (await client.get(signed)).status == HTTPStatus.OK
    for refused in (url, f"{url}?authSig=forged", expired):
        caplog.clear()
        response = await client.get(refused)
        # Never 401 or 403: an old link is no failed login.
        assert response.status == HTTPStatus.NOT_FOUND, refused
        assert PNG not in await response.read()
        assert "Past map not served: not signed in" in _ours(caplog)
        assert "authSig" not in _ours(caplog)
        assert not [
            record
            for record in caplog.records
            if record.name == "homeassistant.components.http.ban"
        ]
        assert "invalid authentication" not in caplog.text


async def test_view_only_reads(
    hass: HomeAssistant, make_roborock_entry, hass_client
) -> None:
    await _manager(hass, make_roborock_entry)
    client = await hass_client()

    for method in (client.post, client.put, client.delete):
        response = await method(past_map_url(VACUUM, RECORD))
        assert response.status == HTTPStatus.METHOD_NOT_ALLOWED


async def test_view_404_reasons_log_no_path(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_client,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager = await _manager(hass, make_roborock_entry)
    # A map of a record the history holds, whose file is gone since the load.
    assert await manager.past_maps.async_add(OTHER, PNG, None, WALL)
    path = manager.past_maps.path(OTHER)
    assert path is not None
    path.unlink()
    client = await hass_client()
    known = f"/api/roborock_dashboard/past_map/{VACUUM}"

    for url, reason in (
        (f"/api/roborock_dashboard/past_map/{'0' * 16}/{RECORD}", "unknown vacuum"),
        (f"{known}/abc", "bad record id"),
        (f"{known}/-{RECORD}", "bad record id"),
        (f"{known}/{RECORD}.5", "bad record id"),
        (f"{known}/{'9' * 30}", "bad record id"),
        (f"{known}/{OTHER + 1}", "record gone"),
        (f"{known}/{OTHER}", "FileNotFoundError"),
    ):
        caplog.clear()
        response = await client.get(url)
        assert response.status == HTTPStatus.NOT_FOUND, url
        assert f"Past map not served: {reason}" in _ours(caplog), url
        logged = _ours(caplog)
        assert str(RECORD) not in logged
        assert str(OTHER) not in logged
        assert DUID not in logged
        assert str(tmp_path) not in logged
        assert ".png" not in logged


async def test_view_404_for_a_record_without_a_map(
    hass: HomeAssistant, make_roborock_entry, hass_client, caplog
) -> None:
    manager = await _manager(hass, make_roborock_entry)
    assert manager.history.get(OTHER) is not None
    assert manager.past_maps.get(OTHER) is None

    response = await (await hass_client()).get(past_map_url(VACUUM, OTHER))

    assert response.status == HTTPStatus.NOT_FOUND
    assert "Past map not served: no such map" in _ours(caplog)


async def test_view_404_for_a_patrol(
    hass: HomeAssistant, make_roborock_entry, hass_client, caplog
) -> None:
    """A version before the patrols had a list of their own kept their maps."""
    manager = await _manager(hass, make_roborock_entry)
    patrol = CleanRecordDetail(begin=RECORD, raw_clean_type=5)
    manager.history._cache.records[RECORD] = patrol
    assert manager.past_maps.path(RECORD) is not None

    response = await (await hass_client()).get(past_map_url(VACUUM, RECORD))

    assert response.status == HTTPStatus.NOT_FOUND
    assert PNG not in await response.read()
    assert "Past map not served: a patrol" in _ours(caplog)


async def test_map_not_served_when_the_record_turns_out_a_patrol(
    hass: HomeAssistant, make_roborock_entry, hass_client, caplog, monkeypatch
) -> None:
    """A new read of the record may tell its type while the file is read."""
    manager = await _manager(hass, make_roborock_entry)
    patrol = CleanRecordDetail(begin=RECORD, raw_clean_type=5)
    real = Path.read_bytes

    def telling(path: Path) -> bytes:
        content = real(path)
        manager.history._cache.records[RECORD] = patrol
        return content

    monkeypatch.setattr(Path, "read_bytes", telling)
    response = await (await hass_client()).get(past_map_url(VACUUM, RECORD))

    assert response.status == HTTPStatus.NOT_FOUND
    assert PNG not in await response.read()
    assert "Past map not served: a patrol" in _ours(caplog)


async def test_map_not_served_when_the_record_is_gone(
    hass: HomeAssistant, make_roborock_entry, hass_client, caplog
) -> None:
    """Pruning only runs at the start: the view checks the history itself."""
    manager = await _manager(hass, make_roborock_entry)
    client = await hass_client()
    url = past_map_url(VACUUM, RECORD)
    assert (await client.get(url)).status == HTTPStatus.OK

    # The history drops the record; the file and the index still hold the map.
    manager.history._cache.records.pop(RECORD)
    assert manager.past_maps.get(RECORD) is not None
    caplog.clear()
    response = await client.get(url)

    assert response.status == HTTPStatus.NOT_FOUND
    assert PNG not in await response.read()
    assert "Past map not served: record gone" in _ours(caplog)


async def test_view_404_once_the_integration_is_unloaded(
    hass: HomeAssistant, make_roborock_entry, hass_client
) -> None:
    await _manager(hass, make_roborock_entry)
    entries = hass.config_entries.async_loaded_entries("roborock_dashboard")
    client = await hass_client()

    assert await hass.config_entries.async_unload(entries[0].entry_id)

    response = await client.get(past_map_url(VACUUM, RECORD))
    assert response.status == HTTPStatus.NOT_FOUND


@pytest.mark.parametrize(
    ("digits", "status"), [(12, HTTPStatus.OK), (13, HTTPStatus.NOT_FOUND)]
)
async def test_the_id_may_have_twelve_digits_and_no_more(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_client,
    caplog: pytest.LogCaptureFixture,
    digits: int,
    status: HTTPStatus,
) -> None:
    manager = await _manager(hass, make_roborock_entry)
    long_id = 10 ** (digits - 1)
    # Kept, and in the history: only the length of the id decides.
    manager.coordinator.properties_api.clean_summary.records = [long_id]
    manager.history._add(long_id, CleanRecordDetail(begin=long_id), False)
    assert await manager.past_maps.async_add(long_id, PNG, None, WALL)
    caplog.clear()
    response = await (await hass_client()).get(past_map_url(VACUUM, long_id))
    assert response.status == status
    if status is HTTPStatus.NOT_FOUND:
        assert "Past map not served: bad record id" in _ours(caplog)


async def test_map_not_served_when_the_record_leaves_during_the_read(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_client,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A new record may evict this one while the file is read."""
    manager = await _manager(hass, make_roborock_entry)
    real = Path.read_bytes

    def evicting(path: Path) -> bytes:
        content = real(path)
        manager.history._cache.records.pop(RECORD, None)
        return content

    monkeypatch.setattr(Path, "read_bytes", evicting)
    caplog.clear()
    response = await (await hass_client()).get(past_map_url(VACUUM, RECORD))

    assert response.status == HTTPStatus.NOT_FOUND
    assert PNG not in await response.read()
    assert "Past map not served: record gone" in _ours(caplog)
