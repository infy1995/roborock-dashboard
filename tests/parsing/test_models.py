from datetime import UTC, datetime

from roborock import RoborockStateCode

from custom_components.roborock_dashboard.parsing.enums import (
    CleanTimelineChangeSource,
    CleanTimelineEventType,
)
from custom_components.roborock_dashboard.parsing.models import (
    CleanTimelineEvent,
)


def _event(values: dict[int, int]) -> CleanTimelineEvent:
    return CleanTimelineEvent(
        time=1_700_000_005,
        event_type=CleanTimelineEventType.state_change,
        raw_type=11,
        values=values,
    )


def test_event_accessors_decode_values() -> None:
    event = _event(
        {
            111: 8,
            112: 33,
            1: 72,
            113: 1,
            2: 6,
            251: 101,
            252: 3,
            311: 12,
            312: 4,
        }
    )
    assert event.battery == 72
    assert event.segment_id == 6
    assert event.old_state is RoborockStateCode.charging
    assert event.new_state is RoborockStateCode.attaching_the_mop
    assert event.change_source is CleanTimelineChangeSource.app
    assert event.start_type == 101
    assert event.clean_type == 3
    assert event.error_code == 12
    assert event.sub_error_code == 4


def test_event_missing_fields_give_none_accessors() -> None:
    event = _event({})
    assert event.battery is None
    assert event.segment_id is None
    assert event.old_state is None
    assert event.new_state is None
    assert event.change_source is None
    assert event.start_type is None
    assert event.clean_type is None
    assert event.error_code is None
    assert event.sub_error_code is None


def test_unknown_state_and_source_codes_do_not_raise() -> None:
    event = _event({111: 99999, 113: 99})
    assert event.old_state is RoborockStateCode.unknown
    assert event.change_source is CleanTimelineChangeSource.unknown


def test_event_time_datetime_is_utc() -> None:
    assert _event({}).time_datetime == datetime(2023, 11, 14, 22, 13, 25, tzinfo=UTC)
