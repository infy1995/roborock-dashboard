import dataclasses
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from roborock import RoborockCleanType, RoborockFinishReason, RoborockStartType

from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    CleanRecordParseError,
    is_patrol,
    parse_record_response,
)

FIXTURE = Path(__file__).parent.parent / "fixtures" / "clean_records.json"

EXTRA_INT_FIELDS = (
    "cleaned_area",
    "clean_times",
    "manual_replenish",
    "dirty_replenish",
    "task_id",
    "extra_time",
    "sub_source",
    "wash_time",
    "clean_mop",
    "has_omission",
    "is_replenish",
)


def _fixture(name: str) -> list[dict[str, Any]]:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))[name]


def test_only_the_patrol_types_are_patrols() -> None:
    codes = [None, *range(-1, 20)]
    assert [code for code in codes if is_patrol(code)] == [5, 6, 10]


def test_parse_saros_record() -> None:
    record = parse_record_response(_fixture("saros_zone_routine_second"))
    assert record == CleanRecordDetail(
        begin=1_700_000_749,
        end=1_700_001_028,
        duration=272,
        area=2_660_000,
        error=0,
        complete=1,
        start_type=RoborockStartType(101),
        clean_type=RoborockCleanType(3),
        finish_reason=RoborockFinishReason(56),
        dust_collection_status=0,
        avoid_count=5,
        wash_count=0,
        map_flag=0,
        cleaned_area=3_637_500,
        manual_replenish=0,
        dirty_replenish=0,
        clean_times=2,
        task_id=0,
        extra_time=0,
        sub_source=823,
        raw_start_type=101,
        raw_clean_type=3,
        raw_finish_reason=56,
    )
    assert record.area_m2 == 2.7
    assert record.cleaned_area_m2 == 3.6
    assert record.finish_reason is not None
    assert record.finish_reason.value == 56
    assert record.finish_reason.display_name == "finished_cleaning"
    assert record.begin_datetime == datetime.fromtimestamp(1_700_000_749, tz=UTC)
    assert record.end_datetime == datetime.fromtimestamp(1_700_001_028, tz=UTC)
    assert record.area_ids is None
    assert record.wash_time is None


def test_parse_accepts_a_bare_dict() -> None:
    response = _fixture("saros_zone_routine_first")
    assert parse_record_response(response[0]) == parse_record_response(response)


def test_optional_values_may_be_absent() -> None:
    record = parse_record_response({"begin": 1})
    assert record == CleanRecordDetail(begin=1)
    assert record.area_m2 is None
    assert record.cleaned_area_m2 is None
    assert record.end_datetime is None
    assert CleanRecordDetail().begin_datetime is None


@pytest.mark.parametrize(
    "record",
    [
        {},
        {"result": "SECRET"},
        {"begin": None},
        {"begin": 0},
        {"begin": -5},
        {"begin": "SECRET"},
        {"begin": 1.5},
        {"begin": True},
        {"begin": 10**30},
    ],
)
def test_record_without_a_valid_begin_is_rejected(record: dict[str, Any]) -> None:
    for response in (record, [record], [record, {"begin": 9}]):
        with pytest.raises(CleanRecordParseError) as err:
            parse_record_response(response)
        assert "SECRET" not in str(err.value)
    with pytest.raises(CleanRecordParseError) as err:
        CleanRecordDetail.from_dict(record)
    assert "SECRET" not in str(err.value)


