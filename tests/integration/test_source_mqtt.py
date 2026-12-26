"""The two commands that the vacuum usually does not answer over the local connection.

They go over the library's MQTT channel at once. The library's own channel, which
asks over the local connection first, gets one only when it surely was not sent:
a second write of it could undo a newer change.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

import pytest
from roborock.devices.rpc import v1_channel
from roborock.devices.rpc.v1_channel import RpcChannel, RpcStrategy
from roborock.exceptions import RoborockException
from roborock.mqtt.session import MqttSessionException
from roborock.protocols.v1_protocol import ResponseMessage
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol
from roborock.testing.channel import FakeChannel

from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlTimeout,
    RawCommandSource,
)

ORDER = ("set_clean_sequence", [5, 2, 4])
ROOM_SETTINGS = ("set_customize_clean_mode", [{"segment": 5, "fan_power": 104}])
BOTH = pytest.mark.parametrize(
    "command", [ORDER, ROOM_SETTINGS], ids=["order", "room_settings"]
)
DUID = "made-up-device-ABCD"
SENDING = "Sending {} of ...ABCD over MQTT"
FALLBACK = (
    "Sending {} of ...ABCD over MQTT failed before it went out ({}), sent the usual way"
)
NOT_CONNECTED = (
    "Failed to publish MQTT message: Could not publish message, "
    "MQTT client not connected"
)

# Failures of the MQTT way before anything went out.
NOT_SENT = pytest.mark.parametrize(
    ("step", "error"),
    [
        ("publish", RoborockException(NOT_CONNECTED)),
        ("publish", RoborockException("Failed to encode MQTT message: made up")),
        ("subscribe", MqttSessionException("Error subscribing to topic: made up")),
        ("subscribe", MqttSessionException("Error starting MQTT session: made up")),
        (
            "subscribe",
            MqttSessionException("Unexpected error starting session: made up"),
        ),
        (
            "subscribe",
            RoborockException("Authorization error starting MQTT session: made up"),
        ),
        # A session that did not start in time, as behind a firewall that drops it.
        (
            "subscribe",
            MqttSessionException("Error starting MQTT session: made up timed out"),
        ),
        (
            "subscribe",
            MqttSessionException(
                "Unexpected error starting session: made up timed out"
            ),
        ),
        (
            "subscribe",
            RoborockException(
                "Authorization error starting MQTT session: made up timed out"
            ),
        ),
    ],
)
# The deletion of the settings of all rooms, which goes ``once``.
RESET = ("set_customize_clean_mode", [])
NOT_AT_ALL = "Sending {} of ...ABCD over MQTT failed before it went out ({}), not sent"


@dataclasses.dataclass
class Wire:
    """Core's properties on the library's channels: what went over which."""

    source: RawCommandSource
    api: SimpleNamespace
    local: FakeChannel
    cloud: FakeChannel
    requests: list[tuple[str, Any]]
    # The robot's error answer, instead of its ``ok``.
    errors: list[RoborockException]

    @property
    def published(self) -> tuple[int, int]:
        return len(self.local.published_messages), len(self.cloud.published_messages)


def answers(channel: FakeChannel) -> None:
    async def answer(message: RoborockMessage) -> None:
        channel.notify_subscribers(message)

    channel.publish_handler = answer


@pytest.fixture
def wire(monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> Wire:
    """Both connections answer ``ok``; the local one is the library's first."""
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")
    monkeypatch.setattr(v1_channel, "_TIMEOUT", 0.05)
    local, cloud = FakeChannel(is_local=True), FakeChannel()
    answers(local)
    answers(cloud)
    requests: list[tuple[str, Any]] = []
    errors: list[RoborockException] = []
    asked: list[int] = []

    def encode(request: Any) -> RoborockMessage:
        asked.append(request.request_id)
        requests.append((request.method, request.params))
        return RoborockMessage(
            protocol=RoborockMessageProtocol.RPC_REQUEST, payload=b"{}"
        )

    def decode(_message: RoborockMessage) -> ResponseMessage:
        return ResponseMessage(
            request_id=asked[-1],
            data=["ok"],  # type: ignore[arg-type]
            api_error=errors[0] if errors else None,
        )

    def channel(*strategies: RpcStrategy) -> RpcChannel:
        return RpcChannel(
            lambda: list(strategies),
            logging.getLogger("tests.wire"),  # type: ignore[arg-type]
        )

    over_local = RpcStrategy("local", local, encode, decode)  # type: ignore[arg-type]
    over_cloud = RpcStrategy("mqtt", cloud, encode, decode)  # type: ignore[arg-type]
    both = channel(over_local, over_cloud)

    async def send(command: str, params: Any = None) -> Any:
        return await both.send_command(command, params=params)

    api = SimpleNamespace(
        command=SimpleNamespace(send=send),
        maps=SimpleNamespace(rpc_channel=channel(over_cloud)),
    )
    source = RawCommandSource(api, device_info=SimpleNamespace(duid=DUID))
    return Wire(source, api, local, cloud, requests, errors)


