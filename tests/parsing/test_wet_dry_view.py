"""What a card may say of the sessions of a wet-dry vacuum."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from datetime import datetime, time
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from custom_components.roborock_dashboard.const import (
    WET_DRY_CHAIN_SECONDS,
    WET_DRY_DRIED_PERCENT,
    WET_DRY_NO_SELF_CLEAN_SECONDS,
    WET_DRY_SCHEDULE_GRACE_SECONDS,
    WET_DRY_SHORT_SECONDS,
)
from custom_components.roborock_dashboard.parsing.wet_dry import Phase
from custom_components.roborock_dashboard.parsing.wet_dry_models import features_of
from custom_components.roborock_dashboard.parsing.wet_dry_schedule import (
    WetDrySchedule,
)
from custom_components.roborock_dashboard.parsing.wet_dry_sessions import (
    Session,
    SessionKind,
)
from custom_components.roborock_dashboard.parsing.wet_dry_view import (
    CleanChain,
    DryLine,
    Moment,
    SelfCleanLine,
    chains,
    dry_line,
    is_complete,
    minutes_left,
    needs_self_clean,
    schedule_wait,
    self_clean_line,
)

T0 = 1_800_000_000
HOUR = 3600
DAY = 24 * HOUR
AFTER = WET_DRY_NO_SELF_CLEAN_SECONDS
GRACE = WET_DRY_SCHEDULE_GRACE_SECONDS
# ``WetDryDp.FEATURE_INFO`` of a vacuum that tells the percent of a drying, and not.
TELLS_PERCENT = 2
TELLS_TIME = 1
# The codes of the fast and of the quiet drying.
FAST = 5
QUIET = 22


def _run(kind: SessionKind, start: int, end: int | None, **fields: object) -> Session:
    """A session from ``start`` to ``end``, in seconds after ``T0``."""
    last = start + 60 if end is None else end
    row = Session(
        kind,
        start=T0 + start,
        end=None if end is None else T0 + end,
        seconds=last - start,
        last=T0 + last,
    )
    return replace(row, **fields)  # type: ignore[arg-type]  # any field, by its name


def _clean(start: int, end: int | None, **fields: object) -> Session:
    return _run(SessionKind.CLEAN, start, end, **fields)


def _self_clean(start: int, end: int | None, **fields: object) -> Session:
    return _run(SessionKind.SELF_CLEAN, start, end, **fields)


def _drying(start: int, end: int | None, **fields: object) -> Session:
    return _run(SessionKind.DRYING, start, end, **{"percent": 100, **fields})


# One use of the vacuum: the drying ends at 1000.
CLEAN = _clean(0, 600)
SELF_CLEAN = _self_clean(610, 700)
DRYING = _drying(700, 1000)
USE = [CLEAN, SELF_CLEAN, DRYING]


def _at(sessions: Sequence[Session], seconds: int | None) -> Moment | None:
    """The moment after the sessions that were over by then."""
    if seconds is None:
        return None
    over = [row.key for row in sessions if row.last <= T0 + seconds]
    return Moment(T0 + seconds, over[-1] if over else None)


def _set_back(session: Session, seconds: int = HOUR) -> Session:
    """The session with its times by a clock that was set back before it."""
    end = None if session.end is None else session.end - seconds
    return replace(
        session, start=session.start - seconds, end=end, last=session.last - seconds
    )


def _line(
    *sessions: Session,
    gap: int | None = None,
    docked: int | None = 1000,
    wet: int | None = 610,
    dried_percent: int | None = WET_DRY_DRIED_PERCENT,
) -> DryLine | None:
    """The line of the drying; the times are in seconds after ``T0``."""
    return dry_line(
        sessions,
        gap=_at(sessions, gap),
        docked_since=None if docked is None else T0 + docked,
        wet=_at(sessions, wet),
        dried_percent=dried_percent,
        short=WET_DRY_SHORT_SECONDS,
    )


def test_dried_while_it_rests_on_the_dock_since() -> None:
    assert _line(*USE) == DryLine("dried", T0 + 1000)


def test_a_gap_before_the_drying_takes_nothing_away() -> None:
    assert _line(*USE, gap=650, wet=None) == DryLine("dried", T0 + 1000)


@pytest.mark.parametrize(
    ("gap", "docked"),
    [
        pytest.param(1500, None, id="a gap, and no state since"),
        pytest.param(1500, 1530, id="a gap, and on the dock again"),
        pytest.param(1000, 1000, id="a gap in the second of the end"),
        # 3-2-3 and 3-12-3: the stay on the dock began later.
        pytest.param(None, 1300, id="lifted or scheduled, then docked again"),
        pytest.param(None, None, id="lifted or scheduled now"),
        pytest.param(None, 900, id="docked again after the clock was set back"),
    ],
)
def test_last_complete_when_it_did_not_rest_since(
    gap: int | None, docked: int | None
) -> None:
    assert _line(*USE, gap=gap, docked=docked) == DryLine("last_complete", T0 + 1000)


def test_a_drying_seen_at_the_limit_is_complete_without_its_end() -> None:
    drying = replace(DRYING, end_unknown=True)
    # Not "dried", also when the times would fit.
    assert _line(CLEAN, drying) == DryLine("last_complete", T0 + 1000)


def test_stopped_below_the_limit_when_its_end_was_seen() -> None:
    drying = replace(DRYING, percent=42)
    assert _line(CLEAN, drying) == DryLine("stopped", T0 + 1000, 42)
    # A later gap does not change what was seen.
    assert _line(CLEAN, drying, gap=1500) == DryLine("stopped", T0 + 1000, 42)
    assert _line(replace(DRYING, percent=99)) == DryLine("stopped", T0 + 1000, 99)


@pytest.mark.parametrize(
    "drying",
    [
        pytest.param(replace(DRYING, percent=42, end_unknown=True), id="end unseen"),
        pytest.param(replace(DRYING, percent=None), id="no percent"),
    ],
)
def test_until_when_nobody_knows_whether_it_was_complete(drying: Session) -> None:
    assert _line(CLEAN, drying) == DryLine("until", T0 + 1000)


@pytest.mark.parametrize("percent", [None, 42, 100])
def test_without_a_limit_there_is_only_until(percent: int | None) -> None:
    drying = replace(DRYING, percent=percent)
    assert _line(CLEAN, drying, dried_percent=None) == DryLine("until", T0 + 1000)


@pytest.mark.parametrize(
    "wet",
    [
        pytest.param(_self_clean(2000, 2090), id="self-clean"),
        pytest.param(_self_clean(1000, None), id="self-clean that goes on"),
        pytest.param(_clean(2000, 2300), id="clean"),
        pytest.param(_clean(2000, 2005), id="clean too short to be shown"),
        pytest.param(_clean(999, 1300), id="clean, the clock a second back"),
    ],
)
@pytest.mark.parametrize("gap", [None, 1500])
def test_a_later_wet_session_takes_a_complete_drying_away(
    wet: Session, gap: int | None
) -> None:
    # The wet phase is not known after a restart.
    assert _line(*USE, wet, gap=gap, wet=None) is None
    assert _line(*USE, wet, gap=gap, wet=None, docked=None) is None


@pytest.mark.parametrize("wet", [1000, 1200])
def test_a_later_wet_phase_without_a_session_does_too(wet: int) -> None:
    """As handheld and combo, which are no sessions."""
    assert _line(*USE, wet=wet, docked=None) is None
    assert _line(CLEAN, replace(DRYING, end_unknown=True), wet=wet) is None


def test_a_wet_brush_leaves_the_other_two_lines() -> None:
    later = _clean(2000, 2300)
    stopped = replace(DRYING, percent=42)
    assert _line(stopped, later, wet=2000) == DryLine("stopped", T0 + 1000, 42)
    until = replace(DRYING, percent=None)
    assert _line(until, later, wet=2000) == DryLine("until", T0 + 1000)


def test_no_line_without_a_drying_or_while_one_goes_on() -> None:
    assert _line() is None
    assert _line(CLEAN, SELF_CLEAN) is None
    assert _line(*USE, _drying(2000, None, percent=3)) is None


def test_the_drying_recorded_last_counts_also_when_the_clock_was_set_back() -> None:
    clean, self_clean = (
        _set_back(_clean(1100, 1400)),
        _set_back(_self_clean(1410, 1500)),
    )
    drying = _set_back(_drying(1500, 1630, percent=42))
    assert drying.end is not None
    assert drying.end < DRYING.start
    # The brush is wet from the clean on, whatever the clock tells.
    assert _line(*USE, replace(clean, end=None), wet=None) is None
    assert _line(*USE, clean, self_clean, wet=None) is None
    assert _line(*USE, clean, self_clean, replace(drying, end=None), wet=None) is None
    line = _line(*USE, clean, self_clean, drying, wet=None)
    assert line == DryLine("stopped", drying.end, 42)


@pytest.mark.parametrize("docked", [1000, 1500 - HOUR, None])
def test_a_wet_phase_counts_by_its_place_and_not_by_the_clock(
    docked: int | None,
) -> None:
    def line(wet: Moment, gap: Moment | None = None) -> DryLine | None:
        return dry_line(
            USE,
            gap=gap,
            docked_since=None if docked is None else T0 + docked,
            wet=wet,
            dried_percent=WET_DRY_DRIED_PERCENT,
            short=WET_DRY_SHORT_SECONDS,
        )

    assert line(Moment(T0 + 1200 - HOUR, DRYING.key)) is None
    # One from before the drying, by a clock that was set back since.
    before = Moment(T0 + 5000, CLEAN.key)
    kind = "dried" if docked == 1000 else "last_complete"
    assert line(before) == DryLine(kind, T0 + 1000)
    assert line(before, gap=before) == DryLine(kind, T0 + 1000)
    after = Moment(T0 - HOUR, DRYING.key)
    assert line(before, gap=after) == DryLine("last_complete", T0 + 1000)


def test_a_drying_too_short_to_be_shown_is_passed_over() -> None:
    short = _drying(1100, 1129, percent=1)
    assert _line(*USE, short, docked=1129) == DryLine("last_complete", T0 + 1000)
    # Its end was not seen, so nobody knows that it was short.
    unsure = replace(short, end_unknown=True)
    assert _line(*USE, unsure) == DryLine("until", T0 + 1129)
    # The same of the rest of a drying after a restart.
    rest = _drying(1100, 1110, start_unknown=True)
    assert _line(*USE, rest, docked=1110) == DryLine("dried", T0 + 1110)


def test_is_complete() -> None:
    assert is_complete(DRYING, 100) is True
    assert is_complete(replace(DRYING, end_unknown=True), 100) is True
    assert is_complete(replace(DRYING, percent=99), 100) is False
    assert is_complete(replace(DRYING, percent=99, end_unknown=True), 100) is None
    assert is_complete(replace(DRYING, percent=None), 100) is None
    assert is_complete(DRYING, None) is None
    # While it goes on it is not over, whatever the percent.
    assert is_complete(_drying(700, None), 100) is None


def _chains(*sessions: Session, limit: int = 4) -> list[CleanChain]:
    return chains(
        sessions,
        short=WET_DRY_SHORT_SECONDS,
        chain=WET_DRY_CHAIN_SECONDS,
        limit=limit,
    )


def test_a_clean_with_its_self_clean_and_drying() -> None:
    assert _chains(*USE) == [CleanChain(CLEAN, (SELF_CLEAN, DRYING))]


def test_the_newest_chains_come_first_up_to_the_limit() -> None:
    cleans = [_clean(day * DAY, day * DAY + 600) for day in range(4)]
    steps = [_self_clean(day * DAY + 610, day * DAY + 700) for day in (1, 3)]
    used = [cleans[0], cleans[1], steps[0], cleans[2], cleans[3], steps[1]]
    assert _chains(*used, limit=3) == [
        CleanChain(cleans[3], (steps[1],)),
        CleanChain(cleans[2], ()),
        CleanChain(cleans[1], (steps[0],)),
    ]
    assert _chains(*cleans, limit=0) == []


@pytest.mark.parametrize(
    "step", [_self_clean(610, None), _drying(610, None)], ids=["self-clean", "drying"]
)
def test_a_step_that_goes_on_is_the_last_one(step: Session) -> None:
    # Also one that has only begun.
    step = replace(step, seconds=0, last=step.start)
    assert _chains(CLEAN, step) == [CleanChain(CLEAN, (step,))]


def test_a_step_joins_up_to_two_hours_after_the_one_before() -> None:
    drying = _drying(700 + 2 * HOUR, 1000 + 2 * HOUR)
    assert _chains(CLEAN, SELF_CLEAN, drying) == [
        CleanChain(CLEAN, (SELF_CLEAN, drying))
    ]
    late = _drying(760 + 2 * HOUR, 1060 + 2 * HOUR)
    assert _chains(CLEAN, SELF_CLEAN, late) == [CleanChain(CLEAN, (SELF_CLEAN,))]


def test_the_first_step_counts_from_when_the_clean_was_seen_to_be_over() -> None:
    """After a long last pause that is far from its last exit."""
    docked = 600 + 5 * HOUR
    clean = _clean(0, 600, over=T0 + docked)
    step = _self_clean(docked + 2 * HOUR, docked + 2 * HOUR + 90)
    drying = _drying(docked + 2 * HOUR + 90, docked + 3 * HOUR)
    assert _chains(clean, step, drying) == [CleanChain(clean, (step, drying))]
    late = _self_clean(docked + 2 * HOUR + 1, docked + 2 * HOUR + 90)
    assert _chains(clean, late) == [CleanChain(clean, ())]
    # The next one counts from the step before it.
    late = _drying(docked + 4 * HOUR + 91, docked + 5 * HOUR)
    assert _chains(clean, step, late) == [CleanChain(clean, (step,))]


def test_nothing_joins_after_a_step_that_came_too_late() -> None:
    late = _self_clean(660 + 2 * HOUR, 750 + 2 * HOUR)
    drying = _drying(750 + 2 * HOUR, 1050 + 2 * HOUR)
    assert _chains(CLEAN, late, drying) == [CleanChain(CLEAN, ())]


def test_a_clean_that_is_not_shown_leaves_the_steps_to_the_one_before() -> None:
    short = _clean(620, 649)
    after = _self_clean(660, 750)
    assert _chains(CLEAN, short, after) == [CleanChain(CLEAN, (after,))]
    # From the limit on it is shown.
    shown = _clean(620, 650)
    assert _chains(CLEAN, shown, after) == [
        CleanChain(shown, (after,)),
        CleanChain(CLEAN, ()),
    ]


@pytest.mark.parametrize(
    "cut",
    [_clean(0, 10, start_unknown=True), _clean(0, 10, end_unknown=True)],
    ids=["start", "end"],
)
def test_a_clean_not_fully_seen_is_not_known_to_be_short(cut: Session) -> None:
    assert _chains(cut) == [CleanChain(cut, ())]


def test_a_step_that_is_not_shown_is_left_out() -> None:
    assert _chains(CLEAN, _self_clean(610, 620), DRYING) == [
        CleanChain(CLEAN, (DRYING,))
    ]


def test_a_clean_that_goes_on_ends_the_chain_before_it_and_has_none() -> None:
    assert _chains(*USE, _clean(2000, None)) == [
        CleanChain(CLEAN, (SELF_CLEAN, DRYING))
    ]
    assert _chains(_clean(2000, None)) == []


def test_no_chain_without_a_clean() -> None:
    assert _chains() == []
    assert _chains(SELF_CLEAN, DRYING) == []


def test_a_clock_set_back_between_two_steps_does_no_harm() -> None:
    # Each step began "before" the end of the one before it.
    self_clean = _self_clean(599, 700)
    drying = _drying(650, 950)
    assert _chains(CLEAN, self_clean, drying) == [
        CleanChain(CLEAN, (self_clean, drying))
    ]


def test_steps_join_across_a_clock_set_back_when_recorded_right_after() -> None:
    self_clean, drying = _set_back(SELF_CLEAN), _set_back(DRYING)
    assert _chains(CLEAN, self_clean, drying) == [
        CleanChain(CLEAN, (self_clean, drying))
    ]
    # With a step between them that is not shown, nothing tells how far apart they are.
    hidden = _set_back(_self_clean(610, 620))
    assert _chains(CLEAN, hidden, drying) == [CleanChain(CLEAN, ())]
    # The newest is the one recorded last.
    later = _set_back(_clean(1100, 1700), DAY)
    assert _chains(*USE, later) == [
        CleanChain(later, ()),
        CleanChain(CLEAN, (SELF_CLEAN, DRYING)),
    ]


def _missing(*sessions: Session, **facts: Any) -> tuple[str, int] | None:
    """What is said of the self-clean without a schedule, and from when."""
    line = _said(*sessions, **facts)
    assert line is None or line.planned is None
    return line and (line.kind, line.at - T0)


def _said(  # noqa: PLR0913 - the facts, each by its name
    *sessions: Session,
    gap: int | None = None,
    phase: Phase | None = Phase.DOCKED,
    since: int | None = 605,
    seen: int | None = None,
    waited: int | None = None,
    planned: int | None = None,
    grace: int = GRACE,
) -> SelfCleanLine | None:
    """The line of the self-clean; the times given are in seconds after ``T0``."""
    return self_clean_line(
        sessions,
        gap=_at(sessions, gap),
        self_clean=_at(sessions, seen),
        phase=phase,
        phase_since=None if since is None else T0 + since,
        after=AFTER,
        short=WET_DRY_SHORT_SECONDS,
        waited=_at(sessions, waited),
        planned=None if planned is None else T0 + planned,
        grace=grace,
    )


def test_no_self_clean_after_some_minutes_on_the_dock() -> None:
    assert _missing(CLEAN) == ("none", 605 + AFTER)
    # A gap before the end of the clean hid nothing of what came after it.
    assert _missing(CLEAN, gap=100) == ("none", 605 + AFTER)


@pytest.mark.parametrize("phase", [p for p in Phase if p is not Phase.DOCKED])
def test_none_is_said_only_on_the_dock(phase: Phase) -> None:
    assert _missing(CLEAN, phase=phase) is None


def test_unseen_after_a_gap_at_once() -> None:
    # Offline, and then on the dock again: the line stays.
    assert _missing(CLEAN, gap=700, phase=None, since=None) == ("unseen", 700)
    assert _missing(CLEAN, gap=700, since=760) == ("unseen", 700)
    assert _missing(CLEAN, gap=700, phase=Phase.OFF_DOCK, since=760) == ("unseen", 700)
    assert _missing(CLEAN, gap=600) == ("unseen", 600)
    cut = replace(CLEAN, end_unknown=True)
    assert _missing(cut, gap=630, since=760) == ("unseen", 630)
    assert _missing(cut) is None


@pytest.mark.parametrize("gap", [None, 700])
def test_nothing_is_missing_while_one_is_scheduled(gap: int | None) -> None:
    assert _missing(CLEAN, gap=gap, phase=Phase.SCHEDULED) is None


@pytest.mark.parametrize("gap", [None, 700])
def test_no_line_when_a_self_clean_was_seen_without_a_session(gap: int | None) -> None:
    assert _missing(CLEAN, gap=gap, seen=660, since=720) is None
    # One before the clean says nothing of it.
    later = _clean(2000, 2600)
    assert _missing(CLEAN, later, seen=660, since=2605) == ("none", 2605 + AFTER)


def test_a_self_clean_or_a_gap_counts_by_its_place_and_not_by_the_clock() -> None:
    assert _missing(CLEAN, _set_back(SELF_CLEAN)) is None
    line = self_clean_line(
        [CLEAN],
        gap=Moment(T0 - HOUR, CLEAN.key),
        self_clean=Moment(T0 + 9000, None),
        phase=Phase.DOCKED,
        phase_since=T0 - HOUR + 60,
        waited=None,
        after=AFTER,
        short=WET_DRY_SHORT_SECONDS,
        planned=T0,
        grace=GRACE,
    )
    assert line == SelfCleanLine("unseen", T0 - HOUR)


@pytest.mark.parametrize(
    "self_clean",
    [
        SELF_CLEAN,
        _self_clean(610, None),
        _self_clean(610, 615),
        _self_clean(600 + 3 * HOUR, 700 + 3 * HOUR),
    ],
    ids=["seen", "goes on", "too short to be shown", "too late for the chain"],
)
@pytest.mark.parametrize("gap", [None, 5 * HOUR])
def test_no_line_when_a_self_clean_was_seen(
    self_clean: Session, gap: int | None
) -> None:
    assert _missing(CLEAN, self_clean, gap=gap) is None


def test_the_line_is_that_of_the_last_shown_clean() -> None:
    later = _clean(2000, 2600)
    assert _missing(*USE, later, since=2605) == ("none", 2605 + AFTER)
    # A short clean is not shown, but a self-clean after it was still seen.
    short = _clean(620, 630)
    assert _missing(CLEAN, short, since=635) == ("none", 635 + AFTER)
    assert _missing(CLEAN, short, _self_clean(640, 700), since=700) is None
    assert _missing(CLEAN, _self_clean(610, 615), short, since=635) is None


def test_no_self_clean_is_said_only_after_the_run_to_wait_for() -> None:
    run = 605 + 2 * HOUR
    assert _said(CLEAN, planned=run) == SelfCleanLine(
        "none", T0 + run + GRACE, T0 + run
    )
    # Never sooner than without one.
    assert _said(CLEAN, planned=606, grace=60) == SelfCleanLine(
        "none", T0 + 605 + AFTER, T0 + 606
    )
    # Once the word could be said after this clean no other run is waited for.
    assert _missing(CLEAN, waited=604, planned=run) == ("none", 605 + AFTER)
    # One of before its end was of an earlier clean.
    said = _said(CLEAN, waited=100, planned=run)
    assert said == SelfCleanLine("none", T0 + run + GRACE, T0 + run)
    # Where one may have been missed there is nothing to wait for.
    assert _missing(CLEAN, gap=700, planned=run) == ("unseen", 700)
    assert _said(CLEAN, SELF_CLEAN, planned=run) is None
    assert _said(CLEAN, phase=Phase.OFF_DOCK, planned=run) is None


AT_TWO = time(14)
EVERY_DAY = tuple(range(7))


@pytest.mark.parametrize(
    ("schedule", "run"),
    [
        (WetDrySchedule(on=True, time=AT_TWO, days=EVERY_DAY), "2027-01-15 14:00"),
        (WetDrySchedule(on=True, time=time(12, 25), days=(5,)), "2027-01-15 12:25"),
        (
            WetDrySchedule(on=True, time=time(12, 20), days=EVERY_DAY),
            "2027-01-16 12:20",
        ),
        (WetDrySchedule(on=True, time=time(12, 24), days=(6,)), "2027-01-16 12:24"),
        (WetDrySchedule(on=True, time=AT_TWO, date=(1, 15)), "2027-01-15 14:00"),
        # One minute more than a day, and neither today nor tomorrow.
        (WetDrySchedule(on=True, time=time(12, 25), days=(6,)), None),
        (WetDrySchedule(on=True, time=AT_TWO, days=(0, 1, 2, 3, 4)), None),
        (WetDrySchedule(on=True, time=AT_TWO, date=(2, 15)), None),
        # It ran just before the vacuum was docked.
        (WetDrySchedule(on=True, time=time(12, 24), date=(1, 15)), None),
        (WetDrySchedule(on=False), None),
        (None, None),
    ],
)
def test_the_run_to_wait_for(schedule: WetDrySchedule | None, run: str | None) -> None:
    zone = ZoneInfo("Europe/Warsaw")
    # A Friday.
    docked = datetime(2027, 1, 15, 12, 24, tzinfo=zone)
    found = schedule_wait(schedule, docked)
    assert found == (run and datetime.fromisoformat(run).replace(tzinfo=zone))


def test_no_line_without_a_clean_that_is_over() -> None:
    assert _missing() is None
    assert _missing(DRYING) is None
    assert _missing(CLEAN, _clean(2000, None), gap=700) is None


HEATED = "roborock.wdv.a194"
ADJUSTABLE = "roborock.wdv.a150"
TURBO = "roborock.wdv.a109"


def _left(
    model: str = HEATED,
    *,
    info: int | None = TELLS_PERCENT,
    countdown: int | None = None,
    percent: int | None = None,
    drying: int | None = FAST,
) -> tuple[int, bool] | None:
    return minutes_left(
        features_of(model),
        feature_info=info,
        countdown=countdown,
        percent=percent,
        drying=drying,
    )


@pytest.mark.parametrize("model", [HEATED, TURBO, "roborock.wdv.a999"])
def test_the_minutes_are_told_by_a_vacuum_without_the_percent(model: str) -> None:
    assert _left(model, info=TELLS_TIME, countdown=17, percent=42) == (17, False)
    assert _left(model, info=TELLS_TIME, countdown=0, percent=42) is None
    assert _left(model, info=TELLS_TIME, countdown=-1) is None
    assert _left(model, info=TELLS_TIME, percent=42) is None


@pytest.mark.parametrize(
    ("percent", "minutes"),
    [(0, 5), (1, 5), (42, 3), (60, 2), (61, 2), (80, 1), (99, 1)],
)
def test_the_minutes_of_a_fast_drying_are_a_guess(percent: int, minutes: int) -> None:
    # The time is not used when the vacuum tells the percent.
    assert _left(percent=percent, countdown=17) == (minutes, True)


@pytest.mark.parametrize("percent", [None, 100, 101, -1])
def test_no_estimate_without_a_percent_to_go(percent: int | None) -> None:
    assert _left(percent=percent) is None


def test_no_estimate_for_another_drying_or_model() -> None:
    assert _left(percent=42, drying=QUIET) is None
    assert _left(percent=42, drying=None) is None
    assert _left(ADJUSTABLE, percent=42) is None
    assert _left(TURBO, percent=42, drying=15) is None


def test_nothing_until_the_vacuum_told_what_it_tells() -> None:
    assert _left(info=None, countdown=17, percent=42) is None


def _needs(
    *sessions: Session, gap: int | None = None, seen: int | None = None
) -> bool | None:
    return needs_self_clean(
        sessions,
        gap=_at(sessions, gap),
        self_clean=_at(sessions, seen),
        short=WET_DRY_SHORT_SECONDS,
    )


NEXT = _clean(2000, 2600)
SHORT_CLEAN = _clean(2000, 2010)


@pytest.mark.parametrize(
    ("sessions", "gap", "needs"),
    [
        pytest.param([], None, None, id="nothing was ever recorded"),
        pytest.param([DRYING], None, None, id="only a drying was"),
        pytest.param([SELF_CLEAN], None, False, id="only a self-clean was"),
        pytest.param([CLEAN], None, True, id="a clean that is over"),
        pytest.param([CLEAN], 600, None, id="a gap after it"),
        pytest.param([CLEAN, DRYING], None, True, id="a drying is no self-clean"),
        pytest.param([CLEAN, DRYING], 650, None, id="a gap before that drying"),
        pytest.param(USE, None, False, id="a self-clean after it"),
        pytest.param(USE, 605, False, id="a self-clean after a gap"),
        pytest.param(USE, 1500, None, id="nothing since the last gap"),
        pytest.param(USE, 700, None, id="only a drying since the last gap"),
        pytest.param(
            [*USE, SHORT_CLEAN], 700, None, id="a drying and a short clean since"
        ),
        pytest.param([*USE, _clean(2000, None)], None, False, id="a clean goes on"),
        pytest.param([*USE, NEXT], 1500, True, id="a clean since the last gap"),
        pytest.param([*USE, SHORT_CLEAN], None, False, id="a short clean"),
        pytest.param([CLEAN, SHORT_CLEAN], None, True, id="a short one after a clean"),
        pytest.param([*USE, SHORT_CLEAN], 1500, None, id="only a short one since"),
        pytest.param([CLEAN, _self_clean(700, 710)], None, False, id="a short run"),
        pytest.param([CLEAN, _self_clean(700, None)], None, False, id="one goes on"),
    ],
)
def test_whether_a_self_clean_is_needed(
    sessions: list[Session], gap: int | None, needs: bool | None
) -> None:
    assert _needs(*sessions, gap=gap) is needs


@pytest.mark.parametrize(
    ("sessions", "gap", "seen", "needs"),
    [
        pytest.param([CLEAN], None, 650, False, id="after the clean"),
        pytest.param([CLEAN], 610, 650, False, id="after a gap"),
        pytest.param([CLEAN], 650, 610, None, id="before a gap"),
        pytest.param([], 0, 10, False, id="before any session"),
        pytest.param([*USE, NEXT], None, 1500, True, id="before the clean"),
        pytest.param([CLEAN, SHORT_CLEAN], None, 650, False, id="before a short one"),
    ],
)
def test_a_self_clean_seen_only_paused_counts_too(
    sessions: list[Session], gap: int | None, seen: int, needs: bool | None
) -> None:
    assert _needs(*sessions, gap=gap, seen=seen) is needs


def test_the_need_goes_by_the_order_and_not_by_the_clock() -> None:
    later = _set_back(_clean(1100, 1700), DAY)
    needs = needs_self_clean(
        [*USE, later],
        gap=Moment(T0 + DAY, DRYING.key),
        self_clean=Moment(T0 + DAY, SELF_CLEAN.key),
        short=WET_DRY_SHORT_SECONDS,
    )
    assert needs is True
