"""A user's request to the dock of a wet-dry vacuum, on the simulated one.

The vacuum obeys in any state, so every refusal is shown by what was not sent.
"""

from __future__ import annotations

import asyncio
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
    Request,
)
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


async def test_silence_is_a_timeout_and_nothing_goes_again(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    dock.vacuum.answers = "silent"
    task = dock.ask("start_drying")
    await dock.sent()
    await dock.wait(9)
    assert not task.done()
    await dock.wait(1)
    assert await dock.result(task) == TIMEOUT
    assert dock.is_free()
    assert "Wet-dry control start_drying of ...0001: timeout" in caplog.messages
    line = "Wet-dry control start_drying of ...0001 given up: no answer"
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
    line = (
        "Query of wet-dry vacuum ...0001 due: a program change that was not confirmed"
    )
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
    assert "a program change that was not confirmed" not in caplog.text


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


async def test_an_unconfirmed_program_change_makes_the_query_due(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    async def tell(asked: int) -> None:
        dock.vacuum.push({209: 90})
        await dock.hass.async_block_till_done(wait_background_tasks=True)
        assert len(dock.vacuum.our_queries) == asked

    dock.vacuum.silent = True
    task = dock.ask("start_drying")
    await dock.sent()
    await dock.wait(10)
    assert await dock.result(task) == TIMEOUT
    await dock.wait(600)
    # Not after a start: its state comes by itself.
    await tell(1)
    for sent in (2, 3):
        task = dock.ask(temperature(4, 3))
        await dock.sent(sent)
        await dock.wait(10)
        assert await dock.result(task) == TIMEOUT
        # At the next message, but at most every ten minutes.
        await tell(2)
    line = (
        "Query of wet-dry vacuum ...0001 due: a program change that was not confirmed"
    )
    assert caplog.messages.count(line) == 2
    for asked in (3, 4, 5, 5, 5):
        await dock.wait(600)
        await tell(asked)
    assert len(dock.vacuum.commands) == 3


async def test_a_program_change_cut_off_by_a_stop_asks_nothing(
    dock: Dock, caplog: pytest.LogCaptureFixture
) -> None:
    dock.vacuum.answers = "silent"
    task = dock.ask(temperature(4, 3))
    await dock.sent()
    await dock.manager.async_stop()
    assert await dock.result(task) == TIMEOUT
    assert "a program change that was not confirmed" not in caplog.text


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
