import json
from pathlib import Path

import pytest

from custom_components.roborock_dashboard.event import FINISHED
from custom_components.roborock_dashboard.parsing import CleanTimelineEventType

COMPONENT = Path(__file__).parents[2] / "custom_components" / "roborock_dashboard"


def _keys(node: dict, prefix: str = "") -> set[str]:
    out: set[str] = set()
    for key, value in node.items():
        path = f"{prefix}.{key}" if prefix else key
        out |= _keys(value, path) if isinstance(value, dict) else {path}
    return out


def _load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def test_english_translation_matches_strings() -> None:
    assert _load(COMPONENT / "translations" / "en.json") == _load(
        COMPONENT / "strings.json"
    )


def test_polish_translation_has_same_keys() -> None:
    assert _keys(_load(COMPONENT / "translations" / "pl.json")) == _keys(
        _load(COMPONENT / "strings.json")
    )


@pytest.mark.parametrize("reason", ["no_roborock", "single_instance_allowed"])
def test_flow_abort_reasons_have_strings(reason: str) -> None:
    for name in ("strings.json", "translations/pl.json"):
        assert reason in _load(COMPONENT / name)["config"]["abort"]


@pytest.mark.parametrize(
    "name", ["strings.json", "translations/en.json", "translations/pl.json"]
)
def test_translations_exist_for_entities_in_en_and_pl(name: str) -> None:
    entity = _load(COMPONENT / name)["entity"]
    event_types = {t.name for t in CleanTimelineEventType}

    clean_timeline = entity["event"]["clean_timeline"]
    assert clean_timeline["name"]
    states = clean_timeline["state_attributes"]["event_type"]["state"]
    assert set(states) == event_types
    assert all(states.values())

    finished = entity["event"]["clean_finished"]
    assert finished["name"]
    states = finished["state_attributes"]["event_type"]["state"]
    assert set(states) == {"completed", "interrupted"}
    assert all(states.values())

    last_event = entity["sensor"]["last_clean_event"]
    assert last_event["name"]
    assert set(last_event["state"]) == (event_types - {"unknown"}) | {"unknown_event"}
    assert all(last_event["state"].values())
    assert entity["sensor"]["live_timeline_events"]["name"]

    drying = entity["event"]["drying_finished"]
    assert drying["name"]
    assert set(drying["state_attributes"]["event_type"]["state"]) == {FINISHED}
    needs = entity["binary_sensor"]["needs_self_clean"]
    assert needs["name"]
    assert set(needs["state"]) == {"on", "off"}
    assert needs["state_attributes"]["schedule_on"]["name"]


def test_polish_entity_names() -> None:
    entity = _load(COMPONENT / "translations" / "pl.json")["entity"]
    assert entity["event"]["clean_timeline"]["name"] == "Oś czasu sprzątania"
    finished = entity["event"]["clean_finished"]
    assert finished["name"] == "Zakończone sprzątanie"
    assert finished["state_attributes"]["event_type"]["state"] == {
        "completed": "Ukończone",
        "interrupted": "Przerwane",
    }
    assert (
        entity["sensor"]["last_clean_event"]["name"] == "Ostatnie zdarzenie sprzątania"
    )
    assert (
        entity["sensor"]["live_timeline_events"]["name"]
        == "Zdarzenia osi czasu na żywo"
    )
    drying = entity["event"]["drying_finished"]
    assert drying["name"] == "Suszenie zakończone"
    assert drying["state_attributes"]["event_type"]["state"] == {
        "finished": "Zakończone"
    }
    assert entity["binary_sensor"]["needs_self_clean"] == {
        "name": "Wymaga samoczyszczenia",
        "state": {"on": "Tak", "off": "Nie"},
        "state_attributes": {"schedule_on": {"name": "Harmonogram włączony"}},
    }
