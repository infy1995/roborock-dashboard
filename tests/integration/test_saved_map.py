"""The refresh of core's current map after the vacuum told that it saved its map.

On the photo robot of ``tests/photo_robot.py`` as ``test_dock_map.py``: the
request is answered through the robot, as ``map``. The push itself is
``Robot.map_saved``; how the source hears it is at the end.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.util import dt as dt_util
from roborock import RoborockInCleaning, RoborockStateCode
from roborock.callbacks import CallbackList
from roborock.roborock_message import RoborockDataProtocol

from custom_components.roborock_dashboard.activity import SavedMapRefresh
from custom_components.roborock_dashboard.source import RawCommandSource
from tests.integration.test_dock_map import ASKED as ASKED_AFTER_CLEAN
from tests.integration.test_dock_map import (
    MAP,
    WASHING,
    CoreMap,
    docked,
)
from tests.live_helpers import ACTIVE, IDLE, make_properties_api
from tests.photo_robot import OLDER, SHORT, Setup

PACKAGE = "custom_components.roborock_dashboard"
NOTED = (
    f"Map of {SHORT}: the vacuum saved its map; refresh due 10 s after the last save"
)
ASKED = (
    f"Map of {SHORT}: refresh after a save of the map asked, {{}} s after the last "
    "save was told"
)
DONE = (
    f"Map of {SHORT} refreshed after a save of the map, {{}} s after the last save "
    "was told"
)
SKIPPED = f"Map of {SHORT}: refresh after a save of the map skipped: {{}}"
WAITS = f"Map of {SHORT}: refresh after a save of the map waits: {{}}"
PATROL = {
    "in_cleaning": RoborockInCleaning.complete,
    "state": RoborockStateCode.patrol,
}


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture(autouse=True)
def core_map(setup: Setup) -> CoreMap:
    return CoreMap(setup)


def save(setup: Setup, seconds: float = 0) -> None:
    """The vacuum tells that it saved its map, so many seconds later."""
    setup.clock.now += seconds
    setup.robot.map_saved()


async def hold_map(setup: Setup, seconds: float) -> None:
    """The refresh starts and stays in flight until ``setup.release()``."""
    setup.robot.held = {"map"}
    setup.robot.gate = asyncio.Event()
    assert await setup.poll(seconds=seconds) == [MAP]


async def test_refreshed_once_at_the_first_update_10_s_after_the_save(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    save(setup)
    assert caplog.messages.count(NOTED) == 1
    assert await setup.poll(seconds=9) == []
    assert await setup.poll(seconds=1) == [MAP]
    assert caplog.messages.count(ASKED.format(10)) == 1
    assert caplog.messages.count(DONE.format(10)) == 1
    for _ in range(3):
        assert await setup.poll() == []


async def test_nothing_is_sent_without_an_update_of_core(setup: Setup) -> None:
    before = len(setup.robot.requests)
    save(setup)
    save(setup, 60)
    await setup.settle()
    assert setup.robot.requests[before:] == []


async def test_a_series_of_saves_gives_one_refresh_after_the_last(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    save(setup)
    save(setup, 5)
    assert await setup.poll(seconds=9) == []
    assert await setup.poll(seconds=1) == [MAP]
    assert await setup.poll() == []
    assert caplog.messages.count(NOTED) == 1


async def test_a_save_while_the_refresh_runs_gives_one_more_30_s_after_its_start(
    setup: Setup,
) -> None:
    save(setup)
    await hold_map(setup, 10)
    save(setup, 1)
    # Core's own time of that read is its end: it says nothing about the save.
    setup.clock.now += 11
    assert await setup.release() == []
    setup.core.last_home_update = dt_util.utcnow() + timedelta(hours=1)
    assert await setup.poll(seconds=17) == []  # 29 s after it began
    assert await setup.poll(seconds=1) == [MAP]
    for _ in range(3):
        assert await setup.poll() == []


async def test_a_save_during_a_refresh_of_over_30_s_goes_as_that_ends(
    setup: Setup,
) -> None:
    save(setup)
    await hold_map(setup, 10)
    save(setup, 1)
    setup.clock.now += 30
    assert await setup.release() == [MAP]  # no update of core between them
    for _ in range(3):
        assert await setup.poll() == []


@pytest.mark.parametrize(
    ("values", "reason"),
    [(ACTIVE, "a clean is open"), (PATROL, "the robot is on patrol")],
)
async def test_dropped_while_a_clean_is_open_or_on_patrol(
    setup: Setup,
    caplog: pytest.LogCaptureFixture,
    values: dict[str, Any],
    reason: str,
) -> None:
    save(setup)
    assert MAP not in await setup.poll(values, seconds=15)
    assert caplog.messages.count(SKIPPED.format(reason)) == 1
    # Idle again, before the refresh after a clean is due.
    assert MAP not in await setup.poll(IDLE, seconds=15)


async def test_the_refresh_after_the_clean_goes_first_and_replaces_it(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await docked(setup)
    save(setup)  # as the drying starts
    assert MAP not in await setup.poll(seconds=15)
    wait = WAITS.format("the refresh after the clean goes first")
    assert caplog.messages.count(wait) == 1
    assert MAP in await setup.poll(seconds=5)
    assert ASKED_AFTER_CLEAN.format(20) in caplog.messages
    assert SKIPPED.format("the refresh after the clean reads it") in caplog.messages
    assert MAP not in await setup.poll()


async def test_a_save_just_before_the_refresh_after_the_clean_stays_due(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await docked(setup)
    save(setup, 11)
    assert MAP in await setup.poll(seconds=9)
    assert ASKED_AFTER_CLEAN.format(20) in caplog.messages
    # That one is of another kind: no 30 s after it.
    assert MAP in await setup.poll(seconds=1)
    assert ASKED.format(10) in caplog.messages


async def test_it_goes_while_the_dock_dries_or_washes(setup: Setup) -> None:
    save(setup)
    assert MAP in await setup.poll(WASHING, seconds=10)


async def test_it_waits_for_a_request_in_flight_and_goes_as_it_ends(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.ids = [OLDER]
    setup.robot.held = {"record"}
    setup.robot.gate = asyncio.Event()
    save(setup)
    assert await setup.poll(seconds=5) == [f"record {OLDER}"]
    assert await setup.poll(seconds=5) == []
    assert await setup.poll(seconds=5) == []
    assert caplog.messages.count(WAITS.format("history request in flight")) == 1
    assert (await setup.release())[0] == MAP


async def test_a_control_waits_for_it_as_for_the_one_after_a_clean(
    setup: Setup,
) -> None:
    manager = setup.manager
    save(setup)
    await hold_map(setup, 10)
    assert manager.job_in_flight == "current map"
    assert list(manager._control_waits_for()) == ["current map refresh"]
    await setup.release()


async def test_dropped_unless_core_holds_every_map(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.every_map = False
    save(setup)
    assert await setup.poll(seconds=10) == []
    assert SKIPPED.format("core does not hold every map") in caplog.messages
    setup.robot.every_map = True
    assert await setup.poll() == []


async def test_it_stays_due_while_the_vacuum_is_unavailable(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    save(setup)
    setup.core.last_update_success = False
    for _ in range(2):
        assert await setup.poll() == []
    assert caplog.messages.count(WAITS.format("the vacuum is unavailable")) == 1
    setup.core.last_update_success = True
    assert MAP in await setup.poll()


async def test_a_new_save_after_a_dropped_one_tells_again_what_it_waits_for(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    save(setup)
    setup.core.last_update_success = False
    await setup.poll()
    await setup.poll(PATROL)
    await setup.poll(IDLE)
    save(setup)
    await setup.poll()
    assert caplog.messages.count(WAITS.format("the vacuum is unavailable")) == 2


async def test_a_failure_is_logged_by_type_and_not_retried(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["map"] = [RuntimeError("secret payload")]
    save(setup)
    assert await setup.poll(seconds=10) == [MAP]
    failed = f"Map of {SHORT}: refresh after a save of the map failed: RuntimeError"
    assert failed in caplog.messages
    assert "secret payload" not in caplog.text
    for _ in range(3):
        assert await setup.poll() == []


async def test_a_failure_to_start_is_logged_by_type_and_not_retried(
    setup: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> bool:
        raise RuntimeError("secret payload")

    save(setup)
    with monkeypatch.context() as patched:
        patched.setattr(setup.robot, "core_holds_every_map", broken)
        assert await setup.poll(seconds=10) == []
    failed = (
        f"Map of {SHORT}: refresh after a save of the map not started: RuntimeError"
    )
    assert failed in caplog.messages
    assert "secret payload" not in caplog.text
    assert await setup.poll() == []


async def test_its_new_map_ends_a_step_of_the_pause_and_counts_as_a_sign(
    setup: Setup,
) -> None:
    photos = setup.manager.photos
    for _ in range(3):
        photos.note_timeout()
    assert photos.pause.paused
    proofs = photos.pause.proofs
    save(setup)
    assert await setup.poll(seconds=10) == [MAP]
    assert not photos.pause.paused or photos.pause.step_over(setup.clock.now)
    assert photos.pause.proofs == proofs + 1


async def test_a_stop_ends_the_listening_once_and_forgets_the_save(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    save(setup)
    await setup.manager.async_stop()
    await setup.manager.async_stop()
    assert setup.robot.unwatched == 1
    caplog.clear()
    assert setup.manager._saved_map.saved is None
    save(setup, 30)  # a push under way as it stopped
    setup.manager._schedule_dock_map()
    await setup.settle()
    assert caplog.messages == []
    assert MAP not in setup.robot.requests


# --- The parts on their own --------------------------------------------------


def test_the_refresh_is_due_10_s_after_the_last_save() -> None:
    refresh = SavedMapRefresh()
    assert not refresh.due(1000.0)
    assert refresh.note(0.0)
    assert not refresh.note(5.0)
    assert not refresh.due(14.9)
    assert refresh.due(15.0)
    assert refresh.disarm()
    assert not refresh.due(100.0)
    assert not refresh.disarm()


def test_the_refresh_begins_at_most_every_30_s() -> None:
    refresh = SavedMapRefresh()
    refresh.note(0.0)
    refresh.began(10.0)
    assert not refresh.due(1000.0)
    assert refresh.note(11.0)
    assert not refresh.due(39.9)
    assert refresh.due(40.0)


def test_another_refresh_replaces_it_only_10_s_after_the_last_save() -> None:
    refresh = SavedMapRefresh()
    assert not refresh.covered_by(100.0)
    refresh.note(0.0)
    assert not refresh.covered_by(9.9)
    assert refresh.saved == 0.0
    assert refresh.covered_by(10.0)
    assert refresh.saved is None


type Pushes = CallbackList[dict[RoborockDataProtocol, Any]]


def listening(
    callback: Callable[[], None],
) -> tuple[Pushes, Callable[[], None]]:
    """A source that listens to the library's own list of listeners."""
    pushes: Pushes = CallbackList()
    api = make_properties_api()
    api._add_dps_listener = pushes.add_callback
    stop = RawCommandSource(api).watch_map_saves(callback)
    assert stop is not None
    return pushes, stop


