"""Websocket commands that serve the live clean and the history to the card."""

from __future__ import annotations

import logging
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import asdict
from datetime import date
from typing import Any, Final, Protocol, get_args

import probatio
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util

from .const import (
    MAX_ORDER_ROOMS,
    MAX_PLACE_ID,
    MAX_RETENTION,
    MAX_ROOM_ID,
    MAX_ZONES,
    ROBOROCK_DOMAIN,
    SIGNAL_MANAGER_ADDED,
)
from .control import (
    ACTIONS,
    PART_FIELDS,
    SETTING_KEYS,
    ControlResult,
    async_control,
    free_rooms,
)
from .history import CleanHistory
from .history_entry import HistoryEntry
from .links import SignedLinks, connection_links
from .live import (
    DeviceRow,
    DockAction,
    LiveClean,
    NextClean,
    ScheduleEntry,
    ScheduleView,
)
from .manager import (
    REASON_SAVING_OFF,
    CleanOrderAnswer,
    RecordNotListed,
    RoomSettingsAnswer,
    ScheduleReadCode,
    VacuumManager,
    async_get_managers,
)
from .map_view import MapDrawingNone, MapView
from .notes import StatusNotes
from .options import CAMERA_GROUP, ROBOT_GROUP, may_change, save_photos
from .parsing import (
    DEVICE_SETTINGS,
    MM_PER_CELL,
    CleanTimelineEvent,
    MapFrame,
    MapLimits,
    MapObstacles,
    MapPoint,
    MapPose,
    MapRooms,
    RoomFloor,
    RoomLabel,
    obstacle_type,
)
from .parsing.clean_modes import AppMode, CleaningSettings, CleanModeFeatures
from .parsing.device_settings import setting_groups
from .parsing.room_settings import (
    RoomKey,
    RoomValues,
    room_defaults,
    room_modes,
    room_options,
    segment_of,
    table_version,
    values_of,
)
from .parsing.schedules import Once, Weekly, schedule_defaults, schedule_modes
from .parsing.timers import MAX_ID_LENGTH
from .past_map_store import StoredMap
from .past_map_view import past_map_url
from .periods import RECENT_DAYS, counted_day
from .photo_view import photo_url
from .room_advice import Advice, Reason
from .schedules import SchedulePanel
from .source import NO_MAP, ControlFeatures
from .statistics import (
    MapStats,
    Period,
    RoomStats,
    StatisticsView,
)
from .util import short_id

_LOGGER = logging.getLogger(__name__)

COMMAND_LIVE = "roborock_dashboard/live"
COMMAND_SUBSCRIBE_LIVE = "roborock_dashboard/subscribe_live"
COMMAND_HISTORY = "roborock_dashboard/history"
COMMAND_SUBSCRIBE_HISTORY = "roborock_dashboard/subscribe_history"
COMMAND_SUBSCRIBE_STATISTICS = "roborock_dashboard/subscribe_statistics"
COMMAND_RECORD = "roborock_dashboard/record"
COMMAND_RECORD_MAP = "roborock_dashboard/record_map"
COMMAND_RECORD_DRAWING = "roborock_dashboard/record_drawing"
COMMAND_CONTROL = "roborock_dashboard/control"
COMMAND_READ_CLEANING = "roborock_dashboard/read_cleaning"
COMMAND_CLEAN_ORDER = "roborock_dashboard/clean_order"
COMMAND_ROOM_SETTINGS = "roborock_dashboard/room_settings"
COMMAND_ROOM_ADVICE = "roborock_dashboard/room_advice"
COMMAND_MAP_ROOMS = "roborock_dashboard/map_rooms"
COMMAND_MAP_DRAWING = "roborock_dashboard/map_drawing"
COMMAND_REFRESH = "roborock_dashboard/refresh"
COMMAND_DEVICE_SETTINGS = "roborock_dashboard/device_settings"
COMMAND_SCHEDULES = "roborock_dashboard/schedules"

DEFAULT_HISTORY_LIMIT = 50
ERR_UNAVAILABLE = "unavailable"
ERR_BUSY = "busy"
# Why a user may not change a setting or delete a photo: the reason of a refusal and
# of a blocked row, and the code of a refused change of a photo.
ADMINS_ONLY: Final = "admins_only"


def summary_payload(entry: HistoryEntry) -> dict[str, object]:
    """Return a record in short: its summary, how it ended and if it is a patrol.

    The "Clean finished" entity gives how a clean ended as its event type.
    """
    return entry.summary() | {"result": entry.result, "patrol": entry.is_patrol}


def _records_payload(entries: Sequence[HistoryEntry], limit: int) -> dict[str, Any]:
    """Return the first records of a list in short, and how many it has."""
    return {
        "records": [summary_payload(entry) for entry in entries[:limit]],
        "total": len(entries),
    }


def history_payload(history: CleanHistory, limit: int) -> dict[str, Any]:
    """Return the newest cached cleans in short, by when they began.

    The patrols are a list of their own, under the same limit.
    """
    entries = sorted(history.entries(), key=lambda e: e.begin_order, reverse=True)
    cleans = [entry for entry in entries if not entry.is_patrol]
    patrols = [entry for entry in entries if entry.is_patrol]
    return _records_payload(cleans, limit) | {
        "complete": history.complete,
        "patrols": _records_payload(patrols, limit),
    }


def _day(day: date | None) -> str | None:
    return None if day is None else day.isoformat()


def _last(begin: int | None, view: StatisticsView) -> tuple[str | None, str | None]:
    """Return when a clean began and the day it counts to, never after today."""
    if begin is None:
        return None, None
    moment = dt_util.utc_from_timestamp(begin).isoformat()
    return moment, _day(counted_day(begin, view.zone, view.today))


def _period_payload(period: Period) -> dict[str, Any]:
    return asdict(period) | {
        "start": _day(period.start),
        "end": _day(period.end),
        "partial": list(period.partial),
    }


def _room_stats_payload(room: RoomStats, view: StatisticsView) -> dict[str, Any]:
    last, last_day = _last(room.last, view)
    return asdict(room) | {
        "since": _day(room.since),
        "last": last,
        "last_day": last_day,
    }


def _map_stats_payload(of_map: MapStats, view: StatisticsView) -> dict[str, Any]:
    untold_last, untold_last_day = _last(of_map.untold_last, view)
    zone_last, zone_last_day = _last(of_map.zone_last, view)
    return {
        "map": of_map.map,
        "name": of_map.name,
        "current": of_map.current,
        "untold": of_map.untold,
        "untold_last": untold_last,
        "untold_last_day": untold_last_day,
        "zones": {
            "times": of_map.zone_times,
            "last": zone_last,
            "last_day": zone_last_day,
        },
        "rooms": [_room_stats_payload(room, view) for room in of_map.rooms],
    }


def statistics_payload(view: StatisticsView) -> dict[str, Any]:
    """Return the figures of the cleans as plain JSON; ``None`` is not known."""
    obstacles, errors, patrols = view.obstacles, view.errors, view.patrols
    return {
        "readable": view.readable,
        "today": _day(view.today),
        "since": _day(view.since),
        "recent_days": RECENT_DAYS,
        "weeks": [_period_payload(week) for week in view.weeks],
        "months": [_period_payload(month) for month in view.months],
        "maps": [_map_stats_payload(of_map, view) for of_map in view.maps],
        "obstacles": obstacles
        and {
            "cleans": obstacles.cleans,
            "unnamed": obstacles.unnamed,
            "kinds": [
                {"kind": kind, "type": obstacle_type(kind), "cleans": n}
                for kind, n in obstacles.top
            ],
        },
        "errors": errors
        and {
            "cleans": errors.cleans,
            "unnamed": errors.unnamed,
            "codes": [{"code": code, "cleans": n} for code, n in errors.top],
        },
        "patrols": patrols and asdict(patrols) | {"since": _day(patrols.since)},
        "pace": view.pace,
    }


def rooms_payload(rooms: dict[int, str]) -> dict[str, str]:
    """Return room names keyed by room number as a string, as JSON needs."""
    return {str(room_id): name for room_id, name in rooms.items()}


def events_payload(events: Iterable[CleanTimelineEvent]) -> list[dict[str, Any]]:
    """Return the steps of a timeline as plain JSON."""
    return [
        {
            "time": event.time,
            "type": event.event_type.name,
            "raw_type": event.raw_type,
            "values": {str(int(key)): value for key, value in event.values.items()},
        }
        for event in events
    ]


def timeline_status(history: CleanHistory, record_id: int) -> str:
    """Say what there is of the timeline of a past clean.

    ``ready``: read, also one without steps. ``unsupported``: the robot reports no
    past timelines. ``unavailable``: it will not be read, as the record is not
    kept or the robot no longer lists it, or not soon, as reading was given up
    (asked again six hours after the last failure, or when opened). ``pending``: it is
    still to be read, also while the robot's list is empty or unreadable.
    """
    if history.timeline(record_id) is not None:
        return "ready"
    if not history.source.supports_history:
        return "unsupported"
    listed = history.listed_ids()
    if (
        history.get(record_id) is None
        or (listed and record_id not in listed)
        or history.timeline_given_up(record_id)
    ):
        return "unavailable"
    return "pending"


def timeline_payload(manager: VacuumManager, entry: HistoryEntry) -> dict[str, Any]:
    """Return the timeline of a clean, and the rooms and map that go with it.

    ``map_entity`` is the entity id of core's image entity of the map the clean
    was made on, ``None`` when there is none to name.
    """
    history = manager.history
    status = timeline_status(history, entry.record_id)
    events: Sequence[CleanTimelineEvent] | None = history.timeline(entry.record_id)
    if events is None:
        # Until the history has them, the clean that just ended has its live ones.
        events = manager.record_live_steps(entry.record_id, entry.record)
        if events is not None:
            status = "ready"
    return {
        "timeline_status": status,
        "events": events_payload(events or ()),
        "rooms": rooms_payload(manager.record_rooms(entry.record_id, entry.record)),
        "map_entity": manager.record_map_entity(entry.record_id, entry.record),
    }


def record_payload(entry: HistoryEntry, dust_count_supported: bool) -> dict[str, Any]:
    """Return everything known about one clean, as plain JSON.

    The summary, plus the other fields of the record and whether its dust value
    is a count on this vacuum.
    """
    data = entry.record.to_dict()
    # The summary gives these in readable units.
    for name in ("duration", "area", "cleaned_area"):
        del data[name]
    return (
        data | summary_payload(entry) | {"dust_count_supported": dust_count_supported}
    )


def has_photos_tab(manager: VacuumManager) -> bool:
    """Whether the card has obstacle photos to show, or may get some.

    Saved photos always count. Without them, photos may come only from a vacuum
    that supports them, with the option to save them on, and not switched off
    in the Roborock app as far as the last answer of the robot tells. A vacuum
    that supports them keeps the tab while the saved photos cannot be read, so
    that the card can say so.
    """
    photos = manager.photos
    if photos.has_saved():
        return True
    if not photos.supported:
        return False
    return not photos.store.readable or (
        save_photos(manager.entry.options) and not photos.capture_off
    )


def obstacles_payload(found: MapObstacles | None) -> dict[str, Any] | None:
    """Return the obstacles of the map as plain JSON, without the robot's ids."""
    if found is None:
        return None
    return {
        "width": found.width,
        "height": found.height,
        "items": [
            {
                "key": item.key,
                "id": item.uid,
                "type": obstacle_type(item.code),
                "code": item.code,
                "accuracy": item.accuracy,
                "x": item.x,
                "y": item.y,
            }
            for item in found.obstacles
        ],
    }


def limits_payload(found: MapLimits | None) -> dict[str, Any] | None:
    """Return the no-go zones, the no-mop zones and the walls as plain JSON.

    A kind that is not known is null, and so is all of it when none is known.
    """
    if found is None:
        return None
    return {
        kind: None
        if shapes is None
        else [[list(corner) for corner in shape] for shape in shapes]
        for kind, shapes in (
            ("no_go", found.no_go),
            ("no_mop", found.no_mop),
            ("walls", found.walls),
        )
    }


def past_obstacles_payload(
    manager: VacuumManager, stored: dict[str, Any] | None, links: SignedLinks
) -> dict[str, Any] | None:
    """Return the pins of a kept map, as the payload of the live map has them.

    A pin never asks the robot for its photo: its ``id`` is null, and the link of
    our saved photo is ``photo_url``, null when none is saved. ``photo_uid`` is
    our uid of the pin's photo, sent whenever one is stored, saved or not (the
    card decides "saved" from the photos list, so a photo saved later is found);
    null only when no uid is stored. The index has only our own photo ids, never
    the robot's.
    """
    if stored is None:
        return None
    store = manager.photos.store
    vacuum = manager.photos.vacuum
    items: list[dict[str, Any]] = []
    for item in stored["items"]:
        saved = item["id"] is not None and store.path(item["id"]) is not None
        items.append(
            {
                "key": item["key"],
                "id": None,
                "type": obstacle_type(item["code"]),
                "code": item["code"],
                "accuracy": item["accuracy"],
                "x": item["x"],
                "y": item["y"],
                "photo_url": (
                    links.url(photo_url(vacuum, item["id"])) if saved else None
                ),
                "photo_uid": item["id"],
            }
        )
    return {"width": stored["width"], "height": stored["height"], "items": items}


def past_map_payload(
    manager: VacuumManager, record_id: int, links: SignedLinks
) -> dict[str, Any]:
    """Return where the map of a past clean stands, without asking the robot.

    ``ready``: its signed link and pins. ``pending``: none is kept, and the
    integration may still fetch it. ``unavailable``: none is kept and none will
    be; ``reason`` is ``saving off`` when that is why, and left out otherwise.
    ``photos``, only of a patrol with some: how many it took at each place, never where.
    """
    state = manager.past_map_state(record_id)
    if not isinstance(state, StoredMap):
        payload: dict[str, Any] = {"status": state.status}
        if state.reason == REASON_SAVING_OFF:
            payload["reason"] = REASON_SAVING_OFF
        return payload
    payload = {
        "status": "ready",
        "url": links.url(past_map_url(manager.photos.vacuum, record_id)),
        "obstacles": past_obstacles_payload(manager, state.obstacles, links),
    }
    if state.points:
        payload["photos"] = [point.photos for point in state.points]
    return payload


def map_rooms_payload(found: MapRooms | None) -> dict[str, Any] | None:
    """Return the rooms of the current map as plain JSON, ``None`` without them."""
    if found is None:
        return None
    return {
        "map": found.map,
        "version": found.version,
        "width": found.width,
        "height": found.height,
        "cells": found.cells,
        "labels": _labels_payload(found.labels),
        "frame": _frame_payload(found.frame),
    }


def _labels_payload(labels: Iterable[RoomLabel]) -> list[dict[str, Any]]:
    return [{"id": label.id, "x": label.x, "y": label.y} for label in labels]


def _frame_payload(frame: MapFrame) -> dict[str, float]:
    return {
        "a": frame.a,
        "b": frame.b,
        "c": frame.c,
        "d": frame.d,
        "e": frame.e,
        "f": frame.f,
    }


def _pose_payload(pose: MapPose | None) -> dict[str, int | None] | None:
    return None if pose is None else {"x": pose.x, "y": pose.y, "angle": pose.angle}


def _corners_payload(corners: Iterable[MapPoint]) -> list[list[int]]:
    return [[corner.x, corner.y] for corner in corners]


def _shapes_payload(
    shapes: tuple[tuple[MapPoint, ...], ...] | None,
) -> list[list[list[int]]] | None:
    if shapes is None:
        return None
    return [_corners_payload(shape) for shape in shapes]


def _floors_payload(
    floors: Mapping[int, RoomFloor] | None,
) -> dict[str, dict[str, Any]] | None:
    if floors is None:
        return None
    return {
        str(room): {"kind": floor.kind, "angle": floor.angle}
        for room, floor in floors.items()
    }


def map_drawing_payload(view: MapView) -> dict[str, Any]:
    """Return the whole map for the card to draw, or why there is none.

    All of it out of one view, so of one core update; a held one has nothing that
    belongs on a map of now.
    """
    found = view.drawing
    if isinstance(found, MapDrawingNone):
        return {"code": "none", "reason": found.reason}
    rooms = view.rooms
    packed = found.packed
    target = view.target
    return {
        "code": "ok",
        "version": view.version,
        "map": found.map,
        "held": view.held,
        "map_rooms_version": None if rooms is None else rooms.version,
        "top": found.top,
        "left": found.left,
        "width": found.width,
        "height": found.height,
        "cells": packed.cells,
        "labels": [] if rooms is None else _labels_payload(rooms.labels),
        "frame": _frame_payload(found.frame),
        "robot": _pose_payload(found.robot),
        "dock": _pose_payload(found.dock),
        "route": None
        if packed.points is None
        else {"points": packed.points, "flags": packed.flags},
        "limits": None
        if view.held
        else {
            "no_go": _shapes_payload(found.no_go),
            "no_mop": _shapes_payload(found.no_mop),
            "walls": _shapes_payload(found.walls),
            "thresholds": _shapes_payload(found.thresholds),
            "no_carpet": _shapes_payload(found.no_carpet),
        },
        "floors": _floors_payload(found.floors),
        "carpets": None
        if found.carpets is None
        else {
            "areas": _shapes_payload(found.carpets.areas),
            "cells": packed.carpet_cells,
            "cells_known": found.carpets.cells_known,
        },
        "furniture": None
        if found.furniture is None
        else [
            {"kind": piece.kind, "points": _corners_payload(piece.points)}
            for piece in found.furniture
        ],
        "dirty": None
        if found.dirty is None
        else [
            {
                "kind": "dry" if place.is_dry else "wet",
                "points": _corners_payload(place.quad.points),
            }
            for place in found.dirty
        ],
        "pins": [{"key": pin.key, "x": pin.x, "y": pin.y} for pin in view.pins],
        "task_rooms": None if view.task_rooms is None else list(view.task_rooms),
        "task_zones": _shapes_payload(view.task_zones),
        "target": None if target is None else [target.x, target.y],
    }


def record_drawing_payload(view: MapView) -> dict[str, Any]:
    """Return the kept map of a record for the card to draw, or why there is none.

    As ``map_drawing_payload``, but of no map of now: nothing of it can be chosen, so it
    names neither the map nor the version of its rooms.
    """
    payload = map_drawing_payload(view)
    if payload["code"] == "ok":
        payload |= {"map": None, "map_rooms_version": None}
    return payload


def cleaning_payload(cleaning: CleaningSettings | None) -> dict[str, Any] | None:
    """The cleaning settings as the card shows them: codes, no names."""
    if cleaning is None:
        return None
    return {
        "mode": cleaning.mode,
        "modes": list(cleaning.modes),
        "settings": [
            {"key": row.key, "current": row.current, "options": list(row.options)}
            for row in cleaning.settings
        ],
        "passes_stored": cleaning.passes_stored,
        "editable": cleaning.editable,
        "rooms_take_passes": cleaning.rooms_take_passes,
        "room_settings_withheld": cleaning.room_settings_withheld,
    }


def clean_order_payload(answer: CleanOrderAnswer) -> dict[str, Any]:
    """The answer to a read of the cleaning order; only ``ok`` has rooms."""
    if answer.segments is None:
        return {"code": answer.code}
    return {
        "code": answer.code,
        "map": answer.map,
        "map_rooms_version": answer.map_rooms_version,
        "segments": list(answer.segments),
    }


def _room_modes_payload(
    modes: CleanModeFeatures, offered_modes: Iterable[AppMode], *, passes: bool
) -> list[dict[str, Any]]:
    """The modes a room or a schedule may have, each with its four settings.

    ``passes``: whether the robot keeps those of what the modes are for. No options
    where the mode offers no choice: then ``default`` is what is sent.
    """
    payload = []
    for mode in offered_modes:
        # Of a room too: the modes that both may have start alike.
        defaults = schedule_defaults(mode, modes)
        options: dict[RoomKey, tuple[int, ...]] = {
            "fan": room_options("fan", mode, modes),
            "water": room_options("water", mode, modes),
            "route": room_options("route", mode, modes),
            "passes": room_options("passes", mode, modes) if passes else (),
        }
        payload.append(
            {
                "mode": mode,
                "settings": [
                    {
                        "key": key,
                        "options": list(offered),
                        "default": getattr(defaults, key),
                    }
                    for key, offered in options.items()
                ],
            }
        )
    return payload


def room_settings_payload(
    answer: RoomSettingsAnswer,
    features: ControlFeatures | None,
    rooms: MapRooms | None,
) -> dict[str, Any]:
    """The settings of each room of the map, and what a room may be set to.

    ``features`` and ``rooms``: those of the vacuum now, ``None`` when not known.
    Without ``ok`` there is a code only, and the modes on a robot that has them; an
    answer for other rooms than those of now is ``unavailable``.
    """
    if features is None:
        return {"code": "unavailable"}
    if not features.room_settings:
        return {"code": "unsupported"}
    modes = _room_modes_payload(
        features.clean_modes,
        room_modes(features.clean_modes),
        passes=features.is_custom_clean_mode_count_supported,
    )
    kept = answer.kept
    if kept is None:
        return {"code": answer.code, "modes": modes}
    if rooms is None or (rooms.map, rooms.version) != (kept.map, kept.version):
        return {"code": "unavailable", "modes": modes}
    own: dict[int, RoomValues] = {
        segment_of(entry): values_of(entry, features.clean_modes)
        for entry in kept.value
    }
    # Every robot with settings of its rooms can vacuum and mop at once.
    without = room_defaults("vac_and_mop", features.clean_modes)
    return {
        "code": answer.code,
        "map": kept.map,
        "map_rooms_version": kept.version,
        "version": table_version(kept.value),
        "free_rooms": free_rooms(kept.value, features),
        "rooms": [
            {"id": room, "own": room in own, **asdict(own.get(room, without))}
            for room in sorted(label.id for label in rooms.labels)
        ],
        "modes": modes,
    }


def _reason_payload(reason: Reason) -> dict[str, Any]:
    """Why a room is suggested what it is, with the values that this decided."""
    payload: dict[str, Any] = {"code": reason.code}
    payload.update(reason.settings.items())
    if reason.days is not None:
        payload["days"] = reason.days
    return payload


def room_advice_payload(
    advice: Advice | None,
    features: ControlFeatures | None,
    answer: RoomSettingsAnswer,
) -> dict[str, Any]:
    """The settings suggested for each room, for the settings of the rooms given.

    ``advice``: ``None`` when it cannot be worked out now. Without ``ok`` there is a
    code only.
    """
    if features is not None and not features.room_settings:
        return {"code": "unsupported"}
    kept = answer.kept
    if features is None or advice is None or kept is None:
        return {"code": "unavailable"}
    return {
        "code": "ok",
        "map": kept.map,
        "map_rooms_version": kept.version,
        "settings_version": table_version(kept.value),
        "usual": dict(advice.usual),
        "rooms": [
            {
                "id": room.id,
                "kind": room.kind,
                "floor": room.floor,
                "goals": {
                    goal: {
                        **asdict(values),
                        "reasons": [_reason_payload(reason) for reason in reasons],
                    }
                    for goal, (values, reasons) in room.goals.items()
                },
                "seconds": {
                    "dry": None if room.dry is None else list(room.dry),
                    "wet": None if room.wet is None else list(room.wet),
                },
            }
            for room in advice.rooms
        ],
    }


