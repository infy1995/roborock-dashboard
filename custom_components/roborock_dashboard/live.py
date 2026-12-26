"""The live state of a clean: what listeners receive and which events are new."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from roborock import RoborockDockErrorCode, RoborockErrorCode
from roborock.data.v1.v1_code_mappings import RoborockDockTypeCode

from .activity import is_clean_open, read_attr
from .notes import StatusNotes
from .parsing import (
    CleanTimeline,
    CleanTimelineEvent,
    CleanTimelineEventType,
    MapLimits,
    MapObstacles,
)
from .parsing.clean_modes import CleaningSettings
from .parsing.device_settings import DeviceBlock
from .parsing.dock_task import DockActionRefusal, DockTask
from .parsing.room_settings import RoomValues
from .parsing.schedules import ScheduleEdit, ScheduleKind, TurnOnBlock, When
from .parsing.timers import TimerStatus


@dataclass(frozen=True)
class ActionFeatures:
    """Which actions of the card this robot has; no request.

    ``order``: it keeps a cleaning order of the rooms. ``skip`` and
    ``add_area``: during a clean it skips the place it cleans, and takes one more
    area. ``room_settings``: it keeps settings of each room, and ``custom_start``:
    chosen rooms can be started with them.
    """

    order: bool = False
    skip: bool = False
    add_area: bool = False
    room_settings: bool = False
    custom_start: bool = False


# Where the value of a row stands: ``ready`` (known), ``reading`` (asked, none
# yet), ``unread`` (the read failed or found no turn) and ``unasked`` (no client
# asked since the start).
type DeviceRowStatus = Literal["ready", "reading", "unread", "unasked"]


@dataclass(frozen=True)
class DeviceRow:
    """One setting of the vacuum as the card shows it: the robot's codes as texts.

    ``options``: what may be chosen now; none without a value. ``time``: the time
    of day a drying schedule has. ``blocked``: why it cannot be changed now; ``None``
    when nothing is against it.
    """

    group: str
    key: str
    status: DeviceRowStatus
    value: str | None = None
    options: tuple[str, ...] = ()
    time: str | None = None
    blocked: DeviceBlock | None = None


@dataclass(frozen=True)
class DockAction:
    """A job of the dock that this robot can be told to do.

    ``blocked``: why not now, by core's status; ``None`` when nothing is against it.
    """

    key: DockTask
    blocked: DockActionRefusal | None = None


# Where the schedules of the vacuum stand: ``unasked`` (not read since the start, or
# what was read is in doubt), ``reading``, ``ready``, ``unread`` (not read in full, so
# nothing of them is known) and ``app`` (the robot keeps them in the Roborock app).
type ScheduleStatus = Literal["unasked", "reading", "ready", "unread", "app"]


@dataclass(frozen=True)
class NextClean:
    """The clean the vacuum starts next by itself."""

    id: str
    # Naive, the vacuum's wall time.
    run: datetime
    # 0: today, for the vacuum.
    days_ahead: int


@dataclass(frozen=True)
class ScheduleRoom:
    """A room of a schedule, by the names of the map the schedule is for."""

    id: int
    name: str | None
    # ``None``: another map than the current one, or its rooms are not known.
    on_map: bool | None


@dataclass(frozen=True)
class ScheduleEntry:
    """One schedule of the vacuum as the card shows it."""

    id: str
    # Another one after any change of it; empty for one in a shape we do not know.
    version: str
    # ``None``: a shape we do not know.
    state: TimerStatus | None
    kind: ScheduleKind
    # ``None``: a time we cannot read.
    when: When | None = None
    map: int | None = None
    map_name: str | None = None
    # None at all for the whole home; ``None``: not understood.
    rooms: tuple[ScheduleRoom, ...] | None = None
    values: RoomValues | None = None
    edit: ScheduleEdit = "none"
    # Why it cannot be turned on; ``None`` also for one that is on or in a shape we do
    # not know. Who asks is not known here.
    blocked: TurnOnBlock | None = None


@dataclass(frozen=True)
class ScheduleView:
    """The schedules of the vacuum as the card shows them.

    ``next``: not told while a clean runs, nor without the zone of the vacuum.
    ``uncounted``: how many more may start by themselves at a time we cannot tell.
    ``entries``: as last read; none also when they are not known, so ``status``
    tells whether there are any.
    """

    status: ScheduleStatus
    next: NextClean | None = None
    uncounted: int = 0
    zone: str | None = None
    # Whether the vacuum's clock differs from Home Assistant's.
    zone_differs: bool = False
    entries: tuple[ScheduleEntry, ...] = ()


@dataclass(frozen=True)
class DrawnMap:
    """Which drawing of the map there is: what makes the card ask for it."""

    # ``MapView.version``: another one for any other answer, also as the route grows.
    version: str
    # The flag of its map.
    map: int


@dataclass
class LiveClean:
    """What is known about the clean in progress (or the last one)."""

    active: bool = False
    supports_live: bool = False
    timeline: CleanTimeline = field(default_factory=lambda: CleanTimeline(None, []))
    last_event: CleanTimelineEvent | None = None
    state: str | None = None
    battery: int | None = None
    area_m2: float | None = None
    duration_s: int | None = None
    room_id: int | None = None
    rooms: dict[int, str] = field(default_factory=dict)
    # The entity id of core's image entity of the current map, if known.
    map_entity: str | None = None
    # Whether it is only the last map told before a patrol, kept for its picture on
    # patrol and for a while after it.
    map_before_patrol: bool = False
    # The obstacles on the current map, also without an entity of it, if they can be
    # placed on its picture.
    obstacles: MapObstacles | None = None
    # The version of the rooms of that map (``MapRooms.version``), ``None``
    # without them; the card asks for the grid when it changes.
    map_rooms_version: str | None = None
    # The rooms of a room clean that runs, on those rooms (block 11 of the same
    # map), sorted; ``None`` for any other clean or none.
    task_rooms: tuple[int, ...] | None = None
    # The no-go zones, the no-mop zones and the walls of the same map; ``None`` when
    # they are not known, which is not the same as none.
    map_limits: MapLimits | None = None
    # The drawing of the map, also the one held from before a patrol; ``None``
    # when there is none to give. The card asks for it when it changes.
    map_drawing: DrawnMap | None = None
    # Whether core reports a clean that is not complete. Unlike ``active``, never
    # for a clean seen from the state or our start only: core's start resumes it.
    clean_open: bool = False
    # Core's ``in_returning``: its start then sends the robot to the dock.
    returning: bool = False
    # Whose error the library does not know: ``vacuum``, ``dock``, in this order.
    unknown_errors: tuple[str, ...] = ()
    # Whether the dock has a cleaning tray (the library's dock features): the
    # card then calls the dock strainer the tray.
    dock_tray: bool = False
    # Why the robot goes to its dock (core's ``back_type``: 1 wash, 4 empty,
    # 5 charge; any other value, such as 0 or -1, gives no reason the card
    # names); ``None`` when not reported.
    back_type: int | None = None
    # What the dock does while the state says washing the mop: it cleans its tray
    # or drains the robot's tank; ``None`` for a wash of the mop, for no such work
    # and while it is not known.
    dock_task: DockTask | None = None
    # The actions this robot has, from the library's features.
    control_features: ActionFeatures = ActionFeatures()
    # The cleaning settings as the card shows them, once core read the status.
    cleaning: CleaningSettings | None = None
    # The settings of the vacuum and its dock, in the card's order.
    device_settings: tuple[DeviceRow, ...] = ()
    # The jobs of the dock this robot can be told to do.
    dock_actions: tuple[DockAction, ...] = ()
    # What Now says that is no fault.
    notes: StatusNotes = field(default_factory=StatusNotes)
    # The schedules of the vacuum; ``None`` when it has no list of them to read.
    schedules: ScheduleView | None = None


def _unknown_errors(status: Any) -> tuple[str, ...]:
    """Name whose error has a code the library lacks (its member ``unknown``).

    Home Assistant shows such an error and one not reported yet (``None``) with
    the same state. A dock without errors has none, as in core's sensor.
    """
    errors = []
    if read_attr(status, "error_code") == RoborockErrorCode.unknown:
        errors.append("vacuum")
    if (
        read_attr(status, "dock_error_status") == RoborockDockErrorCode.unknown
        and read_attr(status, "dock_type") != RoborockDockTypeCode.o0_dock
    ):
        errors.append("dock")
    return tuple(errors)


def status_fields(status: Any, active: bool, unconfirmed: bool) -> dict[str, Any]:
    """Read the fields of ``LiveClean`` that come from core's status trait.

    ``active`` is whether a clean is in progress, ``unconfirmed`` whether core
    does not report that clean yet: its area and time are then still those of the
    previous clean.
    """
    name = read_attr(read_attr(status, "state"), "name")
    battery = read_attr(status, "battery")
    area = read_attr(status, "clean_area")
    duration = read_attr(status, "clean_time")
    back_type = read_attr(status, "back_type")
    return {
        "active": active,
        "state": name if isinstance(name, str) else None,
        "battery": battery if isinstance(battery, int) else None,
        # Core reports the area in mm2.
        "area_m2": (
            round(area / 1_000_000, 1)
            if isinstance(area, int | float) and not unconfirmed
            else None
        ),
        "duration_s": (
            duration if isinstance(duration, int) and not unconfirmed else None
        ),
        "clean_open": is_clean_open(status),
        "returning": read_attr(status, "in_returning") == 1,
        "unknown_errors": _unknown_errors(status),
        "back_type": back_type if isinstance(back_type, int) else None,
    }


def cleaning_values(
    status: Any,
) -> tuple[int | None, int | None, int | None, int | None]:
    """Read the suction, water, route and passes codes of core's status trait.

    Public fields that every poll refreshes; one that is not an integer is
    ``None``.
    """

    def code(name: str) -> int | None:
        value = read_attr(status, name)
        return value if type(value) is int else None

    return (
        code("fan_power"),
        code("water_box_mode"),
        code("mop_mode"),
        code("repeat"),
    )


def _status_code(status: Any, name: str) -> int | None:
    """Read a code of core's status trait; ``None`` when it is not an integer."""
    value = read_attr(status, name)
    return int(value) if isinstance(value, int) else None


