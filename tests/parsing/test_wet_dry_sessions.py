"""The cleans, self-cleans and dryings of a wet-dry vacuum, out of its messages."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import replace

import pytest

from custom_components.roborock_dashboard.const import WET_DRY_DRIED_PERCENT
from custom_components.roborock_dashboard.parsing.wet_dry import Phase, WetDryDp
from custom_components.roborock_dashboard.parsing.wet_dry_sessions import (
    Session,
    SessionKind,
    SessionTracker,
)

# The wall clock at tick 0.
T0 = 1_800_000_000

type Step = tuple[int, Mapping[int, int]]


def _feed(tracker: SessionTracker, *steps: Step, wall: int = T0) -> list[Session]:
    """Feed ``(seconds, {dp: value})`` in order and give all rows to store."""
    rows: list[Session] = []
    for seconds, values in steps:
        message = {WetDryDp(dp): value for dp, value in values.items()}
        rows += tracker.message(message, wall + seconds, float(seconds))
    return rows


def _docked() -> SessionTracker:
    """A tracker that saw the vacuum on its dock, so that starts are known.

    The vacuum said that it tells the percent of a drying (235).
    """
    tracker = SessionTracker()
    assert _feed(tracker, (0, {201: 3, 235: 2})) == []
    return tracker


def _closed(rows: list[Session]) -> list[Session]:
    return [row for row in rows if row.end is not None]


def _clean(start: int, last: int, seconds: int, **fields: object) -> Session:
    """A clean that ended when it was last seen to clean, unless told otherwise.

    It is the first session of its tracker, which has a gap before it.
    """
    row = Session(
        SessionKind.CLEAN,
        start=T0 + start,
        end=T0 + last,
        seconds=seconds,
        last=T0 + last,
        gap_before=True,
    )
    return replace(row, **fields)  # type: ignore[arg-type]  # any field, by its name


def _pauses(*pauses: tuple[int, int | None]) -> tuple[tuple[int, int | None], ...]:
    """Pauses by the seconds since tick 0."""
    return tuple(
        (T0 + start, None if end is None else T0 + end) for start, end in pauses
    )


def _dock_run(kind: SessionKind, start: int, end: int, **fields: object) -> Session:
    """A self-clean or a drying, without a pause unless ``seconds`` tells of one."""
    return replace(_clean(start, end, end - start), kind=kind, **fields)  # type: ignore[arg-type]  # any field, by its name


def test_a_normal_clean_with_self_clean_and_drying() -> None:
    tracker = _docked()
    rows = _feed(
        tracker,
        (100, {201: 1, 205: 1, 206: 3, 207: 2, 209: 100}),
        (400, {209: 80}),
        (460, {201: 2}),
        (470, {201: 3}),
        (480, {201: 4, 271: 3, 223: 2, 239: 0}),
        (600, {201: 8, 209: 85}),
        (700, {201: 10, 272: 5, 247: 0}),
        (850, {247: 50}),
        (1000, {201: 3, 247: 100, 209: 90}),
    )
    clean = _clean(
        100,
        460,
        360,
        battery_start=100,
        battery_end=80,
        mode=1,
        suction=3,
        water=2,
        over=T0 + 470,
    )
    self_clean = _dock_run(
        SessionKind.SELF_CLEAN,
        480,
        700,
        battery_start=80,
        battery_end=85,
        temperature=3,
        intensity=2,
        gap_before=False,
    )
    drying = _dock_run(
        SessionKind.DRYING,
        700,
        1000,
        battery_start=85,
        battery_end=90,
        drying=5,
        percent=100,
        gap_before=False,
    )
    # A new row as it opens, and the old one before the new one.
    assert rows == [
        replace(clean, end=None, last=T0 + 100, seconds=0, battery_end=100, over=None),
        clean,
        replace(self_clean, end=None, last=T0 + 480, seconds=0, battery_end=80),
        self_clean,
        replace(drying, end=None, last=T0 + 700, seconds=0, battery_end=85, percent=0),
        drying,
    ]
    assert tracker.open is None
    assert clean.key == f"{T0 + 100}-clean"


def test_a_pause_goes_on() -> None:
    """However long it was: here over ten minutes, with messages meanwhile."""
    tracker = _docked()
    rows = _feed(
        tracker,
        (100, {201: 1, 209: 90}),
        (200, {201: 2, 209: 70}),
        (300, {209: 65}),
    )
    # The battery is that of the last exit, until the clean goes on.
    paused = _clean(
        100,
        200,
        100,
        end=None,
        paused=True,
        battery_start=90,
        battery_end=70,
        pauses=_pauses((200, None)),
    )
    assert tracker.open == paused
    rows += _feed(tracker, (900, {209: 65}), (5000, {201: 2}), (9000, {201: 1}))
    went_on = replace(
        paused,
        paused=False,
        last=T0 + 9000,
        battery_end=65,
        pauses=_pauses((200, 9000)),
    )
    assert tracker.open == went_on
    rows += _feed(tracker, (9050, {201: 3}))
    # One session: a row as it opened, and one as it ended.
    assert len(rows) == 2
    assert rows[1] == replace(went_on, end=T0 + 9050, last=T0 + 9050, seconds=150)


def test_docked_straight_from_cleaning() -> None:
    """What the vacuum measured is the clean's, a new setting is not."""
    rows = _feed(
        _docked(),
        (100, {201: 1, 205: 1}),
        (200, {201: 3, 205: 3, 209: 60, 216: 5}),
    )
    assert _closed(rows) == [_clean(100, 200, 100, mode=1, battery_end=60, error=5)]


def test_a_second_stretch_moves_the_end() -> None:
    rows = _feed(
        _docked(),
        (100, {201: 1}),
        (200, {201: 2}),
        (250, {201: 1}),
        (400, {201: 2}),
        (420, {201: 2}),
        (450, {201: 1}),
        (470, {201: 2}),
        (500, {201: 3, 209: 50, 216: 5}),
    )
    # Docked after a pause: the battery and the error came after the last exit, which
    # was no pause but the end.
    assert _closed(rows) == [
        _clean(100, 470, 270, pauses=_pauses((200, 250), (400, 450)), over=T0 + 500)
    ]


def test_offline_while_off_the_dock_is_a_known_end() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 1}), (200, {201: 2}), (230, {209: 50}))
    assert tracker.gap() == [_clean(100, 200, 100)]
    assert tracker.open is None
    # What goes on is another clean: the vacuum may have been docked meanwhile.
    assert _feed(tracker, (260, {201: 2}), (300, {201: 1})) == [
        _clean(300, 300, 0, end=None)
    ]


def test_offline_while_cleaning_is_an_unknown_end() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 1}), (120, {201: 2}), (130, {201: 1}))
    _feed(tracker, (170, {209: 50}))
    assert tracker.gap() == [
        _clean(
            100,
            170,
            60,
            end_unknown=True,
            battery_end=50,
            pauses=_pauses((120, 130)),
        )
    ]
    assert tracker.gap() == []


@pytest.mark.parametrize(
    ("status", "kind"),
    [
        (1, SessionKind.CLEAN),
        (4, SessionKind.SELF_CLEAN),
        (9, SessionKind.DRYING),
    ],
)
def test_after_a_gap_the_same_phase_is_a_new_row_with_unknown_start(
    status: int, kind: SessionKind
) -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: status, 209: 90}))
    tracker.gap()
    # Without a status nothing is known yet, and the battery of before is old.
    assert _feed(tracker, (200, {205: 1})) == []
    (row,) = _feed(tracker, (300, {201: status}))
    assert (row.kind, row.start, row.start_unknown) == (kind, T0 + 300, True)
    assert row.battery_start is None


def test_a_gap_with_nothing_open_makes_the_next_start_unknown() -> None:
    tracker = _docked()
    assert tracker.gap() == []
    (row,) = _feed(tracker, (100, {201: 1}))
    assert row.start_unknown


def test_the_very_first_status_has_an_unknown_start() -> None:
    (row,) = _feed(SessionTracker(), (100, {201: 1}))
    assert row == _clean(100, 100, 0, end=None, start_unknown=True)


def test_a_self_clean_first_seen_paused_has_an_unknown_start() -> None:
    """It began before we listened; a drying after it is seen to start."""
    tracker = SessionTracker()
    assert _feed(tracker, (100, {201: 13})) == []
    (self_clean,) = _feed(tracker, (200, {201: 4}))
    assert self_clean.start_unknown

    tracker = SessionTracker()
    (drying,) = _feed(tracker, (100, {201: 13}), (200, {201: 9}))
    assert not drying.start_unknown


@pytest.mark.parametrize(
    ("steps", "end", "unknown"),
    [
        ([(100, {201: 1}), (150, {209: 50})], 150, True),
        (
            [
                (100, {201: 1}),
                (200, {201: 2}),
                (300, {201: 1}),
                (400, {201: 2}),
                (450, {209: 50}),
            ],
            400,
            False,
        ),
        ([(100, {201: 4}), (200, {201: 13}), (300, {209: 50})], 300, True),
    ],
)
def test_a_row_from_disk(steps: list[Step], end: int, unknown: bool) -> None:
    before = _docked()
    _feed(before, *steps)
    stored = before.open
    assert stored is not None

    tracker = SessionTracker(open_=stored)
    # Nothing touches it before its owner says that there was a gap.
    assert _feed(tracker, (9000, {201: 3, 205: 3})) == []
    assert tracker.open == stored
    assert tracker.gap() == [
        replace(
            stored,
            end=T0 + end,
            end_unknown=unknown,
            paused=False,
            # Only one that did not end is left out.
            pauses=_pauses((200, 300)) if end == 400 else (),
        )
    ]
    # What came meanwhile was remembered, but it did not tell the start.
    (row,) = _feed(tracker, (9100, {201: 1}))
    assert (row.start_unknown, row.mode) == (True, 3)


def test_an_answer_while_docked_tells_the_next_runs_their_modes() -> None:
    """Of the temperature and the drying, but not of the percent."""
    rows = _feed(
        _docked(),
        (50, {201: 3, 271: 4, 272: 5, 247: 100, 242: 3, 223: 1, 239: 1, 225: 22}),
        (100, {201: 4}),
        (200, {201: 10}),
        (300, {201: 3}),
    )
    assert _closed(rows) == [
        _dock_run(
            SessionKind.SELF_CLEAN,
            100,
            200,
            temperature=4,
            intensity=3,
        ),
        _dock_run(SessionKind.DRYING, 200, 300, drying=5, gap_before=False),
    ]


# A status that starts a run, the data points of its mode and of the setting for it,
# and the field of the row.
_RUN_MODES = pytest.mark.parametrize(
    ("status", "own", "setting", "field"),
    [(4, 271, 242, "temperature"), (10, 272, 225, "drying")],
)


def _mode_of(tracker: SessionTracker, field: str) -> tuple[int | None, bool]:
    assert tracker.open is not None
    return getattr(tracker.open, field), tracker.open.from_setting


@_RUN_MODES
def test_the_mode_told_right_before_a_run(
    status: int, own: int, setting: int, field: str
) -> None:
    tracker = _docked()
    _feed(tracker, (50, {setting: 2}), (100, {own: 4}), (100, {201: status}))
    assert _mode_of(tracker, field) == (4, False)


@_RUN_MODES
def test_the_mode_told_right_after_the_start_wins(
    status: int, own: int, setting: int, field: str
) -> None:
    """The run may have been started with another one than was set."""
    tracker = _docked()
    _feed(tracker, (50, {own: 4, setting: 4}), (100, {201: status}))
    assert _mode_of(tracker, field) == (4, False)
    _feed(tracker, (110, {own: 3}))
    assert _mode_of(tracker, field) == (3, False)


@_RUN_MODES
def test_the_mode_told_with_the_start_wins(
    status: int, own: int, setting: int, field: str
) -> None:
    tracker = _docked()
    _feed(tracker, (50, {own: 4}), (100, {201: status, own: 3}))
    assert _mode_of(tracker, field) == (3, False)


@_RUN_MODES
def test_a_setting_changed_in_a_run_is_not_its_own(
    status: int, own: int, setting: int, field: str
) -> None:
    """The vacuum tells it as the mode right before the run ends."""
    tracker = _docked()
    _feed(tracker, (100, {own: 4}), (100, {201: status}), (105, {setting: 2}))
    rows = _feed(tracker, (111, {own: 2}), (111, {201: 3}))
    assert [(getattr(row, field), row.from_setting) for row in rows] == [(4, False)]
    # The next run has it.
    _feed(tracker, (400, {201: status}))
    assert _mode_of(tracker, field) == (2, False)


@_RUN_MODES
@pytest.mark.parametrize("known", [True, False])
def test_a_late_answer_fills_what_the_run_did_not_tell(
    status: int, own: int, setting: int, field: str, known: bool
) -> None:
    tracker = _docked()
    if known:
        _feed(tracker, (50, {setting: 2}))
    _feed(tracker, (100, {201: status}))
    assert _mode_of(tracker, field) == ((2, True) if known else (None, False))
    _feed(tracker, (200, {own: 4}))
    assert _mode_of(tracker, field) == (4, False)
    # Only once: what comes after it is not of this run.
    _feed(tracker, (250, {own: 3}))
    assert _mode_of(tracker, field) == (4, False)


@_RUN_MODES
def test_the_mode_of_a_run_is_not_remembered_over_a_gap(
    status: int, own: int, setting: int, field: str
) -> None:
    tracker = _docked()
    _feed(tracker, (50, {own: 4, setting: 2}))
    tracker.gap()
    _feed(tracker, (100, {201: status}))
    assert _mode_of(tracker, field) == (2, True)
    # One received since the gap is, also when the start was not seen.
    tracker.gap()
    _feed(tracker, (200, {own: 3}), (200, {201: status}))
    assert _mode_of(tracker, field) == (3, False)


def test_the_value_of_the_run_replaces_the_setting() -> None:
    """And a setting changed later is for the next run."""
    tracker = _docked()
    _feed(tracker, (50, {242: 3, 225: 22}), (100, {201: 4}), (110, {271: 4}))
    _feed(tracker, (120, {242: 2}))
    assert tracker.open is not None
    assert (tracker.open.temperature, tracker.open.from_setting) == (4, False)
    _feed(tracker, (200, {201: 9}), (210, {272: 5}), (220, {225: 13}))
    assert (tracker.open.drying, tracker.open.from_setting) == (5, False)