def device_settings_payload(
    rows: Iterable[DeviceRow],
    actions: Iterable[DockAction] = (),
    *,
    locked: Collection[str],
) -> dict[str, Any] | None:
    """The rows of the vacuum's settings by group, and the jobs the dock can do.

    ``locked``: the groups the user of the connection may not change; their rows say
    so instead of a reason of their own, but not one that only shows its value, which
    nobody changes here. The jobs are for everybody.
    ``None`` for a robot without any of both.
    """
    groups: dict[str, dict[str, list[dict[str, Any]]]] = {}

    def group(name: str) -> dict[str, list[dict[str, Any]]]:
        return groups.setdefault(name, {"rows": [], "actions": []})

    for action in actions:
        group("dock")["actions"].append({"key": action.key, "blocked": action.blocked})
    for row in rows:
        only_shows = row.value is not None and not row.options
        is_locked = row.group in locked and not only_shows
        group(row.group)["rows"].append(
            {
                "key": row.key,
                "status": row.status,
                "value": row.value,
                "options": list(row.options),
                "time": row.time,
                "blocked": ADMINS_ONLY if is_locked else row.blocked,
            }
        )
    return groups or None


def _next_clean_payload(following: NextClean | None) -> dict[str, Any] | None:
    if following is None:
        return None
    return {
        "id": following.id,
        "date": following.run.date().isoformat(),
        "time": f"{following.run:%H:%M}",
        "days_ahead": following.days_ahead,
    }


def _schedule_payload(
    entry: ScheduleEntry, *, can_turn_on_other: bool
) -> dict[str, Any]:
    when = entry.when
    blocked: str | None = entry.blocked
    if (
        blocked is None
        and entry.state == "off"
        and entry.kind != "clean"
        and not can_turn_on_other
    ):
        blocked = ADMINS_ONLY
    return {
        "id": entry.id,
        "version": entry.version,
        "state": entry.state,
        "kind": entry.kind,
        "time": None if when is None else f"{when.at:%H:%M}",
        "days": list(when.days) if isinstance(when, Weekly) else None,
        # The robot keeps no year.
        "date": f"{when.month:02}-{when.day:02}" if isinstance(when, Once) else None,
        "map": entry.map,
        "map_name": entry.map_name,
        "rooms": None
        if entry.rooms is None
        else [asdict(room) for room in entry.rooms],
        "values": None if entry.values is None else asdict(entry.values),
        "edit": entry.edit,
        "blocked": blocked,
    }


def schedules_payload(
    view: ScheduleView | None, *, locked: Collection[str]
) -> dict[str, Any] | None:
    """The schedules of the vacuum, their times as the vacuum's wall time.

    ``locked``: the groups the user of the connection may not change. Whoever may change
    the vacuum's own settings may change its schedules; to turn on what starts no clean,
    such as a patrol with the camera, takes the right to the camera too.
    ``None`` for a robot without a list of them to read.
    """
    if view is None:
        return None
    can_change = ROBOT_GROUP not in locked
    can_turn_on_other = can_change and CAMERA_GROUP not in locked
    return {
        "status": view.status,
        "next": _next_clean_payload(view.next),
        "uncounted": view.uncounted,
        "zone": view.zone,
        "zone_differs": view.zone_differs,
        "can_change": can_change,
        "can_turn_on_other": can_turn_on_other,
        "entries": [
            _schedule_payload(entry, can_turn_on_other=can_turn_on_other)
            for entry in view.entries
        ],
    }


def schedules_answer_payload(
    code: ScheduleReadCode, features: ControlFeatures | None, *, on_robot: bool | None
) -> dict[str, Any]:
    """The answer to a request for the schedules, with what one that is saved may be.

    ``can_save`` is what the vacuum can, not what the user may; none of it comes when
    the ``features`` are not known. ``on_robot``: whether the vacuum itself keeps
    them. This goes before the reads, so where it did not tell yet (``None``) that is
    not held against it: without its word no list is shown, and no save goes either.
    """
    if features is None:
        return {"code": code}
    modes = features.clean_modes
    return {
        "code": code,
        "can_save": features.segment_clean_options and on_robot is not False,
        "takes_rooms": features.is_multi_map_segment_timer_supported,
        "modes": _room_modes_payload(
            modes,
            schedule_modes(modes),
            passes=modes.is_clean_count_setting_supported,
        ),
    }


def locked_groups(
    manager: VacuumManager, connection: websocket_api.ActiveConnection
) -> frozenset[str]:
    """The groups of settings that the user of the connection may not change now.

    With that of the camera the user may not delete a saved photo either, also where
    the robot has no such settings.
    """
    options, is_admin = manager.entry.options, connection.user.is_admin
    return frozenset(
        group
        for group in {*setting_groups(), CAMERA_GROUP}
        if not may_change(options, group, is_admin=is_admin)
    )


def may_reset_rooms(connection: websocket_api.ActiveConnection) -> bool:
    """Whether the user of the connection may delete the settings of all rooms.

    Administrators only, whatever the options say: what others set for the whole home
    would go. Changing the settings of rooms is for everybody.
    """
    return connection.user.is_admin


def notes_payload(notes: StatusNotes) -> dict[str, Any]:
    """Return what Now says besides the state and the warnings, as plain JSON."""
    return {
        "pause_minutes": notes.pause_minutes,
        "quiet_hours": None if notes.quiet_hours is None else list(notes.quiet_hours),
        "map": notes.map,
        "off_peak": notes.off_peak,
        "off_peak_from": notes.off_peak_from,
    }


def live_payload(
    live: LiveClean,
    photos_tab: bool,
    *,
    locked: Collection[str],
    can_reset_rooms: bool,
) -> dict[str, Any]:
    """Return the live clean as plain JSON: no device ids, no raw device dicts.

    ``photos_tab`` is ``has_photos_tab`` of the vacuum, ``locked`` the
    ``locked_groups`` and ``can_reset_rooms`` the ``may_reset_rooms`` of the
    connection it goes to.
    """
    return {
        "has_photos_tab": photos_tab,
        "can_delete_photos": CAMERA_GROUP not in locked,
        "can_reset_rooms": can_reset_rooms,
        "supports_live": live.supports_live,
        "active": live.active,
        "state": live.state,
        "battery": live.battery,
        "area_m2": live.area_m2,
        "duration_s": live.duration_s,
        "begin": live.timeline.begin,
        "room_id": live.room_id,
        "rooms": rooms_payload(live.rooms),
        "map_entity": live.map_entity,
        "map_before_patrol": live.map_before_patrol,
        "obstacles": obstacles_payload(live.obstacles),
        "map_rooms_version": live.map_rooms_version,
        "task_rooms": None if live.task_rooms is None else list(live.task_rooms),
        "map_limits": limits_payload(live.map_limits),
        "map_drawing": None if live.map_drawing is None else asdict(live.map_drawing),
        "clean_open": live.clean_open,
        "returning": live.returning,
        "unknown_errors": list(live.unknown_errors),
        "dock_tray": live.dock_tray,
        "back_type": live.back_type,
        "dock_task": live.dock_task,
        "control_features": asdict(live.control_features),
        "events": events_payload(live.timeline.events),
        "cleaning": cleaning_payload(live.cleaning),
        "device_settings": device_settings_payload(
            live.device_settings, live.dock_actions, locked=locked
        ),
        "schedules": schedules_payload(live.schedules, locked=locked),
        "notes": notes_payload(live.notes),
    }


@callback
def _find_manager(hass: HomeAssistant, entity_id: str) -> VacuumManager | None:
    """Return the manager of the vacuum the entity belongs to.

    The entity may be core's vacuum entity or one of ours: both sit on the
    vacuum's device, whose Roborock identifier is the device id of the vacuum.
    """
    entity = er.async_get(hass).async_get(entity_id)
    if entity is None or entity.device_id is None:
        return None
    device = dr.async_get(hass).async_get(entity.device_id)
    if device is None:
        return None
    duids = {
        identifier[1]
        for identifier in device.identifiers
        if identifier[0] == ROBOROCK_DOMAIN
    }
    return next((m for m in async_get_managers(hass) if m.duid in duids), None)


