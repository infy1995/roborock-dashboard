"""Tracking of the clean activity of one vacuum, from core's status trait.

When a clean is in progress (as core reports it, or as the state shows before
core does), the dock tail after it, the gate that lets records be read early
in that tail, and when the map refresh after a clean or after a save of the
map is due. Nothing here
sends a request or logs; the caller passes the time in.
"""

from __future__ import annotations

from collections.abc import Set
from datetime import datetime
from typing import Any, Final

from roborock import RoborockInCleaning, RoborockStateCode

from .const import (
    DOCK_MAP_DELAY_SECONDS,
    LIVE_TAIL_MAX_SECONDS,
    LIVE_TAIL_QUIET_SECONDS,
    SAVED_MAP_DELAY_SECONDS,
    SAVED_MAP_SPACING_SECONDS,
    START_WATCH_SECONDS,
    STATE_CLEAN_PAUSE_MAX_SECONDS,
)
from .parsing import (
    CLEANING_STATES,
    CleanTimeline,
    CleanTimelineEventType,
    RobotStatus,
)

# States that may interrupt a clean seen from the state for a short while.
_INTERRUPTED_STATES = frozenset({RoborockStateCode.paused, RoborockStateCode.error})

# States in which a robot that finished a clean is still busy with its dock.
_DOCK_ACTIVITY_STATES = frozenset(
    {
        RoborockStateCode.returning_home,
        RoborockStateCode.docking,
        RoborockStateCode.emptying_the_bin,
        RoborockStateCode.washing_the_mop,
        RoborockStateCode.washing_the_mop_2,
        RoborockStateCode.going_to_wash_the_mop,
        RoborockStateCode.attaching_the_mop,
        RoborockStateCode.detaching_the_mop,
        RoborockStateCode.back_to_dock_washing_duster,
    }
)

# States of a robot that sits on its dock: the first of them after a clean is
# the robot docked (seen live as 8 on a Saros, after 15 docking). A model that
# sits on the dock in another state never gets the map refresh after a clean.
_ON_DOCK_STATES = frozenset(
    {RoborockStateCode.charging, RoborockStateCode.charging_complete}
)

# States in which a start of ours has not begun yet, or after which its
# preparation stopped: idle, on the dock, asleep off it, or in error. A start goes
# only from the first of these (``control._WHOLE_HOME_STATES``).
_STOPPED_STATES = frozenset(
    {
        RoborockStateCode.idle,
        RoborockStateCode.charger_disconnected,
        RoborockStateCode.charging,
        RoborockStateCode.charging_complete,
        RoborockStateCode.error,
    }
)

# States in which the robot drives without cleaning, for somebody else: they are no
# preparation of a start of ours. Four are codes, as the library names them only from
# Home Assistant 2027.1 (``unknown`` before): dancing, tidying up, and its arm steered
# or drawn in.
_NO_PREPARATION_STATES: Final[frozenset[int]] = frozenset(
    {
        37,
        38,
        39,
        41,
        RoborockStateCode.patrol,
        RoborockStateCode.manual_mode,
        RoborockStateCode.remote_control_active,
    }
)

# Timeline events that mean cleaning went on after the end of a task.
_CLEANING_AGAIN = frozenset(
    {CleanTimelineEventType.clean_start, CleanTimelineEventType.clean_resume}
)


# The robot stamps a record's begin one second after the first live event of
# its clean (seen live on a Saros only: 1 s every time, three cleans), so the
# record's begin may lie this many seconds after the live timeline's begin, never
# before it. Cleans are minutes apart, so a few
# seconds never take an older clean's timeline for the newest one.
RECORD_BEGIN_SKEW_SECONDS = 5


def begin_skew(live_begin: int | None, record_begin: int) -> int | None:
    """Return how many seconds a record's begin lies after the live begin.

    ``None`` if the live timeline has no begin. Only ``begin_matches`` decides.
    """
    return None if live_begin is None else record_begin - live_begin


def begin_matches(live_begin: int | None, record_begin: int) -> bool:
    """Whether a live timeline and a record are of the same clean.

    The one place that states the rule: the record's begin is the live begin or
    up to ``RECORD_BEGIN_SKEW_SECONDS`` after it, never before it.
    """
    skew = begin_skew(live_begin, record_begin)
    return skew is not None and 0 <= skew <= RECORD_BEGIN_SKEW_SECONDS


def read_attr(obj: Any, name: str) -> Any:
    """Read an attribute of a status object; odd objects give ``None``."""
    try:
        return getattr(obj, name, None)
    except Exception:
        return None


