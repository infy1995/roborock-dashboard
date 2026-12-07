"""Saved obstacle photos for the tests of the view and of the media source.

The index and the files are written before the integration is set up, so that it
loads them as it does after a restart, starred ones too. The "pictures" are a few
made-up bytes.
"""

from __future__ import annotations

from dataclasses import asdict, replace
from datetime import datetime, time, timedelta
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard.const import DOMAIN, PHOTO_STORAGE_VERSION
from custom_components.roborock_dashboard.photo_store import (
    SavedPhoto,
    photo_uid,
    vacuum_hash,
)

DUID = "fake-duid-media-1234"
VACUUM = vacuum_hash(DUID)
JPG = b"\xff\xd8\xff not a real picture"
PNG = b"\x89PNG\r\n\x1a\n not a real picture"
LARGE_JPG = b"\xff\xd8\xff not a real large picture"
UIDS = tuple(photo_uid(f"FAKEPHOTO-{number}") for number in range(5))


def seen_at(days_ago: int, hour: int, minute: int) -> int:
    """Unix seconds of that local time, some days before today."""
    day = dt_util.now().date() - timedelta(days=days_ago)
    local = datetime.combine(day, time(hour, minute), dt_util.get_default_time_zone())
    return int(local.timestamp())


def day_of(seen: int) -> str:
    return dt_util.as_local(dt_util.utc_from_timestamp(seen)).date().isoformat()


def photo(uid: str, seen: int, code: int | None = 49, **changes: Any) -> SavedPhoto:
    """An entry: unstarred, a small jpg, the large picture not tried."""
    return replace(SavedPhoto(uid, code, seen, "jpg", None, False), **changes)


def folder(hass: HomeAssistant, vacuum: str = VACUUM) -> Path:
    return Path(hass.config.path(DOMAIN, "photos", vacuum))


def seed(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    photos: list[SavedPhoto],
    *,
    vacuum: str = VACUUM,
    without: tuple[str, ...] = (),
) -> None:
    """Write the index and the files; ``without`` names files to leave out."""
    key = f"{DOMAIN}.photos.{vacuum}"
    hass_storage[key] = {
        "version": PHOTO_STORAGE_VERSION,
        "key": key,
        "data": {"photos": [asdict(item) for item in photos], "gone": []},
    }
    path = folder(hass, vacuum)
    path.mkdir(parents=True, exist_ok=True)
    for item in photos:
        files = {f"{item.uid}-small.{item.small}": item.small}
        if item.large:
            files[f"{item.uid}-large.{item.large}"] = str(item.large)
        for name, extension in files.items():
            if name in without:
                continue
            if extension == "png":
                content = PNG
            else:
                content = LARGE_JPG if "-large." in name else JPG
            (path / name).write_bytes(content)


async def setup_integration(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry
