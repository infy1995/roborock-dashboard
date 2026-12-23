"""Which job of its own the dock does while the robot reports washing the mop.

The robot has one state for the washing of the mop, the cleaning of the dock's
tray and the draining of its own tank; its status tells them apart in
``wash_status``. Compared with the app plugin.
"""

from __future__ import annotations

from typing import Final, Literal

from roborock import RoborockStateCode

__all__ = ["WASHING_STATES", "DockTask", "dock_task", "has_wash_step"]

type DockTask = Literal["clean_tray", "drain_tank"]

# The codes of the states in which the dock washes, or does one of these jobs.
WASHING_STATES: Final = frozenset(
    {
        int(RoborockStateCode.washing_the_mop),
        int(RoborockStateCode.washing_the_mop_2),
    }
)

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