def test_a_mode_from_before_a_gap_is_no_change() -> None:
    """The first one received after it only tells what the clean has."""
    tracker = _docked()
    _feed(tracker, (50, {205: 1, 206: 2, 207: 2}))
    tracker.gap()
    _feed(tracker, (90, {201: 3}), (100, {201: 1}))
    _feed(tracker, (111, {205: 2, 206: 4}))
    assert tracker.open == _clean(100, 111, 11, end=None, mode=2, suction=4)
    # The next one is a change.
    _feed(tracker, (120, {206: 3}))
    assert tracker.open == _clean(
        100, 120, 20, end=None, mode=2, suction=3, changed=True
    )


def test_a_mode_from_before_a_gap_in_the_clean_is_no_change() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 1, 205: 1}))
    tracker.gap()
    _feed(tracker, (200, {201: 1}), (211, {205: 2}))
    assert tracker.open is not None
    assert (tracker.open.mode, tracker.open.changed) == (2, False)


@pytest.mark.parametrize(
    ("change", "after"),
    [
        ({205: 2}, {"mode": 2, "water": None}),
        ({206: 4}, {"suction": 4}),
        ({207: 3}, {"water": 3}),
    ],
)
def test_the_first_mode_change_of_a_clean_counts(
    change: dict[int, int], after: dict[str, int | None]
) -> None:
    """The vacuum tells its settings in a message of their own, before the start."""
    tracker = _docked()
    _feed(tracker, (100, {205: 1, 206: 2, 207: 2}), (100, {201: 1}))
    started = _clean(100, 100, 0, end=None, mode=1, suction=2, water=2)
    assert tracker.open == started
    _feed(tracker, (120, change))
    assert tracker.open == replace(
        started,
        last=T0 + 120,
        seconds=20,
        changed=True,
        **after,  # type: ignore[arg-type]  # any field, by its name
    )


def test_a_mode_that_comes_with_the_start_is_no_change() -> None:
    """Also when another one was received before: the clean began in this one."""
    tracker = _docked()
    _feed(tracker, (50, {205: 1, 206: 2}), (100, {201: 1, 205: 2, 206: 4}))
    assert tracker.open == _clean(100, 100, 0, end=None, mode=2, suction=4)
    _feed(tracker, (111, {205: 1}))
    assert tracker.open is not None
    assert tracker.open.changed


@pytest.mark.parametrize("seconds", [100, 110])
def test_what_comes_right_after_the_start_is_the_mode_of_the_clean(
    seconds: int,
) -> None:
    """The vacuum may tell the status first, then the mode it began in."""
    tracker = _docked()
    _feed(tracker, (50, {205: 1, 206: 2, 207: 2}), (100, {201: 1}))
    _feed(tracker, (seconds, {205: 1, 206: 4}), (seconds, {207: 3}))
    ran = seconds - 100
    row = _clean(100, seconds, ran, end=None, mode=1, suction=4, water=3)
    assert tracker.open == row
    _feed(tracker, (seconds, {205: 6}))
    assert tracker.open == replace(row, mode=6, water=None)
    # Later it is a change.
    _feed(tracker, (111, {205: 1}))
    assert tracker.open == replace(row, last=T0 + 111, seconds=11, changed=True)


def _ends_a_clean(status: int) -> None:
    rows = _feed(_docked(), (100, {201: 1}), (200, {201: status}))
    assert _closed(rows) == [_clean(100, 200, 100)]
    # Also after a pause, at the last exit.
    rows = _feed(_docked(), (100, {201: 1}), (150, {201: 2}), (200, {201: status}))
    assert _closed(rows) == [_clean(100, 150, 50, over=T0 + 200)]


def test_handheld_ends_a_clean() -> None:
    _ends_a_clean(14)


@pytest.mark.parametrize("status", [0, 12, 15, 99])
def test_unknown_state_ends_a_clean(status: int) -> None:
    """Also the scheduled and the combo state."""
    _ends_a_clean(status)


def test_a_paused_self_clean_stays_one_row() -> None:
    tracker = _docked()
    rows = _feed(tracker, (100, {201: 4}), (200, {201: 13}), (5000, {209: 90}))
    paused = _dock_run(
        SessionKind.SELF_CLEAN,
        100,
        5000,
        seconds=100,
        paused=True,
        battery_end=90,
    )
    assert tracker.open == replace(paused, end=None)
    rows += _feed(tracker, (5100, {201: 5}), (5150, {201: 3}))
    assert _closed(rows) == [
        _dock_run(
            SessionKind.SELF_CLEAN,
            100,
            5150,
            seconds=150,
            battery_end=90,
        )
    ]


def test_settings_changed_in_a_self_clean_are_for_the_next_one() -> None:
    tracker = _docked()
    _feed(tracker, (50, {242: 3, 223: 1}), (100, {201: 4}))
    rows = _feed(tracker, (150, {242: 4, 223: 2}), (200, {201: 3}))
    assert rows == [
        _dock_run(
            SessionKind.SELF_CLEAN,
            100,
            200,
            temperature=3,
            intensity=1,
            from_setting=True,
        )
    ]
    (row,) = _feed(tracker, (300, {201: 4}))
    assert (row.temperature, row.intensity) == (4, 2)


def test_a_setting_changed_in_a_drying_is_for_the_next_one() -> None:
    tracker = _docked()
    _feed(tracker, (50, {225: 22}), (100, {201: 10}), (150, {225: 5}))
    assert _mode_of(tracker, "drying") == (22, True)
    (_, row) = _feed(tracker, (200, {201: 3}), (300, {201: 10}))
    assert row.drying == 5


def test_settings_right_after_the_start_are_those_of_the_run() -> None:
    tracker = _docked()
    _feed(tracker, (50, {242: 3, 223: 1, 225: 22}), (100, {201: 4}))
    _feed(tracker, (110, {242: 4, 223: 2}))
    assert tracker.open is not None
    assert (tracker.open.temperature, tracker.open.intensity) == (4, 2)
    _feed(tracker, (200, {201: 10}), (210, {225: 5}))
    assert _mode_of(tracker, "drying") == (5, True)


def test_a_late_answer_fills_the_settings_that_a_run_lacks() -> None:
    """It comes in several messages, each with a part of them."""
    tracker = _docked()
    _feed(tracker, (100, {201: 4}), (150, {223: 1}))
    assert tracker.open is not None
    assert (tracker.open.temperature, tracker.open.intensity) == (None, 1)
    _feed(tracker, (151, {239: 1, 242: 3}))
    assert (tracker.open.temperature, tracker.open.intensity) == (3, 3)
    # Now all are known, and what comes next was changed.
    _feed(tracker, (160, {223: 2, 239: 0, 242: 4}))
    assert (tracker.open.temperature, tracker.open.intensity) == (3, 3)
    _feed(tracker, (200, {201: 10}), (250, {225: 22}), (260, {225: 5}))
    assert _mode_of(tracker, "drying") == (22, True)


