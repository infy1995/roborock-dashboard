"""Websocket commands that give the state of a wet-dry vacuum to its card.

All but one only read what the manager of the vacuum holds, and send nothing to the
vacuum. The payloads have facts and codes, no numbers of data points; what may be said
of the sessions is worked out in ``parsing/wet_dry_view.py`` for the state, in
``parsing/wet_dry_history.py`` for the history and in ``wet_dry_statistics.py`` for the
figures. ``wet_dry_control`` hands a user's request to ``wet_dry_control.py``, and is
the place that knows the user.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable, Mapping
from dataclasses import asdict, dataclass
from functools import partial
from typing import Any, Final, Literal, get_args

import probatio
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.util import dt as dt_util

from .const import (
    ROBOROCK_DOMAIN,
    SIGNAL_WET_DRY_ADDED,
    WET_DRY_CHAIN_SECONDS,
    WET_DRY_DRIED_PERCENT,
    WET_DRY_HISTORY_PAGE,
    WET_DRY_SHORT_SECONDS,
)
from .entity import async_get_core_device
from .options import ROBOT_GROUP, may_change
from .parsing.wet_dry import (
    PART_LIFE_MINUTES,
    Phase,
    WetDryDp,
    percent_left,
    shows_percent,
)
from .parsing.wet_dry_commands import (
    Action,
    CleaningSetting,
    CommandRefused,
    DockState,
    Period,
    Request,
    Setting,
    Value,
    battery_block,
    buttons,
    can_reset,
    can_set,
    cleaning,
    editable_settings,
    held_setting,
    is_for_next_time,
    program_choices,
    settings,
)
from .parsing.wet_dry_history import HistoryEntry, Newest, history_entries, page
from .parsing.wet_dry_models import (
    CleanMode,
    DryingKind,
    SettingKey,
    WetDryFeatures,
    drying_name,
)
from .parsing.wet_dry_schedule import WetDrySchedule, is_over
from .parsing.wet_dry_sessions import Session, SessionKind, intensity_of, suction_of
from .parsing.wet_dry_view import (
    CleanChain,
    DryLine,
    SelfCleanLine,
    chains,
    dry_line,
    is_complete,
    is_since,
    minutes_left,
)
from .periods import RECENT_DAYS
from .photos import unix_now
from .util import short_id
from .websocket import check_fields, follow_manager, integer
from .wet_dry_control import WetDryResult, async_wet_dry_control, log_result
from .wet_dry_manager import (
    PART_USE,
    Known,
    WetDryManager,
    async_get_wet_dry_managers,
    is_wet_dry,
)
from .wet_dry_statistics import WetDryPeriod, first_start, wet_dry_statistics

_LOGGER = logging.getLogger(__name__)

COMMAND_WET_DRY_DEVICES = "roborock_dashboard/wet_dry_devices"
COMMAND_SUBSCRIBE_WET_DRY = "roborock_dashboard/subscribe_wet_dry"
COMMAND_WET_DRY_HISTORY = "roborock_dashboard/wet_dry_history"
COMMAND_WET_DRY_STATISTICS = "roborock_dashboard/wet_dry_statistics"
COMMAND_WET_DRY_CONTROL = "roborock_dashboard/wet_dry_control"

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

# A key of an entry is a start and a kind.
_MAX_KEY: Final = 40

_LIFE_HOURS: Final = PART_LIFE_MINUTES // 60

# Home Assistant logs what a schema refuses: these hold types only, whether the model
# has a value is judged later.
_CODE = probatio.All(integer, probatio.Range(min=0))
_DRYING = probatio.Schema(
    {
        probatio.Required("kind"): probatio.In(get_args(DryingKind.__value__)),
        probatio.Required("minutes"): probatio.Any(None, _CODE),
    }
)
_MINUTE = probatio.All(integer, probatio.Range(min=0, max=24 * 60 - 1))
_PERIOD = probatio.Schema(
    {
        probatio.Required("on"): bool,
        probatio.Required("from"): _MINUTE,
        probatio.Required("to"): _MINUTE,
    }
)


def _change_of(names: Iterable[str], value: Any, **more: Any) -> probatio.Schema:
    """A change of one of the settings, whose values are of this form."""
    return probatio.Schema(
        {
            probatio.Required("setting"): probatio.In(list(names)),
            probatio.Required("value"): value,
            # As the state gave it; null for one that was not known.
            probatio.Required("seen"): probatio.Any(None, value),
            **{probatio.Required(name): form for name, form in more.items()},
        }
    )


# The one setting whose value is no number.
_SCREEN: Final = "screen_off"

_CONTROL_FIELDS: Final[Mapping[str, probatio.Schema]] = {
    **{
        action: probatio.Schema({})
        for action in get_args(Action.__value__)
        if action not in {"set_program", "reset_part", "set_cleaning", "set_setting"}
    },
    "set_program": probatio.Schema(
        probatio.Any(
            _change_of(["temperature", "intensity"], _CODE),
            _change_of(["drying"], _DRYING),
        )
    ),
    # With the mode that the user saw, by its code.
    "set_cleaning": _change_of(get_args(CleaningSetting.__value__), _CODE, mode=_CODE),
    "set_setting": probatio.Schema(
        probatio.Any(
            _change_of(
                (key for key in get_args(SettingKey.__value__) if key != _SCREEN), _CODE
            ),
            _change_of([_SCREEN], _PERIOD),
        )
    ),
    "reset_part": probatio.Schema(
        {probatio.Required("part"): probatio.In(list(PART_USE))}
    ),
}
# The actions that the option can leave to administrators.
_LOCKABLE: Final[frozenset[Action]] = frozenset({"set_program", "set_setting"})
# What every request has; the rest is the action's.
_CONTROL_BASE: Final = ("id", "type", "device_id", "action")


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


def _named(features: WetDryFeatures, setting: Setting, code: int | None) -> Any:
    """A value of a setting of the dock as the card gets it and sends it back."""
    return _drying(features, code) if setting == "drying" else code


def _value_payload(value: Value | None) -> Any:
    """A value of a setting of the vacuum as the card gets it and sends it back."""
    if isinstance(value, Period):
        return {"on": value.on, "from": value.start, "to": value.end}
    return value


def _value_of(sent: Any) -> Value | None:
    """The same back, from a message whose form was checked."""
    if isinstance(sent, dict):
        return Period(on=sent["on"], start=sent["from"], end=sent["to"])
    value: int | None = sent
    return value


def _adjusts_payload(state: DockState) -> dict[str, Any] | None:
    """The suction and the water of the mode that is on; ``None`` when it is fixed."""
    if (adjusts := cleaning(state)) is None:
        return None
    water = {"value": adjusts.water, "choices": list(adjusts.water_choices)}
    return {
        "mode": int(adjusts.mode),
        "suction": {
            "value": adjusts.suction,
            "choices": list(adjusts.suction_choices),
        },
        "water": water if adjusts.water_choices else None,
        "editable": list(adjusts.editable),
    }


def _settings_payload(state: DockState, *, locked: bool) -> dict[str, Any]:
    """What the vacuum does by itself; the rows stay when nothing can be changed."""
    return {
        "rows": [
            {
                "key": row.key,
                "value": _value_payload(row.value),
                "choices": None if row.choices is None else list(row.choices),
                "known": row.known,
            }
            for row in settings(state)
        ],
        "editable": can_set(state),
        "locked": locked,
    }


def _controls_payload(manager: WetDryManager, *, locked: bool) -> dict[str, Any] | None:
    """What a user may ask of the vacuum now, by the rules that judge the request.

    Nothing for a model we do not know. ``locked``: the user may change neither the
    program nor the settings.
    """
    features = manager.features
    if features.basic:
        return None
    state = manager.known_dock_state()
    offered = []
    for action in buttons(state):
        blocked, needs = battery_block(state, action) or (None, None)
        offered.append({"action": action, "blocked": blocked, "needs": needs})
    return {
        "buttons": offered,
        "program": {
            "choices": {
                setting: [_named(features, setting, code) for code in codes]
                for setting, codes in program_choices(state).items()
            },
            "editable": list(editable_settings(state)),
            "locked": locked,
            "next_time": is_for_next_time(state),
        },
        "parts": can_reset(state),
        "cleaning": _adjusts_payload(state),
        "settings": _settings_payload(state, locked=locked),
    }


def _run_payload(manager: WetDryManager) -> dict[str, Any] | None:
    """The self-clean or the drying that goes on."""
    session, features = manager.session, manager.features
    if session is None or session.kind is SessionKind.CLEAN:
        return None
    run, left = manager.run_values, None
    if session.kind is SessionKind.DRYING:
        feature_info = _numbers(manager.values).get(WetDryDp.FEATURE_INFO)
        # What the rest is worked out of, with the time at which it came.
        source = run.get(WetDryDp.DRYING_RATE) if shows_percent(feature_info) else None
        percent = None if source is None else source.value
        countdown = run.get(WetDryDp.DRY_COUNTDOWN)
        left = minutes_left(
            features,
            feature_info=feature_info,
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


def _schedule_payload(schedule: WetDrySchedule | None) -> dict[str, Any] | None:
    """When the schedule of the app may start the dock; a "once" that is over is off."""
    if schedule is None:
        return None
    if schedule.time is None or is_over(schedule, dt_util.now()):
        return {"on": False, "time": None, "days": None, "date": None}
    return {
        "on": True,
        "time": schedule.time.isoformat("minutes"),
        "days": None if schedule.days is None else list(schedule.days),
        "date": None if schedule.date is None else "{:02}-{:02}".format(*schedule.date),
    }


def _parts_payload(manager: WetDryManager) -> list[dict[str, Any]]:
    values = _numbers(manager.values)
    parts = []
    for key, dp in PART_USE.items():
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


def _session_payload(session: Session, features: WetDryFeatures) -> dict[str, Any]:
    return {
        "kind": session.kind.value,
        "start": session.start,
        "end": session.end,
        "seconds": session.seconds,
        "start_unknown": session.start_unknown,
        "end_unknown": session.end_unknown,
        "lifted": session.lifted,
        "pauses": [{"start": start, "end": end} for start, end in session.pauses],
        **_cleaning(features, session.mode, session.suction, session.water),
        "temperature": session.temperature if features.program else None,
        "intensity": session.intensity if features.program else None,
        "drying": _drying(features, session.drying),
        "percent": session.percent,
        "complete": is_complete(session, WET_DRY_DRIED_PERCENT),
    }


def _chain_payload(chain: CleanChain, features: WetDryFeatures) -> dict[str, Any]:
    return {
        "clean": _session_payload(chain.clean, features),
        "steps": [_session_payload(step, features) for step in chain.steps],
    }


def _numbers(known: Mapping[WetDryDp, Known]) -> dict[WetDryDp, int]:
    return {dp: value.value for dp, value in known.items()}


@dataclass(frozen=True)
class _Said:
    """What may be said of the sessions."""

    dry: DryLine | None
    self_clean: SelfCleanLine | None
    # The newest first; none that goes on.
    cleans: list[CleanChain]
    # There may have been a newer clean than the first of them, which we did not see.
    gap: bool


def _say(manager: WetDryManager) -> _Said:
    """Ask ``parsing/wet_dry_view.py``; the only place that does so for the sessions."""
    sessions = manager.sessions()
    dry = None
    # While the dock cleans the brush, that is what there is to say of the dock.
    if manager.phase not in _SELF_CLEAN_PHASES:
        dry = dry_line(
            sessions,
            gap=manager.gap,
            docked_since=manager.docked_since,
            wet=manager.wet,
            dried_percent=WET_DRY_DRIED_PERCENT,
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
        self_clean=manager.missing_self_clean(sessions),
        cleans=cleans,
        gap=bool(cleans)
        and is_since(sessions, sessions.index(cleans[0].clean), manager.gap),
    )


def wet_dry_payload(manager: WetDryManager | None, *, locked: bool) -> dict[str, Any]:
    """Return what the card shows of a wet-dry vacuum; ``None`` is not known.

    ``locked``: the user it goes to may change neither the program of the dock nor the
    settings of the vacuum.

    ``waiting`` without a manager that works: core has not set the vacuum up (yet), or
    ours is being loaded again.
    """
    if manager is None or manager.stopped:
        return {"state": "waiting"}
    features, values, open_ = manager.features, manager.values, manager.session
    said = _say(manager)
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
        "controls": _controls_payload(manager, locked=locked),
        "run": _run_payload(manager),
        "dry": dry and {"kind": dry.kind, "at": dry.at, "percent": dry.percent},
        "self_clean": self_clean
        and {
            "kind": self_clean.kind,
            "from": self_clean.at,
            "planned": self_clean.planned,
        },
        "schedule": _schedule_payload(manager.schedule),
        "parts": _parts_payload(manager),
        "session": None if open_ is None else _session_payload(open_, features),
        "last": None if last is None else _chain_payload(last, features),
        "earlier": [_chain_payload(chain, features) for chain in cleans[:_EARLIER]],
    }


def _recorded_payload(session: Session, features: WetDryFeatures) -> dict[str, Any]:
    """A session of the history: with what the pushed state leaves out."""
    return _session_payload(session, features) | {
        "changed": session.changed,
        "error": session.error,
        "battery_start": session.battery_start,
        "battery_end": session.battery_end,
        "stopped": session.stopped,
    }


def _entry_payload(entry: HistoryEntry, features: WetDryFeatures) -> dict[str, Any]:
    is_clean = entry.first.kind is SessionKind.CLEAN
    steps = entry.steps if is_clean else (entry.first, *entry.steps)
    return {
        "key": entry.key,
        "clean": _recorded_payload(entry.first, features) if is_clean else None,
        "steps": [_recorded_payload(step, features) for step in steps],
        "self_clean": entry.self_clean,
        "drying": entry.drying,
        "waits_until": entry.waits_until,
    }


def _entries(manager: WetDryManager) -> list[HistoryEntry]:
    """The whole history, the newest first; empty when the sessions cannot be read."""
    if not manager.store.readable:
        return []
    sessions = manager.sessions()
    # The same line as in the state, so that both name the same time.
    line = manager.missing_self_clean(sessions)
    return history_entries(
        sessions,
        Newest(
            missed=manager.missed,
            self_clean=manager.self_clean,
            phase=manager.held_phase,
            none_from=line.at if line is not None and line.kind == "none" else None,
            waited=manager.waited,
        ),
        short=WET_DRY_SHORT_SECONDS,
        chain=WET_DRY_CHAIN_SECONDS,
        dried_percent=WET_DRY_DRIED_PERCENT,
    )


def wet_dry_history_payload(
    manager: WetDryManager | None, *, before: str | None = None
) -> dict[str, Any]:
    """A page of the history: the newest entries, or those after the key ``before``."""
    if manager is None or manager.stopped:
        return {"state": "waiting"}
    entries = _entries(manager)
    shown, older = page(entries, before=before, limit=WET_DRY_HISTORY_PAGE)
    _LOGGER.debug(
        "Wet-dry history of %s: %d entries, older: %s",
        short_id(manager.duid),
        len(shown),
        older,
    )
    return {
        "state": "ready",
        "readable": manager.store.readable,
        "since": first_start(entries),
        "older": older,
        "entries": [_entry_payload(entry, manager.features) for entry in shown],
    }


def _period_payload(period: WetDryPeriod) -> dict[str, Any]:
    return asdict(period) | {
        "start": period.start.isoformat(),
        "end": period.end.isoformat(),
    }


def wet_dry_statistics_payload(manager: WetDryManager | None) -> dict[str, Any]:
    """The figures of the history, on the days of Home Assistant's time zone."""
    if manager is None or manager.stopped:
        return {"state": "waiting"}
    figures = wet_dry_statistics(
        _entries(manager),
        manager.sessions(),
        dt_util.get_default_time_zone(),
        int(unix_now()),
        missed=manager.missed,
        readable=manager.store.readable,
    )
    _LOGGER.debug(
        "Wet-dry statistics of %s: %d rows, %d weeks, %d months",
        short_id(manager.duid),
        manager.store.count,
        len(figures.weeks),
        len(figures.months),
    )
    return {
        "state": "ready",
        "readable": figures.readable,
        "today": figures.today.isoformat(),
        "since": None if figures.since is None else figures.since.isoformat(),
        "recent_days": RECENT_DAYS,
        "weeks": [_period_payload(week) for week in figures.weeks],
        "months": [_period_payload(month) for month in figures.months],
        "recent": None if figures.recent is None else asdict(figures.recent),
        "total": None if figures.total is None else asdict(figures.total),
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


def _refuse(
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    duid: str,
    refusal: Refusal,
) -> None:
    _LOGGER.debug("%s of %s refused: %s", msg["type"], short_id(duid), refusal)
    connection.send_error(msg["id"], refusal, _MESSAGES[refusal])


def _manager_of(hass: HomeAssistant, duid: str) -> WetDryManager | None:
    return next((m for m in async_get_wet_dry_managers(hass) if m.duid == duid), None)


def _may_change_settings(
    manager: WetDryManager, connection: websocket_api.ActiveConnection
) -> bool:
    """Whether the user of the connection may do what is in ``_LOCKABLE`` now."""
    return may_change(
        manager.entry.options, ROBOT_GROUP, is_admin=connection.user.is_admin
    )


@websocket_api.websocket_command(
    {probatio.Required("type"): COMMAND_WET_DRY_DEVICES},
)
@callback
def ws_wet_dry_devices(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the Home Assistant devices of the wet-dry vacuums, for the card picker."""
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
        _refuse(connection, msg, duid, refusal)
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
            locked = manager is not None and not _may_change_settings(
                manager, connection
            )
            payload = wet_dry_payload(manager, locked=locked)
        except Exception as err:  # the text may hold what the vacuum sent
            log(f"no payload, {type(err).__name__}")
            return
        log(payload["state"])
        facts = {key: value for key, value in payload.items() if key != "now"}
        if facts != sent:
            sent = facts
            connection.send_message(websocket_api.event_message(msg_id, payload))

    manager = _manager_of(hass, duid)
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


def _recorded_by(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    payload: Callable[[WetDryManager | None], dict[str, Any]],
) -> None:
    """Answer with what is recorded of the vacuum of the request; asks it nothing."""
    duid, refusal = _find_vacuum(hass, msg["device_id"])
    if refusal is not None:
        _refuse(connection, msg, duid, refusal)
        return
    manager = _manager_of(hass, duid)
    if manager is not None:
        # A lost connection may have hidden a self-clean.
        manager.look()
    connection.send_result(msg["id"], payload(manager))


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_WET_DRY_HISTORY,
        probatio.Required("device_id"): cv.string,
        probatio.Optional("before"): probatio.All(str, probatio.Length(max=_MAX_KEY)),
    }
)
@callback
def ws_wet_dry_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the recorded cleans of a wet-dry vacuum, a page at a time."""
    payload = partial(wet_dry_history_payload, before=msg.get("before"))
    _recorded_by(hass, connection, msg, payload)


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_WET_DRY_STATISTICS,
        probatio.Required("device_id"): cv.string,
    }
)
@callback
def ws_wet_dry_statistics(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the figures of the recorded cleans of a wet-dry vacuum."""
    _recorded_by(hass, connection, msg, wet_dry_statistics_payload)


def _request_of(manager: WetDryManager, msg: dict[str, Any]) -> Request:
    """What a message asks for, with the values as the vacuum has them.

    ``seen`` is compared in the form in which the card got it, as a code without a name
    has none there. A value that is not offered is left out, which refuses the request.

    That is only for the program. The others go on as they are: ``wet_dry_control.py``
    has the vacuum asked for a value that a change needs and that was not told, and a
    refusal from here would keep that back.
    """
    action: Action = msg["action"]
    if action != "set_program":
        return Request(
            action,
            setting=msg.get("setting"),
            value=_value_of(msg.get("value")),
            seen=_value_of(msg.get("seen")),
            part=msg.get("part"),
            mode=msg.get("mode"),
        )
    features, state = manager.features, manager.known_dock_state()
    setting: Setting = msg["setting"]
    held = held_setting(state, setting)
    for code in program_choices(state).get(setting, ()):
        if _named(features, setting, code) == msg["value"]:
            if _named(features, setting, held) != msg["seen"]:
                raise CommandRefused("settings_changed")
            return Request(action, setting=setting, value=code, seen=held)
    return Request(action, setting=setting)


def _judge(
    manager: WetDryManager | None,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> tuple[WetDryManager, Request] | WetDryResult:
    """What to ask of which vacuum, or the answer when it does not come to that."""
    if manager is None or manager.stopped:
        return WetDryResult("unavailable")
    if msg["action"] in _LOCKABLE and not _may_change_settings(manager, connection):
        return WetDryResult("refused", "admins_only")
    try:
        return manager, _request_of(manager, msg)
    except CommandRefused as err:
        return WetDryResult("refused", err.reason)


@websocket_api.websocket_command(
    probatio.All(
        probatio.Schema(
            {
                probatio.Required("type"): COMMAND_WET_DRY_CONTROL,
                probatio.Required("device_id"): cv.string,
                probatio.Required("action"): probatio.In(list(_CONTROL_FIELDS)),
            },
            extra=probatio.ALLOW_EXTRA,
        ),
        check_fields(_CONTROL_FIELDS, _CONTROL_BASE),
    )
)
@websocket_api.async_response
async def ws_wet_dry_control(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Answer a user's request to a wet-dry vacuum or its dock.

    Every answer about the vacuum is a result with its code; errors are a device that is
    none (as for the subscription) and a malformed request. The program and
    the settings are for those who may change the settings of the vacuum, the rest, also
    the suction and the water, for everybody: a user who may not is refused here, before
    the request takes its turn.
    """
    duid, refusal = _find_vacuum(hass, msg["device_id"])
    if refusal is not None:
        _refuse(connection, msg, duid, refusal)
        return
    judged = _judge(_manager_of(hass, duid), connection, msg)
    if isinstance(judged, WetDryResult):
        result = judged
        log_result(msg["action"], duid, result, setting=msg.get("setting"))
    else:
        # In the same turn of the loop, so by the values that were just compared.
        result = await async_wet_dry_control(*judged)
    connection.send_result(msg["id"], result.payload())


@callback
def async_register_wet_dry_commands(hass: HomeAssistant) -> None:
    """Register the commands (once per Home Assistant start)."""
    websocket_api.async_register_command(hass, ws_wet_dry_devices)
    websocket_api.async_register_command(hass, ws_subscribe_wet_dry)
    websocket_api.async_register_command(hass, ws_wet_dry_history)
    websocket_api.async_register_command(hass, ws_wet_dry_statistics)
    websocket_api.async_register_command(hass, ws_wet_dry_control)
