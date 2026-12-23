"""Obstacle photos first: before the history and the maps, one after another.

The robot serves only the photos of its newest clean, so they go before what
stays readable.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from custom_components.roborock_dashboard.const import PHOTO_TURN_SECONDS
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import ObstaclePhotoRef
from custom_components.roborock_dashboard.photo_store import PhotoStore
from custom_components.roborock_dashboard.photos import PhotoCollector, PhotoRun
from custom_components.roborock_dashboard.source import (
    PhotoMissing,
    PhotoRefused,
    PhotoTimeout,
)
from tests.live_helpers import ACTIVE, IDLE
from tests.photo_robot import (
    IDS,
    OLDER,
    SHORT,
    STATUS,
    Setup,
    uid,
)

PACKAGE = "custom_components.roborock_dashboard"
# Core's camera status of a robot that takes photos: no question is asked.
CAMERA_ON = 28071
NEXT = f"Obstacle photo of {SHORT}: the next one goes at once"
SILENT = (
    f"Obstacle photos of {SHORT} wait for core's next update: the robot did not answer"
)
FIRST = "fetch waits: obstacle photos first"
TAB_QUESTION = (
    "Obstacle photo capture of ...1234 is asked for the Photos tab: "
    "no photo saved and none to fetch"
)
PHOTOS = [f"photo {photo_id}" for photo_id in IDS]


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


def quick(setup: Setup) -> Setup:
    """A robot whose status says it takes photos, so that none is asked."""
    setup.robot.camera = CAMERA_ON
    return setup


async def steps() -> None:
    for _ in range(10):
        await asyncio.sleep(0)


async def test_an_answered_photo_starts_the_next_at_once(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # The claim is released before the next photo asks for it (the callbacks
    # run in the order they were added), else the chain would stop here.
    assert await quick(setup).poll() == PHOTOS
    assert caplog.messages.count(NEXT) == 2
    assert SILENT not in caplog.messages


async def test_photos_go_before_the_history(setup: Setup) -> None:
    quick(setup).robot.ids = [OLDER]
    assert await setup.poll() == [*PHOTOS, f"record {OLDER}"]
    assert await setup.poll() == [f"timeline {OLDER}"]


async def test_the_history_waits_for_a_photo_that_could_start(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    quick(setup).robot.ids = [OLDER]
    with patch.object(VacuumManager, "_schedule_photos"):
        assert await setup.poll() == []
    assert FIRST in caplog.text


async def test_the_history_goes_when_no_photo_can_right_after_a_timeout(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    quick(setup).robot.ids = [OLDER]
    setup.robot.errors["photo"] = [PhotoTimeout()]
    assert await setup.poll() == [PHOTOS[0], f"record {OLDER}"]
    assert caplog.messages.count(SILENT) == 1
    # The next photos go with core's next update.
    assert await setup.poll() == [*PHOTOS[1:], f"timeline {OLDER}"]


async def test_a_refused_photo_is_an_answer_and_asked_again_at_once(
    setup: Setup,
) -> None:
    quick(setup).robot.errors["photo"] = [PhotoRefused("an error answer")]
    assert await setup.poll() == [*PHOTOS, PHOTOS[0]]


async def test_a_refused_photo_is_given_up_within_one_burst(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    quick(setup).robot.refs = setup.robot.refs[:1]
    setup.robot.errors["photo"] = [PhotoRefused("an error answer")] * 3
    assert await setup.poll() == [PHOTOS[0]] * 3
    assert f"Obstacle photo of {SHORT} given up: code 49" in caplog.messages


async def test_a_waiting_vacuum_gets_its_turn_in_a_burst(
    setup: Setup, second: Setup
) -> None:
    quick(setup)
    quick(second)
    assert await setup.hold("photo") == [PHOTOS[0]]
    assert await second.poll(settle=False) == []
    # The second vacuum waits for its turn, so the first one's chain stops.
    assert await setup.release() == []
    assert await second.poll() == [PHOTOS[0]]
    assert await setup.poll() == [PHOTOS[1]]


async def test_a_photo_waits_for_the_history_request_and_starts_after_it(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    quick(setup)
    refs, setup.robot.refs = setup.robot.refs, []
    setup.robot.ids = [OLDER]
    with patch.object(PhotoCollector, "has_job", return_value=False):
        assert await setup.hold("record") == [f"record {OLDER}"]
    setup.robot.refs = refs
    assert await setup.poll() == []
    assert not [m for m in caplog.messages if m.startswith("Abandoning")]
    # The history goes after the last photo.
    assert await setup.release() == [*PHOTOS, f"timeline {OLDER}"]


async def test_the_history_goes_while_another_vacuum_asks_a_photo(
    setup: Setup, second: Setup
) -> None:
    quick(setup).robot.ids = [OLDER]
    quick(second)
    assert await second.hold("photo") == [PHOTOS[0]]
    assert await setup.poll(settle=False) == [f"record {OLDER}"]


async def test_a_collector_that_raises_does_not_hold_the_history(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    quick(setup).robot.ids = [OLDER]
    with patch.object(VacuumManager, "_schedule_photos", side_effect=RuntimeError):
        assert await setup.poll() == [f"record {OLDER}"]
        assert await setup.poll() == [f"timeline {OLDER}"]
    assert (
        f"Obstacle photo request of {SHORT} after a core update skipped: RuntimeError"
        in caplog.messages
    )


async def test_a_photo_check_that_raises_does_not_hold_the_history(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    quick(setup).robot.refs = []
    setup.robot.ids = [OLDER]
    with patch.object(PhotoCollector, "has_job", side_effect=RuntimeError):
        assert await setup.poll() == [f"record {OLDER}"]
        assert await setup.poll() == [f"timeline {OLDER}"]
    assert (
        caplog.messages.count(f"Obstacle photo check of {SHORT} failed: RuntimeError")
        == 1
    )


async def test_a_photo_that_cannot_be_started_after_the_history_is_logged(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    quick(setup).robot.refs = []
    setup.robot.ids = [OLDER]
    assert await setup.hold("record") == [f"record {OLDER}"]
    with patch.object(VacuumManager, "_schedule_photos", side_effect=RuntimeError):
        await setup.release()
    assert (
        f"Obstacle photo request of {SHORT} after the history request skipped: "
        "RuntimeError" in caplog.messages
    )


async def test_a_photo_that_cannot_be_started_holds_the_history_no_longer(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # Only the start fails, so the check still finds a photo that is due.
    quick(setup).robot.ids = [OLDER]
    with patch.object(VacuumManager, "_start_photo", side_effect=RuntimeError):
        assert await setup.poll() == [f"record {OLDER}"]
        assert await setup.poll() == [f"timeline {OLDER}"]
    assert (
        f"Obstacle photo request of {SHORT} after a core update skipped: RuntimeError"
        in caplog.messages
    )
    assert SILENT not in caplog.messages
    # Each update tries the photos again.
    assert await setup.poll() == PHOTOS


async def test_only_the_tab_question_holds_nothing_back(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = []
    assert setup.manager.photos.has_job() is False
    assert setup.manager.photos.next_job() == ("enabled", None)
    assert caplog.messages.count(TAB_QUESTION) == 1
    assert caplog.messages.count(STATUS.format("on")) == 1
    setup.robot.ids = [OLDER]
    assert await setup.poll() == ["enabled", f"record {OLDER}"]


async def test_the_question_before_a_wanted_photo_is_a_job(setup: Setup) -> None:
    assert setup.manager.photos.has_job() is True
    assert setup.manager.photos.next_job() == ("enabled", None)


async def test_last_answered_says_whether_the_robot_answered(setup: Setup) -> None:
    photos = setup.manager.photos
    assert photos.last_answered is False  # nothing ran yet
    first, second_, third = setup.robot.refs
    await photos.async_run(("enabled", None))
    assert photos.last_answered is True
    for error, answered in (
        (PhotoTimeout(), False),
        (PhotoMissing(), True),
        (RuntimeError(), False),
        (PhotoRefused("an error answer"), True),
        (None, True),
    ):
        setup.robot.errors["photo"] = [error]
        await photos.async_run(("photo", first))
        assert photos.last_answered is answered, error
    setup.robot.errors["photo"] = [PhotoTimeout()]
    await photos.async_tap(second_)
    assert photos.last_answered is False
    await photos.async_tap(third)
    assert photos.last_answered is True
    setup.robot.errors["enabled"] = [PhotoTimeout()]
    await photos.async_run(("enabled", None))
    assert photos.last_answered is False


@pytest.mark.parametrize("answered", [True, False])
async def test_only_an_answered_tap_lets_the_next_photo_go_at_once(
    setup: Setup, caplog: pytest.LogCaptureFixture, answered: bool
) -> None:
    quick(setup)
    await setup.reload()
    if not answered:
        setup.robot.errors["photo"] = [PhotoTimeout()]
    await setup.manager.async_obstacle_photo(uid(1))
    await setup.settle()
    if answered:
        assert setup.robot.requests == [PHOTOS[1], PHOTOS[0], PHOTOS[2]]
        assert SILENT not in caplog.messages
    else:
        assert setup.robot.requests == [PHOTOS[1]]
        assert caplog.messages.count(SILENT) == 1


async def test_a_tap_during_a_chained_photo_is_busy(setup: Setup) -> None:
    quick(setup)
    assert await setup.hold("photo") == [PHOTOS[0]]
    gate = setup.robot.gate
    assert gate is not None
    setup.robot.gate = asyncio.Event()  # the next one waits at a new gate
    gate.set()
    await steps()
    for _ in range(500):  # the first picture is written by a thread
        if setup.robot.requests[-1] == PHOTOS[1]:
            break
        await asyncio.sleep(0.01)
    assert setup.robot.requests[-1] == PHOTOS[1]
    answer = await setup.manager.async_obstacle_photo(uid(2))
    assert (answer.error, answer.reason) == ("busy", "obstacle photo request in flight")


async def test_an_answered_history_request_is_followed_by_the_photo(
    setup: Setup,
) -> None:
    """The closing live read still goes first."""
    quick(setup)
    setup.robot.refs = []
    setup.robot.ids = [OLDER]
    with patch.object(PhotoCollector, "has_job", return_value=False):
        assert await setup.hold("record", values=IDLE) == [f"record {OLDER}"]
    setup.robot.refs = [ObstaclePhotoRef(IDS[0], 49)]
    assert await setup.release() == [PHOTOS[0]]


def test_an_old_waiting_vacuum_does_not_block_would_grant() -> None:
    run = PhotoRun()
    token = run.claim("a", 0.0)
    assert token is not None
    assert run.would_grant("b", 0.0) is False  # held
    assert run.claim("b", 0.0) is None
    run.release(token)
    assert run.would_grant("b", 1.0) is True
    assert run.would_grant("a", 1.0) is False  # b waits
    assert run.would_grant("a", PHOTO_TURN_SECONDS + 1) is True
    assert run.waiting == {"b": 0.0}  # looking changes nothing
    assert run.claim("a", PHOTO_TURN_SECONDS + 1) is not None


async def test_a_photo_that_failed_at_once_holds_no_history_back(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """A request that fails before it suspends has no done callback."""
    quick(setup).robot.ids = [OLDER]
    failing = AsyncMock(side_effect=PhotoTimeout())
    with patch.object(setup.robot, "photo", failing):
        assert await setup.poll() == [f"record {OLDER}"]
    assert failing.await_count == 1
    assert caplog.messages.count(SILENT) == 1


async def test_an_answered_capture_question_is_followed_by_the_photo(
    setup: Setup,
) -> None:
    assert await setup.hold("enabled") == ["enabled"]
    assert await setup.release() == PHOTOS


@pytest.mark.parametrize("tapped", [False, True], ids=["job", "tap"])
async def test_a_live_read_does_not_wait_for_the_write_of_a_photo(
    setup: Setup,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    tapped: bool,
) -> None:
    """The robot answered: a write that stalls must not hold the live reads."""
    add = PhotoStore.async_add
    written = asyncio.Event()

    async def stalled(store: PhotoStore, *args: Any) -> bool:
        await written.wait()
        return await add(store, *args)

    monkeypatch.setattr(PhotoStore, "async_add", stalled)
    quick(setup)
    index = 1 if tapped else 0
    if tapped:
        await setup.reload()
        tap = asyncio.create_task(setup.manager.async_obstacle_photo(uid(index)))
        await steps()
    else:
        assert await setup.poll(settle=False) == [PHOTOS[index]]
    task = setup.manager._photo_task
    assert task is not None
    # The live read starts, and no photo goes while the slot is taken.
    assert await setup.poll(ACTIVE, settle=False) == ["live"]
    assert setup.manager._photo_task is task
    assert not task.done()
    assert not [m for m in caplog.messages if m.startswith("Abandoning")]
    written.set()
    if tapped:
        assert (await tap).error is None
    await setup.settle()
    assert setup.store.knows(uid(index))


async def test_a_photo_that_cannot_follow_a_photo_holds_no_history_back(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    quick(setup).robot.ids = [OLDER]
    assert await setup.hold("photo") == [PHOTOS[0]]
    with patch.object(VacuumManager, "_schedule_photos", side_effect=RuntimeError):
        assert await setup.release() == [f"record {OLDER}"]
    assert (
        f"Obstacle photo request of {SHORT} after the obstacle photo request "
        "skipped: RuntimeError" in caplog.messages
    )


async def test_a_photo_goes_between_live_reads_that_fail(setup: Setup) -> None:
    quick(setup).robot.live_suspends = True
    setup.robot.errors["live"] = [TimeoutError()] * 3
    assert await setup.poll(ACTIVE, seconds=15) == ["live"]
    # The read failed: the next update reads nothing, so the photos go.
    assert await setup.poll(ACTIVE, seconds=15) == PHOTOS
    assert await setup.poll(ACTIVE, seconds=15) == ["live"]