def test_a_start_alone_resumes_a_paused_self_clean() -> None:
    """The vacuum may tell it without a status."""
    tracker = _docked()
    rows = _feed(
        tracker,
        (100, {200: 1, 201: 4}),
        (200, {200: 2}),
        (201, {200: 2, 201: 13}),
        (260, {200: 2}),
    )
    assert tracker.phase is Phase.SELF_CLEAN_PAUSED
    rows += _feed(tracker, (300, {200: 1}))
    assert tracker.phase is Phase.SELF_CLEANING
    assert tracker.open is not None
    assert not tracker.open.paused
    rows += _feed(tracker, (330, {200: 1, 201: 4}), (400, {200: 1, 201: 10}))
    self_cleans = [row for row in rows if row.kind is SessionKind.SELF_CLEAN]
    assert _closed(self_cleans) == [
        _dock_run(SessionKind.SELF_CLEAN, 100, 400, seconds=201)
    ]
    # As it opened, and as it ended.
    assert len(self_cleans) == 2


def test_a_start_alone_after_a_pause_first_seen_opens_a_self_clean() -> None:
    tracker = SessionTracker()
    (row,) = _feed(tracker, (100, {201: 13}), (200, {200: 1}))
    assert (row.kind, row.start) == (SessionKind.SELF_CLEAN, T0 + 200)
    assert row.start_unknown


@pytest.mark.parametrize("status", [0, 1, 2, 3, 4, 9, 12, 14, 15])
def test_a_start_alone_means_nothing_else(status: int) -> None:
    """Only in the pause of a self-clean does it tell of a phase."""
    tracker = _docked()
    _feed(tracker, (100, {201: status}))
    phase, open_ = tracker.phase, tracker.open
    assert _feed(tracker, (100, {200: 1})) == []
    assert (tracker.phase, tracker.open) == (phase, open_)


def test_a_start_alone_after_a_gap_means_nothing() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 4}), (200, {201: 13}))
    stored = tracker.open
    tracker.gap()
    assert tracker.phase is None
    assert _feed(tracker, (300, {200: 1})) == []
    assert (tracker.phase, tracker.open) == (None, None)
    # Nor before the owner of a session from disk told of the gap.
    tracker = SessionTracker(open_=stored)
    assert _feed(tracker, (300, {200: 1})) == []
    assert (tracker.phase, tracker.open) == (None, stored)


@pytest.mark.parametrize("start", [0, 2])
def test_no_other_start_resumes_a_self_clean(start: int) -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 4}), (200, {201: 13}), (300, {200: start}))
    assert tracker.phase is Phase.SELF_CLEAN_PAUSED


def test_the_status_wins_over_the_start() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 4}), (200, {201: 13}), (300, {200: 1, 201: 13}))
    assert tracker.phase is Phase.SELF_CLEAN_PAUSED
    assert tracker.open is not None
    assert (tracker.open.paused, tracker.open.seconds) == (True, 100)


def test_a_use_as_the_vacuum_tells_it() -> None:
    """A clean with a pause, the self-clean and a drying to its end."""
    settings = {205: 1, 206: 2, 207: 3}
    rows = _feed(
        _docked(),
        # Taken off the dock, then the settings right before the start.
        (30, {200: 0, 201: 2}),
        (40, settings),
        (40, {200: 1, 201: 1}),
        (100, {209: 90}),
        (200, {200: 0, 201: 2}),
        (300, {200: 1, 201: 1, **settings}),
        (380, {200: 0, 201: 2}),
        (400, {271: 2}),
        (400, {200: 1, 201: 4}),
        (520, {200: 1, 201: 10, 247: 0}),
        (521, {272: 13}),
        (521, {200: 1, 201: 10}),
        (650, {209: 80, 247: 50}),
        (810, {247: 100}),
        # The settings once more, and only then the end.
        (820, {**settings, 247: 100}),
        (820, {200: 0, 201: 3}),
    )
    assert _closed(rows) == [
        _clean(
            40,
            380,
            240,
            battery_end=90,
            mode=1,
            suction=2,
            water=3,
            lifted=T0 + 30,
            pauses=_pauses((200, 300)),
            over=T0 + 400,
        ),
        _dock_run(
            SessionKind.SELF_CLEAN,
            400,
            520,
            battery_start=90,
            battery_end=90,
            temperature=2,
            gap_before=False,
        ),
        _dock_run(
            SessionKind.DRYING,
            520,
            820,
            battery_start=90,
            battery_end=80,
            drying=13,
            percent=WET_DRY_DRIED_PERCENT,
            gap_before=False,
        ),
    ]


def test_a_stopped_self_clean_has_no_drying() -> None:
    """The vacuum goes from it straight to docked."""
    tracker = _docked()
    rows = _feed(tracker, (100, {200: 1, 201: 4}), (150, {200: 0, 201: 3, 205: 2}))
    assert rows[1:] == [_dock_run(SessionKind.SELF_CLEAN, 100, 150)]
    assert (tracker.open, tracker.phase) == (None, Phase.DOCKED)


def test_a_stopped_drying_keeps_its_last_percent() -> None:
    rows = _feed(
        _docked(),
        (50, {247: 100}),
        (100, {200: 1, 201: 10, 247: 0}),
        (170, {247: 4}),
        (180, {200: 0, 201: 3, 205: 2}),
    )
    (row,) = _closed(rows)
    assert row.percent == 4
    assert row.percent < WET_DRY_DRIED_PERCENT


@pytest.mark.parametrize(
    ("steps", "percent"),
    [
        # Never told, or that it tells the time instead.
        ([(100, {201: 10, 247: 0}), (200, {247: 42})], None),
        ([(50, {235: 0}), (100, {201: 10}), (200, {247: 100})], None),
        # Told later: what came before counts from then on, also at the very end.
        ([(100, {201: 10}), (200, {247: 42}), (205, {209: 90}), (210, {235: 2})], 42),
        ([(100, {201: 10}), (200, {235: 2, 247: 42})], 42),
        ([(100, {201: 10}), (200, {235: 2}), (210, {247: 42})], 42),
        ([(100, {201: 10}), (200, {247: 42}), (300, {235: 2, 201: 3})], 42),
        ([(100, {201: 10}), (200, {247: 42}), (300, {235: 2, 201: 1})], 42),
        # Known since before a gap.
        ([(50, {235: 2}), None, (100, {201: 10}), (200, {247: 42})], 42),
        # Another run told it.
        (
            [
                (50, {201: 10, 247: 90}),
                (100, {201: 3}),
                (200, {201: 10}),
                (210, {235: 2}),
            ],
            None,
        ),
    ],
)
def test_a_percent_counts_only_where_the_vacuum_says_that_it_tells_one(
    steps: list[Step | None], percent: int | None
) -> None:
    tracker = SessionTracker()
    rows: list[Session] = []
    for step in steps:
        rows += tracker.gap() if step is None else _feed(tracker, step)
    rows += _feed(tracker, (400, {201: 3}))
    drying = [row for row in _closed(rows) if row.kind is SessionKind.DRYING][-1]
    assert drying.percent == percent


def test_a_drying_that_is_over_gets_no_percent_later() -> None:
    tracker = SessionTracker()
    _feed(tracker, (100, {201: 10, 247: 0}), (200, {247: 100}))
    [row] = _feed(tracker, (300, {201: 3}))
    assert row.percent is None
    assert _feed(tracker, (310, {235: 2})) == []


def test_percent_of_the_run_before_is_not_taken() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 9}), (200, {247: 42}))
    (before,) = tracker.gap()
    assert before.percent == 42
    (row,) = _feed(tracker, (300, {201: 9}))
    assert row.percent is None


