from dataclasses import replace
from unittest.mock import patch

import pytest
from homeassistant.components.sensor import SensorDeviceClass, SensorStateClass
from homeassistant.const import STATE_UNKNOWN, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEvent,
    CleanTimelineEventType,
    CleanTimelineField,
)
from custom_components.roborock_dashboard.sensor import _TimelineSensor
from tests.entity_helpers import entity_id, manager_of, setup_ours
from tests.integration.test_setup import _coordinator
from tests.live_helpers import make_properties_api, room_event, timeline_event
from tests.timeline_helpers import BASE

# The count sensor is disabled by default; these tests read its state.
pytestmark = pytest.mark.usefixtures("entity_registry_enabled_by_default")

LAST = "last_clean_event"
COUNT = "live_timeline_events"


def _state(hass: HomeAssistant, key: str, duid: str = "a"):
    return hass.states.get(entity_id(hass, "sensor", duid, key))


async def test_sensors_created_on_the_core_device(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a"), _coordinator("b")])
    await setup_ours(hass)
    registry = er.async_get(hass)
    for duid in ("a", "b"):
        for key in (LAST, COUNT):
            entity = registry.async_get(entity_id(hass, "sensor", duid, key))
            assert entity.unique_id == f"roborock_dashboard_{duid}_{key}"
    last = registry.async_get(entity_id(hass, "sensor", "a", LAST))
    count = registry.async_get(entity_id(hass, "sensor", "a", COUNT))
    assert last.entity_category is None
    assert count.entity_category is EntityCategory.DIAGNOSTIC
    assert last.original_device_class is SensorDeviceClass.ENUM
    assert count.capabilities["state_class"] == SensorStateClass.MEASUREMENT
    assert "segment_enter" in last.capabilities["options"]


async def test_last_event_sensor_state_and_attributes(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await setup_ours(hass)
    assert _state(hass, LAST).state == STATE_UNKNOWN
    assert _state(hass, LAST).attributes["supports_live"] is True

    manager = manager_of(entry, "a")
    event = room_event(CleanTimelineEventType.segment_enter, 7, BASE + 30)
    event = replace(event, values={**event.values, CleanTimelineField.battery: 80})
    manager.live = replace(
        manager.live,
        timeline=CleanTimeline(BASE, [event]),
        last_event=event,
        room_id=7,
    )
    manager._notify(())
    await hass.async_block_till_done()

    state = _state(hass, LAST)
    assert state.state == "segment_enter"
    assert state.attributes["event_time"] == "2023-11-14T22:13:50+00:00"
    assert state.attributes["segment_id"] == 7
    assert state.attributes["battery"] == 80
    assert state.attributes["supports_live"] is True
    assert state.attributes["room_id"] == 7


async def test_events_count_sensor(hass: HomeAssistant, make_roborock_entry) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await setup_ours(hass)
    assert _state(hass, COUNT).state == "0"

    manager = manager_of(entry, "a")
    events = [
        timeline_event(CleanTimelineEventType.state_change, BASE + i) for i in (0, 1, 2)
    ]
    manager.live = replace(manager.live, timeline=CleanTimeline(BASE, events))
    manager._notify(())
    await hass.async_block_till_done()

    assert _state(hass, COUNT).state == "3"
    assert _state(hass, COUNT).attributes["supports_live"] is True


async def test_sensors_report_unsupported_robot(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    vacuum = _coordinator("a")
    vacuum.properties_api = make_properties_api(live=False)
    make_roborock_entry([vacuum])
    await setup_ours(hass)

    for key in (LAST, COUNT):
        state = _state(hass, key)
        assert state.state == STATE_UNKNOWN
        assert state.attributes["supports_live"] is False


async def test_sensors_write_state_only_when_value_changed(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await setup_ours(hass)
    manager = manager_of(entry, "a")
    event = timeline_event(CleanTimelineEventType.clean_start, BASE)

    with patch.object(_TimelineSensor, "async_write_ha_state", autospec=True) as write:

        def written() -> list[str]:
            return sorted(c.args[0]._attr_translation_key for c in write.call_args_list)

        # A status-only notification changes neither sensor.
        manager.live = replace(manager.live, battery=50, active=True)
        manager._notify(())
        assert written() == []

        # A new event changes both; a repeat of it changes nothing.
        manager.live = replace(
            manager.live, timeline=CleanTimeline(BASE, [event]), last_event=event
        )
        manager._notify((event,))
        assert written() == [LAST, COUNT]
        manager._notify(())
        assert written() == [LAST, COUNT]

        # Only the room changes: just the last event sensor has it as attribute.
        manager.live = replace(manager.live, room_id=4)
        manager._notify(())
        assert written() == [LAST, LAST, COUNT]


async def test_sensors_unregister_listeners_on_unload(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await setup_ours(hass)
    manager = manager_of(entry, "a")
    assert len(manager._listeners) == 4  # event, two sensors, selects to come
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert manager._listeners == []


async def test_unrecognised_event_type_is_not_the_unknown_state(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await setup_ours(hass)
    odd = CleanTimelineEvent(
        time=BASE,
        event_type=CleanTimelineEventType(9999),
        raw_type=9999,
        values={},
    )
    manager = manager_of(entry, "a")
    manager.live = replace(
        manager.live, timeline=CleanTimeline(BASE, [odd]), last_event=odd
    )
    manager._notify(())
    await hass.async_block_till_done()

    state = _state(hass, LAST)
    assert state.state == "unknown_event"
    assert state.state != STATE_UNKNOWN
    registry = er.async_get(hass).async_get(entity_id(hass, "sensor", "a", LAST))
    assert "unknown_event" in registry.capabilities["options"]
    assert "unknown" not in registry.capabilities["options"]
