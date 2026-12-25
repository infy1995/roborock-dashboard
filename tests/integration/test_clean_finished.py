"""The "Clean finished" event entity, fed by the clean history."""

import logging
import re
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
import yaml
from homeassistant.const import EVENT_STATE_CHANGED, STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.template import Template
from homeassistant.setup import async_setup_component
from pytest_homeassistant.common import async_capture_events, async_mock_service
from roborock import RoborockCleanType, RoborockFinishReason, RoborockStartType

from custom_components.roborock_dashboard.history_entry import HistoryEntry
from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    CleanTimelineEventType,
)
from tests.entity_helpers import (
    announce,
    entity_id,
    manager_of,
    register_core_device,
    setup_ours,
)
from tests.integration.test_setup import _coordinator
from tests.live_helpers import room_event
from tests.timeline_helpers import BASE

PACKAGE = "custom_components.roborock_dashboard"
KEY = "clean_finished"
DUID = "duid-finished-1234"


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


def _record(begin: int, complete: int | None = 1, **values: Any) -> CleanRecordDetail:
    return CleanRecordDetail(begin=begin, complete=complete, **values)


def _entry(record_id: int, record: CleanRecordDetail | None = None) -> HistoryEntry:
    return HistoryEntry(record_id, record or _record(record_id))


def _fired(changes: list, target: str) -> list[dict[str, Any]]:
    """The attributes of every event the entity fired."""
    return [
        dict(change.data["new_state"].attributes)
        for change in changes
        if change.data["entity_id"] == target
    ]


def _log(caplog: pytest.LogCaptureFixture) -> list[str]:
    records = [r for r in caplog.records if r.name == f"{PACKAGE}.event"]
    assert all(r.levelno == logging.DEBUG for r in records)
    return [r.getMessage() for r in records]


async def _setup(hass: HomeAssistant, make_roborock_entry, coordinator=None):
    coordinator = coordinator or _coordinator(DUID)
    make_roborock_entry([coordinator])
    entry = await setup_ours(hass)
    return entry, coordinator, entity_id(hass, "event", DUID, KEY)


async def _notify(hass: HomeAssistant, entry, silent: bool, *new: HistoryEntry) -> None:
    manager_of(entry, DUID).history._notify(new, silent)
    await hass.async_block_till_done()