def test_mode_known_from_before_the_clean() -> None:
    """The settings are remembered, also over a gap."""
    tracker = _docked()
    _feed(tracker, (50, {205: 1, 206: 3, 207: 2}))
    tracker.gap()
    rows = _feed(tracker, (90, {201: 3}), (100, {201: 1}))
    assert rows == [_clean(100, 100, 0, end=None, mode=1, suction=3, water=2)]


def test_sponge_takes_its_own_suction_and_no_water() -> None:
    rows = _feed(
        _docked(),
        (50, {206: 3, 207: 2, 244: 4}),
        (100, {201: 1, 205: 3}),
        # Those of another mode change nothing.
        (110, {206: 2, 207: 4}),
        (120, {206: 4, 207: 3}),
        (200, {201: 3}),
    )
    assert _closed(rows) == [_clean(100, 200, 100, mode=3, suction=4)]


@pytest.mark.parametrize(
    ("change", "after"),
    [
        ({205: 3, 244: 2}, {"mode": 3, "suction": 2, "water": None}),
        ({206: 4}, {"suction": 4}),
        ({207: 4}, {"water": 4}),
    ],
)
def test_a_mode_changed_meanwhile(
    change: dict[int, int], after: dict[str, int | None]
) -> None:
    started = _clean(100, 200, 100, mode=1, suction=3, water=2)
    rows = _feed(
        _docked(),
        (100, {201: 1, 205: 1, 206: 3, 207: 2}),
        (150, change),
        (160, {209: 50}),
        (200, {201: 3}),
    )
    assert _closed(rows) == [
        replace(started, changed=True, battery_end=50, **after)  # type: ignore[arg-type]  # any field, by its name
    ]


def test_the_clock_jumps() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 1}))
    _feed(tracker, (150, {209: 50}), wall=T0 + 3600)
    assert tracker.open is not None
    assert (tracker.open.last, tracker.open.seconds) == (T0 + 3750, 50)
    (row,) = _feed(tracker, (200, {201: 3}), wall=T0 - 3600)
    assert (row.start, row.end, row.last) == (T0 + 100,) * 3
    assert row.seconds == 100


def test_the_clock_goes_back_in_a_pause() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 1}), (200, {201: 2}))
    assert _feed(tracker, (300, {201: 1}), wall=T0 - 3600) == []
    (row,) = tracker.gap()
    # The pause has no time, and nothing of the clean is before it.
    assert row == _clean(100, 200, 100, end_unknown=True, pauses=_pauses((200, 200)))


def test_the_clock_goes_back_after_a_pause() -> None:
    """The times stay in order, and the store takes the row."""
    tracker = _docked()
    _feed(tracker, (100, {201: 1}), (200, {201: 2}), (300, {201: 1}))
    _feed(tracker, (400, {201: 2}), (450, {201: 1}), wall=T0 - 3600)
    (row,) = _feed(tracker, (500, {201: 3}), wall=T0 - 3600)
    assert row == _clean(100, 300, 250, pauses=_pauses((200, 300), (300, 300)))


@pytest.mark.parametrize("status", [3, 10, 4, 13, 12])
def test_a_clean_has_the_time_at_which_it_was_lifted(status: int) -> None:
    """Off its dock, whatever it did there; told again it stays the first time."""
    tracker = _docked()
    _feed(tracker, (100, {201: status}), (150, {201: 2}), (170, {201: 2}))
    # Nothing to store until it cleans.
    assert tracker.open is None
    (row,) = _feed(tracker, (900, {201: 1}))
    first = status not in {4, 10}
    assert row == _clean(900, 900, 0, end=None, lifted=T0 + 150, gap_before=first)
    # The next one was not lifted: it cleaned at once.
    rows = _feed(tracker, (950, {201: 2}), (1000, {201: 3}), (1100, {201: 1}))
    assert [row.lifted for row in rows] == [T0 + 150, None]


@pytest.mark.parametrize("status", [14, 15, 99])
def test_off_the_dock_from_elsewhere_is_no_lift(status: int) -> None:
    tracker = _docked()
    (row,) = _feed(tracker, (100, {201: status}), (150, {201: 2}), (200, {201: 1}))
    assert row.lifted is None


@pytest.mark.parametrize("status", [3, 14, 99, 4])
def test_a_lift_is_forgotten_when_the_vacuum_does_anything_else(status: int) -> None:
    tracker = _docked()
    rows = _feed(
        tracker, (100, {201: 2}), (150, {201: status}), (200, {201: 1}), (300, {201: 3})
    )
    assert all(row.lifted is None for row in rows)
    # Lifted and put back alone is nothing to store.
    if status == 3:
        assert len(rows) == 2


def test_a_lift_before_a_gap_is_not_of_the_clean_after_it() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 2}))
    assert tracker.gap() == []
    (row,) = _feed(tracker, (150, {201: 2}), (200, {201: 1}))
    assert (row.lifted, row.start_unknown) == (None, False)


def test_a_lift_later_than_the_start_is_not_given() -> None:
    """The clock was set back in between."""
    tracker = _docked()
    _feed(tracker, (100, {201: 2}))
    (row,) = _feed(tracker, (200, {201: 1}), wall=T0 - 101)
    assert row.lifted is None
    # In the same second it is.
    _feed(tracker, (300, {201: 3}), (400, {201: 2}))
    (row,) = _feed(tracker, (400, {201: 1}))
    assert row.lifted == row.start == T0 + 400


def _asleep(*steps: Step) -> SessionTracker:
    """A tracker of a vacuum that fell asleep off its dock, after the steps."""
    tracker = _docked()
    _feed(tracker, *steps)
    assert tracker.sleep()
    assert tracker.phase is None
    return tracker


# The vacuum goes offline 300 s after it was last used.
_PAUSED: list[Step] = [(100, {201: 1}), (200, {201: 2})]


@pytest.mark.parametrize("wakes", [[], [(8000, {209: 50}), (8000, {201: 2})]])
def test_a_clean_goes_on_after_a_sleep_in_a_pause(wakes: list[Step]) -> None:
    tracker = _asleep(*_PAUSED)
    asleep = _clean(100, 200, 100, end=None, paused=True, pauses=_pauses((200, None)))
    assert tracker.open == asleep
    assert _feed(tracker, *wakes) == []
    assert _feed(tracker, (9000, {201: 1})) == []
    (row,) = _feed(tracker, (9050, {201: 3}))
    assert replace(row, battery_end=None) == _clean(
        100, 9050, 150, pauses=_pauses((200, 9000))
    )


@pytest.mark.parametrize(
    ("status", "opens"),
    [
        (3, None),
        (12, None),
        (99, None),
        (4, SessionKind.SELF_CLEAN),
        (10, SessionKind.DRYING),
    ],
)
def test_anything_else_after_a_sleep_ends_the_clean_at_its_last_exit(
    status: int, opens: SessionKind | None
) -> None:
    tracker = _asleep(*_PAUSED)
    clean, *others = _feed(tracker, (9000, {201: status, 209: 40}))
    assert clean == _clean(100, 200, 100, over=T0 + 9000)
    assert [(row.kind, row.start_unknown) for row in others] == (
        [] if opens is None else [(opens, True)]
    )


