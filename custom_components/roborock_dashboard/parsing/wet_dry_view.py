"""What a card may say of the sessions of a wet-dry vacuum (Roborock's A01 "Dyad"
family): how the last drying ended, which runs belong to a clean, whether a self-clean
is missing and how long a drying still takes.

python-roborock has nothing like it. Which data tells the time left is compared with
the app plugin; the rest are our own rules, which say no more than was seen.

- The sessions may come in any order; here they go by their start. The wall clock may be
  set back between two of them, so one may begin "before" the one before it has ended.
- A run shorter than the limit (``short``) is stored, but not shown. That holds only for
  one whose start and end were both seen: of any other we know only the least it took.
  Not shown, a clean still ends what belongs to the clean before it.
- The percent of a drying whose end was not seen may be a minute old. So below the limit
  such a drying is never told as stopped at that percent; at the limit it is complete.
- A gap is a time in which messages may have been missed, as in ``wet_dry_sessions.py``.
  One in the same second as an end counts as after it.

Pure Python, no Home Assistant; nothing here logs anything.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Final, Literal

from .wet_dry import Phase, shows_percent
from .wet_dry_models import WetDryFeatures, drying_name
from .wet_dry_sessions import Session, SessionKind

__all__ = [
    "CleanChain",
    "DryLine",
    "chains",
    "dry_line",
    "is_complete",
    "minutes_left",
    "self_clean_line",
]

# Runs that begin in the same second go in the order of one use of the vacuum.
_ORDER: Final = tuple(SessionKind)
# The phases that make the self-clean one that was seen, or one still to come.
_SELF_CLEAN_PHASES: Final = frozenset(
    {Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED, Phase.SCHEDULED}
)
# The percent of a drying that has nothing left to do.
_FULL_PERCENT: Final = 100
# How long a fast drying takes for 1 %, on a vacuum with ``fast_estimate``.
_FAST_SECONDS_PER_PERCENT: Final = 3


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
    gap_at: int | None,
    docked_since: int | None,
    wet_since: int | None,
    dried_percent: int | None,
    short: int,
) -> DryLine | None:
    """What to say of the last drying; ``None`` without one, or while one goes on.

    ``docked_since``: since when the vacuum rests on its dock, without a gap, and
    ``wet_since``: when it last began something that makes the brush wet, both ``None``
    when not known. The brush being wet again takes away that a drying was complete.
    """
    ordered = _shown(_in_order(sessions), short)
    drying = _newest(ordered, SessionKind.DRYING)
    if drying is None or drying.end is None:
        return None
    end = drying.end
    complete = is_complete(drying, dried_percent)
    if complete is None:
        return DryLine("until", end)
    if not complete:
        return DryLine("stopped", end, drying.percent)
    # Also a short clean makes the brush wet, and ``wet_since`` forgets at a restart.
    if (wet_since is not None and wet_since >= end) or any(
        session.kind is not SessionKind.DRYING and session.start > drying.start
        for session in sessions
    ):
        return None
    # The message that ended the drying put the vacuum at rest: another time tells of a
    # stay that began later, or of a clock that was set.
    rested = docked_since == end and not drying.end_unknown
    if rested and not _is_since(gap_at, end):
        return DryLine("dried", end)
    return DryLine("last_complete", end)


def chains(
    sessions: Sequence[Session], *, short: int, chain: int, limit: int
) -> list[CleanChain]:
    """The last cleans that are over, the newest first, each with what belongs to it.

    A self-clean or a drying belongs to the clean when it began at most ``chain``
    seconds after the step before it. A clean that goes on is not among them.
    """
    found: list[CleanChain] = []
    steps: list[Session] = []
    # From the newest back; a clean that is not shown takes its steps with it.
    for session in reversed(_in_order(sessions)):
        if len(found) >= limit:
            break
        if session.kind is not SessionKind.CLEAN:
            steps.append(session)
            continue
        after, steps = _shown(reversed(steps), short), []
        if session.end is not None and not _is_short(session, short):
            found.append(CleanChain(session, _joined(session, after, chain)))
    return found


def self_clean_line(  # noqa: PLR0913 - the facts and the limits, each by its name
    sessions: Sequence[Session],
    *,
    gap_at: int | None,
    phase: Phase | None,
    phase_since: int | None,
    after: int,
    short: int,
) -> tuple[Literal["none", "unseen"], int] | None:
    """That no self-clean followed the last clean, and from when to say it.

    ``none``: it was seen to end, and the vacuum has been on its dock since
    ``phase_since``; true once that is ``after`` seconds ago. ``unseen``: there was a
    gap after the clean, so there may have been one. That is said at once while the
    vacuum has told no phase since the gap. Neither while a self-clean is scheduled.
    """
    ordered = _in_order(sessions)
    clean = _newest(_shown(ordered, short), SessionKind.CLEAN)
    if (
        clean is None
        or clean.end is None
        or phase in _SELF_CLEAN_PHASES
        # Any later one, also one too short or too late to belong to the clean.
        or any(
            session.kind is SessionKind.SELF_CLEAN
            for session in ordered[ordered.index(clean) :]
        )
    ):
        return None
    if clean.end_unknown or _is_since(gap_at, clean.end):
        if phase is not None and phase_since is not None:
            return "unseen", phase_since + after
        return "unseen", clean.end if gap_at is None else gap_at
    if phase is Phase.DOCKED and phase_since is not None:
        return "none", phase_since + after
    return None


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


def _in_order(sessions: Iterable[Session]) -> list[Session]:
    return sorted(sessions, key=lambda row: (row.start, _ORDER.index(row.kind)))


def _newest(ordered: Sequence[Session], kind: SessionKind) -> Session | None:
    return next((row for row in reversed(ordered) if row.kind is kind), None)


def _is_short(session: Session, short: int) -> bool:
    """Whether the session is over and surely took less than ``short`` seconds."""
    return (
        session.end is not None
        and session.seconds < short
        and not (session.start_unknown or session.end_unknown)
    )


def _shown(sessions: Iterable[Session], short: int) -> list[Session]:
    return [session for session in sessions if not _is_short(session, short)]


def _is_since(gap_at: int | None, end: int) -> bool:
    return gap_at is not None and gap_at >= end


def _joined(
    clean: Session, after: Iterable[Session], chain: int
) -> tuple[Session, ...]:
    """The steps after the clean, up to the first one that began too late."""
    steps: list[Session] = []
    before = clean
    for step in after:
        # Below 0 when the clock was set back. Only the last session has no end.
        if step.start - before.last > chain:
            break
        steps.append(step)
        before = step
    return tuple(steps)
