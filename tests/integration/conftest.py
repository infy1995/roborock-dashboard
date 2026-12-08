"""Fixtures of the obstacle photo tests (``test_photos*.py``).

Only used where a test asks for them; a module's own fixture of the same name
takes precedence, as several of the other modules have one.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard import history as history_module
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard import photos as photos_module
from custom_components.roborock_dashboard.const import CONF_SAVE_PHOTOS, DOMAIN
from tests.live_helpers import IDLE, FakeCoordinator, FakeStatus, make_properties_api
from tests.photo_robot import DUID, DUID_2, WALL, Robot, Setup


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    fake = SimpleNamespace(now=5000.0, wall=WALL)
    fake.monotonic = lambda: fake.now
    fake.time = lambda: fake.wall
    for module in (history_module, manager_module, photos_module):
        monkeypatch.setattr(module, "time", fake)
    return fake


@pytest.fixture
def options() -> dict[str, Any]:
    return {CONF_SAVE_PHOTOS: True}


@pytest.fixture
async def setup(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    options: dict[str, Any],
):
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    result = Setup(hass, clock, entry, core, Robot())
    await result.start()
    yield result
    if result.robot.gate is not None:
        result.robot.gate.set()
    await result.manager.async_stop()


@pytest.fixture
async def second(setup: Setup):
    """A second vacuum of the same account, with photos of its own."""
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID_2)
    result = Setup(setup.hass, setup.clock, setup.entry, core, Robot())
    await result.start()
    yield result
    if result.robot.gate is not None:
        result.robot.gate.set()
    await result.manager.async_stop()