async def test_entity_on_the_core_device_for_early_and_late_vacuums(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core = make_roborock_entry([_coordinator("a")])
    kitchen = register_core_device(hass, core, "a", "Kitchen")
    await setup_ours(hass)
    upstairs = register_core_device(hass, core, "b", "Upstairs")
    announce(hass, core, _coordinator("b"))
    await hass.async_block_till_done()

    registry = er.async_get(hass)
    for duid, device, name in (("a", kitchen, "kitchen"), ("b", upstairs, "upstairs")):
        entity = registry.async_get(entity_id(hass, "event", duid, KEY))
        assert entity.entity_id == f"event.{name}_clean_finished"
        assert entity.unique_id == f"roborock_dashboard_{duid}_{KEY}"
        assert entity.device_id == device.id
    state = hass.states.get("event.upstairs_clean_finished")
    assert state.attributes["friendly_name"] == "Upstairs Clean finished"
    assert state.attributes["event_types"] == ["completed", "interrupted"]


async def test_a_new_record_fires_with_its_details_under_the_requested_id(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    entry, _, target = await _setup(hass, make_roborock_entry)
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)
    record = _record(
        BASE + 2,  # not the requested id
        end=BASE + 1802,
        duration=1500,
        area=23_450_000,
        cleaned_area=40_110_000,
        clean_times=2,
        start_type=RoborockStartType.app,
        clean_type=RoborockCleanType.select_zone,
        finish_reason=RoborockFinishReason.finished_cleaning,
        raw_start_type=2,
        raw_clean_type=3,
        raw_finish_reason=52,
        error=0,
    )
    await _notify(hass, entry, False, HistoryEntry(BASE, record))

    (attributes,) = _fired(changes, target)
    assert attributes.pop("event_types") == ["completed", "interrupted"]
    attributes.pop("friendly_name")
    assert attributes == {
        "event_type": "completed",
        "record_id": BASE,
        "begin": "2023-11-14T22:13:22+00:00",
        "end": "2023-11-14T22:43:22+00:00",
        "duration_s": 1500,
        "area_m2": 23.4,
        "cleaned_area_m2": 40.1,
        "clean_times": 2,
        "start_type": "app",
        "clean_type": "select_zone",
        "finish_reason": "finished_cleaning",
        "error": 0,
        "raw_start_type": 2,
        "raw_clean_type": 3,
        "raw_finish_reason": 52,
    }
    assert _log(caplog) == [
        f"Clean finished of ...1234: record {BASE} fired as completed"
    ]
    assert DUID not in caplog.text


@pytest.mark.parametrize(
    ("complete", "event_type"),
    [(1, "completed"), (0, "interrupted"), (2, "interrupted"), (None, "interrupted")],
)
async def test_the_event_type_follows_the_complete_flag(
    hass: HomeAssistant,
    make_roborock_entry,
    complete: int | None,
    event_type: str,
) -> None:
    entry, _, target = await _setup(hass, make_roborock_entry)
    await _notify(hass, entry, False, _entry(BASE, _record(BASE, complete)))
    attributes = hass.states.get(target).attributes
    assert attributes["event_type"] == event_type
    # What the robot did not report is empty.
    for name in (
        "end",
        "duration_s",
        "area_m2",
        "cleaned_area_m2",
        "clean_times",
        "start_type",
        "clean_type",
        "finish_reason",
        "error",
        "raw_start_type",
        "raw_clean_type",
        "raw_finish_reason",
    ):
        assert attributes[name] is None, name


async def test_records_of_one_notification_fire_in_begin_order(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    entry, _, target = await _setup(hass, make_roborock_entry)
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)
    await _notify(
        hass,
        entry,
        False,
        _entry(BASE + 30),
        _entry(BASE + 20, _record(BASE + 20, 0)),
        # The begin decides, not the requested id.
        HistoryEntry(BASE + 40, _record(BASE + 10)),
    )
    fired = _fired(changes, target)
    assert [a["record_id"] for a in fired] == [BASE + 40, BASE + 20, BASE + 30]
    assert [a["event_type"] for a in fired] == [
        "completed",
        "interrupted",
        "completed",
    ]


async def test_silent_records_fire_nothing_and_are_logged(
    hass: HomeAssistant, make_roborock_entry, caplog: pytest.LogCaptureFixture
) -> None:
    entry, _, target = await _setup(hass, make_roborock_entry)
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)
    await _notify(hass, entry, True, _entry(BASE + 2), _entry(BASE + 1))
    assert _fired(changes, target) == []
    assert _log(caplog) == [
        f"Clean finished of ...1234: record {record_id} is not news (silent); no event"
        for record_id in (BASE + 1, BASE + 2)
    ]


@pytest.mark.parametrize("available", [True, False])
@pytest.mark.parametrize("silent", [True, False])
@pytest.mark.parametrize("clean_type", [5, 6, 10])
async def test_a_patrol_fires_no_clean_finished(  # noqa: PLR0913, PLR0917 - parameters
    hass: HomeAssistant,
    make_roborock_entry,
    caplog: pytest.LogCaptureFixture,
    clean_type: int,
    silent: bool,
    available: bool,
) -> None:
    entry, coordinator, target = await _setup(hass, make_roborock_entry)
    await _notify(hass, entry, False, _entry(BASE))
    before = hass.states.get(target)
    caplog.clear()

    coordinator.last_update_success = available
    await _poll(hass, coordinator)
    assert (hass.states.get(target).state != STATE_UNAVAILABLE) is available
    patrol = _record(BASE + 10, raw_clean_type=clean_type)
    await _notify(hass, entry, silent, _entry(BASE + 10, patrol))
    # Nothing was held either: the vacuum is back with the last clean.
    coordinator.last_update_success = True
    await _poll(hass, coordinator)

    after = hass.states.get(target)
    assert (after.state, after.attributes) == (before.state, before.attributes)
    assert _log(caplog) == ["Clean finished of ...1234: a record is a patrol; no event"]


