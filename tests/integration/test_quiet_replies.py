"""What the filter of the library's log drops, and for how long."""

import json
import logging
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol

from custom_components.roborock_dashboard.const import QUIET_REPLY_SECONDS
from custom_components.roborock_dashboard.quiet_replies import (
    DEVICE_LOGGER,
    QuietReplies,
)

LOGGER = logging.getLogger(DEVICE_LOGGER)
OURS, OTHER = 11, 12


class Clock:
    """Holds the waits instead of running them."""

    def __init__(self) -> None:
        self.waits: list[tuple[float, Callable[[], None]]] = []

    def later(self, seconds: float, action: Callable[[], None]) -> Callable[[], None]:
        wait = (seconds, action)
        self.waits.append(wait)
        return lambda: self.waits.remove(wait)


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def quiet(clock: Clock) -> Iterator[QuietReplies]:
    found = QuietReplies(clock.later)
    yield found
    LOGGER.removeFilter(found)


def message(
    protocol: RoborockMessageProtocol, payload: bytes | None
) -> RoborockMessage:
    return RoborockMessage(protocol=protocol, payload=payload, seq=1)


def reply(
    request_id: Any,
    protocol: RoborockMessageProtocol = RoborockMessageProtocol.RPC_RESPONSE,
) -> RoborockMessage:
    point = json.dumps({"id": request_id, "result": ["ok"]})
    return message(protocol, json.dumps({"dps": {"102": point}}).encode())


def logged(caplog: pytest.LogCaptureFixture, one: RoborockMessage) -> bool:
    caplog.clear()
    caplog.set_level(logging.DEBUG)
    LOGGER.debug("Received message from device: %s", one)
    return bool(caplog.records)


@pytest.mark.parametrize(
    ("one", "stays"),
    [
        (reply(OURS), False),
        (reply(OURS, RoborockMessageProtocol.GENERAL_RESPONSE), False),
        (reply(OTHER), True),
        (message(RoborockMessageProtocol.MAP_RESPONSE, b"ROBOROCK"), False),
        (message(RoborockMessageProtocol.MAP_RESPONSE_PART, b"more"), False),
        # What the robot pushes by itself, and what has nothing to hide.
        (message(RoborockMessageProtocol.RPC_RESPONSE, b'{"dps": {"121": 8}}'), True),
        (message(RoborockMessageProtocol.RPC_RESPONSE, None), True),
        (message(RoborockMessageProtocol.PING_RESPONSE, b"no json"), True),
        # Nobody can say whose these were.
        (message(RoborockMessageProtocol.RPC_RESPONSE, b"no json"), False),
        (message(RoborockMessageProtocol.RPC_RESPONSE, b"[" * 100_000), False),
        (message(RoborockMessageProtocol.RPC_RESPONSE, b"[1]"), False),
        (reply(None), False),
        (reply("eleven"), False),
    ],
)
def test_what_is_dropped(
    quiet: QuietReplies,
    caplog: pytest.LogCaptureFixture,
    one: RoborockMessage,
    stays: bool,
) -> None:
    with quiet.around():
        quiet.note(OURS)
        assert logged(caplog, one) is stays
        LOGGER.debug("Another line")
        LOGGER.debug("One with a value: %s", 5)
    assert caplog.messages[-2:] == ["Another line", "One with a value: 5"]


def test_it_goes_after_one_wait(
    quiet: QuietReplies, clock: Clock, caplog: pytest.LogCaptureFixture
) -> None:
    def fail() -> None:
        with quiet.around():
            quiet.note(OURS)
            raise ValueError("made up")

    with pytest.raises(ValueError, match="made up"):
        fail()
    assert not logged(caplog, reply(OURS))
    # Another request puts the end off, also when two run at once.
    with quiet.around():
        assert clock.waits == []
        with quiet.around():
            pass
        assert clock.waits == []
        assert not logged(caplog, reply(OURS))
    [(seconds, action)] = clock.waits
    assert seconds == QUIET_REPLY_SECONDS
    action()
    assert quiet not in LOGGER.filters
    assert logged(caplog, reply(OURS))

    # The ids of before are forgotten.
    with quiet.around():
        assert logged(caplog, reply(OURS))
