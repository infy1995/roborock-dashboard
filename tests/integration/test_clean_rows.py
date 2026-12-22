"""One row of figures per clean: what a row is built from, merged and stored as."""

from __future__ import annotations

from typing import Any

import pytest

from custom_components.roborock_dashboard.clean_rows import (
    CleanRow,
    RoomRun,
    build_row,
    from_json,
    merge_rows,
    to_json,
)
from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    CleanTimelineEvent,
    CleanTimelineEventType,
    read_layers,
)
from custom_components.roborock_dashboard.parsing.map_rooms import room_cells
from custom_components.roborock_dashboard.past_map_store import StoredMap
from tests.map_helpers import layered_map_file

T = CleanTimelineEventType


def event(time: int, kind: CleanTimelineEventType, **values: int) -> CleanTimelineEvent:
    return CleanTimelineEvent(
        time, kind, int(kind), {int(key[1:]): value for key, value in values.items()}
    )


def room(time: int, kind: CleanTimelineEventType, room_id: int) -> CleanTimelineEvent:
    return event(time, kind, f2=room_id)


def record(**fields: Any) -> CleanRecordDetail:
    return CleanRecordDetail(begin=1000, end=2000, **fields)


def obstacles(*codes: int | None) -> StoredMap:
    items = [
        {
            "key": f"k{number}",
            "id": None,
            "code": code,
            "accuracy": None,
            "x": 1,
            "y": 2,
        }
        for number, code in enumerate(codes)
    ]
    return StoredMap(5, {"width": 10, "height": 10, "items": items}, 1)


def test_the_figures_of_the_record_are_copied_as_raw_codes() -> None:
    row = build_row(
        5,
        record(
            duration=900,
            area=40,
            cleaned_area=38,
            clean_times=2,
            complete=1,
            map_flag=3,
            error=0,
            raw_finish_reason=52,
            raw_start_type=2,
            raw_clean_type=1,
        ),
        None,
        None,
        None,
    )

    assert row == CleanRow(
        id=5,
        begin=1000,
        end=2000,
        duration=900,
        area=40,
        cleaned_area=38,
        passes=2,
        complete=1,
        finish_reason=52,
        start_type=2,
        clean_type=1,
        map_flag=3,
        error=0,
    )


def test_without_a_timeline_its_counts_are_none_not_zero() -> None:
    row = build_row(5, record(), None, None, None)

    assert row.emptyings is None
    assert row.rooms is None
    assert row.errors is None
    assert row.mop_washes is None
    assert row.obstacles is None
    assert row.map_rooms is None


def test_an_empty_timeline_counts_zero() -> None:
    row = build_row(5, record(), [], None, None)

    assert (row.mop_washes, row.emptyings, row.rooms, row.errors) == (0, 0, (), ())


def test_the_wash_count_of_the_record_wins_over_the_timeline() -> None:
    washes = [event(t, T.mop_wash_start) for t in (1, 2, 3)]

    assert build_row(5, record(wash_count=2), washes, None, None).mop_washes == 2
    assert build_row(5, record(wash_count=None), washes, None, None).mop_washes == 3
    assert build_row(5, record(wash_count=0), washes, None, None).mop_washes == 0


def test_emptyings_count_the_dust_collections() -> None:
    steps = [event(1, T.dust_collection_start), event(2, T.dust_collection_start)]

    assert build_row(5, record(), steps, None, None).emptyings == 2


def test_rooms_are_done_cut_or_skipped_in_the_order_they_appear() -> None:
    steps = [
        room(100, T.segment_clean_start, 16),
        room(160, T.segment_clean_end, 16),
        room(165, T.segment_skipped, 18),
        room(170, T.segment_clean_start, 17),
        room(200, T.segment_clean_end, 17),
        # Back in room 16 for a second pass.
        room(210, T.segment_clean_start, 16),
        room(250, T.segment_clean_end, 16),
        room(260, T.segment_clean_start, 19),
        event(270, T.state_change),
        # An event without a room is no room.
        event(280, T.segment_clean_start),
    ]

    assert build_row(5, record(), steps, None, None).rooms == (
        RoomRun(16, 100, "done"),
        RoomRun(18, None, "skipped"),
        RoomRun(17, 30, "done"),
        RoomRun(19, None, "cut"),
    )


