"""A user's request to a wet-dry vacuum or its dock: judged, sent once, confirmed.

``parsing/wet_dry_commands.py`` says what may go and when, ``WetDryManager`` what the
vacuum does now, and ``WetDrySource`` publishes. This holds one request at a time per
vacuum: another one is told ``busy`` at once and never waits. Nothing is ever sent
again, whatever comes back, and nothing is sent without a request.

A stop is the same message for the dock and for a clean of the floor, so it must never
reach a vacuum that was lifted meanwhile. It goes only by a phase of now and a status
that is not old, both judged in the turn of the loop in which the send begins, and a
message that still waits for the connection is cancelled by the very message that tells
of another phase. So is a suction or a water by one that tells of another cleaning mode,
which the user did not see.

Only what the vacuum tells after the send confirms a request, never that it went out.
Without that it is ``timeout``: the vacuum may have done it all the same.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final, Literal

from homeassistant.core import callback

from .const import (
    WET_DRY_ANSWER_SECONDS,
    WET_DRY_SETTLE_SECONDS,
    WET_DRY_STOP_STATUS_SECONDS,
)
from .parsing.wet_dry import WetDryDp
from .parsing.wet_dry_commands import (
    Action,
    Command,
    CommandRefused,
    Refusal,
    Request,
    build,
    confirmed,
)
from .util import short_id
from .wet_dry_manager import PART_USE, WetDryManager

_LOGGER = logging.getLogger(__name__)

type WetDryCode = Literal["ok", "refused", "busy", "timeout", "unavailable"]
type WetDryReason = Refusal | Literal["admins_only"]

# The actions that change what the vacuum keeps: one that is so already is not sent, and
# after one that was not confirmed the vacuum is asked for what it kept.
_CHANGES: Final[frozenset[Action]] = frozenset(
    {"set_program", "set_cleaning", "set_setting"}
)
# Those that the log names with their setting.
_WITH_SETTING: Final[frozenset[Action]] = frozenset({"set_cleaning", "set_setting"})


@dataclass(frozen=True)
class WetDryResult:
    """The answer to a request."""

    code: WetDryCode
    # With ``refused``.
    reason: WetDryReason | None = None
    # The battery level that a start needs, with ``battery``.
    needs: int | None = None

    def payload(self) -> dict[str, object]:
        """The answer as the card gets it, without what does not apply."""
        payload: dict[str, object] = {"code": self.code}
        if self.reason is not None:
            payload["reason"] = self.reason
        if self.needs is not None:
            payload["needs"] = self.needs
        return payload


class _Wait:
    """What the vacuum tells while a request waits.

    Judged at each message, inside the callback of the library, and not later: by then
    another message may have come.
    """

    def __init__(
        self, manager: WetDryManager, command: Command, send: asyncio.Task[bool]
    ) -> None:
        self._manager = manager
        self._command = command
        self._send = send
        self._came: set[WetDryDp] = set()
        self.confirmed = False
        # What ended it before the time; with a confirmation the message that waited did
        # not go.
        self.why: str | None = None
        self.over = asyncio.Event()
        self.stopped = asyncio.Event()
        # What came with the message that confirmed it, and later.
        self.later: set[WetDryDp] = set()

    @callback
    def on_message(self, values: Mapping[WetDryDp, int] | None) -> None:
        """Take a message, or that messages may have been missed."""
        if self._manager.stopped:
            self.stopped.set()
        if self.confirmed:
            self.later.update(values or ())
            return
        if self.over.is_set():
            return
        if values is None:
            self._end("messages may be missed")
            return
        self._came.update(values)
        phase, numbers = self._manager.phase, self._manager.numbers
        if not self._send.done():
            mode = self._command.mode
            if mode is not None and numbers.get(WetDryDp.CLEAN_MODE) != mode:
                self._end("another cleaning mode is on")
                # The values that came with it are those of that mode.
                return
            if phase not in self._command.during:
                self._end("the vacuum does something else")
        if confirmed(self._command, phase, numbers, self._came):
            self.confirmed = True
            # Also what it left out as unchanged.
            self._manager.note_told(self._command.echo)
            self.later.update(values)
            self.over.set()

    def _end(self, why: str) -> None:
        # Right here: a turn of the loop later the connection could be free.
        self._send.cancel()
        self.why = why
        self.over.set()


async def async_wet_dry_control(
    manager: WetDryManager, request: Request
) -> WetDryResult:
    """Do what a user asked, or say why not. Raises only ``CancelledError``."""
    result = await _async_control(manager, request)
    log_result(request.action, manager.duid, result, setting=request.setting)
    return result


def log_result(
    action: Action, duid: str, result: WetDryResult, *, setting: str | None = None
) -> None:
    """Log the answer to a request, also of one that was refused before it came here."""
    _LOGGER.debug(
        "Wet-dry control %s of %s: %s%s",
        _name(action, setting),
        short_id(duid),
        result.code,
        "" if result.reason is None else f" ({result.reason})",
    )


async def _async_control(manager: WetDryManager, request: Request) -> WetDryResult:
    if manager.control_lock.locked():
        return WetDryResult("busy")
    # Free, so this does not wait.
    async with manager.control_lock:
        state = manager.dock_state()
        if not manager.reachable:
            return WetDryResult("unavailable")
        try:
            command = build(state, request)
        except CommandRefused as err:
            if err.reason == "not_known":
                # For the next tap: this request is over and never sent.
                manager.note_not_told()
            return WetDryResult("refused", err.reason, err.needs)
        if request.action in _CHANGES and manager.is_told(command.echo):
            _note(manager, request, "is so already, nothing sent")
            return WetDryResult("ok")
        if _is_stop(command) and not _has_new_status(manager):
            _note(manager, request, "not sent: the last status is too old")
            return WetDryResult("unavailable")
        return await _async_send(manager, request, command)


async def _async_send(
    manager: WetDryManager, request: Request, command: Command
) -> WetDryResult:
    """Send the command once and wait for the vacuum; nothing awaited before that."""
    send = manager.start_send(command.sends)
    # No message comes between the two: the loop has not turned.
    wait = _Wait(manager, command, send)
    remove = manager.add_message_listener(wait.on_message)
    try:
        try:
            # Also after a send that is not confirmed: it may have gone out.
            with contextlib.suppress(TimeoutError):
                async with asyncio.timeout(WET_DRY_ANSWER_SECONDS):
                    await wait.over.wait()
        finally:
            send.cancel()
            await asyncio.gather(send, return_exceptions=True)
        if wait.why is not None or not wait.confirmed:
            _note(manager, request, f"given up: {wait.why or 'no answer'}")
        if not wait.confirmed:
            return WetDryResult("timeout")
        if (
            request.action == "reset_part"
            and request.part is not None
            and PART_USE[request.part] not in wait.later
        ):
            manager.note_reset(request.part)
        if command.settles:
            with contextlib.suppress(TimeoutError):
                async with asyncio.timeout(WET_DRY_SETTLE_SECONDS):
                    await wait.stopped.wait()
        return WetDryResult("ok")
    finally:
        remove()
        # Also when the request was cancelled.
        if request.action in _CHANGES and not wait.confirmed:
            manager.note_unconfirmed_change()


def _is_stop(command: Command) -> bool:
    return command.sends.get(WetDryDp.START) == 0


def _has_new_status(manager: WetDryManager) -> bool:
    age = manager.status_age()
    return age is not None and age <= WET_DRY_STOP_STATUS_SECONDS


def _name(action: Action, setting: str | None) -> str:
    """The request in a line of the log; never its value."""
    return f"{action} {setting}" if action in _WITH_SETTING and setting else action


def _note(manager: WetDryManager, request: Request, what: str) -> None:
    _LOGGER.debug(
        "Wet-dry control %s of %s %s",
        _name(request.action, request.setting),
        short_id(manager.duid),
        what,
    )