def test_two_sleeps_in_two_pauses_are_one_clean() -> None:
    tracker = _asleep(*_PAUSED)
    _feed(tracker, (9000, {201: 1}), (9100, {201: 2}))
    assert tracker.sleep()
    rows = _feed(tracker, (20000, {201: 1}), (20050, {201: 3}))
    assert rows == [_clean(100, 20050, 250, pauses=_pauses((200, 9000), (9100, 20000)))]


@pytest.mark.parametrize("status", [1, 4, 13, 10, 3, 12, 14, 99])
def test_only_off_its_dock_is_it_a_sleep(status: int) -> None:
    """Else it is a gap, which its owner tells."""
    tracker = _docked()
    _feed(tracker, (100, {201: status}))
    phase, open_ = tracker.phase, tracker.open
    assert not tracker.sleep()
    assert (tracker.phase, tracker.open) == (phase, open_)
    assert all(row.end_unknown for row in tracker.gap())


@pytest.mark.parametrize("status", [1, 3])
def test_offline_after_a_sleep_is_judged_anew(status: int) -> None:
    tracker = _asleep(*_PAUSED)
    _feed(tracker, (9000, {201: status}))
    assert not tracker.sleep()


@pytest.mark.parametrize("awake", [True, False])
def test_a_gap_after_a_sleep_ends_the_clean_at_its_last_exit(awake: bool) -> None:
    tracker = _asleep(*_PAUSED)
    if awake:
        _feed(tracker, (8000, {209: 50}))
    assert tracker.gap() == [_clean(100, 200, 100)]
    # And no sleep goes on from there.
    assert not tracker.sleep()


def test_a_sleep_before_a_status_goes_on_with_the_sleep() -> None:
    tracker = _asleep(*_PAUSED)
    _feed(tracker, (8000, {209: 50}))
    assert tracker.sleep()
    assert tracker.open is not None


@pytest.mark.parametrize("wakes", [[], [(8900, {201: 2})]])
def test_a_lift_is_kept_through_a_sleep_and_not_through_a_gap(
    wakes: list[Step],
) -> None:
    (row,) = _feed(_asleep((100, {201: 2})), *wakes, (9000, {201: 1}))
    assert row.lifted == T0 + 100
    lost = _asleep((100, {201: 2}))
    assert lost.gap() == []
    (row,) = _feed(lost, *wakes, (9000, {201: 1}))
    assert row.lifted is None


_USED: list[Step] = [(100, {201: 1, 205: 1, 206: 2, 207: 2}), (200, {201: 2})]


@pytest.mark.parametrize("when", ["before", "with", "after"])
def test_a_setting_first_told_after_a_sleep_is_no_change(when: str) -> None:
    tracker = _asleep(*_USED)
    told: Mapping[int, int] = {205: 2, 206: 4}
    steps: dict[str, list[Step]] = {
        "before": [(9000, told), (9000, {201: 1})],
        "with": [(9000, {201: 1, **told})],
        "after": [(9000, {201: 1}), (9020, told)],
    }
    _feed(tracker, *steps[when])
    assert tracker.open is not None
    assert (tracker.open.mode, tracker.open.changed) == (2, False)
    # The next one is.
    _feed(tracker, (9030, {205: 4}))
    assert tracker.open.changed


@pytest.mark.parametrize("before_the_sleep", [True, False])
def test_a_change_seen_in_the_pause_of_a_sleep_counts(before_the_sleep: bool) -> None:
    """One before the sleep, or the second of two after it."""
    if before_the_sleep:
        tracker = _asleep(*_USED, (210, {206: 4}))
    else:
        tracker = _asleep(*_USED)
        _feed(tracker, (8000, {206: 3}), (8010, {206: 4}))
    _feed(tracker, (9000, {201: 1}))
    assert tracker.open is not None
    assert (tracker.open.suction, tracker.open.changed) == (4, True)


def test_what_a_sleep_makes_old_is_only_of_its_pause() -> None:
    """In the next pause a setting is compared with the row again."""
    tracker = _asleep(*_USED)
    _feed(tracker, (9000, {201: 1}), (9100, {201: 2}), (9110, {206: 4}))
    _feed(tracker, (9120, {201: 1}))
    assert tracker.open is not None
    assert tracker.open.changed


def test_a_sleep_before_the_clean_makes_nothing_old_in_its_pause() -> None:
    tracker = _asleep((100, {201: 2}))
    _feed(tracker, (9000, {201: 1, 205: 1, 206: 2}), (9100, {201: 2}))
    _feed(tracker, (9110, {206: 4}), (9120, {201: 1}))
    assert tracker.open is not None
    assert tracker.open.changed


def test_a_second_sleep_in_the_pause_keeps_what_came_after_the_first() -> None:
    tracker = _asleep(*_USED)
    _feed(tracker, (8000, {201: 2, 206: 4}))
    assert tracker.sleep()
    _feed(tracker, (9000, {201: 1}))
    assert tracker.open is not None
    assert (tracker.open.suction, tracker.open.changed) == (4, False)


def test_the_battery_after_a_sleep() -> None:
    """The last known one stays with the clean, but tells no start of the next run."""
    steps: list[Step] = [(100, {201: 1, 209: 90}), (200, {201: 2, 209: 80})]
    tracker = _asleep(*steps)
    _feed(tracker, (9000, {201: 1}))
    assert tracker.open is not None
    assert tracker.open.battery_end == 80
    _feed(tracker, (9010, {201: 2}))
    assert tracker.open.battery_end == 80
    _, self_clean = _feed(_asleep(*steps), (9000, {201: 4}))
    assert self_clean.battery_start is None


def test_the_clock_goes_back_in_a_sleep() -> None:
    tracker = _asleep(
        (100, {201: 1}), (200, {201: 2}), (300, {201: 1}), (400, {201: 2})
    )
    _feed(tracker, (9000, {201: 1}), (9050, {201: 2}), wall=T0 - 20000)
    (row,) = _feed(tracker, (9060, {201: 3}), wall=T0 - 20000)
    assert row == _clean(
        100, 400, 250, pauses=_pauses((200, 300), (400, 400)), over=T0 + 400
    )


def test_a_tick_that_goes_back_takes_no_time_away() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 1}), (200, {209: 50}), (90, {209: 49}))
    assert tracker.open is not None
    assert tracker.open.seconds == 100


def test_battery_alone_changes_nothing() -> None:
    tracker = _docked()
    assert _feed(tracker, (100, {209: 90})) == []
    assert tracker.open is None
    _feed(tracker, (200, {201: 1}))
    assert _feed(tracker, (300, {209: 80})) == []
    assert tracker.open == _clean(
        200, 300, 100, end=None, battery_start=90, battery_end=80
    )


def test_the_first_error_of_the_session_stays() -> None:
    rows = _feed(
        _docked(),
        (50, {216: 9}),
        (100, {201: 1, 216: 0}),
        (110, {216: 5}),
        (120, {216: 0}),
        (130, {216: 7}),
        (200, {201: 4, 216: 8}),
    )
    assert [(row.kind, row.error) for row in rows] == [
        (SessionKind.CLEAN, None),
        (SessionKind.CLEAN, 5),
        (SessionKind.SELF_CLEAN, 8),
    ]


