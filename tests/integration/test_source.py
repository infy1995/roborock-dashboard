import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest
from roborock.data import CombinedMapInfo, NamedRoomMapping
from roborock.devices.traits.v1.home import HomeTrait
from roborock.devices.traits.v1.map_content import MapContent
from roborock.devices.traits.v1.obstacle_photos import ObstaclePhotoTrait
from roborock.exceptions import RoborockException
from roborock.roborock_typing import RoborockCommand
from vacuum_map_parser_base.map_data import MapData, Obstacle, ObstacleDetails

from custom_components.roborock_dashboard.parsing import (
    CleanRecordParseError,
    CleanTimeline,
    CleanTimelineParseError,
    ObstaclePhotoRef,
    parse_record_response,
)
from custom_components.roborock_dashboard.source import (
    MAX_PAGES,
    TIMELINE_COMMAND,
    CleanDataSource,
    HistoryTimelineUnsupported,
    LiveTimelineUnsupported,
    PhotosUnsupported,
    PhotoTimeout,
    RawCommandSource,
    TimelineIncomplete,
)
from tests.contract import (
    assert_live_timeline_contract,
    assert_record_contract,
    assert_record_timeline_contract,
)
from tests.timeline_helpers import BASE, page, stored

FIXTURE = Path(__file__).parents[1] / "fixtures" / "live_timeline_page.json"
RECORDS = Path(__file__).parents[1] / "fixtures" / "clean_records.json"


def make_api(
    pages: list[dict[str, Any]], **features: Any
) -> tuple[SimpleNamespace, AsyncMock]:
    send = AsyncMock(side_effect=list(pages))
    api = SimpleNamespace(
        command=SimpleNamespace(send=send),
        device_features=SimpleNamespace(**features),
    )
    return api, send


def make_source(pages: list[dict[str, Any]]) -> RawCommandSource:
    api, _ = make_api(pages, is_clean_time_line_supported=True)
    return RawCommandSource(api)


def make_record_api(
    ids: object = None, responses: list[object] | None = None
) -> tuple[SimpleNamespace, AsyncMock]:
    # Records need no feature flag, so the robot here reports none.
    api, send = make_api(responses or [])
    api.clean_summary = SimpleNamespace(records=ids)
    return api, send


def make_record_source(ids: object, responses: list[object]) -> RawCommandSource:
    api, _ = make_record_api(ids, responses)
    return RawCommandSource(api)


def test_unsupported_error_is_a_plain_exception() -> None:
    assert LiveTimelineUnsupported.__bases__ == (Exception,)


def test_protocol_declares_the_stage_two_members() -> None:
    assert isinstance(CleanDataSource.supports_history, property)
    assert isinstance(CleanDataSource.supports_live, property)
    assert isinstance(CleanDataSource.supports_dust_count, property)
    assert callable(CleanDataSource.live_timeline)


async def test_unsupported_source_sends_no_request() -> None:
    api, send = make_api([], is_clean_time_line_supported=False)
    source = RawCommandSource(api)
    assert source.supports_live is False
    with pytest.raises(LiveTimelineUnsupported):
        await source.live_timeline(None)
    send.assert_not_awaited()


async def test_missing_feature_attribute_is_unsupported() -> None:
    api, send = make_api([])
    source = RawCommandSource(api)
    assert source.supports_live is False
    assert source.supports_history is False
    with pytest.raises(LiveTimelineUnsupported):
        await source.live_timeline(None)
    send.assert_not_awaited()


@pytest.mark.parametrize(
    ("features", "expected"),
    [
        ({}, False),
        ({"is_collect_dust_count_show_supported": False}, False),
        ({"is_collect_dust_count_show_supported": None}, False),
        ({"is_collect_dust_count_show_supported": 1}, False),
        ({"is_collect_dust_count_show_supported": True}, True),
    ],
)
def test_dust_count_support_comes_from_the_features_without_a_request(
    features: dict[str, object], expected: bool
) -> None:
    api, send = make_api([], **features)
    assert RawCommandSource(api).supports_dust_count is expected
    send.assert_not_awaited()


