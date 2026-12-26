"""The passes of the rooms of a clean, worked out of its timeline.

The robot tells when it starts a room (event 42), but not always when it ends it
(43): a clean of the whole home has only the next room (41, 42) and the end of the
task (12). In between it may drive to its dock, wash, charge or be paused, so the
time of a pass is that of the states in which the robot cleans.

Pure functions of the events; nothing here logs.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from roborock import RoborockStateCode

from .enums import CleanTimelineEventType, CleanTimelineField
from .models import CleanTimelineEvent

# States of a robot that cleans.
CLEANING_STATES: Final = frozenset(
    {
        RoborockStateCode.cleaning,
        RoborockStateCode.spot_cleaning,
        RoborockStateCode.zoned_cleaning,
        RoborockStateCode.segment_cleaning,
        RoborockStateCode.robot_status_mopping,
        RoborockStateCode.clean_mop_cleaning,
        RoborockStateCode.clean_mop_mopping,
        RoborockStateCode.segment_mopping,
        RoborockStateCode.segment_clean_mop_cleaning,
        RoborockStateCode.segment_clean_mop_mopping,
        RoborockStateCode.zoned_mopping,
        RoborockStateCode.zoned_clean_mop_cleaning,
        RoborockStateCode.zoned_clean_mop_mopping,
    }
)
# The numbers a room can have on a map. The timeline names other places like rooms,
# as an added area.
ROOM_IDS: Final = range(1, 32)
# Within a room the robot also drives to a place of it.
_COUNTED_STATES = CLEANING_STATES | {RoborockStateCode.going_to_target}
# The states whose meaning we know: ``unknown`` stands for the others.
_KNOWN_STATES = frozenset(RoborockStateCode) - {RoborockStateCode.unknown}
# The robot also tells the end of the room it is in right before a task that the user
# ends, so such an end does not say that the room was finished.
_END_SECONDS = 10

_T = CleanTimelineEventType
_F = CleanTimelineField


@dataclass(frozen=True, slots=True)
class RoomPass:
    """One pass of a room: from its start to where the robot left it.

    ``seconds`` counts the states of cleaning only, ``None`` when the robot was in a
    state that we do not know. ``finished`` is said only when
    something shows it: the room's own end, the next room, or that the whole clean was
    completed. A skip that ends the pass makes it unfinished; one that comes after its
    end is not in it (``skipped_rooms`` has every skip). The rest is what the
    robot told at the start: the settings by their raw codes, and the ``kind`` of the
    room.
    """

    room: int
    seconds: int | None
    finished: bool
    fan: int | None
    water: int | None
    route: int | None
    passes: int | None
    kind: int | None


@dataclass(slots=True)
class _Open:
    """A pass that goes on; ``cut``: an area was added in it."""

    values: dict[int, int]
    seconds: int | None = 0
    cut: bool = False

    @property
    def room(self) -> int:
        return self.values[_F.segment_id]

    def close(self, finished: bool) -> RoomPass:
        return RoomPass(
            room=self.room,
            seconds=self.seconds,
            finished=finished,
            fan=self.values.get(_F.fan_power),
            water=self.values.get(_F.water_level),
            route=self.values.get(_F.route_preference),
            passes=self.values.get(_F.repeat),
            kind=self.values.get(_F.room_type),
        )


@dataclass(frozen=True, slots=True)
class _Ends:
    """The ends of an incomplete clean: of its tasks, and its last one."""

    tasks: tuple[int, ...]
    last: int

    def proves(self, time: int) -> bool:
        """Whether a room that ended then was finished, and not just cut off."""
        return time < self.last - _END_SECONDS and not any(
            0 <= task - time <= _END_SECONDS for task in self.tasks
        )


def _ends_of(timeline: Sequence[CleanTimelineEvent], end: int | None) -> _Ends:
    """Return the ends of a clean.

    The last one is the last task end, else ``end``, else the last step. A task end
    that a room was started after is not the end of the clean.
    """
    tasks = tuple(e.time for e in timeline if e.event_type is _T.task_end)
    last = timeline[-1].time if end is None else end
    for event in reversed(timeline):
        if event.event_type is _T.task_end:
            last = event.time
        if event.event_type in (_T.task_end, _T.segment_clean_start):
            break
    return _Ends(tasks, last)


class _Walk:
    """What is known on the way through the events of a timeline."""

    def __init__(self, begin: int, ends: _Ends | None) -> None:
        # ``ends`` is ``None`` for a completed clean, of which every pass is finished
        # but a skipped one.
        self.passes: list[RoomPass] = []
        self.skips: list[int] = []
        self.opened: _Open | None = None
        self._clock = begin
        # Until the robot tells its state, the time counts. ``None``: not known.
        self._counts: bool | None = True
        self._ends = ends

    def advance(self, event: CleanTimelineEvent) -> None:
        """Count the time up to an event, and take the state that it tells."""
        now = max(self._clock, event.time)
        passed = now - self._clock
        if self.opened is not None and self.opened.seconds is not None and passed:
            if self._counts is None:
                self.opened.seconds = None
            elif self._counts:
                self.opened.seconds += passed
        self._clock = now
        if event.event_type is _T.state_change:
            state = event.values.get(_F.new_state)
            if state is not None:
                is_known = state in _KNOWN_STATES
                self._counts = state in _COUNTED_STATES if is_known else None

    def close(self, *, shown: bool = False, skipped: bool = False) -> None:
        """End the pass that goes on, if any; ``shown``: its end shows it finished."""
        if self.opened is None:
            return
        if self._ends is None:
            finished = not skipped
        else:
            is_sure = not self.opened.cut and self._ends.proves(self._clock)
            finished = shown and is_sure
        self.passes.append(self.opened.close(finished))
        self.opened = None

    def move(self, event: CleanTimelineEvent) -> None:
        """The robot goes to a place or starts it; the same room changes nothing."""
        place = event.segment_id
        if self.opened is not None and place == self.opened.room:
            return
        is_room = place is not None and place in ROOM_IDS
        self.close(shown=is_room)
        if is_room and event.event_type is _T.segment_clean_start:
            self.opened = _Open(event.values)

    def skip(self, place: int | None) -> None:
        """A place is skipped; without a name, the room that the robot is in."""
        inside = None if self.opened is None else self.opened.room
        room = inside if place is None else place
        if room is None:
            return
        self.skips.append(room)
        if room == inside:
            self.close(skipped=True)

    def follow(self, timeline: Sequence[CleanTimelineEvent]) -> None:
        """Go through all the events."""
        for event in timeline:
            self.advance(event)
            kind, opened = event.event_type, self.opened
            if kind in (_T.segment_enter, _T.segment_clean_start):
                self.move(event)
            elif kind is _T.task_end:
                self.close()
            elif kind is _T.segment_skipped:
                self.skip(event.segment_id)
            elif opened is None:
                continue
            elif kind is _T.supplement_clean_start:
                opened.cut = True
            elif kind is _T.segment_clean_end and event.segment_id == opened.room:
                self.close(shown=True)
        self.close()


def room_passes(
    timeline: Sequence[CleanTimelineEvent], *, complete: bool, end: int | None
) -> tuple[RoomPass, ...]:
    """Return the passes of the rooms of a clean, in the order they began.

    ``complete`` is whether the robot says that the clean was completed, ``end`` the
    end of its record. A start of the room that the robot is in already changes
    nothing. A pass ends at the room's end or skip, at any other place, at the end of
    the task or with the timeline.
    """
    if not timeline:
        return ()
    walk = _Walk(timeline[0].time, None if complete else _ends_of(timeline, end))
    walk.follow(timeline)
    return tuple(walk.passes)


def skipped_rooms(timeline: Sequence[CleanTimelineEvent]) -> tuple[int, ...]:
    """Return the place of each skip, in order: an added area may be among them.

    A skip that names none is of the room that the robot is in, else it is left out.
    """
    if not timeline:
        return ()
    walk = _Walk(timeline[0].time, None)
    walk.follow(timeline)
    return tuple(walk.skips)
