"""A wet-dry vacuum (Roborock's A01 "Dyad" family) for the simulated tests.

`SimulatedWetDry` is python-roborock's `DyadSimulator` with a model of ours, the data
points that core and we ask for, and a record of all that was published to it. It
answers as a real F25 Ultra was seen to: a long query in two messages, and none while it
is offline or `silent`. It does what a command asks (`commands`) and tells it in the
messages of the real one, unless `answers` or `refuse` says otherwise. Of these only the
water, the intensity (smart and deep) and the start, the pause and the resume of a
self-clean were tried by command on a real one. What it tells after a stop and after a
start of a drying is taken from ones made by hand or in the app; the echo of a reset is
assumed: it was never seen. Nor is it known whether a real one tells all that was
written or only what changed, so it can do both (`tells`). It also obeys in any state,
more than a real one is known to, so a test of a refusal asserts that `commands` is
empty. `WetDryScript` plays its messages in the order of the real one, on the frozen
clock. Every value is made up.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable, Mapping
from functools import partial
from typing import Any, Literal

from freezegun.api import FrozenDateTimeFactory
from roborock.data import (
    HomeDataDevice,
    HomeDataProduct,
    HomeDataProductSchema,
    RoborockCategory,
)
from roborock.exceptions import RoborockException
from roborock.protocols.a01_protocol import decode_rpc_response
from roborock.roborock_message import (
    RoborockDyadDataProtocol,
    RoborockMessage,
    RoborockMessageProtocol,
)
from roborock.testing.a01_simulator import DyadSimulator
from roborock.testing.channel import FakeChannel
from roborock.testing.simulator import DEFAULT_LOCAL_KEY

from custom_components.roborock_dashboard.parsing.wet_dry_commands import WRITABLE

DUID = "sim-wet-dry-0001"
MODEL = "roborock.wdv.a194"

# What core asks for at each of its polls, in its order.
CORE_POLL = [201, 209, 214, 215, 216, 230]

# The members of the library's simulator that this module uses or overrides: a library
# update that drops one fails test_seams_exist with its name.
WET_DRY_MEMBERS: tuple[str, ...] = (
    "_handle_publish",
    "close",
    "connect",
    "mqtt_channel",
    "push_dps",
    "status",
)

# What the stock simulator lacks: the use of the parts (minutes), and what we ask for.
_STATUS: dict[int, int | str] = {
    200: 0,
    205: 1,
    206: 3,
    207: 3,
    208: 2,
    212: 1,
    213: 1,
    214: 100,
    215: 100,
    221: 50,
    222: 1,
    223: 1,
    225: 5,
    226: 0,
    227: 1320,
    228: 360,
    # The vacuum tells the percent of a drying.
    235: 2,
    237: 0,
    238: 2,
    239: 0,
    240: 1,
    241: 2,
    242: 3,
    244: 2,
    245: 1,
    247: 0,
    271: 3,
    272: 5,
    # The schedule of the app, as the JSON text of a real one; none is set.
    10002: "",
}
# The schedule of a real F25 Ultra: a time each day, and what the app always writes with
# it.
SCHEDULE_DP = 10002


def schedule_text(cron: str = "0 14 * * 0,1,2,3,4,5,6", *, on: bool = True) -> str:
    """The value of the schedule as the app writes it."""
    task = {"id": 1700000000000, "on": on, "cron": cron}
    return json.dumps([{**task, "dpAction": {"200": 1, "204": 1}}])


# A longer answer comes in two messages.
_ONE_MESSAGE = 6
_ID_QUERY = int(RoborockDyadDataProtocol.ID_QUERY)
# A reset, and the use of the part that it starts again.
_RESETS = {218: 214, 219: 215}
# A drying with a setting up to this one is fast.
_FAST_DRYING_MAX = 15


class SimulatedWetDry(DyadSimulator):
    """A wet-dry vacuum that core's real code sets up."""

    def __init__(self, model: str = MODEL, *, duid: str = DUID) -> None:
        product = HomeDataProduct(
            id=f"product-{duid}",
            name="Roborock wet-dry vacuum",
            model=model,
            category=RoborockCategory.WET_DRY_VAC,
            schema=[
                HomeDataProductSchema(id=str(dp))
                for dp in sorted({*_STATUS, *CORE_POLL, _ID_QUERY, 10005})
            ],
        )
        super().__init__(
            duid,
            status=dict(_STATUS),  # type: ignore[arg-type]
            product=product,
            device_info=HomeDataDevice(
                duid=duid,
                name="Demo wet-dry vacuum",
                local_key=DEFAULT_LOCAL_KEY,
                product_id=product.id,
                sn="SIM0000000002",
                pv="A01",
                fv="02.00.00",
                online=True,
            ),
        )
        # The data points of each query it got, in order, also of an unanswered one.
        self.queries: list[list[int]] = []
        # What was written to it, in order, also what it did not do.
        self.commands: list[dict[int, int]] = []
        # The fixture `set_up` lets no command go to a vacuum that does not say this.
        self.expects_commands = False
        # Anything else that was published to it: there must be nothing.
        self.others: list[object] = []
        # It hears a query or a command, but does nothing.
        self.silent = False
        # It does a command at once, not at all, or only when the test calls `confirm`.
        self.answers: Literal["obey", "silent", "late"] = "obey"
        # Its answer to a command holds all values, or only those that changed: no
        # message goes when none did.
        self.tells: Literal["all", "changed"] = "all"
        self._refused: set[int] = set()
        self._late: list[Callable[[], None]] = []

    @property
    def our_queries(self) -> list[list[int]]:
        """The queries that are not core's polls."""
        return [query for query in self.queries if query != CORE_POLL]

    @property
    def listeners(self) -> int:
        """How many listen to its messages."""
        return len(self.mqtt_channel.subscribers)

    def push(self, values: Mapping[int, Any]) -> None:
        """The vacuum tells some values, which it has from now on."""
        self.status.update(values)
        self.push_dps(dict(values))

    def online(self, online: bool) -> None:
        """The cloud tells whether the vacuum is connected; offline it is silent."""
        self.silent = not online
        self.mqtt_channel.notify_subscribers(
            RoborockMessage(
                protocol=RoborockMessageProtocol.DEVICE_ONLINE,
                payload=json.dumps({"online": online}, separators=(",", ":")).encode(),
            )
        )

    def refuse(self, dp: int) -> None:
        """From now on it takes no value of this data point, and does not tell so."""
        self._refused.add(int(dp))

    def accept(self, dp: int) -> None:
        """It takes this data point again."""
        self._refused.discard(int(dp))

    def confirm(self) -> None:
        """Do and tell now what it was asked while `answers` was "late"."""
        late, self._late = self._late, []
        for do in late:
            do()

    def lose_cloud(self) -> None:
        """Home Assistant loses its connection: nothing goes out or comes in."""
        self.close()
        self.mqtt_channel.publish_side_effect = RoborockException("not connected")

    def find_cloud(self) -> None:
        """Home Assistant is connected again."""
        self.connect()
        self.mqtt_channel.publish_side_effect = None

    async def _handle_publish(
        self, message: RoborockMessage, channel: FakeChannel
    ) -> None:
        try:
            published = decode_rpc_response(message)
        except RoborockException as err:
            self.others.append(type(err).__name__)
            return
        if (
            published
            and published.keys() <= WRITABLE
            and all(type(value) is int for value in published.values())
        ):
            self._take_command(published)
            return
        query = published.get(_ID_QUERY)
        if set(published) != {_ID_QUERY} or not isinstance(query, list):
            self.others.append(published)
            return
        self.queries.append(query)
        if self.silent:
            return
        known = [dp for dp in query if dp in self.status]
        half = len(known) if len(known) <= _ONE_MESSAGE else len(known) // 2
        for part in (known[:half], known[half:]):
            if part:
                # Later, as over a network: never while the request is being sent.
                asyncio.get_running_loop().call_soon(
                    self.push_dps, {dp: self.status[dp] for dp in part}
                )

    def _take_command(self, values: dict[int, int]) -> None:
        self.commands.append(values)
        if self.silent or self.answers == "silent":
            return
        do = partial(
            self._obey,
            {dp: value for dp, value in values.items() if dp not in self._refused},
        )
        if self.answers == "late":
            self._late.append(do)
        else:
            # Later, as the answer to a query.
            asyncio.get_running_loop().call_soon(do)

    def _obey(self, values: dict[int, int]) -> None:
        """Do what a command asks, and tell it as the real one does.

        Assumed: the messages after a stop (200 = 0) and after a start of a drying
        (204), seen only when made by hand or in the app, and the echo of a reset, which
        was never seen.
        """
        start = values.pop(200, None)
        if start is None:
            for reset in _RESETS.keys() & values.keys():
                self.status[_RESETS[reset]] = 0
            self._tell(values)
        elif start == 0:
            self._tell({200: 0, 201: 3})
        elif start == 2:
            self._tell({200: 2, 201: 13})
        elif 204 in values:
            drying = self.status[225]
            fast = drying <= _FAST_DRYING_MAX
            self._tell({200: 1, 201: 10, 204: 2 if fast else 1, 247: 0})
            self._tell({272: drying})
        elif self.status[201] == 13:
            # It does not tell that it cleans again.
            self.status[201] = 4
            self._tell({200: 1})
        else:
            self.status.update(values)
            self._tell({271: self.status[242]})
            self._tell({200: 1, 201: 4})

    def _tell(self, values: dict[int, int]) -> None:
        """A message of the answer to a command, as `tells` says."""
        if self.tells == "changed":
            values = {
                dp: value
                for dp, value in values.items()
                if self.status.get(dp) != value
            }
        if values:
            self.push(values)


