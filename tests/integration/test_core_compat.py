"""Early warning when the core Roborock integration changes its internals."""

import importlib
import inspect
import re

import pytest
from homeassistant.components.roborock import image as image_module
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator

coordinator_module = pytest.importorskip(
    "homeassistant.components.roborock.coordinator"
)


def test_core_coordinator_exposes_expected_attributes() -> None:
    source = inspect.getsource(coordinator_module.RoborockDataUpdateCoordinator)
    for attribute in ("duid", "device_info", "properties_api"):
        assert attribute in source, f"core coordinator no longer provides {attribute}"
    # The v1 list lives on the runtime_data container, a property in current core.
    assert isinstance(coordinator_module.RoborockCoordinators.v1, property)


def test_core_names_the_image_entity_of_a_map_as_the_lookup_expects() -> None:
    # The manager finds the entity by core's unique_id and confirms the map by
    # the ``map_flag`` of the entity object; both are core's own scheme.
    source = inspect.getsource(image_module)
    assert re.search(r"duid_slug\}_map_\{map_name\}", source)
    assert re.search(r"self\.map_flag\s*=\s*map_flag", source)
    assert re.search(r"map_name\s*=\s*map_name or f.Map \{map_flag\}", source)


def test_core_still_announces_new_coordinators_by_dispatcher_signal() -> None:
    # Core adds coordinators after the entry is loaded and announces each one on
    # this signal; the integration attaches to vacuums through it.
    package = importlib.import_module("homeassistant.components.roborock")
    assert "roborock_coordinator_added_" in inspect.getsource(package)


def test_core_v1_coordinator_notifies_listeners_on_polls_and_pushes() -> None:
    # The live timeline is triggered by ``async_add_listener``: Home Assistant's
    # coordinator calls it after every poll, and core feeds device pushes into it.
    coordinator = coordinator_module.RoborockDataUpdateCoordinator
    assert issubclass(coordinator, DataUpdateCoordinator)
    assert "async_set_updated_data" in inspect.getsource(coordinator)