def test_parse_multi_phase_list_merges() -> None:
    record = parse_record_response(
        [
            {
                "begin": 100,
                "end": 200,
                "duration": 90,
                "area": 1_000_000,
                "error": 5,
                "complete": 0,
                "start_type": 2,
                "clean_type": 1,
                "finish_reason": 21,
                "avoid_count": 1,
                "cleaned_area": 1_100_000,
                "wash_time": 30,
                "task_id": 99,
                "sub_source": 1,
                "clean_times": 1,
                "area_ids": [1],
            },
            {
                "begin": 300,
                "end": 400,
                "duration": 80,
                "area": 2_000_000,
                "error": 0,
                "complete": 1,
                "start_type": 101,
                "clean_type": 3,
                "finish_reason": 56,
                "avoid_count": 2,
                "cleaned_area": 2_200_000,
                "wash_time": 40,
                "task_id": 299,
                "sub_source": 2,
                "clean_times": 2,
                "area_ids": [2, 3],
            },
        ]
    )
    assert record.begin == 100
    assert record.start_type == RoborockStartType(2)
    assert record.end == 400
    assert record.duration == 170
    assert record.area == 3_000_000
    assert record.avoid_count == 3
    # No phase reported it, so it stays unknown instead of becoming 0.
    assert record.wash_count is None
    assert record.error == 0
    assert record.complete == 1
    assert record.clean_type == RoborockCleanType(3)
    assert record.finish_reason == RoborockFinishReason(56)
    assert record.cleaned_area == 3_300_000
    assert record.wash_time == 70
    assert record.task_id == 99
    assert record.sub_source == 2
    assert record.raw_start_type == 2
    assert record.raw_clean_type == 3
    assert record.raw_finish_reason == 56
    assert record.clean_times == 2
    assert record.area_ids == (2, 3)


def test_parse_multi_phase_sums_only_reported_values() -> None:
    record = parse_record_response(
        [{"begin": 9, "wash_count": 2, "duration": 5}, {"task_id": 4}]
    )
    assert record.begin == 9
    assert record.wash_count == 2
    assert record.duration == 5
    assert record.area is None
    assert record.cleaned_area is None
    assert record.wash_time is None
    # The first phase did not report them, so a later one does not stand in.
    assert record.task_id is None
    assert record.start_type is None


@pytest.mark.parametrize(
    "response",
    [[1, 2, 3, 4, 0, 1], [[1, 2, 3, 4, 0, 1]]],
    ids=["flat", "wrapped"],
)
def test_parse_legacy_list(response: list[Any]) -> None:
    assert parse_record_response(response) == CleanRecordDetail(
        begin=1, end=2, duration=3, area=4
    )


def test_parse_short_legacy_list_and_bad_items() -> None:
    assert parse_record_response([1, "x"]) == CleanRecordDetail(begin=1)


def test_unknown_enum_values_do_not_raise(caplog: pytest.LogCaptureFixture) -> None:
    record = parse_record_response(
        [
            {
                "begin": 1,
                "start_type": 987_654,
                "clean_type": 987_654,
                "finish_reason": 987_654,
                "something_new": {"nested": True},
                "general_info": "x",
            }
        ]
    )
    assert record.begin == 1
    assert record.start_type is RoborockStartType.unknown
    assert record.clean_type is RoborockCleanType.unknown
    assert record.finish_reason is RoborockFinishReason.unknown
    assert record.raw_start_type == 987_654
    assert record.raw_clean_type == 987_654
    assert record.raw_finish_reason == 987_654
    assert "987654" not in caplog.text


@pytest.mark.parametrize("value", ["12", 1.5, [], {}, None, 2**63, -(2**63) - 1])
def test_wrong_value_types_become_none_without_logging(
    value: object, caplog: pytest.LogCaptureFixture
) -> None:
    raw: dict[str, object] = {
        field.name: value
        for field in dataclasses.fields(CleanRecordDetail)
        if field.name != "area_ids"
    }
    raw["begin"] = 1
    assert parse_record_response(raw) == CleanRecordDetail(begin=1)
    assert CleanRecordDetail.from_dict(raw | {"area_ids": value}) == CleanRecordDetail(
        begin=1, area_ids=() if value == [] else None
    )
    assert not caplog.records


def test_device_cannot_set_the_raw_codes_itself() -> None:
    record = parse_record_response(
        {"begin": 1, "finish_reason": 56, "raw_finish_reason": 21, "raw_clean_type": 3}
    )
    assert record.raw_finish_reason == 56
    assert record.raw_clean_type is None
    assert record.clean_type is None


