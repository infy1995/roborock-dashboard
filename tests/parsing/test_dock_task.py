"""Which job the dock does, from the robot's state and ``wash_status``."""

from __future__ import annotations

import pytest

from custom_components.roborock_dashboard.parsing.dock_task import (
    DockActionRefusal,
    DockTask,
    action_refusal,
    dock_task,
    has_wash_step,
)

WASHING = 23
WASHING_2 = 25
CHARGING = 8


@pytest.mark.parametrize(
    ("state", "wash_status", "expected"),
    [
        (WASHING, 1538, "clean_tray"),
        (WASHING, 2306, "drain_tank"),
        (WASHING_2, 1538, "clean_tray"),
        (WASHING_2, 2306, "drain_tank"),
        # A wash of the mop.
        (WASHING, 2562, None),
        # The number a finished job leaves.
        (WASHING, 1536, None),
        (WASHING, 2304, None),
        (WASHING, 0, None),
        (CHARGING, 1538, None),
        (CHARGING, 2306, None),
        (WASHING, None, None),
        (None, 1538, None),
        (None, None, None),
    ],
)
def test_the_task_is_read_from_the_state_and_the_wash_status(
    state: int | None, wash_status: int | None, expected: DockTask | None
) -> None:
    assert dock_task(state, wash_status) == expected


@pytest.mark.parametrize(
    ("wash_status", "expected"),
    [(1538, True), (2562, True), (1536, False), (0, False), (None, False)],
)
def test_a_job_under_way_has_a_step(wash_status: int | None, expected: bool) -> None:
    assert has_wash_step(wash_status) is expected


FREE = {"state": CHARGING, "in_cleaning": 0, "dss": 2 << 4}


@pytest.mark.parametrize(
    ("task", "change", "watched", "expected"),
    [
        ("clean_tray", {}, False, None),
        ("drain_tank", {}, False, None),
        ("clean_tray", {}, True, "dock_busy"),
        ("drain_tank", {}, True, "dock_busy"),
        # The first that applies, in this order.
        ("drain_tank", {"in_cleaning": 1, "state": WASHING}, True, "not_docked"),
        ("drain_tank", {"in_cleaning": None}, True, "not_docked"),
        ("drain_tank", {"state": 3, "dss": None}, True, "dock_busy"),
        ("drain_tank", {"state": 3, "dss": None}, False, "not_docked"),
        ("clean_tray", {"state": None}, False, "not_docked"),
        ("drain_tank", {"dss": 1 << 4}, False, "dirty_tank"),
        ("clean_tray", {"dss": 1 << 4}, False, None),
    ],
)
def test_the_first_reason_that_applies_refuses(
    task: DockTask,
    change: dict[str, int | None],
    watched: bool,
    expected: DockActionRefusal | None,
) -> None:
    assert action_refusal(task, **(FREE | change), watched=watched) == expected
