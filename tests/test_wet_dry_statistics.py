"""The figures worked out of the history of a wet-dry vacuum."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from custom_components.roborock_dashboard.parsing.wet_dry import Phase
from custom_components.roborock_dashboard.parsing.wet_dry_history import (
    HistoryEntry,
    Newest,
    StepState,
    history_entries,
)
from custom_components.roborock_dashboard.parsing.wet_dry_sessions import (
    Session,
    SessionKind,
)
from custom_components.roborock_dashboard.parsing.wet_dry_view import Moment
from custom_components.roborock_dashboard.wet_dry_statistics import (
    WetDryPeriod,
    WetDryRecent,
    WetDryStatistics,
    WetDryTotal,
    first_start,
    wet_dry_statistics,
)

WARSAW = ZoneInfo("Europe/Warsaw")
TODAY = date(2026, 12, 25)  # A Friday.


def at(day: date, clock: str = "12:00", zone: ZoneInfo = WARSAW) -> int:
    """The time of a wall clock on a day."""
    hour, minute = map(int, clock.split(":"))
    moment = datetime(day.year, day.month, day.day, hour, minute, tzinfo=zone)
    return int(moment.timestamp())


NOW = at(TODAY, "18:00")


def ago(days: int) -> int:
    return at(TODAY - timedelta(days=days))


def run(kind: SessionKind, start: int, seconds: int = 600) -> Session:
    end = start + seconds
    return Session(
        kind, start=start, end=end, seconds=seconds, last=end, gap_before=False
    )


def clean(  # noqa: PLR0913 - what the figures go by
    start: int,
    seconds: int = 600,
    *,
    self_clean: StepState = "done",
    waits_until: int | None = None,
    steps: tuple[Session, ...] = (),
    start_unknown: bool = False,
    end_unknown: bool = False,
) -> HistoryEntry:
    row = replace(
        run(SessionKind.CLEAN, start, seconds),
        start_unknown=start_unknown,
        end_unknown=end_unknown,
    )
    return HistoryEntry(row, steps, self_clean, "none", waits_until)


def alone(kind: SessionKind, start: int, *steps: Session) -> HistoryEntry:
    return HistoryEntry(run(kind, start), steps, None, None, None)


def figures(
    *entries: HistoryEntry,
    now: int = NOW,
    zone: ZoneInfo = WARSAW,
    gap: Moment | None = None,
    between: tuple[Session, ...] = (),
) -> WetDryStatistics:
    """``between``: sessions that are in no entry."""
    rows = [row for entry in entries for row in (entry.first, *entry.steps)]
    rows = sorted([*rows, *between], key=lambda row: row.start)
    return wet_dry_statistics(entries, rows, gap, zone, now, readable=True)


def recent(*entries: HistoryEntry, now: int = NOW) -> WetDryRecent:
    found = figures(*entries, now=now).recent
    assert found is not None
    return found


def counts(periods: tuple[WetDryPeriod, ...]) -> dict[date, int]:
    return {period.start: period.cleans for period in periods}


def test_a_week_and_a_month_with_their_time() -> None:
    result = figures(clean(ago(0), 100), clean(ago(1), 50), clean(ago(5), 7))
    assert (result.readable, result.today) == (True, TODAY)
    assert result.since == date(2026, 12, 20)
    assert result.weeks == (
        WetDryPeriod(date(2026, 12, 14), date(2026, 12, 20), 1, 7, False),
        WetDryPeriod(date(2026, 12, 21), date(2026, 12, 27), 2, 150, False),
    )
    assert result.months == (
        WetDryPeriod(date(2026, 12, 1), date(2026, 12, 31), 3, 157, False),
    )


def test_monday_and_the_first_of_the_month_begin_a_period() -> None:
    monday, first = date(2026, 12, 21), date(2026, 12, 1)
    days = [monday, monday - timedelta(days=1), first, first - timedelta(days=1)]
    times = [at(day, "00:00") for day in days]
    result = figures(*(clean(time) for time in times))
    assert counts(result.weeks) == {
        date(2026, 11, 30): 2,
        date(2026, 12, 7): 0,
        date(2026, 12, 14): 1,
        monday: 1,
    }
    assert counts(result.months) == {date(2026, 11, 1): 1, first: 3}


def test_a_day_is_one_of_the_zone() -> None:
    # In Warsaw 23:30 of Sunday, in UTC the same day; an hour later the days differ.
    late = at(date(2026, 12, 20), "23:30")
    assert counts(figures(clean(late)).weeks) == {
        date(2026, 12, 14): 1,
        date(2026, 12, 21): 0,
    }
    next_day = late + 3600
    assert counts(figures(clean(next_day)).weeks) == {date(2026, 12, 21): 1}
    utc = figures(clean(next_day), zone=ZoneInfo("UTC"))
    assert utc.since == date(2026, 12, 20)
    # And the other way round, west of it.
    west = figures(
        clean(int(datetime(2026, 12, 21, 1, tzinfo=UTC).timestamp())),
        zone=ZoneInfo("America/New_York"),
    )
    assert west.since == date(2026, 12, 20)


def test_a_start_after_today_counts_today() -> None:
    result = figures(clean(ago(-9)))
    assert result.since == TODAY
    assert counts(result.weeks) == {date(2026, 12, 21): 1}
    assert result.recent is not None
    assert result.recent.cleans == 1


def test_a_start_of_a_clock_that_was_reset_counts_only_in_the_total() -> None:
    result = figures(clean(ago(0)), clean(1000, 40))
    assert result.since == TODAY
    assert counts(result.weeks) == {date(2026, 12, 21): 1}
    assert result.recent is not None
    assert result.recent.cleans == 1
    assert result.total == WetDryTotal(2, 640, False, 0)
    # Alone it tells nothing of any day.
    result = figures(clean(1000, 40))
    assert (result.since, result.recent) == (None, None)
    assert (result.weeks, result.months) == ((), ())
    assert result.total == WetDryTotal(1, 40, False, 0)


def test_a_week_without_a_clean_between_two_others_has_none() -> None:
    result = figures(clean(ago(0)), clean(ago(15)))
    assert list(counts(result.weeks).values()) == [1, 0, 1]
    assert result.weeks[1].seconds == 0


def _marked(entry: HistoryEntry, gap_before: bool | None) -> HistoryEntry:
    return replace(entry, first=replace(entry.first, gap_before=gap_before))


@pytest.mark.parametrize("mark", [True, None])
def test_a_week_without_a_clean_before_a_gap_is_no_proof_of_none(
    mark: bool | None,
) -> None:
    """The robot may have cleaned in it, or a row of an old release cannot tell."""
    entries = [_marked(clean(ago(0)), mark), clean(ago(15)), clean(ago(22))]
    weeks = figures(*entries).weeks
    assert [(week.cleans, week.partial) for week in weeks] == [
        (1, False),
        (1, False),
        (0, True),
        (1, False),
    ]
    # The gap before a row that is no entry, or has no day, counts too.
    entries = [clean(ago(0)), clean(ago(15))]
    for start in (ago(8), 1000):
        lift = replace(run(SessionKind.CLEAN, start, 5), gap_before=mark)
        rows = [entries[1].first, lift, entries[0].first]
        found = wet_dry_statistics(entries, rows, None, WARSAW, NOW, readable=True)
        assert [week.partial for week in found.weeks] == [False, True, False]


def test_a_gap_since_the_last_row_leaves_the_weeks_up_to_now_open() -> None:
    last = clean(ago(15))
    gap = Moment(ago(1), last.key)
    assert [week.partial for week in figures(last).weeks] == [False] * 3
    weeks = figures(last, gap=gap).weeks
    assert [(week.cleans, week.partial) for week in weeks] == [
        (1, False),
        (0, True),
        (0, True),
    ]
    # One before that row says nothing of the time after it.
    older = clean(ago(22))
    weeks = figures(last, older, gap=replace(gap, after=older.key)).weeks
    assert not any(week.partial for week in weeks)


def test_a_clean_that_goes_on_is_no_sure_none_of_its_week() -> None:
    """It is no entry yet, however long it has been paused."""
    before = clean(ago(15))
    goes_on = replace(run(SessionKind.CLEAN, ago(8)), end=None, paused=True)

    def weeks(*others: HistoryEntry) -> list[tuple[int, bool]]:
        found = figures(*others, before, between=(goes_on,)).weeks
        return [(week.cleans, week.partial) for week in found]

    # Nothing was missed since, so this week is sure.
    assert weeks() == [(1, False), (0, True), (0, False)]
    assert weeks(clean(ago(9))) == [(1, False), (1, False), (0, False)]


def test_the_time_before_the_first_row_is_not_known() -> None:
    result = figures(clean(ago(0)), alone(SessionKind.DRYING, ago(9)))
    assert [week.partial for week in result.weeks] == [True, False]


def test_the_periods_begin_with_the_oldest_entry_of_any_kind() -> None:
    result = figures(clean(ago(0)), alone(SessionKind.DRYING, ago(9)))
    assert result.since == TODAY - timedelta(days=9)
    assert list(counts(result.weeks).values()) == [0, 1]
    assert result.total == WetDryTotal(1, 600, False, 0)


def test_no_entry_lies_before_the_first_after_the_clock_was_set_back() -> None:
    """The one recorded first is not the one with the lowest start."""
    entries = [clean(ago(9)), clean(ago(0))]
    assert first_start(entries) == ago(9)
    assert list(counts(figures(*entries).weeks).values()) == [1, 1]
    assert first_start([]) is None
    assert first_start([clean(5)]) is None


@pytest.mark.parametrize("cut", ["start_unknown", "end_unknown"])
def test_a_clean_not_fully_seen_makes_the_time_a_minimum(cut: str) -> None:
    part = clean(ago(1), 50, **{cut: True})  # type: ignore[arg-type]  # one flag, by its name
    result = figures(clean(ago(0), 100), part, clean(ago(9), 7))
    assert [(week.seconds, week.partial) for week in result.weeks] == [
        (7, False),
        (150, True),
    ]
    assert result.months[0].partial is True
    assert result.total == WetDryTotal(3, 157, True, 0)


def test_the_average_is_of_the_cleans_that_were_seen_whole() -> None:
    cut = clean(ago(1), 5000, end_unknown=True)
    assert recent(clean(ago(0), 100), clean(ago(2), 101), clean(ago(2), 101), cut) == (
        WetDryRecent(cleans=4, average=101, without=0, known=4, unknown=0)
    )
    assert recent(cut).average is None
    assert recent(alone(SessionKind.SELF_CLEAN, ago(0))) == (
        WetDryRecent(cleans=0, average=None, without=0, known=0, unknown=0)
    )


def test_the_last_30_days_include_today() -> None:
    assert recent(clean(ago(0)), clean(ago(29)), clean(ago(30))).cleans == 2


def test_the_share_is_of_the_cleans_of_which_we_know() -> None:
    found = recent(
        clean(ago(0), self_clean="waiting"),
        clean(ago(1), self_clean="done"),
        clean(ago(2), self_clean="stopped"),
        clean(ago(3), self_clean="later"),
        clean(ago(4), self_clean="none"),
        clean(ago(5), self_clean="unknown"),
    )
    assert (found.cleans, found.without, found.known, found.unknown) == (6, 1, 4, 1)


def test_a_wait_that_is_over_is_without_a_self_clean() -> None:
    waits = clean(ago(0), self_clean="waiting", waits_until=NOW)
    before, after = recent(waits, now=NOW - 1), recent(waits)
    assert (before.without, before.known, before.unknown) == (0, 0, 0)
    assert (after.without, after.known, after.unknown) == (1, 1, 0)


def test_all_self_cleans_that_are_over_count() -> None:
    stopped = replace(run(SessionKind.SELF_CLEAN, ago(0)), stopped=True)
    goes_on = replace(run(SessionKind.SELF_CLEAN, ago(0)), end=None)
    drying = run(SessionKind.DRYING, ago(3))
    result = figures(
        clean(ago(0), steps=(stopped, goes_on)),
        alone(SessionKind.SELF_CLEAN, ago(3), drying),
        clean(1000, steps=(run(SessionKind.SELF_CLEAN, 2000), drying)),
    )
    assert result.total == WetDryTotal(2, 1200, False, 3)


def test_nothing_recorded_or_readable_has_no_figure() -> None:
    nothing = WetDryStatistics(True, TODAY, None, (), (), None, None)
    assert figures() == nothing
    unreadable = wet_dry_statistics(
        [clean(ago(0))], [], None, WARSAW, NOW, readable=False
    )
    assert unreadable == replace(nothing, readable=False)


def test_old_rows_tell_only_of_the_self_cleans_that_ran() -> None:
    """Stored before a gap was kept, no row proves that there was none."""
    rows: list[Session] = []
    for days in range(5, 0, -1):
        rows.append(run(SessionKind.CLEAN, ago(days)))
        if days % 2:
            rows.append(run(SessionKind.SELF_CLEAN, ago(days) + 700))
    rows = [replace(row, gap_before=None) for row in rows]
    newest = Newest(
        gap=Moment(NOW, rows[-1].key),
        self_clean=None,
        phase=Phase.DOCKED,
        none_from=None,
        waited=None,
    )
    entries = history_entries(rows, newest, short=30, chain=7200, dried_percent=100)
    found = recent(*entries)
    assert (found.cleans, found.without, found.known, found.unknown) == (5, 0, 3, 2)
