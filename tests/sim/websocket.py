"""The websocket API of Home Assistant in tests on the simulated vacuum.

The clock of these tests is frozen and a step of a scenario moves it by
minutes at once; the event loop's clock follows it. Home Assistant's websocket
sends a heartbeat ping every 55 s of that clock and closes the connection when
no pong comes in time, and a test client answers a ping only while it reads.
`NoHeartbeat` is Home Assistant's websocket response without the heartbeat; the
`simulated` fixture puts it in place. `Subscription` reads the payloads of a
subscription until one fits, within a wall-clock limit.
"""

from __future__ import annotations

import asyncio
import json
import threading
from collections.abc import Awaitable, Callable
from typing import Any

from aiohttp import web

from custom_components.roborock_dashboard.parsing import CleanTimelineEventType

# How long a wait of a test on the simulated vacuum may take, in real
# seconds; shorter than its time limit, so that the wait itself says what it
# waited for.
WAIT_SECONDS = 10.0


def steps(raw_events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Return the robot's raw timeline events as the websocket API sends them."""
    return [
        {
            "time": raw["t"],
            "type": CleanTimelineEventType(raw["i"]).name,
            "raw_type": raw["i"],
            "values": json.loads(raw["e"]),
        }
        for raw in raw_events
    ]


class NoHeartbeat(web.WebSocketResponse):
    """A websocket response that sends no heartbeat."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        kwargs["heartbeat"] = None
        super().__init__(*args, **kwargs)


async def within[T](
    awaitable: Awaitable[T],
    describe: Callable[[], str],
    seconds: float = WAIT_SECONDS,
) -> T:
    """Await within `seconds` of real time, else fail with `describe()`.

    The event loop's clock is frozen with the test's, so its own timeouts never
    fire: a thread's timer cancels the wait instead.
    """
    loop = asyncio.get_running_loop()
    task = asyncio.ensure_future(awaitable)
    expired = threading.Event()

    def expire() -> None:
        expired.set()
        loop.call_soon_threadsafe(task.cancel)

    timer = threading.Timer(seconds, expire)
    timer.start()
    try:
        return await task
    except asyncio.CancelledError:
        if not expired.is_set():
            raise
        raise AssertionError(f"waited {seconds:g} s in vain for {describe()}") from None
    finally:
        timer.cancel()
        # Its thread must be gone when the test ends; it never waits for the loop.
        timer.join()


class Subscription:
    """A websocket subscription whose payloads are read until one fits."""

    def __init__(self, client: Any, command: str) -> None:
        self.client = client
        self.command = command
        # The last payloads read, for the message of a wait in vain.
        self.seen: list[dict[str, Any]] = []

    @classmethod
    async def open(
        cls, client: Any, command: str, entity_id: str, **fields: Any
    ) -> Subscription:
        """Send `roborock_dashboard/<command>` and check that it was accepted.

        `fields` go into the request too, for example a history's `limit`.
        """
        await client.send_json_auto_id(
            {"type": f"roborock_dashboard/{command}", "entity_id": entity_id} | fields
        )
        answer = await within(client.receive_json(), lambda: f"the {command} result")
        assert answer["success"], answer
        return cls(client, command)

    async def until(
        self, fits: Callable[[dict[str, Any]], Any], what: str
    ) -> dict[str, Any]:
        """Return the first payload that fits; `what` names it if none comes."""

        async def read() -> dict[str, Any]:
            while True:
                message = await self.client.receive_json()
                if message.get("type") != "event":
                    continue
                payload = message["event"]
                self.seen = [*self.seen[-2:], payload]
                if fits(payload):
                    return payload

        return await within(
            read(),
            lambda: f"{self.command}: {what}; the last payloads: {self.seen}",
        )
