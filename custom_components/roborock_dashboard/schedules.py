"""The schedules of one vacuum as last read, and what the card shows of them.

In memory only. A list that was read in part is told as not read: a clean that starts
at night is never missing from a list that looks complete. What a schedule means is
worked out in ``parsing/schedules.py``; when the robot is asked, the manager decides
with ``may_ask``.

Pure Python, no Home Assistant; nothing here sends or logs anything.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, tzinfo
from typing import Literal
from zoneinfo import ZoneInfo

from .const import (
    SCHEDULE_FRESH_SECONDS,
    SCHEDULE_NOW_SECONDS,
    SCHEDULE_OLD_SECONDS,
    SCHEDULE_RETRY_SECONDS,
)
from .live import (
    NextClean,
    ScheduleEntry,
    ScheduleRoom,
    ScheduleStatus,
    ScheduleView,
)
from .parsing.clean_modes import CleanModeFeatures
from .parsing.schedules import (
    CleanPlan,
    edit_of,
    kind_of,
    next_run,
    parse_cron,
    plan_of,
    schedule_version,
    zones_differ,
)
from .parsing.timers import CleanTimer, UnreadTimer

# The part of the card that asks: the tab of the schedule, or the next clean on Now.
type SchedulePanel = Literal["schedule", "now"]
# Why what was read is asked anew, for the log.
type ScheduleDoubt = Literal["the next clean passed", "6 h", "1 h after a failed read"]


@dataclass(frozen=True)
class ScheduleFacts:
    """What the view needs besides the schedules; no request for any of it.

    ``rooms``: the rooms of the current map, ``None`` when they are not known.
    ``names_of`` and ``map_name``: the room names and the name of a map.
    ``hides_next``: whether a next clean is not told now.
    """

    utc: datetime
    home_zone: tzinfo
    features: CleanModeFeatures
    current_map: int | None
    rooms: frozenset[int] | None
    names_of: Callable[[int], Mapping[int, str]]
    map_name: Callable[[int], str | None]
    hides_next: bool


class ScheduleBook:
    """What is known of the schedules of one vacuum.

    ``now`` is always the time of a clock that only runs forward (seconds).
    """

    def __init__(self) -> None:
        self.status: ScheduleStatus = "unasked"
        self._zone: ZoneInfo | None = None
        self._entries: tuple[CleanTimer | UnreadTimer, ...] = ()
        # Those of the series that runs, by id.
        self._found: dict[str, CleanTimer | UnreadTimer] = {}
        # When the last series ended, answered or not.
        self._ended: float | None = None
        # The next clean as last worked out, also while it is not told, and the wall
        # time at which the latest one was seen to have passed: in the hour that a
        # clock change repeats, those up to it are not to come again.
        self._next: datetime | None = None
        self._passed: datetime | None = None
        # Whether one passed during the series that runs, or that just ended.
        self._passed_meanwhile = False

    def may_ask(self, panel: SchedulePanel, now: float) -> bool:
        """Whether a client's request starts a series of reads, none running."""
        if self.status == "unasked" or self._ended is None:
            return True
        spacing = SCHEDULE_NOW_SECONDS if panel == "now" else SCHEDULE_FRESH_SECONDS
        return now - self._ended >= spacing

    def begin(self, wall: datetime | None = None) -> None:
        """A series begins; what was read before stays until its end.

        ``wall``: the vacuum's wall time. A clean that passed by then is no doubt
        about what this series reads.
        """
        self._note_passing(wall)
        self._passed_meanwhile = False
        self.status = "reading"
        self._found = {}

    def add(self, timer_id: str, timer: CleanTimer | UnreadTimer | None) -> None:
        """One schedule of the series that runs; ``None``: it is gone meanwhile."""
        if timer is not None:
            self._found[timer_id] = timer

    def read(self, zone: ZoneInfo | None, now: float) -> None:
        """The series read all: what was added is the list. ``None``: zone unknown."""
        if zone != self._zone:
            # Wall times of the old one tell nothing any more.
            self._next = self._passed = None
            self._passed_meanwhile = False
        self._zone = zone
        self._end("ready", now, tuple(self._found.values()))

    def in_app(self, now: float) -> None:
        """The robot does not keep its schedules itself."""
        self._end("app", now)

    def failed(self, now: float) -> None:
        """The series did not read all: nothing of the schedules is known."""
        self._end("unread", now)

    def _end(
        self,
        status: ScheduleStatus,
        now: float,
        entries: tuple[CleanTimer | UnreadTimer, ...] = (),
    ) -> None:
        self.status = status
        self._entries, self._found = entries, {}
        self._ended = now

    def wall(self, utc: datetime) -> datetime | None:
        """The wall time of the vacuum, naive; ``None`` without its zone."""
        if self._zone is None:
            return None
        return utc.astimezone(self._zone).replace(tzinfo=None)

    def _note_passing(self, wall: datetime | None) -> bool:
        """Whether the next clean as last worked out passed; each one once."""
        if wall is None or self._next is None or wall < self._next:
            return False
        self._passed, self._next = wall, None
        return True

    def observe(self, wall: datetime | None, now: float) -> ScheduleDoubt | None:
        """Time went on; why the schedules turned to ``unasked``, if they did.

        Once for each clean that passed (one that ran once may be off now), for a
        list that is old and for a series that failed; for one that passed during a
        series, once that read all. The entries stay. Not to be called while core lost
        the vacuum, as no client could ask then.
        """
        if self._note_passing(wall):
            self._passed_meanwhile = True
        age = 0.0 if self._ended is None else now - self._ended
        doubt: ScheduleDoubt | None = None
        if self.status == "ready":
            if self._passed_meanwhile:
                doubt = "the next clean passed"
            elif age >= SCHEDULE_OLD_SECONDS:
                doubt = "6 h"
        elif self.status == "unread" and age >= SCHEDULE_RETRY_SECONDS:
            doubt = "1 h after a failed read"
        if self.status != "reading":
            self._passed_meanwhile = False
        if doubt is not None:
            self.status = "unasked"
        return doubt

    def view(self, facts: ScheduleFacts) -> ScheduleView:
        """The schedules as the card shows them now."""
        entries = tuple(_entry(timer, facts) for timer in self._entries)
        wall = self.wall(facts.utc)
        following = None if wall is None else self._following(entries, wall)
        # One that passed stays until ``observe`` saw it.
        if wall is None or self._next is None or wall < self._next:
            self._next = None if following is None else following.run
        hidden = facts.hides_next or wall is None
        return ScheduleView(
            status=self.status,
            next=None if hidden else following,
            uncounted=0 if hidden else sum(map(_is_uncounted, entries)),
            zone=None if self._zone is None else self._zone.key,
            zone_differs=self._zone is not None
            and zones_differ(self._zone, facts.home_zone, facts.utc),
            entries=entries,
        )

    def _following(
        self, entries: tuple[ScheduleEntry, ...], wall: datetime
    ) -> NextClean | None:
        """The clean that comes first of those that are on."""
        after = wall if self._passed is None else max(wall, self._passed)
        runs = [
            (run, entry.id)
            for entry in entries
            if entry.state == "on"
            and entry.kind == "clean"
            and entry.when is not None
            and (run := next_run(entry.when, after)) is not None
        ]
        if not runs:
            return None
        run, timer_id = min(runs)
        return NextClean(timer_id, run, (run.date() - wall.date()).days)


