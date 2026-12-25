from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, Mock

import homeassistant.components.roborock  # noqa: F401  (starts the rate-limiter thread early)
import pytest
from homeassistant.components.lovelace import LovelaceData
from homeassistant.components.lovelace.const import LOVELACE_DATA
from homeassistant.components.lovelace.resources import ResourceStorageCollection
from homeassistant.components.roborock.coordinator import RoborockCoordinators
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.setup import async_setup_component
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard import card
from custom_components.roborock_dashboard.const import DOMAIN


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Give each test a configuration folder of its own.

    The photos, maps and layers are real files under it. The test plugin's own
    folder is one for all tests, which also run at the same time (`pytest -n`).
    """
    return str(tmp_path)


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations: None) -> None:
    """Allow Home Assistant to load the integration under test."""


@pytest.fixture(autouse=True)
def no_slow_callback_warnings(hass: HomeAssistant) -> None:
    """Keep asyncio's warnings of slow steps out of the log.

    The loop of the tests is in debug mode, where a step of more than 0.1 s is
    logged with the name of the test. On a busy machine that breaks a test that
    checks that a word of its own name is not logged.
    """
    hass.loop.slow_callback_duration = float("inf")


DEPENDENCIES = ("roborock", "frontend", "lovelace")


@pytest.fixture(autouse=True)
def mock_dependencies(hass: HomeAssistant) -> None:
    """Mark the manifest dependencies as already set up.

    The real components need packages the test plugin lacks (for example
    ``hass_frontend``) or a real Roborock account, so tests treat them as loaded.
    ``http`` is not mocked: ``real_http`` below sets up the real component.
    """
    hass.config.components.update(DEPENDENCIES)


@pytest.fixture(autouse=True)
async def unload_ours_first(hass: HomeAssistant):
    """Unload our loaded entries before the ``hass`` fixture unloads the rest.

    That fixture unloads all loaded entries at once. Core's unload reloads ours,
    and the reload's setup waits for the photo loads in ``SETUP_IN_PROGRESS``, a
    state in which the fixture's own unload of our entry is refused. Unloaded
    first, ours ignores core's unload.
    """
    yield
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is ConfigEntryState.LOADED:
            await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


@pytest.fixture
def make_roborock_entry(hass: HomeAssistant):
    """Build a core Roborock entry holding the given coordinators.

    ``runtime_data`` is core's real ``RoborockCoordinators`` container, so ``v1``,
    ``a01`` and the ``b01_*`` lists are filled by core's own ``add``.
    """

    def _make(
        coordinators: list[Any], state: ConfigEntryState = ConfigEntryState.LOADED
    ) -> MockConfigEntry:
        entry = MockConfigEntry(domain="roborock", state=state)
        entry.add_to_hass(hass)
        entry.runtime_data = RoborockCoordinators()
        for coordinator in coordinators:
            entry.runtime_data.add(coordinator)
        return entry

    return _make


@pytest.fixture(autouse=True)
async def real_http(hass: HomeAssistant) -> None:
    """Set up the real ``http`` component.

    The integration registers its card bundle as a static path, so ``hass.http``
    must exist.
    """
    assert await async_setup_component(hass, "http", {})


@pytest.fixture(autouse=True)
async def real_websocket_api(hass: HomeAssistant, real_http: None) -> None:
    """Set up the real `websocket_api` component (it needs `http`)."""
    assert await async_setup_component(hass, "websocket_api", {})


@pytest.fixture(autouse=True)
def lovelace_storage(hass: HomeAssistant, real_http: None) -> ResourceStorageCollection:
    """Provide Lovelace data with a real storage-mode resource collection.

    Loading the real ``lovelace`` component needs ``hass_frontend``, which the test
    plugin lacks, so only its data object is created. The dashboard config the
    collection would import resources from is replaced by one that has none.
    """
    ll_config = Mock()
    ll_config.async_load = AsyncMock(side_effect=HomeAssistantError("no config"))
    resources = ResourceStorageCollection(hass, ll_config)
    hass.data[LOVELACE_DATA] = LovelaceData(
        resource_mode="storage",
        dashboards={},
        resources=resources,
        yaml_dashboards={},
    )
    return resources


@pytest.fixture(autouse=True)
def card_bundle(
    tmp_path_factory: pytest.TempPathFactory, monkeypatch: pytest.MonkeyPatch
):
    """Point the integration at a stub bundle, whatever the build output is.

    The real bundle is git-ignored and only built for releases, so tests must
    neither need it nor change behavior when it happens to exist. A test that
    wants it absent patches ``BUNDLE_PATH`` itself.
    """
    stub = tmp_path_factory.mktemp("frontend") / "roborock-dashboard-card.js"
    stub.write_text("// stub card bundle")
    monkeypatch.setattr(card, "BUNDLE_PATH", stub)
    return stub