def _state_in(status: Any, states: Set[int]) -> bool:
    state = read_attr(status, "state")
    return isinstance(state, int) and state in states


def is_clean_open(status: Any) -> bool:
    """Whether core's status trait reports a clean in progress.

    It does while ``in_cleaning`` is anything but ``complete``.
    The dock activities that belong to a clean (emptying the bin, washing the
    mop, docking, returning home) count only while such a clean is open, so the
    open clean decides on its own. Missing or ``None`` attributes mean idle.
    """
    in_cleaning = read_attr(status, "in_cleaning")
    return in_cleaning is not None and in_cleaning != RoborockInCleaning.complete


def is_cleaning(status: Any) -> bool:
    """Whether the robot's state is one of cleaning (not paused, nor on its way).

    At the start of a clean the robot pushes its state well before core's next poll
    sets ``in_cleaning``.
    """
    return _state_in(status, CLEANING_STATES)


def tells_task(status: Any) -> bool:
    """Whether core's status trait tells of a task: a clean, open or going on.

    ``in_fresh_state`` is 1 while the robot could begin a new one. Core brings it and
    the open clean only with its polls, the state also in between.
    """
    fresh = read_attr(status, "in_fresh_state")
    return (
        is_cleaning(status)
        or is_clean_open(status)
        or (type(fresh) is int and fresh != 1)
    )


def answers_task(status: RobotStatus) -> bool:
    """Whether the robot's own answer tells of a task, or does not deny one."""
    if status.state in CLEANING_STATES or status.in_cleaning:
        return True
    if status.in_fresh_state is None:
        return status.in_cleaning is None
    return status.in_fresh_state != 1


def is_dock_busy(status: Any) -> bool:
    """Whether the robot's state is a dock activity (or the way to the dock).

    This only keeps the reading going after a clean; it never starts one.
    """
    return _state_in(status, _DOCK_ACTIVITY_STATES)


def is_on_dock(status: Any) -> bool:
    """Whether the robot's state says it sits on its dock (charging)."""
    return _state_in(status, _ON_DOCK_STATES)


def is_on_patrol(status: Any) -> bool:
    """Whether the robot patrols: it drives around and cleans nothing."""
    return _state_in(status, frozenset({RoborockStateCode.patrol}))


class DockMapRefresh:
    """The one refresh of the current map after a clean: armed, docked, due.

    Armed when a clean ends; docked at the first status on the dock after that
    (``is_on_dock``), with the time on the caller's clock and in UTC; due
    ``DOCK_MAP_DELAY_SECONDS`` after docking. Disarmed by the caller (a new
    clean, the end of the dock tail, a stop) or once it starts. Memory only: a
    reload in between forgets it.
    """

    def __init__(self) -> None:
        self.armed = False
        # When the robot was first seen on the dock after the clean: the
        # caller's monotonic clock and UTC; ``None`` until then.
        self.docked: tuple[float, datetime] | None = None

    def arm(self) -> None:
        """A clean ended: the map is refreshed once the robot sits on its dock."""
        self.armed = True
        self.docked = None

    def disarm(self) -> bool:
        """Forget the refresh; returns whether it was armed."""
        armed, self.armed, self.docked = self.armed, False, None
        return armed

    def state(self) -> tuple[bool, tuple[float, datetime] | None]:
        """Whether it is armed and when the robot docked, to be restored later."""
        return self.armed, self.docked

    def restore(self, state: tuple[bool, tuple[float, datetime] | None]) -> None:
        """Take back a state of ``state()``: a watched start was dropped."""
        self.armed, self.docked = state

    def observe(self, status: Any, now: float, utc: datetime) -> bool:
        """Take a status; returns whether it is the first one on the dock."""
        if not self.armed or self.docked is not None or not is_on_dock(status):
            return False
        self.docked = (now, utc)
        return True

    def due(self, now: float) -> bool:
        """Whether the refresh is due: armed, docked, and long enough ago."""
        return (
            self.armed
            and self.docked is not None
            and now - self.docked[0] >= DOCK_MAP_DELAY_SECONDS
        )