_STARTED: Step = (100, {201: 1, 205: 1, 206: 1, 207: 1})
_AUTO = _clean(100, 400, 300, mode=1, suction=1, water=1)


@pytest.mark.parametrize(
    "pause",
    [
        [(400, {201: 2}), (460, {205: 2}), (470, {206: 4}), (480, {207: 3})],
        [(400, {201: 2, 205: 2, 206: 4})],
    ],
)
def test_a_mode_chosen_after_the_clean_is_not_its_own(pause: list[Step]) -> None:
    docked = _docked()
    rows = _feed(docked, _STARTED, *pause, (520, {201: 3}))
    assert _closed(rows) == [replace(_AUTO, over=T0 + 520)]
    # It is that of the next clean, and no change there.
    (row,) = _feed(docked, (600, {201: 1}))
    assert (row.mode, row.suction, row.changed) == (2, 4, False)

    waited = _docked()
    _feed(waited, _STARTED, *pause)
    assert waited.gap() == [_AUTO]

    # When the clean goes on, it does so in that mode.
    again = _docked()
    _feed(again, _STARTED, *pause, (5200, {201: 1}))
    assert again.open == _clean(
        100,
        5200,
        300,
        end=None,
        mode=2,
        suction=4,
        changed=True,
        pauses=_pauses((400, 5200)),
    )


def test_a_mode_chosen_and_taken_back_in_a_pause_is_no_change() -> None:
    tracker = _docked()
    _feed(tracker, _STARTED, (400, {201: 2}), (410, {205: 2}))
    _feed(tracker, (420, {205: 1}), (430, {201: 1}))
    assert tracker.open == replace(
        _AUTO, end=None, last=T0 + 430, pauses=_pauses((400, 430))
    )


def test_a_remembered_mode_changed_in_a_pause_is_a_change() -> None:
    """Also when it was remembered from before a gap."""
    tracker = _docked()
    _feed(tracker, (50, {205: 1, 206: 3, 207: 2}))
    tracker.gap()
    _feed(tracker, (90, {201: 3}), (100, {201: 1}), (200, {201: 2}))
    _feed(tracker, (210, {207: 4}), (220, {201: 1}))
    assert tracker.open is not None
    assert (tracker.open.water, tracker.open.changed) == (4, True)


def test_a_pause_fills_what_the_clean_lacks() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 1}), (200, {201: 2}), (210, {205: 1}))
    _feed(tracker, (220, {206: 3}), (230, {207: 2}))
    # Then others, which are not of this clean.
    _feed(tracker, (240, {206: 4}), (250, {205: 3, 244: 2}))
    assert _closed(_feed(tracker, (300, {201: 3}))) == [
        _clean(100, 200, 100, mode=1, suction=3, water=2, over=T0 + 300)
    ]


def test_the_suction_of_another_mode_does_not_fill_a_pause() -> None:
    rows = _feed(
        _docked(),
        (100, {201: 1, 205: 1}),
        (200, {201: 2}),
        (210, {205: 2, 206: 4, 207: 3}),
        (300, {201: 3}),
    )
    assert _closed(rows) == [_clean(100, 200, 100, mode=1, over=T0 + 300)]


def test_an_error_in_a_pause_is_recorded() -> None:
    rows = _feed(
        _docked(), (100, {201: 1}), (200, {201: 2}), (210, {216: 5}), (300, {201: 3})
    )
    assert _closed(rows) == [_clean(100, 200, 100, error=5, over=T0 + 300)]


@pytest.mark.parametrize("pause", [[], [(150, {201: 2}), (160, {205: 4})]])
def test_a_mode_received_in_the_clean_before_counts(pause: list[Step]) -> None:
    """The next clean begins in it, so another one after its start is a change."""
    rows = _feed(
        _docked(),
        (100, {201: 1, 205: 1}),
        *pause,
        (200, {201: 3}),
        (300, {201: 1}),
        (311, {205: 2}),
        (400, {201: 3}),
    )
    end = 150 if pause else 200
    assert _closed(rows) == [
        _clean(100, end, end - 100, mode=1, over=T0 + 200 if pause else None),
        _clean(300, 400, 100, mode=2, changed=True, gap_before=False),
    ]


def test_a_change_is_seen_after_another_setting() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 1, 205: 1}), (110, {206: 3}), (120, {205: 3}))
    assert tracker.open is not None
    assert tracker.open.changed


def test_what_comes_with_the_next_work_is_not_of_the_clean() -> None:
    clean, *_ = _closed(
        _feed(_docked(), (100, {201: 1, 209: 80}), (200, {201: 4, 216: 8, 209: 60}))
    )
    assert clean == _clean(100, 200, 100, battery_start=80, battery_end=80)


def test_without_a_mode_there_is_no_suction_and_no_change() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 1, 206: 1}), (110, {206: 2}))
    assert tracker.open == _clean(100, 110, 10, end=None)
    _feed(tracker, (120, {205: 3, 244: 1}))
    assert tracker.open == _clean(100, 120, 20, end=None, mode=3, suction=1)


def test_sessions_of_a_kind_never_start_together() -> None:
    """Three dryings in one second, and a fourth in the next."""
    tracker = _docked()
    rows: list[Session] = []
    for tick, wall, status in (
        (100.0, 100, 10),
        (100.1, 100, 12),
        (100.2, 100, 9),
        (100.3, 100, 12),
        (100.4, 100, 9),
        (100.6, 101, 12),
        (100.7, 101, 9),
        (160.7, 161, 3),
    ):
        rows += tracker.message({WetDryDp.STATUS: status}, T0 + wall, tick)
    ended = _closed(rows)
    assert [row.start - T0 for row in ended] == [100, 101, 102, 103]
    assert len({row.key for row in ended}) == 4
    assert all(row.end is not None and row.end >= row.start for row in ended)
    assert [row.seconds for row in ended] == [0, 0, 0, 60]
    # One of another kind may, and later the wall clock counts again.
    assert _feed(tracker, (161, {201: 4}))[0].start == T0 + 161
    assert _feed(tracker, (170, {201: 9}))[-1].start == T0 + 170


def test_a_session_after_one_from_disk_has_its_own_start() -> None:
    stored = _clean(100, 100, 0, end=None)
    tracker = SessionTracker(open_=stored)
    tracker.gap()
    (row,) = _feed(tracker, (100, {201: 1}))
    assert row.start == T0 + 101


def test_a_pause_does_not_fill_in_the_water_of_another_mode() -> None:
    """Only Auto has a water level to choose."""
    rows = _feed(
        _docked(),
        (50, {205: 2, 206: 3, 207: 2}),
        (100, {201: 1}),
        (200, {201: 2}),
        (300, {201: 3}),
    )
    assert _closed(rows) == [_clean(100, 200, 100, mode=2, suction=3, over=T0 + 300)]


def test_the_message_that_goes_on_wins_over_the_pause() -> None:
    tracker = _docked()
    _feed(tracker, _STARTED, (400, {201: 2}), (410, {205: 2}))
    _feed(tracker, (420, {201: 1, 205: 1}))
    assert tracker.open == replace(
        _AUTO, end=None, last=T0 + 420, pauses=_pauses((400, 420))
    )


def test_a_gap_right_after_a_moved_start_keeps_the_end_behind_it() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 10}), (100, {201: 12}), (100, {201: 9}))
    (row,) = tracker.gap()
    assert (row.start, row.end, row.last) == (T0 + 101,) * 3


