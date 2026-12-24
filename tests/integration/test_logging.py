import json
import logging
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.components.roborock.coordinator import (
    RoborockDataUpdateCoordinatorA01,
)
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry
from roborock.exceptions import RoborockException

import custom_components.roborock_dashboard.card as card_module
from custom_components.roborock_dashboard.card import async_register_card
from custom_components.roborock_dashboard.const import CARD_URL, DOMAIN
from custom_components.roborock_dashboard.history_file import history_store_key
from custom_components.roborock_dashboard.util import short_id
from tests.integration.test_setup import _announce, _coordinator, _setup_ours
from tests.live_helpers import ACTIVE
from tests.timeline_helpers import page

PACKAGE = "custom_components.roborock_dashboard"


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


def _logged(caplog: pytest.LogCaptureFixture, level: int, text: str) -> bool:
    """Whether one of our records has exactly this level and contains the text."""
    return any(
        r.name.startswith(PACKAGE) and r.levelno == level and text in r.getMessage()
        for r in caplog.records
    )


def _debug(caplog: pytest.LogCaptureFixture, text: str) -> bool:
    return _logged(caplog, logging.DEBUG, text)


async def test_setup_and_attachment_are_logged(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core = make_roborock_entry([_coordinator("secret-duid-1234")])
    make_roborock_entry([], state=ConfigEntryState.SETUP_RETRY)
    entry = await _setup_ours(hass)

    assert _debug(caplog, "core Roborock entries: 2 (loaded: 1)")
    assert _debug(
        caplog, f"Attached V1 coordinator ...1234 of core entry {core.entry_id}"
    )
    assert _debug(caplog, "Manager created for vacuum ...1234")
    assert _debug(caplog, "Manager for ...1234 started")
    assert _debug(caplog, "is not loaded")
    assert _debug(caplog, f"Entry {entry.entry_id} set up with 1 manager(s)")

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert _debug(caplog, f"Unloading entry {entry.entry_id} (1 manager(s))")
    assert _debug(caplog, "Manager for ...1234 stopped")
    assert _debug(caplog, f"Entry {entry.entry_id} unloaded")


async def test_no_loaded_core_entry_is_a_debug_message_only(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    entry = await _setup_ours(hass)
    assert entry.state is ConfigEntryState.SETUP_RETRY
    assert _debug(caplog, "No loaded core Roborock entry (0 found)")
    assert not [
        r
        for r in caplog.records
        if r.name.startswith(PACKAGE) and r.levelno >= logging.WARNING
    ]


async def test_late_coordinators_are_logged(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core = make_roborock_entry([_coordinator("aaaa1111")])
    await _setup_ours(hass)
    _announce(hass, core, _coordinator("bbbb2222"))
    _announce(
        hass, core, _coordinator("cccc3333", kind=RoborockDataUpdateCoordinatorA01)
    )
    await hass.async_block_till_done()
    assert _debug(caplog, "announced a new V1 coordinator")
    assert _debug(caplog, "...2222")
    assert _debug(caplog, "not V1, ignored")

    _announce(hass, core, core.runtime_data.v1[0])
    await hass.async_block_till_done()
    assert _debug(caplog, "Coordinator ...1111 already attached; skipping")

    second = MockConfigEntry(domain="roborock")
    await hass.config_entries.async_add(second)
    await hass.async_block_till_done()
    assert _debug(caplog, f"Core Roborock entry {second.entry_id} added; watching it")


async def test_core_unload_callback_is_logged(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core = make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    with patch.object(hass.config_entries, "async_schedule_reload"):
        await core._async_process_on_unload(hass)
    assert _debug(caplog, f"reloading {entry.entry_id}")


async def test_inactive_core_unload_callback_is_logged(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    core = make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await core._async_process_on_unload(hass)
    assert _debug(caplog, "ignored (we are inactive)")


async def test_options_change_is_logged_once_with_explicit_values(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await _setup_ours(hass)
    with patch.object(
        hass.config_entries, "async_reload", AsyncMock(return_value=True)
    ):
        hass.config_entries.async_update_entry(entry, options={"retention_cleans": 50})
        await hass.async_block_till_done()
    messages = [
        r.getMessage() for r in caplog.records if "Options of" in r.getMessage()
    ]
    assert messages == [
        f"Options of {entry.entry_id} changed "
        "(retention_cleans=50, "
        "save_obstacle_photos=False, photo_retention_days=7, "
        "change_device_settings=all, change_camera_settings=admins); reloading"
    ]
    assert _debug(caplog, "retention_cleans=50")


async def test_card_registration_is_logged(
    hass: HomeAssistant, lovelace_storage, caplog: pytest.LogCaptureFixture
) -> None:
    with patch.object(hass.http, "async_register_static_paths", AsyncMock()):
        await async_register_card(hass)
        assert _debug(caplog, "Registering the card resource")
        await async_register_card(hass)
        assert _debug(caplog, "is already registered")
        item = lovelace_storage.async_items()[0]
        await lovelace_storage.async_update_item(item["id"], {"url": f"{CARD_URL}?v=0"})
        await async_register_card(hass)
        assert _debug(caplog, "Updating the card resource")
    assert _debug(caplog, "Serving the card bundle roborock-dashboard-card.js at")
    assert "/frontend/" not in caplog.text


async def test_missing_bundle_warns_without_the_full_path(
    hass: HomeAssistant, lovelace_storage, caplog: pytest.LogCaptureFixture, tmp_path
) -> None:
    with (
        patch.object(card_module, "BUNDLE_PATH", tmp_path / "missing.js"),
        patch.object(hass.http, "async_register_static_paths", AsyncMock()),
    ):
        await async_register_card(hass)
    assert _logged(caplog, logging.WARNING, "Card bundle missing.js not found")
    assert str(tmp_path) not in caplog.text


async def test_config_flow_logs(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": "user"}
    )
    assert result["reason"] == "no_roborock"

    make_roborock_entry([_coordinator("a")])
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": "user"}
    )
    await hass.config_entries.flow.async_configure(result["flow_id"], user_input={})
    assert _debug(caplog, "Creating the Roborock Dashboard entry")


async def test_secrets_are_never_logged(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    secrets = [
        "SECRET-TOKEN-1f9d",
        "user@example.com",
        "duid-0000-ABCD",
        "My Private Robo",
        "home-id-424242",
        "LIVE-SECRET-9a7c",
    ]
    secrets.extend(["RECORD-SECRET-5b2e", "987654321"])
    coordinator = _coordinator(secrets[2], name=secrets[3])
    core = make_roborock_entry([coordinator])
    hass.config_entries.async_update_entry(
        core,
        title=secrets[1],
        data={"user_data": {"token": secrets[0], "rruid": secrets[4]}},
    )
    entry = await _setup_ours(hass)
    assert entry.state is ConfigEntryState.LOADED

    # A live refresh whose page carries a secret in a timeline value, then one
    # whose failure message carries it.
    api = coordinator.properties_api
    # First three idle updates fill the history: a record and its timeline whose
    # answers carry secrets, then a failure whose message carries one.
    api.clean_summary.records = [1_700_000_001, 1_700_000_002]
    past_page = page(0, 1, begin=1_700_000_002)
    past_page["events"][0]["e"] = json.dumps({"1": int(secrets[7]), "2": secrets[6]})
    api.command.send.side_effect = [
        [{"begin": 1_700_000_002, "area": int(secrets[7]), "note": secrets[6]}],
        past_page,
        RoborockException(secrets[6]),
    ]
    for _ in range(3):
        coordinator.poll()
        await hass.async_block_till_done(wait_background_tasks=True)
    assert len(entry.runtime_data[0].history.records()) == 1
    assert _debug(caplog, "...ABCD: fetching record 1700000002")
    assert _debug(caplog, "timeline of record 1700000002 fetched, 1 steps")
    assert _debug(caplog, "record 1700000001 failed (attempt 1)")
    api.command.send.reset_mock()
    secret_page = page(0, 2)
    secret_page["events"][0]["e"] = json.dumps({"1": secrets[5], "2": 6})
    api.command.send.side_effect = [secret_page, RoborockException(secrets[5])]
    coordinator.poll(**ACTIVE)
    await hass.async_block_till_done(wait_background_tasks=True)
    manager = entry.runtime_data[0]
    assert len(manager.live.timeline.events) == 2
    await manager.async_refresh_live(force=True)
    assert api.command.send.await_count == 2

    flow = await hass.config_entries.options.async_init(entry.entry_id)
    with patch.object(hass.http, "async_register_static_paths", AsyncMock()):
        await async_register_card(hass)
        await hass.config_entries.options.async_configure(
            flow["flow_id"], {"retention_cleans": 20}
        )
        await hass.async_block_till_done()
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    key = history_store_key(secrets[2])
    assert _debug(caplog, f"History of ...ABCD loaded: 0 records (store {key})")
    assert _debug(caplog, "...ABCD: writing 1 records")
    assert _debug(caplog, f"Deleted the history store {key}")

    ours = [r for r in caplog.records if r.name.startswith(PACKAGE)]
    assert len(ours) > 10
    for secret in secrets:
        assert secret not in "\n".join(r.getMessage() for r in ours)
        assert secret not in caplog.text


def test_short_id_masks_the_device_id() -> None:
    assert short_id("abcdefgh1234") == "...1234"
    assert short_id("abcd") == "***"
    assert short_id("") == "***"