async def test_a_clean_beside_a_patrol_fires(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    entry, _, target = await _setup(hass, make_roborock_entry)
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)
    patrol = _entry(BASE + 1, _record(BASE + 1, raw_clean_type=5))
    await _notify(hass, entry, False, patrol, _entry(BASE + 2))
    assert [a["record_id"] for a in _fired(changes, target)] == [BASE + 2]


def _robot(*ids: int):
    """A coordinator whose robot lists and answers these records."""

    async def send(command: str, params: Any) -> Any:
        if command == "get_clean_detail":
            return {}  # a past clean without steps
        return [{"begin": params[0], "complete": 1}]

    coordinator = _coordinator(DUID)
    coordinator.properties_api.clean_summary.records = list(ids)
    coordinator.properties_api.command.send.side_effect = send
    return coordinator


async def _poll(hass: HomeAssistant, coordinator, times: int = 1) -> None:
    for _ in range(times):
        coordinator.poll()
        await hass.async_block_till_done(wait_background_tasks=True)


async def test_the_first_fill_is_silent_and_a_new_clean_fires_once(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    coordinator = _robot(BASE + 2, BASE + 1)
    entry, _, target = await _setup(hass, make_roborock_entry, coordinator)
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)
    await _poll(hass, coordinator, 4)
    assert len(manager_of(entry, DUID).history.records()) == 2
    assert _fired(changes, target) == []

    coordinator.properties_api.clean_summary.records = [BASE + 3, BASE + 2, BASE + 1]
    await _poll(hass, coordinator, 4)
    assert [a["record_id"] for a in _fired(changes, target)] == [BASE + 3]