def test_only_true_counts_as_supported() -> None:
    api, _ = make_api(
        [], is_clean_time_line_supported=1, is_clean_history_time_line_supported=True
    )
    source = RawCommandSource(api)
    assert source.supports_live is False
    assert source.supports_history is True
    api, _ = make_api(
        [], is_clean_time_line_supported=True, is_clean_history_time_line_supported=1
    )
    source = RawCommandSource(api)
    assert source.supports_live is True
    assert source.supports_history is True


async def test_first_fetch_requests_from_zero() -> None:
    api, send = make_api([page(0, 3)], is_clean_time_line_supported=True)
    timeline = await RawCommandSource(api).live_timeline(None)
    send.assert_awaited_once_with("get_rt_clean_detail", {"type": 0, "from": 0})
    assert timeline.begin == BASE
    assert len(timeline.events) == 3


async def test_fixture_page_parses_into_a_timeline() -> None:
    api, _ = make_api(
        [json.loads(FIXTURE.read_text())], is_clean_time_line_supported=True
    )
    timeline = await RawCommandSource(api).live_timeline(None)
    assert timeline.begin == BASE
    assert len(timeline.events) == 27


async def test_incremental_fetch_appends() -> None:
    api, send = make_api([page(10, 5)], is_clean_time_line_supported=True)
    current = stored(10)
    timeline = await RawCommandSource(api).live_timeline(current)
    send.assert_awaited_once_with("get_rt_clean_detail", {"type": 0, "from": 10})
    assert len(timeline.events) == 15
    assert timeline.events[:10] == current.events


async def test_new_begin_with_offset_zero_replaces_directly() -> None:
    new_begin = BASE + 5000
    api, send = make_api(
        [page(0, 2, begin=new_begin)], is_clean_time_line_supported=True
    )
    timeline = await RawCommandSource(api).live_timeline(stored(10))
    assert send.await_count == 1
    assert timeline.begin == new_begin
    assert len(timeline.events) == 2


async def test_new_begin_with_tail_page_requests_from_zero() -> None:
    new_begin = BASE + 5000
    api, send = make_api(
        [page(10, 2, begin=new_begin), page(0, 12, begin=new_begin)],
        is_clean_time_line_supported=True,
    )
    timeline = await RawCommandSource(api).live_timeline(stored(10))
    assert [call.args[1]["from"] for call in send.await_args_list] == [10, 0]
    assert timeline.begin == new_begin
    assert len(timeline.events) == 12
    assert timeline.events[0].time == new_begin


async def test_need_clear_replaces() -> None:
    timeline = await make_source([page(0, 2, need_clear=1)]).live_timeline(stored(10))
    assert len(timeline.events) == 2


async def test_need_clear_with_tail_page_requests_from_zero() -> None:
    api, send = make_api(
        [page(10, 2, need_clear=1), page(0, 12)], is_clean_time_line_supported=True
    )
    timeline = await RawCommandSource(api).live_timeline(stored(10))
    assert [call.args[1]["from"] for call in send.await_args_list] == [10, 0]
    assert len(timeline.events) == 12


async def test_offset_zero_with_stored_events_replaces() -> None:
    timeline = await make_source([page(0, 4)]).live_timeline(stored(10))
    assert len(timeline.events) == 4


@pytest.mark.parametrize("offset", [5, 12])
async def test_offset_mismatch_requests_from_zero(offset: int) -> None:
    api, send = make_api(
        [page(offset, 2), page(0, 12)], is_clean_time_line_supported=True
    )
    timeline = await RawCommandSource(api).live_timeline(stored(10))
    assert [call.args[1]["from"] for call in send.await_args_list] == [10, 0]
    assert len(timeline.events) == 12


