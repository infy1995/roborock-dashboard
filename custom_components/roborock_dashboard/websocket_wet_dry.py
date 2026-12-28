"""Websocket commands that give the state of a wet-dry vacuum to its card.

They only read what the manager of the vacuum holds: nothing is sent to the vacuum. The
payload has facts and codes, no numbers of data points; what may be said of the sessions
is worked out in ``parsing/wet_dry_view.py``.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Final, Literal

import probatio
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr

from .const import (
    ROBOROCK_DOMAIN,
    SIGNAL_WET_DRY_ADDED,
    WET_DRY_CHAIN_SECONDS,
    WET_DRY_DRIED_PERCENT,
    WET_DRY_NO_SELF_CLEAN_SECONDS,
    WET_DRY_SHORT_SECONDS,
)
from .entity import async_get_core_device
from .parsing.wet_dry import (
    PART_LIFE_MINUTES,
    Phase,
    WetDryDp,
    percent_left,
    shows_percent,
)
from .parsing.wet_dry_models import CleanMode, WetDryFeatures, drying_name
from .parsing.wet_dry_sessions import Session, SessionKind, intensity_of, suction_of
from .parsing.wet_dry_view import (
    CleanChain,
    DryLine,
    chains,
    dry_line,
    is_complete,
    is_since,
    minutes_left,
    self_clean_line,
)
from .photos import unix_now
from .util import short_id
from .websocket import follow_manager
from .wet_dry_manager import (
    Known,
    WetDryManager,
    async_get_wet_dry_managers,
    is_wet_dry,
)

_LOGGER = logging.getLogger(__name__)

COMMAND_WET_DRY_DEVICES = "roborock_dashboard/wet_dry_devices"
COMMAND_SUBSCRIBE_WET_DRY = "roborock_dashboard/subscribe_wet_dry"

type Refusal = Literal["not_found", "not_wet_dry"]

_MESSAGES: Final[Mapping[Refusal, str]] = {
    "not_found": "Vacuum not found",
    "not_wet_dry": "Not a wet-dry vacuum",
}
# What core adds to the device id of a robot in the identifier of its dock's device.
_DOCK_SUFFIX: Final = "_dock"

_SELF_CLEAN_PHASES: Final = frozenset({Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED})

# How many cleans before the last one are given.
_EARLIER: Final = 3

# The parts, by the name the card knows them by.
_PARTS: Final[Mapping[str, WetDryDp]] = {
    "filter": WetDryDp.MESH_LEFT,
    "brush": WetDryDp.BRUSH_LEFT,
}
_LIFE_HOURS: Final = PART_LIFE_MINUTES // 60


def _connection(online: bool | None) -> str:
    if online is None:
        return "unknown"
    return "online" if online else "offline"


def _told(name: str, known: Known | None) -> dict[str, int | None] | None:
    """A value and when it came, for one that is shown with its time."""
    return None if known is None else {name: known.value, "at": known.at}


def _drying(features: WetDryFeatures, code: int | None) -> dict[str, Any] | None:
    """How a drying is called; ``None`` for a code we do not know.

    Nor for a model we do not know: the same code has another name on some.
    """
    if code is None or not features.program:
        return None
    if (name := drying_name(features, code)) is None:
        return None
    kind, minutes = name
    return {"kind": kind, "minutes": minutes}


def _cleaning(
    features: WetDryFeatures, mode: int | None, suction: int | None, water: int | None
) -> dict[str, int | None]:
    """A cleaning mode with the suction and the water that can be chosen in it."""
    chosen = features.adjustable and mode in {CleanMode.AUTO, CleanMode.SPONGE}
    return {
        "mode": None if features.basic else mode,
        "suction": suction if chosen else None,
        "water": water if chosen and mode == CleanMode.AUTO else None,
    }


def _mode_payload(manager: WetDryManager) -> dict[str, int | None] | None:
    """The mode that the next clean will have, as last told."""
    values = _numbers(manager.values)
    mode = values.get(WetDryDp.CLEAN_MODE)
    if manager.features.basic or mode is None:
        return None
    return _cleaning(
        manager.features,
        mode,
        values.get(suction_of(mode)),
        values.get(WetDryDp.WATER_LEVEL),
    )


def _program_payload(manager: WetDryManager) -> dict[str, Any] | None:
    """The stored settings of the self-clean and the drying, as last told."""
    if not manager.features.program:
        return None
    values = _numbers(manager.values)
    program = {
        "temperature": values.get(WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET),
        "intensity": intensity_of(values),
        "drying": _drying(manager.features, values.get(WetDryDp.SILENT_DRY_DURATION)),
    }
    told = any(value is not None for value in program.values())
    return program if told else None


def _dried_percent(manager: WetDryManager) -> int | None:
    """The percent from which a drying is complete; ``None`` where no percent counts.

    The only place that judges it: a vacuum that does not say that it tells the percent
    may still send a number, which the sessions keep as it came.
    """
    feature_info = manager.values.get(WetDryDp.FEATURE_INFO)
    told = shows_percent(None if feature_info is None else feature_info.value)
    return WET_DRY_DRIED_PERCENT if told else None


def _run_payload(
    manager: WetDryManager, dried_percent: int | None
) -> dict[str, Any] | None:
    """The self-clean or the drying that goes on."""
    session, features = manager.session, manager.features
    if session is None or session.kind is SessionKind.CLEAN:
        return None
    run, left = manager.run_values, None
    if session.kind is SessionKind.DRYING:
        # What the rest is worked out of, with the time at which it came.
        source = None if dried_percent is None else run.get(WetDryDp.DRYING_RATE)
        percent = None if source is None else source.value
        countdown = run.get(WetDryDp.DRY_COUNTDOWN)
        left = minutes_left(
            features,
            feature_info=_numbers(manager.values).get(WetDryDp.FEATURE_INFO),
            countdown=None if countdown is None else countdown.value,
            percent=percent,
            drying=session.drying,
        )
        if source is None and left is not None:
            source = countdown
    else:
        source = run.get(WetDryDp.SELF_CLEAN_PROGRESS)
        percent = None if source is None else source.value
    minutes, estimate = (None, False) if left is None else left
    return {
        "kind": session.kind.value,
        "percent": percent,
        "minutes_left": minutes,
        "estimate": estimate,
        "at": None if source is None else source.at,
        "drying": _drying(features, session.drying),
    }


def _parts_payload(manager: WetDryManager) -> list[dict[str, Any]]:
    values = _numbers(manager.values)
    parts = []
    for key, dp in _PARTS.items():
        if (used := values.get(dp)) is None:
            continue
        percent = percent_left(used)
        # Both are rounded up, so that neither says 0 before the part is used up.
        hours = -(-percent * _LIFE_HOURS // 100)
        parts.append(
            {
                "key": key,
                "left_hours": hours,
                "life_hours": _LIFE_HOURS,
                "percent": percent,
            }
        )
    return parts


def _session_payload(
    session: Session, features: WetDryFeatures, dried_percent: int | None
) -> dict[str, Any]:
    return {
        "kind": session.kind.value,
        "start": session.start,
        "end": session.end,
        "seconds": session.seconds,
        "start_unknown": session.start_unknown,
        "end_unknown": session.end_unknown,
        **_cleaning(features, session.mode, session.suction, session.water),
        "temperature": session.temperature if features.program else None,
        "intensity": session.intensity if features.program else None,
        "drying": _drying(features, session.drying),
        "percent": None if dried_percent is None else session.percent,
        "complete": is_complete(session, dried_percent),
    }


def _chain_payload(
    chain: CleanChain, features: WetDryFeatures, dried_percent: int | None
) -> dict[str, Any]:
    return {
        "clean": _session_payload(chain.clean, features, dried_percent),
        "steps": [
            _session_payload(step, features, dried_percent) for step in chain.steps
        ],
    }


def _numbers(known: Mapping[WetDryDp, Known]) -> dict[WetDryDp, int]:
    return {dp: value.value for dp, value in known.items()}


@dataclass(frozen=True)
class _Said:
    """What may be said of the sessions."""

    dry: DryLine | None
    self_clean: tuple[Literal["none", "unseen"], int] | None
    # The newest first; none that goes on.
    cleans: list[CleanChain]
    # There may have been a newer clean than the first of them, which we did not see.
    gap: bool


def _say(manager: WetDryManager, dried_percent: int | None) -> _Said:
    """Ask ``parsing/wet_dry_view.py``; the only place that does so for the sessions."""
    # In the order they were recorded, and the open one as it is now, not as stored.
    sessions = [row for row in manager.store.rows() if row.end is not None]
    if manager.session is not None:
        sessions.append(manager.session)
    dry = None
    # While the dock cleans the brush, that is what there is to say of the dock.
    if manager.phase not in _SELF_CLEAN_PHASES:
        dry = dry_line(
            sessions,
            gap=manager.gap,
            docked_since=manager.docked_since,
            wet=manager.wet,
            dried_percent=dried_percent,
            short=WET_DRY_SHORT_SECONDS,
        )
    cleans = chains(
        sessions,
        short=WET_DRY_SHORT_SECONDS,
        chain=WET_DRY_CHAIN_SECONDS,
        limit=_EARLIER + 1,
    )
    return _Said(
        dry=dry,
        self_clean=self_clean_line(
            sessions,
            gap=manager.gap,
            self_clean=manager.self_clean,
            phase=manager.phase,
            phase_since=manager.phase_since,
            after=WET_DRY_NO_SELF_CLEAN_SECONDS,
            short=WET_DRY_SHORT_SECONDS,
        ),
        cleans=cleans,
        gap=bool(cleans)
        and is_since(sessions, sessions.index(cleans[0].clean), manager.gap),
    )


def wet_dry_payload(manager: WetDryManager | None) -> dict[str, Any]:
    """Return what the card shows of a wet-dry vacuum; ``None`` is not known.

    ``waiting`` without a manager that works: core has not set the vacuum up (yet), or
    ours is being loaded again.
    """
    if manager is None or manager.stopped:
        return {"state": "waiting"}
    features, values, open_ = manager.features, manager.values, manager.session
    dried_percent = _dried_percent(manager)
    said = _say(manager, dried_percent)
    dry, self_clean, cleans = said.dry, said.self_clean, said.cleans
    # While a clean goes on, the one before it is not the last one.
    last = None
    if cleans and (open_ is None or open_.kind is not SessionKind.CLEAN):
        last = cleans.pop(0)
    status = values.get(WetDryDp.STATUS)
    return {
        "state": "ready",
        "now": int(unix_now()),
        "model": {
            "basic": features.basic,
            "adjustable": features.adjustable,
            "eco_suction": features.eco_suction,
            "program": features.program,
        },
        "connection": _connection(manager.online),
        "last_seen": manager.last_seen,
        "fresh": manager.fresh,
        "gap": last is not None and said.gap,
        "phase": None if manager.last_phase is None else manager.last_phase.value,
        "code": None if status is None else status.value,
        "phase_since": manager.phase_since,
        "battery": _told("level", values.get(WetDryDp.POWER)),
        "error": _told("code", values.get(WetDryDp.ERROR)),
        "mode": _mode_payload(manager),
        "program": _program_payload(manager),
        "run": _run_payload(manager, dried_percent),
        "dry": dry and {"kind": dry.kind, "at": dry.at, "percent": dry.percent},
        "self_clean": self_clean and {"kind": self_clean[0], "from": self_clean[1]},
        "parts": _parts_payload(manager),
        "session": None
        if open_ is None
        else _session_payload(open_, features, dried_percent),
        "last": None if last is None else _chain_payload(last, features, dried_percent),
        "earlier": [
            _chain_payload(chain, features, dried_percent)
            for chain in cleans[:_EARLIER]
        ],
    }


@callback
def _find_vacuum(hass: HomeAssistant, device_id: str) -> tuple[str, Refusal | None]:
    """Return the vacuum's own id of a Home Assistant device, and why it is refused.

    ``not_wet_dry`` needs a proof: core may still be setting the vacuum up.
    """
    device = dr.async_get(hass).async_get(device_id)
    duids = [
        identifier[1]
        for identifier in (() if device is None else device.identifiers)
        if identifier[0] == ROBOROCK_DOMAIN
    ]
    if not duids:
        return "", "not_found"
    [duid, *_] = duids
    if duid.endswith(_DOCK_SUFFIX):
        return duid.removesuffix(_DOCK_SUFFIX), "not_wet_dry"
    for entry in hass.config_entries.async_loaded_entries(ROBOROCK_DOMAIN):
        for coordinator in entry.runtime_data.values():
            if coordinator.duid == duid and not is_wet_dry(
                entry.runtime_data, coordinator
            ):
                return duid, "not_wet_dry"
    return duid, None


@websocket_api.websocket_command(
    {probatio.Required("type"): COMMAND_WET_DRY_DEVICES},
)
@callback
def ws_wet_dry_devices(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the Home Assistant devices of the wet-dry vacuums, for the card's editor."""
    found = [
        async_get_core_device(hass, manager.duid)
        for manager in async_get_wet_dry_managers(hass)
    ]
    connection.send_result(
        msg["id"], {"devices": [device.id for device in found if device is not None]}
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_SUBSCRIBE_WET_DRY,
        probatio.Required("device_id"): cv.string,
    }
)
@callback
def ws_subscribe_wet_dry(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the state of a wet-dry vacuum now and at each change, until cancelled.

    It also waits for a vacuum that core has not set up yet, and through a reload.
    """
    msg_id = msg["id"]
    duid, refusal = _find_vacuum(hass, msg["device_id"])
    if refusal is not None:
        _LOGGER.debug("%s of %s refused: %s", msg["type"], short_id(duid), refusal)
        connection.send_error(msg_id, refusal, _MESSAGES[refusal])
        return
    # What was sent last, without its time; and the last line logged.
    sent: dict[str, Any] | None = None
    logged: str | None = None

    def log(what: str) -> None:
        nonlocal logged
        if what != logged:
            logged = what
            _LOGGER.debug("Card of wet-dry vacuum %s: %s", short_id(duid), what)

    @callback
    def send(manager: WetDryManager | None) -> None:
        # Called from inside a callback of the library, so it never raises.
        nonlocal sent
        try:
            payload = wet_dry_payload(manager)
        except Exception as err:  # the text may hold what the vacuum sent
            log(f"no payload, {type(err).__name__}")
            return
        log(payload["state"])
        facts = {key: value for key, value in payload.items() if key != "now"}
        if facts != sent:
            sent = facts
            connection.send_message(websocket_api.event_message(msg_id, payload))

    manager = next(
        (m for m in async_get_wet_dry_managers(hass) if m.duid == duid), None
    )
    if manager is not None:
        # Before it listens, so that what this finds is in the first payload only.
        manager.look()
    connection.subscriptions[msg_id] = follow_manager(
        hass,
        manager,
        duid=duid,
        signal=SIGNAL_WET_DRY_ADDED,
        attach=lambda followed, push: followed.add_listener(push),
        send=send,
    )
    connection.send_result(msg_id)
    send(manager)


@callback
def async_register_wet_dry_commands(hass: HomeAssistant) -> None:
    """Register the commands (once per Home Assistant start)."""
    websocket_api.async_register_command(hass, ws_wet_dry_devices)
    websocket_api.async_register_command(hass, ws_subscribe_wet_dry)