def test_a_start_after_the_clock_was_set_back_is_not_moved() -> None:
    tracker = _docked()
    _feed(tracker, (100, {201: 1}), (200, {201: 3}))
    (row,) = _feed(tracker, (300, {201: 1}), wall=T0 - 3600)
    assert row.start == T0 - 3300


def test_a_clock_set_back_to_an_earlier_start_gives_another_key() -> None:
    """Else the third clean would take the place of the first in the store."""
    tracker = _docked()
    rows = _feed(
        tracker, (100, {201: 1}), (150, {201: 3}), (200, {201: 1}), (250, {201: 3})
    )
    rows += _feed(tracker, (300, {201: 1}), (350, {201: 3}), wall=T0 - 200)
    assert [row.start - T0 for row in _closed(rows)] == [100, 200, 101]


def test_no_start_of_a_stored_session_is_given_again() -> None:
    """After a restart with the clock set back it would replace the stored one."""
    starts = [(SessionKind.CLEAN, T0 + 100), (SessionKind.CLEAN, T0 + 101)]
    tracker = SessionTracker(starts=starts)
    (row,) = _feed(tracker, (100, {201: 1}))
    assert row.start == T0 + 102
    # One of another kind may.
    assert _feed(tracker, (100, {201: 9}))[-1].start == T0 + 100


def _marks(rows: list[Session]) -> list[bool | None]:
    """Whether something may have been missed before each session that ended."""
    return [row.gap_before for row in _closed(rows)]


def test_a_gap_is_marked_on_the_session_after_it() -> None:
    tracker = SessionTracker()
    clean, dock = {201: 1}, {201: 3}
    rows = _feed(tracker, (0, dock), (100, clean), (200, dock), (300, clean))
    # The open one has it too, from its first row on.
    assert [row.gap_before for row in rows] == [True, True, False]
    rows = _feed(tracker, (400, dock))
    assert tracker.gap() == []
    rows += _feed(tracker, (500, dock), (600, clean), (700, dock))
    rows += _feed(tracker, (800, clean), (900, dock))
    assert _marks(rows) == [False, True, False]


def test_a_sleep_is_no_gap_before_the_next_session() -> None:
    tracker = _docked()
    rows = _feed(tracker, (100, {201: 1}), (200, {201: 2}))
    assert tracker.sleep()
    rows += _feed(tracker, (9000, {201: 3}), (9100, {201: 1}), (9200, {201: 3}))
    assert _marks(rows) == [True, False]


def test_a_gap_in_a_session_is_marked_on_the_next_one() -> None:
    tracker = _docked()
    rows = _feed(tracker, (100, {201: 1}), (200, {201: 3}), (300, {201: 4}))
    rows += tracker.gap()
    rows += _feed(tracker, (400, {201: 4}), (500, {201: 3}), (600, {201: 10}))
    rows += _feed(tracker, (700, {201: 3}))
    assert _marks(rows) == [True, False, True, False]


def test_a_session_after_one_from_disk_has_a_gap_before_it() -> None:
    tracker = SessionTracker(open_=_clean(0, 0, 0, end=None))
    tracker.gap()
    rows = _feed(tracker, (100, {201: 3}), (200, {201: 1}), (300, {201: 3}))
    assert _marks(rows) == [True]


@pytest.mark.parametrize(
    ("steps", "stopped"),
    [
        pytest.param([(0, {213: 1}), (100, {201: 4}), (200, {201: 10})], False),
        pytest.param([(0, {213: 1}), (100, {201: 4}), (200, {201: 3})], True),
        pytest.param([(100, {201: 4}), (150, {213: 1}), (200, {201: 3})], True),
        pytest.param([(0, {213: 0}), (100, {201: 4}), (200, {201: 3})], False),
        pytest.param([(100, {201: 4}), (200, {201: 3})], False, id="never told"),
        # Whether it was turned on before the end is not known.
        pytest.param([(100, {201: 4}), (200, {201: 3, 213: 1})], False, id="with 3"),
        pytest.param(
            [(0, {213: 1}), (100, {201: 4}), (200, {201: 3, 213: 0})],
            False,
            id="turned off",
        ),
        pytest.param([(0, {213: 1}), (100, {201: 4}), (200, {201: 2})], False),
        pytest.param([(0, {213: 1}), (100, {201: 4}), (200, {201: 99})], False),
        pytest.param(
            [(0, {213: 1}), (100, {201: 4}), (150, {201: 13}), (200, {201: 3})], True
        ),
    ],
)
def test_a_self_clean_without_the_drying_that_was_to_follow_was_stopped(
    steps: list[Step], stopped: bool
) -> None:
    tracker = SessionTracker(auto_dry=True)
    rows = _feed(tracker, (0, {201: 3}), *steps)
    assert _closed(rows)[0].kind is SessionKind.SELF_CLEAN
    assert _closed(rows)[0].stopped is stopped


def test_the_drying_after_a_self_clean_is_forgotten_at_a_gap() -> None:
    """It may have been turned off meanwhile; asleep, nobody can."""
    tracker = SessionTracker(auto_dry=True)
    _feed(tracker, (0, {201: 3, 213: 1}))
    tracker.gap()
    rows = _feed(tracker, (100, {201: 3}), (200, {201: 4}), (300, {201: 3}))
    assert _closed(rows)[0].stopped is False
    _feed(tracker, (400, {201: 2, 213: 1}))
    assert tracker.sleep()
    rows = _feed(tracker, (500, {201: 3}), (600, {201: 4}), (700, {201: 3}))
    assert _closed(rows)[0].stopped is True


def test_a_self_clean_cut_off_by_a_gap_is_not_told_as_stopped() -> None:
    tracker = SessionTracker(auto_dry=True)
    _feed(tracker, (0, {201: 3, 213: 1}), (100, {201: 4}))
    (row,) = tracker.gap()
    assert (row.end_unknown, row.stopped) == (True, False)


def test_only_a_self_clean_and_only_of_a_model_that_dries_is_stopped() -> None:
    steps: list[Step] = [(0, {201: 3, 213: 1}), (100, {201: 4}), (200, {201: 3})]
    # Every model is asked for 213, so a value alone proves nothing.
    assert _closed(_feed(SessionTracker(), *steps))[0].stopped is False
    others: list[Step] = [
        (100, {201: 1}),
        (200, {201: 3}),
        (300, {201: 10}),
        (400, {201: 3}),
    ]
    rows = _feed(SessionTracker(auto_dry=True), steps[0], *others)
    assert [row.stopped for row in _closed(rows)] == [False, False]


def test_a_pause_of_a_self_clean_that_was_not_seen_is_a_gap() -> None:
    """The message that it had begun was lost, so its row is missing."""
    rows = _feed(
        _docked(),
        (100, {201: 1}),
        (200, {201: 3}),
        (300, {201: 13}),
        (400, {201: 3}),
        (500, {201: 1}),
        (600, {201: 3}),
        (700, {201: 4}),
        (750, {201: 13}),
        (800, {201: 3}),
        (900, {201: 1}),
        (950, {201: 3}),
    )
    # The pause of the self-clean that was seen is none.
    assert [row.gap_before for row in _closed(rows)] == [True, True, False, False]
