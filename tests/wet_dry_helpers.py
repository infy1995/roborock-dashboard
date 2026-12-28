"""Core's coordinators of a wet-dry vacuum and of a washing machine, for tests."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from homeassistant.components.roborock.coordinator import (
    RoborockDataUpdateCoordinatorA01,
)
from roborock.devices.traits.a01 import DyadApi
from roborock.testing.channel import FakeChannel

from tests.sim.core import mark_connected

WET_DRY_MODEL = "roborock.wetdryvac.a194"


def wet_dry_coordinator(duid: str, *, model: str = WET_DRY_MODEL) -> Mock:
    """A stand-in that core's ``isinstance`` checks accept.

    Its api is the library's own; ``channel`` is where the vacuum speaks.
    """
    channel = FakeChannel()
    mark_connected(channel)
    channel.health_manager = Mock(on_timeout=AsyncMock(), on_success=AsyncMock())
    api = DyadApi(channel)  # type: ignore[arg-type]
    product = SimpleNamespace(model=model, supported_schema_ids=set())
    return Mock(
        spec=RoborockDataUpdateCoordinatorA01,
        duid=duid,
        device=SimpleNamespace(dyad=api, zeo=None, product=product),
        api=api,
        channel=channel,
    )


def washer_coordinator(duid: str) -> Mock:
    """A washing machine, which core keeps in the same list."""
    coordinator = wet_dry_coordinator(duid)
    coordinator.device.dyad, coordinator.device.zeo = None, coordinator.api
    return coordinator
