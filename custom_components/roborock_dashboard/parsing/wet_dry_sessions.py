"""The cleans, self-cleans and dryings of a wet-dry vacuum (Roborock's A01 "Dyad"
family), worked out of the messages it sends.

python-roborock has nothing like it: it keeps the last value of each data point, and
the vacuum keeps no history of its own.

- A clean that leaves the state of cleaning is paused or over; both look alike. It
  goes on when the vacuum cleans again before it does anything else, however long that
  takes, and that time was a pause. Else it ended at that exit. A gap off the dock ends
  it too, also when it was only paused, as the vacuum may have been docked in the gap.
- Left alone off its dock the vacuum falls asleep after 5 minutes: it goes offline. That
  is no gap (``sleep``): nothing happens to it until somebody uses it or docks it, which
  wakes it. So the clean stays open, and the first status after the sleep tells what
  became of it. One known limit: that status may come a minute late, so docked and
  lifted again within that minute may go unseen, and two cleans are then one.
- When the vacuum was lifted off its dock is of the clean that starts next, and only
  when that was seen. Lifted and put back without a clean is no session.
- The settings of a clean are those of its time of cleaning. One that comes while it is
  off the dock only fills what the row lacks; another one counts when the clean goes on,
  else only for the next. An error that comes there is recorded, as it may be why the
  vacuum stopped. When the row's mode was remembered from before a gap, a different mode
  that comes in the pause counts as a change.
- The vacuum tells its settings in a message of their own right before a clean starts.
  So a setting is changed in a clean when it differs from the one received before it,
  also before the start. One remembered from before a gap or a sleep may be old: the
  first one received after it is no change. Nor is one of the first seconds of the
  clean: the vacuum may tell its status first.
- A paused self-clean that goes on may be told by the start (200) being 1 alone, without
  a status. It means that only in that pause, and a status in the message goes first.
  ``SessionTracker.phase`` has this rule in it, so nobody else needs it.
- The vacuum tells the temperature of a self-clean (271) and the mode of a drying (272)
  right around its start, before the status or after it. So a run takes the last one
  received since a gap, and one that comes in its first seconds replaces it. A later one
  only fills what the run did not tell: a setting changed meanwhile moves the value just
  before the run ends. Without any the row has the setting, and ``from_setting`` says
  so. One known limit: a late value that fills a gap in the row may be that changed
  setting, so of the next run.
- The settings of a self-clean and of a drying are those at its start, the first seconds
  included. One that comes later only fills what was not known, as it is for the next
  run.
- The percent of a drying (247) counts only where the vacuum says that it tells one
  (235), as another may still send a number. A session gets it only then, so one that
  it has always counts. When the vacuum says so during the drying, the percent already
  told in this run counts from then on; what it says after the end changes nothing.
- A gap is a time in which we may have missed messages (the vacuum went offline, Home
  Assistant restarted). The run it cuts off ends at its last message, with an unknown
  end, and what goes on after it is a new session with an unknown start.
- The wall clock gives only the times of a session; durations come from a tick that
  never jumps. The caller hands in both. A clock that was set back never puts a time of
  a clean before its last pause.

Pure Python, no Home Assistant; nothing here logs anything.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from enum import StrEnum
from typing import Final

from .wet_dry import Phase, WetDryDp, phase_of, shows_percent
from .wet_dry_models import CleanMode

__all__ = [
    "Session",
    "SessionKind",
    "SessionTracker",
    "intensity_of",
    "suction_of",
]


class SessionKind(StrEnum):
    """What the vacuum did."""

    CLEAN = "clean"
    SELF_CLEAN = "self_clean"
    DRYING = "drying"


@dataclass(frozen=True)
class Session:
    """One clean, self-clean or drying; the values are the raw codes."""

    kind: SessionKind
    # UTC seconds; a second later than it was when one of its kind has that start.
    start: int
    # ``None`` while the session is open.
    end: int | None
    # The time in the working state.
    seconds: int
    # The last message; for a paused clean its last exit from cleaning.
    last: int
    start_unknown: bool = False
    end_unknown: bool = False
    # Known only when the vacuum told it with the start or before.
    battery_start: int | None = None
    battery_end: int | None = None
    # The first one other than 0, for a clean also while it is off the dock.
    error: int | None = None
    # Of a clean. The suction is that of the mode, the water only that of Auto.
    mode: int | None = None
    suction: int | None = None
    water: int | None = None
    # Of a self-clean; the intensity 3 is "smart".
    temperature: int | None = None
    intensity: int | None = None
    # Of a drying: its mode, and the last percent of this run, only of a vacuum that
    # says that it tells one.
    drying: int | None = None
    # The temperature or the drying is the setting, as the run did not tell its own.
    from_setting: bool = False
    percent: int | None = None
    # The mode, the suction or the water changed meanwhile.
    changed: bool = False
    # Open, but not working now: a clean off the dock, or a paused self-clean.
    paused: bool = False
    # Of a clean: when the vacuum was seen to leave its dock before it, never later than
    # the start.
    lifted: int | None = None
    # Of a clean: the start and the end of each pause, the oldest first. The end is
    # ``None`` only in the last one of a clean that is paused now.
    pauses: tuple[tuple[int, int | None], ...] = ()
    # Of a clean that ended off the dock: when that was seen, by the message that told
    # of something else. ``None`` when it was not, and for one that ended at work.
    over: int | None = None
    # Whether messages may have been missed between the session recorded before and
    # this one. ``None``: stored before this was kept. True for the first one of all.
    gap_before: bool | None = None
    # Of a self-clean: seen to end without the drying that the vacuum would have
    # begun.
    stopped: bool = False

    @property
    def key(self) -> str:
        """What tells the session from the others of its vacuum.

        ``SessionTracker`` gives no two of a kind the same start. The start has 10
        digits, so that keys sort by it, also those of a clock that was wrong.
        """
        return f"{self.start:010d}-{self.kind}"


# The phases in which the vacuum works, and in which that work is paused.
_WORKING: Final[Mapping[Phase, SessionKind]] = {
    Phase.CLEANING: SessionKind.CLEAN,
    Phase.SELF_CLEANING: SessionKind.SELF_CLEAN,
    Phase.DRYING: SessionKind.DRYING,
}
_PAUSED: Final[Mapping[Phase, SessionKind]] = {
    Phase.OFF_DOCK: SessionKind.CLEAN,
    Phase.SELF_CLEAN_PAUSED: SessionKind.SELF_CLEAN,
}
# Those in which it stands on its dock.
_ON_DOCK: Final = frozenset(
    {
        Phase.DOCKED,
        Phase.DRYING,
        Phase.SELF_CLEANING,
        Phase.SELF_CLEAN_PAUSED,
        Phase.SCHEDULED,
    }
)
# What the vacuum keeps between its runs. All else counts only in the run it came in.
_SETTINGS: Final = frozenset(
    {
        WetDryDp.CLEAN_MODE,
        WetDryDp.SUCTION,
        WetDryDp.WATER_LEVEL,
        WetDryDp.WATER_MODE_SUCTION,
        WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET,
        WetDryDp.AUTO_SELF_CLEAN_SET_MODE,
        WetDryDp.AUTO_SMART_SELF_CLEAN_SET,
        WetDryDp.SILENT_DRY_DURATION,
        WetDryDp.AUTO_DRY,
    }
)
# What the vacuum tells of a self-clean and of a drying around their start.
_RUN_MODES: Final = frozenset({WetDryDp.SELF_CLEAN_CUR_TEMP, WetDryDp.DRY_CUR_MODE})
# How long after the start of a session its settings and its mode still count as those
# of the start, in seconds. They were seen to come within one; the rest is for a slow
# connection.
_START_SECONDS: Final = 10
# ``WetDryDp.START`` of a vacuum that works.
_STARTED: Final = 1
# ``WetDryDp.AUTO_DRY`` of a vacuum that dries after a self-clean.
_DRIES_AFTER: Final = 1
# ``Session.intensity`` when the vacuum chooses it by the dirt.
_SMART_INTENSITY: Final = 3


class SessionTracker:
    """Works out the sessions of one vacuum.

    ``starts`` are those of the sessions stored before, which are not given again. The
    methods give the rows to store, the older one first: a session as it opens and as
    it ends. What changes in between is in ``open``. A session read from disk
    (``open_``) stays as it is until the owner calls ``gap``. ``auto_dry``: the model
    has the setting that a drying follows a self-clean; another one may answer when
    asked for it all the same.
    """

    def __init__(
        self,
        *,
        open_: Session | None = None,
        starts: Iterable[tuple[SessionKind, int]] = (),
        auto_dry: bool = False,
    ) -> None:
        self._auto_dry = auto_dry
        self._open = open_
        self._from_disk = open_ is not None
        # ``None`` while not sure: at the start and after a gap.
        self._phase: Phase | None = None
        # Whether messages may have been missed since the last session.
        self._gap_before = True
        # When the vacuum left its dock, until it cleans or does anything else.
        self._lifted: int | None = None
        # Asleep off its dock, or awake again without a status yet.
        self._asleep = False
        self._settings: dict[WetDryDp, int] = {}
        self._battery: int | None = None
        # Every start given, a few a day: the wall clock may come back to one.
        self._starts: set[tuple[SessionKind, int]] = set(starts)
        if open_ is not None:
            self._starts.add((open_.kind, open_.start))
        # The settings received since the last gap or sleep, in a clean or not.
        self._received: dict[WetDryDp, int] = {}
        # The last of ``_RUN_MODES`` received since the last gap or sleep.
        self._run_modes: dict[WetDryDp, int] = {}
        # What the vacuum tells of a drying (``WetDryDp.FEATURE_INFO``); a gap does not
        # change it.
        self._feature_info: int | None = None
        # The last percent received in the open drying, also one that does not count.
        self._percent: int | None = None
        # Of the open session: the settings at the start of a self-clean or a drying,
        # those held while a clean is off the dock, the seconds worked up to the last
        # tick, and the tick of its start.
        self._run_settings: dict[WetDryDp, int] = {}
        self._held: dict[WetDryDp, int] = {}
        # Of a pause with a sleep: the first value of each setting that came after it,
        # if none came in the pause before. ``None`` without a sleep.
        self._first: dict[WetDryDp, int] | None = None
        self._worked = 0.0
        self._tick = 0.0
        self._began = 0.0

    @property
    def open(self) -> Session | None:
        """The session that goes on, also a paused one."""
        return self._open

    @property
    def phase(self) -> Phase | None:
        """What the vacuum does; ``None`` until it tells, also after a gap."""
        return self._phase

    @property
    def missed(self) -> bool:
        """Whether messages may have been missed since the session recorded last.

        The next one gets it as its ``gap_before``.
        """
        return self._gap_before

    @property
    def asleep(self) -> bool:
        """Whether the vacuum is asleep off its dock, or woke without a status yet."""
        return self._asleep

    def message(
        self, values: Mapping[WetDryDp, int], now: int, tick: float
    ) -> list[Session]:
        """Take the values of a message, received at ``now`` (UTC) and ``tick``.

        In this order: the battery and the modes of the runs are
        remembered, as a session that opens takes them. Then the status goes on with
        the open session or ends it; one that ends gets only what the vacuum measured
        of it, and only when no other work begins. Then a new session opens, the
        settings are remembered, and the open one gets the values and the settings.
        Last, the settings count as received, for the next message to compare with.
        """
        settings = {dp: value for dp, value in values.items() if dp in _SETTINGS}
        self._feature_info = values.get(WetDryDp.FEATURE_INFO, self._feature_info)
        if self._from_disk:
            self._settings |= settings
            return []
        rows: list[Session] = []
        self._battery = values.get(WetDryDp.POWER, self._battery)
        self._run_modes |= {dp: v for dp, v in values.items() if dp in _RUN_MODES}
        self._advance(now, tick)
        if self._open is not None:
            # Also of a drying that this message ends.
            self._open = self._with_percent(self._open)

        opened = False
        phase = self._told_phase(values)
        if phase is not None:
            before, self._phase = self._phase, phase
            self._asleep = False
            rows += self._follow(phase, values, now)
            self._note_lift(before, phase, now)
            kind = _WORKING.get(phase)
            if self._open is None and kind is not None:
                self._start(kind, before, now)
                opened = True
            elif self._open is None and phase is Phase.SELF_CLEAN_PAUSED:
                # The message that it had begun was lost, and there is no row of it.
                self._gap_before = True

        self._settings |= settings
        if self._open is not None:
            self._open = self._with_settings(
                self._with_measured(self._open, values), settings
            )
            if opened:
                rows.append(self._open)
        self._received |= settings
        return rows

    def gap(self) -> list[Session]:
        """Messages may have been missed: end what is open, trust no phase."""
        self._from_disk = False
        self._asleep = False
        self._lifted = None
        self._gap_before = True
        self._make_old()
        # A drying that does not follow is a proof only while this is surely so.
        self._settings.pop(WetDryDp.AUTO_DRY, None)
        open_ = self._open
        if open_ is None:
            return []
        # The end of a clean off the dock is its last exit, which was seen.
        return [self._close(open_, end_unknown=not _is_off_dock(open_))]

    def sleep(self) -> bool:
        """The vacuum went offline by itself; whether that was asleep off its dock.

        Then a paused clean stays open, and the phase is not sure until a status comes.
        Else nothing changes here: it is a gap, and the caller says so.
        """
        if not self._asleep and self._phase is not Phase.OFF_DOCK:
            return False
        self._asleep = True
        self._make_old()
        if self._first is None:
            self._first = {}
        return True

    def _make_old(self) -> None:
        """Trust no phase, and take what was told so far for old.

        The settings stay; the battery of before says nothing of the next start.
        """
        self._phase = None
        self._received = {}
        self._run_modes = {}
        self._battery = None

    def _told_phase(self, values: Mapping[WetDryDp, int]) -> Phase | None:
        """The phase that a message tells, if it tells one."""
        status = values.get(WetDryDp.STATUS)
        if status is not None:
            return phase_of(status)
        if (
            self._phase is Phase.SELF_CLEAN_PAUSED
            and values.get(WetDryDp.START) == _STARTED
        ):
            return Phase.SELF_CLEANING
        return None

    def _advance(self, now: int, tick: float) -> None:
        """Bring the times of the open session up to this message."""
        open_ = self._open
        if open_ is not None and not _is_off_dock(open_):
            if not open_.paused:
                self._worked += max(0.0, tick - self._tick)
            self._open = replace(
                open_, last=_not_before(open_, now), seconds=round(self._worked)
            )
        self._tick = tick

    def _note_lift(self, before: Phase | None, phase: Phase, now: int) -> None:
        """Remember when the vacuum left its dock, for a clean that starts next."""
        if phase is Phase.OFF_DOCK:
            if before in _ON_DOCK:
                self._lifted = now
        elif phase is not Phase.CLEANING:
            self._lifted = None

    def _follow(
        self, phase: Phase, values: Mapping[WetDryDp, int], now: int
    ) -> list[Session]:
        """Go on with the open session, pause it or end it, by the status."""
        open_ = self._open
        if open_ is None:
            return []
        if _WORKING.get(phase) is open_.kind:
            last = _not_before(open_, now)
            pauses = open_.pauses
            if _is_off_dock(open_):
                pauses = (*pauses[:-1], (pauses[-1][0], last))
            self._open = replace(open_, paused=False, last=last, pauses=pauses)
            return []
        if _PAUSED.get(phase) is open_.kind:
            if not open_.paused:
                pauses = open_.pauses
                if open_.kind is SessionKind.CLEAN:
                    pauses = (*pauses, (open_.last, None))
                self._open = replace(
                    self._with_battery(open_), paused=True, pauses=pauses
                )
            return []
        if _is_off_dock(open_):
            # It ended before this message.
            open_ = replace(open_, over=_not_before(open_, now))
        elif phase not in _WORKING:
            open_ = self._with_measured(open_, values)
            if phase is Phase.DOCKED and self._would_dry(open_, values):
                open_ = replace(open_, stopped=True)
        return [self._close(open_)]

    def _would_dry(self, session: Session, values: Mapping[WetDryDp, int]) -> bool:
        """Whether a drying follows a session that goes to its end.

        Not when the message that ends it says that the setting was turned off.
        """
        held = self._settings.get(WetDryDp.AUTO_DRY)
        return (
            self._auto_dry
            and session.kind is SessionKind.SELF_CLEAN
            and held == values.get(WetDryDp.AUTO_DRY, held) == _DRIES_AFTER
        )

    def _start(self, kind: SessionKind, before: Phase | None, now: int) -> None:
        # A self-clean first seen paused began before we listened.
        unknown = before is None or (
            before is Phase.SELF_CLEAN_PAUSED and kind is SessionKind.SELF_CLEAN
        )
        # The key is the start and the kind, so no two of a kind start together.
        start = now
        while (kind, start) in self._starts:
            start += 1
        self._starts.add((kind, start))
        self._open = Session(
            kind,
            start=start,
            end=None,
            seconds=0,
            last=start,
            start_unknown=unknown,
            battery_start=self._battery,
            gap_before=self._gap_before,
        )
        self._gap_before = False
        if kind is SessionKind.SELF_CLEAN:
            temperature = self._run_modes.get(WetDryDp.SELF_CLEAN_CUR_TEMP)
            self._open = replace(self._open, temperature=temperature)
        elif kind is SessionKind.DRYING:
            drying = self._run_modes.get(WetDryDp.DRY_CUR_MODE)
            self._open = replace(self._open, drying=drying)
        elif self._lifted is not None and self._lifted <= start:
            self._open = replace(self._open, lifted=self._lifted)
        self._run_settings = dict(self._settings)
        self._held = {}
        self._percent = None
        self._worked = 0.0
        self._began = self._tick

    def _is_starting(self) -> bool:
        """Whether what comes now is still of the start of the open session."""
        return self._tick - self._began <= _START_SECONDS

    def _close(self, session: Session, *, end_unknown: bool = False) -> Session:
        self._open = None
        return replace(
            session,
            end=session.last,
            end_unknown=end_unknown,
            paused=False,
            # The one that did not end was the end of the clean.
            pauses=tuple(pause for pause in session.pauses if pause[1] is not None),
        )

    def _with_battery(self, session: Session) -> Session:
        """The session with the battery of now, or its own when that is not known."""
        if self._battery is None:
            return session
        return replace(session, battery_end=self._battery)

    def _with_measured(
        self, session: Session, values: Mapping[WetDryDp, int]
    ) -> Session:
        """The session with what the vacuum tells of the run itself."""
        # Off the dock the battery stays that of the exit, until the clean goes on.
        if not _is_off_dock(session):
            session = self._with_battery(session)
        if session.error is None:
            session = replace(session, error=values.get(WetDryDp.ERROR) or None)
        starting = self._is_starting()
        if session.kind is SessionKind.SELF_CLEAN:
            temperature = values.get(WetDryDp.SELF_CLEAN_CUR_TEMP)
            if temperature is not None and (
                starting or session.temperature is None or session.from_setting
            ):
                session = replace(session, temperature=temperature, from_setting=False)
        elif session.kind is SessionKind.DRYING:
            drying = values.get(WetDryDp.DRY_CUR_MODE)
            if drying is not None and (
                starting or session.drying is None or session.from_setting
            ):
                session = replace(session, drying=drying, from_setting=False)
            self._percent = values.get(WetDryDp.DRYING_RATE, self._percent)
            session = self._with_percent(session)
        return session

    def _with_percent(self, session: Session) -> Session:
        """A drying with its last percent, where that counts; judged only here."""
        if session.kind is SessionKind.DRYING and shows_percent(self._feature_info):
            session = replace(session, percent=self._percent)
        return session

    def _with_settings(self, session: Session, came: Mapping[WetDryDp, int]) -> Session:
        """The session with the settings we know; ``came`` are those just received."""
        if session.kind is not SessionKind.CLEAN:
            return self._with_run_settings(session, came)
        if _is_off_dock(session):
            if self._first is not None:
                self._first |= {dp: v for dp, v in came.items() if dp not in self._held}
            self._held |= came
            return self._with_missing(session)
        known = self._settings.get
        mode = known(WetDryDp.CLEAN_MODE)
        suction = suction_of(mode)
        came = {**self._held, **came}
        # What each value is compared with. What we remember from before a gap or a
        # sleep may be old, so the first one received since is no change; one held is
        # compared with the row, or with the first one after the sleep.
        before: dict[WetDryDp, int | None] = dict(self._received)
        row = {
            WetDryDp.CLEAN_MODE: session.mode,
            suction: session.suction,
            WetDryDp.WATER_LEVEL: session.water,
        }
        before |= {dp: value for dp, value in row.items() if dp in self._held}
        before |= self._first or {}
        used = [WetDryDp.CLEAN_MODE, suction]
        if mode == CleanMode.AUTO:
            used.append(WetDryDp.WATER_LEVEL)
        # Without a mode we do not know which of them the clean uses.
        changed = (
            session.mode is not None
            and not self._is_starting()
            and any(
                dp in came and before.get(dp) not in (None, came[dp]) for dp in used
            )
        )
        self._held = {}
        self._first = None
        return replace(
            session,
            mode=mode,
            suction=None if mode is None else known(suction),
            water=known(WetDryDp.WATER_LEVEL) if mode == CleanMode.AUTO else None,
            changed=session.changed or changed,
        )

    def _with_run_settings(
        self, session: Session, came: Mapping[WetDryDp, int]
    ) -> Session:
        """A self-clean or a drying with the settings of its start."""
        if self._is_starting():
            self._run_settings |= came
        else:
            self._run_settings = {**came, **self._run_settings}
        known = self._run_settings.get
        if session.kind is SessionKind.SELF_CLEAN:
            session = replace(session, intensity=intensity_of(self._run_settings))
            if session.temperature is None or session.from_setting:
                setting = known(WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET)
                session = replace(
                    session, temperature=setting, from_setting=setting is not None
                )
        elif session.drying is None or session.from_setting:
            setting = known(WetDryDp.SILENT_DRY_DURATION)
            session = replace(session, drying=setting, from_setting=setting is not None)
        return session

    def _with_missing(self, session: Session) -> Session:
        """A clean off the dock, with the settings that it lacks and no others."""
        known = self._settings.get
        mode = known(WetDryDp.CLEAN_MODE)
        if session.mode is None:
            session = replace(session, mode=mode)
        # The suction and the water of another mode are not those of the clean.
        if mode is None or mode != session.mode:
            return session
        if session.suction is None:
            session = replace(session, suction=known(suction_of(mode)))
        if session.water is None and mode == CleanMode.AUTO:
            session = replace(session, water=known(WetDryDp.WATER_LEVEL))
        return session


def intensity_of(settings: Mapping[WetDryDp, int]) -> int | None:
    """The intensity of a self-clean by the settings; 3 is "smart"."""
    if settings.get(WetDryDp.AUTO_SMART_SELF_CLEAN_SET) == 1:
        return _SMART_INTENSITY
    return settings.get(WetDryDp.AUTO_SELF_CLEAN_SET_MODE)


def suction_of(mode: int | None) -> WetDryDp:
    """The data point with the suction of a cleaning mode."""
    if mode == CleanMode.SPONGE:
        return WetDryDp.WATER_MODE_SUCTION
    return WetDryDp.SUCTION


def _is_off_dock(session: Session) -> bool:
    """A clean that is paused, or over: only what comes next tells."""
    return session.paused and session.kind is SessionKind.CLEAN


def _not_before(session: Session, now: int) -> int:
    """``now``, but not before the start or the last pause of the session."""
    pause = session.pauses[-1] if session.pauses else ()
    return max(session.start, now, *(at for at in pause if at is not None))