@BOTH
async def test_the_two_go_over_mqtt_once(
    wire: Wire, caplog: pytest.LogCaptureFixture, command: tuple[str, Any]
) -> None:
    assert await wire.source.async_send(*command) == ["ok"]

    assert wire.published == (0, 1)
    assert wire.requests == [command]
    assert SENDING.format(command[0]) in caplog.messages
    assert "the usual way" not in caplog.text


async def test_any_other_command_goes_as_before(
    wire: Wire, caplog: pytest.LogCaptureFixture
) -> None:
    assert await wire.source.async_send("app_segment_clean", [16]) == ["ok"]

    assert wire.published == (1, 0)
    assert "over MQTT" not in caplog.text


@BOTH
async def test_silence_is_a_timeout_after_one_request(
    wire: Wire, command: tuple[str, Any]
) -> None:
    wire.cloud.publish_handler = None

    with pytest.raises(ControlTimeout, match=r"^a control request timed out$"):
        await wire.source.async_send(*command)

    assert wire.published == (0, 1)


@BOTH
async def test_the_robot_s_error_answer_is_final(
    wire: Wire, command: tuple[str, Any]
) -> None:
    wire.errors.append(RoborockException({"code": -10007, "message": "made up"}))

    with pytest.raises(ControlAnswerError, match=r"^RoborockException$"):
        await wire.source.async_send(*command)

    assert wire.published == (0, 1)


def no_property(api: SimpleNamespace) -> None:
    del api.maps


def not_set_up(api: SimpleNamespace) -> None:
    class Unset:
        @property
        def rpc_channel(self) -> object:
            raise ValueError("Device trait in invalid state")

    api.maps = Unset()


@pytest.mark.parametrize(
    ("breaks", "error"),
    [(no_property, "AttributeError"), (not_set_up, "ValueError")],
)
@BOTH
async def test_without_the_channel_the_library_s_own_way_is_taken(
    wire: Wire,
    caplog: pytest.LogCaptureFixture,
    command: tuple[str, Any],
    breaks: Callable[[SimpleNamespace], None],
    error: str,
) -> None:
    breaks(wire.api)

    assert await wire.source.async_send(*command) == ["ok"]

    assert wire.published == (1, 0)
    assert FALLBACK.format(command[0], error) in caplog.messages


@NOT_SENT
@BOTH
async def test_what_surely_was_not_sent_goes_the_library_s_own_way_once(
    wire: Wire,
    caplog: pytest.LogCaptureFixture,
    command: tuple[str, Any],
    step: str,
    error: RoborockException,
) -> None:
    getattr(wire.cloud, step).side_effect = error

    assert await wire.source.async_send(*command) == ["ok"]

    assert wire.published == (1, 0)
    assert FALLBACK.format(command[0], type(error).__name__) in caplog.messages
    # Only the type: the library logs the text itself.
    ours = [r.getMessage() for r in caplog.records if r.name.startswith("custom_")]
    assert not [message for message in ours if "made up" in message]


async def test_a_channel_without_a_connection_is_such_a_failure(wire: Wire) -> None:
    channel = wire.api.maps.rpc_channel
    wire.api.maps.rpc_channel = RpcChannel(list, channel._logger)

    assert await wire.source.async_send(*ORDER) == ["ok"]

    assert wire.published == (1, 0)


