"""The history of a wet-dry vacuum: its entries, and what followed each clean."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace

import pytest

from custom_components.roborock_dashboard.const import (
    WET_DRY_CHAIN_SECONDS,
    WET_DRY_DRIED_PERCENT,
    WET_DRY_SHORT_SECONDS,
)
from custom_components.roborock_dashboard.parsing.wet_dry import Phase
from custom_components.roborock_dashboard.parsing.wet_dry_history import (
    HistoryEntry,
    Newest,
    StepState,
    history_entries,
    page,
)
from custom_components.roborock_dashboard.parsing.wet_dry_sessions import (
    Session,
    SessionKind,
)
from custom_components.roborock_dashboard.parsing.wet_dry_view import Moment, chains

T0 = 1_800_000_000
HOUR = 3600
DAY = 24 * HOUR


def _run(kind: SessionKind, start: int, end: int | None, **fields: object) -> Session:
    """A session in seconds after ``T0``, with nothing missed before it."""
    last = start + 60 if end is None else end
    row = Session(
        kind,
        start=T0 + start,
        end=None if end is None else T0 + end,
        seconds=last - start,
        last=T0 + last,
        gap_before=False,
    )
    return replace(row, **fields)  # type: ignore[arg-type]  # any field, by its name


def _clean(start: int, end: int | None, **fields: object) -> Session:
    return _run(SessionKind.CLEAN, start, end, **fields)


def _self_clean(start: int, end: int | None, **fields: object) -> Session:
    return _run(SessionKind.SELF_CLEAN, start, end, **fields)


def _drying(start: int, end: int | None, **fields: object) -> Session:
    return _run(SessionKind.DRYING, start, end, **{"percent": 100, **fields})


CLEAN = _clean(0, 600)
SELF_CLEAN = _self_clean(610, 700)
DRYING = _drying(700, 1000)
# The next clean, a day later.
NEXT = _clean(DAY, DAY + 600)
# The first time at which "no self-clean" may be said.
FROM = T0 + 785

ON_DOCK = Newest(
    missed=False, self_clean=None, phase=Phase.DOCKED, none_from=FROM, waited=None
)
OFF_DOCK = replace(ON_DOCK, phase=Phase.OFF_DOCK, none_from=None)


def _entries(
    *sessions: Session, newest: Newest = ON_DOCK, dried_percent: int = 100
) -> list[HistoryEntry]:
    return history_entries(
        sessions,
        newest,
        short=WET_DRY_SHORT_SECONDS,
        chain=WET_DRY_CHAIN_SECONDS,
        dried_percent=dried_percent,
    )


def _states(
    entry: HistoryEntry,
) -> tuple[StepState | None, StepState | None, int | None]:
    return entry.self_clean, entry.drying, entry.waits_until


def _of(
    clean: Session, *sessions: Session, newest: Newest = ON_DOCK
) -> tuple[StepState | None, StepState | None, int | None]:
    """The states of the entry of a clean."""
    [entry] = [e for e in _entries(*sessions, newest=newest) if e.first == clean]
    return _states(entry)


def _after(session: Session) -> Moment:
    return Moment(T0 + 5, session.key)


def test_a_use_is_one_entry() -> None:
    assert _entries(CLEAN, SELF_CLEAN, DRYING) == [
        HistoryEntry(CLEAN, (SELF_CLEAN, DRYING), "done", "done", None)
    ]
    assert _entries(CLEAN, SELF_CLEAN, DRYING)[0].key == CLEAN.key
    assert _entries() == []


def test_the_newest_come_first_and_neither_an_open_nor_a_short_clean() -> None:
    short, open_ = _clean(DAY + 700, DAY + 729), _clean(2 * DAY, None)
    entries = _entries(CLEAN, SELF_CLEAN, DRYING, NEXT, short, open_, newest=OFF_DOCK)
    assert [entry.first for entry in entries] == [NEXT, CLEAN]
    assert _entries(open_) == []


@pytest.mark.parametrize("newest", [True, False], ids=["newest", "older"])
@pytest.mark.parametrize(
    ("steps", "self_clean", "drying"),
    [
        pytest.param([SELF_CLEAN, DRYING], "done", "done", id="to the end"),
        pytest.param([replace(SELF_CLEAN, stopped=True)], "stopped", "none"),
        pytest.param(
            [SELF_CLEAN, replace(DRYING, percent=60)], "done", "stopped", id="60 %"
        ),
        # Nobody can tell whether to its end.
        pytest.param(
            [SELF_CLEAN, replace(DRYING, percent=None)], "done", "done", id="no percent"
        ),
        pytest.param(
            [SELF_CLEAN, replace(DRYING, percent=60, end_unknown=True)],
            "done",
            "done",
            id="end unseen",
        ),
        # The last one of its kind counts.
        pytest.param(
            [replace(SELF_CLEAN, stopped=True), _self_clean(800, 900)],
            "done",
            "none",
            id="stopped and done",
        ),
        pytest.param([_self_clean(610, 620)], "done", "none", id="too short"),
        pytest.param([_drying(610, 620)], "none", "done", id="too short a drying"),
        pytest.param(
            [_self_clean(5 * HOUR, 5 * HOUR + 90)], "later", "none", id="too late"
        ),
        pytest.param(
            [SELF_CLEAN, _drying(5 * HOUR, 6 * HOUR)], "done", "later", id="late drying"
        ),
        # The first one says it, so the word stays.
        pytest.param(
            [_self_clean(610, 620), _self_clean(5 * HOUR, 5 * HOUR + 90)],
            "done",
            "none",
            id="too short, then too late",
        ),
    ],
)
def test_what_was_recorded_after_a_clean(
    steps: list[Session], self_clean: StepState, drying: StepState, newest: bool
) -> None:
    later = [] if newest else [NEXT]
    waited = replace(ON_DOCK, waited=_after(CLEAN))
    assert _of(CLEAN, CLEAN, *steps, *later, newest=waited) == (
        self_clean,
        drying,
        None,
    )


def test_a_step_that_goes_on_waits_without_a_time() -> None:
    washing = replace(ON_DOCK, phase=Phase.SELF_CLEANING, none_from=None)
    open_ = _self_clean(610, None)
    assert _of(CLEAN, CLEAN, open_, newest=washing) == ("waiting", "waiting", None)
    # Also once "none" was said: it does run.
    washing = replace(washing, waited=_after(CLEAN))
    assert _of(CLEAN, CLEAN, open_, newest=washing) == ("waiting", "waiting", None)
    drying = replace(ON_DOCK, phase=Phase.DRYING, none_from=None)
    steps = [SELF_CLEAN, _drying(700, None)]
    assert _of(CLEAN, CLEAN, *steps, newest=drying) == ("done", "waiting", None)


def test_a_late_self_clean_that_goes_on_is_told_and_no_entry_yet() -> None:
    washing = replace(ON_DOCK, phase=Phase.SELF_CLEANING, none_from=None)
    late = _self_clean(5 * HOUR, None)
    [entry] = _entries(CLEAN, late, newest=washing)
    assert (entry.first, entry.steps) == (CLEAN, ())
    assert _states(entry) == ("waiting", "waiting", None)
    # The same for a drying, and not when an earlier run has given the word.
    drying = replace(ON_DOCK, phase=Phase.DRYING, none_from=None)
    dries = _drying(5 * HOUR, None)
    assert _of(CLEAN, CLEAN, SELF_CLEAN, dries, newest=drying) == (
        "done",
        "waiting",
        None,
    )
    assert _of(CLEAN, CLEAN, SELF_CLEAN, late, newest=washing)[0] == "done"


def test_a_further_run_that_goes_on_takes_no_word_back() -> None:
    """Also one soon enough to be a step of the clean."""
    washing = replace(ON_DOCK, phase=Phase.SELF_CLEANING, none_from=None)
    again = _self_clean(1100, None)
    steps = [SELF_CLEAN, DRYING]
    assert _of(CLEAN, CLEAN, *steps, again, newest=washing) == ("done", "done", None)
    stopped = replace(SELF_CLEAN, stopped=True)
    assert _of(CLEAN, CLEAN, stopped, again, newest=washing)[0] == "stopped"
    short = _self_clean(610, 620)
    assert _of(CLEAN, CLEAN, short, again, newest=washing)[0] == "done"
    drying = replace(ON_DOCK, phase=Phase.DRYING, none_from=None)
    dries = _drying(1100, None)
    assert _of(CLEAN, CLEAN, *steps, dries, newest=drying)[1] == "done"


@pytest.mark.parametrize("missed", [False, True])
@pytest.mark.parametrize("phase", [Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED])
def test_a_self_clean_without_a_session_is_waited_for_while_it_goes_on(
    phase: Phase, missed: bool
) -> None:
    seen = replace(
        ON_DOCK, phase=phase, none_from=None, self_clean=_after(CLEAN), missed=missed
    )
    for newest in (seen, replace(seen, waited=_after(CLEAN))):
        assert _of(CLEAN, CLEAN, newest=newest)[0] == "waiting"


def test_a_self_clean_seen_only_paused_is_done_once_it_is_over() -> None:
    """There is no session of it, and only of the newest clean it is known."""
    seen = replace(ON_DOCK, none_from=None, self_clean=_after(CLEAN))
    assert _of(CLEAN, CLEAN, newest=seen) == ("done", "none", None)
    # Its start was missed, and with it maybe a drying.
    missed = replace(seen, missed=True)
    assert _of(CLEAN, CLEAN, newest=missed) == ("done", "unknown", None)
    # One from before the clean says nothing.
    before = replace(seen, phase=Phase.DOCKED, self_clean=_after(CLEAN))
    assert _of(NEXT, CLEAN, NEXT, newest=before)[0] == "waiting"


@pytest.mark.parametrize("mark", [True, None])
def test_a_gap_before_a_later_session_hides_what_may_have_been(
    mark: bool | None,
) -> None:
    after = replace(NEXT, gap_before=mark)
    assert _of(CLEAN, CLEAN, after) == ("unknown", "unknown", None)
    # A short clean and one that goes on tell of a gap too.
    short = _clean(HOUR, HOUR + 5, gap_before=mark)
    assert _of(CLEAN, CLEAN, short, NEXT) == ("unknown", "unknown", None)
    goes_on = replace(after, end=None)
    away = replace(OFF_DOCK, phase=Phase.CLEANING)
    assert _of(CLEAN, CLEAN, goes_on, newest=away) == ("unknown", "unknown", None)
    # The gap before the clean itself does not.
    assert _of(CLEAN, replace(CLEAN, gap_before=False), NEXT)[0] == "none"
    [_, entry] = _entries(replace(CLEAN, gap_before=mark), NEXT)
    assert _states(entry) == ("none", "none", None)


def test_a_clean_of_an_old_release_without_a_self_clean_is_not_known() -> None:
    old = [replace(row, gap_before=None) for row in (CLEAN, NEXT)]
    entries = _entries(*old, newest=replace(ON_DOCK, missed=True))
    assert [_states(entry) for entry in entries] == [("unknown", "unknown", None)] * 2


def test_a_recorded_self_clean_counts_whatever_the_gaps() -> None:
    rows = [replace(row, gap_before=None) for row in (CLEAN, SELF_CLEAN, DRYING, NEXT)]
    assert _of(rows[0], *rows) == ("done", "done", None)
    # Without the drying nobody knows of it.
    assert _of(rows[0], rows[0], rows[1], rows[3]) == ("done", "unknown", None)


def test_an_unknown_end_in_between_hides_what_may_have_been() -> None:
    cut = replace(SELF_CLEAN, end_unknown=True)
    assert _of(CLEAN, CLEAN, cut, NEXT) == ("done", "unknown", None)
    short = _clean(HOUR, HOUR + 5, end_unknown=True, start_unknown=False)
    # Its end was not seen, so it is a clean that is shown.
    assert _of(CLEAN, CLEAN, short) == ("none", "none", None)


def test_an_unknown_end_of_the_clean_or_the_next_one_alone_hides_nothing() -> None:
    clean = replace(CLEAN, end_unknown=True)
    after = replace(NEXT, end_unknown=True)
    assert _of(clean, clean, after) == ("none", "none", None)


def test_a_gap_after_the_newest_clean() -> None:
    gap = replace(ON_DOCK, missed=True, none_from=None)
    assert _of(CLEAN, CLEAN, newest=gap) == ("unknown", "unknown", None)
    # Also once "none" was said.
    waited = replace(gap, waited=_after(CLEAN))
    assert _of(CLEAN, CLEAN, newest=waited) == ("unknown", "unknown", None)
    # That gap says nothing of the clean before.
    assert _of(CLEAN, CLEAN, NEXT, newest=gap)[0] == "none"
    no_phase = replace(ON_DOCK, phase=None, none_from=None)
    assert _of(CLEAN, CLEAN, newest=no_phase) == ("unknown", "unknown", None)


def test_a_scheduled_self_clean_is_waited_for() -> None:
    scheduled = replace(ON_DOCK, phase=Phase.SCHEDULED, none_from=None)
    assert _of(CLEAN, CLEAN, newest=scheduled) == ("waiting", "waiting", None)
    # Also once "none" could be said: it does come.
    waited = replace(scheduled, waited=_after(CLEAN))
    assert _of(CLEAN, CLEAN, newest=waited) == ("waiting", "waiting", None)


def test_a_scheduled_self_clean_hours_later_is_later_and_an_entry_of_its_own() -> None:
    self_clean = _self_clean(5 * HOUR, 5 * HOUR + 90)
    drying = _drying(5 * HOUR + 90, 6 * HOUR)
    for later in ([], [NEXT]):
        entries = _entries(CLEAN, self_clean, drying, *later)
        assert entries[len(later) :] == [
            HistoryEntry(self_clean, (drying,), None, None, None),
            HistoryEntry(CLEAN, (), "later", "later", None),
        ]


def test_runs_without_a_clean_are_entries_of_their_own() -> None:
    second = _self_clean(1100, 1200)
    late = _drying(1200 + 3 * HOUR, 1300 + 3 * HOUR)
    alone = _drying(1400 + 3 * HOUR, 1500 + 3 * HOUR)
    hidden = _self_clean(1050, 1060)
    entries = _entries(SELF_CLEAN, DRYING, hidden, second, late, alone, CLEAN)
    assert [(entry.first, entry.steps) for entry in entries] == [
        (CLEAN, ()),
        (alone, ()),
        (late, ()),
        (second, ()),
        (SELF_CLEAN, (DRYING,)),
    ]
    assert {_states(entry) for entry in entries[1:]} == {(None, None, None)}


def test_a_run_alone_is_an_entry_once_its_first_is_over() -> None:
    open_drying = _drying(700, None)
    assert _entries(_self_clean(610, None)) == []
    assert _entries(open_drying) == []
    assert _entries(SELF_CLEAN, open_drying) == [
        HistoryEntry(SELF_CLEAN, (open_drying,), None, None, None)
    ]


def test_a_short_lift_leaves_the_clean_its_self_clean() -> None:
    lifted = _clean(620, 640)
    self_clean = _self_clean(650, 740)
    entries = _entries(CLEAN, lifted, self_clean)
    assert [(entry.first, entry.steps) for entry in entries] == [(CLEAN, (self_clean,))]
    assert entries[0].self_clean == "done"


def test_after_a_short_clean_with_the_clock_set_back_a_self_clean_is_not_late() -> None:
    """They are not said to belong together, nor that it came too late."""
    lifted = _clean(620, 640)
    self_clean = _self_clean(650 - HOUR, 740 - HOUR)
    entries = _entries(CLEAN, lifted, self_clean)
    assert [entry.first for entry in entries] == [self_clean, CLEAN]
    assert entries[1].self_clean == "done"


def test_the_newest_clean_waits_until_its_time_is_over_on_the_dock() -> None:
    off = _of(CLEAN, CLEAN, newest=OFF_DOCK)
    assert off == ("waiting", "waiting", None)
    assert _of(CLEAN, CLEAN) == ("waiting", "waiting", FROM)
    # Lifted before that time, the same as before.
    assert _of(CLEAN, CLEAN, newest=OFF_DOCK) == off
    # After it, wherever the vacuum is since, also in a clean that goes on or was short.
    waited = replace(OFF_DOCK, waited=_after(CLEAN))
    assert _of(CLEAN, CLEAN, newest=waited) == ("none", "none", None)
    docked = replace(ON_DOCK, none_from=FROM + 900, waited=_after(CLEAN))
    assert _of(CLEAN, CLEAN, newest=docked) == ("none", "none", None)
    for clean in (_clean(2000, None), _clean(2000, 2010)):
        assert _of(CLEAN, CLEAN, clean, newest=waited) == ("none", "none", None)
    # It is of that clean only.
    assert _of(NEXT, CLEAN, NEXT, newest=docked)[0] == "waiting"


def test_a_clean_that_goes_on_changes_nothing_for_the_one_before() -> None:
    cleaning = replace(OFF_DOCK, phase=Phase.CLEANING)
    open_ = _clean(700, None)
    assert _of(CLEAN, CLEAN, open_, newest=cleaning) == ("waiting", "waiting", None)
    over = replace(open_, end=T0 + 800, last=T0 + 800, seconds=100)
    assert _of(CLEAN, CLEAN, over) == ("none", "none", None)


@pytest.mark.parametrize("newest", [ON_DOCK, OFF_DOCK])
def test_after_a_self_clean_that_is_over_no_drying_is_waited_for(
    newest: Newest,
) -> None:
    assert _of(CLEAN, CLEAN, SELF_CLEAN, newest=newest) == ("done", "none", None)


def test_a_drying_alone_leaves_the_self_clean_to_wait() -> None:
    drying = _drying(610, 700)
    assert _of(CLEAN, CLEAN, drying) == ("waiting", "done", FROM)


def test_the_order_is_that_of_recording_after_the_clock_was_set_back() -> None:
    back = [
        replace(
            row, start=row.start - DAY, last=row.last - DAY, end=(row.end or 0) - DAY
        )
        for row in (_clean(1100, 1700), _self_clean(1710, 1800))
    ]
    entries = _entries(CLEAN, SELF_CLEAN, DRYING, *back)
    assert [entry.first for entry in entries] == [back[0], CLEAN]
    assert entries[0].steps == (back[1],)


@pytest.mark.parametrize(
    "sessions",
    [
        [CLEAN, SELF_CLEAN, DRYING],
        [CLEAN, SELF_CLEAN, DRYING, NEXT],
        [CLEAN, _clean(620, 640), _self_clean(650, 740), _drying(740, 900)],
        [CLEAN, _self_clean(610, 620), DRYING, _self_clean(DAY, DAY + 90)],
        [CLEAN, _self_clean(610, None)],
        [SELF_CLEAN, CLEAN, replace(DRYING, start=T0 + 599)],
    ],
)
def test_the_newest_entry_has_the_steps_of_chains(sessions: Sequence[Session]) -> None:
    [chain] = chains(
        sessions, short=WET_DRY_SHORT_SECONDS, chain=WET_DRY_CHAIN_SECONDS, limit=1
    )
    entry = next(e for e in _entries(*sessions) if e.first.kind is SessionKind.CLEAN)
    assert (entry.first, entry.steps) == (chain.clean, chain.steps)


def test_the_percent_of_a_whole_drying_is_the_caller_s() -> None:
    drying = replace(DRYING, percent=95)
    assert WET_DRY_DRIED_PERCENT > 95
    [entry] = _entries(CLEAN, SELF_CLEAN, drying, dried_percent=95)
    assert entry.drying == "done"


def test_pages() -> None:
    cleans = [_clean(day * DAY, day * DAY + 600) for day in range(120)]
    entries = _entries(*cleans)
    keys = [entry.key for entry in entries]
    assert keys == [clean.key for clean in reversed(cleans)]

    first, older = page(entries, before=None, limit=50)
    assert ([entry.key for entry in first], older) == (keys[:50], True)
    second, older = page(entries, before=first[-1].key, limit=50)
    assert ([entry.key for entry in second], older) == (keys[50:100], True)
    last, older = page(entries, before=second[-1].key, limit=50)
    assert ([entry.key for entry in last], older) == (keys[100:], False)
    # Just as many as there are left, and none.
    assert page(entries, before=keys[69], limit=50) == (entries[70:], False)
    assert page(entries, before=keys[-1], limit=50) == ([], False)
    assert page(entries, before="1800000001-clean", limit=50) == ([], False)
    assert page([], before=None, limit=50) == ([], False)
    # A clean that ended meanwhile moves nothing.
    entries = _entries(*cleans, _clean(120 * DAY, 120 * DAY + 600))
    assert [e.key for e in page(entries, before=keys[49], limit=50)[0]] == keys[50:100]