def require_manager(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    code: str = websocket_api.ERR_NOT_FOUND,
) -> VacuumManager | None:
    """Return the manager of the message's entity, else answer with ``code``."""
    manager = _find_manager(hass, msg["entity_id"])
    if manager is None:
        _LOGGER.debug("No vacuum found for %s", msg["entity_id"])
        connection.send_error(msg["id"], code, "Vacuum not found")
    return manager


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_LIVE,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_live(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the live clean of a vacuum once."""
    manager = require_manager(hass, connection, msg)
    if manager is not None:
        connection.send_result(
            msg["id"],
            live_payload(
                manager.live,
                has_photos_tab(manager),
                locked=locked_groups(manager, connection),
                can_reset_rooms=may_reset_rooms(connection),
            ),
        )


class Followed(Protocol):
    """A manager that a subscription follows, by the vacuum it is of."""

    @property
    def duid(self) -> str:
        """The device id of the vacuum."""


@callback
def follow_manager[M: Followed](  # noqa: PLR0913 - whom to follow, and how, by name
    hass: HomeAssistant,
    manager: M | None,
    *,
    duid: str,
    signal: str,
    attach: Callable[[M, Callable[[], None]], Callable[[], None]],
    send: Callable[[M], None],
) -> Callable[[], None]:
    """Call ``send`` at each change of a vacuum's manager; returns how to stop.

    The listener moves to the manager that replaces this one after a reload
    (options change, core entry reload), or that comes when there is none yet
    (``None``): the setup announces it on ``signal``. ``send`` is called for that one at
    once, but not for the one that is there now.
    """
    current = manager
    remove_listener: Callable[[], None] | None = None

    @callback
    def push() -> None:
        if current is not None:
            send(current)

    if manager is not None:
        remove_listener = attach(manager, push)

    @callback
    def manager_added(added: M) -> None:
        nonlocal current, remove_listener
        if added.duid != duid or added is current:
            return
        if remove_listener is not None:
            remove_listener()
        current = added
        remove_listener = attach(added, push)
        push()

    remove_dispatcher = async_dispatcher_connect(hass, signal, manager_added)

    @callback
    def stop() -> None:
        remove_dispatcher()
        if remove_listener is not None:
            remove_listener()

    return stop


@callback
def subscribe_manager(  # noqa: PLR0913 - what every subscription hands over, and one option
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    attach: Callable[[VacuumManager, Callable[[], None]], Callable[[], None]],
    payload: Callable[[VacuumManager], dict[str, Any]],
    *,
    refuse_on_failure: bool = False,
) -> None:
    """Subscribe a websocket client to a manager and follow it across reloads.

    A first payload that fails keeps the subscription, so the next push heals it, and
    Home Assistant logs the error. With ``refuse_on_failure`` it refuses the
    subscription instead (``unavailable``), for one whose next push may be far away.
    """
    manager = require_manager(hass, connection, msg)
    if manager is None:
        return
    msg_id = msg["id"]
    first: dict[str, Any] | None = None
    if refuse_on_failure:
        try:
            first = payload(manager)
        except Exception as err:
            _LOGGER.debug(
                "%s of %s refused: %s",
                msg["type"],
                short_id(manager.duid),
                type(err).__name__,
            )
            connection.send_error(msg_id, ERR_UNAVAILABLE, "Not available now")
            return

    @callback
    def send(current: VacuumManager) -> None:
        connection.send_message(websocket_api.event_message(msg_id, payload(current)))

    # Limitation: a manager that stops and is not replaced does not tell its
    # listeners, so a subscriber then keeps its last payload until the card
    # resubscribes; the card should resubscribe when the connection drops.
    connection.subscriptions[msg_id] = follow_manager(
        hass,
        manager,
        duid=manager.duid,
        signal=SIGNAL_MANAGER_ADDED.format(manager.entry.entry_id),
        attach=attach,
        send=send,
    )
    connection.send_result(msg_id)
    if first is None:
        send(manager)
    else:
        connection.send_message(websocket_api.event_message(msg_id, first))


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_SUBSCRIBE_LIVE,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_subscribe_live(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the live clean now and again on every update, until cancelled."""

    def attach(manager: VacuumManager, push: Callable[[], None]) -> Callable[[], None]:
        remove_live = manager.add_live_listener(lambda _live, _events: push())
        # For ``has_photos_tab``, which changes with the first and the last photo
        # and with the robot's answer whether it takes photos. The option
        # reloads the entry, which pushes anew.
        remove_photos = manager.photos.store.add_listener(push)
        remove_capture = manager.photos.add_listener(push)

        def remove() -> None:
            remove_live()
            remove_photos()
            remove_capture()

        return remove

    subscribe_manager(
        hass,
        connection,
        msg,
        attach,
        # The rights are asked at every push, as an administrator may change them.
        lambda manager: live_payload(
            manager.live,
            has_photos_tab(manager),
            locked=locked_groups(manager, connection),
            can_reset_rooms=may_reset_rooms(connection),
        ),
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_SUBSCRIBE_HISTORY,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Optional("limit", default=DEFAULT_HISTORY_LIMIT): probatio.All(
            int, probatio.Range(min=1, max=MAX_RETENTION)
        ),
    }
)
@websocket_api.async_response
async def ws_subscribe_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the cached cleans now and again on every change, until cancelled."""
    limit = msg["limit"]
    subscribe_manager(
        hass,
        connection,
        msg,
        lambda manager, push: manager.history.add_change_listener(push),
        lambda manager: history_payload(manager.history, limit),
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_SUBSCRIBE_STATISTICS,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_subscribe_statistics(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the figures of the cleans now and at each change of the rows.

    Worked out of what is kept; no request goes to the robot. The turn of a day pushes
    nothing: the client subscribes again.
    """
    subscribe_manager(
        hass,
        connection,
        msg,
        lambda manager, push: manager.clean_rows.add_listener(push),
        lambda manager: statistics_payload(manager.statistics()),
        refuse_on_failure=True,
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_HISTORY,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Optional("limit", default=DEFAULT_HISTORY_LIMIT): probatio.All(
            int, probatio.Range(min=1, max=MAX_RETENTION)
        ),
    }
)
@websocket_api.async_response
async def ws_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the cached cleans of a vacuum; no request goes to the robot."""
    manager = require_manager(hass, connection, msg)
    if manager is not None:
        connection.send_result(
            msg["id"], history_payload(manager.history, msg["limit"])
        )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_RECORD,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Required("record_id"): int,
        probatio.Optional("fetch", default=True): bool,
    }
)
@websocket_api.async_response
async def ws_record(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send one clean of a vacuum with its timeline.

    Unless ``fetch`` is false, what the history lacks of it is read from the robot
    first, where that is possible now.
    """
    manager = require_manager(hass, connection, msg)
    if manager is None:
        return
    record_id = msg["record_id"]
    try:
        record = await manager.async_get_record(record_id, msg["fetch"])
    except RecordNotListed:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Record not found"
        )
        return
    if record is None:
        connection.send_error(
            msg["id"], ERR_UNAVAILABLE, "Record not available now; try again later"
        )
        return
    entry = HistoryEntry(record_id, record)
    links = connection_links(hass, connection)
    connection.send_result(
        msg["id"],
        record_payload(entry, manager.source.supports_dust_count)
        | timeline_payload(manager, entry)
        | {"past_map": past_map_payload(manager, record_id, links)},
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_RECORD_MAP,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Required("record_id"): int,
        probatio.Optional("fetch", default=True): bool,
    }
)
@websocket_api.async_response
async def ws_record_map(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send where the map of a past clean stands, asking the robot if it may.

    Unless ``fetch`` is false, a map that is not kept yet is read from the robot,
    where that is possible now. The picture itself never goes over the
    websocket: the answer has the link to it.
    """
    # A vacuum that is not loaded (a reload, say) is no answer about the map.
    manager = require_manager(hass, connection, msg, ERR_UNAVAILABLE)
    if manager is None:
        return
    record_id = msg["record_id"]
    if manager.history.get(record_id) is None:
        _LOGGER.debug(
            "record_map of %s refused: record not in the history", msg["entity_id"]
        )
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Record not found"
        )
        return
    answer = await manager.async_past_map(record_id, msg["fetch"])
    if answer.status == "busy":
        _LOGGER.debug("record_map of %s refused: %s", msg["entity_id"], answer.reason)
        connection.send_error(
            msg["id"], ERR_BUSY, f"No map of this clean now: {answer.reason}"
        )
        return
    links = connection_links(hass, connection)
    connection.send_result(msg["id"], past_map_payload(manager, record_id, links))


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_RECORD_DRAWING,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Required("record_id"): int,
    }
)
@websocket_api.async_response
async def ws_record_drawing(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the kept map of a past clean or patrol for the card to draw.

    Read-only, out of what is kept beside its picture: the robot is never asked.
    """
    manager = require_manager(hass, connection, msg, ERR_UNAVAILABLE)
    if manager is None:
        return
    record_id = msg["record_id"]
    if manager.history.get(record_id) is None:
        _LOGGER.debug(
            "record_drawing of %s refused: record not in the history", msg["entity_id"]
        )
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Record not found"
        )
        return
    view = await manager.async_record_drawing(record_id)
    connection.send_result(msg["id"], record_drawing_payload(view))