def test_only_a_4_of_the_additional_props_is_a_save() -> None:
    saves: list[None] = []
    pushes, _ = listening(lambda: saves.append(None))
    for value in (0, 1, 2, 3, 16, 24, "4", None, [4]):
        pushes({RoborockDataProtocol.ADDITIONAL_PROPS: value})
    pushes({RoborockDataProtocol.STATE: 4})
    assert saves == []
    pushes(
        {
            RoborockDataProtocol.STATE: 8,
            RoborockDataProtocol.ADDITIONAL_PROPS: 4,
        }
    )
    assert len(saves) == 1


def test_the_listening_ends_and_may_be_ended_twice() -> None:
    saves: list[None] = []
    pushes, stop = listening(lambda: saves.append(None))
    stop()
    stop()
    pushes({RoborockDataProtocol.ADDITIONAL_PROPS: 4})
    assert saves == []


def test_a_failure_of_the_callback_is_logged_by_its_type(
    caplog: pytest.LogCaptureFixture,
) -> None:
    def broken() -> None:
        raise RuntimeError("secret payload")

    pushes, _ = listening(broken)
    pushes({RoborockDataProtocol.ADDITIONAL_PROPS: 4})
    assert caplog.messages == ["Save of the map not noted: RuntimeError"]


def test_a_library_without_the_listener_is_logged(
    caplog: pytest.LogCaptureFixture,
) -> None:
    source = RawCommandSource(SimpleNamespace())
    assert source.watch_map_saves(lambda: None) is None
    assert caplog.messages == [
        "Saves of the map are not followed: the library has no listener for them "
        "any more"
    ]


def test_a_listener_that_the_library_refuses_is_logged_by_its_type(
    caplog: pytest.LogCaptureFixture,
) -> None:
    api = SimpleNamespace(_add_dps_listener=lambda: None)  # takes nothing any more
    assert RawCommandSource(api).watch_map_saves(lambda: None) is None
    assert caplog.messages == ["Saves of the map are not followed: TypeError"]
