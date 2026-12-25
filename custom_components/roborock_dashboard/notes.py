"""What the vacuum's status says that is no fault: plain lines on Now.

Pure: worked out from what core holds already, without a request. A fact that is not
known, or a number the robot does not send as one, gives no note.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Final, Literal

from roborock import RoborockStateCode

from .activity import read_attr

# As the robot numbers why its map is not saved; the other reasons ask nothing of
# the user.
DOCK_MOVED: Final = 1
MAP_CHANGED: Final = 8
# The ``unsave_map_flag`` of a robot without a saved map to differ from.
NO_SAVED_MAP: Final = -1
# A longer wait is no time left before the robot ends a paused clean.
MAX_PAUSE_SECONDS: Final = 24 * 60 * 60

type MapNote = Literal["dock_moved", "map_changed"]


@dataclass(frozen=True)
class StatusNotes:
    """What Now says besides the state, the figures and the warnings."""

    # In how many minutes the robot may end the paused clean; 0: under a minute.
    pause_minutes: int | None = None
    # The hours of do not disturb, in which the robot may not go on by itself.
    quiet_hours: tuple[str, str] | None = None
    map: MapNote | None = None
    # It waits for its off-peak hours to charge to full, and when they begin.
    off_peak: bool = False
    off_peak_from: str | None = None

    def names(self) -> tuple[str, ...]:
        """Which notes there are, without what they say; for the log."""
        found = {
            "pause": self.pause_minutes is not None,
            "quiet hours": self.quiet_hours is not None,
            "map": self.map is not None,
            "off-peak": self.off_peak,
        }
        return tuple(name for name, there in found.items() if there)


def status_number(status: Any, name: str) -> int | None:
    """Read a number of core's status trait; ``None`` for anything else."""
    value = read_attr(status, name)
    # ``type`` rather than ``isinstance``: a boolean is no number of the robot.
    return value if type(value) is int else None


def _pause_minutes(status: Any, clean_open: bool) -> int | None:
    if not clean_open or read_attr(status, "state") != RoborockStateCode.paused:
        return None
    seconds = status_number(status, "kct")
    if seconds is None or not 0 < seconds <= MAX_PAUSE_SECONDS:
        return None
    return seconds // 60


def _map_note(status: Any, has_map: bool) -> MapNote | None:
    reason = status_number(status, "unsave_map_reason")
    if reason == DOCK_MOVED:
        saved = status_number(status, "unsave_map_flag")
        return None if saved in (None, NO_SAVED_MAP) else "dock_moved"
    if reason == MAP_CHANGED and has_map:
        return "map_changed"
    return None


def status_notes(  # noqa: PLR0913 - one keyword per fact, each from another place of core
    status: Any,
    *,
    clean_open: bool,
    quiet: tuple[str, str] | None,
    resume_suppressed: bool | None,
    has_dnd_list: bool,
    reports_map: bool,
    has_map: bool,
    waits_off_peak: bool,
    off_peak_time: str | None,
) -> StatusNotes:
    """Work out the notes from core's status trait and what else core holds.

    ``quiet``: the hours of do not disturb while it is on. ``resume_suppressed``:
    whether it holds back going on with a clean, ``None`` when no read told it; the
    note then says "may". ``has_dnd_list``: the robot keeps several periods, of which
    core knows one. ``reports_map``: it tells why its map is not saved. ``has_map``:
    it has a current map. ``off_peak_time``: the period, as ``22:00-07:00``.
    """
    held_back = not has_dnd_list and resume_suppressed is not False
    return StatusNotes(
        pause_minutes=_pause_minutes(status, clean_open),
        quiet_hours=quiet if held_back else None,
        map=_map_note(status, has_map) if reports_map else None,
        off_peak=waits_off_peak,
        off_peak_from=(
            off_peak_time.partition("-")[0]
            if waits_off_peak and off_peak_time
            else None
        ),
    )
