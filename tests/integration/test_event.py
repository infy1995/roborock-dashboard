from unittest.mock import patch

from homeassistant.const import EVENT_STATE_CHANGED
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import async_capture_events

from custom_components.roborock_dashboard import async_unload_entry
from custom_components.roborock_dashboard.const import DOMAIN
from custom_components.roborock_dashboard.event import CleanTimelineEventEntity
from custom_components.roborock_dashboard.parsing import (
    CleanTimelineEvent,
    CleanTimelineEventType,
    CleanTimelineField,
)
from tests.entity_helpers import (
    entity_id,
    manager_of,
    register_core_device,
    setup_ours,
)
from tests.integration.test_setup import _coordinator
from tests.live_helpers import room_event
from tests.timeline_helpers import BASE


async def test_entities_created_for_each_manager_on_the_core_device(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core = make_roborock_entry([_coordinator("a"), _coordinator("b")])
    kitchen = register_core_device(hass, core, "a", "Kitchen")
    upstairs = register_core_device(hass, core, "b", "Upstairs")
    entry = await setup_ours(hass)

    # Only core's devices exist, and none belongs to us.
    devices = dr.async_get(hass)
    assert {d.id for d in devices.devices} == {kitchen.id, upstairs.id}
    assert dr.async_entries_for_config_entry(devices, entry.entry_id) == []

    registry = er.async_get(hass)
    for duid, device, name in (("a", kitchen, "kitchen"), ("b", upstairs, "upstairs")):
        for domain, key in (
            ("event", "clean_finished"),
            ("event", "clean_timeline"),
            ("sensor", "last_clean_event"),
            ("sensor", "live_timeline_events"),
        ):
            entity = registry.async_get(entity_id(hass, domain, duid, key))
            assert entity.unique_id == f"{DOMAIN}_{duid}_{key}"
            assert entity.device_id == device.id
            assert entity.entity_id == f"{domain}.{name}_{key}"
    assert (
        hass.states.get("event.kitchen_clean_timeline").attributes["friendly_name"]
        == "Kitchen Clean timeline"
    )
    assert (
        hass.states.get("event.upstairs_clean_timeline").attributes["friendly_name"]
        == "Upstairs Clean timeline"
    )


async def _fire(hass: HomeAssistant, manager, *events: CleanTimelineEvent) -> None:
    manager._notify(tuple(events))
    await hass.async_block_till_done()


async def test_event_entity_fires_only_new_events_in_order(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await setup_ours(hass)
    target = entity_id(hass, "event", "a", "clean_timeline")
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)

    await _fire(
        hass,
        manager_of(entry, "a"),
        room_event(CleanTimelineEventType.segment_enter, 7, BASE),
        room_event(CleanTimelineEventType.segment_clean_start, 8, BASE + 5),
    )

    # Every event is its own state change, so automations see each of them.
    states = [e.data["new_state"] for e in changes if e.data["entity_id"] == target]
    assert [s.attributes["event_type"] for s in states] == [
        "segment_enter",
        "segment_clean_start",
    ]
    assert [s.attributes["segment_id"] for s in states] == [7, 8]
    assert states[0].state != states[1].state
    assert [s.attributes["time"] for s in states] == [
        "2023-11-14T22:13:20+00:00",
        "2023-11-14T22:13:25+00:00",
    ]
    last = states[-1].attributes
    assert last["raw_type"] == 42
    assert last["battery"] is None
    assert last["values"] == {str(int(CleanTimelineField.segment_id)): 8}
    assert last["event_types"] == [t.name for t in CleanTimelineEventType]


async def test_event_entity_unknown_event_type_uses_unknown_name(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await setup_ours(hass)
    odd = CleanTimelineEvent(
        time=BASE,
        event_type=CleanTimelineEventType(9999),
        raw_type=9999,
        values={1: 55},
    )
    await _fire(hass, manager_of(entry, "a"), odd)
    state = hass.states.get(entity_id(hass, "event", "a", "clean_timeline"))
    assert state.attributes["event_type"] == "unknown"
    assert state.attributes["raw_type"] == 9999
    assert state.attributes["battery"] == 55


async def test_event_entity_ignores_status_only_notifications(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await setup_ours(hass)
    manager = manager_of(entry, "a")
    with (
        patch.object(CleanTimelineEventEntity, "_trigger_event") as trigger,
        patch.object(CleanTimelineEventEntity, "async_write_ha_state") as write,
    ):
        manager._notify(())
        await hass.async_block_till_done()
    trigger.assert_not_called()
    write.assert_not_called()
    state = hass.states.get(entity_id(hass, "event", "a", "clean_timeline"))
    assert state.attributes.get("event_type") is None


async def test_unload_that_leaves_entities_keeps_managers_running(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([_coordinator("a")])
    entry = await setup_ours(hass)
    with patch.object(
        hass.config_entries, "async_unload_platforms", return_value=False
    ):
        assert not await async_unload_entry(hass, entry)
    assert manager_of(entry, "a")._stopped is False
