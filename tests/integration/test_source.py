import asyncio
import gc
import json
import logging
import struct
from collections.abc import Callable
from contextlib import nullcontext, suppress
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from roborock.data import CombinedMapInfo, NamedRoomMapping
from roborock.data.v1.v1_code_mappings import RoborockDockTypeCode
from roborock.device_features import RoborockDockFeatures
from roborock.devices.rpc import v1_channel
from roborock.devices.rpc.v1_channel import BlobRpcChannel, RpcChannel, RpcStrategy
from roborock.devices.traits.v1.home import HomeTrait
from roborock.devices.traits.v1.map_content import MapContent, MapContentTrait
from roborock.devices.traits.v1.obstacle_photos import ObstaclePhotoTrait
from roborock.exceptions import (
    RoborockConnectionException,
    RoborockException,
    RoborockInvalidStatus,
    RoborockTimeout,
    RoborockUnsupportedFeature,
)
from roborock.map.map_parser import DEFAULT_DRAWABLES, MapParserConfig
from roborock.protocols.v1_protocol import (
    RequestMessage,
    SecurityData,
    create_blob_response_decoder,
    decode_rpc_response,
)
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol
from roborock.roborock_typing import RoborockCommand
from roborock.util import RoborockLoggerAdapter
from vacuum_map_parser_base.config.drawable import Drawable
from vacuum_map_parser_base.map_data import MapData, Obstacle, ObstacleDetails

from custom_components.roborock_dashboard import source as source_module
from custom_components.roborock_dashboard.parsing import (
    CleanRecordParseError,
    CleanTimeline,
    CleanTimelineEventType,
    CleanTimelineParseError,
    ObstaclePhotoRef,
    PastMap,
    PastMapUnavailable,
    PatrolPoint,
    cut_layers,
    parse_record_response,
)
from custom_components.roborock_dashboard.parsing.device_settings import (
    DeviceFacts,
    DeviceValues,
    DndSetting,
    DryerSetting,
    ReadName,
    RobotStatus,
)
from custom_components.roborock_dashboard.parsing.timers import (
    CleanTimer,
    TooManyTimers,
    UnreadTimer,
)
from custom_components.roborock_dashboard.source import (
    MAX_PAGES,
    TIMELINE_COMMAND,
    CleanDataSource,
    HistoryTimelineUnsupported,
    LiveTimelineUnsupported,
    PastMapsRefused,
    PastMapsUnsupported,
    PhotoMissing,
    PhotoNotSent,
    PhotoRefused,
    PhotosUnsupported,
    PhotoTimeout,
    RawCommandSource,
    RobotRun,
    RobotTimeout,
    TimelineIncomplete,
    robot_answered,
)
from tests.contract import (
    assert_live_timeline_contract,
    assert_record_contract,
    assert_record_timeline_contract,
)
from tests.map_helpers import (
    block,
    layered_map_file,
    map_file,
    patrol_photo_body,
    patrol_points_block,
)
from tests.parsing.test_blob import PART, blob, cut, frame
from tests.parsing.test_obstacles import at, picture
from tests.sim.house import HOUSE, KITCHEN, MapState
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
    api.clean_summary = SimpleNamespace(records=ids, clean_count=None, clean_time=None)
    return api, send


def make_record_source(ids: object, responses: list[object]) -> RawCommandSource:
    api, _ = make_record_api(ids, responses)
    return RawCommandSource(api)


def test_unsupported_error_is_a_plain_exception() -> None:
    assert LiveTimelineUnsupported.__bases__ == (Exception,)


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


def room_step(kind: CleanTimelineEventType, values: dict[str, Any]) -> dict[str, Any]:
    return {"t": BASE, "i": int(kind), "e": json.dumps(values)}


def steps(*events: dict[str, Any]) -> dict[str, Any]:
    return {
        "begin": BASE,
        "from": 0,
        "num": len(events),
        "more": 0,
        "events": [*events],
    }


ENTER = CleanTimelineEventType.segment_enter
ENDED = CleanTimelineEventType.segment_clean_end


@pytest.mark.parametrize(
    ("pages", "why"),
    [
        ([page(0, 3, more=1), {}], "no page after one with more to come"),
        ([page(0, 3, more=1), page(3, 0, more=1)], "an empty page with more to come"),
        ([page(0, 0, more=1)], "an empty page with more to come"),
        ([page(i, 1, more=1) for i in range(20)], "paging stopped at 20 pages"),
        ([page(0, 3) | {"num": 4}], "a page with another count of steps"),
        (
            [page(0, 3, more=1) | {"num": 4}, page(3, 1)],
            "a page with another count of steps",
        ),
        ([{"begin": BASE, "from": 0, "more": 0}], "a page with another count of steps"),
        ([page(5, 3)], "a page out of step"),
        ([page(0, 3) | {"begin": None}], "a page without a begin"),
        (
            [
                steps(
                    room_step(ENTER, {"2": 16}),
                    room_step(ENDED, {"2": "16"}),
                )
            ],
            "a room step without its room",
        ),
    ],
)
async def test_a_timeline_cut_short_says_so(
    caplog: pytest.LogCaptureFixture, pages: list[dict[str, Any]], why: str
) -> None:
    """The steps that came stay usable; only what needs the last one is told."""
    caplog.set_level(logging.DEBUG)

    timeline = await make_source(pages).live_timeline(None)

    assert not timeline.complete
    assert len(timeline.events) == sum(len(p.get("events", ())) for p in pages)
    assert f"Live timeline cut short: {why}" in caplog.messages


@pytest.mark.parametrize(
    "answers",
    [
        # Answered with nothing after a start over, or by the wrong part again.
        [page(10, 2, begin=BASE + 5000), {}],
        [page(10, 2, begin=BASE + 5000), page(10, 2, begin=BASE + 5000)],
        [page(10, 2, more=1), {}],
    ],
)
async def test_a_later_read_cut_short_says_so(answers: list[dict[str, Any]]) -> None:
    assert not (await make_source(answers).live_timeline(stored(10))).complete


@pytest.mark.parametrize(
    "answers",
    [
        [{}],
        [page(10, 0)],
        [{"begin": BASE, "from": 10, "num": 0, "more": 0}],
        [page(10, 2, more=1), page(12, 1)],
        [page(10, 2, begin=BASE + 5000), page(0, 12, begin=BASE + 5000)],
        [page(0, 4)],
    ],
)
async def test_a_timeline_read_to_its_end_is_complete(
    answers: list[dict[str, Any]],
) -> None:
    assert (await make_source(answers).live_timeline(stored(10))).complete


async def test_a_room_step_without_its_room_counts_until_the_next_one() -> None:
    source = make_source(
        [
            steps(
                room_step(ENTER, {"2": 16}),
                room_step(ENDED, {}),
                room_step(ENTER, {"2": 17}),
            )
        ]
    )
    assert (await source.live_timeline(None)).complete


