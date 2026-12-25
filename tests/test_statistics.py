"""The figures worked out of the rows of the finished cleans (``statistics``)."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from itertools import count
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from custom_components.roborock_dashboard.clean_rows import CleanRow
from custom_components.roborock_dashboard.statistics import (
    Ranked,
    cleans_of,
    day_of,
    pace,
    periods,
    ranked_errors,
    ranked_obstacles,
)

WARSAW = ZoneInfo("Europe/Warsaw")
NEW_YORK = ZoneInfo("America/New_York")
ZONES = pytest.mark.parametrize("zone", [WARSAW, NEW_YORK], ids=str)
TODAY = date(2026, 12, 25)  # A Friday.
IDS = count(1)


def at(day: date, clock: str = "12:00", zone: ZoneInfo = WARSAW) -> int:
    """The time of a wall clock on a day."""
    hour, minute = map(int, clock.split(":"))
    moment = datetime(day.year, day.month, day.day, hour, minute, tzinfo=zone)
    return int(moment.timestamp())


def ago(days: int) -> int:
    return at(TODAY - timedelta(days=days))


def clean(begin: int | None, **more: Any) -> CleanRow:
    """A completed clean of the whole home that knows all its figures."""
    figures = {
        "duration": 600,
        "cleaned_area": 10_000_000,
        "complete": 1,
        "clean_type": 1,
        "map_flag": 0,
        "mop_washes": 1,
        "emptyings": 1,
        "avoid_count": 1,
    }
    return CleanRow(id=next(IDS), begin=begin, **(figures | more))


def patrol(begin: int) -> CleanRow:
    return clean(begin, clean_type=5)


def test_cleans_are_in_order_and_hold_no_patrol() -> None:
    late, early = clean(ago(1)), clean(ago(2))
    # The last is a begin that no date could hold.
    others = [patrol(ago(3)), clean(None), clean(0), clean(2**62)]
    assert cleans_of([late, *others, early]) == [early, late]


@ZONES
def test_a_week_begins_on_monday(zone: ZoneInfo) -> None:
    monday = date(2026, 12, 21)
    rows = [
        clean(at(monday - timedelta(days=1), "23:59", zone)),
        clean(at(monday, "00:00", zone)),
    ]
    before, current = periods(rows, zone, TODAY, "week")
    assert (before.start, before.end) == (date(2026, 12, 14), date(2026, 12, 20))
    assert (current.start, current.end) == (monday, date(2026, 12, 27))
    assert (before.cleans, current.cleans) == (1, 1)


@pytest.mark.parametrize(
    ("zone", "sunday"),
    [
        (WARSAW, date(2026, 3, 29)),
        (WARSAW, date(2026, 10, 25)),
        (NEW_YORK, date(2026, 3, 8)),
        (NEW_YORK, date(2026, 11, 1)),
    ],
)
def test_a_clock_change_moves_no_edge(zone: ZoneInfo, sunday: date) -> None:
    monday = sunday + timedelta(days=1)
    rows = [
        clean(at(sunday - timedelta(days=6), "00:00", zone)),
        clean(at(sunday, "00:30", zone)),
        clean(at(sunday, "23:30", zone)),
        clean(at(monday, "00:00", zone)),
    ]
    assert [day_of(row.begin, zone) for row in rows[1:]] == [sunday, sunday, monday]
    found = periods(rows, zone, monday, "week")
    assert [period.cleans for period in found] == [3, 1]
    assert found[0].end == sunday


def test_a_clean_over_midnight_belongs_to_the_day_it_began() -> None:
    begin = at(date(2026, 11, 30), "23:50")
    row = clean(begin, end=begin + 3600)
    assert [period.cleans for period in periods([row], WARSAW, TODAY, "month")] == [
        1,
        0,
    ]


def test_periods_over_the_turn_of_the_year() -> None:
    today = date(2027, 1, 2)
    rows = [clean(at(date(2026, 12, 31))), clean(at(date(2027, 1, 1)))]
    (week,) = periods(rows, WARSAW, today, "week")
    assert (week.start, week.end, week.cleans) == (
        date(2026, 12, 28),
        date(2027, 1, 3),
        2,
    )
    december, january = periods(rows, WARSAW, today, "month")
    assert (december.start, december.end) == (date(2026, 12, 1), date(2026, 12, 31))
    assert (january.start, january.end) == (date(2027, 1, 1), date(2027, 1, 31))
    assert (december.cleans, january.cleans) == (1, 1)


def test_a_month_of_28_days() -> None:
    rows = [clean(at(date(2027, 2, 28))), clean(at(date(2027, 3, 1)))]
    february, march = periods(rows, WARSAW, date(2027, 3, 1), "month")
    assert (february.start, february.end) == (date(2027, 2, 1), date(2027, 2, 28))
    assert (march.start, february.cleans, march.cleans) == (date(2027, 3, 1), 1, 1)


def test_periods_begin_with_the_oldest_clean_and_leave_none_out() -> None:
    found = periods([clean(ago(1)), clean(ago(21))], WARSAW, TODAY, "week")
    assert [period.cleans for period in found] == [1, 0, 0, 1]
    assert found[0].start <= TODAY - timedelta(days=21) <= found[0].end


def test_a_period_without_cleans_has_zeros() -> None:
    _, empty, _ = periods([clean(ago(0)), clean(ago(14))], WARSAW, TODAY, "week")
    assert empty.cleans == empty.interrupted == empty.patrols == 0
    figures = (empty.area, empty.duration, empty.mop_washes, empty.emptyings)
    assert (*figures, empty.avoided) == (0, 0, 0, 0, 0)
    assert empty.partial == ()


def test_at_most_eight_periods() -> None:
    rows = [clean(ago(7 * week)) for week in range(9)]
    found = periods(rows, WARSAW, TODAY, "week")
    assert len(found) == 8
    assert found[-1].start == date(2026, 12, 21)
    assert all(period.cleans == 1 for period in found)


def test_a_period_sums_its_cleans() -> None:
    rows = [
        # Rounded after the sum: 0.04 m² each would round to nothing.
        clean(ago(0), cleaned_area=40_000, duration=60, mop_washes=2, emptyings=0),
        clean(ago(0), cleaned_area=40_000, duration=61, avoid_count=4, complete=0),
        clean(ago(0), cleaned_area=40_000, duration=62, complete=None),
    ]
    (week,) = periods(rows, WARSAW, TODAY, "week")
    assert (week.cleans, week.interrupted, week.area) == (3, 2, 0.1)
    assert (week.duration, week.mop_washes, week.emptyings) == (183, 4, 2)
    assert (week.avoided, week.partial) == (6, ())


@pytest.mark.parametrize(
    ("field", "figure", "known"),
    [
        ("cleaned_area", "area", 10.0),
        ("duration", "duration", 600),
        ("mop_washes", "mop_washes", 1),
        ("emptyings", "emptyings", 1),
        ("avoid_count", "avoided", 1),
    ],
)
def test_a_figure_that_some_or_all_cleans_lack(
    field: str, figure: str, known: float
) -> None:
    unknown = clean(ago(0), **{field: None})
    (some,) = periods([clean(ago(0)), unknown], WARSAW, TODAY, "week")
    assert (getattr(some, figure), some.partial) == (known, (figure,))
    (none,) = periods([unknown], WARSAW, TODAY, "week")
    assert (getattr(none, figure), none.partial) == (None, ())


def test_patrols_count_apart_and_only_since_the_oldest_clean() -> None:
    # All in one week, whose first clean is on Wednesday.
    rows = [patrol(ago(3)), clean(ago(2)), patrol(ago(2)), patrol(ago(1))]
    (week,) = periods(rows, WARSAW, TODAY, "week")
    assert (week.cleans, week.patrols, week.duration) == (1, 2, 600)
    assert periods([patrol(ago(1))], WARSAW, TODAY, "week") == ()


def test_a_clean_dated_after_today_counts_to_today() -> None:
    rows = [clean(ago(-40)) for _ in range(3)]
    (month,) = periods(rows, WARSAW, TODAY, "month")
    assert (month.start, month.cleans) == (date(2026, 12, 1), 3)
    assert ranked_errors([clean(ago(-40), errors=(8,))] * 3, WARSAW, TODAY) == Ranked(
        3, ((8, 3),)
    )


def obstacles(*kinds: int) -> dict[str, Any]:
    return {"obstacles": dict.fromkeys(kinds, 2)}


def errors(*codes: int) -> dict[str, Any]:
    return {"errors": codes}


@pytest.mark.parametrize(
    ("rank", "having", "field"),
    [
        (ranked_obstacles, obstacles, "obstacles"),
        (ranked_errors, errors, "errors"),
    ],
)
def test_the_most_frequent_codes(rank: Any, having: Any, field: str) -> None:
    def ranked(*rows: CleanRow) -> Ranked | None:
        return rank(rows, WARSAW, TODAY)

    two = [clean(ago(0), **having(3)), clean(ago(29), **having())]
    # Neither an older clean nor one that does not know them adds to the base.
    too_few = [*two, clean(ago(30), **having(3)), clean(ago(1), **{field: None})]
    assert ranked(*too_few) is None
    assert ranked(*two, clean(ago(1), **having(-1))) == Ranked(3, ((3, 1),))
    # The lower code first in a tie, and five at most.
    many = [*two, clean(ago(1), **having(9, 8, 7, 6, 5, 3))]
    assert ranked(*many) == Ranked(3, ((3, 2), (5, 1), (6, 1), (7, 1), (8, 1)))
    assert ranked() is None


def test_an_error_counts_once_per_clean() -> None:
    rows = [clean(ago(0), errors=(8, 8, 5)) for _ in range(3)]
    assert ranked_errors(rows, WARSAW, TODAY) == Ranked(3, ((5, 3), (8, 3)))


@pytest.mark.parametrize(
    ("days", "expected"),
    [
        # 27 and 28 days of data.
        ((26, 3, 2, 1, 0), None),
        ((27, 3, 2, 1, 0), round(3000 / 28)),
        # 4 and 5 cleans.
        ((27, 2, 1, 0), None),
        # The last clean 27 and 28 days ago.
        ((40, 39, 38, 37, 27), round(3000 / 41)),
        ((40, 39, 38, 37, 28), None),
        # Only the last 56 days, and all of them.
        ((55, 3, 2, 1, 0), round(3000 / 56)),
        ((56, 3, 2, 1, 0), None),
        ((90, 4, 3, 2, 1, 0), round(3000 / 56)),
        ((), None),
    ],
)
def test_the_pace(days: tuple[int, ...], expected: int | None) -> None:
    cleans = cleans_of(clean(ago(day)) for day in days)
    assert pace(cleans, WARSAW, TODAY) == expected


@pytest.mark.parametrize(("lacking", "expected"), [(3, round(1800 / 28)), (4, None)])
def test_the_pace_without_some_durations(lacking: int, expected: int | None) -> None:
    rows = [clean(ago(27)), clean(ago(2)), clean(ago(1))]
    rows += [clean(ago(0), duration=None) for _ in range(lacking)]
    assert pace(cleans_of(rows), WARSAW, TODAY) == expected


@ZONES
def test_no_rows(zone: ZoneInfo) -> None:
    assert periods([], zone, TODAY, "week") == periods([], zone, TODAY, "month") == ()
    assert ranked_obstacles([], zone, TODAY) is None
    assert ranked_errors([], zone, TODAY) is None