def test_an_end_without_a_start_leaves_no_time() -> None:
    steps = [room(100, T.segment_clean_end, 16)]

    assert build_row(5, record(), steps, None, None).rooms == ()


def test_errors_are_the_codes_of_the_error_events_in_order() -> None:
    steps = [
        event(1, T.error, f311=21),
        event(2, T.state_change, f311=99),
        event(3, T.error),
        event(4, T.error, f311=5),
    ]

    assert build_row(5, record(), steps, None, None).errors == (21, 5)


def test_obstacles_are_counted_by_kind_and_an_unknown_kind_is_minus_one() -> None:
    row = build_row(5, record(), None, obstacles(13, 15, 13, None), None)

    assert row.obstacles == {13: 2, 15: 1, -1: 1}


def test_a_map_without_obstacles_has_none_and_a_rotated_map_is_unknown() -> None:
    assert build_row(5, record(), None, obstacles(), None).obstacles == {}
    assert build_row(5, record(), None, StoredMap(5, None, 1), None).obstacles is None


def test_the_rooms_of_the_map_are_the_cells_of_the_layer_file() -> None:
    layers = read_layers(layered_map_file())
    assert layers is not None

    row = build_row(5, record(), None, None, layers)

    assert row.map_rooms == room_cells(layers)
    assert row.map_rooms is not None
    assert set(row.map_rooms) == {1, 2}


FULL = CleanRow(
    id=5,
    begin=1000,
    duration=900,
    rooms=(RoomRun(16, 60, "done"),),
    errors=(21,),
    obstacles={13: 2},
    map_rooms={1: 5},
)


def test_a_row_filled_in_later_keeps_what_it_had() -> None:
    later = CleanRow(id=5, begin=1000, duration=None, rooms=None, errors=None)

    merged = merge_rows(FULL, later)

    assert merged == FULL


def test_a_new_value_replaces_an_old_one() -> None:
    new = CleanRow(id=5, duration=950, rooms=(RoomRun(16, 70, "done"),), errors=())

    merged = merge_rows(FULL, new)

    assert merged.duration == 950
    assert merged.rooms == (RoomRun(16, 70, "done"),)
    assert merged.errors == ()
    assert merged.obstacles == {13: 2}
    assert merged.map_rooms == {1: 5}
    assert merged.begin == 1000


def test_json_round_trip_and_nothing_but_numbers_and_states() -> None:
    row = merge_rows(
        FULL, CleanRow(id=5, rooms=(RoomRun(16, None, "cut"), RoomRun(2, 7, "done")))
    )

    data = to_json(row)

    assert from_json(data) == row
    assert from_json(to_json(CleanRow(id=9))) == CleanRow(id=9)
    assert data["obstacles"] == [[13, 2]]
    assert data["rooms"] == [[16, None, "cut"], [2, 7, "done"]]


@pytest.mark.parametrize(
    "change",
    [
        {"id": 0},
        {"id": True},
        {"id": "5"},
        {"begin": 1.5},
        {"duration": True},
        {"rooms": "x"},
        {"rooms": [[1, 2]]},
        {"rooms": [[1, 2, "lost"]]},
        {"rooms": [[1, "2", "done"]]},
        {"rooms": ["x"]},
        {"errors": [1, "2"]},
        {"errors": 3},
        {"obstacles": {"13": 2}},
        {"obstacles": [[13]]},
        {"obstacles": [[13, 1], [13, 2]]},
        {"obstacles": [[13, True]]},
        {"map_rooms": "x"},
    ],
)
def test_json_of_a_wrong_shape_raises(change: dict[str, Any]) -> None:
    with pytest.raises(ValueError):
        from_json({**to_json(FULL), **change})


@pytest.mark.parametrize("data", [None, [], {}, {"id": 5}, "row"])
def test_json_that_is_no_row_raises(data: object) -> None:
    with pytest.raises(ValueError):
        from_json(data)


def test_json_with_an_extra_key_raises() -> None:
    with pytest.raises(ValueError):
        from_json({**to_json(FULL), "name": "Kitchen"})
