"""One row of figures per clean: what a row is built from, merged and stored as."""

from __future__ import annotations

import copy
import json
import logging
from dataclasses import replace
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import EVENT_HOMEASSISTANT_FINAL_WRITE
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers import storage
from homeassistant.util.file import WriteError
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.roborock_dashboard.clean_rows import (
    ROW_FIELDS,
    UNKNOWN_ERROR,
    CleanRow,
    CleanRowStore,
    RoomRun,
    async_delete_clean_rows,
    build_row,
    from_json,
    layer_row,
    merge_rows,
    to_json,
)
from custom_components.roborock_dashboard.const import (
    CLEAN_ROWS_MAX,
    CLEAN_ROWS_SAVE_DELAY,
    DOMAIN,
)
from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    CleanTimelineEvent,
    CleanTimelineEventType,
    read_layers,
)
from custom_components.roborock_dashboard.parsing.map_rooms import room_cells
from custom_components.roborock_dashboard.past_map_store import StoredMap
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.statistics import Visit, visits
from tests.map_helpers import layered_map_file

T = CleanTimelineEventType
# The real file store, taken before the test fixtures put a mock in its place.
REAL_STORE_IO = storage._FileStoreIO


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
            avoid_count=4,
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
        avoid_count=4,
    )


def test_without_a_timeline_its_counts_are_none_not_zero() -> None:
    row = build_row(5, record(), None, None, None)

    assert row.emptyings is None
    assert row.rooms is None
    assert row.errors is None
    assert row.mop_washes is None
    assert row.avoid_count is None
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


def test_rooms_count_their_starts_ends_and_skips_in_the_order_they_appear() -> None:
    steps = [
        room(100, T.segment_clean_start, 16),
        room(160, T.segment_clean_end, 16),
        room(165, T.segment_skipped, 18),
        room(170, T.segment_clean_start, 17),
        room(200, T.segment_clean_end, 17),
        # Back in room 16 for a second pass.
        room(210, T.segment_clean_start, 16),
        room(250, T.segment_clean_end, 16),
        # Started and cut off.
        room(260, T.segment_clean_start, 19),
        event(270, T.state_change),
        # An event without a room is no room.
        event(280, T.segment_clean_start),
    ]

    assert build_row(5, record(), steps, None, None).rooms == (
        RoomRun(16, 100, 2, 2, 0),
        RoomRun(18, None, 0, 0, 1),
        RoomRun(17, 30, 1, 1, 0),
        RoomRun(19, None, 1, 0, 0),
    )


def test_an_end_without_a_start_is_no_run_of_the_room() -> None:
    steps = [room(100, T.segment_clean_end, 16)]

    assert build_row(5, record(), steps, None, None).rooms == ()


def test_each_count_of_a_room_is_its_own() -> None:
    steps = [
        # A pass finished, one skipped, a skip on its own.
        room(100, T.segment_clean_start, 16),
        room(160, T.segment_clean_end, 16),
        room(170, T.segment_clean_start, 16),
        # The same start again is no other pass.
        room(172, T.segment_clean_start, 16),
        room(200, T.segment_skipped, 16),
        room(250, T.segment_skipped, 16),
        # A start, then a skip.
        room(260, T.segment_clean_start, 18),
        room(270, T.segment_skipped, 18),
        # An added area is no room.
        room(280, T.segment_clean_start, 36),
    ]

    assert build_row(5, record(), steps, None, None).rooms == (
        RoomRun(16, 90, 2, 1, 2),
        RoomRun(18, None, 1, 0, 1),
    )


def test_the_time_of_a_room_is_only_that_of_cleaning() -> None:
    steps = [
        event(90, T.state_change, f112=18),
        room(100, T.segment_clean_start, 16),
        # To the dock and back, in the middle of the room.
        event(200, T.state_change, f112=26),
        event(700, T.state_change, f112=18),
        # The next room is named before the wash.
        room(750, T.segment_enter, 17),
        event(752, T.state_change, f112=26),
        event(1100, T.state_change, f112=18),
        room(1120, T.segment_clean_start, 17),
        event(1200, T.task_end, f121=10),
    ]

    # A whole home that tells the end of no room.
    assert build_row(5, record(complete=1), steps, None, None).rooms == (
        RoomRun(16, 150, 1, 1, 0),
        RoomRun(17, 80, 1, 1, 0),
    )
    # The user ended it: the room it was in is not finished.
    assert build_row(5, record(complete=0), steps, None, None).rooms == (
        RoomRun(16, 150, 1, 1, 0),
        RoomRun(17, None, 1, 0, 0),
    )