class SavedMapRefresh:
    """The refresh of the current map after the vacuum saved it: noted, due, begun.

    Due ``SAVED_MAP_DELAY_SECONDS`` after the last save noted, so a series of
    them gives one refresh, and ``SAVED_MAP_SPACING_SECONDS`` after the previous
    refresh of this kind began. All times are on the caller's clock. Memory only:
    a reload in between forgets it.
    """

    def __init__(self) -> None:
        # The last save that no refresh covers yet; ``None``: none.
        self.saved: float | None = None
        self._began: float | None = None

    def note(self, now: float) -> bool:
        """The vacuum saved its map; returns whether it is the first of a series."""
        first = self.saved is None
        self.saved = now
        return first

    def disarm(self) -> bool:
        """Forget the refresh; returns whether one was to come."""
        armed, self.saved = self.saved is not None, None
        return armed

    def due(self, now: float) -> bool:
        """Whether the refresh is due."""
        return (
            self.saved is not None
            and now - self.saved >= SAVED_MAP_DELAY_SECONDS
            and (self._began is None or now - self._began >= SAVED_MAP_SPACING_SECONDS)
        )

    def began(self, now: float) -> None:
        """The refresh starts: only a save after this makes another one due."""
        self.saved = None
        self._began = now

    def covered_by(self, now: float) -> bool:
        """Another refresh of the map starts; returns whether it replaces this one.

        Only when it starts ``SAVED_MAP_DELAY_SECONDS`` or more after the last
        save: a map read sooner may lack it.
        """
        if self.saved is None or now - self.saved < SAVED_MAP_DELAY_SECONDS:
            return False
        return self.disarm()


def _no_task_end(timeline: CleanTimeline, before: tuple[int | None, int]) -> str | None:
    """Why a timeline does not show that the clean just ended is finished.

    ``before`` names the timeline and the number of its events known when that
    clean started; the robot may still answer with them, so they say nothing
    about it. ``None`` if a newer task end is there, with no cleaning after it.
    """
    begin, count = before
    known = count if timeline.begin == begin else 0
    resumed = False
    for index in range(len(timeline.events) - 1, -1, -1):
        event_type = timeline.events[index].event_type
        if event_type is CleanTimelineEventType.task_end:
            if index < known:
                return "task end from before this clean"
            return "cleaning resumed after the task end" if resumed else None
        resumed = resumed or event_type in _CLEANING_AGAIN
    return "no task end"


