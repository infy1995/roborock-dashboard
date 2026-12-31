"""The figures worked out of the rows of the finished cleans (``statistics``)."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from itertools import count, product
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from custom_components.roborock_dashboard.clean_rows import CleanRow, RoomRun
from custom_components.roborock_dashboard.periods import day_of
from custom_components.roborock_dashboard.statistics import (
    KnownMap,
    MapStats,
    Patrols,
    Ranked,
    RoomStats,
    Visit,
    cleans_of,
    is_untold,
    map_stats,
    pace,
    patrols_of,
    periods,
    ranked_errors,
    ranked_obstacles,
    room_past,
    statistics_view,
    visits,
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
    # The last of these is a begin that no date could hold.
    others = [patrol(ago(3)), clean(None), clean(0), clean(2**62)]
    # Nor is one of a robot whose clock was reset.
    first = int(datetime(2015, 1, 1, tzinfo=UTC).timestamp())
    others.append(clean(first - 1))
    assert cleans_of([kept := clean(first)]) == [kept]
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
        clean(ago(0), cleaned_area=40_000, duration=62, complete=2),
    ]
    (week,) = periods(rows, WARSAW, TODAY, "week")
    assert (week.cleans, week.interrupted, week.area) == (3, 2, 0.1)
    assert (week.duration, week.mop_washes, week.emptyings) == (183, 4, 2)
    assert (week.avoided, week.partial) == (6, ())


@pytest.mark.parametrize(
    ("field", "figure", "known"),
    [
        # The known one completed: at least none was interrupted.
        ("complete", "interrupted", 0),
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


@pytest.mark.parametrize(
    ("rows", "expected"),
    [
        ([clean(ago(1))], None),
        ([patrol(ago(40))], Patrols(1, 600, date(2026, 11, 15), partial=False)),
        # Every patrol, also one before the oldest clean.
        (
            [patrol(ago(1)), clean(ago(3)), patrol(ago(9)), patrol(ago(5))],
            Patrols(3, 1800, date(2026, 12, 16), partial=False),
        ),
        (
            [patrol(ago(2)), replace(patrol(ago(1)), duration=None)],
            Patrols(2, 600, date(2026, 12, 23), partial=True),
        ),
        # No time at all is not known, never 0.
        (
            [replace(patrol(ago(1)), duration=None)],
            Patrols(1, None, date(2026, 12, 24), partial=True),
        ),
        # The robot's clock is ahead.
        ([patrol(ago(-3))], Patrols(1, 600, TODAY, partial=False)),
        ([patrol(at(TODAY, "00:10"))], Patrols(1, 600, TODAY, partial=False)),
        ([replace(patrol(ago(1)), begin=None)], None),
    ],
)
def test_the_patrols_of_all_rows(
    rows: list[CleanRow], expected: Patrols | None
) -> None:
    assert patrols_of(rows, WARSAW, TODAY) == expected
    # Also without a clean, which leaves every other figure empty.
    view = statistics_view(rows, (), WARSAW, TODAY, readable=True)
    assert view.patrols == expected


def test_a_clean_dated_after_today_counts_to_today() -> None:
    rows = [clean(ago(-40)) for _ in range(3)]
    (month,) = periods(rows, WARSAW, TODAY, "month")
    assert (month.start, month.cleans) == (date(2026, 12, 1), 3)
    assert ranked_errors([clean(ago(-40), errors=(8,))] * 3, WARSAW, TODAY) == Ranked(
        3, ((8, 3),), 0
    )


def obstacles(*kinds: int) -> dict[str, Any]:
    return {"obstacles": dict.fromkeys(kinds, 2)}


UNKNOWN = ((-1,), (-1, 3), (-1,), ())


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
    assert ranked(*two, clean(ago(1), **having(-1))) == Ranked(3, ((3, 1),), 1)
    # The lower code first in a tie, and five at most.
    many = [*two, clean(ago(1), **having(9, 8, 7, 6, 5, 3))]
    assert ranked(*many) == Ranked(3, ((3, 2), (5, 1), (6, 1), (7, 1), (8, 1)), 0)
    assert ranked() is None
    # Codes that nobody knows are not "nothing": their cleans are told apart.
    unknown = [clean(ago(day), **having(*codes)) for day, codes in enumerate(UNKNOWN)]
    assert ranked(*unknown) == Ranked(4, ((3, 1),), 3)


def test_the_kinds_of_obstacle_that_share_a_name_count_as_one() -> None:
    # A cat and a dog, 50 and 49, are both a pet; 99 is of no kind we know.
    rows = [clean(ago(0), **obstacles(*codes)) for codes in ((49, 50), (50,), (99,))]
    assert ranked_obstacles(rows, WARSAW, TODAY) == Ranked(3, ((49, 2), (99, 1)), 0)


def test_an_obstacle_that_the_app_does_not_name_is_unnamed() -> None:
    rows = [clean(ago(0), **obstacles(*codes)) for codes in ((18, 42), (42, 2), ())]
    assert ranked_obstacles(rows, WARSAW, TODAY) == Ranked(3, ((2, 1),), 2)


def test_the_error_of_a_record_counts_as_those_of_its_timeline() -> None:
    def ranked(*rows: CleanRow) -> Ranked | None:
        return ranked_errors(rows, WARSAW, TODAY)

    none = [clean(ago(0), errors=()), clean(ago(0), errors=())]
    # The timeline of this one is not known, but its record tells an error.
    silent = clean(ago(1), errors=None, error=8)
    assert ranked(*none, silent) == Ranked(3, ((8, 1),), 0)
    # Told by both, it counts once, beside another one.
    both = clean(ago(1), errors=(8, 5), error=8)
    assert ranked(*none, both) == Ranked(3, ((5, 1), (8, 1)), 0)
    # No error in the record says nothing about the timeline that is not known.
    for error in (0, None):
        assert ranked(*none, clean(ago(1), errors=None, error=error)) is None
        assert ranked(*none, clean(ago(1), errors=(), error=error)) == Ranked(3, (), 0)


def test_an_error_event_without_a_code_is_unnamed() -> None:
    rows = [clean(ago(0), errors=codes) for codes in ((0,), (0, -1, 8), ())]
    assert ranked_errors(rows, WARSAW, TODAY) == Ranked(3, ((8, 1),), 2)


def test_an_error_counts_once_per_clean() -> None:
    rows = [clean(ago(0), errors=(8, 8, 5)) for _ in range(3)]
    assert ranked_errors(rows, WARSAW, TODAY) == Ranked(3, ((5, 3), (8, 3)), 0)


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


def test_the_pace_is_never_zero() -> None:
    days = (27, 3, 2, 1, 0)
    assert pace([clean(ago(day), duration=0) for day in days], WARSAW, TODAY) is None
    # Nor by rounding.
    assert pace([clean(ago(day), duration=1) for day in days], WARSAW, TODAY) is None


@ZONES
def test_no_rows(zone: ZoneInfo) -> None:
    assert periods([], zone, TODAY, "week") == periods([], zone, TODAY, "month") == ()
    assert ranked_obstacles([], zone, TODAY) is None
    assert ranked_errors([], zone, TODAY) is None


def ran(
    room: int,
    seconds: int | None = 60,
    *,
    started: int = 1,
    ends: int = 1,
    skips: int = 0,
) -> RoomRun:
    return RoomRun(room, seconds, started, ends, skips)


def rooms(*runs: RoomRun, **more: Any) -> CleanRow:
    return clean(ago(0), rooms=runs, **more)


@pytest.mark.parametrize(
    ("row", "expected"),
    [
        # The room ended.
        (rooms(ran(17, 60)), Visit(ago(0), 60)),
        (rooms(ran(17, None)), Visit(ago(0), None)),
        (rooms(ran(17, 30)), Visit(ago(0), 30)),
        (rooms(ran(17, 29)), None),
        (rooms(ran(17, 0)), None),
        (rooms(ran(17, 22, skips=1)), None),
        (rooms(ran(17, 60, skips=1)), None),
        # Also in a clean that was interrupted.
        (rooms(ran(17, 60), complete=0), Visit(ago(0), 60)),
        # Two passes of the room are one visit with their sum.
        (rooms(ran(17, 300, started=2, ends=2)), Visit(ago(0), 300)),
        # An end without its start: the time is only of the other pass.
        (rooms(ran(17, 20, started=1, ends=2)), Visit(ago(0), None)),
        (rooms(ran(17, 300, started=1, ends=2)), Visit(ago(0), None)),
        # A time that is longer than the clean.
        (rooms(ran(17, 6624), duration=690), Visit(ago(0), None)),
        (rooms(ran(17, 690), duration=690), Visit(ago(0), 690)),
        (rooms(ran(17, 690), duration=None), Visit(ago(0), 690)),
        # No room of the clean has an end: a start is enough once it completed.
        (rooms(ran(17, None, ends=0), ran(16, None, ends=0)), Visit(ago(0), None)),
        (rooms(ran(17, None, ends=0), ran(36, 60)), Visit(ago(0), None)),
        (rooms(ran(17, None, ends=0), ran(16, 60)), None),
        (rooms(ran(17, None, ends=0), complete=0), None),
        (rooms(ran(17, None, ends=0, skips=1)), None),
        (rooms(ran(17, None, started=0, ends=0)), None),
        # Not this room, no timeline, no clean of rooms, no known map.
        (rooms(ran(16)), None),
        (rooms(), None),
        (clean(ago(0)), None),
        (rooms(ran(17), clean_type=2), None),
        (rooms(ran(17), clean_type=5), None),
        (rooms(ran(17), map_flag=None), None),
        (rooms(ran(17), map_flag=63), None),
        (clean(None, rooms=(ran(17),)), None),
    ],
)
def test_the_visit_of_a_room(row: CleanRow, expected: Visit | None) -> None:
    assert visits(row).get(17) == expected


@pytest.mark.parametrize(("room", "is_room"), [(0, 0), (1, 1), (31, 1), (32, 0)])
def test_the_numbers_of_rooms(room: int, is_room: int) -> None:
    row = rooms(ran(room))
    assert (room in visits(row)) == is_room
    assert is_untold(row) == (not is_room)


@pytest.mark.parametrize(
    ("row", "expected"),
    [
        (rooms(), True),
        (clean(ago(0)), True),
        (clean(ago(0), complete=0), True),
        (clean(ago(0), cleaned_area=None), True),
        (clean(ago(0), cleaned_area=0, duration=0, complete=0), False),
        (rooms(ran(17, None, ends=0), complete=0), False),
        (rooms(ran(17), map_flag=None), True),
        (rooms(ran(17), map_flag=63), True),
        (clean(ago(0), map_flag=None, cleaned_area=0), False),
        (clean(ago(0), clean_type=2), False),
        (clean(ago(0), clean_type=2, map_flag=None), True),
        (clean(ago(0), clean_type=2, map_flag=None, cleaned_area=0), False),
        (clean(ago(0), clean_type=6), False),
    ],
)
def test_a_clean_that_does_not_tell_its_rooms(row: CleanRow, expected: bool) -> None:
    assert is_untold(row) is expected


def stats(
    *rows: CleanRow,
    names: tuple[int, ...] = (17,),
    grid: dict[int, int] | None = None,
    number: int = 0,
    today: date = TODAY,
) -> MapStats:
    known = KnownMap(
        map=number,
        name="Home",
        current=grid is not None,
        rooms={room: f"Room {room}" for room in names},
        cells=grid,
    )
    return map_stats(cleans_of(rows), known, WARSAW, today)


def of_room(found: MapStats, room: int = 17) -> RoomStats:
    return next(item for item in found.rooms if item.room == room)


def on(days: int, cells: dict[int, int] | None, *visited: int, **more: Any) -> CleanRow:
    """A clean some days ago with the cells of its rooms and the rooms it visited."""
    runs = tuple(ran(room) for room in visited)
    return clean(ago(days), map_rooms=cells, rooms=runs, **more)


def since(days: int) -> date:
    return TODAY - timedelta(days=days)


def test_the_figures_of_a_room() -> None:
    rows = [
        clean(ago(40), rooms=(ran(17, 5000),), duration=6000),
        clean(ago(29), rooms=(ran(17, 100),)),
        clean(ago(3), rooms=(ran(17, 200), ran(16, 200))),
        clean(ago(2), rooms=(ran(17, 6624),), duration=690),
        clean(ago(1), rooms=(ran(17, 301),)),
        clean(ago(0), rooms=(ran(16, 100),)),
    ]
    found = stats(*rows, names=(17, 16))
    assert (found.map, found.name, found.current) == (0, "Home", False)
    assert [room.room for room in found.rooms] == [16, 17]
    assert of_room(found) == RoomStats(
        room=17,
        name="Room 17",
        since=since(40),
        restarted=False,
        last=ago(1),
        times=4,
        seconds=200,
        cells=None,
    )
    # Two visits are too few for a time.
    assert (of_room(found, 16).times, of_room(found, 16).seconds) == (2, None)


@pytest.mark.parametrize(("days", "times"), [(29, 1), (30, 0)])
def test_the_edge_of_the_recent_days_of_a_map(days: int, times: int) -> None:
    rows = [on(days, None, 17), clean(ago(days)), clean(ago(days), clean_type=2)]
    found = stats(*rows)
    assert (of_room(found).times, of_room(found).last) == (times, ago(days))
    assert (found.untold, found.untold_last) == (times, ago(days))
    assert (found.zone_times, found.zone_last) == (times, ago(days))


def test_the_rooms_of_a_map() -> None:
    # Those with a name and those of the grid; only numbers of rooms.
    found = stats(on(0, None, 17), names=(17, 32), grid={17: 500, 18: 400, 36: 9})
    assert [(room.room, room.name, room.cells) for room in found.rooms] == [
        (17, "Room 17", 500),
        (18, None, 400),
    ]


@pytest.mark.parametrize("grid", [None, {16: 1000}, {16: 1000, 18: 400}])
def test_a_room_without_any_sign_has_no_day(grid: dict[int, int] | None) -> None:
    absent = [on(40, {16: 1000}, 16), on(1, {16: 1000}, 16)]
    # Also without a kept map: nothing says that the room was there.
    silent = [on(40, None, 16), on(1, None, 16)]
    for rows in (absent, silent, []):
        found = stats(*rows, names=(16, 18), grid=grid)
        assert (of_room(found, 18).since, of_room(found, 18).last) == (None, None)
        if rows:
            assert (of_room(found, 16).since, of_room(found, 16).times) == (
                since(40),
                1,
            )


@pytest.mark.parametrize("grid", [None, {17: 500}])
def test_a_layer_without_any_room_says_nothing_about_them(
    grid: dict[int, int] | None,
) -> None:
    empty, unknown = (
        stats(on(9, {17: 500}, 17), on(5, layer, 17), on(1, {17: 500}, 17), grid=grid)
        for layer in ({}, None)
    )
    assert empty == unknown
    assert (of_room(empty).since, of_room(empty).restarted) == (since(9), False)


def test_a_grid_without_any_room_says_nothing_about_them() -> None:
    room = of_room(stats(on(9, {17: 500}, 17), grid={}))
    assert (room.since, room.cells, room.restarted) == (since(9), 500, False)


def test_a_room_without_a_known_size_counts_from_its_first_visit() -> None:
    rows = [on(9, None, 16), on(5, None, 17), on(2, None, 16)]
    for grid in (None, {17: 600, 18: 400}):
        found = stats(*rows, names=(17, 18), grid=grid)
        room, other = of_room(found), of_room(found, 18)
        assert (room.since, room.last, room.restarted) == (since(5), ago(5), False)
        assert (other.since, other.last, other.restarted) == (None, None, False)


def test_a_room_of_another_map_with_the_same_number() -> None:
    rows = [on(5, {17: 500}, 17), on(1, {17: 5000}, 17, map_flag=1)]
    ground, upstairs = stats(*rows), stats(*rows, number=1)
    assert (of_room(ground).last, of_room(ground).times) == (ago(5), 1)
    assert (of_room(upstairs).last, of_room(upstairs).since) == (ago(1), since(1))
    assert not of_room(ground).restarted


def test_cleans_without_rooms_and_cleans_of_zones() -> None:
    rows = [
        clean(ago(50)),
        clean(ago(4), complete=0),
        clean(ago(3), map_flag=None),
        clean(ago(2), map_flag=1),
        clean(ago(31), clean_type=2),
        clean(ago(6), clean_type=2, rooms=(ran(17),)),
        clean(ago(5), clean_type=2, map_flag=None),  # Nobody knows where.
        on(1, None, 17),
    ]
    home, upstairs, attic = (stats(*rows, number=number) for number in range(3))
    assert (home.untold, home.untold_last) == (3, ago(3))
    assert (home.zone_times, home.zone_last) == (1, ago(6))
    assert (upstairs.untold, upstairs.untold_last) == (3, ago(2))
    # Those without a known map may have been here too.
    assert (attic.untold, attic.untold_last) == (2, ago(3))
    assert (attic.zone_times, attic.zone_last) == (0, None)
    assert (stats().untold, stats().untold_last) == (0, None)


@pytest.mark.parametrize(
    ("sizes", "restarted"),
    [
        ((1000, 800), False),
        ((1000, 799), True),
        ((800, 1000), False),
        ((799, 1000), True),
        # A drift is no split, however far it goes.
        (tuple(round(1000 * 0.96**step) for step in range(11)), False),
        # Too small to compare, until one of the two is not.
        ((30, 60), False),
        ((49, 99), False),
        ((60, 100), True),
        ((5000, 60), True),
    ],
)
def test_a_split_or_a_merge_changes_the_size(
    sizes: tuple[int, ...], restarted: bool
) -> None:
    rows = [on(len(sizes) - i, {17: size}, 17) for i, size in enumerate(sizes)]
    room = of_room(stats(*rows))
    assert (room.restarted, room.times) == (restarted, 1 if restarted else len(sizes))
    assert room.since == since(1 if restarted else len(sizes))
    assert room.cells == sizes[-1]
    # The grid of the current map is one more step.
    *before, last = sizes
    rows = [on(len(before) - i, {17: size}, 17) for i, size in enumerate(before)]
    room = of_room(stats(*rows, grid={17: last}))
    assert (room.restarted, room.cells) == (restarted, last)
    assert (room.last, room.since) == (
        (None, None) if restarted else (ago(1), since(len(before)))
    )


def test_a_split_into_an_old_and_a_new_number() -> None:
    rows = [
        on(9, {16: 400, 17: 1000}, 16, 17),
        on(5, {16: 400, 17: 600, 18: 400}, 16),
        on(3, {16: 400, 17: 600, 18: 400}, 18),
    ]
    found = stats(*rows, names=(16, 17, 18))
    assert (of_room(found, 16).since, of_room(found, 16).restarted) == (since(9), False)
    old, new = of_room(found, 17), of_room(found, 18)
    assert (old.since, old.restarted, old.last) == (since(5), True, None)
    assert (new.since, new.restarted, new.last) == (since(5), True, ago(3))


def test_a_clean_without_cells_right_before_a_split_is_not_credited() -> None:
    rows = [on(9, {17: 1000}), on(7, None, 17), on(5, {17: 600})]
    # The visit was before or after the split, so not even "not once since".
    room = of_room(stats(*rows))
    assert (room.last, room.since, room.restarted) == (None, None, True)
    # The next visit ends the doubt, also one without cells.
    room = of_room(stats(*rows, on(0, None, 17)))
    assert (room.last, room.since, room.times) == (ago(0), since(5), 1)
    # Another split begins after the visit in doubt.
    room = of_room(stats(*rows, on(3, {17: 300})))
    assert (room.last, room.since) == (None, since(3))
    # Without a visit in between there is no doubt.
    room = of_room(stats(rows[0], on(7, None, 16), rows[2]))
    assert (room.last, room.since) == (None, since(5))


def test_a_split_that_only_the_grid_shows_has_no_day() -> None:
    rows = [on(9, {17: 1000}, 17), on(0, None, 17)]
    for today in (TODAY, TODAY + timedelta(days=1)):
        room = of_room(stats(*rows, grid={17: 600}, today=today))
        assert (room.last, room.since, room.restarted) == (None, None, True)
        rows.append(clean(at(TODAY + timedelta(days=1)), rooms=(ran(17),)))


def test_a_room_that_only_the_grid_has() -> None:
    before = on(9, {17: 1000}, 17)
    room = of_room(stats(before, grid={17: 1000, 18: 400}), 18)
    assert (room.last, room.since, room.restarted) == (None, None, True)
    # Never "not once since today": it may have been a part of the room of before.
    room = of_room(stats(before, on(0, None, 17), grid={17: 600, 18: 400}), 18)
    assert (room.last, room.since) == (None, None)
    # A clean that names it came after it was made.
    room = of_room(stats(before, on(0, None, 18), grid={17: 600, 18: 400}), 18)
    assert (room.last, room.since) == (ago(0), since(0))


def test_a_new_room_counts_from_the_first_sign_of_it() -> None:
    before, after = on(9, {17: 1000}, 17), on(5, {17: 600, 18: 400})
    # Its floor may have been cleaned as a part of the room of before.
    room = of_room(stats(before, on(7, None, 17), after, names=(18,)), 18)
    assert (room.last, room.since, room.restarted) == (None, since(5), True)
    # A visit is a sign too, and what follows it counts.
    rows = [before, on(8, None, 17), on(7, None, 18), on(6, None, 17), after]
    room = of_room(stats(*rows, names=(18,)), 18)
    assert (room.last, room.since, room.times) == (ago(7), since(7), 1)
    # Without any sign there is no day.
    room = of_room(stats(before, on(7, {16: 500}), on(6, None, 16)))
    assert (room.last, room.since, room.restarted) == (None, None, True)


def test_a_number_that_comes_back_is_another_room() -> None:
    both, one = {16: 500, 17: 500}, {16: 500}
    rows = [on(9, both, 17), on(6, None, 17), on(5, one), on(2, both)]
    room = of_room(stats(*rows))
    assert (room.last, room.since, room.restarted) == (None, since(2), True)
    # Gone from the current map: nothing is known of a room with its name.
    room = of_room(stats(*rows[:3]))
    assert (room.last, room.since, room.cells) == (None, None, None)
    room = of_room(stats(rows[0], grid=one))
    assert (room.last, room.since, room.cells) == (None, None, None)


def test_a_room_is_credited_only_from_its_first_sign_since_a_restart() -> None:
    """Every order of four cleans with and without cells, and of the grid."""
    sizes = [None, {17: 1000}, {17: 500}, {16: 400}]
    steps = list(product(sizes, (True, False)))
    for *found, last in product(steps, steps, steps, steps, steps):
        if last[1]:  # The grid is no clean.
            continue
        rows = [
            on(4 - i, cells, *((17,) if visited else ()))
            for i, (cells, visited) in enumerate(found)
        ]
        room = of_room(stats(*rows, grid=last[0]))
        known = [(i, c.get(17)) for i, (c, _) in enumerate(found) if c is not None]
        if last[0] is not None:
            known.append((len(found), last[0].get(17)))
        # The first step that surely shows the room of now, and the last that surely
        # does not.
        same = len(known)
        while same and known[same - 1][1] == known[-1][1]:
            same -= 1
        first = known[same][0] if known else len(found)
        after = known[same - 1][0] if same else -1
        is_gone = bool(known) and known[-1][1] is None
        is_resized = same > 0 and not is_gone and known[same - 1][1] is not None
        assert room.restarted == (same > 0 or is_gone)
        if is_gone:
            begin = known[-1][0] + 1  # Only a later clean can name it.
        elif is_resized:
            begin = first
        else:
            begin = after + 1
        visits = [i for i, (_, visited) in enumerate(found) if visited and i > after]
        sure = [i for i in visits if i >= begin]
        assert room.last == (ago(4 - sure[-1]) if sure else None)
        assert room.times == len(sure)
        # Its cells are a sign of it, but not those of the grid, which has no day.
        signs = [first] if first < len(found) and not is_gone else []
        if is_resized:
            in_doubt = visits and not sure
            start = None if in_doubt or not signs else first
        else:
            start = min([*sure, *signs], default=None)
        assert room.since == (None if start is None else since(4 - start))


def test_the_past_of_each_room_of_the_current_map() -> None:
    grid = {16: 1000, 17: 1000, 18: 1000}
    before = grid | {17: 400}
    rows = [
        on(9, before, 16, 17),
        on(6, grid, 17),
        on(3, grid, 16, 17),
        on(3, None, 17),
        on(2, None, 16, map_flag=1),
        # The robot's clock may be ahead.
        on(-1, grid, 17),
        # Of cleans that may have been of any room: two of a day, one of an unknown map
        # and one of another.
        clean(ago(5)),
        clean(ago(5)),
        clean(ago(4), map_flag=None),
        clean(ago(1), map_flag=1),
        patrol(ago(2)),
    ]

    found = room_past(cleans_of(rows), 0, grid, WARSAW, TODAY)

    # Room 17 was split or merged after the first clean, which was of another room.
    assert found.since == {16: 0, 17: ago(6), 18: 0}
    assert found.days == {
        16: (since(9), since(3)),
        17: (since(6), since(3), TODAY),
        18: (),
    }
    assert found.ever == found.days | {17: (since(9), since(6), since(3), TODAY)}
    assert found.untold == (since(5), since(4))


def test_the_past_of_a_room_begins_after_a_split_that_only_the_grid_shows() -> None:
    before = {16: 1000, 17: 1000}
    rows = [on(6, before, 16, 17), on(3, before, 16, 17), on(2, None, 16, 17)]

    found = room_past(cleans_of(rows), 0, before | {17: 400}, WARSAW, TODAY)

    assert found.since == {16: 0, 17: ago(2) + 1}
    assert found.days == {16: (since(6), since(3), since(2)), 17: ()}
    # Without any clean nothing tells of a split.
    assert room_past([], 0, before, WARSAW, TODAY).since == {16: 0, 17: 0}