def _fraction(value: object) -> float:
    """A fraction of the map's picture, 0 to 1; a boolean or a text is none."""
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not 0 <= value <= 1
    ):
        raise probatio.Invalid("not a fraction from 0 to 1")
    return float(value)


def integer(value: object) -> int:
    """An integer; a boolean, a text or a float is none."""
    if type(value) is not int:
        raise probatio.Invalid("not an integer")
    return value


def _ids(value: list[int]) -> list[int]:
    if len(set(value)) != len(value):
        raise probatio.Invalid("a room twice")
    return value


def _area(value: list[int]) -> list[int]:
    """An added area in the robot's mm: whole cells, the lower left corner first."""
    if any(mm % MM_PER_CELL for mm in value):
        raise probatio.Invalid("not in whole cells")
    x1, y1, x2, y2 = value
    if not (x1 < x2 and y1 < y2):
        raise probatio.Invalid("corners not in order")
    return value


# The fields of each action, bounded; a field of another action is refused.
# The last values of a mode button, as the card kept them: the codes of the
# robot's suction (101-110), water (200-250) and route (300-306).
_LAST = probatio.Schema(
    {
        probatio.Optional("fan"): probatio.All(
            integer, probatio.Range(min=101, max=110)
        ),
        probatio.Optional("water"): probatio.All(
            integer, probatio.Range(min=200, max=250)
        ),
        probatio.Optional("route"): probatio.All(
            integer, probatio.Range(min=300, max=306)
        ),
    }
)
_REPEAT = probatio.All(integer, probatio.Range(min=1, max=3))
# A map flag: 63 is the robot's "no map" (``NO_MAP``), so a real one is below.
_MAP = probatio.All(integer, probatio.Range(min=0, max=NO_MAP - 1))
# The ``version`` of ``map_rooms``: 16 lowercase hexadecimal digits.
_MAP_ROOMS_VERSION = cv.matches_regex(r"[0-9a-f]{16}\Z")
# The ``version`` of ``room_settings``, of the same form.
_SETTINGS_VERSION = _MAP_ROOMS_VERSION
_ROOM_ID = probatio.All(integer, probatio.Range(min=1, max=MAX_ROOM_ID))
# Drawn on the picture; their size and place are the row's to check.
_ZONES = probatio.All(
    [probatio.ExactSequence([_fraction] * 4)],
    probatio.Length(min=1, max=MAX_ZONES),
)
# The settings of a room, or of the zones. The codes are the row's to check: a room
# may keep one no mode offers.
_ROOM_VALUES = {
    probatio.Required("mode"): probatio.All(str, probatio.Length(min=1, max=64)),
    probatio.Required("fan"): integer,
    probatio.Required("water"): integer,
    # None on a robot without routes.
    probatio.Required("route"): probatio.Any(None, integer),
    probatio.Required("passes"): integer,
}
# Home Assistant logs what a schema refuses: these hold types and bounds only, the rest
# is the row's to refuse.
_SCHEDULE_ID = probatio.All(str, probatio.Length(min=1, max=MAX_ID_LENGTH))
_SCHEDULE_PLACE = probatio.Any(
    # Said in so many words, so that no missing room ever means it.
    probatio.Schema({probatio.Required("kind"): "whole_home"}),
    probatio.Schema(
        {
            probatio.Required("kind"): "rooms",
            probatio.Required("map"): _MAP,
            # The version of the grid the rooms were chosen on.
            probatio.Required("map_rooms_version"): _MAP_ROOMS_VERSION,
            probatio.Required("segments"): probatio.All(
                [_ROOM_ID], probatio.Length(min=1, max=MAX_ROOM_ID)
            ),
        }
    ),
)
_TIME_OF_DAY = r"(?:[01][0-9]|2[0-3]):[0-5][0-9]"


def _days_or_date(value: dict[str, Any]) -> dict[str, Any]:
    """A schedule runs on days of the week or once: never both, nor neither."""
    if ("days" in value) is ("date" in value):
        raise probatio.Invalid("not one of days and date")
    return value


