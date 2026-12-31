"""The history of a wet-dry vacuum (Roborock's A01 "Dyad" family): its cleans with what
the dock did after each, out of the recorded sessions.

python-roborock has nothing like it, and the vacuum keeps no history. These are our own
rules, which say no more than was seen.

- The order is that in which the sessions were recorded, as in ``wet_dry_view.py``.
- What belongs to a clean ends with the next clean that is shown and over. So a short
  lift takes no self-clean away from the clean before it, and a clean that goes on
  changes nothing.
- "None" needs a proof that nothing was missed; without one it is "unknown". A row
  stored before ``Session.gap_before`` was kept has no such proof.
- "None" that was said never becomes "waiting" as the vacuum is lifted
  (``Newest.waited``); only a run that begins or is scheduled is waited for again.
- While the vacuum cleans itself the newest clean waits, unless an earlier run has given
  the word already.
- Known limit: a self-clean seen only as it was paused makes no session. It is "done"
  for the newest clean, with a drying that is "unknown", and "unknown" once the next
  clean is over.

Pure Python, no Home Assistant; nothing here logs anything.
"""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from itertools import takewhile
from typing import Final, Literal

from .wet_dry import Phase
from .wet_dry_sessions import Session, SessionKind
from .wet_dry_view import Moment, is_complete, is_short, is_since, joined, over_at

__all__ = ["HistoryEntry", "Newest", "StepState", "history_entries", "page"]

# Whether a self-clean or a drying followed a clean. ``done``: it ran, also when nobody
# can tell whether to its end. ``later``: it began too late after the clean.
# ``waiting``: it goes on, or it is too early to say that there is none.
type StepState = Literal["done", "stopped", "later", "waiting", "none", "unknown"]

_SELF_CLEAN_PHASES: Final = frozenset({Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED})


@dataclass(frozen=True)
class Newest:
    """What is known only of the end of the record, so of the newest clean."""

    # Whether messages may have been missed since the session recorded last.
    missed: bool
    # When the vacuum was last seen in a self-clean, also in one seen only paused.
    self_clean: Moment | None
    # Asleep off its dock it is still off the dock; ``None``: not known.
    phase: Phase | None
    # From when "no self-clean" may be said (``self_clean_line``).
    none_from: int | None
    # When the vacuum last left its dock after ``none_from`` had passed.
    waited: Moment | None


@dataclass(frozen=True)
class HistoryEntry:
    """A clean with its self-cleans and dryings, or runs that belong to no clean."""

    # The clean, or the first run of an entry without one.
    first: Session
    # The oldest first; the last one may still go on.
    steps: tuple[Session, ...]
    # Both ``None`` without a clean.
    self_clean: StepState | None
    drying: StepState | None
    # With "waiting": from then on it is "none"; ``None``: nobody knows when.
    waits_until: int | None

    @property
    def key(self) -> str:
        """What tells the entry from the others of its vacuum."""
        return self.first.key


@dataclass(frozen=True)
class _Limits:
    """The limits of ``const.py``."""

    short: int
    chain: int
    dried_percent: int


def history_entries(
    sessions: Sequence[Session],
    newest: Newest,
    *,
    short: int,
    chain: int,
    dried_percent: int,
) -> list[HistoryEntry]:
    """The entries, the newest first.

    ``sessions`` are all that were recorded, in that order, the open one last. A
    clean that goes on is no entry, nor a run alone whose first one does.
    """
    limits = _Limits(short, chain, dried_percent)
    entries: list[HistoryEntry] = []
    # The shown clean after the place where we are, and what lies between.
    following: Session | None = None
    after: list[Session] = []
    for index in reversed(range(len(sessions))):
        session = sessions[index]
        if (
            session.kind is not SessionKind.CLEAN
            or session.end is None
            or is_short(session, short)
        ):
            after.append(session)
            continue
        after.reverse()
        runs = [run for run in after if not _is_open_clean(run)]
        steps = joined(session, runs, chain, short)
        entries += reversed(_alone(runs, steps, limits))
        if following is None:
            entry = _newest_entry(sessions, index, steps, after, newest, limits)
        else:
            missed = _missed(after, following)
            states: list[StepState] = [
                _recorded(kind, session, steps, after, limits)
                or ("unknown" if missed else "none")
                for kind in (SessionKind.SELF_CLEAN, SessionKind.DRYING)
            ]
            entry = HistoryEntry(session, steps, states[0], states[1], None)
        entries.append(entry)
        following, after = session, []
    after.reverse()
    runs = [run for run in after if not _is_open_clean(run)]
    entries += reversed(_alone(runs, (), limits))
    return entries


def page(
    entries: Sequence[HistoryEntry], *, before: str | None, limit: int
) -> tuple[list[HistoryEntry], bool]:
    """The next entries after the one with the key ``before``, and whether more follow.

    The newest ones without a key; none for a key that no entry has.
    """
    start = 0
    if before is not None:
        places = (place for place, entry in enumerate(entries) if entry.key == before)
        if (place := next(places, None)) is None:
            return [], False
        start = place + 1
    end = start + limit
    return list(entries[start:end]), end < len(entries)


def _is_open_clean(session: Session) -> bool:
    return session.kind is SessionKind.CLEAN and session.end is None


def _alone(
    runs: Sequence[Session], steps: Sequence[Session], limits: _Limits
) -> list[HistoryEntry]:
    """The entries of the shown runs that are no step of a clean, the oldest first.

    A self-clean has the dryings that follow it, as after a clean.
    """
    taken = {step.key for step in steps}
    entries: list[HistoryEntry] = []

    def dryings(place: int) -> Iterator[Session]:
        """What follows the run there, up to the next shown self-clean."""
        return takewhile(
            lambda run: run.kind is SessionKind.DRYING or is_short(run, limits.short),
            (runs[later] for later in range(place + 1, len(runs))),
        )

    for place, run in enumerate(runs):
        if run.end is None or run.key in taken or is_short(run, limits.short):
            continue
        own: tuple[Session, ...] = ()
        if run.kind is SessionKind.SELF_CLEAN:
            own = joined(run, dryings(place), limits.chain, limits.short)
        taken.update(step.key for step in own)
        entries.append(HistoryEntry(run, own, None, None, None))
    return entries


def _recorded(
    kind: SessionKind,
    clean: Session,
    steps: Sequence[Session],
    after: Sequence[Session],
    limits: _Limits,
) -> StepState | None:
    """What the sessions after a clean tell of a kind; ``None`` when there is none."""
    # One that goes on takes back no word that an earlier one, also a short one, gave.
    own = [step for step in steps if step.kind is kind and step.end is not None]
    if own:
        last = own[-1]
        cut = is_complete(last, limits.dried_percent) is False
        return "stopped" if last.stopped or cut else "done"
    # The first one, so that a later one does not change the word.
    other = next((session for session in after if session.kind is kind), None)
    if other is None:
        return None
    if other.end is None:
        return "waiting"
    # It may be no step for another reason, as a clock that was set back.
    late = other.start - over_at(clean) > limits.chain
    return "later" if late and not is_short(other, limits.short) else "done"


def _missed(after: Sequence[Session], following: Session | None) -> bool:
    """Whether something may have been missed between a clean and the next shown one."""
    marked = after if following is None else (*after, following)
    return any(session.gap_before is not False for session in marked) or any(
        session.end_unknown for session in after
    )


def _newest_entry(  # noqa: PLR0913, PLR0917 - the clean, what followed it, the facts
    sessions: Sequence[Session],
    index: int,
    steps: tuple[Session, ...],
    after: Sequence[Session],
    newest: Newest,
    limits: _Limits,
) -> HistoryEntry:
    """The entry of the newest clean, of which the vacuum may still change the end."""
    unknown = _missed(after, None) or newest.missed or newest.phase is None
    waited = is_since(sessions, index, newest.waited)

    clean = sessions[index]
    self_clean = _recorded(SessionKind.SELF_CLEAN, clean, steps, after, limits)
    if self_clean is None:
        if newest.phase in _SELF_CLEAN_PHASES:
            # Also one without a session, whose start was not seen.
            self_clean = "waiting"
        elif is_since(sessions, index, newest.self_clean):
            self_clean = "done"
        elif unknown:
            self_clean = "unknown"
        elif newest.phase is not Phase.SCHEDULED and waited:
            self_clean = "none"
        else:
            self_clean = "waiting"

    drying = _recorded(SessionKind.DRYING, clean, steps, after, limits)
    if drying is None:
        if unknown:
            drying = "unknown"
        elif newest.phase is Phase.SCHEDULED or newest.phase in _SELF_CLEAN_PHASES:
            drying = "waiting"
        else:
            # The vacuum would dry right after a self-clean: once that is over there is
            # nothing to wait for.
            drying = "waiting" if self_clean == "waiting" else "none"

    # On the dock no run goes on, so what waits there waits for this time.
    timed = newest.phase is Phase.DOCKED and self_clean == "waiting"
    return HistoryEntry(
        clean,
        steps,
        self_clean,
        drying,
        newest.none_from if timed else None,
    )