def dock_work_codes(status: Any) -> tuple[int | None, int | None]:
    """Read the codes of ``state`` and ``wash_status`` of core's status trait.

    ``wash_status`` comes only with core's polls, the state also with a push, so
    it may be older than the state. One that is not an integer is ``None``.
    """
    return _status_code(status, "state"), _status_code(status, "wash_status")


def dock_action_codes(status: Any) -> tuple[int | None, int | None, int | None]:
    """Read ``state``, ``in_cleaning`` and ``dss`` of core's status trait.

    What ``action_refusal`` judges by; one that is not an integer is ``None``.
    """
    return (
        _status_code(status, "state"),
        _status_code(status, "in_cleaning"),
        _status_code(status, "dss"),
    )


def current_room(timeline: CleanTimeline) -> int | None:
    """Return the room being cleaned: entered or started and not yet ended."""
    room: int | None = None
    for event in timeline.events:
        if event.event_type in (
            CleanTimelineEventType.segment_enter,
            CleanTimelineEventType.segment_clean_start,
        ):
            room = event.segment_id
        elif (
            event.event_type is CleanTimelineEventType.segment_clean_end
            and event.segment_id == room
        ):
            room = None
    return room


class HandledEvents:
    """Which events of the live timeline were handled already."""

    def __init__(self) -> None:
        # The clean whose events were handled and how many of them. Kept when
        # ``LiveClean.timeline`` is cleared, as the robot may answer with it again.
        self.seen: tuple[int | None, int] = (None, 0)
        # Events found when the manager starts mid-clean are not fired.
        self.baseline_pending = False
        # Another timeline whose events were handled too: the one the robot
        # began for a start of ours that was dropped (``put_back``).
        self._aside: tuple[int | None, int] | None = None

    def put_back(self, seen: tuple[int | None, int]) -> None:
        """Go back to the events handled before a dropped start of ours.

        Those of the timeline that start began stay handled too, so that
        neither is fired again.
        """
        if self.seen[0] == seen[0]:
            # The same timeline grew meanwhile: those events stay handled too.
            seen = (seen[0], max(seen[1], self.seen[1]))
        elif self.seen[0] is not None:
            # May stay set after a second drop: it only skips handled events.
            self._aside = self.seen
        self.seen = seen

    def take_new(self, timeline: CleanTimeline) -> tuple[CleanTimelineEvent, ...]:
        """Return the events not handled yet and remember them as handled."""
        begin, count = self.seen
        aside = self._aside
        if aside is not None and timeline.begin == aside[0] != begin:
            begin, count = aside
            self._aside = None
        if timeline.begin != begin or len(timeline.events) < count:
            # A new clean, or a list that was rebuilt shorter: all of it is new.
            count = 0
        if self.baseline_pending:
            self.baseline_pending = False
            count = len(timeline.events)
        # An empty answer names no clean: keep what is known about the last one.
        if timeline.begin is not None:
            self.seen = (timeline.begin, len(timeline.events))
        return tuple(timeline.events[count:])

    def keep_old(self, timeline: CleanTimeline) -> None:
        """Remember an ignored old timeline, if none is known, so it never fires.

        A baseline that is pending stays pending for the clean's own timeline.
        """
        if self.seen[0] is None:
            self.seen = (timeline.begin, len(timeline.events))