def test_an_interrupted_first_half_counts_to_the_time_of_a_finished_room() -> None:
    steps = [
        room(100, T.segment_clean_start, 16),
        event(160, T.task_end),
        event(400, T.clean_resume, f131=2),
        room(410, T.segment_clean_start, 16),
        room(450, T.segment_clean_end, 16),
        event(600, T.task_end),
    ]

    assert build_row(5, record(complete=0), steps, None, None).rooms == (
        RoomRun(16, 100, 2, 1, 0),
    )
    # Of a completed clean every pass counts as finished.
    assert build_row(5, record(complete=1), steps, None, None).rooms == (
        RoomRun(16, 100, 2, 2, 0),
    )


def test_the_end_of_the_record_bounds_a_timeline_without_a_task_end() -> None:
    steps = [
        room(1100, T.segment_clean_start, 16),
        room(1994, T.segment_clean_end, 16),
    ]

    # The record ends at 2000.
    assert build_row(5, record(complete=0), steps, None, None).rooms == (
        RoomRun(16, None, 1, 0, 0),
    )


@pytest.mark.parametrize(
    ("duration", "seconds"),
    [(None, 300), (301, 300), (300, 300), (297, 297), (230, 230), (229, 300)],
)
def test_a_room_takes_no_longer_than_its_clean(
    duration: int | None, seconds: int
) -> None:
    # A little over is the robot's own count; far over is wrong, which the
    # statistics leave out.
    steps = [room(100, T.segment_clean_start, 16), room(400, T.segment_clean_end, 16)]

    assert build_row(5, record(duration=duration), steps, None, None).rooms == (
        RoomRun(16, seconds, 1, 1, 0),
    )


def test_a_skip_without_a_room_is_one_of_the_room_the_robot_is_in() -> None:
    steps = [
        room(1100, T.segment_clean_start, 16),
        event(1200, T.segment_skipped),
        event(1900, T.task_end),
    ]
    row = build_row(5, record(complete=1, map_flag=0), steps, None, None)

    assert row.rooms == (RoomRun(16, None, 1, 0, 1),)
    # The robot told the end of no room, but the skipped one was not cleaned.
    assert visits(row) == {}


def test_a_state_that_nobody_knows_makes_a_visit_without_a_time() -> None:
    steps = [
        event(1000, T.state_change, f112=18),
        room(1100, T.segment_clean_start, 16),
        event(1300, T.task_end),
        room(1400, T.segment_clean_start, 16),
        event(1410, T.state_change, f112=9999),
        room(1600, T.segment_clean_end, 16),
        event(1900, T.task_end),
    ]
    row = build_row(5, record(complete=1, map_flag=0), steps, None, None)

    assert row.rooms == (RoomRun(16, None, 2, 2, 0),)
    assert visits(row) == {16: Visit(1000, None)}


@pytest.mark.parametrize("complete", [None, 0, 2, -1])
def test_only_the_value_one_says_that_a_clean_was_completed(
    complete: int | None,
) -> None:
    steps = [room(1100, T.segment_clean_start, 16), event(1900, T.task_end)]

    row = build_row(5, record(complete=complete), steps, None, None)

    assert row.rooms == (RoomRun(16, None, 1, 0, 0),)


def test_a_row_whose_timeline_is_gone_keeps_the_figures_of_its_rooms() -> None:
    kept = CleanRow(id=5, rooms=(RoomRun(16, 6000, 1, 1, 0),))

    assert merge_rows(kept, build_row(5, record(), None, None, None)).rooms == (
        RoomRun(16, 6000, 1, 1, 0),
    )


def test_errors_are_the_codes_of_the_error_events_in_order() -> None:
    steps = [
        event(1, T.error, f311=21),
        event(2, T.state_change, f311=99),
        event(4, T.error, f311=5),
    ]

    assert build_row(5, record(), steps, None, None).errors == (21, 5)


def test_an_error_without_its_code_counts_as_an_unknown_one() -> None:
    steps = [event(1, T.error, f311=21), event(3, T.error)]

    # Not dropped: an empty list would read as a clean without errors.
    assert build_row(5, record(), steps, None, None).errors == (21, UNKNOWN_ERROR)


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
    rooms=(RoomRun(16, 60, 1, 1, 0),),
    errors=(21,),
    obstacles={13: 2},
    map_rooms={1: 5},
)


