"""Which job of its own the dock does, and whether one may be started now.

The robot has one state for the washing of the mop, the cleaning of the dock's
tray and the draining of its own tank; its status tells them apart in
``wash_status``. Compared with the app plugin.
"""

from __future__ import annotations

from typing import Final, Literal

from roborock import RoborockStateCode

__all__ = [
    "DOCK_WORK_STATES",
    "WASHING_STATES",
    "DockActionRefusal",
    "DockTask",
    "action_refusal",
    "dock_task",
    "has_wash_step",
]

type DockTask = Literal["clean_tray", "drain_tank"]
# Why such a job may not be started now.
type DockActionRefusal = Literal["not_docked", "dock_busy", "dirty_tank"]

# The codes of the states in which the dock washes, or does one of these jobs.
WASHING_STATES: Final = frozenset(
    {
        int(RoborockStateCode.washing_the_mop),
        int(RoborockStateCode.washing_the_mop_2),
    }
)

# Those in which the dock works at all, or the robot goes there for a wash.
DOCK_WORK_STATES: Final = WASHING_STATES | {
    int(RoborockStateCode.emptying_the_bin),
    int(RoborockStateCode.going_to_wash_the_mop),
}
# The robot sits on its dock and the dock waits. Drying the mop has no state of its
# own: the robot charges meanwhile.
_CHARGING_STATES: Final = frozenset(
    {int(RoborockStateCode.charging), int(RoborockStateCode.charging_complete)}
)
# Where each job may start: the tray also while the robot does not charge right.
_START_STATES: Final[dict[DockTask, frozenset[int]]] = {
    "clean_tray": _CHARGING_STATES | {int(RoborockStateCode.charging_problem)},
    "drain_tank": _CHARGING_STATES,
}
# The dirty water tank in the dock's status ``dss``: bits 4 and 5, 1 when it is full
# or missing.
_DIRTY_TANK_SHIFT: Final = 4
_DIRTY_TANK_BAD: Final = 1

# The high byte of ``wash_status``: the kind of the job. The low byte is its step.
_TASKS: Final[dict[int, DockTask]] = {6: "clean_tray", 9: "drain_tank"}


def has_wash_step(wash_status: int | None) -> bool:
    """Whether ``wash_status`` is of a job under way: its low byte is 0 after it."""
    return wash_status is not None and wash_status & 0xFF != 0


def dock_task(state: int | None, wash_status: int | None) -> DockTask | None:
    """Name the job from the robot's codes; ``None`` for a wash of the mop or none.

    Both codes have to be of the same job: ``wash_status`` keeps its number for a
    while after the job, so the caller judges how old it is.
    """
    if (
        state not in WASHING_STATES
        or wash_status is None
        or not has_wash_step(wash_status)
    ):
        return None
    return _TASKS.get(wash_status >> 8)


def action_refusal(
    task: DockTask,
    state: int | None,
    in_cleaning: int | None,
    dss: int | None,
    *,
    watched: bool,
) -> DockActionRefusal | None:
    """Why the dock may not do ``task`` now, from the robot's codes; else ``None``.

    ``in_cleaning``: the clean that is open (0: none), ``dss``: the dock's status.
    ``watched``: an action was sent and the robot does not show it yet. What is
    missing refuses. The app checks less (compared with the app plugin).
    """
    if in_cleaning != 0:
        return "not_docked"
    if watched or state in DOCK_WORK_STATES:
        return "dock_busy"
    if state not in _START_STATES[task]:
        return "not_docked"
    if task == "drain_tank" and (
        dss is None or (dss >> _DIRTY_TANK_SHIFT) & 3 == _DIRTY_TANK_BAD
    ):
        return "dirty_tank"
    return None