CONTROL_FIELDS: dict[str, probatio.Schema] = {
    "set_setting": probatio.Schema(
        {
            probatio.Required("setting"): probatio.In(SETTING_KEYS),
            probatio.Required("option"): probatio.All(
                str, probatio.Length(min=1, max=64)
            ),
            probatio.Optional("last"): _LAST,
        }
    ),
    "rooms": probatio.Schema(
        {
            probatio.Required("map"): _MAP,
            # The version of the grid the rooms were chosen on (``map_rooms``).
            probatio.Required("map_rooms_version"): _MAP_ROOMS_VERSION,
            probatio.Required("segments"): probatio.All(
                [_ROOM_ID],
                probatio.Length(min=1, max=MAX_ROOM_ID),
                _ids,
            ),
            probatio.Required("repeat"): _REPEAT,
        }
    ),
    "zones": probatio.Schema(
        {
            probatio.Required("map"): _MAP,
            # The version of the grid and frame the zones were drawn on.
            probatio.Required("map_rooms_version"): _MAP_ROOMS_VERSION,
            probatio.Required("zones"): _ZONES,
            probatio.Required("repeat"): _REPEAT,
        }
    ),
    "reset_part": probatio.Schema(
        {probatio.Required("part"): probatio.In(PART_FIELDS)}
    ),
    "order": probatio.Schema(
        {
            probatio.Required("map"): _MAP,
            # The version of the grid the rooms were put in order on.
            probatio.Required("map_rooms_version"): _MAP_ROOMS_VERSION,
            # In their order; none clears it.
            probatio.Required("segments"): probatio.All(
                [_ROOM_ID], probatio.Length(max=MAX_ORDER_ROOMS), _ids
            ),
        }
    ),
    "set_room_settings": probatio.Schema(
        {
            probatio.Required("map"): _MAP,
            # The version of the grid the rooms were shown on.
            probatio.Required("map_rooms_version"): _MAP_ROOMS_VERSION,
            # The version of the settings that were shown (``room_settings``).
            probatio.Required("settings_version"): _SETTINGS_VERSION,
            probatio.Required("rooms"): probatio.All(
                [probatio.Schema({probatio.Required("id"): _ROOM_ID} | _ROOM_VALUES)],
                # A room twice is the row's to refuse: Home Assistant logs what the
                # schema refuses, here the whole list.
                probatio.Length(min=1, max=MAX_ROOM_ID),
            ),
        }
    ),
    "reset_room_settings": probatio.Schema(
        {
            probatio.Required("map"): _MAP,
            # The version of the grid the rooms were shown on.
            probatio.Required("map_rooms_version"): _MAP_ROOMS_VERSION,
            # The version of the settings the user saw and agreed to delete.
            probatio.Required("settings_version"): _SETTINGS_VERSION,
        }
    ),
    "custom_rooms": probatio.Schema(
        {
            probatio.Required("map"): _MAP,
            # The version of the grid the rooms were chosen on.
            probatio.Required("map_rooms_version"): _MAP_ROOMS_VERSION,
            # The version of the settings that were shown (``room_settings``).
            probatio.Required("settings_version"): _SETTINGS_VERSION,
            # In the order they are cleaned.
            probatio.Required("segments"): probatio.All(
                [_ROOM_ID], probatio.Length(min=1, max=MAX_ROOM_ID), _ids
            ),
        }
    ),
    "custom_zones": probatio.Schema(
        {
            probatio.Required("map"): _MAP,
            # The version of the grid and frame the zones were drawn on.
            probatio.Required("map_rooms_version"): _MAP_ROOMS_VERSION,
            probatio.Required("zones"): _ZONES,
            # One set for all of them.
            probatio.Required("settings"): probatio.Schema(_ROOM_VALUES),
        }
    ),
    "set_device_setting": probatio.Schema(
        {
            probatio.Required("group"): probatio.In(
                sorted({setting.group for setting in DEVICE_SETTINGS})
            ),
            probatio.Required("setting"): probatio.In(
                [setting.key for setting in DEVICE_SETTINGS]
            ),
            probatio.Required("option"): probatio.All(
                str, probatio.Length(min=1, max=64)
            ),
            # A time of day, 00:00 to 23:59, or a period of two (22:00-07:00). Which
            # setting and option takes which is the row's to check.
            probatio.Optional("time"): cv.matches_regex(
                rf"{_TIME_OF_DAY}(?:-{_TIME_OF_DAY})?\Z"
            ),
        }
    ),
    "whole_home": probatio.Schema({}),
    "clean_tray": probatio.Schema({}),
    "drain_tank": probatio.Schema({}),
    "back_to_clean": probatio.Schema({}),
    "switch_schedule": probatio.Schema(
        {
            probatio.Required("schedule"): _SCHEDULE_ID,
            probatio.Required("on"): bool,
            # As shown; one in a shape we do not know has an empty one.
            probatio.Required("version"): probatio.Any("", _SETTINGS_VERSION),
        }
    ),
    "delete_schedule": probatio.Schema({probatio.Required("schedule"): _SCHEDULE_ID}),
    "save_schedule": probatio.Schema(
        probatio.All(
            {
                # Of a new one the id it is to get.
                probatio.Required("schedule"): _SCHEDULE_ID,
                # As shown; ``None`` for a new one.
                probatio.Required("version"): probatio.Any(None, _SETTINGS_VERSION),
                probatio.Required("time"): cv.matches_regex(rf"{_TIME_OF_DAY}\Z"),
                # 0 is Sunday.
                probatio.Optional("days"): probatio.All(
                    [probatio.All(integer, probatio.Range(min=0, max=6))],
                    probatio.Length(min=1, max=7),
                ),
                # Of one that runs once, as the user saw it (2026-12-25).
                probatio.Optional("date"): probatio.All(
                    str, probatio.Length(min=10, max=10)
                ),
                probatio.Required("place"): _SCHEDULE_PLACE,
                probatio.Required("values"): probatio.Schema(_ROOM_VALUES),
            },
            _days_or_date,
        )
    ),
    "skip": probatio.Schema(
        {
            # The place the card shows: a room, or an area added during the clean.
            probatio.Required("place"): probatio.All(
                integer, probatio.Range(min=1, max=MAX_PLACE_ID)
            ),
        }
    ),
    "add_area": probatio.Schema(
        {
            probatio.Required("map"): _MAP,
            probatio.Required("area"): probatio.All(
                probatio.ExactSequence([integer] * 4), _area
            ),
        }
    ),
}
# What every control has; the rest is the action's.
_CONTROL_BASE = ("id", "type", "entity_id", "action")
# The actions that change a schedule, for whom the vacuum's own settings are open.
SCHEDULE_ACTIONS: Final = frozenset(
    {"switch_schedule", "delete_schedule", "save_schedule"}
)


def check_fields(
    schemas: Mapping[str, probatio.Schema], base: Collection[str]
) -> Callable[[dict[str, Any]], dict[str, Any]]:
    """A check of a message's fields by the schema of its action.

    ``base``: the fields that a message of every action has.
    """

    def check(msg: dict[str, Any]) -> dict[str, Any]:
        fields = {key: value for key, value in msg.items() if key not in base}
        checked: dict[str, Any] = schemas[msg["action"]](fields)
        return {key: msg[key] for key in base if key in msg} | checked

    return check


