import json
from pathlib import Path

import pytest
from roborock import RoborockStateCode

import custom_components.roborock_dashboard.parsing as parsing_pkg
from custom_components.roborock_dashboard.parsing.converter import (
    CleanTimelineParseError,
    event_to_raw,
    parse_event,
    parse_timeline_page,
)
from custom_components.roborock_dashboard.parsing.enums import (
    CleanTimelineChangeSource,
    CleanTimelineEventType,
)

FIXTURE = Path(__file__).parent.parent / "fixtures" / "live_timeline_page.json"


def test_parse_event_decodes_nested_json_string() -> None:
    event = parse_event(
        {
            "t": 1_700_000_005,
            "i": 11,
            "e": '{"111":8,"112":33,"1":72,"113":1}',
        }
    )
    assert event.time == 1_700_000_005
    assert event.event_type is CleanTimelineEventType.state_change
    assert event.values == {111: 8, 112: 33, 1: 72, 113: 1}
    assert event.battery == 72
    assert event.old_state is RoborockStateCode.charging
    assert event.new_state is RoborockStateCode.attaching_the_mop
    assert event.change_source is CleanTimelineChangeSource.app


def test_parse_event_unknown_type_keeps_raw_code() -> None:
    event = parse_event({"t": 1, "i": 9998, "e": '{"5":1}'})
    assert event.event_type is CleanTimelineEventType.unknown
    assert event.raw_type == 9998
    assert event.values == {5: 1}


def test_parse_event_missing_fields_give_none_accessors() -> None:
    event = parse_event({"t": 1, "i": 41})
    assert event.values == {}
    assert event.segment_id is None
    assert event.battery is None


def test_parse_event_skips_non_int_values_and_non_numeric_keys() -> None:
    event = parse_event(
        {"t": 1, "i": 11, "e": '{"1":72,"2":"x","3":1.5,"4":true,"abc":3,"5":null}'}
    )
    assert event.values == {1: 72}


@pytest.mark.parametrize(
    "raw",
    [
        {"t": 1_700_000_005, "i": 11, "e": '{"111":8,"112":33,"1":72}'},
        {"t": 1_700_000_006, "i": 41},
        {"t": 1_700_000_007, "i": 9998, "e": '{"5":1}'},
    ],
    ids=["with values", "without values", "unknown type"],
)
def test_event_to_raw_is_read_back_by_parse_event(raw: dict[str, object]) -> None:
    event = parse_event(raw)
    assert parse_event(event_to_raw(event)) == event


def test_event_to_raw_has_the_shape_of_the_robot() -> None:
    raw = event_to_raw(parse_event({"t": 5, "i": 9998, "e": '{"1":72}'}))
    assert set(raw) == {"t", "i", "e"}
    assert (raw["t"], raw["i"]) == (5, 9998)
    values = raw["e"]
    assert isinstance(values, str)
    assert json.loads(values) == {"1": 72}


def test_parsing_exports_event_to_raw() -> None:
    assert parsing_pkg.event_to_raw is event_to_raw
    assert "event_to_raw" in parsing_pkg.__all__


def test_parse_page_from_fixture() -> None:
    raw = json.loads(FIXTURE.read_text(encoding="utf-8"))
    page = parse_timeline_page(raw)
    assert len(page.events) == 27
    assert page.more is False
    assert page.begin == raw["begin"] == 1_700_000_000
    assert page.offset == 0
    assert page.num == 27
    assert page.need_clear is False
    assert page.events[0].event_type is CleanTimelineEventType.clean_start


def test_parse_page_empty_dict_means_no_events() -> None:
    page = parse_timeline_page({})
    assert page.begin is None
    assert page.events == ()
    assert page.more is False
    assert page.need_clear is False
    assert page.offset == 0
    assert page.num == 0


def test_parse_page_need_clear_and_more_flags() -> None:
    page = parse_timeline_page(
        {"begin": 5, "from": 3, "num": 2, "more": 1, "need_clear": True, "events": []}
    )
    assert page.more is True
    assert page.need_clear is True
    assert page.begin == 5
    assert page.offset == 3
    assert page.num == 2

    page = parse_timeline_page({"more": False, "need_clear": 0})
    assert page.more is False
    assert page.need_clear is False


GOOD = {"t": 1, "i": 11, "e": "{}"}


@pytest.mark.parametrize(
    ("response", "field"),
    [
        ([], "response"),
        ({"events": {}}, "events"),
        ({"events": ["x"]}, r"events\[0\]"),
        ({"events": [{"t": "1", "i": 11}]}, "'t'"),
        ({"events": [{"t": True, "i": 11}]}, "'t'"),
        ({"events": [{"t": 1, "i": "11"}]}, "'i'"),
        ({"events": [{"t": 1}]}, "'i'"),
        ({"events": [GOOD, {"t": 1, "i": 11, "e": 5}]}, r"events\[1\]"),
        ({"events": [{"t": 1, "i": 11, "e": "{bad"}]}, "'e'"),
        ({"events": [{"t": 1, "i": 11, "e": "[1]"}]}, "'e'"),
        ({"begin": "x"}, "'begin'"),
        ({"from": "x"}, "'from'"),
        ({"num": 1.5}, "'num'"),
        ({"more": "yes"}, "'more'"),
        ({"need_clear": []}, "'need_clear'"),
    ],
)
def test_parse_page_errors_mention_the_field(response: object, field: str) -> None:
    with pytest.raises(CleanTimelineParseError, match=field):
        parse_timeline_page(response)


def test_parse_event_rejects_non_dict() -> None:
    with pytest.raises(CleanTimelineParseError, match="event"):
        parse_event("nope")


@pytest.mark.parametrize("value", [2**63, -(2**63) - 1, 10**30])
@pytest.mark.parametrize("field", ["t", "i"])
def test_parse_event_rejects_integers_beyond_64_bits(field: str, value: int) -> None:
    with pytest.raises(CleanTimelineParseError, match=f"'{field}'") as err:
        parse_event({"t": 1, "i": 11} | {field: value})
    assert str(value) not in str(err.value)


@pytest.mark.parametrize("value", [2**63 - 1, -(2**63)])
def test_parse_event_accepts_the_64_bit_limits(value: int) -> None:
    event = parse_event({"t": value, "i": value})
    assert (event.time, event.raw_type) == (value, value)


def test_values_beyond_64_bits_are_left_out() -> None:
    limits = {"1": 2**63 - 1, "2": -(2**63)}
    junk = {"3": 2**63, "4": -(2**63) - 1, "5": 10**30}
    event = parse_event({"t": 1, "i": 11, "e": json.dumps(limits | junk)})
    assert event.values == {1: 2**63 - 1, 2: -(2**63)}


def test_error_message_does_not_leak_payload() -> None:
    with pytest.raises(CleanTimelineParseError) as err:
        parse_event({"t": 1, "i": 11, "e": "SECRET-{bad"})
    assert "SECRET" not in str(err.value)


def test_parsing_does_not_import_homeassistant() -> None:
    package_dir = Path(parsing_pkg.__file__).parent
    sources = list(package_dir.glob("*.py"))
    assert sources
    for source in sources:
        assert "homeassistant" not in source.read_text(encoding="utf-8"), source.name