def test_a_row_filled_in_later_keeps_what_it_had() -> None:
    later = CleanRow(id=5, begin=1000, duration=None, rooms=None, errors=None)

    merged = merge_rows(FULL, later)

    assert merged == FULL


def test_a_new_value_replaces_an_old_one() -> None:
    new = CleanRow(id=5, duration=950, rooms=(RoomRun(16, 70, 1, 1, 0),), errors=())

    merged = merge_rows(FULL, new)

    assert merged.duration == 950
    assert merged.rooms == (RoomRun(16, 70, 1, 1, 0),)
    assert merged.errors == ()
    assert merged.obstacles == {13: 2}
    assert merged.map_rooms == {1: 5}
    assert merged.begin == 1000


def test_a_record_without_complete_keeps_the_rooms_judged_with_it() -> None:
    old = replace(FULL, complete=1)
    rooms = (RoomRun(16, None, 1, 0, 0),)

    assert merge_rows(old, CleanRow(id=5, rooms=rooms)).rooms == FULL.rooms
    assert merge_rows(old, CleanRow(id=5, complete=0, rooms=rooms)).rooms == rooms
    assert merge_rows(FULL, CleanRow(id=5, rooms=rooms)).rooms == rooms


def test_json_round_trip_and_nothing_but_numbers_and_states() -> None:
    row = merge_rows(
        FULL, CleanRow(id=5, rooms=(RoomRun(16, None, 1, 0, 0), RoomRun(2, 7, 1, 1, 1)))
    )

    data = to_json(row)

    assert from_json(data) == row
    assert from_json(to_json(CleanRow(id=9))) == CleanRow(id=9)
    assert data[ROW_FIELDS.index("obstacles")] == [[13, 2]]
    assert data[ROW_FIELDS.index("rooms")] == [[16, None, 1, 0, 0], [2, 7, 1, 1, 1]]


def test_a_row_is_an_array_of_its_fields_in_a_fixed_order() -> None:
    assert ROW_FIELDS == (
        "id",
        "begin",
        "end",
        "duration",
        "area",
        "cleaned_area",
        "passes",
        "complete",
        "finish_reason",
        "start_type",
        "clean_type",
        "map_flag",
        "error",
        "mop_washes",
        "emptyings",
        "rooms",
        "errors",
        "obstacles",
        "map_rooms",
        "avoid_count",
    )
    assert to_json(CleanRow(id=9, begin=1000, errors=(3,), avoid_count=7)) == [
        9,
        1000,
        *[None] * 14,
        [3],
        None,
        None,
        7,
    ]


def changed(row: CleanRow, **change: Any) -> list[Any]:
    data = to_json(row)
    for name, value in change.items():
        data[ROW_FIELDS.index(name)] = value
    return data


@pytest.mark.parametrize(
    "change",
    [
        {"id": 0},
        {"id": -3},
        {"id": True},
        {"id": 2**63},
        {"begin": 2**63},
        {"end": -(2**63) - 1},
        {"errors": [2**64]},
        {"rooms": [[1, 2**63, 3, 4, 5]]},
        {"id": "5"},
        {"begin": 1.5},
        {"duration": True},
        {"rooms": "x"},
        {"rooms": [[1, 2]]},
        {"rooms": [[1, 2, 3, 4]]},
        {"rooms": [[1, 2, 3, 4, "5"]]},
        {"rooms": [[1, 2, 3, 4, True]]},
        {"rooms": [[1, "2", 3, 4, 5]]},
        {"rooms": ["x"]},
        {"errors": [1, "2"]},
        {"errors": 3},
        {"obstacles": {"13": 2}},
        {"obstacles": [[13]]},
        {"obstacles": [[13, 1], [13, 2]]},
        {"obstacles": [[13, True]]},
        {"map_rooms": "x"},
        {"avoid_count": "7"},
    ],
)
def test_json_of_a_wrong_shape_raises(change: dict[str, Any]) -> None:
    with pytest.raises(ValueError, match=r"not a|listed twice"):
        from_json(changed(FULL, **change))