@websocket_api.websocket_command(
    probatio.All(
        probatio.Schema(
            {
                probatio.Required("type"): COMMAND_CONTROL,
                probatio.Required("entity_id"): cv.entity_id,
                probatio.Required("action"): probatio.In(ACTIONS),
            },
            extra=probatio.ALLOW_EXTRA,
        ),
        check_fields(CONTROL_FIELDS, _CONTROL_BASE),
    )
)
@websocket_api.async_response
async def ws_control(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Answer a user's control of a vacuum: checked against the allowlist.

    Every answer is a result with its code (``ok`` and the refusals alike), so
    that the card tells them apart without reading a message. Only a malformed
    request is an error (Home Assistant's ``invalid_format``). A control that goes by
    the settings of each room is answered with them, as ``ws_room_settings`` does, when
    they are known after it, and a save of a schedule with what it read last of it
    (``schedule``). A setting or a schedule that the user may not change, or the
    deletion of the settings of all rooms that the user may not do, is refused here,
    before the control: no wait, no read, nothing sent. Whether a schedule that starts
    no clean may be turned on shows only when it is read, so its row gets the right
    with the request.
    """
    manager = _find_manager(hass, msg["entity_id"])
    if manager is None:
        _LOGGER.debug("control of %s: no vacuum found", msg["entity_id"])
        connection.send_result(msg["id"], ControlResult("unavailable").payload())
        return
    locked = locked_groups(manager, connection)
    of_schedule = msg["action"] in SCHEDULE_ACTIONS
    # Of the other actions only that of a setting has a group.
    group = ROBOT_GROUP if of_schedule else msg.get("group")
    if group in locked or (
        msg["action"] == "reset_room_settings" and not may_reset_rooms(connection)
    ):
        _LOGGER.debug(
            "Control %s of %s: refused (%s)",
            msg["action"],
            short_id(manager.duid),
            ADMINS_ONLY,
        )
        connection.send_result(
            msg["id"], ControlResult("refused", ADMINS_ONLY).payload()
        )
        return
    data = {key: value for key, value in msg.items() if key not in _CONTROL_BASE}
    if of_schedule:
        data["may_turn_on_other"] = CAMERA_GROUP not in locked
    result = await async_control(manager, msg["action"], data)
    payload = result.payload()
    if result.room_settings is not None:
        settings = _room_settings_now(manager, result.room_settings)
        if settings["code"] == "ok":
            payload["room_settings"] = settings
    if result.found == "gone":
        payload["schedule"] = None
    elif (
        result.found is not None
        and (entry := manager.schedule_entry(result.found)) is not None
    ):
        payload["schedule"] = _schedule_payload(
            entry, can_turn_on_other=CAMERA_GROUP not in locked
        )
    connection.send_result(msg["id"], payload)


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_READ_CLEANING,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_read_cleaning(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Read the robot's cleaning sequence for the cleaning settings of the card.

    Read-only, on the card's request as it shows the settings: one
    ``get_status``, only for a model with vac then mop, and not again within
    seconds. The answer has the outcome (``read``) and the settings as the live
    payload has them now; a change is also pushed to live subscribers.
    """
    manager = _find_manager(hass, msg["entity_id"])
    if manager is None:
        _LOGGER.debug("read_cleaning of %s: no vacuum found", msg["entity_id"])
        connection.send_result(msg["id"], {"read": "unavailable", "cleaning": None})
        return
    read = await manager.async_read_cleaning()
    connection.send_result(
        msg["id"], {"read": read, "cleaning": cleaning_payload(manager.live.cleaning)}
    )


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_CLEAN_ORDER,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_clean_order(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Read the cleaning order of the rooms of the current map.

    Read-only, on a client's request only: one ``get_clean_sequence``, or the
    order known from the last seconds. The answer is a code, with the map and
    the rooms only when the order is known: a read that failed is no empty one.
    """
    manager = _find_manager(hass, msg["entity_id"])
    if manager is None:
        _LOGGER.debug("clean_order of %s: no vacuum found", msg["entity_id"])
        answer = CleanOrderAnswer("unavailable")
    else:
        answer = await manager.async_read_clean_order()
    connection.send_result(msg["id"], clean_order_payload(answer))


def _features_now(manager: VacuumManager, what: str) -> ControlFeatures | None:
    """The features of the vacuum, ``None`` when they cannot be read.

    ``what`` they are for, for the log.
    """
    try:
        return manager.source.features()
    except Exception as err:
        _LOGGER.debug(
            "%s of %s: features not read: %s",
            what,
            short_id(manager.duid),
            type(err).__name__,
        )
        return None


def _room_settings_now(
    manager: VacuumManager, answer: RoomSettingsAnswer
) -> dict[str, Any]:
    """The settings of each room for the card, for the vacuum and its map of now."""
    features = _features_now(manager, "Room settings")
    return room_settings_payload(answer, features, manager.map_rooms)


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_ROOM_SETTINGS,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_room_settings(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Read the settings of each room of the current map.

    Read-only, on a client's request only: one ``get_customize_clean_mode``, or the
    settings known from the last seconds. The answer is a code, with the rooms only
    when the settings are known: a read that failed is no room without its own.
    """
    manager = _find_manager(hass, msg["entity_id"])
    if manager is None:
        _LOGGER.debug("room_settings of %s: no vacuum found", msg["entity_id"])
        connection.send_result(msg["id"], {"code": "unavailable"})
        return
    answer = await manager.async_read_room_settings()
    connection.send_result(msg["id"], _room_settings_now(manager, answer))


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_ROOM_ADVICE,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@callback
def ws_room_advice(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send settings to suggest for each room of the current map.

    Worked out of what is kept: nothing goes to the robot, nothing is stored and no
    control is held up. Whoever takes them sends ``set_room_settings``. The answer is a
    code, with the rooms only when their settings were read for the map of now
    (``room_settings``) and no clean is open.
    """
    manager = _find_manager(hass, msg["entity_id"])
    if manager is None:
        _LOGGER.debug("room_advice of %s: no vacuum found", msg["entity_id"])
        connection.send_result(msg["id"], {"code": "unavailable"})
        return
    features = _features_now(manager, "Room advice")
    advice = None
    if features is not None and features.room_settings:
        advice = manager.room_advice(features)
    answer = manager.room_settings_answer()
    connection.send_result(msg["id"], room_advice_payload(advice, features, answer))


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_MAP_ROOMS,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_map_rooms(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the rooms and the frame of the current map.

    Read-only: it sends what the last core update left in the manager (nothing
    is read from the robot). The card asks when ``map_rooms_version`` of
    the live payload changes, and a few times again after no rooms, as after a
    reload; it is never pushed. ``null`` for a rotated map or without the
    map's bytes.
    """
    manager = require_manager(hass, connection, msg)
    if manager is not None:
        connection.send_result(msg["id"], map_rooms_payload(manager.map_rooms))


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_MAP_DRAWING,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_map_drawing(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send the whole map for the card to draw.

    Read-only, as ``map_rooms``: what the last core update left in the manager. The card
    asks when ``map_drawing`` of the live payload changes; it is never pushed.
    """
    manager = require_manager(hass, connection, msg)
    if manager is not None:
        connection.send_result(msg["id"], map_drawing_payload(manager.map_view))


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_REFRESH,
        probatio.Required("entity_id"): cv.entity_id,
    }
)
@websocket_api.async_response
async def ws_refresh(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Run core's refresh of the vacuum once, a few seconds after a call of the card.

    Not a request of ours and sends no command: core's own poll, brought
    forward, at most once per vacuum every ``STATE_REFRESH_SPACING_SECONDS``.
    It is read-only only while core holds every map of the robot (else its map
    refresh at a change of state could switch the maps), so without that it is
    refused as ``unavailable``. The answer is a code only: ``ok``, ``busy`` or
    ``unavailable``.
    """
    manager = _find_manager(hass, msg["entity_id"])
    if manager is None:
        _LOGGER.debug("refresh of %s: no vacuum found", msg["entity_id"])
        connection.send_result(msg["id"], {"code": "unavailable"})
        return
    connection.send_result(msg["id"], {"code": await manager.async_refresh_state()})


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_DEVICE_SETTINGS,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Required("group"): probatio.In(
            sorted({setting.group for setting in DEVICE_SETTINGS})
        ),
        probatio.Optional("row"): probatio.All(str, probatio.Length(min=1, max=64)),
    }
)
@callback
def ws_device_settings(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Start the reads of the settings of a group that core does not have.

    Read-only, on a client's request only. The answer is a code, given before the
    reads: the rows and their values come with the live payload. ``row``: only
    the read of that row, which failed or never went.
    """
    manager = _find_manager(hass, msg["entity_id"])
    if manager is None:
        _LOGGER.debug("device_settings of %s: no vacuum found", msg["entity_id"])
        connection.send_result(msg["id"], {"code": "unavailable"})
        return
    code = manager.async_read_device_settings(msg["group"], msg.get("row"))
    connection.send_result(msg["id"], {"code": code})


@websocket_api.websocket_command(
    {
        probatio.Required("type"): COMMAND_SCHEDULES,
        probatio.Required("entity_id"): cv.entity_id,
        probatio.Required("panel"): probatio.In(get_args(SchedulePanel.__value__)),
    }
)
@callback
def ws_schedules(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Start the reads of the schedules that the vacuum keeps.

    Read-only, on a client's request only. The answer is given before the reads: a
    code, and what a schedule that is saved may be. The schedules come with the live
    payload. ``panel``: the part of the card that shows them, which decides how old they
    may be.
    """
    manager = _find_manager(hass, msg["entity_id"])
    if manager is None:
        _LOGGER.debug("schedules of %s: no vacuum found", msg["entity_id"])
        connection.send_result(msg["id"], {"code": "unavailable"})
        return
    code = manager.async_read_schedules(msg["panel"])
    if code not in {"ok", "busy"}:
        connection.send_result(msg["id"], {"code": code})
        return
    features = _features_now(manager, "Schedules")
    on_robot = manager.source.schedules_on_robot()
    connection.send_result(
        msg["id"], schedules_answer_payload(code, features, on_robot=on_robot)
    )


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    """Register the commands (once per Home Assistant start)."""
    websocket_api.async_register_command(hass, ws_live)
    websocket_api.async_register_command(hass, ws_subscribe_live)
    websocket_api.async_register_command(hass, ws_history)
    websocket_api.async_register_command(hass, ws_subscribe_history)
    websocket_api.async_register_command(hass, ws_subscribe_statistics)
    websocket_api.async_register_command(hass, ws_record)
    websocket_api.async_register_command(hass, ws_record_map)
    websocket_api.async_register_command(hass, ws_record_drawing)
    websocket_api.async_register_command(hass, ws_control)
    websocket_api.async_register_command(hass, ws_read_cleaning)
    websocket_api.async_register_command(hass, ws_clean_order)
    websocket_api.async_register_command(hass, ws_room_settings)
    websocket_api.async_register_command(hass, ws_room_advice)
    websocket_api.async_register_command(hass, ws_map_rooms)
    websocket_api.async_register_command(hass, ws_map_drawing)
    websocket_api.async_register_command(hass, ws_refresh)
    websocket_api.async_register_command(hass, ws_device_settings)
    websocket_api.async_register_command(hass, ws_schedules)