async def test_a_cut_stays_until_the_missing_steps_come(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    source = make_source([page(0, 3, more=1), {}, {}, page(3, 0, more=1), page(3, 2)])
    timeline = await source.live_timeline(None)
    assert caplog.text.count("cut short") == 1
    for _ in range(2):
        timeline = await source.live_timeline(timeline)
        assert not timeline.complete
    # The same cut is not logged again.
    assert caplog.text.count("cut short") == 1

    timeline = await source.live_timeline(timeline)

    assert timeline.complete
    assert len(timeline.events) == 5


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


@pytest.mark.parametrize(
    ("records", "clean_count", "clean_time", "expected"),
    [
        # Read, and the robot has never cleaned.
        ([], 0, 0, True),
        # Not read yet: core's trait starts with none of them.
        (None, None, None, False),
        ([], None, 0, False),
        (None, 0, 0, False),
        ([], 0, None, False),
        # The fields disagree, or a clean is listed.
        ([], 3, 0, False),
        ([], 0, 1200, False),
        ([BASE], 0, 0, False),
        ([BASE], 1, 1200, False),
        # Not an int: a boolean is not a number.
        ([], False, 0, False),
        ([], "0", 0, False),
        ([], 0, False, False),
        ([], 0, "0", False),
    ],
)
def test_lists_no_cleans_only_when_the_summary_says_so(
    records: object, clean_count: object, clean_time: object, expected: bool
) -> None:
    api, send = make_record_api(records)
    api.clean_summary.clean_count = clean_count
    api.clean_summary.clean_time = clean_time
    assert RawCommandSource(api).lists_no_cleans() is expected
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


def photo_frames(
    request_id: int, data: bytes = PHOTO_ANSWER, header_size: int = 56
) -> list[RoborockMessage]:
    """A blob answer in two frames, 300 and 301, as a large photo comes."""
    payload = bytearray(blob(data, header_size=header_size))
    payload[8:12] = request_id.to_bytes(4, "little")
    first, last = cut(bytes(payload), 2)
    return [frame(first, 1, protocol=PART), frame(last, 2)]


class Transport:
    """Stands in for the cloud channel: publishing a request answers it."""

    def __init__(self, answer: Callable[[int], list[RoborockMessage]]) -> None:
        self.answer = answer
        self.sent: list[RequestMessage] = []
        self.listeners: list[Callable[[RoborockMessage], None]] = []

    def encode(self, request: RequestMessage) -> RoborockMessage:
        self.sent.append(request)
        return RoborockMessage(protocol=RoborockMessageProtocol.RPC_REQUEST)

    async def subscribe(
        self, callback: Callable[[RoborockMessage], None]
    ) -> Callable[[], None]:
        self.listeners.append(callback)
        return lambda: self.listeners.remove(callback)

    async def publish(self, message: RoborockMessage) -> None:
        for part in self.answer(self.sent[-1].request_id):
            for listener in list(self.listeners):
                listener(part)


def make_photo_api(
    answer: Callable[[int], list[RoborockMessage]] = photo_frames,
    *,
    key_error: Exception | None = None,
    camera: object = None,
) -> tuple[SimpleNamespace, SimpleNamespace]:
    """Return an api with the library's own trait and blob channel.

    Only what goes to the robot is made up: ``key`` answers the key request,
    ``transport`` the photo request, ``standard`` the camera status.
    """
    key = AsyncMock(return_value={"pub_key": {"e": "made-up"}}, side_effect=key_error)
    transport = Transport(answer)
    health = AsyncMock()
    strategy = RpcStrategy(
        name="mqtt",
        channel=transport,
        encoder=transport.encode,
        decoder=create_blob_response_decoder(),
        health_manager=health,
    )
    logger = RoborockLoggerAdapter(duid="fake", logger=logging.getLogger("fake"))
    standard = AsyncMock(side_effect=[camera])
    trait = ObstaclePhotoTrait(SimpleNamespace(send_command=standard))
    # As the library wires the channel the trait asks for.
    trait._rpc_channel = BlobRpcChannel(
        SimpleNamespace(send_command=key),
        RpcChannel(lambda: [strategy], logger),
        SecurityData(endpoint="made-up", nonce=bytes(16)),
    )
    api, _ = make_api([])
    api.obstacle_photos = trait
    return api, SimpleNamespace(
        key=key, transport=transport, health=health, standard=standard
    )


def test_protocol_declares_the_photo_members() -> None:
    assert isinstance(CleanDataSource.supports_photos, property)
    assert callable(CleanDataSource.obstacle_photos)
    assert callable(CleanDataSource.photo)
    assert not hasattr(CleanDataSource, "large_photo")
    assert callable(CleanDataSource.photos_enabled)


def test_photo_errors_are_plain_exceptions() -> None:
    assert PhotosUnsupported.__bases__ == (Exception,)
    assert PhotoTimeout.__bases__ == (RobotTimeout,)


def test_obstacle_photos_come_from_the_maps_without_a_request() -> None:
    data = MapData()
    data.obstacles_with_photo = [Obstacle(0, 0, ObstacleDetails(49, photo_name="p1"))]
    api, robot = make_photo_api()
    api.home = SimpleNamespace(home_map_content={0: MapContent(map_data=data)})
    api.maps = SimpleNamespace(current_map=0)
    assert RawCommandSource(api).obstacle_photos() == [ObstaclePhotoRef("p1", 49)]
    assert isinstance(HomeTrait.home_map_content, property)
    api.command.send.assert_not_awaited()
    robot.key.assert_not_awaited()
    robot.standard.assert_not_awaited()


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


async def test_photo_joins_a_large_answer() -> None:
    api, robot = make_photo_api()
    source = RawCommandSource(api)
    assert source.supports_photos is True
    assert await source.photo("p1") == JPEG
    [request] = robot.transport.sent
    assert request.method == RoborockCommand.GET_PHOTO
    assert request.params["data_filter"] == {"img_id": "p1", "type": 0}
    robot.key.assert_awaited_once_with(RoborockCommand.GET_RANDOM_PKEY)
    robot.health.on_success.assert_awaited_once()
    # A decoder per request: the same frames are joined again.
    assert await source.photo("p1") == JPEG


async def test_an_empty_answer_is_no_photo() -> None:
    """The robot has none: told apart from an error, it is given up at once."""
    api, _ = make_photo_api(lambda request_id: photo_frames(request_id, b""))
    with pytest.raises(PhotoMissing):
        await RawCommandSource(api).photo("p1")


async def test_an_empty_picture_in_an_answer_is_an_error_answer() -> None:
    """The library takes only bytes that begin as a PNG or a JPEG."""
    api, _ = make_photo_api(
        lambda request_id: photo_frames(request_id, photo_block(3, b""))
    )
    with pytest.raises(PhotoRefused, match="an unreadable answer") as raised:
        await RawCommandSource(api).photo("p1")
    assert isinstance(raised.value.__cause__, RoborockException)


@pytest.mark.parametrize("answer", [None, {"result": "ok"}, "ok", ["ok"]])
async def test_photo_needs_bytes(answer: object) -> None:
    api, _ = make_photo_api()
    with (
        patch.object(BlobRpcChannel, "send_command", AsyncMock(return_value=answer)),
        pytest.raises(PhotoRefused, match="get_photo"),
    ):
        await RawCommandSource(api).photo("p1")


# The robot's own error answers, as the library raises them (pinned in
# test_core_compat.py), and failures of the library or the connection.
ROBOT_ANSWERS = [
    RoborockException({"code": -10000, "message": "made-up"}),
    RoborockInvalidStatus({"code": -10007, "message": "invalid status"}),
    RoborockUnsupportedFeature("The method called is not recognized"),
    RoborockException("Unexpected API Result: retry"),
    RoborockException("Invalid V1 message format: missing 'result' in data point"),
    RoborockException("get_random_pkey response did not contain a public key"),
    RoborockException("a made-up error text of the robot"),
    RoborockException("Failed to get photo"),
]
OUR_FAILURES = [
    RoborockException("No available connection to send command"),
    RoborockException("Failed to publish MQTT message: made-up"),
    RoborockException("Unexpected error: made-up"),
    RoborockException("Command timed out after 10.0s"),
    RoborockConnectionException("Not connected to device"),
    RoborockTimeout("made-up"),
    RoborockException(),
    RoborockException("Error subscribing to topic: made-up"),
    RoborockException("Error starting MQTT session: made-up"),
    RoborockException("Unexpected error starting session: made-up"),
    RoborockException("Authorization error starting MQTT session: made-up"),
    RoborockException("Failed to encode MQTT message: made-up"),
    RoborockException("Failed to send message: made-up"),
    RoborockException("Failed to connect to device with any known protocol"),
    RoborockException("Not connected to device"),
    RoborockException("Network info failed for device made-up"),
    RoborockException("Error connecting to local device made-up"),
]


@pytest.mark.parametrize("error", ROBOT_ANSWERS)
def test_the_robot_s_error_answers_are_told_apart(error: RoborockException) -> None:
    assert robot_answered(error)


@pytest.mark.parametrize("error", OUR_FAILURES)
def test_failures_of_the_library_are_no_answers(error: RoborockException) -> None:
    assert not robot_answered(error)


@pytest.mark.parametrize("error", ROBOT_ANSWERS[:2] + ROBOT_ANSWERS[3:])
async def test_a_photo_error_answer_is_refused(error: RoborockException) -> None:
    api, _ = make_photo_api()
    with (
        patch.object(BlobRpcChannel, "send_command", AsyncMock(side_effect=error)),
        pytest.raises(PhotoRefused, match="an error answer") as raised,
    ):
        await RawCommandSource(api).photo("p1")
    assert raised.value.__cause__ is error


# A timeout is told apart before (``PhotoTimeout``).
@pytest.mark.parametrize("error", OUR_FAILURES[:3] + OUR_FAILURES[4:])
async def test_a_photo_failure_of_ours_passes_through(error: RoborockException) -> None:
    api, _ = make_photo_api()
    with (
        patch.object(BlobRpcChannel, "send_command", AsyncMock(side_effect=error)),
        pytest.raises(RoborockException) as raised,
    ):
        await RawCommandSource(api).photo("p1")
    assert raised.value is error


@pytest.mark.parametrize("error", ROBOT_ANSWERS[:2] + ROBOT_ANSWERS[3:])
async def test_a_map_error_answer_is_no_map(error: RoborockException) -> None:
    api, _ = make_map_api(answer=error)
    with pytest.raises(PastMapUnavailable, match="error answer") as raised:
        await RawCommandSource(api).record_map(1700000000)
    assert raised.value.reason == "error answer"


async def test_photo_tells_a_timeout_apart() -> None:
    api, robot = make_photo_api(lambda request_id: photo_frames(request_id)[:1])
    with patch.object(v1_channel, "_TIMEOUT", 0.01), pytest.raises(PhotoTimeout):
        await RawCommandSource(api).photo("p1")
    robot.health.on_timeout.assert_awaited_once()


async def test_a_refused_photo_answer_is_logged(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The library logs only the type of what the decoder raises."""
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    api, _ = make_photo_api(lambda request_id: photo_frames(request_id, header_size=8))
    with patch.object(v1_channel, "_TIMEOUT", 0.01), pytest.raises(PhotoTimeout):
        await RawCommandSource(api).photo("p1")
    assert (
        "Obstacle photo answer refused: Invalid V1 blob response header size"
        in caplog.messages
    )


@pytest.mark.parametrize(
    "change",
    [
        "not set up",
        "another blob channel",
        "an attribute gone",
        "another raw channel",
        "another strategy",
        "no decoder field",
    ],
)
async def test_photo_with_another_library_channel(change: str) -> None:
    """The other kinds hold all that is read later: only their kind is wrong."""
    api, robot = make_photo_api()
    trait = api.obstacle_photos
    blob = trait._rpc_channel
    raw = blob._raw_blob_rpc_channel
    patched = nullcontext()
    if change == "not set up":
        trait._rpc_channel = None  # as the library builds a trait
    elif change == "another blob channel":
        trait._rpc_channel = SimpleNamespace(
            _rpc_channel=blob._rpc_channel,
            _raw_blob_rpc_channel=raw,
            _security_data=blob._security_data,
        )
    elif change == "an attribute gone":
        del blob._security_data
    elif change == "another raw channel":
        blob._raw_blob_rpc_channel = SimpleNamespace(
            _rpc_strategies_cb=raw._rpc_strategies_cb, _logger=raw._logger
        )
    elif change == "another strategy":
        raw._rpc_strategies_cb = lambda: [SimpleNamespace(decoder=None)]
    else:
        patched = patch(
            "custom_components.roborock_dashboard.source.fields", return_value=()
        )
    with patched, pytest.raises(PhotosUnsupported):
        await RawCommandSource(api).photo("p1")
    robot.key.assert_not_awaited()
    assert robot.transport.sent == []


# Bit 10 of the camera status says that photos of map objects are taken.
@pytest.mark.parametrize(("status", "enabled"), [(1 << 10, True), (1 << 9, False)])
async def test_photos_enabled_reads_the_camera_status(
    status: int, enabled: bool
) -> None:
    api, robot = make_photo_api(camera=[status])
    assert await RawCommandSource(api).photos_enabled() is enabled
    robot.standard.assert_awaited_once_with(RoborockCommand.GET_CAMERA_STATUS)
    robot.key.assert_not_awaited()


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
        await source.photos_enabled()
    send.assert_not_awaited()


async def call_photo(source: RawCommandSource, method: str) -> object:
    if method == "photos_enabled":
        return await source.photos_enabled()
    return await source.photo("p1")


PHOTO_METHODS = ["photo", "photos_enabled"]


@pytest.mark.parametrize("method", PHOTO_METHODS)
async def test_timeout_is_told_apart(method: str) -> None:
    error = RoborockException(TIMED_OUT)
    api, _ = make_photo_api(key_error=error, camera=error)
    with pytest.raises(PhotoTimeout) as raised:
        await call_photo(RawCommandSource(api), method)
    assert raised.value.__cause__ is error


@pytest.mark.parametrize("method", PHOTO_METHODS)
async def test_another_library_error_stays_one(method: str) -> None:
    error = RoborockException("No available connection to send command")
    api, _ = make_photo_api(key_error=error, camera=error)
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


PNG = b"\x89PNG\r\n\x1a\nsynthetic"


def make_map_api(
    answer: object = b"raw-map",
    parsed: object = None,
    parse_error: Exception | None = None,
) -> tuple[SimpleNamespace, SimpleNamespace]:
    """An api whose map trait is a stand-in: only what goes to the robot is made up."""
    send = AsyncMock(side_effect=answer if isinstance(answer, Exception) else None)
    if not isinstance(answer, Exception):
        send.return_value = answer
    parse = AsyncMock(return_value=parsed, side_effect=parse_error)
    api, _ = make_api([])
    api.map_content = SimpleNamespace(
        rpc_channel=SimpleNamespace(send_command=send),
        converter=SimpleNamespace(async_parse_map_content=parse),
    )
    return api, SimpleNamespace(send=send, parse=parse)


def _past_content(**lists: list[Obstacle]) -> MapContent:
    content = picture(**lists)
    content.image_content = PNG
    return content


async def test_record_map_returns_png_and_obstacles() -> None:
    content = _past_content(obstacles_with_photo=[at(20, 10, photo="p1")])
    api, robot = make_map_api(parsed=content)
    source = RawCommandSource(api)
    assert source.supports_past_maps is True
    found = await source.record_map(1700000000)
    assert found.png == PNG
    assert found.obstacles is not None
    assert [item.code for item in found.obstacles.obstacles] == [49]
    robot.parse.assert_awaited_once_with(b"raw-map")


async def test_record_map_rotated_gives_png_without_obstacles() -> None:
    content = _past_content(rotation=90, obstacles_with_photo=[at(20, 10, photo="p1")])
    api, _ = make_map_api(parsed=content)
    found = await RawCommandSource(api).record_map(1700000000)
    assert found == PastMap(PNG, None)


async def test_record_map_uses_the_other_dock_of_the_status() -> None:
    content = _past_content(obstacles=[at(20, 10)])
    content.map_data.charger = at(20, 10)  # type: ignore[union-attr]
    api, _ = make_map_api(parsed=content)
    api.status = SimpleNamespace(dock_type=RoborockDockTypeCode.o3_dock)
    found = await RawCommandSource(api).record_map(1)
    assert found.obstacles is not None
    assert found.obstacles.skipped.dock_radius == 600


@pytest.mark.parametrize("answer", [b"", None, {"result": "ok"}, "ok", ["ok"]])
async def test_record_map_empty_answer_raises_empty(answer: object) -> None:
    """No bytes is no map; nothing is parsed."""
    api, robot = make_map_api(answer=answer)
    with pytest.raises(PastMapUnavailable) as raised:
        await RawCommandSource(api).record_map(1700000000)
    assert raised.value.reason == "empty"
    robot.parse.assert_not_awaited()


async def test_record_map_a_parsed_map_without_picture_is_empty() -> None:
    api, _ = make_map_api(parsed=MapContent(image_content=None, map_data=MapData()))
    with pytest.raises(PastMapUnavailable) as raised:
        await RawCommandSource(api).record_map(1700000000)
    assert raised.value.reason == "empty"


@pytest.mark.parametrize(
    "error",
    [
        TypeError("SECRET-PAYLOAD"),
        ValueError("SECRET-PAYLOAD"),
        RoborockException("SECRET-PAYLOAD"),
    ],
)
async def test_record_map_unparseable_answer(
    error: Exception, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    api, _ = make_map_api(parse_error=error)
    with pytest.raises(PastMapUnavailable) as raised:
        await RawCommandSource(api).record_map(1700000000)
    assert raised.value.reason == "unparseable"
    assert raised.value.__cause__ is error
    assert "SECRET-PAYLOAD" not in str(raised.value)
    assert "SECRET-PAYLOAD" not in caplog.text
    assert f"Past map answer unreadable: {type(error).__name__}" in caplog.messages


@pytest.mark.parametrize("begin", [1700000000, 1712345678])
async def test_record_map_sends_only_the_read_command_with_start_time(
    begin: int,
) -> None:
    api, robot = make_map_api(parsed=_past_content())
    await RawCommandSource(api).record_map(begin)
    robot.send.assert_awaited_once_with(
        RoborockCommand.GET_CLEAN_RECORD_MAP, params={"start_time": begin}
    )
    assert RoborockCommand.GET_CLEAN_RECORD_MAP == "get_clean_record_map"
    api.command.send.assert_not_awaited()


@pytest.mark.parametrize("trait", ["gone", "not built", "not set up"])
async def test_record_map_unsupported_sends_nothing(trait: str) -> None:
    api, robot = make_map_api(parsed=_past_content())
    if trait == "gone":
        del api.map_content
    elif trait == "not built":
        api.map_content = MapContentTrait()  # no channel attribute yet
    else:
        api.map_content = MapContentTrait()
        api.map_content._rpc_channel = None  # the library's ValueError
    source = RawCommandSource(api)
    assert source.supports_past_maps is False
    with pytest.raises(PastMapsUnsupported):
        await source.record_map(1700000000)
    robot.send.assert_not_awaited()
    api.command.send.assert_not_awaited()


async def test_a_map_timeout_is_a_robot_timeout_not_a_photo_one() -> None:
    error = RoborockException(TIMED_OUT)
    api, _ = make_map_api(answer=error)
    with pytest.raises(RobotTimeout, match="a map request timed out") as raised:
        await RawCommandSource(api).record_map(1700000000)
    assert not isinstance(raised.value, PhotoTimeout)
    assert raised.value.__cause__ is error


async def test_a_robot_that_does_not_know_the_map_command_refuses_past_maps() -> None:
    """``unknown_method``, if the channel delivers it (7.41.0's map channel does not).

    The stand-in channel raises what the library raises for such a reply on its
    RPC channels; ``test_core_compat.py`` pins that the map channel drops it.
    """
    error = RoborockUnsupportedFeature("not recognized")
    api, _ = make_map_api(answer=error)
    with pytest.raises(PastMapsRefused) as raised:
        await RawCommandSource(api).record_map(1700000000)
    assert raised.value.__cause__ is error


def test_core_map_response_is_the_trait_s_raw_answer_or_none() -> None:
    api, _ = make_map_api()
    source = RawCommandSource(api)
    assert source.core_map_response() is None  # a stand-in trait without one
    raw = b"core map"
    api.map_content = MapContent(raw_api_response=raw)
    assert source.core_map_response() is raw
    del api.map_content
    assert source.core_map_response() is None
    assert callable(CleanDataSource.core_map_response)


async def test_another_map_request_error_passes_through() -> None:
    error = RoborockException("No available connection to send command")
    api, _ = make_map_api(answer=error)
    with pytest.raises(RoborockException) as raised:
        await RawCommandSource(api).record_map(1700000000)
    assert raised.value is error


async def test_record_map_cuts_the_layers_of_the_same_answer() -> None:
    raw = layered_map_file()
    api, robot = make_map_api(answer=raw, parsed=_past_content())

    found = await RawCommandSource(api).record_map(1700000000)

    assert found.png == PNG
    assert found.layers == cut_layers(raw)
    assert found.layers_error is None
    robot.send.assert_awaited_once()
    robot.parse.assert_awaited_once_with(raw)
    # The route of a clean is never shown in a repr.
    assert repr(cut_layers(raw)) not in repr(found)


async def test_record_map_without_any_layer_block_cuts_to_no_data() -> None:
    api, _ = make_map_api(answer=map_file(block(7, b"goal")), parsed=_past_content())

    found = await RawCommandSource(api).record_map(1)

    assert found.layers == b""


async def test_a_cut_that_fails_never_fails_the_picture(
    caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")

    def broken(data: bytes, *, patrol: bool) -> bytes:
        raise RuntimeError("SECRET-PAYLOAD")

    monkeypatch.setattr(source_module, "cut_layers", broken)
    api, _ = make_map_api(answer=layered_map_file(), parsed=_past_content())

    found = await RawCommandSource(api).record_map(1)

    assert found.png == PNG
    assert found.layers is None
    assert found.layers_error == "RuntimeError"
    assert "Past map layers not cut: RuntimeError" in caplog.messages
    assert "SECRET-PAYLOAD" not in caplog.text


async def test_record_map_of_bytes_that_are_no_map_file_has_no_layers() -> None:
    api, _ = make_map_api(parsed=_past_content())

    found = await RawCommandSource(api).record_map(1)

    assert found.png == PNG
    assert found.layers is None
    assert found.layers_error == "not a map file"


async def test_a_cut_off_answer_has_no_layers(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    raw = layered_map_file() + (3).to_bytes(2, "little") + (8).to_bytes(2, "little")
    api, _ = make_map_api(answer=raw, parsed=_past_content())

    found = await RawCommandSource(api).record_map(1)
    layers = await RawCommandSource(api).record_layers(1)

    assert found.png == PNG
    assert found.layers is None
    assert found.layers_error == "truncated"
    assert layers is None
    assert caplog.messages.count("Past map layers not cut: truncated") == 2


_PATROL_WAY = HOUSE.sweep(KITCHEN)
_X, _Y = HOUSE.center(KITCHEN)
_OBSTACLE = struct.pack("<HHH", _X, _Y, 3)


@pytest.mark.parametrize(
    ("drawable", "mark"),
    [
        (Drawable.MOP_PATH, block(18, b"\x01" * len(_PATROL_WAY))),
        (Drawable.OBSTACLES, block(13, _OBSTACLE, count=1)),
        (Drawable.IGNORED_OBSTACLES, block(14, _OBSTACLE, count=1)),
        (Drawable.OBSTACLES_WITH_PHOTO, block(15, _OBSTACLE, count=1)),
        (Drawable.IGNORED_OBSTACLES_WITH_PHOTO, block(16, _OBSTACLE, count=1)),
        (
            Drawable.ZONES,
            block(6, struct.pack("<HHHH", _X, _Y, _X + 900, _Y + 900), count=1),
        ),
    ],
    ids=lambda value: value.name if isinstance(value, Drawable) else "",
)
async def test_the_map_of_a_patrol_is_drawn_without_the_marks_of_cleans(
    drawable: Drawable, mark: bytes
) -> None:
    """With core's option on, where what is of an earlier clean would show."""
    raw = HOUSE.map_bytes(MapState(path=_PATROL_WAY, obstacles=()))
    drawables = [name for name, on in DEFAULT_DRAWABLES.items() if on]
    config = MapParserConfig(drawables=[*drawables, drawable])

    async def drawn(answer: bytes, *, patrol: bool) -> PastMap:
        api, robot = make_map_api(answer=answer)
        api.map_content.converter = MapContentTrait(config).converter
        found = await RawCommandSource(api).record_map(1700000000, patrol=patrol)
        robot.send.assert_awaited_once_with(
            RoborockCommand.GET_CLEAN_RECORD_MAP, params={"start_time": 1700000000}
        )
        return found

    plain = await drawn(raw, patrol=False)
    assert (await drawn(raw + mark, patrol=False)).png != plain.png
    patrol = await drawn(raw + mark, patrol=True)
    assert patrol.png == plain.png
    # Nor does its file have them.
    assert patrol.layers == cut_layers(raw, patrol=True)
    assert plain.layers


@pytest.mark.parametrize(
    "answer", [b"no map file", layered_map_file() + b"\x03\x00\x08\x00"]
)
async def test_the_map_of_a_patrol_that_cannot_be_cut_is_unparseable(
    answer: bytes, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    api, robot = make_map_api(answer=answer, parsed=_past_content())
    with pytest.raises(PastMapUnavailable) as raised:
        await RawCommandSource(api).record_map(1700000000, patrol=True)
    assert raised.value.reason == "unparseable"
    robot.send.assert_awaited_once()
    robot.parse.assert_not_awaited()
    assert "Past map answer unreadable: MapFileParseError" in caplog.messages


async def test_record_layers_sends_the_same_request_and_never_reads_the_picture() -> (
    None
):
    raw = layered_map_file()
    api, robot = make_map_api(answer=raw, parse_error=ValueError("not asked"))

    layers = await RawCommandSource(api).record_layers(1712345678)

    assert layers == cut_layers(raw)
    robot.send.assert_awaited_once_with(
        RoborockCommand.GET_CLEAN_RECORD_MAP, params={"start_time": 1712345678}
    )
    robot.parse.assert_not_awaited()
    api.command.send.assert_not_awaited()


async def test_record_layers_of_bytes_that_are_no_map_file_is_none() -> None:
    api, _ = make_map_api()

    assert await RawCommandSource(api).record_layers(1) is None


@pytest.mark.parametrize(
    ("answer", "raised"),
    [
        (b"", PastMapUnavailable),
        (RoborockException(TIMED_OUT), RobotTimeout),
        (RoborockUnsupportedFeature("not recognized"), PastMapsRefused),
        (
            RoborockException("No available connection to send command"),
            RoborockException,
        ),
    ],
)
async def test_record_layers_raises_as_record_map(
    answer: object, raised: type[Exception]
) -> None:
    api, _ = make_map_api(answer=answer)

    with pytest.raises(raised):
        await RawCommandSource(api).record_layers(1)


async def test_record_layers_unsupported_sends_nothing() -> None:
    api, robot = make_map_api()
    del api.map_content

    with pytest.raises(PastMapsUnsupported):
        await RawCommandSource(api).record_layers(1)
    robot.send.assert_not_awaited()


def test_timeout_is_a_robot_timeout_and_a_photo_timeout_is_still_one() -> None:
    assert RobotTimeout.__bases__ == (Exception,)
    assert PhotoTimeout.__bases__ == (RobotTimeout,)
    assert PastMapsUnsupported.__bases__ == (Exception,)
    assert isinstance(CleanDataSource.supports_past_maps, property)
    assert callable(CleanDataSource.record_map)
    assert callable(CleanDataSource.record_layers)


def test_protocol_declares_the_capture_from_the_status() -> None:
    assert callable(CleanDataSource.capture_from_status)
    assert callable(CleanDataSource.camera_status)


def source_with_camera_status(value: object) -> RawCommandSource:
    api, _ = make_api([])
    api.status = SimpleNamespace(camera_status=value)
    return RawCommandSource(api)


# Bit 10 (obstacle photos) decides, as the Roborock app reads it; 28071 and 10663
# are the values of a Saros with the app's setting on and off.
@pytest.mark.parametrize(
    ("value", "capture"),
    [
        (3457, True),
        (28071, True),
        (10663, False),
        (1 << 10, True),
        (1, False),  # the camera only
        (0, False),
        (None, None),
        (True, None),
        (False, None),
        ("3457", None),
        (3457.0, None),
    ],
)
def test_capture_from_status(value: object, capture: bool | None) -> None:
    source = source_with_camera_status(value)
    assert source.capture_from_status() is capture


def test_capture_from_status_without_a_status_or_a_field() -> None:
    api, _ = make_api([])
    api.status = None
    assert RawCommandSource(api).capture_from_status() is None
    del api.status
    assert RawCommandSource(api).capture_from_status() is None
    api.status = SimpleNamespace()
    assert RawCommandSource(api).capture_from_status() is None


def test_the_raw_camera_status_is_an_int_or_none() -> None:
    assert source_with_camera_status(28071).camera_status() == 28071
    assert source_with_camera_status(True).camera_status() is None
    assert source_with_camera_status(None).camera_status() is None


async def test_capture_from_status_sends_nothing() -> None:
    api, send = make_api([])
    api.status = SimpleNamespace(camera_status=28071)
    assert RawCommandSource(api).capture_from_status() is True
    send.assert_not_awaited()


@pytest.mark.parametrize(("dock", "tray"), [(16, True), (42, True), (10, False)])
def test_the_dock_has_a_tray_by_the_library_s_flags_of_its_features(
    dock: int, tray: bool
) -> None:
    features = SimpleNamespace(
        dock_features=RoborockDockFeatures.from_dock_type(RoborockDockTypeCode(dock))
    )
    source = RawCommandSource(SimpleNamespace(device_features=features))
    assert source.dock_has_tray is tray


@pytest.mark.parametrize(
    "features",
    [SimpleNamespace(), SimpleNamespace(dock_features=None), None],
)
def test_without_dock_features_the_dock_has_no_tray(features: object) -> None:
    api = SimpleNamespace(device_features=features)
    assert RawCommandSource(api).dock_has_tray is False


ROBOT_FLAGS = (
    "is_hot_wash_towel_supported",
    "is_auto_collection_2_supported",
    "is_dry_interval_timer_supported",
    "is_clean_fluid_delivery_supported",
    "is_dust_collection_setting_supported",
    "is_collect_dust_mode_supported",
    "is_supported_drying",
    "is_carpet_supported",
    "is_carpet_custom_clean_supported",
    "is_setting_carpet_first_supported",
    "is_no_need_carpet_press_set_supported",
    "is_carpet_deep_clean_supported",
    "is_side_brush_lift_carpet_supported",
    "is_carpet_shape_type_supported",
    "is_detect_wire_carpet_supported",
    "is_clean_direct_status_supported",
    "is_auto_tear_down_mop_supported",
    "is_right_brush_stretch_supported",
    "is_corner_mop_stretch_supported",
    "is_gap_deep_clean_supported",
    "is_dirty_replenish_clean_supported",
    "is_dirty_object_detect_supported",
    "is_pet_supplies_deep_clean_supported",
    "is_avoid_collision_mode_supported",
    "is_two_gears_no_collision_supported",
    "is_voice_control_supported",
    "is_voice_control_led_supported",
    "is_set_child_supported",
    "is_led_status_switch_supported",
    "is_flow_led_setting_supported",
    "is_supported_valley_electricity",
    "is_offline_map_supported",
    "is_support_custom_dnd",
    "is_ai_recognition_setting_supported",
    "is_pet_snapshot_supported",
)
DOCK_FLAGS = (
    "is_washable",
    "is_collectable",
    "is_dryable",
    "is_simple_wash_mode_supported",
    "is_high_tmp_water_supported",
    "is_steam_wash_supported",
    "is_clean_fluid_auto_delivery_supported",
)


def _facts_api(robot: str | None = None, dock: str | None = None) -> SimpleNamespace:
    """A robot with one feature of its own and one of its dock."""
    return SimpleNamespace(
        device_features=SimpleNamespace(
            **{name: name == robot for name in ROBOT_FLAGS},
            dock_features=SimpleNamespace(
                dock_type=RoborockDockTypeCode(16),
                **{name: name == dock for name in DOCK_FLAGS},
            ),
        ),
    )


@pytest.mark.parametrize("name", [*ROBOT_FLAGS, *DOCK_FLAGS])
def test_device_facts_take_each_feature_from_its_own_field(name: str) -> None:
    api = _facts_api(robot=name) if name in ROBOT_FLAGS else _facts_api(dock=name)
    facts = RawCommandSource(api, "roborock.vacuum.a144").device_facts()
    assert facts.model == "roborock.vacuum.a144"
    assert facts.dock_type == 16
    found = {flag for flag in (*ROBOT_FLAGS, *DOCK_FLAGS) if getattr(facts, flag)}
    assert found == {name}


@pytest.mark.parametrize(
    ("lab_status", "saves"),
    [(0, False), (1, True), (2, False), (3, True), (None, None), (True, None)],
)
def test_device_facts_say_whether_the_map_is_saved(
    lab_status: object, saves: bool | None
) -> None:
    api = _facts_api()
    api.status = SimpleNamespace(lab_status=lab_status)
    assert RawCommandSource(api).device_facts().saves_map is saves


@pytest.mark.parametrize(
    ("camera_status", "on"), [(0x401, True), (0x400, False), (None, None)]
)
def test_device_facts_say_whether_obstacles_are_recognized(
    camera_status: int | None, on: bool | None
) -> None:
    api = _facts_api()
    api.status = SimpleNamespace(camera_status=camera_status)
    assert RawCommandSource(api).device_facts().recognizes_obstacles is on


@pytest.mark.parametrize(
    ("library", "text", "several"),
    [
        (True, None, True),
        # The library keeps its features over a firmware update.
        (False, "1" + "0" * 35, True),
        (False, "00" + "F" + "0" * 35, True),
        (False, "e" + "f" * 35, False),
        (False, "", False),
        (False, None, False),
        (False, 1 << 140, False),
        (False, "0x1" + "0" * 35, False),
        (None, None, False),
    ],
)
def test_device_facts_say_whether_there_are_several_quiet_periods(
    library: bool | None, text: object, several: bool
) -> None:
    api = _facts_api()
    api.device_features.is_support_multiple_dnd_time_periods_supported = library
    device = SimpleNamespace(new_feature_set=text)
    facts = RawCommandSource(api, device_info=device).device_facts()
    assert facts.has_dnd_list is several


def test_without_a_dock_the_facts_and_values_are_empty() -> None:
    api = SimpleNamespace(device_features=None)
    source = RawCommandSource(api)
    empty = DeviceFacts(
        model=None,
        dock_type=None,
        is_dock_known=False,
        wash_towel_modes=(),
        has_cleaning_fluid=False,
        saves_map=None,
        has_dnd_list=False,
        product_features=frozenset(),
        may_take_photos=False,
        **dict.fromkeys((*ROBOT_FLAGS, *DOCK_FLAGS), False),
    )
    assert source.device_facts() == empty
    assert source.core_device_values() == DeviceValues()


@pytest.mark.parametrize("odd", [True, "1", 1.0, RoborockDockTypeCode.unknown])
def test_an_odd_value_of_core_is_not_known(odd: object) -> None:
    api = SimpleNamespace(
        device_features=None,
        status=SimpleNamespace(auto_dust_collection=odd, collision_avoid_status=odd),
        smart_wash_params=SimpleNamespace(smart_wash=odd, wash_interval=odd),
        wash_towel_mode=SimpleNamespace(wash_mode=odd),
        dust_collection_mode=SimpleNamespace(mode=odd),
        sound_volume=SimpleNamespace(volume=odd),
        child_lock=SimpleNamespace(lock_status=odd),
        flow_led_status=SimpleNamespace(status=odd),
        valley_electricity_timer=SimpleNamespace(
            enabled=odd, start_hour=22, start_minute=0, end_hour=7, end_minute=0
        ),
    )
    assert RawCommandSource(api).core_device_values() == DeviceValues()


@pytest.mark.parametrize(
    ("enabled", "hours", "time"),
    [
        (1, (22, 0, 7, 5), "22:00-07:05"),
        # What is left of an earlier period.
        (0, (22, 0, 7, 5), None),
        (1, (0, 0, 0, 0), None),
        (1, (22, 0, 7, None), None),
        (1, (22, True, 7, 0), None),
    ],
)
def test_core_s_hours_of_off_peak_charging_count_while_it_is_on(
    enabled: int, hours: tuple[object, ...], time: str | None
) -> None:
    names = ("start_hour", "start_minute", "end_hour", "end_minute")
    timer = SimpleNamespace(enabled=enabled, **dict(zip(names, hours, strict=True)))
    api = SimpleNamespace(valley_electricity_timer=timer)
    assert RawCommandSource(api).core_device_values() == DeviceValues(
        off_peak=enabled, off_peak_time=time
    )


ROBOT_SETTING = "app_get_robot_setting"
DEVICE_READS: list[tuple[ReadName, str, object, object, object]] = [
    (
        "wash_water_temperature",
        "get_wash_water_temperature",
        None,
        {"wash_water_temperature": 2},
        2,
    ),
    ("cleaning_fluid", "get_auto_delivery_cleaning_fluid", None, {"status": 1}, 1),
    (
        "dryer",
        "app_get_dryer_setting",
        None,
        {"status": 1, "on": {"dry_time": 10800}},
        DryerSetting(status=1, dry_time=10800),
    ),
    (
        "robot_location",
        "app_get_init_status",
        [],
        [{"local_info": {"location": "DE"}}],
        "de",
    ),
    ("carpet_clean_mode", "get_carpet_clean_mode", [], [{"carpet_clean_mode": 3}], 3),
    (
        "switch_status",
        "get_prop",
        ["get_status"],
        [{"state": 8, "switch_status": 19}],
        19,
    ),
    ("carpet_boost", "get_carpet_mode", [], [{"enable": 1}], 1),
    (
        "carpet_deep_clean",
        "app_get_carpet_deep_clean_status",
        {},
        {"status": 0},
        0,
    ),
    (
        "carpet_side_brush",
        ROBOT_SETTING,
        {"name": "disable_sidebrush_lift_status"},
        {"status": 0},
        0,
    ),
    (
        "carpet_wires",
        ROBOT_SETTING,
        {"name": "nearbycarpet_detecting_wire_status"},
        {"status": 1},
        1,
    ),
    (
        "clean_direction",
        ROBOT_SETTING,
        {"name": "clean_direction_status"},
        {"status": 2},
        2,
    ),
    (
        "remove_mop",
        ROBOT_SETTING,
        {"name": "enable_remove_mop_status"},
        {"status": 1},
        1,
    ),
    ("side_brush_reach", "get_right_brush_stretch_status", {}, {"status": 1}, 1),
    ("mop_reach", "get_stretch_tag_status", {}, {"status": 1}, 1),
    ("gap_clean", "get_gap_deep_clean_status", {}, {"status": 1}, 1),
    ("heavy_dirt", "get_dirty_object_detect_status", {}, {"status": 1}, 1),
    ("pet_things", "get_pet_supplies_deep_clean_status", {}, {"status": 1}, 1),
    ("voice_assistant", "get_voice_service_switch", [], {"data": 1}, 1),
    ("assistant_light", "get_ap_mic_led_status", {}, {"status": 1}, 1),
    ("button_light", "get_led_status", [], [1], 1),
    ("offline_map", "get_offline_map_status", {}, {"common_switch_status": 19}, 1),
    (
        "dnd",
        "get_dnd_timer",
        [],
        [{"enabled": 0, "actions": {"vol": 1}}],
        DndSetting(enabled=0, period=None, actions=(("vol", 1),)),
    ),
]


def test_every_device_read_is_tried_here() -> None:
    assert [name for name, *_ in DEVICE_READS] == list(source_module.DEVICE_READS)


@pytest.mark.parametrize(
    ("name", "command", "params", "answer", "expected"), DEVICE_READS
)
async def test_a_device_read_sends_its_one_command(
    name: ReadName, command: str, params: object, answer: object, expected: object
) -> None:
    api, send = make_api([answer])
    assert await RawCommandSource(api).async_read_device(name) == expected
    send.assert_awaited_once_with(command, params)


async def test_the_source_keeps_the_location_and_nothing_wipes_it() -> None:
    api, send = make_api(
        [[{"local_info": {"location": "US"}}], {}, [{"carpet_clean_mode": 3}]]
    )
    api.device_features = None
    source = RawCommandSource(api, "roborock.vacuum.a144")
    assert source.device_facts().location is None

    await source.async_read_device("robot_location")
    assert source.device_facts().location == "us"

    with pytest.raises(ValueError, match=r"^no carpet boost$"):
        await source.async_read_device("carpet_boost")
    await source.async_read_device("carpet_clean_mode")
    send.side_effect = RoborockException("Command timed out after 10.0s")
    with pytest.raises(RobotTimeout):
        await source.async_read_device("switch_status")
    assert source.device_facts().location == "us"


async def test_a_location_that_was_not_answered_stays_unknown() -> None:
    api, _ = make_api([[{"local_info": {}}]])
    api.device_features = None
    source = RawCommandSource(api)
    with pytest.raises(ValueError, match=r"^no location$"):
        await source.async_read_device("robot_location")
    assert source.device_facts().location is None


async def test_an_unanswered_device_read_is_a_robot_timeout() -> None:
    api, send = make_api([])
    send.side_effect = RoborockException("Command timed out after 10.0s")
    with pytest.raises(RobotTimeout) as caught:
        await RawCommandSource(api).async_read_device("dryer")
    # Not a photo's: it counts towards no pause of the photos and maps.
    assert type(caught.value) is RobotTimeout


async def test_the_robot_s_own_status_is_one_request() -> None:
    answer = {
        "state": 8,
        "in_cleaning": 0,
        "in_fresh_state": 1,
        "switch_status": 19,
        "battery": 100,
    }
    api, send = make_api([[answer]])
    source = RawCommandSource(api)
    assert await source.async_robot_status() == RobotStatus(8, 0, 1, 19)
    send.assert_awaited_once_with("get_prop", ["get_status"])

    send.side_effect = RoborockException("Command timed out after 10.0s")
    with pytest.raises(RobotTimeout, match=r"^a status request timed out$"):
        await source.async_robot_status()


async def test_other_errors_of_a_device_read_pass_through() -> None:
    api, send = make_api([{}])
    with pytest.raises(ValueError, match=r"^no cleaning fluid setting$"):
        await RawCommandSource(api).async_read_device("cleaning_fluid")
    send.side_effect = RoborockUnsupportedFeature("unknown_method")
    with pytest.raises(RoborockUnsupportedFeature):
        await RawCommandSource(api).async_read_device("cleaning_fluid")


# The schedules

TIMER_ID = "1766570000000"
TIMER = [TIMER_ID, "on", ["30 17 * * 1", ["start_clean", {"repeat": 1}]]]


@pytest.mark.parametrize("once", [False, True])
async def test_each_read_of_the_schedules_sends_its_one_command(once: bool) -> None:
    api, send = make_api([["Europe/Warsaw"], [TIMER_ID], [TIMER], [], ["odd"]])
    source = RawCommandSource(api)

    assert await source.async_timezone(once=once) == "Europe/Warsaw"
    send.assert_awaited_with("get_timezone", [])
    assert await source.async_timer_ids(once=once) == (TIMER_ID,)
    send.assert_awaited_with("get_timer_summary", [])
    assert await source.async_timer(TIMER_ID, once=once) == CleanTimer(
        TIMER_ID, "on", "30 17 * * 1", "start_clean", {"repeat": 1}
    )
    send.assert_awaited_with("get_timer_detail", [TIMER_ID])
    assert await source.async_timer(TIMER_ID, once=once) is None
    assert await source.async_timer(TIMER_ID, once=once) == UnreadTimer(TIMER_ID)
    assert send.await_count == 5


async def test_a_list_of_schedules_we_cannot_read_is_an_error() -> None:
    api, _ = make_api([{}, [str(number) for number in range(21)]])
    source = RawCommandSource(api)
    with pytest.raises(ValueError, match=r"^no list of schedules$"):
        await source.async_timer_ids()
    with pytest.raises(TooManyTimers):
        await source.async_timer_ids()


def schedule_read(source: RawCommandSource, which: str, **once: bool) -> Any:
    if which == "zone":
        return source.async_timezone(**once)
    if which == "ids":
        return source.async_timer_ids(**once)
    return source.async_timer(TIMER_ID, **once)


@pytest.mark.parametrize("which", ["zone", "ids", "timer"])
async def test_a_silent_read_of_the_schedules_with_once_is_one_request(
    monkeypatch: pytest.MonkeyPatch, which: str
) -> None:
    api, send = make_api([])

    async def silence(*_args: object) -> None:
        await asyncio.Event().wait()

    monkeypatch.setattr(source_module, "SEND_ONCE_SECONDS", 0.01)
    send.side_effect = silence
    # Given up by us, before the library would ask again.
    async with asyncio.timeout(5):
        with pytest.raises(RobotTimeout, match=r"^a schedule request timed out$"):
            await schedule_read(RawCommandSource(api), which, once=True)
    assert send.await_count == 1


@pytest.mark.parametrize("which", ["zone", "ids", "timer", "init"])
async def test_the_errors_of_a_read_of_the_schedules(which: str) -> None:
    api, send = make_api([])
    source = RawCommandSource(api)

    async def read() -> None:
        if which == "init":
            await source.async_robot_init()
        else:
            await schedule_read(source, which)

    send.side_effect = RoborockException("Command timed out after 10.0s")
    with pytest.raises(RobotTimeout, match=r"^a schedule request timed out$") as caught:
        await read()
    assert type(caught.value) is RobotTimeout
    send.side_effect = RoborockUnsupportedFeature("unknown_method")
    with pytest.raises(RoborockUnsupportedFeature):
        await read()


@pytest.mark.parametrize(("featureset", "on_robot"), [(0, True), (1, False)])
async def test_one_init_status_tells_the_region_and_where_the_schedules_are(
    featureset: int, on_robot: bool
) -> None:
    answer = [{"local_info": {"location": "DE", "featureset": featureset}}]
    for by_setting in (False, True):
        api, send = make_api([answer])
        run = RobotRun()
        source = RawCommandSource(api, run=run)
        assert source.schedules_on_robot() is None
        if by_setting:
            assert await source.async_read_device("robot_location") == "de"
        else:
            await source.async_robot_init()
        send.assert_awaited_once_with("app_get_init_status", [])
        assert (source.location(), source.schedules_on_robot()) == ("de", on_robot)
        # Through a reload.
        assert RawCommandSource(api, run=run).schedules_on_robot() is on_robot


async def test_a_fact_the_init_status_lacks_neither_hides_nor_wipes_the_other() -> None:
    api, _ = make_api(
        [
            [{"local_info": {"featureset": 0}}],
            [{"local_info": {"location": "de"}}],
            [{"local_info": {}}],
            {},
        ]
    )
    source = RawCommandSource(api)
    with pytest.raises(ValueError, match=r"^no location$"):
        await source.async_read_device("robot_location")
    assert (source.location(), source.schedules_on_robot()) == (None, True)
    await source.async_robot_init()
    assert (source.location(), source.schedules_on_robot()) == ("de", True)
    await source.async_robot_init()
    with pytest.raises(ValueError, match=r"^no init status$"):
        await source.async_robot_init()
    assert (source.location(), source.schedules_on_robot()) == ("de", True)


# The camera word


@pytest.mark.parametrize(
    ("model", "features", "may"),
    [
        ("roborock.vacuum.a144", {"camera_rgb", "realtimevideo"}, True),
        # Not known to the library: none of its features.
        ("roborock.vacuum.a999", None, False),
        (None, None, False),
        # New to the library with 7.41.0: the same consent, another one, not compared.
        ("roborock.vacuum.a179", {"camera_rgb", "realtimevideo"}, True),
        ("roborock.vacuum.a232", {"camera_rgb", "realtimevideo"}, True),
        ("roborock.vacuum.a278", {"camera_rgb", "realtimevideo"}, False),
        ("roborock.vacuum.a120", {"camera_rgb", "realtimevideo"}, False),
        ("roborock.vacuum.a279", {"camera_rgb", "realtimevideo"}, False),
        # Without a camera that takes photos: its options are only shown.
        ("roborock.vacuum.a294", set(), False),
        ("roborock.vacuum.a296", {"camera_rgb", "realtimevideo"}, False),
        ("roborock.vacuum.a307", {"camera_rgb", "realtimevideo"}, False),
        ("roborock.vacuum.a328", {"camera_rgb", "realtimevideo"}, False),
    ],
)
def test_the_product_decides_the_options_of_the_camera(
    model: str | None, features: set[str] | None, may: bool
) -> None:
    facts = RawCommandSource(_facts_api(), model).device_facts()
    told = {"camera_rgb", "realtimevideo"} & facts.product_features
    assert (told if facts.product_features else None) == features
    assert facts.may_take_photos is may


@pytest.mark.parametrize(
    ("share", "shared"),
    [(None, False), (False, False), (True, True), (1, True), (0, True), ("x", True)],
)
def test_a_shared_vacuum_takes_no_photos_by_the_consent(
    share: object, shared: bool
) -> None:
    device = SimpleNamespace(share=share)
    source = RawCommandSource(_facts_api(), "roborock.vacuum.a144", device_info=device)
    assert source.is_shared is shared
    assert source.device_facts().may_take_photos is not shared


async def test_the_camera_word_is_one_request() -> None:
    api, send = make_api([[28071]])
    source = RawCommandSource(api)
    assert await source.async_camera_status() == 28071
    send.assert_awaited_once_with("get_camera_status", [])

    api, _ = make_api([[1, 2]])
    with pytest.raises(ValueError, match=r"^no camera status$"):
        await RawCommandSource(api).async_camera_status()


@pytest.mark.parametrize("which", ["camera", "status"])
async def test_a_read_before_a_camera_change_is_given_up_before_a_second_send(
    monkeypatch: pytest.MonkeyPatch, which: str
) -> None:
    api, send = make_api([])
    source = RawCommandSource(api)

    def read() -> Any:
        if which == "camera":
            return source.async_camera_status()
        return source.async_robot_status(once=True)

    send.side_effect = RoborockException("Command timed out after 10.0s")
    with pytest.raises(RobotTimeout):
        await read()

    async def silence(*_args: object) -> None:
        await asyncio.Event().wait()

    monkeypatch.setattr(source_module, "SEND_ONCE_SECONDS", 0.01)
    send.side_effect = silence
    with pytest.raises(RobotTimeout, match=r" request timed out$"):
        await read()

    send.side_effect = RoborockUnsupportedFeature("unknown_method")
    with pytest.raises(RoborockUnsupportedFeature):
        await read()


@pytest.fixture
def camera(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """A source on a clock of its own, whose core shows the word 28071."""
    clock = SimpleNamespace(now=5000.0)
    monkeypatch.setattr(
        source_module, "time", SimpleNamespace(monotonic=lambda: clock.now)
    )
    api = _facts_api()
    api.status = SimpleNamespace(camera_status=28071)
    run = RobotRun()
    return SimpleNamespace(
        clock=clock, api=api, run=run, source=RawCommandSource(api, run=run)
    )


def test_a_held_word_is_what_everything_reads(camera: SimpleNamespace) -> None:
    source = camera.source
    assert source.hold_camera_status(10662) is True
    assert source.camera_status() == 10662
    assert source.capture_from_status() is False
    facts = source.device_facts()
    assert (facts.camera, facts.recognizes_obstacles) == (10662, False)
    # An entry that is loaded again has the same run.
    assert RawCommandSource(camera.api, run=camera.run).camera_status() == 10662
    assert RawCommandSource(camera.api).camera_status() == 28071


@pytest.mark.parametrize("last", [0, 119.9])
def test_the_old_word_of_core_ends_no_hold_in_time(
    camera: SimpleNamespace, last: float
) -> None:
    camera.source.hold_camera_status(10662)
    camera.clock.now += last
    assert camera.source.follow_camera_status() is None
    assert camera.source.camera_status() == 10662


@pytest.mark.parametrize(
    ("core", "seconds", "why"),
    [
        (10662, 0, "core shows the same"),
        (11687, 0, "core shows newer ones"),
        (None, 0, "core shows newer ones"),
        (28071, 120, "core did not show them in 120 s"),
    ],
)
def test_what_ends_the_hold(
    camera: SimpleNamespace, core: int | None, seconds: float, why: str
) -> None:
    source = camera.source
    source.hold_camera_status(10662)
    camera.api.status.camera_status = core
    camera.clock.now += seconds
    assert source.follow_camera_status() == why
    assert source.camera_status() == core
    # Over for good: core's word before it is a change like any other.
    camera.api.status.camera_status = 28071
    assert source.follow_camera_status() is None
    assert source.camera_status() == 28071


def test_the_next_change_replaces_the_hold(camera: SimpleNamespace) -> None:
    source = camera.source
    source.hold_camera_status(10662)
    camera.clock.now += 100
    source.hold_camera_status(10663)
    # Both of the words before it, with a time of its own.
    for old in (28071, 10662):
        camera.api.status.camera_status = old
        camera.clock.now += 50
        assert source.follow_camera_status() is None
        assert source.camera_status() == 10663
    # One that core shows already is not held, and ends the one before.
    assert source.hold_camera_status(10662) is False
    assert source.camera_status() == 10662
    assert source.follow_camera_status() is None
    assert camera.run.camera_hold is None


# The photos of a patrol. The id, the place, the key and the nonce are made up, and
# long enough that they cannot be found in a log line by chance.
PATROL_POINT = PatrolPoint(1_711_222_333, 23457, 34568, 2)
PATROL_KEY = {"e": "10001", "n": "MADEUPPUBLICKEY"}
PATROL_NONCE = b"madeupnonce16byt"
WHOLE_JPEG = b"\xff\xd8\xff" + b"synthetic" + b"\xff\xd9"
OTHER_JPEG = b"\xff\xd8\xff" + b"the second one" + b"\xff\xd9"
SECRETS = (
    "1711222333",
    "23457",
    "34568",
    "MADEUPPUBLICKEY",
    PATROL_NONCE.hex(),
    PATROL_NONCE.hex().upper(),
    "madeupnonce",
    "made-up endpoint",
    "secret of the robot",
)


def rpc_reply(request_id: int, **answer: object) -> RoborockMessage:
    """The ordinary reply of the robot to a request, as the library decodes it."""
    point = json.dumps({"id": request_id, **answer})
    return RoborockMessage(
        protocol=RoborockMessageProtocol.RPC_RESPONSE,
        payload=json.dumps({"dps": {"102": point}, "t": 1000}).encode(),
        seq=3,
        random=11111,
        timestamp=1000,
    )


def patrol_frames(
    request_id: int, *pictures: bytes, parts: int = 1
) -> list[RoborockMessage]:
    """The frames of an answer with these pictures, its body not packed."""
    payload = bytearray(blob(body=patrol_photo_body(*pictures)))
    payload[8:12] = request_id.to_bytes(4, "little")
    pieces = cut(bytes(payload), parts)
    return [
        *(frame(piece, i, protocol=PART) for i, piece in enumerate(pieces[:-1], 1)),
        frame(pieces[-1], parts),
    ]


class KeyTransport(Transport):
    """Answers the request for the key with what `key` gives."""

    def __init__(self, key: AsyncMock) -> None:
        super().__init__(lambda _: [])
        self.key = key

    async def publish(self, message: RoborockMessage) -> None:
        request = self.sent[-1]
        found = await self.key(request.method)
        for listener in list(self.listeners):
            listener(rpc_reply(request.request_id, result=found))


def at_once(_seconds: float, action: Callable[[], None]) -> Callable[[], None]:
    """Nothing comes late here: the filter of the log goes with the request."""
    action()
    return lambda: None


def patrol_source(api: SimpleNamespace) -> RawCommandSource:
    return RawCommandSource(api, later=at_once)


def make_patrol_api(
    answer: Callable[[int], list[RoborockMessage]], **changes: Any
) -> tuple[SimpleNamespace, SimpleNamespace]:
    api, robot = make_photo_api(answer, **changes)
    api.device_features = SimpleNamespace(is_video_patrol_supported=True)
    robot.key.return_value = {"pub_key": PATROL_KEY}
    keys = KeyTransport(robot.key)
    strategy = RpcStrategy(
        name="mqtt", channel=keys, encoder=keys.encode, decoder=decode_rpc_response
    )
    api.obstacle_photos._rpc_channel._rpc_channel = RpcChannel(
        lambda: [strategy],
        RoborockLoggerAdapter(duid="fake", logger=logging.getLogger("fake")),
    )
    api.obstacle_photos._rpc_channel._security_data = SecurityData(
        endpoint="made-up endpoint", nonce=PATROL_NONCE
    )
    return api, robot


async def test_patrol_photos_are_asked_by_task_and_place() -> None:
    api, robot = make_patrol_api(
        lambda i: [*patrol_frames(i, WHOLE_JPEG, OTHER_JPEG), rpc_reply(i, result="ok")]
    )
    source = patrol_source(api)
    assert source.supports_patrol_photos is True
    assert await source.patrol_photos(PATROL_POINT) == (WHOLE_JPEG, OTHER_JPEG)
    robot.key.assert_awaited_once_with(RoborockCommand.GET_RANDOM_PKEY)
    [request] = robot.transport.sent
    assert request.method == "get_patrol_photo"
    # No ``data_filter`` around them, as for an obstacle.
    assert request.params == {
        "security": {"pub_key": PATROL_KEY, "cipher_suite": 0},
        "endpoint": "made-up endpoint",
        "nonce": PATROL_NONCE.hex().lower(),
        "task_id": 1_711_222_333,
        "x": 23457,
        "y": 34568,
        "type": 1,
    }


async def test_patrol_photos_in_several_frames_after_the_reply() -> None:
    api, _ = make_patrol_api(
        lambda i: [
            rpc_reply(i, result=["ok"]),
            *patrol_frames(i, WHOLE_JPEG, OTHER_JPEG, parts=3),
        ]
    )
    found = await patrol_source(api).patrol_photos(PATROL_POINT)
    assert found == (WHOLE_JPEG, OTHER_JPEG)


async def test_patrol_photos_do_not_take_what_answers_another_request() -> None:
    api, _ = make_patrol_api(
        lambda i: [
            rpc_reply(i + 1, error={"code": -1, "message": "made-up"}),
            *patrol_frames(i, WHOLE_JPEG),
            # Late ones change nothing any more.
            rpc_reply(i, error={"code": -1, "message": "made-up"}),
        ]
    )
    assert await patrol_source(api).patrol_photos(PATROL_POINT) == (WHOLE_JPEG,)


def too_large(request_id: int) -> RoborockMessage:
    """A frame whose header tells of more than we take."""
    [whole] = patrol_frames(request_id, WHOLE_JPEG)
    payload = bytearray(whole.payload or b"")
    payload[20:24] = b"\xff" * 4
    return replace(whole, payload=bytes(payload))


@pytest.mark.parametrize(
    "refused",
    [
        pytest.param(too_large, id="picture"),
        pytest.param(lambda i: rpc_reply(i, result=1.5), id="reply"),
    ],
)
async def test_an_unreadable_answer_ends_only_its_own_request(
    refused: Callable[[int], RoborockMessage], caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG, logger=source_module.__name__)
    said = "Patrol photo answer refused: "
    api, _ = make_patrol_api(
        lambda i: [
            refused(i + 1),
            # One that cannot be read at all is nobody's.
            RoborockMessage(RoborockMessageProtocol.RPC_RESPONSE, b"no json"),
            *(replace(f, random=5) for f in patrol_frames(i, WHOLE_JPEG)),
        ]
    )
    assert await patrol_source(api).patrol_photos(PATROL_POINT) == (WHOLE_JPEG,)
    assert said not in caplog.text
    # At once, without the wait for a timeout.
    api, _ = make_patrol_api(lambda i: [refused(i)])
    with pytest.raises(PhotoMissing):
        await patrol_source(api).patrol_photos(PATROL_POINT)
    assert said in caplog.text


@pytest.mark.parametrize(
    ("answer", "why"),
    [
        pytest.param(
            lambda i: [
                rpc_reply(i, error={"code": 1, "message": "secret of the robot"})
            ],
            "RoborockException",
            id="error",
        ),
        pytest.param(
            lambda i: [rpc_reply(i, result="unknown_method")],
            "RoborockUnsupportedFeature",
            id="unknown",
        ),
        pytest.param(patrol_frames, "no whole picture", id="no picture"),
        pytest.param(
            lambda i: patrol_frames(i, b"<html>"), "no whole picture", id="no jpeg"
        ),
        pytest.param(lambda i: [too_large(i)], "RoborockException", id="too large"),
        pytest.param(
            lambda i: [rpc_reply(i, result=1.5)], "RoborockException", id="no result"
        ),
    ],
)
async def test_an_answer_without_patrol_photos_is_no_timeout(
    answer: Callable[[int], list[RoborockMessage]],
    why: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The robot answered, so nothing counts as silence, here or in the library."""
    caplog.set_level(logging.DEBUG, logger=source_module.__name__)
    api, robot = make_patrol_api(answer)
    with (
        patch.object(v1_channel, "_TIMEOUT", 0.05),
        pytest.raises(PhotoMissing, match=r"^no photo in the answer$"),
    ):
        await patrol_source(api).patrol_photos(PATROL_POINT)
    robot.health.on_timeout.assert_not_awaited()
    assert f"Patrol photos not in the answer: {why}" in caplog.messages


@pytest.mark.parametrize(
    "answer",
    [
        pytest.param(lambda i: [rpc_reply(i, result=["ok"])], id="ok alone"),
        pytest.param(
            lambda i: [
                rpc_reply(i, result=["ok"]),
                *patrol_frames(i, WHOLE_JPEG, parts=3)[:-1],
            ],
            id="a frame lost",
        ),
    ],
)
async def test_photos_that_do_not_come_after_the_reply_are_not_called_gone(
    answer: Callable[[int], list[RoborockMessage]], caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG, logger=source_module.__name__)
    api, robot = make_patrol_api(answer)
    with patch.object(v1_channel, "_TIMEOUT", 0.05), pytest.raises(PhotoNotSent):
        await patrol_source(api).patrol_photos(PATROL_POINT)
    robot.health.on_timeout.assert_not_awaited()
    assert "Patrol photos did not come after the answer" in caplog.messages


@pytest.mark.parametrize("asked", ["key", "photos"])
async def test_an_error_that_nobody_takes_has_no_text_of_the_robot(asked: str) -> None:
    """The library's future keeps the error when the sending then fails."""
    api, robot = make_patrol_api(lambda i: [])
    [strategy] = api.obstacle_photos._rpc_channel._rpc_channel._rpc_strategies_cb()
    transport = strategy.channel if asked == "key" else robot.transport

    async def publish(_message: RoborockMessage) -> None:
        number = transport.sent[-1].request_id
        error = {"code": 1, "message": "secret of the robot"}
        for listener in list(transport.listeners):
            listener(rpc_reply(number, error=error))
        raise RoborockException("Failed to publish MQTT message: made up")

    transport.publish = publish
    told: list[str] = []
    asyncio.get_running_loop().set_exception_handler(
        lambda _loop, context: told.append(str(context))
    )
    with pytest.raises((PhotoMissing, RoborockException)):
        await patrol_source(api).patrol_photos(PATROL_POINT)
    gc.collect()
    assert "an error answer" in "".join(told)
    assert "secret" not in "".join(told)


async def test_photos_that_came_before_the_sending_failed_are_not_called_gone(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger=source_module.__name__)
    api, robot = make_patrol_api(lambda i: [])
    transport = robot.transport

    async def publish(_message: RoborockMessage) -> None:
        for part in patrol_frames(transport.sent[-1].request_id, WHOLE_JPEG):
            for listener in list(transport.listeners):
                listener(part)
        raise RoborockException("Failed to publish MQTT message: made up")

    transport.publish = publish
    with pytest.raises(PhotoNotSent):
        await patrol_source(api).patrol_photos(PATROL_POINT)
    assert "Patrol photos not in the answer" not in caplog.text


async def test_a_robot_silent_about_patrol_photos_restarts_no_connection() -> None:
    api, robot = make_patrol_api(lambda i: [])
    with patch.object(v1_channel, "_TIMEOUT", 0.01), pytest.raises(PhotoTimeout):
        await patrol_source(api).patrol_photos(PATROL_POINT)
    robot.health.on_timeout.assert_not_awaited()


@pytest.mark.parametrize(
    ("error", "raised"),
    [
        (
            RoborockException({"code": 1, "message": "secret of the robot"}),
            PhotoRefused,
        ),
        (RoborockException("Command timed out after 10.0s"), PhotoTimeout),
        (RoborockConnectionException("secret of the robot"), RoborockException),
    ],
)
async def test_without_a_key_no_patrol_photo_is_asked(
    error: RoborockException, raised: type[Exception]
) -> None:
    api, robot = make_patrol_api(lambda i: [], key_error=error)
    with pytest.raises(raised) as caught:
        await patrol_source(api).patrol_photos(PATROL_POINT)
    assert "secret" not in str(caught.value)
    assert robot.transport.sent == []


async def test_a_key_answer_without_a_key_is_refused() -> None:
    api, robot = make_patrol_api(lambda i: [])
    robot.key.return_value = ["ok"]
    with pytest.raises(PhotoRefused, match="no key"):
        await patrol_source(api).patrol_photos(PATROL_POINT)
    assert robot.transport.sent == []


async def test_a_key_answer_that_cannot_be_read_is_no_silence(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger=source_module.__name__)
    api, robot = make_patrol_api(lambda i: patrol_frames(i, WHOLE_JPEG))
    robot.key.return_value = 1.5
    with pytest.raises(PhotoRefused, match="an error answer"):
        await patrol_source(api).patrol_photos(PATROL_POINT)
    assert "Patrol photo answer refused: " in caplog.text
    assert robot.transport.sent == []


async def test_a_key_answer_to_another_request_that_cannot_be_read_is_passed_over() -> (
    None
):
    api, robot = make_patrol_api(lambda i: patrol_frames(i, WHOLE_JPEG))
    [strategy] = api.obstacle_photos._rpc_channel._rpc_channel._rpc_strategies_cb()
    keys = strategy.channel

    async def key(_method: object) -> dict[str, object]:
        for listener in list(keys.listeners):
            listener(rpc_reply(keys.sent[-1].request_id + 1, result=1.5))
            listener(RoborockMessage(RoborockMessageProtocol.RPC_RESPONSE, b"no json"))
        return {"pub_key": PATROL_KEY}

    robot.key.side_effect = key
    assert await patrol_source(api).patrol_photos(PATROL_POINT) == (WHOLE_JPEG,)


async def test_a_failure_to_send_tells_no_more_than_its_type() -> None:
    api, robot = make_patrol_api(lambda i: [])
    robot.transport.publish = AsyncMock(
        side_effect=RoborockException("Failed to publish MQTT message: 23457")
    )
    with pytest.raises(RoborockException) as caught:
        await patrol_source(api).patrol_photos(PATROL_POINT)
    assert str(caught.value) == "a patrol photo request failed: RoborockException"


@pytest.mark.parametrize(
    "answer",
    [
        lambda i: [*patrol_frames(i, WHOLE_JPEG), rpc_reply(i, result=["ok"])],
        lambda i: [rpc_reply(i, error={"code": 1, "message": "secret of the robot"})],
        lambda i: [frame(b"no blob", 1), rpc_reply(i, result={"a": 23457})],
    ],
)
async def test_patrol_photos_leave_nothing_in_any_log(
    answer: Callable[[int], list[RoborockMessage]], caplog: pytest.LogCaptureFixture
) -> None:
    """Every logger, the library's too: it logs the parameters of its requests."""
    caplog.set_level(logging.DEBUG)
    api, _ = make_patrol_api(answer)
    with (
        patch.object(v1_channel, "_TIMEOUT", 0.05),
        suppress(PhotoMissing, PhotoNotSent),
    ):
        await patrol_source(api).patrol_photos(PATROL_POINT)
    for secret in SECRETS:
        assert secret not in caplog.text


@pytest.mark.parametrize(
    ("features", "has_photos"),
    [
        (SimpleNamespace(is_video_patrol_supported=False), True),
        (SimpleNamespace(), True),
        (None, True),
        (SimpleNamespace(is_video_patrol_supported=True), False),
    ],
)
async def test_a_robot_without_patrol_photos_is_not_asked(
    features: object, has_photos: bool
) -> None:
    api, robot = make_patrol_api(lambda i: [])
    api.device_features = features
    if not has_photos:
        api.obstacle_photos = None
    source = patrol_source(api)
    assert source.supports_patrol_photos is False
    with pytest.raises(PhotosUnsupported):
        await source.patrol_photos(PATROL_POINT)
    robot.key.assert_not_awaited()


async def test_the_map_of_a_patrol_tells_its_places_with_photos() -> None:
    raw = map_file(patrol_points_block(5, (10, 20, 1), (30, 40, 0)))
    api, _ = make_map_api(raw, parsed=_past_content())
    source = RawCommandSource(api)
    patrol = await source.record_map(1700000000, patrol=True)
    assert patrol.patrol_points == (PatrolPoint(5, 10, 20, 1),)
    assert "patrol_points" not in repr(patrol)
    # Only of a patrol: the map of a clean is not looked through for them.
    assert (await source.record_map(1700000000)).patrol_points == ()
