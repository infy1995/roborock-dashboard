"""Listening to a wet-dry vacuum on core's channel, and the one query to it."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock, PropertyMock, patch

import pytest
from roborock.data import HomeDataProduct, RoborockCategory
from roborock.data.containers import HomeDataProductSchema
from roborock.devices.traits.a01 import DyadApi
from roborock.devices.transport.mqtt_channel import MqttChannel
from roborock.exceptions import RoborockException
from roborock.protocol import create_mqtt_encoder
from roborock.protocols.a01_protocol import decode_rpc_response, encode_mqtt_payload
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol
from roborock.testing.channel import FakeChannel

from custom_components.roborock_dashboard.parsing.wet_dry import WetDryDp
from custom_components.roborock_dashboard.source import WetDrySource

DUID = "made-up-device-ABCD"
MODEL = "roborock.wetdryvac.a194"
SECRET = "made-up-network"
LOCAL_KEY = "0123456789abcdef"
ONLINE_PROTOCOL = 500


def push(datapoints: Mapping[int, object]) -> RoborockMessage:
    """What the vacuum sends: the values of some data points."""
    message = encode_mqtt_payload(dict(datapoints))  # type: ignore[arg-type]
    message.protocol = RoborockMessageProtocol.RPC_RESPONSE
    return message


def notice(payload: bytes | None) -> RoborockMessage:
    """The plain notice of protocol 500, which the library has no name for."""
    return RoborockMessage(
        protocol=ONLINE_PROTOCOL,  # type: ignore[arg-type]
        payload=payload,
    )


def make_source(channel: Any, schema_ids: tuple[int, ...] = ()) -> WetDrySource:
    product = HomeDataProduct(
        id="made-up-product",
        name="Made up",
        model=MODEL,
        category=RoborockCategory.WET_DRY_VAC,
        schema=[HomeDataProductSchema(id=str(number)) for number in schema_ids],
    )
    return WetDrySource(
        SimpleNamespace(
            duid=DUID, device=SimpleNamespace(product=product), api=DyadApi(channel)
        )
    )


class Heard:
    """What the source passed on."""

    def __init__(self) -> None:
        self.values: list[dict[int, object]] = []
        self.online: list[bool] = []

    def on_values(self, values: Mapping[int, object]) -> None:
        self.values.append(dict(values))

    def on_online(self, online: bool) -> None:
        self.online.append(online)

    async def listen(self, source: WetDrySource) -> Callable[[], None]:
        return await source.async_listen(self.on_values, self.on_online)


@pytest.fixture
def channel() -> FakeChannel:
    channel = FakeChannel()
    # The counter whose timeouts restart the connection that the robots share.
    channel.health_manager = Mock(on_timeout=AsyncMock(), on_success=AsyncMock())
    return channel


@pytest.fixture(autouse=True)
def debug_log(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")


def test_the_source_names_the_vacuum(channel: FakeChannel) -> None:
    source = make_source(channel)
    assert (source.duid, source.model) == (DUID, MODEL)


async def test_a_push_gives_the_raw_values_but_nothing_above_9999(
    channel: FakeChannel, caplog: pytest.LogCaptureFixture
) -> None:
    heard = Heard()
    await heard.listen(make_source(channel))
    values = {200: 1, 251: 40, 9999: 7}
    channel.notify_subscribers(push({**values, 10000: 1, 10001: SECRET}))
    assert heard.values == [values]
    # Only details of its network: the vacuum spoke, and nothing else is told.
    channel.notify_subscribers(push({10005: {"ssid": SECRET}}))
    assert heard.values == [values, {}]
    assert SECRET not in caplog.text


async def test_the_notices_of_the_connection_of_the_vacuum(
    channel: FakeChannel, caplog: pytest.LogCaptureFixture
) -> None:
    heard = Heard()
    await heard.listen(make_source(channel))
    for payload in (b'{"online":false}', b'{"online":false}', b'{"online":true}'):
        channel.notify_subscribers(notice(payload))
    assert heard.online == [False, False, True]
    assert heard.values == []
    # On change only.
    assert caplog.messages.count("Wet-dry vacuum ...ABCD went offline") == 1
    assert caplog.messages.count("Wet-dry vacuum ...ABCD is online") == 1


@pytest.mark.parametrize(
    ("message", "error"),
    [
        (RoborockMessage(RoborockMessageProtocol.RPC_RESPONSE), "RoborockException"),
        (
            RoborockMessage(RoborockMessageProtocol.RPC_RESPONSE, SECRET.encode()),
            "RoborockException",
        ),
        # Padded as it should be, but a list: the library itself trips over it.
        (
            RoborockMessage(
                RoborockMessageProtocol.RPC_RESPONSE, b"[1]" + b"\x0d" * 13
            ),
            "AttributeError",
        ),
        (notice(None), "TypeError"),
        (notice(SECRET.encode()), "JSONDecodeError"),
        (notice(b"\xff\xfe\xfd"), "UnicodeDecodeError"),
        (notice(b"[true]"), "ValueError"),
        (notice(b'{"online":"made-up-network"}'), "ValueError"),
        (notice(b'{"online":1}'), "ValueError"),
        (notice(b"{}"), "ValueError"),
    ],
)
async def test_a_damaged_message_is_dropped_and_named_once(
    channel: FakeChannel,
    caplog: pytest.LogCaptureFixture,
    message: RoborockMessage,
    error: str,
) -> None:
    heard = Heard()
    await heard.listen(make_source(channel))
    # The fake channel, unlike the library's, lets an error of a callback out.
    channel.notify_subscribers(message)
    channel.notify_subscribers(message)
    assert (heard.values, heard.online) == ([], [])
    line = (
        "Message of wet-dry vacuum ...ABCD dropped: "
        f"protocol {int(message.protocol)}, {error}"
    )
    assert caplog.messages.count(line) == 1
    assert SECRET not in caplog.text
    channel.notify_subscribers(push({201: 3}))
    assert heard.values == [{201: 3}]


async def test_a_message_of_another_kind_is_dropped(
    channel: FakeChannel, caplog: pytest.LogCaptureFixture
) -> None:
    heard = Heard()
    await heard.listen(make_source(channel))
    message = push({201: 1})
    message.protocol = RoborockMessageProtocol.GENERAL_RESPONSE
    channel.notify_subscribers(message)
    channel.notify_subscribers(message)
    assert (heard.values, heard.online) == ([], [])
    line = "Message of wet-dry vacuum ...ABCD dropped: protocol 5, not one we read"
    assert caplog.messages.count(line) == 1


async def test_a_failing_callback_does_not_reach_the_channel(
    channel: FakeChannel, caplog: pytest.LogCaptureFixture
) -> None:
    on_values = Mock(side_effect=KeyError(SECRET))
    on_online = Mock(side_effect=ValueError(SECRET))
    await make_source(channel).async_listen(on_values, on_online)
    for _ in range(2):
        channel.notify_subscribers(push({201: 1}))
        channel.notify_subscribers(notice(b'{"online":true}'))
    assert (on_values.call_count, on_online.call_count) == (2, 2)
    for error in ("KeyError", "ValueError"):
        line = f"Message of wet-dry vacuum ...ABCD not taken in: {error}"
        assert caplog.messages.count(line) == 1
    assert SECRET not in caplog.text


async def test_the_unsubscribe_removes_only_ours(
    channel: FakeChannel, caplog: pytest.LogCaptureFixture
) -> None:
    source = make_source(channel)
    core = Mock()
    await channel.subscribe(core)
    first, second = Heard(), Heard()
    stop = await first.listen(source)
    await second.listen(source)
    stop()
    stop()  # the library's own remover raises the second time
    channel.notify_subscribers(push({201: 1}))
    assert (first.values, second.values) == ([], [{201: 1}])
    core.assert_called_once()
    assert len(channel.subscribers) == 2
    assert "not removed" not in caplog.text


async def test_a_failing_unsubscribe_raises_nothing(
    channel: FakeChannel, caplog: pytest.LogCaptureFixture
) -> None:
    channel.subscribe.side_effect = None
    channel.subscribe.return_value = Mock(side_effect=RuntimeError(SECRET))
    stop = await Heard().listen(make_source(channel))
    stop()
    assert (
        "Wet-dry vacuum ...ABCD: the listener was not removed: RuntimeError"
        in caplog.messages
    )
    assert SECRET not in caplog.text


async def test_a_listener_that_could_not_start_hears_nothing(
    channel: FakeChannel,
) -> None:
    # A subscription that is cancelled leaves its callback in the library.
    left: list[Callable[[RoborockMessage], None]] = []

    async def cancelled(callback: Callable[[RoborockMessage], None]) -> None:
        left.append(callback)
        raise asyncio.CancelledError

    channel.subscribe.side_effect = cancelled
    heard = Heard()
    with pytest.raises(asyncio.CancelledError):
        await heard.listen(make_source(channel))
    left[0](push({201: 1}))
    assert heard.values == []


async def test_a_failed_subscription_is_the_library_s_error(
    channel: FakeChannel,
) -> None:
    channel.subscribe.side_effect = RoborockException("made up")
    with pytest.raises(RoborockException):
        await Heard().listen(make_source(channel))


async def test_a_library_without_the_channel(caplog: pytest.LogCaptureFixture) -> None:
    source = WetDrySource(
        SimpleNamespace(
            duid=DUID,
            device=SimpleNamespace(
                product=SimpleNamespace(model=MODEL, supported_schema_ids=set())
            ),
            api=SimpleNamespace(),
        )
    )
    with pytest.raises(RoborockException):
        await Heard().listen(source)
    assert await source.async_query([201]) is False
    assert source.is_connected is True
    assert source.snapshot() == ({}, None)
    assert (
        "Query of wet-dry vacuum ...ABCD not confirmed as sent: "
        "RoborockUnsupportedFeature" in caplog.messages
    )


@pytest.mark.parametrize(
    ("schema_ids", "asked"),
    [((), [201, 205, 251, 9999]), ((200, 201, 205, 10005), [201, 205])],
)
async def test_the_query_is_one_message_with_what_the_vacuum_has(
    channel: FakeChannel,
    caplog: pytest.LogCaptureFixture,
    schema_ids: tuple[int, ...],
    asked: list[int],
) -> None:
    source = make_source(channel, schema_ids)
    # Nobody answers, and nothing waits for it.
    assert await source.async_query((WetDryDp.STATUS, 205, 251, 9999, 10005)) is True
    [message] = channel.published_messages
    assert message.protocol == RoborockMessageProtocol.RPC_REQUEST
    assert decode_rpc_response(message) == {10000: asked}
    assert source.supported((WetDryDp.STATUS, 205, 251, 9999, 10005)) == asked
    assert channel.health_manager.mock_calls == []
    channel.subscribe.assert_not_called()
    assert (
        f"Query of wet-dry vacuum ...ABCD sent: {len(asked)} data points"
        in caplog.messages
    )


async def test_the_query_is_the_one_the_library_would_send(
    channel: FakeChannel,
) -> None:
    await make_source(channel).async_query([201, 209])
    with (
        patch("roborock.devices.rpc.a01_channel._TIMEOUT", 0),
        pytest.raises(RoborockException),
    ):
        await DyadApi(channel).query_values([201, 209])  # type: ignore[list-item]
    ours, theirs = channel.published_messages
    assert ours.payload is not None
    assert theirs.payload is not None
    # The list goes as a text. Only the time of the message may differ.
    dps, _comma, _time = ours.payload.partition(b', "t"')
    assert dps == b'{"dps": {"10000": "[201, 209]"}'
    assert theirs.payload.startswith(dps)
    assert (ours.version, ours.protocol) == (theirs.version, theirs.protocol)


@pytest.mark.parametrize("dps", [[], [251], [10005]])
async def test_nothing_to_ask_sends_nothing(
    channel: FakeChannel, caplog: pytest.LogCaptureFixture, dps: list[int]
) -> None:
    assert await make_source(channel, (201,)).async_query(dps) is False
    channel.publish.assert_not_called()
    assert (
        "Query of wet-dry vacuum ...ABCD not sent: it has none of the data points"
        in caplog.messages
    )


@pytest.mark.parametrize("error", [RoborockException, RuntimeError])
async def test_a_query_that_could_not_go_out(
    channel: FakeChannel,
    caplog: pytest.LogCaptureFixture,
    error: type[Exception],
) -> None:
    channel.publish.side_effect = error(SECRET)
    assert await make_source(channel).async_query([201]) is False
    assert channel.health_manager.mock_calls == []
    assert (
        f"Query of wet-dry vacuum ...ABCD not confirmed as sent: {error.__name__}"
        in caplog.messages
    )
    assert SECRET not in caplog.text


async def test_whether_home_assistant_is_connected(channel: FakeChannel) -> None:
    source = make_source(channel)
    assert source.is_connected is False
    await channel.connect()
    assert source.is_connected is True
    with patch.object(
        FakeChannel, "is_connected", PropertyMock(side_effect=RuntimeError)
    ):
        assert source.is_connected is True


async def test_the_snapshot_has_core_s_battery_and_parts(channel: FakeChannel) -> None:
    source = make_source(channel)
    assert source.snapshot() == ({}, None)
    await source._api.start()
    heard_at = datetime(2026, 12, 28, 18, 0, 0, 900000, tzinfo=UTC)
    with patch("roborock.devices.traits.a01.datetime", Mock(now=lambda _tz: heard_at)):
        # 6001: a filter used for longer than its life.
        channel.notify_subscribers(push({201: 1, 209: 75, 214: 6001, 215: 143}))
    assert source.snapshot() == (
        {WetDryDp.POWER: 75, WetDryDp.MESH_LEFT: 6001, WetDryDp.BRUSH_LEFT: 143},
        int(heard_at.timestamp()),
    )


@pytest.mark.parametrize(("battery", "filter_left"), [(None, "made up"), (True, 1.5)])
def test_a_snapshot_leaves_out_what_is_no_number(
    channel: FakeChannel, battery: object, filter_left: object
) -> None:
    source = make_source(channel)
    source._api = SimpleNamespace(
        values={209: battery, 214: filter_left, 215: 354000},
        last_message_time="made up",
    )
    assert source.snapshot() == ({WetDryDp.BRUSH_LEFT: 100}, None)


async def test_the_messages_as_they_come_over_the_library_s_own_channel() -> None:
    dispatched: list[Callable[[bytes], None]] = []

    async def subscribe(_topic: str, callback: Callable[[bytes], None]) -> Any:
        dispatched.append(callback)
        return Mock()

    session = Mock(connected=True, subscribe=subscribe, publish=AsyncMock())
    channel = MqttChannel(
        session, DUID, LOCAL_KEY, Mock(u="made-up"), Mock(username="made-up")
    )
    source = make_source(channel)
    heard = Heard()
    await heard.listen(source)
    encode = create_mqtt_encoder(LOCAL_KEY)
    for message in (
        push({201: 3}),
        notice(b'{"online":false}'),
        notice(b'{"online":true}'),
    ):
        dispatched[0](encode(message))
    assert heard.values == [{201: 3}]
    assert heard.online == [False, True]
    assert source.is_connected is True
    assert await source.async_query([201]) is True
    session.publish.assert_awaited_once()