def _is_uncounted(entry: ScheduleEntry) -> bool:
    """Whether it may start by itself at a time that ``next`` cannot weigh."""
    if entry.state is None:
        return True
    return entry.state == "on" and (
        entry.kind == "other" or (entry.kind == "clean" and entry.when is None)
    )


def _entry(timer: CleanTimer | UnreadTimer, facts: ScheduleFacts) -> ScheduleEntry:
    """One schedule as the card shows it."""
    if isinstance(timer, UnreadTimer):
        return ScheduleEntry(timer.id, version="", state=None, kind="other")
    plan = plan_of(timer, facts.features)
    of_map = None if plan is None else plan.map
    return ScheduleEntry(
        id=timer.id,
        version=schedule_version(timer),
        state=timer.status,
        kind=kind_of(timer),
        when=parse_cron(timer.cron),
        map=of_map,
        map_name=None if of_map is None else facts.map_name(of_map),
        rooms=None if plan is None else _rooms(plan, facts),
        values=None if plan is None else plan.values,
        edit=edit_of(timer, plan, facts.features, current_map=facts.current_map),
    )


def _rooms(plan: CleanPlan, facts: ScheduleFacts) -> tuple[ScheduleRoom, ...]:
    """The rooms of a schedule, with the names of its own map: ids repeat on others."""
    names = {} if plan.map is None else facts.names_of(plan.map)
    known = (
        facts.rooms if plan.map is not None and plan.map == facts.current_map else None
    )
    return tuple(
        ScheduleRoom(room, names.get(room), None if known is None else room in known)
        for room in plan.rooms
    )
