"""A user's request to the dock of a wet-dry vacuum, on the simulated one.

The vacuum obeys in any state, so every refusal is shown by what was not sent.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.parsing.wet_dry import Phase, WetDryDp
from custom_components.roborock_dashboard.parsing.wet_dry_commands import (
    Action,
    CleaningSetting,
    Period,
    Request,
    Value,
    cleaning,
    settings,
)
from custom_components.roborock_dashboard.parsing.wet_dry_models import SettingKey
from custom_components.roborock_dashboard.websocket_wet_dry import wet_dry_payload
from custom_components.roborock_dashboard.wet_dry_control import (
    WetDryResult,
    async_wet_dry_control,
)
from custom_components.roborock_dashboard.wet_dry_manager import (
    WetDryManager,
    async_get_wet_dry_managers,
)
from tests.sim.core import SetUpWetDry, SimulatedWetDryHome, pass_time, until
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within
from tests.sim.wet_dry import MODEL, SimulatedWetDry

pytestmark = pytest.mark.timeout(30)

OK = WetDryResult("ok")
TIMEOUT = WetDryResult("timeout")
UNAVAILABLE = WetDryResult("unavailable")
CHANGED = WetDryResult("refused", "state_changed")
OTHER_SETTINGS = WetDryResult("refused", "settings_changed")
NOT_KNOWN = WetDryResult("refused", "not_known")

# Has the hours of its screen and the start when unlocked, but only fixed modes.
A56 = "roborock.wdv.a56"
# Its suction is a single value.
A251 = "roborock.wdv.a251"
# Its light has a third choice.
A202 = "roborock.wdv.a202"

SELF_CLEANING = {200: 1, 201: 4}
PAUSED = {200: 2, 201: 13}
DRYING = {200: 1, 201: 10}
DOCKED = {200: 0, 201: 3}
CLEANING = {200: 1, 201: 1}

STOPS: list[tuple[Action, dict[int, int]]] = [
    ("stop_self_clean", SELF_CLEANING),
    ("stop_self_clean", PAUSED),
    ("stop_drying", DRYING),
]


def temperature(value: int, seen: int) -> Request:
    return Request("set_program", setting="temperature", value=value, seen=seen)


def adjust(
    setting: CleaningSetting, value: int, seen: int | None, mode: int = 1
) -> Request:
    return Request("set_cleaning", setting=setting, value=value, seen=seen, mode=mode)


def change(setting: SettingKey, value: Value, seen: Value) -> Request:
    return Request("set_setting", setting=setting, value=value, seen=seen)


# The hours of the screen as the vacuum has them from the start.
NIGHT = Period(on=False, start=1320, end=360)
SCREEN_ON = change("screen_off", Period(on=True, start=1320, end=360), NIGHT)
SUCTION = adjust("suction", 4, 3)
VOLUME = change("volume", 37, 50)


@dataclass
class Dock:
    """A vacuum that rests on its dock and answered our query."""

    hass: HomeAssistant
    freezer: FrozenDateTimeFactory
    home: SimulatedWetDryHome
    vacuum: SimulatedWetDry
    manager: WetDryManager

    def ask(self, request: Request | Action) -> asyncio.Task[WetDryResult]:
        """A request that goes on by itself."""
        if isinstance(request, str):
            request = Request(request)
        return asyncio.create_task(async_wet_dry_control(self.manager, request))

    async def do(self, request: Request | Action) -> WetDryResult:
        """A request whose answer needs no time to pass."""
        return await self.result(self.ask(request))

    async def result(self, task: asyncio.Task[WetDryResult]) -> WetDryResult:
        return await within(task, lambda: "the answer to a request")

    def held(self, setting: str) -> Value | None:
        """The suction, the water or a setting as the card gets it."""
        state = self.manager.known_dock_state()
        if setting in {"suction", "water"}:
            adjusted = cleaning(state)
            assert adjusted is not None
            return adjusted.suction if setting == "suction" else adjusted.water
        [row] = [row for row in settings(state) if row.key == setting]
        return row.value

    async def tell(self, values: Mapping[int, int]) -> None:
        """A message of the vacuum, and a query that it may set off."""
        self.vacuum.push(values)
        await self.hass.async_block_till_done(wait_background_tasks=True)

    def gap(self) -> None:
        """Off the network for a moment; then it tells its status alone."""
        self.vacuum.online(False)
        self.vacuum.online(True)
        self.vacuum.push(DOCKED)

    async def sent(self, count: int = 1) -> None:
        await until(lambda: len(self.vacuum.commands) >= count, "a command")

    async def ask_and_hold(self, request: Request | Action) -> tuple[Any, Any]:
        """A request whose publish waits for the connection, and what frees it."""
        free = asyncio.Event()
        channel = self.vacuum.mqtt_channel
        publish = channel.publish.side_effect
        waiting = False

        async def wait_and_publish(message: Any) -> None:
            nonlocal waiting
            waiting = True
            await free.wait()
            await publish(message)

        channel.publish.side_effect = wait_and_publish
        task = self.ask(request)
        await until(lambda: waiting, "the publish")
        return task, free

    async def wait(self, seconds: float) -> None:
        await pass_time(self.hass, self.freezer, seconds)

    async def wait_out(self, task: asyncio.Task[WetDryResult]) -> int:
        """Let the time after a pause or a stop pass; how many seconds it took."""
        for seconds in range(10):
            if task.done():
                return seconds
            await self.wait(1)
        pytest.fail("the request does not end")

    async def poll(self) -> None:
        await within(
            self.home.coordinator(self.vacuum.duid).async_refresh(),
            lambda: "a poll of core",
        )

    def is_free(self) -> bool:
        """Whether nothing of a request is left."""
        send = self.manager._send_task
        return (
            not self.manager.control_lock.locked()
            and not self.manager._message_listeners
            and (send is None or send.done())
        )


type SetUpDock = Callable[..., Awaitable[Dock]]


@pytest.fixture
def set_up_dock(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> SetUpDock:
    async def start(
        model: str = MODEL,
        *,
        robot: SimulatedVacuum | None = None,
        values: Mapping[int, int] | None = None,
    ) -> Dock:
        vacuum = SimulatedWetDry(model)
        vacuum.expects_commands = True
        vacuum.status.update(values or {})  # type: ignore[arg-type]
        home = await set_up([vacuum], robot=robot)
        [manager] = async_get_wet_dry_managers(hass)
        dock = Dock(hass, freezer, home, vacuum, manager)
        await dock.poll()
        await until(
            lambda: manager.features.basic or WetDryDp.FEATURE_INFO in manager.values,
            "the answer to our query",
        )
        # Also the second half of the answer.
        await hass.async_block_till_done(wait_background_tasks=True)
        return dock

    return start


@pytest.fixture
async def dock(set_up_dock: SetUpDock) -> Dock:
    return await set_up_dock()


@pytest.mark.parametrize(
    ("before", "request_", "message", "phase"),
    [
        (
            DOCKED,
            Request("start_self_clean"),
            [(203, 1), (200, 1)],
            Phase.SELF_CLEANING,
        ),
        (
            SELF_CLEANING,
            Request("pause_self_clean"),
            [(200, 2)],
            Phase.SELF_CLEAN_PAUSED,
        ),
        # The vacuum tells its start alone.
        (PAUSED, Request("resume_self_clean"), [(200, 1)], Phase.SELF_CLEANING),
        (SELF_CLEANING, Request("stop_self_clean"), [(200, 0)], Phase.DOCKED),
        (PAUSED, Request("stop_self_clean"), [(200, 0)], Phase.DOCKED),
        (DOCKED, Request("start_drying"), [(204, 1), (200, 1)], Phase.DRYING),
        (DRYING, Request("stop_drying"), [(200, 0)], Phase.DOCKED),
        (DOCKED, temperature(4, 3), [(242, 4)], Phase.DOCKED),
        (
            DOCKED,
            Request("set_program", setting="intensity", value=2, seen=1),
            [(203, 2), (223, 2), (239, 0)],
            Phase.DOCKED,
        ),
        (
            DOCKED,
            Request("set_program", setting="drying", value=22, seen=5),
            [(225, 22)],
            Phase.DOCKED,
        ),
        (DOCKED, Request("reset_part", part="filter"), [(218, 1)], Phase.DOCKED),
        (DOCKED, Request("reset_part", part="brush"), [(219, 1)], Phase.DOCKED),
    ],
)
async def test_each_request_sends_one_message_and_is_confirmed(  # noqa: PLR0913, PLR0917 - the columns of the table
    dock: Dock,
    caplog: pytest.LogCaptureFixture,
    before: dict[int, int],
    request_: Request,
    message: list[tuple[int, int]],
    phase: Phase,
) -> None:
    dock.vacuum.push(before)
    task = dock.ask(request_)
    await dock.sent()
    if request_.action in {"pause_self_clean", "stop_self_clean"}:
        await until(lambda: dock.manager.phase is phase, "the new phase")
        await dock.wait_out(task)
    assert await dock.result(task) == OK
    [sent] = dock.vacuum.commands
    assert list(sent.items()) == message
    payload = wet_dry_payload(dock.manager, locked=False)
    assert payload["phase"] == phase
    if request_.setting is not None:
        shown = {
            "temperature": 4,
            "intensity": 2,
            "drying": {"kind": "quiet", "minutes": None},
        }
        assert payload["program"][request_.setting] == shown[request_.setting]
    assert dock.is_free()
    assert f"Wet-dry control {request_.action} of ...0001: ok" in caplog.messages


@pytest.mark.parametrize(
    ("model", "before", "request_", "message"),
    [
        (MODEL, {206: 3, 208: 2}, adjust("suction", 2, 3), [(206, 2), (208, 1)]),
        (MODEL, {206: 2, 208: 1}, adjust("suction", 3, 2), [(206, 3), (208, 2)]),
        (MODEL, {206: 3, 208: 2}, adjust("suction", 4, 3), [(206, 4), (208, 2)]),
        # The sponge mode has a pair of its own.
        (
            MODEL,
            {205: 3, 244: 3, 245: 2},
            adjust("suction", 2, 3, 3),
            [(244, 2), (245, 1)],
        ),
        (MODEL, {205: 3}, adjust("suction", 3, 2, 3), [(244, 3), (245, 2)]),
        (MODEL, {205: 3}, adjust("suction", 4, 2, 3), [(244, 4), (245, 2)]),
        (A251, {206: 2}, adjust("suction", 3, 2), [(206, 3)]),
        (A251, {205: 3}, adjust("suction", 3, 2, 3), [(244, 3)]),
        (MODEL, {}, adjust("water", 2, 3), [(207, 2)]),
        (MODEL, {207: 2}, adjust("water", 3, 2), [(207, 3)]),
        (A251, {}, adjust("water", 4, 3), [(207, 4)]),
        (A56, {212: 0}, change("self_clean_docked", 1, 0), [(212, 1)]),
        (MODEL, {}, change("auto_dry", 0, 1), [(213, 0)]),
        (MODEL, {}, change("solution", 3, 2), [(238, 3)]),
        (MODEL, {}, change("wheel_assist", 1, 2), [(241, 1)]),
        (A202, {}, change("dirt_light", 2, 1), [(240, 2)]),
        (A56, {222: 0}, change("start_unlocked", 1, 0), [(222, 1)]),
        (MODEL, {}, change("volume", 0, 50), [(221, 0)]),
        (MODEL, {}, change("volume", 100, 50), [(221, 100)]),
        (
            A56,
            {},
            change("screen_off", Period(on=True, start=1320, end=420), NIGHT),
            [(226, 1), (227, 1320), (228, 420)],
        ),
        (
            A56,
            {226: 1},
            change("screen_off", NIGHT, Period(on=True, start=1320, end=360)),
            [(226, 0), (227, 1320), (228, 360)],
        ),
    ],
)
async def test_each_change_sends_one_message_and_is_confirmed(  # noqa: PLR0913, PLR0917 - the columns of the table
    set_up_dock: SetUpDock,
    caplog: pytest.LogCaptureFixture,
    model: str,
    before: dict[int, int],
    request_: Request,
    message: list[tuple[int, int]],
) -> None:
    dock = await set_up_dock(model, values=before)
    assert request_.setting is not None
    assert dock.held(request_.setting) == request_.seen
    assert await dock.do(request_) == OK
    [sent] = dock.vacuum.commands
    assert list(sent.items()) == message
    assert dock.held(request_.setting) == request_.value
    if request_.action == "set_cleaning":
        mode = wet_dry_payload(dock.manager, locked=False)["mode"]
        assert mode[request_.setting] == request_.value
    assert dock.is_free()
    line = f"Wet-dry control {request_.action} {request_.setting} of ...0001: ok"
    assert line in caplog.messages


@pytest.mark.parametrize(
    ("request_", "name"),
    [
        ("start_drying", "start_drying"),
        (SUCTION, "set_cleaning suction"),
        (VOLUME, "set_setting volume"),
    ],
)
async def test_silence_is_a_timeout_and_nothing_goes_again(
    dock: Dock, caplog: pytest.LogCaptureFixture, request_: Request | Action, name: str
) -> None:
    dock.vacuum.answers = "silent"
    task = dock.ask(request_)
    await dock.sent()
    await dock.wait(9)
    assert not task.done()
    await dock.wait(1)
    assert await dock.result(task) == TIMEOUT
    assert dock.is_free()
    assert f"Wet-dry control {name} of ...0001: timeout" in caplog.messages
    line = f"Wet-dry control {name} of ...0001 given up: no answer"
    assert line in caplog.messages
    for _ in range(2):
        await dock.wait(300)
        await dock.poll()
    dock.vacuum.lose_cloud()
    dock.manager.look()
    dock.vacuum.find_cloud()
    await dock.poll()
    assert await dock.hass.config_entries.async_reload(dock.home.entry.entry_id)
    await dock.poll()
    await dock.hass.async_block_till_done(wait_background_tasks=True)
    assert len(dock.vacuum.commands) == 1


async def test_a_send_that_is_not_confirmed_still_waits_for_the_vacuum(
    dock: Dock,
) -> None:
    publish = dock.vacuum.mqtt_channel.publish.side_effect

    async def publish_and_fail(message: Any) -> None:
        await publish(message)
        raise RoborockException("made-up-text")

    dock.vacuum.mqtt_channel.publish.side_effect = publish_and_fail
    assert await dock.do("start_drying") == OK
    assert len(dock.vacuum.commands) == 1


async def test_a_late_confirmation_shows_as_the_state(dock: Dock) -> None:
    dock.vacuum.answers = "late"
    task = dock.ask("start_drying")
    await dock.sent()
    await dock.wait(10)
    assert await dock.result(task) == TIMEOUT
    await dock.wait(2)
    dock.vacuum.confirm()
    assert wet_dry_payload(dock.manager, locked=False)["phase"] == Phase.DRYING
    assert len(dock.vacuum.commands) == 1


async def test_a_late_echo_of_a_change_shows_as_the_state(dock: Dock) -> None:
    dock.vacuum.answers = "late"
    task = dock.ask(SUCTION)
    await dock.sent()
    await dock.wait(10)
    assert await dock.result(task) == TIMEOUT
    assert dock.held("suction") == 3
    await dock.wait(2)
    dock.vacuum.confirm()
    assert dock.held("suction") == 4
    assert len(dock.vacuum.commands) == 1


async def test_a_value_held_from_before_a_gap_is_sent_and_waits_for_its_echo(
    dock: Dock,
) -> None:
    """Nobody knows whether it was changed in the gap."""
    dock.vacuum.online(False)
    dock.vacuum.online(True)
    dock.vacuum.push(DOCKED)
    dock.vacuum.answers = "late"
    task = dock.ask(temperature(3, 3))
    await dock.sent()
    # The value as asked is held, but this message does not tell it.
    dock.vacuum.push({201: 3, 209: 90})
    await dock.wait(5)
    assert not task.done()
    dock.vacuum.confirm()
    assert await dock.result(task) == OK
    assert dock.vacuum.commands == [{242: 3}]


async def test_another_value_does_not_confirm(dock: Dock) -> None:
    dock.vacuum.answers = "silent"
    task = dock.ask(temperature(4, 3))
    await dock.sent()
    dock.vacuum.push({242: 3})
    await dock.wait(10)
    assert await dock.result(task) == TIMEOUT


async def test_a_value_that_is_set_already_is_not_sent(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    assert await dock.do(temperature(3, 3)) == OK
    intensity = Request("set_program", setting="intensity", value=1, seen=1)
    assert await dock.do(intensity) == OK
    assert dock.vacuum.commands == []
    line = "Wet-dry control set_program of ...0001 is so already, nothing sent"
    assert caplog.messages.count(line) == 2


async def test_a_setting_that_is_so_already_is_not_sent(
    set_up_dock: SetUpDock, caplog: pytest.LogCaptureFixture
) -> None:
    dock = await set_up_dock(A56)
    assert await dock.do(change("screen_off", NIGHT, NIGHT)) == OK
    assert await dock.do(change("volume", 50, 50)) == OK
    assert dock.vacuum.commands == []
    line = "Wet-dry control set_setting volume of ...0001 is so already, nothing sent"
    assert line in caplog.messages
    dock.gap()
    assert await dock.do(change("volume", 50, 50)) == OK
    assert dock.vacuum.commands == [{221: 50}]


async def test_both_values_of_a_suction_have_to_be_told_to_leave_it(
    dock: Dock,
) -> None:
    same = adjust("suction", 3, 3)
    assert await dock.do(same) == OK
    assert dock.vacuum.commands == []
    dock.gap()
    dock.vacuum.push({205: 1, 206: 3})
    assert await dock.do(same) == OK
    assert dock.vacuum.commands == [{206: 3, 208: 2}]


async def test_a_vacuum_that_tells_only_what_changed_confirms(dock: Dock) -> None:
    dock.vacuum.tells = "changed"
    told: list[set[int]] = []
    dock.manager.add_message_listener(lambda values: told.append(set(values or ())))
    # The second value stays.
    assert await dock.do(adjust("suction", 4, 3)) == OK
    assert await dock.do(adjust("suction", 2, 4)) == OK
    assert await dock.do(adjust("suction", 3, 2)) == OK
    assert told == [{206}, {206, 208}, {206, 208}]
    assert len(dock.vacuum.commands) == 3


async def test_the_screen_switched_on_with_the_same_hours_tells_the_switch(
    set_up_dock: SetUpDock,
) -> None:
    dock = await set_up_dock(A56)
    dock.vacuum.tells = "changed"
    told: list[set[int]] = []
    dock.manager.add_message_listener(lambda values: told.append(set(values or ())))
    assert await dock.do(SCREEN_ON) == OK
    assert told == [{226}]


async def test_a_half_not_told_since_a_gap_leaves_the_suction_in_doubt(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    """A known limit: the vacuum did it, but not all of it is proven."""
    dock.gap()
    dock.vacuum.push({205: 1, 206: 3})
    dock.vacuum.tells = "changed"
    task = dock.ask(SUCTION)
    await dock.sent()
    await dock.wait(10)
    assert await dock.result(task) == TIMEOUT
    assert dock.vacuum.status[206] == 4
    line = "Query of wet-dry vacuum ...0001 due: a change that was not confirmed"
    assert caplog.messages.count(line) == 1


async def test_half_an_echo_is_no_confirmation(set_up_dock: SetUpDock) -> None:
    dock = await set_up_dock(values={206: 2, 208: 1})
    dock.vacuum.refuse(208)
    for sent, seen in enumerate((2, None), start=1):
        task = dock.ask(adjust("suction", 3, seen))
        await dock.sent(sent)
        await dock.wait(9)
        assert not task.done()
        await dock.wait(1)
        assert await dock.result(task) == TIMEOUT
        # Neither the old one nor the new one.
        assert dock.held("suction") is None
    dock.vacuum.accept(208)
    assert await dock.do(adjust("suction", 3, None)) == OK
    assert dock.held("suction") == 3
    assert dock.vacuum.commands == [{206: 3, 208: 2}] * 3


async def test_two_halves_in_two_messages_confirm(set_up_dock: SetUpDock) -> None:
    dock = await set_up_dock(values={206: 2, 208: 1})
    dock.vacuum.answers = "silent"
    task = dock.ask(adjust("suction", 3, 2))
    await dock.sent()
    dock.vacuum.push({206: 3})
    await dock.wait(2)
    assert not task.done()
    dock.vacuum.push({208: 2})
    assert await dock.result(task) == OK


@pytest.mark.parametrize("by_query", [False, True])
async def test_hours_that_were_not_confirmed_are_not_written_over(
    set_up_dock: SetUpDock, by_query: bool
) -> None:
    dock = await set_up_dock(A56)
    dock.vacuum.refuse(228)
    later = change("screen_off", Period(on=True, start=1320, end=420), NIGHT)
    task = dock.ask(later)
    await dock.sent()
    await dock.wait(10)
    assert await dock.result(task) == TIMEOUT
    assert await dock.do(later) == NOT_KNOWN
    assert len(dock.vacuum.commands) == 1
    if by_query:
        await dock.wait(600)
        await dock.tell({209: 90})
        assert len(dock.vacuum.our_queries) == 2
    else:
        await dock.tell({226: 1, 227: 1320, 228: 360})
    seen = Period(on=True, start=1320, end=360)
    earlier = change("screen_off", Period(on=True, start=1300, end=360), seen)
    assert await dock.do(earlier) == OK
    assert dock.vacuum.commands[1:] == [{226: 1, 227: 1300, 228: 360}]


async def test_hours_from_before_a_gap_are_not_written(set_up_dock: SetUpDock) -> None:
    dock = await set_up_dock(A56)
    dock.vacuum.lose_cloud()
    dock.manager.look()
    dock.vacuum.find_cloud()
    await dock.tell(DOCKED)
    assert await dock.do(SCREEN_ON) == NOT_KNOWN
    await dock.wait(600)
    await dock.tell({209: 90})  # the query goes, and is answered
    assert dock.vacuum.commands == []
    assert await dock.do(SCREEN_ON) == OK
    dock.gap()
    off = change("screen_off", NIGHT, Period(on=True, start=1320, end=360))
    assert await dock.do(off) == NOT_KNOWN
    dock.vacuum.push({226: 1, 227: 1320})
    assert await dock.do(off) == NOT_KNOWN
    assert len(dock.vacuum.commands) == 1
    dock.vacuum.push({228: 360})
    assert await dock.do(off) == OK


def _offline(dock: Dock) -> None:
    dock.gap()


def _cloud_lost(dock: Dock) -> None:
    dock.vacuum.lose_cloud()
    dock.manager.look()
    dock.vacuum.find_cloud()
    dock.vacuum.push(DOCKED)


@pytest.mark.parametrize("gap", [_offline, _cloud_lost])
async def test_a_mode_changed_in_a_gap_gets_nothing(
    dock: Dock, gap: Callable[[Dock], None]
) -> None:
    dock.vacuum.status[205] = 2
    gap(dock)
    assert dock.manager.numbers[WetDryDp.CLEAN_MODE] == 1
    assert await dock.do(SUCTION) == NOT_KNOWN
    assert await dock.do(adjust("water", 4, 3)) == NOT_KNOWN
    await dock.wait(600)
    await dock.tell({209: 90})
    assert dock.manager.numbers[WetDryDp.CLEAN_MODE] == 2
    assert await dock.do(SUCTION) == OTHER_SETTINGS
    assert dock.vacuum.commands == []


@pytest.mark.parametrize("gap", [_offline, _cloud_lost])
@pytest.mark.parametrize(
    ("model", "request_"),
    [(MODEL, SUCTION), (MODEL, adjust("water", 4, 3)), (A56, SCREEN_ON)],
)
async def test_a_refusal_for_what_is_not_told_asks_at_once(
    set_up_dock: SetUpDock,
    caplog: pytest.LogCaptureFixture,
    model: str,
    request_: Request,
    gap: Callable[[Dock], None],
) -> None:
    dock = await set_up_dock(model)
    # The query of a lost connection waits for its ten minutes.
    gap(dock)
    await dock.wait(600)
    assert len(dock.vacuum.our_queries) == 1
    assert await dock.do(request_) == NOT_KNOWN
    # No message of the vacuum but the answer.
    await dock.hass.async_block_till_done(wait_background_tasks=True)
    assert len(dock.vacuum.our_queries) == 2
    # What was refused is not sent for it.
    assert dock.vacuum.commands == []
    due = "Query of wet-dry vacuum ...0001 due: a change needs what was not told"
    assert caplog.messages.count(due) == int(gap is _offline)
    assert await dock.do(request_) == OK
    assert len(dock.vacuum.commands) == 1
    assert len(dock.vacuum.our_queries) == 2


async def test_refusals_at_once_ask_once(dock: Dock) -> None:
    dock.gap()
    await dock.wait(600)
    dock.vacuum.silent = True
    for _ in range(3):
        assert await dock.do(SUCTION) == NOT_KNOWN
        await dock.wait(100)
    assert len(dock.vacuum.our_queries) == 2


async def test_a_refusal_soon_after_a_query_asks_later(dock: Dock) -> None:
    dock.gap()
    await dock.wait(300)
    assert await dock.do(SUCTION) == NOT_KNOWN
    await dock.tell({209: 90})
    assert len(dock.vacuum.our_queries) == 1
    # No timer: a message brings it.
    await dock.wait(300)
    assert len(dock.vacuum.our_queries) == 1
    await dock.tell({209: 90})
    assert len(dock.vacuum.our_queries) == 2
    assert await dock.do(SUCTION) == OK


async def test_other_refusals_ask_nothing(dock: Dock) -> None:
    dock.gap()
    dock.vacuum.push({209: 5})
    await dock.wait(600)
    for request in (
        "start_self_clean",
        "stop_drying",
        temperature(4, 1),
        temperature(9, 3),
        Request("reset_part"),
        change("start_unlocked", 1, 0),
        change("volume", 37, 9),
    ):
        assert (await dock.do(request)).code == "refused"
    dock.vacuum.online(False)
    assert await dock.do(SUCTION) == CHANGED
    dock.vacuum.lose_cloud()
    assert await dock.do(SUCTION) == UNAVAILABLE
    await dock.hass.async_block_till_done(wait_background_tasks=True)
    assert len(dock.vacuum.our_queries) == 1
    assert dock.vacuum.commands == []


async def test_the_mode_that_the_user_did_not_see_gets_nothing(dock: Dock) -> None:
    """It was changed on the handle after the card was drawn."""
    dock.vacuum.push({205: 2})
    assert await dock.do(SUCTION) == OTHER_SETTINGS
    assert await dock.do(adjust("water", 4, 3)) == OTHER_SETTINGS
    assert dock.vacuum.commands == []


@pytest.mark.parametrize(
    "told",
    [
        {205: 2},
        {205: 3},
        # The other mode comes with the very suction that was asked for this one.
        {205: 2, 206: 4, 207: 4, 208: 2},
    ],
)
async def test_a_message_that_waits_does_not_go_once_the_mode_changed(
    dock: Dock, caplog: pytest.LogCaptureFixture, told: dict[int, int]
) -> None:
    task, free = await dock.ask_and_hold(SUCTION)
    # The same mode again.
    dock.vacuum.push({205: 1, 209: 90})
    await dock.wait(1)
    assert not task.done()
    # The connection was just freed as the message came, in the same turn of the loop.
    free.set()
    dock.vacuum.push(told)
    assert await dock.result(task) == TIMEOUT
    line = (
        "Wet-dry control set_cleaning suction of ...0001 given up: "
        "another cleaning mode is on"
    )
    assert caplog.messages.count(line) == 1
    assert dock.is_free()
    await dock.wait(1)
    assert dock.vacuum.commands == []


async def test_the_mode_told_anew_cancels_nothing(dock: Dock) -> None:
    task, free = await dock.ask_and_hold(SUCTION)
    dock.vacuum.push({205: 1})
    free.set()
    assert await dock.result(task) == OK
    assert len(dock.vacuum.commands) == 1


async def test_a_mode_that_changes_after_the_send_leaves_the_wait(dock: Dock) -> None:
    dock.vacuum.answers = "silent"
    task = dock.ask(SUCTION)
    await dock.sent()
    dock.vacuum.push({205: 2})
    await dock.wait(5)
    assert not task.done()
    dock.vacuum.push({206: 4})
    assert await dock.result(task) == OK


async def test_a_setting_that_waits_goes_whatever_the_vacuum_does(dock: Dock) -> None:
    task, free = await dock.ask_and_hold(VOLUME)
    dock.vacuum.push({205: 2})
    dock.vacuum.push(CLEANING)
    free.set()
    assert await dock.result(task) == OK
    assert dock.vacuum.commands == [{221: 37}]


@pytest.mark.parametrize("request_", [SUCTION, VOLUME])
async def test_a_change_needs_a_state_of_now(dock: Dock, request_: Request) -> None:
    dock.vacuum.push(CLEANING)
    dock.vacuum.push({200: 0, 201: 2})
    dock.vacuum.online(False)  # asleep in a pause
    assert await dock.do(request_) == CHANGED
    dock.vacuum.online(True)
    assert await dock.do(request_) == CHANGED
    dock.vacuum.push(DOCKED)
    dock.vacuum.lose_cloud()
    assert await dock.do(request_) == UNAVAILABLE
    assert dock.vacuum.commands == []


async def test_a_slider_and_a_switch_at_once_send_one_message(dock: Dock) -> None:
    slider, switch = dock.ask(VOLUME), dock.ask(change("auto_dry", 0, 1))
    assert await dock.result(switch) == WetDryResult("busy")
    assert await dock.result(slider) == OK
    assert dock.vacuum.commands == [{221: 37}]
    assert dock.held("auto_dry") == 1


@pytest.mark.parametrize("confirmed", [False, True])
async def test_auto_drying_raises_the_battery_that_a_self_clean_needs(
    set_up_dock: SetUpDock, confirmed: bool
) -> None:
    dock = await set_up_dock("roborock.wdv.a319", values={213: 0, 209: 20})

    def block() -> tuple[str | None, int | None]:
        offered = wet_dry_payload(dock.manager, locked=False)["controls"]["buttons"]
        [button] = [b for b in offered if b["action"] == "start_self_clean"]
        return button["blocked"], button["needs"]

    assert block() == (None, None)
    if not confirmed:
        dock.vacuum.refuse(213)
    task = dock.ask(change("auto_dry", 1, 0))
    await dock.sent()
    if confirmed:
        assert await dock.result(task) == OK
        assert block() == ("battery", 25)
        return
    await dock.wait(10)
    assert await dock.result(task) == TIMEOUT
    # A known limit: it goes by the value that is held.
    assert block() == (None, None)


async def test_the_log_names_the_setting_and_no_value(
    set_up_dock: SetUpDock, caplog: pytest.LogCaptureFixture
) -> None:
    dock = await set_up_dock(A56)
    assert await dock.do(VOLUME) == OK
    hours = Period(on=True, start=1313, end=427)
    assert await dock.do(change("screen_off", hours, NIGHT)) == OK
    assert await dock.do(change("wheel_assist", 1, 2)) == WetDryResult(
        "refused", "not_offered"
    )
    ours = [
        record.getMessage()
        for record in caplog.records
        if record.name.startswith("custom_components.roborock_dashboard")
    ]
    for line in (
        "Wet-dry control set_setting volume of ...0001: ok",
        "Wet-dry control set_setting screen_off of ...0001: ok",
        "Wet-dry control set_setting wheel_assist of ...0001: refused (not_offered)",
    ):
        assert line in ours
    assert not [line for line in ours if re.search(r"\b(37|1313|427)\b", line)]


@pytest.mark.parametrize("cancelled", [False, True])
async def test_a_change_in_doubt_makes_the_value_before_it_doubtful(
    dock: Dock, caplog: pytest.LogCaptureFixture, cancelled: bool
) -> None:
    """The vacuum may have taken it, and only its echo was lost."""
    dock.vacuum.answers = "silent"
    task = dock.ask(temperature(4, 3))
    await dock.sent()
    if cancelled:
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await dock.result(task)
    else:
        await dock.wait(10)
        assert await dock.result(task) == TIMEOUT
    line = "Query of wet-dry vacuum ...0001 due: a change that was not confirmed"
    assert caplog.messages.count(line) == 1
    dock.vacuum.answers = "obey"
    assert await dock.do(temperature(3, 3)) == OK
    assert dock.vacuum.commands == [{242: 4}, {242: 3}]
    # Its echo tells the value again.
    assert await dock.do(temperature(3, 3)) == OK
    assert len(dock.vacuum.commands) == 2


async def test_a_late_level_of_another_request_confirms_no_intensity(
    dock: Dock,
) -> None:
    def intensity(value: int) -> Request:
        return Request("set_program", setting="intensity", value=value, seen=1)

    dock.vacuum.answers = "silent"
    task = dock.ask(intensity(2))
    await dock.sent()
    await dock.wait(10)
    assert await dock.result(task) == TIMEOUT
    # Back to the one that is still held.
    task = dock.ask(intensity(1))
    await dock.sent(2)
    dock.vacuum.push({203: 2})
    await dock.wait(5)
    assert not task.done()
    dock.vacuum.push({203: 1, 223: 1})
    assert await dock.result(task) == OK


async def test_a_confirmed_change_tells_also_what_its_echo_left_out(
    dock: Dock,
) -> None:
    dock.vacuum.refuse(239)  # unchanged, so it does not repeat it
    change = Request("set_program", setting="intensity", value=2, seen=1)
    assert await dock.do(change) == OK
    again = Request("set_program", setting="intensity", value=2, seen=2)
    assert await dock.do(again) == OK
    assert dock.vacuum.commands == [{203: 2, 223: 2, 239: 0}]
    # Not past a gap.
    dock.vacuum.online(False)
    dock.vacuum.online(True)
    dock.vacuum.push(DOCKED)
    assert await dock.do(again) == OK
    assert len(dock.vacuum.commands) == 2


async def test_a_confirmed_change_leaves_no_query_due(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    assert await dock.do(temperature(4, 3)) == OK
    assert "a change that was not confirmed" not in caplog.text


async def test_two_at_once_send_one_message(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    dock.vacuum.push(SELF_CLEANING)
    first, second = dock.ask("stop_self_clean"), dock.ask("stop_self_clean")
    assert await dock.result(second) == WetDryResult("busy")
    await until(lambda: dock.manager.phase is Phase.DOCKED, "the end of the self-clean")
    # The dock still collects the dirty water.
    assert await dock.do("start_drying") == WetDryResult("busy")
    assert dock.vacuum.commands == [{200: 0}]
    assert await dock.wait_out(first) >= 3
    assert await dock.result(first) == OK
    assert await dock.do("start_drying") == OK
    assert len(dock.vacuum.commands) == 2
    assert "Wet-dry control start_drying of ...0001: busy" in caplog.messages


async def _go_offline(dock: Dock) -> None:
    dock.vacuum.online(False)


async def _lose_the_cloud(dock: Dock) -> None:
    dock.vacuum.lose_cloud()
    dock.manager.look()


async def _unload(dock: Dock) -> None:
    assert await dock.hass.config_entries.async_unload(dock.home.entry.entry_id)


async def _stop(dock: Dock) -> None:
    await dock.manager.async_stop()


@pytest.mark.parametrize("held", [False, True])
@pytest.mark.parametrize("cut", [_go_offline, _lose_the_cloud, _unload, _stop])
async def test_what_cuts_a_waiting_request_off_ends_it_at_once(
    dock: Dock, cut: Callable[[Dock], Awaitable[None]], held: bool
) -> None:
    dock.vacuum.push(DRYING)
    dock.vacuum.answers = "silent"
    free = asyncio.Event()
    if held:
        task, free = await dock.ask_and_hold("stop_drying")
    else:
        task = dock.ask("stop_drying")
        await dock.sent()
    # The clock stands still, so nothing but this ends it.
    await cut(dock)
    if cut in {_unload, _stop}:
        assert dock.manager._send_task is not None
        assert dock.manager._send_task.done()
    # The connection is free before the request had its turn.
    dock.vacuum.find_cloud()
    free.set()
    assert await dock.result(task) == TIMEOUT
    assert dock.is_free()
    await dock.wait(1)
    assert dock.vacuum.commands == ([] if held else [{200: 0}])


async def test_a_reload_in_the_time_after_a_stop_does_not_wait_for_it(
    dock: Dock,
) -> None:
    dock.vacuum.push(SELF_CLEANING)
    task = dock.ask("stop_self_clean")
    await until(lambda: dock.manager.phase is Phase.DOCKED, "the end of the self-clean")
    # A gap does not end that time.
    dock.vacuum.online(False)
    await dock.wait(1)
    assert not task.done()
    assert await dock.hass.config_entries.async_reload(dock.home.entry.entry_id)
    assert await dock.result(task) == OK
    assert dock.is_free()


async def test_a_state_that_is_not_of_now_sends_nothing(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    dock.vacuum.push(DRYING)
    dock.vacuum.online(False)
    assert await dock.do("stop_drying") == CHANGED
    dock.vacuum.online(True)
    assert await dock.do("stop_drying") == CHANGED
    dock.vacuum.push(DRYING)
    dock.vacuum.lose_cloud()
    assert await dock.do("stop_drying") == UNAVAILABLE
    # The request itself noted the loss, also when nobody else saw it.
    dock.vacuum.find_cloud()
    assert await dock.do("stop_drying") == CHANGED
    dock.vacuum.push(DRYING)
    await dock.manager.async_stop()
    assert await dock.do("stop_drying") == UNAVAILABLE
    assert dock.vacuum.commands == []
    line = "Wet-dry control stop_drying of ...0001: refused (state_changed)"
    assert caplog.messages.count(line) == 3
    line = "Wet-dry control stop_drying of ...0001: unavailable"
    assert caplog.messages.count(line) == 2


@pytest.mark.parametrize(("action", "before"), STOPS)
async def test_a_stop_needs_a_status_that_is_not_old(
    dock: Dock,
    caplog: pytest.LogCaptureFixture,
    action: Action,
    before: dict[int, int],
) -> None:
    dock.vacuum.push(before)
    # The connection drops and is back; nobody saw it, and no status came since.
    dock.vacuum.lose_cloud()
    dock.vacuum.find_cloud()
    dock.freezer.tick(151)
    # A message without a status does not help.
    dock.vacuum.push({209: 90})
    assert await dock.do(action) == UNAVAILABLE
    assert dock.vacuum.commands == []
    line = f"Wet-dry control {action} of ...0001 not sent: the last status is too old"
    assert line in caplog.messages
    dock.vacuum.push({201: before[201]})
    dock.freezer.tick(149)
    task = dock.ask(action)
    await dock.sent()
    await dock.wait_out(task)
    assert await dock.result(task) == OK
    assert dock.vacuum.commands == [{200: 0}]


async def test_a_pause_goes_with_an_older_status(dock: Dock) -> None:
    dock.vacuum.push(SELF_CLEANING)
    dock.freezer.tick(151)
    task = dock.ask("pause_self_clean")
    await dock.wait_out(task)
    assert await dock.result(task) == OK


@pytest.mark.parametrize(("action", "before"), STOPS)
async def test_a_vacuum_that_cleans_by_now_is_not_stopped(
    dock: Dock, action: Action, before: dict[int, int]
) -> None:
    """The card was drawn, and tapped, before the vacuum was lifted."""
    dock.vacuum.push(before)
    dock.vacuum.push(CLEANING)
    assert await dock.do(action) == CHANGED
    assert dock.vacuum.commands == []


@pytest.mark.parametrize(
    ("action", "before", "told", "code"),
    [
        # It is over all the same; what matters is that nothing goes out.
        ("stop_self_clean", SELF_CLEANING, CLEANING, "ok"),
        ("stop_drying", DRYING, CLEANING, "ok"),
        ("stop_drying", DRYING, {201: 99}, "timeout"),
        ("start_drying", DOCKED, CLEANING, "timeout"),
        ("start_self_clean", DOCKED, {201: 2}, "timeout"),
        ("start_self_clean", DOCKED, SELF_CLEANING, "ok"),
        # There it would end the self-clean.
        (temperature(4, 3), DOCKED, SELF_CLEANING, "timeout"),
        (SUCTION, DOCKED, CLEANING, "timeout"),
        # Goes in every state that we know.
        (VOLUME, DOCKED, {201: 99}, "timeout"),
    ],
)
async def test_a_message_that_waits_does_not_go_once_the_phase_changed(  # noqa: PLR0913, PLR0917 - the columns of the table
    dock: Dock,
    caplog: pytest.LogCaptureFixture,
    action: Action | Request,
    before: dict[int, int],
    told: dict[int, int],
    code: str,
) -> None:
    dock.vacuum.push(before)
    task, free = await dock.ask_and_hold(action)
    # One that changes nothing.
    dock.vacuum.push({209: 90, 201: before[201]})
    await asyncio.sleep(0)
    assert not task.done()
    # The connection was just freed as the message came, in the same turn of the loop.
    free.set()
    dock.vacuum.push(told)
    if action == "stop_self_clean":
        await dock.wait_out(task)
    assert (await dock.result(task)).code == code
    # Also when it is over as asked: nothing else tells that nothing went out.
    line = "of ...0001 given up: the vacuum does something else"
    assert caplog.text.count(line) == 1
    assert dock.is_free()
    await dock.wait(1)
    assert dock.vacuum.commands == []


async def test_a_publish_that_hangs_is_given_up_after_the_time(dock: Dock) -> None:
    task, free = await dock.ask_and_hold("start_drying")
    await dock.wait(10)
    assert await dock.result(task) == TIMEOUT
    free.set()
    await dock.wait(1)
    assert dock.vacuum.commands == []
    assert dock.is_free()


async def test_a_phase_that_we_do_not_know_does_not_confirm_a_stop(dock: Dock) -> None:
    dock.vacuum.push(DRYING)
    dock.vacuum.answers = "late"
    task = dock.ask("stop_drying")
    await dock.sent()
    dock.vacuum.push({201: 99})
    dock.vacuum.push({200: 0})
    await dock.wait(5)
    assert not task.done()
    dock.vacuum.confirm()
    assert await dock.result(task) == OK


async def test_what_came_first_counts(dock: Dock) -> None:
    """A gap or another state right behind the confirmation takes nothing back."""
    dock.vacuum.push(DRYING)
    dock.vacuum.answers = "silent"
    task = dock.ask("stop_drying")
    await dock.sent()
    dock.vacuum.push(DOCKED)
    dock.vacuum.push(DRYING)
    dock.vacuum.online(False)
    assert await dock.result(task) == OK
    # And the other way round.
    dock.vacuum.online(True)
    dock.vacuum.push(DRYING)
    task = dock.ask("stop_drying")
    await dock.sent(2)
    dock.vacuum.online(False)
    dock.vacuum.push(DOCKED)
    assert await dock.result(task) == TIMEOUT


async def test_a_reset_is_shown_at_once_and_goes_again(
    set_up_dock: SetUpDock,
) -> None:
    dock = await set_up_dock(values={214: 3000, 215: 1200})

    def left() -> dict[str, tuple[int, int]]:
        parts = wet_dry_payload(dock.manager, locked=False)["parts"]
        return {part["key"]: (part["left_hours"], part["percent"]) for part in parts}

    assert left() == {"filter": (50, 50), "brush": (80, 80)}
    told: list[tuple[int, int]] = []
    dock.manager.add_listener(lambda: told.append(left()["filter"]))
    reset = Request("reset_part", part="filter")
    assert await dock.do(reset) == OK
    assert left() == {"filter": (100, 100), "brush": (80, 80)}
    assert told[-1] == (100, 100)
    # The echo of the first one is no answer to the second.
    dock.vacuum.answers = "late"
    task = dock.ask(reset)
    await dock.sent(2)
    dock.vacuum.push({201: 3})
    await dock.wait(5)
    assert not task.done()
    dock.vacuum.confirm()
    assert await dock.result(task) == OK
    assert dock.vacuum.commands == [{218: 1}] * 2
    # What the vacuum tells later wins, also right behind the echo.
    dock.vacuum.push({214: 60})
    assert left()["filter"] == (99, 99)
    dock.vacuum.answers = "silent"
    task = dock.ask(reset)
    await dock.sent(3)
    dock.vacuum.push({218: 1})
    dock.vacuum.push({214: 120})
    assert await dock.result(task) == OK
    assert left()["filter"] == (98, 98)


@pytest.mark.parametrize("change_", [temperature(4, 3), SUCTION, VOLUME])
async def test_an_unconfirmed_change_makes_the_query_due(
    dock: Dock, caplog: pytest.LogCaptureFixture, change_: Request
) -> None:
    async def tell(asked: int) -> None:
        dock.vacuum.push({209: 90})
        await dock.hass.async_block_till_done(wait_background_tasks=True)
        assert len(dock.vacuum.our_queries) == asked

    dock.vacuum.silent = True
    others: list[Request | Action] = [
        "start_drying",
        Request("reset_part", part="filter"),
    ]
    for sent, other in enumerate(others, start=1):
        task = dock.ask(other)
        await dock.sent(sent)
        await dock.wait(10)
        assert await dock.result(task) == TIMEOUT
    await dock.wait(600)
    # Not after these: a state comes by itself, and nothing of a reset is asked for.
    await tell(1)
    for sent in (3, 4):
        task = dock.ask(change_)
        await dock.sent(sent)
        await dock.wait(10)
        assert await dock.result(task) == TIMEOUT
        # At the next message, but at most every ten minutes.
        await tell(2)
    line = "Query of wet-dry vacuum ...0001 due: a change that was not confirmed"
    assert caplog.messages.count(line) == 2
    for asked in (3, 4, 5, 5, 5):
        await dock.wait(600)
        await tell(asked)
    assert len(dock.vacuum.commands) == 4


async def test_a_program_change_cut_off_by_a_stop_asks_nothing(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    dock.vacuum.answers = "silent"
    task = dock.ask(temperature(4, 3))
    await dock.sent()
    await dock.manager.async_stop()
    assert await dock.result(task) == TIMEOUT
    assert "a change that was not confirmed" not in caplog.text


@pytest.mark.parametrize("confirmed", [False, True])
async def test_a_cancelled_request_leaves_nothing(dock: Dock, confirmed: bool) -> None:
    dock.vacuum.push(SELF_CLEANING)
    task, free = await dock.ask_and_hold("stop_self_clean")
    if confirmed:
        free.set()
        await until(lambda: dock.manager.phase is Phase.DOCKED, "the stop")
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await dock.result(task)
    assert dock.is_free()
    free.set()
    await dock.wait(1)
    assert len(dock.vacuum.commands) == int(confirmed)


async def test_a_low_battery_says_what_it_needs(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    dock.vacuum.push({209: 9})
    result = await dock.do("start_drying")
    assert result.payload() == {"code": "refused", "reason": "battery", "needs": 10}
    assert dock.vacuum.commands == []
    line = "Wet-dry control start_drying of ...0001: refused (battery)"
    assert line in caplog.messages


async def test_a_basic_model_gets_nothing(set_up_dock: SetUpDock) -> None:
    dock = await set_up_dock("roborock.wetdryvac.a999")
    for action, before in STOPS:
        dock.vacuum.push(before)
        result = await dock.do(action)
        assert result.payload() == {"code": "refused", "reason": "not_offered"}
    assert dock.vacuum.commands == []


async def test_the_robot_beside_it_notices_nothing(set_up_dock: SetUpDock) -> None:
    robot = SimulatedVacuum()
    dock = await set_up_dock(robot=robot)
    [ours] = async_get_managers(dock.hass)
    dock.vacuum.answers = "silent"
    live, sent = ours.live, len(robot.sent)
    # As many as would restart the connection, if they counted as timeouts.
    for count in (1, 2, 3):
        task = dock.ask("start_drying")
        await dock.sent(count)
        await dock.wait(10)
        assert await dock.result(task) == TIMEOUT
    assert len(robot.sent) == sent
    assert ours.live is live
    dock.vacuum.mqtt_channel.restart.assert_not_awaited()


def test_an_answer_without_a_reason_has_only_its_code() -> None:
    assert OK.payload() == {"code": "ok"}
