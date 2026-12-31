"""Listening to a wet-dry vacuum on core's channel, and what is sent to it."""

from __future__ import annotations

import asyncio
import json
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
from custom_components.roborock_dashboard.parsing.wet_dry_commands import WRITABLE
from custom_components.roborock_dashboard.source import WetDrySource
from tests.sim.wet_dry import SimulatedWetDry

DUID = "made-up-device-ABCD"
MODEL = "roborock.wetdryvac.a194"
SECRET = "made-up-network"
LOCAL_KEY = "0123456789abcdef"
ONLINE_PROTOCOL = 500
# What a query may be asked to have: above 9999 only the schedule may go.
ASKED = (WetDryDp.STATUS, 205, 251, 9999, 10001, 10002, 10005, 10007)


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


async def test_a_push_gives_the_raw_values_but_of_those_above_9999_the_schedule(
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
    task = {"id": 1, "on": True, "cron": SECRET, "dpAction": {"200": 1}}
    dropped = dict.fromkeys((10000, 10001, 10003, 10005, 10007, 10008), SECRET)
    channel.notify_subscribers(push({**dropped, 10002: json.dumps([task])}))
    # As it is when none is set, and when it is damaged.
    for text in ("", f"[{SECRET}"):
        channel.notify_subscribers(push({10002: text}))
    assert heard.values[2:] == [{10002: [task]}, {10002: ""}, {10002: f"[{SECRET}"}]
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
    assert await source.async_send({WetDryDp.START: 0}) is False
    assert source.is_connected is True
    assert source.snapshot() == ({}, None)
    assert (
        "Query of wet-dry vacuum ...ABCD not confirmed as sent: "
        "RoborockUnsupportedFeature" in caplog.messages
    )


@pytest.mark.parametrize(
    ("schema_ids", "asked"),
    [
        ((), [201, 205, 251, 9999, 10002]),
        ((200, 201, 205, 10005), [201, 205]),
        ((200, 201, 205, 10002, 10005), [201, 205, 10002]),
    ],
)
async def test_the_query_is_one_message_with_what_the_vacuum_has(
    channel: FakeChannel,
    caplog: pytest.LogCaptureFixture,
    schema_ids: tuple[int, ...],
    asked: list[int],
) -> None:
    source = make_source(channel, schema_ids)
    # Nobody answers, and nothing waits for it.
    assert await source.async_query(ASKED) is True
    [message] = channel.published_messages
    assert message.protocol == RoborockMessageProtocol.RPC_REQUEST
    assert decode_rpc_response(message) == {10000: asked}
    assert source.supported(ASKED) == asked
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


async def test_a_command_is_one_message_of_plain_integers(
    channel: FakeChannel, caplog: pytest.LogCaptureFixture
) -> None:
    # Nobody answers, and nothing waits for it. The order is that of the caller.
    sends = {WetDryDp.WARM_LEVEL: 1, WetDryDp.START: 1}
    assert await make_source(channel).async_send(sends) is True
    [message] = channel.published_messages
    assert message.protocol == RoborockMessageProtocol.RPC_REQUEST
    assert message.payload is not None
    assert message.payload.startswith(b'{"dps": {"204": 1, "200": 1}, "t": ')
    channel.subscribe.assert_not_called()
    assert "Command to wet-dry vacuum ...ABCD sent: 2 data points" in caplog.messages


@pytest.mark.parametrize(
    "sends",
    [
        {},
        {WetDryDp.POWER: 1},
        # One that may be written does not take another one along.
        {WetDryDp.START: 0, WetDryDp.CLEAN_MODE: 1},
        {10000: 1},
        {10002: 1},
    ],
)
async def test_what_may_not_be_written_is_not_sent(
    channel: FakeChannel, caplog: pytest.LogCaptureFixture, sends: dict[WetDryDp, int]
) -> None:
    assert await make_source(channel).async_send(sends) is False
    channel.publish.assert_not_called()
    assert (
        "Command to wet-dry vacuum ...ABCD not sent: not one that may be written"
        in caplog.messages
    )


async def test_unanswered_commands_do_not_count_for_the_shared_connection() -> None:
    channel = FakeChannel()  # with the library's own counter
    source = make_source(channel)
    for _ in range(2):
        await channel.health_manager.on_timeout()
    for _ in range(3):
        assert await source.async_send({WetDryDp.START: 0}) is True
    channel.restart.assert_not_awaited()
    # Nor did they start the count again.
    await channel.health_manager.on_timeout()
    channel.restart.assert_awaited_once()


@pytest.mark.parametrize("error", [RoborockException, RuntimeError])
async def test_a_command_that_could_not_go_out(
    channel: FakeChannel,
    caplog: pytest.LogCaptureFixture,
    error: type[Exception],
) -> None:
    channel.publish.side_effect = error(SECRET)
    assert await make_source(channel).async_send({WetDryDp.START: 0}) is False
    # Never a second try.
    channel.publish.assert_awaited_once()
    assert channel.health_manager.mock_calls == []
    assert (
        f"Command to wet-dry vacuum ...ABCD not confirmed as sent: {error.__name__}"
        in caplog.messages
    )
    assert SECRET not in caplog.text


async def test_a_cancelled_command_does_not_go_out_later(
    caplog: pytest.LogCaptureFixture,
) -> None:
    # As in the library's session: a publish first waits for the connection's lock.
    lock, waits, sent = asyncio.Lock(), asyncio.Event(), []

    async def publish(_topic: str, message: bytes, **_kwargs: Any) -> None:
        waits.set()
        async with lock:
            sent.append(message)

    channel = MqttChannel(
        Mock(publish=publish),
        DUID,
        LOCAL_KEY,
        Mock(u="made-up"),
        Mock(username="made-up"),
    )
    source = make_source(channel)
    async with lock:
        sending = asyncio.create_task(source.async_send({WetDryDp.START: 0}))
        await waits.wait()
        sending.cancel()
        with pytest.raises(asyncio.CancelledError):
            await sending
    # The lock is free again: the next one goes, and it alone.
    assert await source.async_send({WetDryDp.START: 2}) is True
    assert len(sent) == 1
    assert sum("Command to" in line for line in caplog.messages) == 1


def test_whether_the_product_names_a_data_point(channel: FakeChannel) -> None:
    source = make_source(channel, (201, 276))
    assert (source.lists(276), source.lists(243)) == (True, False)
    # An account that tells nothing of the product names none.
    assert make_source(channel).lists(276) is False


class Obeying:
    """A simulated vacuum with our source on its channel."""

    def __init__(self) -> None:
        self.vacuum = SimulatedWetDry()
        self.source = WetDrySource(
            SimpleNamespace(
                duid=self.vacuum.duid,
                device=SimpleNamespace(product=self.vacuum.product),
                api=DyadApi(self.vacuum.mqtt_channel),
            )
        )
        self.heard = Heard()

    async def send(self, sends: dict[WetDryDp, int]) -> list[dict[int, object]]:
        """Send it, and give what the vacuum tells."""
        self.heard.values.clear()
        assert await self.source.async_send(sends) is True
        # Never while it is being sent.
        assert self.heard.values == []
        await asyncio.sleep(0)
        return list(self.heard.values)

    async def ask(self, dps: list[int]) -> dict[int, object]:
        self.heard.values.clear()
        assert await self.source.async_query(dps) is True
        await asyncio.sleep(0)
        return {dp: value for part in self.heard.values for dp, value in part.items()}


@pytest.fixture
async def obeying() -> Obeying:
    obeying = Obeying()
    await obeying.heard.listen(obeying.source)
    return obeying


async def test_the_simulated_vacuum_does_a_self_clean(obeying: Obeying) -> None:
    start = {WetDryDp.SELF_CLEAN_LEVEL: 1, WetDryDp.START: 1}
    assert await obeying.send(start) == [{271: 3}, {200: 1, 201: 4}]
    assert await obeying.send({WetDryDp.START: 2}) == [{200: 2, 201: 13}]
    # It does not tell that it cleans again, but knows it.
    assert await obeying.send({WetDryDp.START: 1}) == [{200: 1}]
    assert await obeying.ask([200, 201]) == {200: 1, 201: 4}
    assert await obeying.send({WetDryDp.START: 0}) == [{200: 0, 201: 3}]
    vacuum = obeying.vacuum
    assert vacuum.commands == [{203: 1, 200: 1}, {200: 2}, {200: 1}, {200: 0}]
    assert (vacuum.queries, vacuum.others) == ([[200, 201]], [])


@pytest.mark.parametrize(("setting", "told"), [(5, 2), (22, 1)])
async def test_the_simulated_vacuum_dries(
    obeying: Obeying, setting: int, told: int
) -> None:
    obeying.vacuum.status[225] = setting
    assert await obeying.send({WetDryDp.WARM_LEVEL: 1, WetDryDp.START: 1}) == [
        {200: 1, 201: 10, 204: told, 247: 0},
        {272: setting},
    ]
    assert await obeying.send({WetDryDp.START: 0}) == [{200: 0, 201: 3}]


async def test_the_simulated_vacuum_keeps_what_is_written(obeying: Obeying) -> None:
    intensity = {
        WetDryDp.SELF_CLEAN_LEVEL: 2,
        WetDryDp.AUTO_SELF_CLEAN_SET_MODE: 2,
        WetDryDp.AUTO_SMART_SELF_CLEAN_SET: 0,
    }
    assert await obeying.send(intensity) == [{203: 2, 223: 2, 239: 0}]
    assert await obeying.send({WetDryDp.SILENT_DRY_DURATION: 22}) == [{225: 22}]
    assert await obeying.ask([223, 225]) == {223: 2, 225: 22}
    # A reset starts the use of the part again.
    obeying.vacuum.status.update({214: 100, 215: 200})
    assert await obeying.send({WetDryDp.MESH_RESET: 1}) == [{218: 1}]
    assert await obeying.ask([214, 215]) == {214: 0, 215: 200}
    assert await obeying.send({WetDryDp.BRUSH_RESET: 1}) == [{219: 1}]
    assert await obeying.ask([214, 215]) == {214: 0, 215: 0}


async def test_a_simulated_vacuum_that_does_not_do_it(obeying: Obeying) -> None:
    vacuum = obeying.vacuum
    before = dict(vacuum.status)
    vacuum.answers = "silent"
    assert await obeying.send({WetDryDp.START: 1}) == []
    vacuum.answers = "obey"
    vacuum.online(False)
    assert await obeying.send({WetDryDp.START: 1}) == []
    vacuum.online(True)
    vacuum.refuse(WetDryDp.START)
    assert await obeying.send({WetDryDp.START: 1}) == []
    assert vacuum.status == before
    # The rest of the message is done.
    vacuum.refuse(WetDryDp.AUTO_SMART_SELF_CLEAN_SET)
    smart = {
        WetDryDp.AUTO_SELF_CLEAN_SET_MODE: 1,
        WetDryDp.AUTO_SMART_SELF_CLEAN_SET: 1,
    }
    assert await obeying.send(smart) == [{223: 1}]
    assert vacuum.status[239] == 0
    assert vacuum.commands == [{200: 1}] * 3 + [{223: 1, 239: 1}]


async def test_a_simulated_vacuum_that_does_it_late(obeying: Obeying) -> None:
    vacuum = obeying.vacuum
    vacuum.answers = "late"
    assert await obeying.send({WetDryDp.START: 1}) == []
    assert await obeying.send({WetDryDp.START: 2}) == []
    assert await obeying.ask([201]) == {201: 3}
    obeying.heard.values.clear()
    vacuum.confirm()
    assert obeying.heard.values == [{271: 3}, {200: 1, 201: 4}, {200: 2, 201: 13}]
    # Once only.
    vacuum.confirm()
    assert len(obeying.heard.values) == 3


async def test_the_simulated_vacuum_tells_a_write_that_is_none_of_ours(
    obeying: Obeying,
) -> None:
    channel = obeying.vacuum.mqtt_channel
    written: list[dict[int, object]] = [{205: 1}, {200: "1"}, {200: 1, 10000: [201]}]
    for values in written:
        await channel.publish(encode_mqtt_payload(values))  # type: ignore[arg-type]  # not of ours
    assert obeying.vacuum.others == written
    assert (obeying.vacuum.commands, obeying.vacuum.queries) == ([], [])
    assert obeying.vacuum.status[200] == 0


async def test_every_data_point_that_may_be_written_goes_out(
    obeying: Obeying,
) -> None:
    for dp in sorted(WRITABLE):
        await obeying.send({dp: 1})
    assert obeying.vacuum.commands == [{int(dp): 1} for dp in sorted(WRITABLE)]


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