def test_the_widest_numbers_the_writer_takes_are_read() -> None:
    row = CleanRow(id=2**63 - 1, begin=-(2**63))

    assert from_json(to_json(row)) == row


@pytest.mark.parametrize("data", [None, [], {}, {"id": 5}, "row", [5], (5,)])
def test_json_that_is_no_row_raises(data: object) -> None:
    with pytest.raises(ValueError, match=r"not a|listed twice"):
        from_json(data)


def test_json_with_an_extra_field_raises() -> None:
    with pytest.raises(ValueError, match=r"not a|listed twice"):
        from_json([*to_json(FULL), "Kitchen"])


def test_a_layer_row_holds_only_the_cells_per_room() -> None:
    layers = read_layers(layered_map_file())
    assert layers is not None

    assert layer_row(5, layers) == CleanRow(id=5, map_rooms=room_cells(layers))


# The store.

VACUUM = vacuum_hash("fake-duid-0001")
KEY = f"{DOMAIN}.cleans.{VACUUM}"


def seed(hass_storage: dict[str, Any], data: Any, version: int = 1) -> None:
    hass_storage[KEY] = {"version": version, "key": KEY, "data": data}


def stored_row(row: CleanRow) -> str:
    return json.dumps(to_json(row), separators=(",", ":"))


def first_id(hass_storage: dict[str, Any]) -> int:
    first: int = json.loads(hass_storage[KEY]["data"]["rows"][0])[0]
    return first


def rows_of(count: int, first: int = 1) -> list[CleanRow]:
    return [CleanRow(id=first + number, duration=number) for number in range(count)]


async def loaded(hass: HomeAssistant) -> CleanRowStore:
    store = CleanRowStore(hass, VACUUM)
    await store.async_load()
    return store


