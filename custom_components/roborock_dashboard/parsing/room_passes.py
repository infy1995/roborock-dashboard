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
# The robot also tells the end of the room it is in right before a clean that the
# user ends, so such an end does not say that the room was finished.
_END_SECONDS = 10

_T = CleanTimelineEventType
_F = CleanTimelineField
_GOES_ON = (_T.clean_resume, _T.segment_enter, _T.segment_clean_start)


@dataclass(frozen=True, slots=True)
class RoomPass:
    """One pass of a room: from its start to where the robot left it.

    ``seconds`` counts the states of cleaning only. ``finished`` is said only when
    something shows it: the room's own end, the next room, or the end of a completed
    clean. The rest is what the robot told at the start: the settings by their raw
    codes, and the ``kind`` of the room.
    """

    room: int
    seconds: int
    finished: bool
    fan: int | None
    water: int | None
    route: int | None
    passes: int | None
    kind: int | None


@dataclass(slots=True)
class _Open:
    """A pass that goes on; ``cut``: something was skipped or added in it."""

    values: dict[int, int]
    seconds: int = 0
    cut: bool = False

    @property
    def room(self) -> int:
        return self.values[_F.segment_id]

    def close(self, finished: bool) -> RoomPass:
        return RoomPass(
            room=self.room,
            seconds=self.seconds,
            finished=finished and not self.cut,
            fan=self.values.get(_F.fan_power),
            water=self.values.get(_F.water_level),
            route=self.values.get(_F.route_preference),
            passes=self.values.get(_F.repeat),
            kind=self.values.get(_F.room_type),
        )


def _end_of(timeline: Sequence[CleanTimelineEvent], end: int | None) -> int:
    """Return when the clean ended: its last task end, else ``end``, else the last step.

    A task end that the clean went on after is not its end.
    """
    for event in reversed(timeline):
        if event.event_type is _T.task_end:
            return event.time
        if event.event_type in _GOES_ON:
            break
    return timeline[-1].time if end is None else end


class _Walk:
    """What is known on the way through the events of a timeline."""

    def __init__(self, begin: int, sure_before: int | None) -> None:
        self.passes: list[RoomPass] = []
        self.opened: _Open | None = None
        # The room that the clean ended in, while nothing came after that end.
        self.last: _Open | None = None
        self._clock = begin
        # Until the robot tells its state, the time counts.
        self._counts = True
        # A pass that ends from then on is not finished; ``None``: no such time.
        self._sure_before = sure_before

    def advance(self, event: CleanTimelineEvent) -> None:
        """Count the time up to an event, and take the state that it tells."""
        now = max(self._clock, event.time)
        if self.opened is not None and self._counts:
            self.opened.seconds += now - self._clock
        self._clock = now
        if event.event_type is _T.state_change:
            state = event.values.get(_F.new_state)
            if state is not None:
                self._counts = state in _COUNTED_STATES

    def close(self, finished: bool) -> None:
        """End the pass that goes on, if any."""
        if self.opened is None:
            return
        is_sure = self._sure_before is None or self._clock < self._sure_before
        self.passes.append(self.opened.close(finished and is_sure))
        self.opened = None

    def move(self, event: CleanTimelineEvent) -> None:
        """The robot goes to a place or starts it; the same room changes nothing."""
        self.last = None
        place = event.segment_id
        if self.opened is not None and place == self.opened.room:
            return
        is_room = place is not None and place in ROOM_IDS
        self.close(finished=is_room)
        if is_room and event.event_type is _T.segment_clean_start:
            self.opened = _Open(event.values)

    def end(self) -> None:
        """The task or the timeline ends."""
        if self.opened is not None:
            self.last = self.opened
            self.close(finished=False)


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
    walk = _Walk(
        timeline[0].time, None if complete else _end_of(timeline, end) - _END_SECONDS
    )
    for event in timeline:
        walk.advance(event)
        kind, opened = event.event_type, walk.opened
        if kind in (_T.segment_enter, _T.segment_clean_start):
            walk.move(event)
        elif kind is _T.task_end:
            walk.end()
        elif opened is None:
            continue
        elif kind is _T.supplement_clean_start:
            opened.cut = True
        elif kind is _T.segment_skipped:
            opened.cut = True
            if event.segment_id == opened.room:
                walk.close(finished=False)
        elif kind is _T.segment_clean_end and event.segment_id == opened.room:
            walk.close(finished=True)
    walk.end()
    if complete and walk.last is not None:
        walk.passes[-1] = walk.last.close(finished=True)
    return tuple(walk.passes)
