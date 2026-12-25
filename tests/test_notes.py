"""What Now says that is no fault: each condition and the value next to it."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from roborock import RoborockStateCode

from custom_components.roborock_dashboard.notes import StatusNotes, status_notes

NIGHT = ("22:00", "07:00")
PAUSED = RoborockStateCode.paused


def notes(status: dict[str, Any] | None = None, **known: Any) -> StatusNotes:
    """The notes of a robot that says nothing, but for what is given."""
    facts: dict[str, Any] = {
        "clean_open": False,
        "quiet": None,
        "resume_suppressed": None,
        "has_dnd_list": False,
        "reports_map": True,
        "has_map": True,
        "waits_off_peak": False,
        "off_peak_time": None,
    }
    return status_notes(SimpleNamespace(**(status or {})), **(facts | known))


def test_a_status_without_any_of_it_says_nothing() -> None:
    assert notes() == StatusNotes()
    assert notes().names() == ()


@pytest.mark.parametrize(
    ("kct", "minutes"),
    [
        (-1, None),
        (0, None),
        (1, 0),
        (59, 0),
        (60, 1),
        (119, 1),
        (1500, 25),
        (86_400, 1440),
        (86_401, None),
        (None, None),
        (True, None),
        ("600", None),
        (600.0, None),
    ],
)
def test_a_paused_clean_ends_in_whole_minutes(kct: object, minutes: int | None) -> None:
    found = notes({"state": PAUSED, "kct": kct}, clean_open=True)
    assert found == StatusNotes(pause_minutes=minutes)
    assert found.names() == (() if minutes is None else ("pause",))


@pytest.mark.parametrize(
    ("state", "clean_open"),
    [
        (PAUSED, False),
        (RoborockStateCode.cleaning, True),
        (RoborockStateCode.charging, True),
        (None, True),
    ],
)
def test_only_an_open_clean_that_is_paused_may_end(
    state: object, clean_open: bool
) -> None:
    assert notes({"state": state, "kct": 600}, clean_open=clean_open) == StatusNotes()


@pytest.mark.parametrize(
    ("known", "said"),
    [
        ({}, True),
        ({"resume_suppressed": True}, True),
        ({"resume_suppressed": False}, False),
        # Core knows one of several periods.
        ({"has_dnd_list": True}, False),
        ({"has_dnd_list": True, "resume_suppressed": True}, False),
        ({"quiet": None}, False),
    ],
)
def test_the_quiet_hours_unless_the_robot_goes_on_in_them(
    known: dict[str, Any], said: bool
) -> None:
    found = notes(**({"quiet": NIGHT} | known))
    assert found == StatusNotes(quiet_hours=NIGHT if said else None)
    assert found.names() == (("quiet hours",) if said else ())


@pytest.mark.parametrize(
    ("reason", "flag", "said"),
    [
        (0, 0, None),
        (1, 0, "dock_moved"),
        (1, 3, "dock_moved"),
        (1, -1, None),
        (1, None, None),
        (1, True, None),
        (1, "0", None),
        *((reason, 0, None) for reason in range(2, 8)),
        (8, 0, "map_changed"),
        # The flag is about the dock that moved only.
        (8, -1, "map_changed"),
        (8, None, "map_changed"),
        (9, 0, None),
        (None, 0, None),
        (True, 0, None),
        ("1", 0, None),
        ("8", 0, None),
    ],
)
def test_the_two_reasons_of_a_map_that_differs(
    reason: object, flag: object, said: Any
) -> None:
    status = {"unsave_map_reason": reason, "unsave_map_flag": flag}
    found = notes(status)
    assert found == StatusNotes(map=said)
    assert found.names() == (() if said is None else ("map",))
    # A robot that does not have the feature holds no meaning in the field.
    assert notes(status, reports_map=False) == StatusNotes()


def test_a_map_that_changed_needs_a_map() -> None:
    changed = {"unsave_map_reason": 8, "unsave_map_flag": 0}
    assert notes(changed, has_map=False) == StatusNotes()
    moved = {"unsave_map_reason": 1, "unsave_map_flag": 0}
    assert notes(moved, has_map=False) == StatusNotes(map="dock_moved")


def test_the_wait_for_off_peak_hours_with_and_without_the_hour() -> None:
    period = "22:00-07:00"
    known = notes(waits_off_peak=True, off_peak_time=period)
    assert known == StatusNotes(off_peak=True, off_peak_from="22:00")
    assert known.names() == ("off-peak",)
    assert notes(waits_off_peak=True) == StatusNotes(off_peak=True)
    # The hour of a period that nothing waits for is not told.
    assert notes(off_peak_time=period) == StatusNotes()