async def test_without_a_file_the_store_is_empty_and_readable(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = await loaded(hass)

    assert (store.readable, store.count) == (True, 0)
    assert KEY not in hass_storage


async def test_the_listeners_are_told_once_when_the_file_is_read(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = CleanRowStore(hass, VACUUM)
    told: list[bool] = []
    store.add_listener(lambda: told.append(store.readable))

    await store.async_load()
    assert told == [True]

    # Nothing to tell of a file that cannot be read.
    hass_storage[KEY] = {"version": 1, "key": KEY, "data": {"rows": 5}}
    unreadable = CleanRowStore(hass, VACUUM)
    unreadable.add_listener(lambda: told.append(unreadable.readable))
    await unreadable.async_load()
    assert (told, unreadable.readable) == ([True], False)


async def test_rows_are_written_on_flush_and_read_back(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = await loaded(hass)

    assert store.upsert([FULL, CleanRow(id=2)]) == (2, 0)
    await store.async_flush()

    assert hass_storage[KEY]["version"] == 1
    # One string of compact JSON per row, by id.
    assert hass_storage[KEY]["data"]["rows"][0] == "[2" + ",null" * 19 + "]"
    assert json.loads(hass_storage[KEY]["data"]["rows"][1]) == to_json(FULL)
    again = await loaded(hass)
    assert (again.count, again.get(5)) == (2, FULL)


# Two rows as 0.19.0 stored them, 19 values each: ``FULL`` and one with an id and a
# begin only. Written out, so that a field added later does not change them.
OLD_FULL = (
    "[5,1000,null,900,null,null,null,null,null,null,null,null,null,null,null,"
    "[[16,60,1,1,0]],[21],[[13,2]],[[1,5]]]"
)
OLD_BARE = (
    "[9,9000,null,null,null,null,null,null,null,null,null,null,null,null,null,"
    "null,null,null,null]"
)
NEW = CleanRow(id=9, begin=9000, avoid_count=3)


@pytest.mark.parametrize(
    "stored",
    [
        [OLD_FULL, OLD_BARE],
        [stored_row(FULL), stored_row(NEW)],
        [OLD_FULL, stored_row(NEW)],
    ],
    ids=["19 values", "20 values", "mixed"],
)
async def test_rows_of_an_older_version_are_read_and_written_in_full(
    hass: HomeAssistant, hass_storage: dict[str, Any], stored: list[str]
) -> None:
    seed(hass_storage, {"rows": stored})

    store = await loaded(hass)

    assert (store.readable, store.count, store.get(5)) == (True, 2, FULL)
    assert store.upsert([NEW, CleanRow(id=10)])[0] == 1
    assert store.get(9) == NEW
    await store.async_flush()
    assert hass_storage[KEY]["version"] == 1
    rows = [json.loads(row) for row in hass_storage[KEY]["data"]["rows"]]
    assert [len(row) for row in rows] == [20, 20, 20]
    assert [row[-1] for row in rows] == [None, 3, None]


async def test_a_flush_without_a_change_writes_nothing(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = await loaded(hass)

    await store.async_flush()
    assert KEY not in hass_storage
    store.upsert([FULL])
    await store.async_flush()
    del hass_storage[KEY]
    store.upsert([FULL])
    await store.async_flush()

    assert KEY not in hass_storage


async def test_a_known_row_is_filled_in_and_loses_nothing(
    hass: HomeAssistant,
) -> None:
    store = await loaded(hass)
    store.upsert([FULL])

    assert store.upsert([CleanRow(id=5, rooms=None, mop_washes=2)]) == (0, 1)

    kept = store.get(5)
    assert kept is not None
    assert (kept.mop_washes, kept.rooms, kept.map_rooms) == (2, FULL.rooms, {1: 5})


@pytest.mark.parametrize(
    ("data", "version"),
    [
        ({"rows": [stored_row(FULL)]}, 2),
        ({"rows": "x"}, 1),
        ({"rows": [{"id": 1}]}, 1),
        ({"rows": [to_json(FULL)]}, 1),
        ({"rows": ["[1]"]}, 1),
        ({"rows": [stored_row(FULL), json.dumps(to_json(CleanRow(id=2))[:18])]}, 1),
        ({"rows": [stored_row(FULL), json.dumps([*to_json(CleanRow(id=2)), 1])]}, 1),
        ({"rows": ["[5,"]}, 1),
        ({"rows": [stored_row(FULL), stored_row(FULL)]}, 1),
        ({"rows": [], "extra": 1}, 1),
        ([], 1),
    ],
)
async def test_a_file_that_is_not_ours_is_never_written(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    data: Any,
    version: int,
) -> None:
    seed(hass_storage, data, version)
    before = copy.deepcopy(hass_storage[KEY])
    caplog.set_level(logging.DEBUG)

    store = await loaded(hass)

    assert (store.readable, store.count) == (False, 0)
    assert store.upsert(rows_of(3)) == (0, 0)
    await store.async_flush()
    await hass.async_block_till_done()
    assert hass_storage[KEY] == before
    assert f"Clean rows {VACUUM[:6]}: file unreadable, left as it is: " in caplog.text


async def test_a_file_that_home_assistant_moved_aside_reads_as_none(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    hass_storage[KEY] = {"version": 1, "key": KEY, "data": None}

    store = await loaded(hass)

    assert (store.readable, store.count) == (True, 0)


async def test_only_the_highest_ids_are_kept(hass: HomeAssistant) -> None:
    store = await loaded(hass)
    first = 1000

    store.upsert(rows_of(CLEAN_ROWS_MAX, first))
    assert store.count == CLEAN_ROWS_MAX
    assert store.upsert([CleanRow(id=first + CLEAN_ROWS_MAX)]) == (1, 0)

    assert store.count == CLEAN_ROWS_MAX
    assert store.get(first) is None
    assert store.get(first + 1) is not None
    # A row that is lower than all of a full file does not stay either.
    store.upsert([CleanRow(id=1)])
    assert store.get(1) is None


async def test_a_row_older_than_a_full_file_is_no_change(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = await loaded(hass)
    first = 1000
    store.upsert(rows_of(CLEAN_ROWS_MAX, first))
    await store.async_flush()
    del hass_storage[KEY]

    assert store.upsert([CleanRow(id=1), CleanRow(id=first - 1)]) == (0, 0)
    await store.async_flush()
    await hass.async_block_till_done()

    assert KEY not in hass_storage
    assert store.count == CLEAN_ROWS_MAX
    # A newer one still counts, and one of the old ones goes.
    assert store.upsert([CleanRow(id=first + CLEAN_ROWS_MAX)]) == (1, 0)
    assert store.get(first) is None


async def test_a_row_stays_whatever_the_history_does(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = await loaded(hass)
    store.upsert([FULL])
    await store.async_flush()

    again = await loaded(hass)

    # Nothing in the store depends on the history: the row is there.
    assert again.get(5) == FULL


async def _no_write(store: Any, *args: Any) -> None:
    raise WriteError("read-only file system")


async def test_a_write_that_fails_in_the_store_is_kept_for_later(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """``Store.async_save`` only logs a failed write: the file is read back."""
    caplog.set_level(logging.DEBUG)
    store = await loaded(hass)
    store.upsert([FULL])

    with monkeypatch.context() as patched:
        patched.setattr(storage.Store, "_async_write_data", _no_write)
        await store.async_flush()
    assert KEY not in hass_storage
    assert f"Clean rows {VACUUM[:6]} not written: the write failed" in caplog.text

    # The rows stayed pending: the next flush writes them.
    await store.async_flush()
    assert first_id(hass_storage) == 5


async def test_a_read_back_that_fails_is_logged_by_its_type_only(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    store = await loaded(hass)
    store.upsert([FULL])

    async def unreadable(store: Any) -> None:
        raise OSError("SECRET-TOKEN-1f9d")

    with monkeypatch.context() as patched:
        patched.setattr(storage.Store, "async_load", unreadable)
        await store.async_flush()
    assert f"Clean rows {VACUUM[:6]} not written: OSError" in caplog.text
    assert "SECRET-TOKEN-1f9d" not in caplog.text

    del hass_storage[KEY]
    await store.async_flush()
    assert first_id(hass_storage) == 5


async def test_while_stopping_the_rows_are_left_to_the_final_write(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    store = await loaded(hass)
    store.upsert([FULL])
    hass.set_state(CoreState.stopping)

    await store.async_flush()
    assert KEY not in hass_storage
    assert f"Clean rows {VACUUM[:6]}: left to Home Assistant's final write" in (
        caplog.text
    )

    hass.set_state(CoreState.final_write)
    hass.bus.async_fire(EVENT_HOMEASSISTANT_FINAL_WRITE)
    await hass.async_block_till_done()
    assert first_id(hass_storage) == 5


async def test_a_write_that_fails_as_home_assistant_stops_is_said(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The store has given the data up by then: the final write has none."""
    caplog.set_level(logging.DEBUG)
    store = await loaded(hass)
    store.upsert([FULL])

    async def stops_then_fails(store: Any, *args: Any) -> None:
        hass.set_state(CoreState.stopping)
        raise WriteError("read-only file system")

    monkeypatch.setattr(storage.Store, "_async_write_data", stops_then_fails)
    await store.async_flush()

    assert f"Clean rows {VACUUM[:6]} not written: the write failed" in caplog.text
    assert "final write" not in caplog.text


@pytest.mark.parametrize(
    ("bad", "why"),
    [
        (CleanRow(id=0), "not a record id"),
        (CleanRow(id=-4), "not a record id"),
        (CleanRow(id=7, duration=2**64), "not a number"),
        (CleanRow(id=7, rooms=(RoomRun(1, 2**70, 9, 9, 0),)), "not a room"),
    ],
)
async def test_a_row_that_could_not_be_stored_is_skipped_and_logged(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    bad: CleanRow,
    why: str,
) -> None:
    caplog.set_level(logging.DEBUG)
    store = await loaded(hass)

    assert store.upsert([bad, FULL]) == (1, 0)
    assert store.get(bad.id) is None
    assert f"Clean rows {VACUUM[:6]}: a row skipped: {why}" in caplog.messages
    await store.async_flush()

    # The file is written, and the next start reads it whole.
    again = await loaded(hass)
    assert (again.readable, again.count, again.get(5)) == (True, 1, FULL)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


async def test_the_rows_are_saved_after_the_delay(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    freezer: FrozenDateTimeFactory,
) -> None:
    monkeypatch.setattr(storage, "_FileStoreIO", REAL_STORE_IO)
    path = tmp_path / ".storage" / KEY
    store = await loaded(hass)

    store.upsert([FULL])
    freezer.tick(timedelta(seconds=CLEAN_ROWS_SAVE_DELAY - 1))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert not path.exists()

    freezer.tick(timedelta(seconds=2))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert json.loads(path.read_text())["data"] == {"rows": [stored_row(FULL)]}


async def test_the_file_is_deleted_for_a_vacuum_hash_only(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    seed(hass_storage, {"rows": []})

    await async_delete_clean_rows(hass, "../x")
    assert KEY in hass_storage
    await async_delete_clean_rows(hass, VACUUM)

    assert KEY not in hass_storage
