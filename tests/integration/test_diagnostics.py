"""The diagnostics that can be downloaded from the integration's page."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from dataclasses import replace
from datetime import datetime, time
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import PropertyMock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.setup import async_setup_component
from pytest_homeassistant.common import MockConfigEntry
from pytest_homeassistant.typing import ClientSessionGenerator
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard import diagnostics as diagnostics_module
from custom_components.roborock_dashboard.clean_rows import CleanRow
from custom_components.roborock_dashboard.const import (
    CLEAN_ROWS_STORAGE_VERSION,
    CONF_SAVE_PHOTOS,
    DOMAIN,
    PAST_MAP_STORAGE_VERSION,
    PHOTO_STORAGE_VERSION,
    STORAGE_VERSION,
    WET_DRY_STORAGE_VERSION,
)
from custom_components.roborock_dashboard.history import CleanHistory
from custom_components.roborock_dashboard.history_file import history_store_key
from custom_components.roborock_dashboard.layer_store import LayerStore
from custom_components.roborock_dashboard.live import (
    NextClean,
    ScheduleEntry,
    ScheduleRoom,
    ScheduleView,
)
from custom_components.roborock_dashboard.parsing import CleanRecordDetail
from custom_components.roborock_dashboard.parsing.schedules import Weekly
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.wet_dry_manager import (
    async_get_wet_dry_managers,
)
from tests.integration.test_control_order import FEATURES
from tests.integration.test_setup import _coordinator, _setup_ours
from tests.integration.test_wet_dry_source import push
from tests.live_helpers import ACTIVE, IDLE, FakeStatus, make_properties_api
from tests.photo_helpers import DUID, UIDS, VACUUM, photo, seed, seen_at
from tests.photo_robot import IDS, OLDER, Setup
from tests.wet_dry_helpers import WET_DRY_MODEL, wet_dry_coordinator

MANIFEST = (
    Path(__file__).parents[2]
    / "custom_components"
    / "roborock_dashboard"
    / "manifest.json"
)
RECORD_ID = 1_700_000_123
ROOM = "Fake Secret Kitchen"
DEVICE_NAME = "Fake Bedroom Vacuum"
MODEL = "roborock.vacuum.fake1"
SERIAL = "FAKESERIAL123"
# Core names the entities after the device: event.fake_bedroom_vacuum_clean_timeline.
ENTITY_SLUG = "fake_bedroom_vacuum"
OPTIONS = {
    "retention_cleans": 30,
    "save_obstacle_photos": False,
    "photo_retention_days": 7,
    "keep_past_maps": True,
    "change_device_settings": "all",
    "change_camera_settings": "admins",
}


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


def _version() -> str:
    return str(json.loads(MANIFEST.read_text())["version"])


def _seed_history(hass_storage: dict[str, Any]) -> None:
    key = history_store_key(DUID)
    hass_storage[key] = {
        "version": STORAGE_VERSION,
        "key": key,
        "data": {
            "records": [
                {
                    "id": RECORD_ID,
                    "record": CleanRecordDetail(begin=RECORD_ID).to_dict(),
                    "timeline": [],
                }
            ],
            "known": [RECORD_ID],
            "reread": [],
        },
    }


def _unreadable(hass_storage: dict[str, Any], kind: str, version: int) -> None:
    """A store of a later version, which this one cannot read."""
    key = f"{DOMAIN}.{kind}.{VACUUM}"
    hass_storage[key] = {"version": version + 1, "key": key, "data": {}}


async def _setup(
    hass: HomeAssistant, make_roborock_entry: Any, options: dict[str, Any]
) -> MockConfigEntry:
    """Our entry on a core entry with one vacuum that knows a room name."""
    api = make_properties_api(
        FakeStatus(**IDLE),
        home=SimpleNamespace(
            current_map_data=SimpleNamespace(
                rooms=[SimpleNamespace(segment_id=16, raw_name=ROOM)]
            )
        ),
    )
    api.clean_summary.records = [RECORD_ID]
    coordinator = _coordinator(DUID, properties_api=api)
    coordinator.last_update_success = True
    coordinator.device.device_info = SimpleNamespace(share=False)
    core = make_roborock_entry([coordinator])
    dr.async_get(hass).async_get_or_create(
        config_entry_id=core.entry_id,
        identifiers={("roborock", DUID)},
        name=DEVICE_NAME,
        model=MODEL,
        serial_number=SERIAL,
    )
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def _download(
    hass: HomeAssistant, hass_client: ClientSessionGenerator, entry: MockConfigEntry
) -> tuple[dict[str, Any], str]:
    """Return our part of the download and the text of the whole file."""
    assert await async_setup_component(hass, "diagnostics", {})
    client = await hass_client()
    response = await client.get(f"/api/diagnostics/config_entry/{entry.entry_id}")
    assert response.status == 200
    whole = await response.json()
    data = whole["data"]
    assert isinstance(data, dict)
    return data, json.dumps(whole)


async def _seeded_download(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_storage: dict[str, Any],
    make_roborock_entry: Any,
) -> tuple[dict[str, Any], str]:
    """The download of an entry with one vacuum, a record and three saved photos."""
    _seed_history(hass_storage)
    seed(
        hass,
        hass_storage,
        [
            photo(UIDS[0], seen_at(1, 10, 0), starred=True),
            photo(UIDS[1], seen_at(1, 11, 0)),
            photo(UIDS[2], seen_at(1, 12, 0), starred=True),
        ],
    )
    entry = await _setup(hass, make_roborock_entry, {CONF_SAVE_PHOTOS: True})
    manager = entry.runtime_data[0]
    # What must not leak is really there.
    assert manager.live.rooms == {16: ROOM}
    assert manager.history.get(RECORD_ID) is not None
    assert manager.photos.store.knows(UIDS[0])
    assert hass.states.get(f"event.{ENTITY_SLUG}_clean_timeline") is not None

    return await _download(hass, hass_client, entry)


async def test_the_diagnostics_of_a_set_up_entry(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_storage: dict[str, Any],
    make_roborock_entry: Any,
) -> None:
    data, _ = await _seeded_download(
        hass, hass_client, hass_storage, make_roborock_entry
    )

    assert data == {
        "version": _version(),
        "state": "loaded",
        "options": {**OPTIONS, "save_obstacle_photos": True},
        "core_entries": [{"state": "loaded", "disabled": False}],
        "wet_dry": {},
        "vacuums": {
            VACUUM[:6]: {
                "short_id": "...1234",
                "model": MODEL,
                "features": {
                    "live": True,
                    "history_timelines": True,
                    "dust_count": False,
                    "photos": False,
                    "patrol_photos": False,
                    "past_maps": False,
                    "clean_order": False,
                    "room_settings": False,
                },
                "shared": False,
                "live": {
                    "supported": True,
                    "cleaning": False,
                    "state": "charging",
                    "events": 0,
                    "core_update_success": True,
                },
                "map_drawing": {"none": "no_map"},
                "history": {
                    "readable": True,
                    "complete": True,
                    "records": 1,
                    "listed": 1,
                },
                "photos": {
                    "supported": False,
                    "save": True,
                    "capture_off": False,
                    "capture_source": None,
                    "camera_status": None,
                    "pause_level": None,
                    "pause_seconds_left": None,
                    "maps_stopped": False,
                    "has_saved": True,
                    "store_readable": True,
                    "saved": 3,
                    "starred": 2,
                },
                "past_maps": {"keep": True, "readable": True, "count": 0},
                "layers": {
                    "readable": True,
                    "count": 0,
                    "stopped": False,
                    "back_reads_stopped": False,
                },
                "clean_rows": {"readable": True, "count": 1},
                "statistics": {"weeks": 8, "months": 8},
                "device_settings": {"read": 0, "unread": 0},
                "schedules": None,
                "job_in_flight": None,
            }
        },
    }


async def test_the_diagnostics_tell_that_the_robot_has_settings_of_rooms(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    entry = await _setup(hass, make_roborock_entry, {})
    monkeypatch.setattr(entry.runtime_data[0].source, "features", lambda: FEATURES)

    data, _ = await _download(hass, hass_client, entry)

    assert data["vacuums"][VACUUM[:6]]["features"]["room_settings"] is True


async def test_nothing_identifying_is_in_the_download(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_storage: dict[str, Any],
    make_roborock_entry: Any,
) -> None:
    data, text = await _seeded_download(
        hass, hass_client, hass_storage, make_roborock_entry
    )

    for secret in (
        DUID,
        ROOM,
        DEVICE_NAME,
        SERIAL,
        str(RECORD_ID),
        *UIDS[:3],
        ENTITY_SLUG,
    ):
        assert secret not in text
    # No date or time of a record, in any form: our part only, as Home Assistant's
    # own part is not ours to keep clean.
    ours = json.dumps(data)
    assert not re.search(r"\d{4}-\d{2}-\d{2}", ours)
    assert not re.search(r"\b1[0-9]{9}\b", ours)


async def test_a_retrying_entry_lists_the_core_entries_and_no_vacuum(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry,
) -> None:
    make_roborock_entry([], state=ConfigEntryState.SETUP_ERROR)
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.SETUP_RETRY

    data, _ = await _download(hass, hass_client, entry)

    assert data == {
        "version": _version(),
        "state": "setup_retry",
        "options": OPTIONS,
        "core_entries": [{"state": "setup_error", "disabled": False}],
        "vacuums": {},
        "wet_dry": {},
    }


async def test_unreadable_stores_have_no_counts(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_storage: dict[str, Any],
    make_roborock_entry: Any,
) -> None:
    _unreadable(hass_storage, "photos", PHOTO_STORAGE_VERSION)
    _unreadable(hass_storage, "maps", PAST_MAP_STORAGE_VERSION)
    _unreadable(hass_storage, "cleans", CLEAN_ROWS_STORAGE_VERSION)
    key = history_store_key(DUID)
    hass_storage[key] = {"version": STORAGE_VERSION + 1, "key": key, "data": {}}
    entry = await _setup(hass, make_roborock_entry, {})

    data, _ = await _download(hass, hass_client, entry)

    vacuum = data["vacuums"][VACUUM[:6]]
    assert vacuum["history"]["readable"] is False
    assert vacuum["photos"]["store_readable"] is False
    assert vacuum["photos"]["saved"] is None
    assert vacuum["photos"]["starred"] is None
    assert vacuum["past_maps"] == {"keep": True, "readable": False, "count": None}
    assert vacuum["clean_rows"] == {"readable": False, "count": None}
    assert vacuum["statistics"] is None


async def test_the_layers_show_only_flags_and_a_count(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry: Any,
) -> None:
    entry = await _setup(hass, make_roborock_entry, {})
    manager = entry.runtime_data[0]
    assert await manager.layers.async_write(1_700_000_000, b"")
    manager.photos.layer_run.stopped = True
    manager.photos.layer_run.reads_stopped = True

    data, text = await _download(hass, hass_client, entry)

    layers = data["vacuums"][VACUUM[:6]]["layers"]
    assert layers == {
        "readable": True,
        "count": 1,
        "stopped": True,
        "back_reads_stopped": True,
    }
    assert "1700000000" not in text
    with patch.object(LayerStore, "readable", False):
        data, _ = await _download(hass, hass_client, entry)
    assert data["vacuums"][VACUUM[:6]]["layers"] == {
        "readable": False,
        "count": None,
        "stopped": True,
        "back_reads_stopped": True,
    }


async def test_the_clean_rows_show_only_a_flag_and_a_count(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry: Any,
) -> None:
    entry = await _setup(hass, make_roborock_entry, {})
    assert entry.runtime_data[0].clean_rows.upsert([CleanRow(id=RECORD_ID)]) == (1, 0)

    data, text = await _download(hass, hass_client, entry)

    assert data["vacuums"][VACUUM[:6]]["clean_rows"] == {
        "readable": True,
        "count": 1,
    }
    assert str(RECORD_ID) not in text


async def test_the_schedules_show_only_flags_and_counts(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    entry = await _setup(hass, make_roborock_entry, {})
    manager = entry.runtime_data[0]
    timer_id = "1766570000001"
    manager.live = replace(
        manager.live,
        schedules=ScheduleView(
            status="ready",
            next=NextClean(timer_id, datetime(2026, 12, 7, 17, 43), 0),
            uncounted=1,
            zone="Asia/Tokyo",
            zone_differs=True,
            entries=(
                ScheduleEntry(
                    timer_id,
                    "0123456789abcdef",
                    "on",
                    "clean",
                    when=Weekly(time(17, 43), (1,)),
                    map=0,
                    map_name="Fake Secret Floor",
                    rooms=(ScheduleRoom(16, ROOM, True),),
                ),
                ScheduleEntry("1766570000002", "", None, "other"),
            ),
        ),
    )
    monkeypatch.setattr(manager.source, "schedules_on_robot", lambda: True)

    data, text = await _download(hass, hass_client, entry)

    assert data["vacuums"][VACUUM[:6]]["schedules"] == {
        "status": "ready",
        "on_robot": True,
        "entries": 2,
        "unread": 1,
        "zone_known": True,
        "zone_differs": True,
    }
    for secret in (
        "17665700000",
        "17:43",
        "Tokyo",
        "0123456789abcdef",
        "Fake Secret Floor",
        ROOM,
    ):
        assert secret not in text


async def test_a_failing_part_is_reported_by_its_type(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    entry = await _setup(hass, make_roborock_entry, {})
    with patch.object(
        CleanHistory,
        "complete",
        new_callable=PropertyMock,
        side_effect=RuntimeError(f"failed for {DUID}"),
    ):
        data, text = await _download(hass, hass_client, entry)

    vacuum = data["vacuums"][VACUUM[:6]]
    assert vacuum["history"] == {"error": "RuntimeError"}
    # The other parts are still there.
    assert vacuum["live"]["supported"] is True
    assert DUID not in text
    assert "Diagnostics of ...1234: history not read: RuntimeError" in caplog.messages


async def test_a_failed_core_update_is_shown(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry: Any,
) -> None:
    entry = await _setup(hass, make_roborock_entry, {})
    entry.runtime_data[0].coordinator.last_update_success = False

    data, _ = await _download(hass, hass_client, entry)

    live = data["vacuums"][VACUUM[:6]]["live"]
    assert live["core_update_success"] is False
    assert live["supported"] is True


async def test_an_unreadable_list_of_cleans_is_no_count(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry: Any,
) -> None:
    """A list that cannot be read gives ``None``, not a count of zero."""
    entry = await _setup(hass, make_roborock_entry, {})
    source = entry.runtime_data[0].history.source

    with patch.object(source, "record_ids", side_effect=RuntimeError("no list")):
        data, _ = await _download(hass, hass_client, entry)

    history = data["vacuums"][VACUUM[:6]]["history"]
    assert history["listed"] is None
    assert history["readable"] is True


async def test_the_second_guard_redacts_what_a_part_leaks(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry: Any,
) -> None:
    entry = await _setup(hass, make_roborock_entry, {})
    leak = {"name": DEVICE_NAME, "duid": DUID}

    with patch.object(diagnostics_module, "_features", return_value=leak):
        data, text = await _download(hass, hass_client, entry)

    features = data["vacuums"][VACUUM[:6]]["features"]
    assert features == {"name": "**REDACTED**", "duid": "**REDACTED**"}
    assert DEVICE_NAME not in text
    assert DUID not in text


async def test_the_job_in_flight_names_the_kind(setup: Setup) -> None:
    manager = setup.manager
    assert manager.job_in_flight is None
    # Without a photo on the map: else one would follow the answer at once.
    refs, setup.robot.refs = setup.robot.refs, []
    assert await setup.hold("enabled") == ["enabled"]
    assert manager.job_in_flight == "capture question"
    await setup.release()
    setup.robot.refs = refs[:1]  # one only, so that the history goes next
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    assert manager.job_in_flight == "obstacle photo"
    await setup.release()
    setup.robot.ids = [OLDER]
    assert await setup.hold("record") == [f"record {OLDER}"]
    assert manager.job_in_flight == "history"
    await setup.release()
    assert await setup.hold("live", values=ACTIVE) == ["live"]
    assert manager.job_in_flight == "live timeline"
    await setup.release()
    assert manager.job_in_flight is None

    # Kinds that are hard to hold in flight: a pending task in the slot.
    pending = asyncio.get_running_loop().create_future()
    with (
        patch.object(manager, "_history_task", pending),
        patch.object(manager, "_history_on_demand", True),
    ):
        assert manager.job_in_flight == "history on demand"
    with patch.object(manager, "_map_task", pending):
        assert manager.job_in_flight == "past map"
    with patch.object(manager, "_dock_map_task", pending):
        assert manager.job_in_flight == "current map"
    with patch.object(manager, "_abandoned_task", pending):
        assert manager.job_in_flight == "abandoned history"
    with patch.object(manager, "_expire_task", pending):
        assert manager.job_in_flight == "photo expiry"
    pending.cancel()


async def test_a_pause_shows_its_step_and_the_seconds_left(setup: Setup) -> None:
    photos = setup.manager.photos
    for _ in range(3):
        photos.note_timeout()
    setup.clock.now += 100
    part = diagnostics_module._photos(setup.manager)
    assert part["pause_level"] == 0
    assert part["pause_seconds_left"] == 200
    setup.clock.now += 300  # the step is over: its probe may go
    assert diagnostics_module._photos(setup.manager)["pause_seconds_left"] == 0


async def test_the_capture_shows_its_source_and_the_raw_camera_status(
    setup: Setup,
) -> None:
    part = diagnostics_module._photos(setup.manager)
    assert (part["capture_source"], part["camera_status"]) == (None, None)
    # The question answers first: the status has no camera status.
    assert await setup.poll() == ["enabled"]
    part = diagnostics_module._photos(setup.manager)
    assert (part["capture_source"], part["camera_status"]) == ("question", None)
    # Bit 14, the pet photos, is in the number; the status wins once it has one.
    setup.robot.camera = 28071
    assert await setup.poll() == [f"photo {photo_id}" for photo_id in IDS]
    part = diagnostics_module._photos(setup.manager)
    assert part["capture_off"] is False
    assert (part["capture_source"], part["camera_status"]) == ("status", 28071)
    setup.robot.camera = 10663
    await setup.poll()
    part = diagnostics_module._photos(setup.manager)
    assert part["capture_off"] is True
    assert part["camera_status"] == 10663


async def test_the_diagnostics_of_wet_dry_vacuums(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry: Any,
) -> None:
    vacuum = wet_dry_coordinator(DUID)
    # One that core cannot listen to, of a model without known modes.
    deaf = wet_dry_coordinator("made-up-device-WXYZ", model="roborock.wetdryvac.new")
    deaf.channel.subscribe.side_effect = RoborockException("made-up-text")
    make_roborock_entry([vacuum, deaf])
    entry = await _setup_ours(hass)
    vacuum.channel.notify_subscribers(push({201: 1, 209: 90}))
    cron = "17 14 * * 1,2"
    task = {"id": 1700000000000, "on": True, "cron": cron, "dpAction": {}}
    vacuum.channel.notify_subscribers(push({10002: json.dumps([task])}))
    await hass.async_block_till_done(wait_background_tasks=True)

    data, text = await _download(hass, hass_client, entry)

    assert data["vacuums"] == {}
    assert data["wet_dry"] == {
        VACUUM[:6]: {
            "short_id": "...1234",
            "model": WET_DRY_MODEL,
            "basic": False,
            "listening": True,
            "online": True,
            "fresh": True,
            "phase": "cleaning",
            "queries_sent": 1,
            "schedule": "on",
            "sessions": {"readable": True, "count": 1},
        },
        vacuum_hash(deaf.duid)[:6]: {
            "short_id": "...WXYZ",
            "model": "roborock.wetdryvac.new",
            "basic": True,
            "listening": False,
            "online": None,
            "fresh": False,
            "phase": None,
            "queries_sent": 0,
            "schedule": "unknown",
            "sessions": {"readable": True, "count": 0},
        },
    }
    for secret in (DUID, deaf.duid, "made-up-text", str(task["id"]), cron):
        assert secret not in text
    ours = json.dumps(data)
    assert not re.search(r"\d{4}-\d{2}-\d{2}", ours)
    assert not re.search(r"\b1[0-9]{9}\b", ours)


async def test_a_wet_dry_vacuum_that_told_no_state_is_online_but_not_fresh(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    make_roborock_entry: Any,
) -> None:
    vacuum = wet_dry_coordinator(DUID)
    make_roborock_entry([vacuum])
    entry = await _setup_ours(hass)
    vacuum.channel.notify_subscribers(push({209: 90}))
    data, _ = await _download(hass, hass_client, entry)
    part = data["wet_dry"][VACUUM[:6]]
    assert (part["online"], part["fresh"], part["phase"]) == (True, False, None)


async def test_a_wet_dry_part_that_fails_leaves_the_others(
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
    hass_storage: dict[str, Any],
    make_roborock_entry: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    _unreadable(hass_storage, "wet_dry_sessions", WET_DRY_STORAGE_VERSION)
    make_roborock_entry([wet_dry_coordinator(DUID)])
    entry = await _setup_ours(hass)
    [manager] = async_get_wet_dry_managers(hass)
    with patch.object(
        type(manager), "phase", PropertyMock(side_effect=RuntimeError(DUID))
    ):
        data, text = await _download(hass, hass_client, entry)

    part = data["wet_dry"][VACUUM[:6]]
    assert part["phase"] == {"error": "RuntimeError"}
    assert part["sessions"] == {"readable": False, "count": None}
    assert part["listening"] is True
    assert "Diagnostics of ...1234: phase not read: RuntimeError" in caplog.text
    assert DUID not in text