async def test_cleans_caught_up_on_fire_in_the_order_they_happened(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    coordinator = _robot(BASE + 1)
    _, _, target = await _setup(hass, make_roborock_entry, coordinator)
    await _poll(hass, coordinator)
    changes = async_capture_events(hass, EVENT_STATE_CHANGED)
    # Three cleans finished since the last read: one request per core update,
    # a record and then its timeline.
    coordinator.properties_api.clean_summary.records = [
        BASE + number for number in (4, 3, 2, 1)
    ]
    await _poll(hass, coordinator, 7)
    assert [a["record_id"] for a in _fired(changes, target)] == [
        BASE + 2,
        BASE + 3,
        BASE + 4,
    ]
    assert hass.states.get(target).attributes["record_id"] == BASE + 4


async def test_a_reload_keeps_the_last_event_and_announces_nothing_again(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    coordinator = _robot(BASE + 1)
    entry, _, target = await _setup(hass, make_roborock_entry, coordinator)
    await _poll(hass, coordinator)
    coordinator.properties_api.clean_summary.records = [BASE + 2, BASE + 1]
    await _poll(hass, coordinator)
    before = hass.states.get(target)
    assert before.attributes["record_id"] == BASE + 2

    changes = async_capture_events(hass, EVENT_STATE_CHANGED)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    await _poll(hass, coordinator, 3)
    after = hass.states.get(target)
    assert after.state == before.state
    assert after.attributes["record_id"] == BASE + 2
    # Only the way through unavailable and back, with the same event.
    states = [
        c.data["new_state"].state for c in changes if c.data["entity_id"] == target
    ]
    assert states == [STATE_UNAVAILABLE, before.state]


async def test_removing_the_entity_removes_its_history_listener(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    entry, _, target = await _setup(hass, make_roborock_entry)
    history = manager_of(entry, DUID).history
    assert len(history._listeners) == 1
    er.async_get(hass).async_remove(target)
    await hass.async_block_till_done()
    assert history._listeners == []


async def test_unload_removes_the_history_listener(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    entry, _, _ = await _setup(hass, make_roborock_entry)
    history = manager_of(entry, DUID).history
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert history._listeners == []


# --- the examples of docs/automations.md ---------------------------------------


def _examples(start: str) -> list[str]:
    """The YAML blocks of the page that start like this."""
    page = Path(__file__).parents[2] / "docs" / "automations.md"
    blocks = re.findall(
        r"^```yaml\n(.*?)^```", page.read_text(encoding="utf-8"), flags=re.M | re.S
    )
    return [b for b in blocks if b.startswith(start)]


def _card_example() -> dict[str, Any]:
    (card,) = _examples("type: markdown")
    return yaml.safe_load(card)


async def _automate(hass: HomeAssistant, alias: str, entity: str) -> list:
    """Run the example automation with this alias; return its notifications."""
    (block,) = [b for b in _examples("automation:") if f"alias: {alias}" in b]
    config = yaml.safe_load(
        block.replace(f"event.my_vacuum_{entity}", f"event.{entity}")
    )
    calls = async_mock_service(hass, "notify", "notify")
    # Setting up automations would copy the default blueprints into the config dir.
    with patch(
        "homeassistant.components.blueprint.models.DomainBlueprints.async_populate"
    ):
        assert await async_setup_component(hass, "automation", config)
        await hass.async_block_till_done()
    return calls


async def _setup_for_examples(hass: HomeAssistant, make_roborock_entry):
    """Our entry with entity ids that are the example's without the vacuum."""
    entry, _, _ = await _setup(hass, make_roborock_entry)
    registry = er.async_get(hass)
    for key in (KEY, "clean_timeline"):
        registry.async_update_entity(
            entity_id(hass, "event", DUID, key), new_entity_id=f"event.{key}"
        )
    await hass.async_block_till_done()
    return entry


async def _rename_and_reload(hass: HomeAssistant, entry, target: str) -> None:
    """Changes that write the entity's state without a new event."""
    er.async_get(hass).async_update_entity(target, name="Renamed")
    await hass.async_block_till_done()
    assert hass.states.get(target).attributes["friendly_name"].endswith("Renamed")
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()


async def test_the_finished_clean_automation_example_runs_once_per_clean(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    entry = await _setup_for_examples(hass, make_roborock_entry)
    calls = await _automate(hass, "Robot finished a clean", KEY)
    record = _record(BASE, duration=1500, area=23_450_000)
    await _notify(hass, entry, False, HistoryEntry(BASE, record))
    await _rename_and_reload(hass, entry, f"event.{KEY}")
    assert [c.data["message"].split() for c in calls] == [
        "Clean completed: 23.4 m², 25 minutes.".split()
    ]

    # What the robot did not report is said to be unknown.
    await _notify(hass, entry, False, _entry(BASE + 1, _record(BASE + 1, 0)))
    assert calls[1].data["message"].split() == (
        "Clean interrupted: area unknown, duration unknown.".split()
    )


async def test_the_room_automation_example_runs_once_per_step(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    entry = await _setup_for_examples(hass, make_roborock_entry)
    calls = await _automate(hass, "Robot entered a room", "clean_timeline")
    manager_of(entry, DUID)._notify(
        (room_event(CleanTimelineEventType.segment_enter, 7),)
    )
    await hass.async_block_till_done()
    await _rename_and_reload(hass, entry, "event.clean_timeline")
    assert len(calls) == 1


def _render(hass: HomeAssistant) -> str:
    content = _card_example()["content"].replace(
        "event.my_vacuum_clean_finished", "event.kitchen_clean_finished"
    )
    return Template(content, hass).async_render(parse_result=False)


async def test_the_card_example_copes_without_an_event(hass: HomeAssistant) -> None:
    for state in (None, STATE_UNAVAILABLE, "unknown"):
        if state is not None:
            hass.states.async_set("event.kitchen_clean_finished", state)
        assert _render(hass).strip() == "No finished clean recorded yet."


async def test_the_card_example_shows_the_last_clean(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    core = make_roborock_entry([_coordinator(DUID)])
    register_core_device(hass, core, DUID, "Kitchen")
    entry = await setup_ours(hass)
    await hass.config.async_set_time_zone("UTC")
    record = _record(
        BASE, end=BASE + 1800, duration=1500, area=23_450_000, clean_times=2
    )
    await _notify(hass, entry, False, HistoryEntry(BASE, record))
    text = _render(hass)
    for part in ("**Completed**", "14.11.2023 22:43", "25 min", "23.4 m²"):
        assert part in text, part

    # A record the robot sent without details.
    await _notify(hass, entry, False, _entry(BASE + 1, _record(BASE + 1, 0)))
    text = _render(hass)
    assert "**Interrupted**" in text
    assert text.count("unknown") == 3
    assert "None" not in text