async def test_restart_answered_with_nothing_yields_an_empty_timeline() -> None:
    new_begin = BASE + 5000
    api, send = make_api(
        [page(10, 2, begin=new_begin), {}], is_clean_time_line_supported=True
    )
    timeline = await RawCommandSource(api).live_timeline(stored(10))
    assert send.await_count == 2
    assert timeline == CleanTimeline(begin=None, events=[])


async def test_restart_still_respects_the_page_cap() -> None:
    api, send = make_api(
        [page(10, 1, need_clear=1)] + [page(i, 1, more=1) for i in range(25)],
        is_clean_time_line_supported=True,
    )
    timeline = await RawCommandSource(api).live_timeline(stored(10))
    assert send.await_count == 20
    assert len(timeline.events) == 19


async def test_empty_page_with_more_stops_immediately() -> None:
    api, send = make_api([page(0, 0, more=1)], is_clean_time_line_supported=True)
    timeline = await RawCommandSource(api).live_timeline(None)
    assert send.await_count == 1
    assert timeline.events == []


async def test_cap_is_logged_only_when_reached(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    api, _ = make_api(
        [page(i, 1, more=1) for i in range(20)], is_clean_time_line_supported=True
    )
    await RawCommandSource(api).live_timeline(None)
    assert "paging stopped" in caplog.text
    caplog.clear()
    api, _ = make_api(
        [page(i, 1, more=1) for i in range(19)] + [page(19, 1)],
        is_clean_time_line_supported=True,
    )
    await RawCommandSource(api).live_timeline(None)
    assert "paging stopped" not in caplog.text


async def test_paging_follows_more_until_done() -> None:
    api, send = make_api(
        [page(0, 3, more=1), page(3, 2)], is_clean_time_line_supported=True
    )
    timeline = await RawCommandSource(api).live_timeline(None)
    assert [call.args[1]["from"] for call in send.await_args_list] == [0, 3]
    assert len(timeline.events) == 5


async def test_paging_stops_at_cap() -> None:
    api, send = make_api(
        [page(i, 1, more=1) for i in range(25)], is_clean_time_line_supported=True
    )
    timeline = await RawCommandSource(api).live_timeline(None)
    assert send.await_count == 20
    assert len(timeline.events) == 20


async def test_empty_response_leaves_state_unchanged() -> None:
    current = stored(3)
    assert await make_source([{}]).live_timeline(current) is current
    empty = await make_source([{}]).live_timeline(None)
    assert empty == CleanTimeline(begin=None, events=[])


async def test_parse_error_propagates() -> None:
    with pytest.raises(CleanTimelineParseError):
        await make_source([{"events": "nope"}]).live_timeline(None)


async def test_send_exception_propagates() -> None:
    api, send = make_api([], is_clean_time_line_supported=True)
    send.side_effect = RuntimeError("boom")
    with pytest.raises(RuntimeError):
        await RawCommandSource(api).live_timeline(None)


async def test_contract_for_raw_source() -> None:
    await assert_live_timeline_contract(make_source)


def test_protocol_declares_the_record_members() -> None:
    assert callable(CleanDataSource.record_ids)
    assert callable(CleanDataSource.record)


@pytest.mark.parametrize(
    ("records", "expected"),
    [
        (None, []),
        ([], []),
        ([BASE, BASE + 20, BASE + 10], [BASE + 20, BASE + 10, BASE]),
        ([BASE, BASE + 10, BASE], [BASE + 10, BASE]),
        ([str(BASE + 30), BASE, None, 1.5, True, False, [BASE + 40], {}], [BASE]),
        (["junk"], []),
        # Not a list at all.
        (BASE, []),
        (str(BASE), []),
    ],
)
def test_record_ids_come_from_the_summary_without_a_request(
    records: object, expected: list[int]
) -> None:
    api, send = make_record_api(records)
    assert RawCommandSource(api).record_ids() == expected
    send.assert_not_awaited()


def test_record_ids_follow_the_summary_and_leave_it_untouched() -> None:
    api, _ = make_record_api([BASE, BASE + 10])
    source = RawCommandSource(api)
    assert source.record_ids() == [BASE + 10, BASE]
    assert api.clean_summary.records == [BASE, BASE + 10]
    api.clean_summary.records = [BASE + 20]
    assert source.record_ids() == [BASE + 20]


async def test_record_sends_exactly_one_request() -> None:
    response = json.loads(RECORDS.read_text())["saros_zone_routine_first"]
    api, send = make_record_api(responses=[response])
    record = await RawCommandSource(api).record(BASE)
    send.assert_awaited_once_with("get_clean_record", [BASE])
    assert record == parse_record_response(response)
    assert record.begin == BASE


async def test_record_parse_error_propagates_without_a_retry() -> None:
    api, send = make_record_api(responses=[{}])
    with pytest.raises(CleanRecordParseError):
        await RawCommandSource(api).record(BASE)
    send.assert_awaited_once()


async def test_record_send_error_propagates_without_a_retry() -> None:
    api, send = make_record_api()
    send.side_effect = RuntimeError("boom")
    with pytest.raises(RuntimeError, match="boom"):
        await RawCommandSource(api).record(BASE)
    send.assert_awaited_once()


async def test_record_with_another_begin_is_returned_as_received() -> None:
    api, _ = make_record_api(responses=[{"begin": BASE + 2}])
    record = await RawCommandSource(api).record(BASE)
    assert record.begin == BASE + 2


async def test_record_contract_for_raw_source() -> None:
    await assert_record_contract(make_record_source)


def make_timeline_api(pages: list[object]) -> tuple[SimpleNamespace, AsyncMock]:
    send = AsyncMock(side_effect=list(pages))
    api = SimpleNamespace(
        command=SimpleNamespace(send=send),
        device_features=SimpleNamespace(is_clean_history_time_line_supported=True),
    )
    return api, send


def make_timeline_source(pages: list[object]) -> RawCommandSource:
    api, _ = make_timeline_api(pages)
    return RawCommandSource(api)


def test_protocol_declares_the_timeline_of_a_record() -> None:
    assert callable(CleanDataSource.timeline)


def test_timeline_errors_are_plain_exceptions() -> None:
    assert HistoryTimelineUnsupported.__bases__ == (Exception,)
    assert TimelineIncomplete.__bases__ == (Exception,)


@pytest.mark.parametrize(
    "features",
    [
        {},
        {"is_clean_history_time_line_supported": False},
        {"is_clean_history_time_line_supported": 1},
        {"is_clean_time_line_supported": 1},
        {
            "is_clean_history_time_line_supported": False,
            "is_clean_time_line_supported": False,
        },
    ],
)
async def test_timeline_without_either_feature_sends_nothing(
    features: dict[str, object],
) -> None:
    api, send = make_api([], **features)
    source = RawCommandSource(api)
    assert source.supports_history is False
    with pytest.raises(HistoryTimelineUnsupported):
        await source.timeline(BASE)
    send.assert_not_awaited()


@pytest.mark.parametrize(
    "features",
    [
        {
            "is_clean_history_time_line_supported": True,
            "is_clean_time_line_supported": False,
        },
        {
            "is_clean_history_time_line_supported": False,
            "is_clean_time_line_supported": True,
        },
    ],
    ids=["only the history bit", "only the live bit"],
)
async def test_either_feature_is_enough_for_a_past_timeline(
    features: dict[str, object],
) -> None:
    api, send = make_api([page(0, 3)], **features)
    source = RawCommandSource(api)
    assert source.supports_history is True
    assert len((await source.timeline(BASE)).events) == 3
    send.assert_awaited_once()


async def test_page_without_events_that_counts_none_is_an_empty_timeline() -> None:
    api, send = make_timeline_api([{"begin": BASE, "num": 0}])
    timeline = await RawCommandSource(api).timeline(BASE)
    assert timeline == CleanTimeline(begin=BASE, events=[])
    send.assert_awaited_once()


@pytest.mark.parametrize(
    "response",
    [{"begin": BASE}, {"begin": BASE, "num": 3}, {"result": "ok"}, {"more": 0}],
)
async def test_page_without_events_that_does_not_count_none_is_no_page(
    response: dict[str, object],
) -> None:
    api, send = make_timeline_api([response])
    with pytest.raises(CleanTimelineParseError, match="'events'"):
        await RawCommandSource(api).timeline(BASE)
    send.assert_awaited_once()


async def test_timeline_sends_exactly_the_read_command() -> None:
    api, send = make_timeline_api([page(0, 3)])
    await RawCommandSource(api).timeline(BASE)
    assert TIMELINE_COMMAND == "get_clean_detail"
    send.assert_awaited_once_with(
        "get_clean_detail", {"begin": BASE, "type": 0, "id": 0, "from": 0}
    )


async def test_timeline_pages_ask_for_the_given_begin_from_the_next_step() -> None:
    # The pages carry another begin than asked for; the requests keep the one given.
    asked = BASE + 700
    api, send = make_timeline_api(
        [page(0, 3, begin=asked + 2, more=1), page(3, 2, begin=asked + 2)]
    )
    timeline = await RawCommandSource(api).timeline(asked)
    assert [call.args for call in send.await_args_list] == [
        (TIMELINE_COMMAND, {"begin": asked, "type": 0, "id": 0, "from": 0}),
        (TIMELINE_COMMAND, {"begin": asked, "type": 0, "id": 0, "from": 3}),
    ]
    assert len(timeline.events) == 5


@pytest.mark.parametrize(
    ("pages", "requests", "reason"),
    [
        (
            [page(0, 3, more=1), page(3, 2, begin=BASE + 5000)],
            2,
            "a page of another clean",
        ),
        ([page(0, 3, more=1), page(7, 2)], 2, "a page out of step"),
        ([page(4, 2)], 1, "a page out of step"),
        (
            [page(0, 3, more=1), page(3, 2, need_clear=1)],
            2,
            "a page asking to clear",
        ),
        ([page(0, 3, need_clear=1)], 1, "a page asking to clear"),
        ([page(0, 0, more=1)], 1, "an empty page with more to come"),
        ([page(0, 3, more=1), {}], 2, "no page after one with more to come"),
        ([{**page(0, 3), "num": 5}], 1, "a page with another count of steps"),
        (
            [page(0, 3, more=1), {**page(3, 2), "num": 1}],
            2,
            "a page with another count of steps",
        ),
        (
            [page(offset, 1, more=1) for offset in range(MAX_PAGES + 5)],
            MAX_PAGES,
            "no end within 20 pages",
        ),
    ],
)
async def test_incomplete_timeline_is_logged_with_its_reason(
    caplog: pytest.LogCaptureFixture,
    pages: list[object],
    requests: int,
    reason: str,
) -> None:
    caplog.set_level(logging.DEBUG)
    api, send = make_timeline_api(pages)
    with pytest.raises(TimelineIncomplete, match=reason):
        await RawCommandSource(api).timeline(BASE)
    assert send.await_count == requests
    message = f"Timeline of the clean begun at {BASE} incomplete: {reason}"
    assert message in caplog.messages


async def test_complete_timeline_logs_nothing_about_being_incomplete(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    await make_timeline_source([page(0, 3)]).timeline(BASE)
    assert "incomplete" not in caplog.text


async def test_record_timeline_contract_for_raw_source() -> None:
    await assert_record_timeline_contract(make_timeline_source)


def test_protocol_declares_room_names() -> None:
    assert callable(CleanDataSource.room_names)


def test_room_names_reads_current_map_without_sending() -> None:
    api, send = make_api([])
    api.home = SimpleNamespace(
        current_map_data=SimpleNamespace(
            rooms=[
                SimpleNamespace(segment_id=16, raw_name="Kitchen"),
                SimpleNamespace(segment_id=17, raw_name=""),
                SimpleNamespace(segment_id=18, raw_name=None),
                SimpleNamespace(segment_id="bad", raw_name="Hall"),
                SimpleNamespace(segment_id=19, raw_name="Living room"),
            ]
        )
    )
    assert RawCommandSource(api).room_names() == {16: "Kitchen", 19: "Living room"}
    send.assert_not_awaited()


@pytest.mark.parametrize(
    "home_factory",
    [
        lambda: None,
        lambda: SimpleNamespace(current_map_data=None),
        lambda: SimpleNamespace(current_map_data=SimpleNamespace(rooms=None)),
    ],
)
def test_room_names_missing_returns_empty(home_factory: Any) -> None:
    api, send = make_api([])
    home = home_factory()
    if home is not None:
        api.home = home
    assert RawCommandSource(api).room_names() == {}
    send.assert_not_awaited()


def test_room_names_that_cannot_be_iterated_raise() -> None:
    api, send = make_api([])
    api.home = SimpleNamespace(current_map_data=SimpleNamespace(rooms=123))
    with pytest.raises(TypeError):
        RawCommandSource(api).room_names()
    send.assert_not_awaited()


def make_home_api(home: object) -> tuple[SimpleNamespace, AsyncMock]:
    api, send = make_api([])
    api.home = home
    return api, send


def named(segment_id: int, name: str | None) -> NamedRoomMapping:
    return NamedRoomMapping(segment_id=segment_id, iot_id="1", raw_name=name)


def test_protocol_declares_the_rooms_of_a_map() -> None:
    assert callable(CleanDataSource.rooms_of_map)


def test_rooms_of_map_reads_the_cached_map_without_sending() -> None:
    # The library's own classes, so that the names read are the real ones.
    maps = {
        0: CombinedMapInfo(map_flag=0, name="Ground", rooms=[named(16, "Kitchen")]),
        1: CombinedMapInfo(
            map_flag=1,
            name="Upstairs",
            rooms=[named(16, "Attic"), named(17, ""), named(18, None)],
        ),
    }
    api, send = make_home_api(SimpleNamespace(home_map_info=maps))
    source = RawCommandSource(api)
    assert source.rooms_of_map(1) == {16: "Attic"}
    assert source.rooms_of_map(0) == {16: "Kitchen"}
    assert isinstance(HomeTrait.home_map_info, property)
    send.assert_not_awaited()


@pytest.mark.parametrize("map_flag", [-1, 63, 2])
def test_rooms_of_map_is_empty_without_such_a_map(map_flag: int) -> None:
    # Even rooms filed under a flag that means "no map" are not read.
    rooms = SimpleNamespace(rooms=[named(16, "Kitchen")])
    maps = {-1: rooms, 63: rooms, 0: rooms}
    api, send = make_home_api(SimpleNamespace(home_map_info=maps))
    assert RawCommandSource(api).rooms_of_map(map_flag) == {}
    send.assert_not_awaited()


@pytest.mark.parametrize(
    "home",
    [
        None,
        SimpleNamespace(home_map_info=None),
        SimpleNamespace(home_map_info={0: SimpleNamespace(rooms=None)}),
    ],
)
def test_rooms_of_map_without_map_data_is_empty(home: object) -> None:
    api, send = make_home_api(home)
    assert RawCommandSource(api).rooms_of_map(0) == {}
    send.assert_not_awaited()


def test_rooms_of_map_that_cannot_be_read_raises() -> None:
    api, send = make_home_api(SimpleNamespace(home_map_info="junk"))
    with pytest.raises(AttributeError):
        RawCommandSource(api).rooms_of_map(0)
    send.assert_not_awaited()


JPEG = b"\xff\xd8\xff" + b"synthetic"
TIMED_OUT = "Command timed out after 10.0s"


def photo_block(block_type: int, payload: bytes) -> bytes:
    """One block of a ``get_photo`` answer: type, header size, payload size."""
    header = block_type.to_bytes(2, "little") + (8).to_bytes(2, "little")
    return header + len(payload).to_bytes(4, "little") + payload


PHOTO_ANSWER = photo_block(1, b"other") + photo_block(3, JPEG)


def make_photo_api(
    answer: object = PHOTO_ANSWER, camera: object = None
) -> tuple[SimpleNamespace, AsyncMock, AsyncMock]:
    """Return an api with the library's own trait, and its two channels."""
    blob = AsyncMock(side_effect=[answer])
    standard = AsyncMock(side_effect=[camera])
    trait = ObstaclePhotoTrait(SimpleNamespace(send_command=standard))
    # As the library wires the channel the trait asks for.
    trait._rpc_channel = SimpleNamespace(send_command=blob)
    api, _ = make_api([])
    api.obstacle_photos = trait
    return api, blob, standard


def test_protocol_declares_the_photo_members() -> None:
    assert isinstance(CleanDataSource.supports_photos, property)
    assert callable(CleanDataSource.obstacle_photos)
    assert callable(CleanDataSource.photo)
    assert callable(CleanDataSource.large_photo)
    assert callable(CleanDataSource.photos_enabled)


def test_photo_errors_are_plain_exceptions() -> None:
    assert PhotosUnsupported.__bases__ == (Exception,)
    assert PhotoTimeout.__bases__ == (Exception,)


def test_obstacle_photos_come_from_the_maps_without_a_request() -> None:
    data = MapData()
    data.obstacles_with_photo = [Obstacle(0, 0, ObstacleDetails(49, photo_name="p1"))]
    api, blob, standard = make_photo_api()
    api.home = SimpleNamespace(home_map_content={0: MapContent(map_data=data)})
    api.maps = SimpleNamespace(current_map=0)
    assert RawCommandSource(api).obstacle_photos() == [ObstaclePhotoRef("p1", 49)]
    assert isinstance(HomeTrait.home_map_content, property)
    api.command.send.assert_not_awaited()
    blob.assert_not_awaited()
    standard.assert_not_awaited()


def _map_with_photo(photo_id: str, code: int) -> MapContent:
    data = MapData()
    data.obstacles_with_photo = [
        Obstacle(0, 0, ObstacleDetails(code, photo_name=photo_id))
    ]
    return MapContent(map_data=data)


def test_only_the_current_map_is_read() -> None:
    api, _ = make_api([])
    api.home = SimpleNamespace(
        home_map_content={0: _map_with_photo("p0", 49), 1: _map_with_photo("p1", 50)}
    )
    api.maps = SimpleNamespace(current_map=1)
    assert RawCommandSource(api).obstacle_photos() == [ObstaclePhotoRef("p1", 50)]


@pytest.mark.parametrize(
    "maps",
    [
        None,
        SimpleNamespace(current_map=None),
        SimpleNamespace(current_map=63),
        SimpleNamespace(current_map=2),
    ],
)
def test_no_current_map_gives_no_refs(maps: object) -> None:
    api, _ = make_api([])
    api.home = SimpleNamespace(home_map_content={0: _map_with_photo("p0", 49)})
    if maps is not None:
        api.maps = maps
    assert RawCommandSource(api).obstacle_photos() == []


@pytest.mark.parametrize("home", [None, SimpleNamespace(home_map_content=None)])
def test_obstacle_photos_without_maps_are_none(home: object) -> None:
    api, _ = make_home_api(home)
    assert RawCommandSource(api).obstacle_photos() == []


async def test_photo_asks_for_the_small_one() -> None:
    api, blob, _ = make_photo_api()
    source = RawCommandSource(api)
    assert source.supports_photos is True
    assert await source.photo("p1") == JPEG
    blob.assert_awaited_once_with(
        RoborockCommand.GET_PHOTO, params={"img_id": "p1", "type": 1}
    )


async def test_large_photo_asks_type_zero() -> None:
    api, blob, _ = make_photo_api()
    assert await RawCommandSource(api).large_photo("p1") == JPEG
    blob.assert_awaited_once_with(
        RoborockCommand.GET_PHOTO, params={"img_id": "p1", "type": 0}
    )


@pytest.mark.parametrize("method", ["photo", "large_photo"])
@pytest.mark.parametrize("answer", [b"", photo_block(3, b"")])
async def test_an_empty_photo_is_an_error(method: str, answer: bytes) -> None:
    """The library takes only bytes that begin as a PNG or a JPEG."""
    api, _, _ = make_photo_api(answer)
    with pytest.raises(RoborockException):
        await getattr(RawCommandSource(api), method)("p1")


@pytest.mark.parametrize("answer", [None, {"result": "ok"}, "ok", ["ok"]])
async def test_large_photo_needs_bytes(answer: object) -> None:
    api, _, _ = make_photo_api(answer)
    with pytest.raises(ValueError, match="get_photo"):
        await RawCommandSource(api).large_photo("p1")


# Bit 10 of the camera status says that photos of map objects are taken.
@pytest.mark.parametrize(("status", "enabled"), [(1 << 10, True), (1 << 9, False)])
async def test_photos_enabled_reads_the_camera_status(
    status: int, enabled: bool
) -> None:
    api, blob, standard = make_photo_api(camera=[status])
    assert await RawCommandSource(api).photos_enabled() is enabled
    standard.assert_awaited_once_with(RoborockCommand.GET_CAMERA_STATUS)
    blob.assert_not_awaited()


@pytest.mark.parametrize("has_attribute", [False, True])
async def test_no_photo_trait(has_attribute: bool) -> None:
    api, send = make_api([])
    if has_attribute:
        api.obstacle_photos = None
    source = RawCommandSource(api)
    assert source.supports_photos is False
    with pytest.raises(PhotosUnsupported):
        await source.photo("p1")
    with pytest.raises(PhotosUnsupported):
        await source.large_photo("p1")
    with pytest.raises(PhotosUnsupported):
        await source.photos_enabled()
    send.assert_not_awaited()


async def call_photo(source: RawCommandSource, method: str) -> object:
    if method == "photos_enabled":
        return await source.photos_enabled()
    return await getattr(source, method)("p1")


PHOTO_METHODS = ["photo", "large_photo", "photos_enabled"]


@pytest.mark.parametrize("method", PHOTO_METHODS)
async def test_timeout_is_told_apart(method: str) -> None:
    error = RoborockException(TIMED_OUT)
    api, _, _ = make_photo_api(error, camera=error)
    with pytest.raises(PhotoTimeout) as raised:
        await call_photo(RawCommandSource(api), method)
    assert raised.value.__cause__ is error


@pytest.mark.parametrize("method", PHOTO_METHODS)
async def test_another_library_error_stays_one(method: str) -> None:
    error = RoborockException("No available connection to send command")
    api, _, _ = make_photo_api(error, camera=error)
    with pytest.raises(RoborockException) as raised:
        await call_photo(RawCommandSource(api), method)
    assert raised.value is error


def test_room_names_property_error_is_raised() -> None:
    class BrokenHome:
        @property
        def current_map_data(self) -> Any:
            raise RuntimeError("boom")

    api, send = make_api([])
    api.home = BrokenHome()
    with pytest.raises(RuntimeError):
        RawCommandSource(api).room_names()
    send.assert_not_awaited()
