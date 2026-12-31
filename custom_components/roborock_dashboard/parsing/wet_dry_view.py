"""What a card may say of the sessions of a wet-dry vacuum (Roborock's A01 "Dyad"
family): how the last drying ended, which runs belong to a clean, whether a self-clean
is missing and how long a drying still takes.

python-roborock has nothing like it. Which data tells the time left is compared with
the app plugin; the rest are our own rules, which say no more than was seen.

- The sessions come in the order in which they were recorded, the oldest first and the
  open one last. Only that order tells which was first: the wall clock may be set back
  between two of them. So what happened outside of a session is a ``Moment``, which
  has its place in that order.
- A run shorter than the limit (``short``) is stored, but not shown. That holds only for
  one whose start and end were both seen: of any other we know only the least it took.
  Not shown, a clean takes nothing from the clean before it: what follows a short lift
  still belongs to that one. It does make the brush wet.
- The percent of a drying whose end was not seen may be a minute old. So below the limit
  such a drying is never told as stopped at that percent; at the limit it is complete.
- A gap is a time in which messages may have been missed, as in ``wet_dry_sessions.py``.
- Known limits: a vacuum lifted from its dock and put back within the second in which a
  drying ended still counts as resting since. After a restart it is not known that it
  was used by hand (``handheld``) or in another way (``combo``) before, nor that only a
  paused self-clean was seen, as only sessions are stored.

Pure Python, no Home Assistant; nothing here logs anything.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Final, Literal

from .wet_dry import Phase, shows_percent
from .wet_dry_models import WetDryFeatures, drying_name
from .wet_dry_schedule import WetDrySchedule, next_run
from .wet_dry_sessions import Session, SessionKind

__all__ = [
    "CleanChain",
    "DryLine",
    "Moment",
    "SelfCleanLine",
    "chains",
    "dry_line",
    "is_complete",
    "is_short",
    "is_since",
    "joined",
    "minutes_left",
    "needs_self_clean",
    "over_at",
    "schedule_wait",
    "self_clean_line",
]

# The percent of a drying that has nothing left to do.
_FULL_PERCENT: Final = 100
# A run of the schedule that is further away is not waited for.
_WAIT: Final = timedelta(days=1)
# How long a fast drying takes for 1 %, on a vacuum with ``fast_estimate``.
_FAST_SECONDS_PER_PERCENT: Final = 3


@dataclass(frozen=True)
class Moment:
    """When something happened to the vacuum, by the clock and among its sessions."""

    # UTC seconds.
    at: int
    # The ``Session.key`` of the last session that had begun by then; of one that was
    # going on, the moment ended it. ``None``: there was none.
    after: str | None


@dataclass(frozen=True)
class DryLine:
    """How the last drying ended.

    ``dried``: complete, and the vacuum has rested on its dock since, without a gap.
    ``last_complete``: complete, but we did not see all that came after it.
    ``stopped``: seen to end before that, at ``percent``. ``until``: it is over, and we
    do not know whether it was complete.
    """

    kind: Literal["dried", "last_complete", "stopped", "until"]
    # UTC seconds: the end of the drying, or the last we heard of it.
    at: int
    # Of a stopped one only.
    percent: int | None = None


@dataclass(frozen=True)
class SelfCleanLine:
    """That no self-clean followed the last clean.

    ``none``: true once ``at`` has passed. ``unseen``: there may have been one in a gap,
    which was at ``at``; true at once.
    """

    kind: Literal["none", "unseen"]
    # UTC seconds.
    at: int
    # Of ``none`` only: when the schedule of the app may start the dock before that.
    planned: int | None = None


@dataclass(frozen=True)
class CleanChain:
    """A clean that is over, and the self-cleans and dryings that belong to it."""

    clean: Session
    # The oldest first; the last one may still go on.
    steps: tuple[Session, ...]


def is_complete(session: Session, dried_percent: int | None) -> bool | None:
    """Whether a drying went to its end; ``None`` when nobody can tell, or not yet.

    ``dried_percent`` is the percent from which it did; ``None`` while not known.
    """
    if session.end is None or dried_percent is None or session.percent is None:
        return None
    if session.percent >= dried_percent:
        return True
    return None if session.end_unknown else False


def dry_line(  # noqa: PLR0913 - the facts and the limits, each by its name
    sessions: Sequence[Session],
    *,
    gap: Moment | None,
    docked_since: int | None,
    wet: Moment | None,
    dried_percent: int | None,
    short: int,
) -> DryLine | None:
    """What to say of the last drying; ``None`` without one, or while one goes on.

    ``docked_since``: since when the vacuum rests on its dock, without a gap, and
    ``wet``: when it last began something that makes the brush wet, both ``None`` when
    not known. The brush being wet again takes away that a drying was complete.
    """
    index = _newest(sessions, SessionKind.DRYING, short)
    if index is None or (end := sessions[index].end) is None:
        return None
    drying = sessions[index]
    complete = is_complete(drying, dried_percent)
    if complete is None:
        return DryLine("until", end)
    if not complete:
        return DryLine("stopped", end, drying.percent)
    # Also a short clean makes the brush wet, and ``wet`` is forgotten at a restart.
    if is_since(sessions, index, wet) or any(
        session.kind is not SessionKind.DRYING for session in sessions[index:]
    ):
        return None
    # The message that ended the drying put the vacuum at rest: another time tells of a
    # stay that began later, or of a clock that was set.
    rested = docked_since == end and not drying.end_unknown
    if rested and not is_since(sessions, index, gap):
        return DryLine("dried", end)
    return DryLine("last_complete", end)


def chains(
    sessions: Sequence[Session], *, short: int, chain: int, limit: int
) -> list[CleanChain]:
    """The last cleans that are over, the newest first, each with what belongs to it.

    A self-clean or a drying belongs to the clean when it began at most ``chain``
    seconds after the step before it, the first one after the clean was seen to be over
    (``Session.over``), which may be long after its last exit. A clean that goes on is
    not among them.
    """
    found: list[CleanChain] = []
    steps: list[Session] = []
    # From the newest back; a short clean leaves the steps to the one before it.
    for session in reversed(sessions):
        if len(found) >= limit:
            break
        if session.kind is not SessionKind.CLEAN or is_short(session, short):
            steps.append(session)
            continue
        if session.end is not None:
            own = joined(session, reversed(steps), chain, short)
            found.append(CleanChain(session, own))
        steps = []
    return found


def self_clean_line(  # noqa: PLR0913 - the facts and the limits, each by its name
    sessions: Sequence[Session],
    *,
    gap: Moment | None,
    self_clean: Moment | None,
    waited: Moment | None,
    phase: Phase | None,
    phase_since: int | None,
    after: int,
    short: int,
    planned: int | None,
    grace: int,
) -> SelfCleanLine | None:
    """That no self-clean followed the last clean, and from when to say it.

    ``self_clean``: when the vacuum was last seen in a self-clean, also in a paused one,
    of which there may be no session. ``waited``: when it last left its dock after
    "none" could be said there: that word stays, so no later run of the schedule is
    waited for.

    ``none``: the clean was seen to end, and the vacuum has been on its dock since
    ``phase_since``; true once that is ``after`` seconds ago, and ``planned``, the run
    of the schedule to wait for (``schedule_wait``), ``grace`` seconds. ``unseen``:
    there was a gap after the clean, so there may have been one; true at once. Neither
    while a self-clean is scheduled.
    """
    index = _newest(sessions, SessionKind.CLEAN, short)
    if index is None or phase is Phase.SCHEDULED:
        return None
    clean = sessions[index]
    if (
        clean.end is None
        or is_since(sessions, index, self_clean)
        # Any later one, also one too short or too late to belong to the clean.
        or any(session.kind is SessionKind.SELF_CLEAN for session in sessions[index:])
    ):
        return None
    if gap is not None and is_since(sessions, index, gap):
        return SelfCleanLine("unseen", gap.at)
    if phase is Phase.DOCKED and phase_since is not None and not clean.end_unknown:
        at = phase_since + after
        if is_since(sessions, index, waited):
            planned = None
        if planned is not None:
            at = max(at, planned + grace)
        return SelfCleanLine("none", at, planned)
    return None


def needs_self_clean(
    sessions: Sequence[Session],
    *,
    gap: Moment | None,
    self_clean: Moment | None,
    short: int,
) -> bool | None:
    """Whether no self-clean followed the last clean; ``None``: not known.

    True as soon as the clean is over, also when a schedule may still start the dock.
    False while a clean goes on. Not known when one or a self-clean may have been
    missed: after a gap, until a shown clean or any self-clean was recorded. A drying
    alone proves neither, as it can be started by hand.
    ``self_clean`` is that of ``self_clean_line``.
    """
    clean = _newest(sessions, SessionKind.CLEAN, short)
    if clean is not None and sessions[clean].end is None:
        return False
    begun = 0 if clean is None else clean + 1
    missed = _place(sessions, gap)
    seen = _place(sessions, self_clean)
    # One seen only as it was paused is no session. After the same one as the gap, only
    # the clock tells which of the two was first.
    if (
        self_clean is not None
        and seen >= begun
        and (gap is None or (seen, self_clean.at) >= (missed, gap.at))
    ):
        return False
    if all(
        session.kind is SessionKind.DRYING
        or (session.kind is SessionKind.CLEAN and is_short(session, short))
        for session in sessions[missed:]
    ):
        return None
    # A clean or a self-clean since the gap: what followed the last clean was seen.
    return all(
        session.kind is not SessionKind.SELF_CLEAN for session in sessions[begun:]
    )


def schedule_wait(
    schedule: WetDrySchedule | None, docked_since: datetime
) -> datetime | None:
    """The run of the schedule to wait for, in UTC; ``None`` without one.

    The first one after the vacuum was docked, if that is at most a day later. So one
    that runs once is waited for also right after its time, and one that was over as the
    vacuum was docked is not: its next date is most of a year away. ``docked_since`` is
    aware, in the zone of the schedule. One that is not known (``None``) says nothing.
    """
    if schedule is None:
        return None
    run = next_run(schedule, docked_since)
    return run if run is not None and run - docked_since <= _WAIT else None


def minutes_left(
    features: WetDryFeatures,
    *,
    feature_info: int | None,
    countdown: int | None,
    percent: int | None,
    drying: int | None,
) -> tuple[int, bool] | None:
    """The minutes a drying still takes, and whether that is an estimate.

    A vacuum that tells no percent tells the time (``countdown``, in minutes). For one
    that does, only a fast drying can be estimated, and only on some models. ``percent``
    and ``drying`` (its mode) are those of this run. ``None`` when nothing can be said,
    also until the vacuum told what it tells (``feature_info``).
    """
    told_percent = shows_percent(feature_info)
    if told_percent is None:
        return None
    if not told_percent:
        return (countdown, False) if countdown is not None and countdown > 0 else None
    if (
        not features.fast_estimate
        or percent is None
        or not 0 <= percent < _FULL_PERCENT
        or drying is None
        or drying_name(features, drying) != ("fast", None)
    ):
        return None
    return -(-(_FULL_PERCENT - percent) * _FAST_SECONDS_PER_PERCENT // 60), True


def is_since(sessions: Sequence[Session], index: int, moment: Moment | None) -> bool:
    """Whether the moment came after the session at ``index`` was over."""
    return moment is not None and any(
        session.key == moment.after for session in sessions[index:]
    )


def _place(sessions: Sequence[Session], moment: Moment | None) -> int:
    """How many of the sessions had begun by the moment; 0 when that is not known."""
    if moment is None:
        return 0
    return next(
        (
            index + 1
            for index in reversed(range(len(sessions)))
            if sessions[index].key == moment.after
        ),
        0,
    )


def _newest(sessions: Sequence[Session], kind: SessionKind, short: int) -> int | None:
    """The place of the newest shown session of a kind."""
    return next(
        (
            index
            for index in reversed(range(len(sessions)))
            if sessions[index].kind is kind and not is_short(sessions[index], short)
        ),
        None,
    )


def is_short(session: Session, short: int) -> bool:
    """Whether the session is over and surely took less than ``short`` seconds."""
    return (
        session.end is not None
        and session.seconds < short
        and not (session.start_unknown or session.end_unknown)
    )


def over_at(session: Session) -> int:
    """When a session was over, as what follows it is measured from."""
    return session.last if session.over is None else session.over


def joined(
    first: Session, after: Iterable[Session], chain: int, short: int
) -> tuple[Session, ...]:
    """The shown steps after a session, up to the first one that began too late.

    The session is a clean, or a self-clean without one; ``after`` has the sessions
    recorded since, also those that are not shown.
    """
    steps: list[Session] = []
    # The last shown one, and the last one recorded.
    before = recorded = first
    ended = over_at(first)
    for step in after:
        if not is_short(step, short):
            # Below 0 the clock was set back, and only their order tells that they
            # belong together. Only the last session has no end.
            distance = step.start - ended
            if distance > chain or (distance < 0 and recorded is not before):
                break
            steps.append(step)
            before, ended = step, step.last
        recorded = step
    return tuple(steps)
