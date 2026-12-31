"""The scenarios of the card demo for wet-dry vacuums, played on a simulated one.

Each sets the messages of a day or two in the order of the real vacuum and ends at
`INSTANT`: its first frame. `WetDrySnapshot` holds what the card gets of it: the folder
of the scenario in `card/demo/scenarios/`, written and compared by
`tests/sim/snapshot.py`.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from tests.sim.core import FROZEN_AT
from tests.sim.snapshot import ABOUT, Snapshot
from tests.sim.wet_dry import MODEL, SCHEDULE_DP, WetDryScript, schedule_text

# Two days after most homes are set up, at the same time of day: room for the cleans
# before.
INSTANT = datetime.fromisoformat(FROZEN_AT) + timedelta(days=2)

# Data points, as in `WetDryDp`.
_STATUS, _MODE, _BATTERY, _FILTER, _BRUSH, _ERROR = 201, 205, 209, 214, 215, 216
_SUCTION, _WHEN_DOCKED = 206, 212
_DRYING, _FEATURES, _COUNTDOWN, _DRYING_NOW = 225, 235, 237, 272
_SMART, _TEMPERATURE, _STEAM = 239, 242, 4
_SPONGE, _HOT_WATER, _NO_CLEAN_WATER = 3, 5, 20002

type Steps = Callable[[WetDryScript], None]


def _status(filter_hours: int, brush_hours: int) -> dict[int, int]:
    """What is left of the parts, and a smart self-clean with steam."""
    return {
        _FILTER: (100 - filter_hours) * 60,
        _BRUSH: (100 - brush_hours) * 60,
        _SMART: 1,
        _TEMPERATURE: _STEAM,
    }


@dataclass(frozen=True)
class WetDryScenario:
    """A vacuum, what it told before the first frame and what between two frames."""

    build: Steps
    then: tuple[Steps, ...] = ()
    model: str = MODEL
    # As the user of Home Assistant has it.
    name: str = "F25 Ultra"
    # What the vacuum holds from the start, besides what every simulated one does.
    status: Mapping[int, int] = field(
        # Minutes of use: 59 h and 12 h are left.
        default_factory=lambda: _status(59, 12)
    )
    # When the home is set up, in days before the first frame.
    days: int = 2

    @property
    def start(self) -> datetime:
        return INSTANT - timedelta(days=self.days)


@dataclass
class WetDrySnapshot(Snapshot):
    """What the card gets of a wet-dry vacuum: its frames are the payloads.

    ``history`` and ``statistics`` are the answers at the first frame.
    """

    history: dict[str, Any] = field(default_factory=dict)
    statistics: dict[str, Any] = field(default_factory=dict)

    def data(self) -> dict[str, Any]:
        return {
            "about": ABOUT,
            "instant": INSTANT.isoformat(),
            "vacuum": self.vacuum,
            "frames": self.frames,
            "history": self.history,
            "statistics": self.statistics,
        }


def _at(script: WetDryScript, day: int, time: str) -> None:
    """Move on to a time of a day; 0 is that of the first frame."""
    clock = datetime.strptime(time, "%H:%M").time()
    script.freezer.move_to(
        datetime.combine(
            INSTANT.date() + timedelta(days=day), clock, tzinfo=INSTANT.tzinfo
        )
    )


def _use(
    script: WetDryScript, minutes: int, mode: int = 1, *, paused_after: int = 0
) -> None:
    """A clean, the self-clean and the drying after it, and a full battery again.

    With ``paused_after`` the clean has a pause of a minute after so many minutes.
    """
    script.vacuum.status[_MODE] = mode
    script.lift(8)
    if paused_after:
        script.clean(paused_after * 60)
        script.leave_cleaning()
        script.tick(60)
    script.clean((minutes - paused_after) * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.self_clean(130)
    script.dry()
    script.end_drying()
    script.vacuum.status[_MODE] = 1
    script.tell_settings({_BATTERY: 100})


def _before(script: WetDryScript) -> None:
    """The cleans of yesterday."""
    _at(script, -1, "08:40")
    _use(script, 6)
    _at(script, -1, "17:05")
    _use(script, 11, _HOT_WATER)


def _end(script: WetDryScript) -> None:
    script.freezer.move_to(INSTANT)


def _docked(script: WetDryScript) -> None:
    _before(script)
    _at(script, 0, "18:22")
    _use(script, 14, paused_after=8)
    _end(script)


def _sponge(script: WetDryScript) -> None:
    """On the dock, with the sponge chosen on the handle."""
    _docked(script)
    script.vacuum.push({_MODE: _SPONGE})


def _standby(script: WetDryScript) -> None:
    """Lifted off the dock, without a clean."""
    _docked(script)
    script.lift(0)


def _start_cleaning(script: WetDryScript) -> None:
    """Nine minutes, with a pause of ten before the last five."""
    _before(script)
    _at(script, 0, "19:10")
    script.lift(20)
    script.clean(4 * 60)
    script.leave_cleaning()
    script.tick(600)
    script.clean(5 * 60)
    script.tick(20)
    script.vacuum.push({_BATTERY: 72})


def _cleaning(script: WetDryScript) -> None:
    _start_cleaning(script)
    _end(script)


def _off_dock(script: WetDryScript) -> None:
    _start_cleaning(script)
    script.leave_cleaning()
    _end(script)


def _asleep(script: WetDryScript) -> None:
    """Left alone in a pause: it goes offline after five minutes."""
    _before(script)
    _at(script, 0, "19:10")
    script.lift(20)
    script.clean(9 * 60)
    script.vacuum.push({_BATTERY: 72})
    script.leave_cleaning()
    script.tick(300)
    script.vacuum.online(False)
    _end(script)


def _no_connection(script: WetDryScript) -> None:
    _before(script)
    _at(script, 0, "18:22")
    script.clean(9 * 60)
    script.vacuum.push({_BATTERY: 71})
    script.vacuum.online(False)
    _end(script)


def _not_told(script: WetDryScript) -> None:
    """It slept and is there again, but did not tell its state yet."""
    _before(script)
    _at(script, 0, "18:22")
    _use(script, 14)
    script.vacuum.online(False)
    script.tick(1800)
    script.vacuum.online(True)
    _end(script)


def _after_break(script: WetDryScript) -> None:
    """The same, once it told that it is docked."""
    _not_told(script)
    script.vacuum.push({200: 0, _STATUS: 3})


def _self_clean(script: WetDryScript) -> None:
    _before(script)
    _at(script, 0, "19:14")
    script.clean(13 * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.vacuum.push({_BATTERY: 58})
    script.self_clean(110)
    _end(script)


def _drying(script: WetDryScript) -> None:
    _before(script)
    _at(script, 0, "19:11")
    script.clean(14 * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.self_clean(130)
    script.dry(42)
    script.vacuum.push({_BATTERY: 65})
    _end(script)


def _error(script: WetDryScript) -> None:
    _before(script)
    _at(script, 0, "19:14")
    script.clean(13 * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.vacuum.push({_BATTERY: 58})
    script.self_clean(60)
    script.vacuum.push({_STATUS: 13, _ERROR: _NO_CLEAN_WATER})
    _end(script)


def _no_self_clean(script: WetDryScript) -> None:
    """Put on the dock, where nothing began for some minutes."""
    _before(script)
    _at(script, 0, "18:22")
    script.clean(14 * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.vacuum.push({200: 0, _STATUS: 3, _BATTERY: 80})
    _end(script)


def _schedule(script: WetDryScript) -> None:
    """The same, but the schedule of the app may still start the dock today."""
    script.vacuum.push({SCHEDULE_DP: schedule_text()})
    _no_self_clean(script)


def _self_clean_unknown(script: WetDryScript) -> None:
    """Off the network right on the dock: a self-clean may have been missed."""
    _before(script)
    _at(script, 0, "18:22")
    script.clean(14 * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.vacuum.push({200: 0, _STATUS: 3})
    script.vacuum.online(False)
    script.tick(1200)
    script.vacuum.online(True)
    script.vacuum.push({200: 0, _STATUS: 3, _BATTERY: 96})
    _end(script)


def _timed_drying(script: WetDryScript) -> None:
    """A model with the modes alone, which tells the time a drying takes."""
    _at(script, 0, "18:29")
    script.clean(16 * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.self_clean(130)
    script.vacuum.push({200: 1, _STATUS: 10, _DRYING_NOW: 120, _COUNTDOWN: 120})
    _end(script)
    script.vacuum.push({_BATTERY: 88, _COUNTDOWN: 80})


def _by_hand(script: WetDryScript) -> None:
    _at(script, 0, "18:22")
    _use(script, 14)
    script.vacuum.push({_BATTERY: 70, 200: 1, _STATUS: 14})
    _end(script)


def _stopped_drying(script: WetDryScript, minutes: int) -> None:
    """A clean whose drying was stopped at 60%."""
    script.clean(minutes * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.self_clean(130)
    script.dry(60)
    script.vacuum.push({200: 0, _STATUS: 3})
    script.tell_settings({_BATTERY: 100})


def _eventful(script: WetDryScript) -> None:
    """Paused twice, with an error and another suction; its self-clean was stopped."""
    script.lift(15)
    script.clean(6 * 60)
    script.vacuum.push({_ERROR: _NO_CLEAN_WATER})
    script.leave_cleaning()
    script.tick(95)
    script.vacuum.push({_ERROR: 0})
    script.clean(4 * 60)
    script.vacuum.push({_SUCTION: 4})
    script.clean(60)
    script.leave_cleaning()
    script.tick(240)
    script.clean(3 * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.self_clean(45)
    script.vacuum.push({200: 0, _STATUS: 3})
    script.vacuum.status[_SUCTION] = 3
    script.tell_settings({_BATTERY: 100})


def _nothing_after(script: WetDryScript) -> None:
    """A clean, and then the dock where nothing began."""
    script.clean(5 * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.vacuum.push({200: 0, _STATUS: 3})
    script.tick(1200)
    script.tell_settings({_BATTERY: 100})


def _missed(script: WetDryScript) -> None:
    """A clean after which the vacuum was off the network: what followed is unknown."""
    script.clean(9 * 60)
    script.leave_cleaning()
    script.tick(8)
    script.dock()
    script.vacuum.push({200: 0, _STATUS: 3})
    script.vacuum.online(False)
    script.tick(3600)
    script.vacuum.online(True)
    script.vacuum.push({200: 0, _STATUS: 3, _BATTERY: 100})


def _history(script: WetDryScript) -> None:
    """The cleans of ten weeks, with one of each kind among those of the last."""
    for day in range(-70, -7, 3):
        _at(script, day, "09:15")
        _use(script, 6 + -day % 9, _HOT_WATER if day % 2 else 1)
    _at(script, -8, "12:00")
    # A self-clean by hand, which belongs to no clean.
    script.self_clean(130)
    script.dry()
    script.end_drying()
    _at(script, -7, "18:20")
    _eventful(script)
    _at(script, -6, "17:40")
    _nothing_after(script)
    _at(script, -5, "18:05")
    _missed(script)
    _at(script, -2, "16:10")
    _stopped_drying(script, 8)
    _before(script)
    _at(script, 0, "08:05")
    _use(script, 5)
    _at(script, 0, "18:22")
    _use(script, 14, paused_after=8)
    _end(script)


def _go_on(script: WetDryScript) -> None:
    """Clean for 20 more seconds."""
    script.tick(20)
    script.vacuum.push({_BATTERY: 71})


WET_DRY_SCENARIOS: dict[str, WetDryScenario] = {
    "wet-dry-docked": WetDryScenario(_docked),
    "wet-dry-sponge": WetDryScenario(_sponge),
    "wet-dry-standby": WetDryScenario(_standby),
    "wet-dry-cleaning": WetDryScenario(_cleaning, (_go_on,)),
    "wet-dry-off-dock": WetDryScenario(_off_dock),
    "wet-dry-asleep": WetDryScenario(_asleep),
    "wet-dry-self-clean": WetDryScenario(_self_clean),
    "wet-dry-drying": WetDryScenario(_drying),
    "wet-dry-after-break": WetDryScenario(_after_break),
    "wet-dry-not-told": WetDryScenario(_not_told),
    "wet-dry-no-connection": WetDryScenario(_no_connection),
    "wet-dry-error": WetDryScenario(_error),
    "wet-dry-no-clean": WetDryScenario(_end, status=_status(100, 100)),
    "wet-dry-no-self-clean": WetDryScenario(_no_self_clean),
    # Without a self-clean as it is docked, as the app sets it with a schedule.
    "wet-dry-schedule": WetDryScenario(
        _schedule, status=_status(59, 12) | {_WHEN_DOCKED: 0}
    ),
    "wet-dry-self-clean-unknown": WetDryScenario(_self_clean_unknown),
    "wet-dry-history": WetDryScenario(_history, days=71),
    # Without suction and water to choose, and a drying by the hours.
    "wet-dry-timed": WetDryScenario(
        _timed_drying,
        model="roborock.wdv.a56",
        name="Dyad Pro",
        status=_status(80, 64) | {_DRYING: 120, _FEATURES: 0},
    ),
    "wet-dry-unknown-model": WetDryScenario(
        _docked,
        model="roborock.wetdryvac.a999",
        name="Wet-dry vacuum",
        status=_status(59, 64),
    ),
    "wet-dry-by-hand": WetDryScenario(
        _by_hand,
        model="roborock.wdv.a56",
        name="Dyad Pro Combo",
        status=_status(80, 64),
    ),
}
