"""The control command: what the integration may write to a vacuum, and how.

The second path of the writes (ARCHITECTURE.md, "Writes to the vacuum"): a
signed-in user's request (the card's ``roborock_dashboard/control``) is checked
against the allowlist ``COMMANDS``, each of whose rows names its action, the
robot commands it may send and the builder that checks the request and makes
them. Anything else is answered ``not_allowed`` and sends nothing. This module
validates and builds; the manager's control slot decides when, and
``source.py`` sends. It has no Home Assistant I/O of its own.

Nothing is in the allowlist yet: each row comes with its own pull request, the
owner's yes on it, and its pins here and in ``tests/sim/commands.py``.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import TYPE_CHECKING, Final, Literal

from .manager import ControlSlotRefusal
from .source import ControlAnswerError, ControlFeatures, ControlTimeout
from .util import short_id

if TYPE_CHECKING:
    from .manager import VacuumManager

__all__ = [
    "ACTIONS",
    "COMMANDS",
    "SETTING_KEYS",
    "CommandRule",
    "ControlCode",
    "ControlContext",
    "ControlFeatures",
    "ControlRefused",
    "ControlResult",
    "RefusalReason",
    "async_control",
]

_LOGGER = logging.getLogger(__name__)

# The actions a client may ask for; each has its schema in ``websocket.py``.
ACTIONS: Final = ("set_setting", "rooms", "zones")
# The settings of ``set_setting``, named as on both sides.
SETTING_KEYS: Final = ("mode", "fan", "water", "route", "passes")

# The answer of a control. ``timeout``: it may have been carried out, also after
# a failure of the library (delivery unknown); never retried. ``partial``: the
# first of two commands went through, a later one did not. ``failed``: the
# robot's error answer.
type ControlCode = Literal[
    "ok",
    "not_allowed",
    "refused",
    "busy",
    "unavailable",
    "timeout",
    "partial",
    "failed",
]
# Why a rule refused a request; only with ``refused``.
type RefusalReason = Literal[
    "map_changed",
    "locked",
    "not_offered",
    "custom_per_room",
    "robot_busy",
    "too_many",
    "too_small",
    "outside_map",
]

type Params = list[object] | dict[str, object]
type RobotCommand = tuple[str, Params]


@dataclass(frozen=True)
class ControlContext:
    """What a rule checks a request against: the robot as core reports it now.

    ``status`` is core's status trait, ``map_flag`` the current map (``None``
    without one), ``cleaning`` the live cleaning settings once they are read.
    """

    features: ControlFeatures
    status: object
    map_flag: int | None
    cleaning: object | None = None


@dataclass(frozen=True)
class CommandRule:
    """One row of the allowlist.

    ``sends``: the robot commands the row may send; a build that makes any
    other is not sent. ``build`` checks the request against the context and
    returns the commands in order, or raises ``ControlRefused``.
    """

    action: str
    sends: frozenset[str]
    build: Callable[[ControlContext, Mapping[str, object]], list[RobotCommand]]


# The allowlist, by action: empty, nothing may be written yet.
COMMANDS: Final[Mapping[str, CommandRule]] = MappingProxyType({})


class ControlRefused(Exception):
    """A rule refused a request; nothing is sent."""

    def __init__(self, reason: RefusalReason) -> None:
        super().__init__(reason)
        self.reason: RefusalReason = reason


@dataclass(frozen=True)
class ControlResult:
    """The answer of a control; ``reason`` only with ``refused``."""

    code: ControlCode
    reason: RefusalReason | None = None

    def payload(self) -> dict[str, str]:
        """The answer as the websocket sends it."""
        if self.reason is None:
            return {"code": self.code}
        return {"code": self.code, "reason": self.reason}


@dataclass
class _Progress:
    """How far a control got: whether a command was handed to the source."""

    sent: bool = False


async def async_control(
    manager: VacuumManager, action: str, data: Mapping[str, object]
) -> ControlResult:
    """Answer a user's control: checked, built and sent in the control slot.

    An action that is not in the allowlist is ``not_allowed`` at once and takes
    no slot. Never raises.
    """
    short = short_id(manager.duid)
    rule = COMMANDS.get(action)
    if rule is None:
        _LOGGER.debug("Control %s of %s: not allowed", action, short)
        return ControlResult("not_allowed")
    progress = _Progress()
    answer = await manager.async_control(
        lambda: _async_run(manager, rule, data, progress)
    )
    if not isinstance(answer, ControlSlotRefusal):
        return answer
    if answer.code == "unavailable" and progress.sent:
        # Stopped after a command went out: it may have been carried out.
        _LOGGER.debug(
            "Control %s of %s: timeout (stopped after sending)", action, short
        )
        return ControlResult("timeout")
    _LOGGER.debug(
        "Control %s of %s: %s (%s)", action, short, answer.code, answer.reason
    )
    return ControlResult(answer.code)


def _context(manager: VacuumManager) -> ControlContext:
    """Read what the rules check, from what core and the library hold; no request."""
    source = manager.source
    return ControlContext(
        features=source.features(),
        status=manager.coordinator.properties_api.status,
        map_flag=source.current_map_flag(),
    )


async def _async_run(
    manager: VacuumManager,
    rule: CommandRule,
    data: Mapping[str, object],
    progress: _Progress,
) -> ControlResult:
    """Build the commands of a rule and send them, one after the other.

    The first that fails ends it: nothing is retried, and nothing after it is
    sent. A control that sent something asks core for one read-back.
    """
    action = rule.action
    short = short_id(manager.duid)
    try:
        context = _context(manager)
    except Exception as err:
        _LOGGER.debug(
            "Control %s of %s: unavailable (features not read: %s)",
            action,
            short,
            type(err).__name__,
        )
        return ControlResult("unavailable")
    try:
        commands = rule.build(context, data)
    except ControlRefused as err:
        _LOGGER.debug("Control %s of %s: refused (%s)", action, short, err.reason)
        return ControlResult("refused", err.reason)
    if not commands or any(name not in rule.sends for name, _ in commands):
        # A row may send only what it names; a build that makes nothing or more
        # is a mistake of the row, and nothing goes.
        _LOGGER.debug(
            "Control %s of %s: not allowed (built outside its rule)", action, short
        )
        return ControlResult("not_allowed")
    done = 0
    for name, params in commands:
        progress.sent = True
        outcome = await _async_send(manager, action, name, params)
        if outcome is not None:
            break
        done += 1
    else:
        manager.request_refresh()
        _LOGGER.debug("Control %s of %s: ok, read back asked", action, short)
        return ControlResult("ok")
    if done == 0:
        return ControlResult(outcome)
    manager.request_refresh()
    _LOGGER.debug(
        "Control %s of %s: partial (%d of %d sent, then %s)",
        action,
        short,
        done,
        len(commands),
        outcome,
    )
    return ControlResult("partial")


async def _async_send(
    manager: VacuumManager, action: str, name: str, params: Params
) -> Literal["timeout", "failed"] | None:
    """Send one command; ``None`` once it went through, else what became of it."""
    short = short_id(manager.duid)
    try:
        await manager.source.async_send(name, params)
    except ControlTimeout:
        why = "the robot did not answer"
    except ControlAnswerError as err:
        # The type of the error only, never what the robot sent.
        _LOGGER.debug("Control %s of %s: failed (%s)", action, short, err)
        return "failed"
    except Exception as err:
        # A failure of the library or the connection: delivery unknown.
        why = f"the request failed: {type(err).__name__}"
    else:
        _LOGGER.debug("Control %s of %s: sent (%s)", action, short, name)
        return None
    _LOGGER.debug("Control %s of %s: timeout (%s)", action, short, why)
    return "timeout"
