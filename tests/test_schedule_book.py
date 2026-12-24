"""What is known of the schedules of a vacuum, on its own (``ScheduleBook``).

With the manager and the reads: ``tests/integration/test_schedules.py``.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from custom_components.roborock_dashboard.live import NextClean, ScheduleView
from custom_components.roborock_dashboard.schedules import ScheduleBook, ScheduleFacts
from tests.parsing.test_clean_modes import SAROS_10R
from tests.parsing.test_schedules import HOME, timer

WARSAW = ZoneInfo("Europe/Warsaw")
FACTS = ScheduleFacts(
    utc=datetime(2026, 12, 7, 15, 0, tzinfo=UTC),
    home_zone=WARSAW,
    features=SAROS_10R,
    current_map=None,
    rooms=None,
    names_of=lambda _map: {},
    map_name=lambda _map: None,
    hides_next=False,
)


def read(book: ScheduleBook, cron: str, now: float) -> None:
    """A series that reads one clean of the whole home."""
    found = timer(HOME, cron=cron)
    book.begin()
    book.add(found.id, found)
    book.read(WARSAW, now)


def test_a_series_that_failed_forgets_what_was_known() -> None:
    book = ScheduleBook()
    read(book, "30 17 * * 1", 0)
    assert len(book.view(FACTS).entries) == 1

    book.begin()
    assert len(book.view(FACTS).entries) == 1
    book.add("1766570000001", timer(HOME))
    book.failed(20)

    # Neither the list of before nor the part that was read.
    assert book.view(FACTS) == ScheduleView("unread", zone="Europe/Warsaw")
    book.begin()
    book.read(WARSAW, 40)
    assert book.view(FACTS).entries == ()


def test_when_a_client_may_ask() -> None:
    book = ScheduleBook()
    assert book.may_ask("now", 0)
    read(book, "30 17 * * 1", 100)

    asked = [
        (panel, now)
        for panel in ("schedule", "now")
        for now in (109, 110, 699, 700)
        if book.may_ask(panel, now)  # type: ignore[arg-type]
    ]

    assert asked == [
        ("schedule", 110),
        ("schedule", 699),
        ("schedule", 700),
        ("now", 700),
    ]


def test_a_clean_that_passes_during_the_reads_is_a_doubt_after_them() -> None:
    book = ScheduleBook()
    run = datetime(2026, 12, 7, 16, 30, tzinfo=UTC)
    read(book, "30 17 * * 1", 0)
    book.view(FACTS)

    book.begin(book.wall(run - timedelta(seconds=1)))
    assert book.observe(book.wall(run), 60) is None
    assert book.status == "reading"
    book.view(replace(FACTS, utc=run))
    book.read(WARSAW, 61)

    assert book.observe(book.wall(run), 61) == "the next clean passed"
    # Once: the reads that follow it began later.
    book.begin(book.wall(run))
    book.read(WARSAW, 62)
    assert book.observe(book.wall(run), 62) is None


def test_a_clean_that_passed_in_the_old_zone_is_no_doubt() -> None:
    book = ScheduleBook()
    run = datetime(2026, 12, 7, 16, 30, tzinfo=UTC)
    read(book, "30 17 * * 1", 0)
    book.view(FACTS)

    book.begin(book.wall(run - timedelta(seconds=1)))
    assert book.observe(book.wall(run), 60) is None
    book.read(ZoneInfo("America/New_York"), 61)

    assert book.observe(book.wall(run), 61) is None
    assert book.status == "ready"


def test_a_clean_that_passed_before_the_reads_is_no_doubt_after_them() -> None:
    book = ScheduleBook()
    run = datetime(2026, 12, 7, 16, 30, tzinfo=UTC)
    read(book, "30 17 * * 1", 0)
    book.view(FACTS)

    # Not seen yet: core brought no update since.
    book.begin(book.wall(run))
    assert book.observe(book.wall(run), 60) is None
    book.read(WARSAW, 61)

    assert book.observe(book.wall(run), 61) is None
    assert book.status == "ready"


def test_each_passing_is_one_doubt() -> None:
    """Also in the hour that Warsaw has twice, on 25 October 2026."""
    book = ScheduleBook()
    first = datetime(2026, 10, 25, 0, 30, tzinfo=UTC)
    read(book, "30 2 * * 0,1,2,3,4,5,6", 0)
    book.view(replace(FACTS, utc=first - timedelta(minutes=1)))

    assert book.observe(book.wall(first), 60) == "the next clean passed"
    assert book.status == "unasked"
    read(book, "30 2 * * 0,1,2,3,4,5,6", 61)

    again = first + timedelta(hours=1)
    view = book.view(replace(FACTS, utc=again))
    assert view.next == NextClean("1766570000000", datetime(2026, 10, 26, 2, 30), 1)
    assert book.observe(book.wall(again), 3660) is None
    assert book.status == "ready"