@pytest.mark.parametrize(
    ("step", "text"),
    [
        ("subscribe", "Error subscribing to topic: Operation timed out"),
        (
            "publish",
            "Failed to publish MQTT message: Error publishing message: "
            "Operation timed out",
        ),
    ],
)
async def test_a_connection_that_timed_out_is_a_timeout(
    wire: Wire, step: str, text: str
) -> None:
    getattr(wire.cloud, step).side_effect = RoborockException(text)

    with pytest.raises(ControlTimeout):
        await wire.source.async_send(*ORDER)

    assert wire.published == (0, 0)


@pytest.mark.parametrize(
    ("error", "told"),
    [
        (OSError("made up"), r"^Unexpected error: made up$"),
        (
            RoborockException(
                "Failed to publish MQTT message: Error publishing message: made up"
            ),
            "Error publishing message",
        ),
    ],
)
@BOTH
async def test_any_other_failure_passes_through_and_nothing_goes_again(
    wire: Wire, command: tuple[str, Any], error: Exception, told: str
) -> None:
    """It may have reached the robot, so it is told as it is."""
    wire.cloud.publish.side_effect = error

    with pytest.raises(RoborockException, match=told):
        await wire.source.async_send(*command)

    assert wire.published == (0, 0)


# The deletion of the settings of all rooms: in no case twice


async def test_the_deletion_goes_over_mqtt_once(wire: Wire) -> None:
    assert await wire.source.async_send(*RESET, once=True) == ["ok"]

    assert wire.published == (0, 1)
    assert wire.requests == [RESET]


@NOT_SENT
async def test_the_deletion_does_not_go_the_usual_way_either(
    wire: Wire, caplog: pytest.LogCaptureFixture, step: str, error: RoborockException
) -> None:
    """There the cloud follows a local connection that failed after the publish."""
    getattr(wire.cloud, step).side_effect = error

    with pytest.raises((RoborockException, ControlTimeout)):
        await wire.source.async_send(*RESET, once=True)

    assert wire.published == (0, 0)
    assert NOT_AT_ALL.format(RESET[0], type(error).__name__) in caplog.messages


@pytest.mark.parametrize(
    ("breaks", "error"), [(no_property, AttributeError), (not_set_up, ValueError)]
)
async def test_the_deletion_without_the_channel_is_not_sent(
    wire: Wire, breaks: Callable[[SimpleNamespace], None], error: type[Exception]
) -> None:
    breaks(wire.api)

    with pytest.raises(error):
        await wire.source.async_send(*RESET, once=True)

    assert wire.published == (0, 0)


async def test_the_robot_s_error_answer_to_the_deletion_is_final(wire: Wire) -> None:
    wire.errors.append(RoborockException({"code": -10007, "message": "made up"}))

    with pytest.raises(ControlAnswerError):
        await wire.source.async_send(*RESET, once=True)

    assert wire.published == (0, 1)


@pytest.mark.parametrize(
    ("ours", "library"), [(0.01, 60), (60, 0.01)], ids=["ours", "library"]
)
async def test_silence_after_the_deletion_is_a_timeout_whichever_wait_ends_first(
    wire: Wire, monkeypatch: pytest.MonkeyPatch, ours: float, library: float
) -> None:
    monkeypatch.setattr(
        "custom_components.roborock_dashboard.source.SEND_ONCE_SECONDS", ours
    )
    monkeypatch.setattr(v1_channel, "_TIMEOUT", library)
    wire.cloud.publish_handler = None

    async with asyncio.timeout(5):
        with pytest.raises(ControlTimeout):
            await wire.source.async_send(*RESET, once=True)

    assert wire.published == (0, 1)


async def test_a_deletion_that_is_stopped_sends_nothing_more(
    wire: Wire, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(v1_channel, "_TIMEOUT", 60)
    sent = asyncio.Event()

    async def silent(_message: RoborockMessage) -> None:
        sent.set()

    wire.cloud.publish_handler = silent
    request = asyncio.ensure_future(wire.source.async_send(*RESET, once=True))
    await sent.wait()
    request.cancel()

    with pytest.raises(asyncio.CancelledError):
        await request
    assert wire.published == (0, 1)
