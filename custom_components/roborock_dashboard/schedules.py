"""The schedules of one vacuum as last read, and what the card shows of them.

In memory only. A list that was read in part is told as not read: a clean that starts
at night is never missing from a list that looks complete. What a schedule means is
worked out in ``parsing/schedules.py``; when the robot is asked, the manager decides
with ``may_ask``.

Pure Python, no Home Assistant; nothing here sends or logs anything.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, tzinfo
from typing import Literal
from zoneinfo import ZoneInfo

from .const import (
    SCHEDULE_FRESH_SECONDS,
    SCHEDULE_MARGIN_SECONDS,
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
    turn_on_block,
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
        # The list as last read; ``None`` without one, which is no empty list.
        self._entries: tuple[CleanTimer | UnreadTimer, ...] | None = None
        # The list that the series that runs is reading: its ids once they were read,
        # and what is known of each, by id; ``None`` for one that is gone. What a
        # control reads meanwhile goes in too, the later over the earlier.
        self._listed: tuple[str, ...] | None = None
        self._found: dict[str, CleanTimer | UnreadTimer | None] = {}
        # Whether a change without a known end came while that series ran.
        self._doubted = False
        # When the last series ended, answered or not.
        self._ended: float | None = None
        # The next clean as last worked out, also while it is not told, and the wall
        # time at which the latest one was seen to have passed: in the hour that a
        # clock change repeats, those up to it are not to come again.
        self._next: datetime | None = None
        self._passed: datetime | None = None
        # Whether one passed since the latest series began.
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
        self._listed, self._found, self._doubted = None, {}, False

    def expect(self, ids: tuple[str, ...]) -> None:
        """The ids of the series that runs; newer than all that was noted before."""
        self._listed, self._found = ids, {}

    def is_gone(self, timer_id: str) -> bool:
        """Whether the series that runs need not read this one: it is gone meanwhile."""
        return timer_id in self._found and self._found[timer_id] is None

    def add(self, timer_id: str, timer: CleanTimer | UnreadTimer | None) -> None:
        """One schedule of the series that runs; ``None``: it is gone meanwhile."""
        self._found[timer_id] = timer

    def note(self, timer: CleanTimer | UnreadTimer) -> None:
        """A control read this one: it takes its place in the list, or joins it.

        In the list that is shown and in the one that a series reads meanwhile.
        """
        self._note(timer.id, timer)

    def gone(self, timer_id: str) -> None:
        """A control found that the robot does not have this one any more."""
        self._note(timer_id, None)

    def _note(self, timer_id: str, timer: CleanTimer | UnreadTimer | None) -> None:
        if self.status == "reading":
            self._found[timer_id] = timer
        if self._entries is None:
            return  # one entry is no list
        entries = {entry.id: entry for entry in self._entries}
        if timer is not None:
            entries[timer_id] = timer
        else:
            entries.pop(timer_id, None)
        self._entries = tuple(entries.values())

    def patrols(self) -> frozenset[str]:
        """The ids of the patrols in the list as last read."""
        return frozenset(
            entry.id
            for entry in self._entries or ()
            if isinstance(entry, CleanTimer) and kind_of(entry) == "patrol"
        )

    def holds(self, ids: Collection[str]) -> bool:
        """Whether these are the ids of the list, or there is none that could differ."""
        if self.status == "reading":
            # Without its ids yet the series reads them later than these.
            return self._listed is None or set(self._expected()) == set(ids)
        return self._entries is None or {e.id for e in self._entries} == set(ids)

    def is_in(self, zone: ZoneInfo | None) -> bool:
        """Whether the times are shown by the clock of this zone."""
        return self._zone == zone

    def doubt(self) -> None:
        """A change may have been carried out or not: a client is to ask anew.

        The entries stay. A series that runs goes on, and its list is in doubt as well.
        """
        if self.status == "ready":
            self.status = "unasked"
        elif self.status == "reading":
            self._doubted = True

    def _expected(self) -> list[str]:
        """The ids of the list being read, in the robot's order, then those noted."""
        ids = dict.fromkeys((*(self._listed or ()), *self._found))
        return [timer_id for timer_id in ids if not self.is_gone(timer_id)]

    def _read(self) -> tuple[CleanTimer | UnreadTimer, ...]:
        """What was read of that list."""
        known = map(self._found.get, self._expected())
        return tuple(timer for timer in known if timer is not None)

    def read(self, zone: ZoneInfo | None, now: float) -> None:
        """The series read all: what was added is the list. ``None``: zone unknown."""
        if zone != self._zone:
            # Wall times of the old one tell nothing any more.
            self._next = self._passed = None
            self._passed_meanwhile = False
        self._zone = zone
        self._end("unasked" if self._doubted else "ready", now, self._read())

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
        entries: tuple[CleanTimer | UnreadTimer, ...] | None = None,
    ) -> None:
        self.status = status
        self._entries, self._listed, self._found = entries, None, {}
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
        if doubt is not None:
            self.status = "unasked"
        return doubt

    def view(self, facts: ScheduleFacts) -> ScheduleView:
        """The schedules as the card shows them now."""
        wall = self.wall(facts.utc)
        entries = tuple(_entry(timer, facts, wall) for timer in self._entries or ())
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

    def entry(
        self, timer: CleanTimer | UnreadTimer, facts: ScheduleFacts
    ) -> ScheduleEntry:
        """One schedule as the card shows it now, whether or not it is in the list."""
        return _entry(timer, facts, self.wall(facts.utc))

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


def _entry(
    timer: CleanTimer | UnreadTimer, facts: ScheduleFacts, wall: datetime | None
) -> ScheduleEntry:
    """One schedule as the card shows it; ``wall``: the wall time of the vacuum."""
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
        blocked=None
        if timer.status == "on"
        else turn_on_block(
            timer,
            plan,
            current_map=facts.current_map,
            rooms=facts.rooms,
            now=wall,
            margin=timedelta(seconds=SCHEDULE_MARGIN_SECONDS),
        ),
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