def test_stored_enums_are_derived_from_the_raw_codes() -> None:
    # A record cached while the library did not know the code yet.
    record = CleanRecordDetail.from_dict(
        {"begin": 1, "finish_reason": -1, "raw_finish_reason": 56}
    )
    assert record.finish_reason == RoborockFinishReason(56)
    assert record.raw_finish_reason == 56


def test_unknown_code_survives_the_store() -> None:
    record = parse_record_response({"begin": 1, "finish_reason": 987_654})
    stored = json.loads(json.dumps(record.to_dict()))
    assert stored["raw_finish_reason"] == 987_654
    assert CleanRecordDetail.from_dict(stored) == record


@pytest.mark.parametrize("timestamp", [10**15, 2**63 - 1, -(10**18)])
def test_absurd_timestamps_give_no_datetime(timestamp: int) -> None:
    assert CleanRecordDetail(begin=timestamp).begin_datetime is None
    assert CleanRecordDetail(end=timestamp).end_datetime is None
    assert parse_record_response({"begin": 1, "end": timestamp}).end_datetime is None


def test_parse_multi_phase_sum_beyond_64_bits_is_dropped() -> None:
    phase = {"begin": 1, "area": 2**62}
    assert parse_record_response([phase, phase]).area is None


def test_extra_fields_accept_ints_and_flags() -> None:
    record = parse_record_response(
        {name: index for index, name in enumerate(EXTRA_INT_FIELDS)} | {"begin": 1}
    )
    for index, name in enumerate(EXTRA_INT_FIELDS):
        assert getattr(record, name) == index, name
    flags = parse_record_response(
        {"begin": 1, "has_omission": True, "is_replenish": False}
    )
    assert type(flags.has_omission) is int
    assert (flags.has_omission, flags.is_replenish) == (1, 0)


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ([16, 17], (16, 17)),
        ([], ()),
        ([16, "x", None, 17], (16, 17)),
        ("16", None),
        (16, None),
        (None, None),
    ],
)
def test_area_ids(value: object, expected: tuple[int, ...] | None) -> None:
    record = parse_record_response({"begin": 1, "area_ids": value})
    assert record.area_ids == expected


@pytest.mark.parametrize(
    "response",
    [
        [],
        [[]],
        [{"begin": 1}, 2],
        [1, {"begin": 1}],
        ["SECRET", "SECRET"],
        [None, 2],
        "SECRET",
        None,
        5,
        ["SECRET"],
    ],
)
def test_invalid_responses_raise(response: object) -> None:
    with pytest.raises(CleanRecordParseError) as err:
        parse_record_response(response)
    assert "SECRET" not in str(err.value)


@pytest.mark.parametrize(
    "response",
    [
        _fixture("saros_zone_routine_first"),
        {"begin": 1, "area_ids": [1, 2], "has_omission": 1},
        {"begin": 1, "area_ids": [], "finish_reason": 987_654},
        {"begin": 1},
    ],
    ids=["saros", "areas", "unknown-enum", "minimal"],
)
def test_round_trip_to_dict_from_dict(response: object) -> None:
    record = parse_record_response(response)
    stored = json.loads(json.dumps(record.to_dict()))
    assert stored == record.to_dict()
    assert CleanRecordDetail.from_dict(stored) == record


def test_to_dict_holds_plain_values() -> None:
    data = parse_record_response(
        {"begin": 1, "finish_reason": 56, "area_ids": [4]}
    ).to_dict()
    assert set(data) == {f.name for f in dataclasses.fields(CleanRecordDetail)}
    assert type(data["finish_reason"]) is int
    assert data["finish_reason"] == 56
    assert data["raw_finish_reason"] == 56
    assert data["area_ids"] == [4]
    assert data["end"] is None


def test_from_dict_ignores_unknown_keys() -> None:
    assert CleanRecordDetail.from_dict(
        {"begin": 1, "added_later": "x"}
    ) == CleanRecordDetail(begin=1)


@pytest.mark.parametrize("data", [None, "x", [], [{"begin": 1}], 3])
def test_from_dict_rejects_non_objects(data: object) -> None:
    with pytest.raises(CleanRecordParseError):
        CleanRecordDetail.from_dict(data)