class WetDryScript:
    """The messages of a clean, a self-clean and a drying, as an F25 Ultra sends them.

    Each step moves the frozen clock and sends its messages at once; a test then waits
    for what they set off.
    """

    def __init__(self, vacuum: SimulatedWetDry, freezer: FrozenDateTimeFactory) -> None:
        self.vacuum = vacuum
        self.freezer = freezer

    def tick(self, seconds: float) -> None:
        self.freezer.tick(seconds)

    def tell_settings(self, more: Mapping[int, int] | None = None) -> None:
        """The mode, the suction, the water and the solution, in their own message."""
        values = {dp: self.vacuum.status[dp] for dp in (205, 206, 207, 208, 238)}
        self.vacuum.push({**values, **(more or {})})

    def lift(self, seconds: int) -> None:
        """Taken off the dock, some seconds before it cleans."""
        self.vacuum.push({200: 0, 201: 2})
        self.tick(seconds)

    def clean(self, seconds: int) -> None:
        """Start or go on, and clean; the battery is told about every 20 s."""
        self.tell_settings()
        self.vacuum.push({200: 1, 201: 1})
        for _ in range(seconds // 20):
            self.tick(20)
            self.vacuum.push({209: self.vacuum.status[209] - 1})
        self.tick(seconds % 20)

    def leave_cleaning(self) -> None:
        """A pause and the end of a clean look alike."""
        self.vacuum.push({200: 0, 201: 2})

    def dock(self) -> None:
        """Put on the dock: it tells the drying mode by itself."""
        self.vacuum.push({225: self.vacuum.status[225]})

    def self_clean(self, seconds: int) -> None:
        self.vacuum.push({270: 0, 271: self.vacuum.status[242]})
        self.vacuum.push({200: 1, 201: 4})
        self.tick(seconds)

    def dry(self, percent: int = 100) -> None:
        """Dry up to a percent, 1 % each 3 s."""
        self.vacuum.push({200: 1, 201: 10, 202: 3, 204: 2, 247: 0})
        self.vacuum.push({272: self.vacuum.status[225]})
        for told in range(1, percent + 1):
            self.tick(3)
            self.vacuum.push({247: told})

    def end_drying(self) -> None:
        """The settings come with the last percent again, then the end."""
        self.tick(3)
        self.tell_settings({247: self.vacuum.status[247]})
        self.vacuum.push({200: 0, 201: 3})