class CleanActivity:
    """Whether a vacuum cleans, whether the tail lasts and what the gate says.

    A clean is in progress while core reports one. One can also be seen from
    the state first: a cleaning state while ``in_cleaning`` still reads
    ``complete``. Such a clean is unconfirmed until core reports it; until then
    it lasts while the robot cleans, and for a short while paused or in error.

    A start of ours (rooms, zones, the whole home) that went through
    (``start_requested``) begins an unconfirmed clean at the robot's first new
    state that is none of ``_STOPPED_STATES`` nor ``_NO_PREPARATION_STATES`` (its
    preparation, such as attaching the mop), so that the preparation is read. That
    watch ends when core or a cleaning state shows the clean, and is dropped at a
    stopped state, or at the first status ``START_WATCH_SECONDS`` after the start:
    judged at core's updates only, no timer. A start that never began is forgotten
    at that bound.
    """

    def __init__(self) -> None:
        # Whether the last status handled showed a clean in progress.
        self.was_active = False
        # When a cleaning state was last seen in a clean that core has not
        # confirmed; ``None`` without such a clean.
        self._state_seen: float | None = None
        # Core ended a clean while the state still read cleaning: that state
        # belongs to the ended clean and starts none.
        self.left_over = False
        # Whether the current (or last) clean was seen from the state first.
        self._from_state = False
        # One read that skips the throttle: right after the activity ends, and
        # once more when the tail ends.
        self.final_pending = False
        # While the dock may still add events after a clean: when the tail ends
        # at the latest, and when it ends unless dock activity is seen again.
        self._tail: tuple[float, float] | None = None
        # Whether a timeline read made in this tail showed that the task ended,
        # and what was last noted about it.
        self._task_ended = False
        self._noted_gate: str | None = None
        # The events that were handled when the current clean started: the
        # timeline they belong to and their number.
        self._before_clean: tuple[int | None, int] = (None, 0)
        # When a start of ours went through (the caller's clock);
        # ``None`` without one. Memory only.
        self._start: float | None = None
        # Whether that start began a clean that nothing else shows yet.
        self._watching = False
        # What became of the start at the last status, for the caller's log:
        # ``begun``, ``taken``, ``forgotten`` or ``dropped``, and a detail.
        self.start_change: tuple[str, str] | None = None
        # What the last ``start_clean`` replaced, taken back by ``restore``.
        self._replaced = self._kept()

    @property
    def unconfirmed(self) -> bool:
        """Whether the clean in progress was seen from the state or our start only."""
        return self._state_seen is not None or self._watching

    @property
    def watching(self) -> bool:
        """Whether the clean in progress is a start of ours that nothing shows yet."""
        return self._watching

    @property
    def dropped_start(self) -> str | None:
        """Why the last status dropped a clean begun from our start, if it did."""
        kind, detail = self.start_change or ("", "")
        return detail if kind == "dropped" else None

    def start_requested(self, now: float) -> bool:
        """A start of ours went through: watch the robot's next state.

        It goes only from ``control._WHOLE_HOME_STATES``, all of them
        ``_STOPPED_STATES``: the robot's next state outside them is new.
        ``False``, and nothing is watched, when a core update while the command
        went already showed the clean (a cleaning state or an open clean).
        """
        if self.was_active:
            return False
        self._start = now
        self._watching = False
        return True

    def start_pending(self, now: float) -> bool:
        """Whether a start of ours is watched: not shown by core or the state yet."""
        return self._start is not None and now - self._start < START_WATCH_SECONDS

    def begins_at(self, status: Any) -> bool:
        """Whether a status begins the clean of a start of ours not begun yet.

        A known state other than idle, on the dock, an error, a patrol or driving by
        hand, with no clean open (a cleaning state or an open clean shows the
        clean itself).
        """
        state = read_attr(status, "state")
        return (
            self._start is not None
            and not self._watching
            and read_attr(status, "in_cleaning") == RoborockInCleaning.complete
            and isinstance(state, int)
            and state != RoborockStateCode.unknown
            and not _state_in(
                status, _STOPPED_STATES | CLEANING_STATES | _NO_PREPARATION_STATES
            )
        )

    def _follow_start(self, status: Any, now: float) -> None:
        """Begin, keep, end or drop the watch of a start of ours at a status."""
        self.start_change = None
        if self._start is None:
            return
        at = self._start
        state = read_attr(status, "state")
        name = read_attr(state, "name")
        name = name if isinstance(name, str) else "no state"
        if is_clean_open(status):
            change = ("taken", "core reports it")
        elif _state_in(status, CLEANING_STATES):
            # The clean goes on as one seen from the state, still unconfirmed.
            self._state_seen = now
            change = ("taken", f"state {name}")
        elif self._watching:
            if read_attr(
                status, "in_cleaning"
            ) != RoborockInCleaning.complete or _state_in(status, _STOPPED_STATES):
                change = ("dropped", name)
            elif now - at >= START_WATCH_SECONDS:
                change = ("dropped", f"not seen within {START_WATCH_SECONDS} s")
            else:
                return
        elif now - at >= START_WATCH_SECONDS:
            change = ("forgotten", f"no new state within {START_WATCH_SECONDS} s")
        elif self.begins_at(status):
            # The robot's first new state: its preparation for the clean.
            self._watching = True
            self.start_change = ("begun", name)
            return
        else:
            return
        self._start = None
        self._watching = False
        self.start_change = change

    def _shows_clean(self, status: Any, now: float) -> bool:
        """Whether this status shows a clean in progress, given what came before."""
        if is_clean_open(status):
            return True
        if read_attr(status, "in_cleaning") != RoborockInCleaning.complete:
            return False
        if self.was_active and not self.unconfirmed:
            return False  # core ends the clean it reported
        if _state_in(status, CLEANING_STATES):
            return not self.left_over
        return self._watching or (
            self._state_seen is not None
            and _state_in(status, _INTERRUPTED_STATES)
            and now - self._state_seen < STATE_CLEAN_PAUSE_MAX_SECONDS
        )

    def observe(self, status: Any, now: float) -> bool:
        """Take the status of an update; return whether a clean is in progress.

        The only place that derives the activity: reads between updates use what
        was observed last.
        """
        self._follow_start(status, now)
        active = self._shows_clean(status, now)
        opened = is_clean_open(status)
        cleaning = _state_in(status, CLEANING_STATES)
        if opened or not cleaning:
            self.left_over = False
        elif self.was_active and not self.unconfirmed and not active:
            self.left_over = True
        if opened or not active:
            self._state_seen = None
        elif cleaning:
            self._state_seen = now
        self.was_active = active
        return active

    @property
    def in_tail(self) -> bool:
        """Whether the dock may still add events after a clean."""
        return self._tail is not None

    @property
    def waits_for_dock(self) -> bool:
        """Whether the tail lasts and no read showed that the task ended."""
        return self._tail is not None and not self._task_ended

    def _kept(
        self,
    ) -> tuple[
        tuple[int | None, int],
        tuple[float, float] | None,
        bool,
        bool,
        str | None,
        bool,
    ]:
        """What a clean's begin replaces: the previous clean's tail and its gate."""
        return (
            self._before_clean,
            self._tail,
            self.final_pending,
            self._task_ended,
            self._noted_gate,
            self._from_state,
        )

    def start_clean(self, handled: tuple[int | None, int]) -> None:
        """A new clean began; ``handled`` are the events known by now."""
        self._replaced = self._kept()
        self.final_pending = False
        self._tail = None
        self._reset_gate()
        self._before_clean = handled
        self._from_state = self.unconfirmed

    def restore(self) -> None:
        """A clean begun from our start was dropped: back to before its begin.

        The previous clean's tail, closing read and gate go on as they were.
        """
        (
            self._before_clean,
            self._tail,
            self.final_pending,
            self._task_ended,
            self._noted_gate,
            self._from_state,
        ) = self._replaced

    def end_clean(self, now: float) -> None:
        """The clean ended: the tail begins."""
        self.final_pending = True
        self._reset_gate()
        self._tail = (now + LIVE_TAIL_MAX_SECONDS, now + LIVE_TAIL_QUIET_SECONDS)

    def follow_tail(self, status: Any, now: float) -> None:
        """Extend the tail while the dock is busy, or end it with one read."""
        if self._tail is None:
            return
        latest_end, quiet_end = self._tail
        busy = is_dock_busy(status)
        if now >= latest_end or (not busy and now >= quiet_end):
            self._tail = None
            self.final_pending = True
        elif busy:
            self._tail = (latest_end, now + LIVE_TAIL_QUIET_SECONDS)

    def check_task_end(self, timeline: CleanTimeline) -> str | None:
        """Open or close the history gate after a timeline read made in the tail.

        Returns what to say about the gate, or ``None`` if that did not change.
        """
        reason = _no_task_end(timeline, self._before_clean)
        self._task_ended = reason is None
        note = "opened by task end" if reason is None else f"still closed: {reason}"
        if note == self._noted_gate:
            return None
        self._noted_gate = note
        return note

    def not_the_steps_of(self, timeline: CleanTimeline, begin: int) -> str | None:
        """Why a live timeline does not hold the steps of the clean begun at ``begin``.

        ``None`` if it does. While a clean runs it never does: the live
        timeline then belongs to that clean, or is still an older one.
        """
        if self.was_active:
            return "clean in progress"
        if not timeline.events:
            return "no live events"
        if not begin_matches(timeline.begin, begin):
            skew = begin_skew(timeline.begin, begin)
            apart = "" if skew is None else f" ({skew:+d} s)"
            return (
                f"the live timeline begins at {timeline.begin}, "
                f"the record at {begin}{apart}"
            )
        return None

    def why_not_ended(self, timeline: CleanTimeline, begin: int) -> str | None:
        """Why the live timeline does not show that the clean at ``begin`` ended.

        ``None`` if it holds that clean's steps with a task end of its own and
        no cleaning after it, also before the history has read its record for
        good.
        """
        return self.not_the_steps_of(timeline, begin) or _no_task_end(
            timeline, self._before_clean
        )

    def take_from_before(self, timeline: CleanTimeline) -> bool:
        """Whether a clean seen from the state was answered with the old timeline.

        The robot may not have started a new timeline yet. The old one has the
        begin of the timeline known before this clean and no further events.
        With none known (after a restart), a timeline whose task is finished is
        taken for the old one, and is the known one from then on. Any other
        answer is this clean's own, whose later task end is its own too.
        """
        if not self._from_state or timeline.begin is None:
            return False
        begin, count = self._before_clean
        if begin is not None:
            return timeline.begin == begin and len(timeline.events) <= count
        if _no_task_end(timeline, (None, 0)) is None:
            self._before_clean = (timeline.begin, len(timeline.events))
            return True
        self._from_state = False
        return False

    def stop(self) -> None:
        """Forget the tail, the read it still wanted and a start of ours."""
        self.final_pending = False
        self._tail = None
        self._start = None
        self._watching = False

    def _reset_gate(self) -> None:
        """Forget what the timeline said about the end of the previous clean."""
        self._task_ended = False
        self._noted_gate = None
