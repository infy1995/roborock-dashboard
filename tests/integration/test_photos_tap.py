"""A tap on an obstacle of the map: its photo, saved or asked from the robot."""

from __future__ import annotations

import asyncio
import logging
import sys
import time
from dataclasses import replace
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from custom_components.roborock_dashboard import photos as photos_module
from custom_components.roborock_dashboard.const import (
    CONF_SAVE_PHOTOS,
    DOMAIN,
    PHOTO_HELD_MAX,
    PHOTO_HELD_SECONDS,
    PHOTO_MAX_ATTEMPTS,
)
from custom_components.roborock_dashboard.manager import PhotoAnswer
from custom_components.roborock_dashboard.parsing import (
    MapObstacle,
    MapObstacles,
    ObstaclePhotoRef,
    photo_uid,
)
from custom_components.roborock_dashboard.photo_store import PhotoStore
from custom_components.roborock_dashboard.photos import PhotoRun
from custom_components.roborock_dashboard.source import (
    PhotoMissing,
    PhotoRefused,
    PhotosUnsupported,
    PhotoTimeout,
)
from tests.live_helpers import ACTIVE, make_timeline
from tests.photo_robot import (
    IDS,
    OLDER,
    PICTURE,
    SHORT,
    VACUUM,
    WAITS,
    Setup,
    saved_first,
    uid,
)
from tests.timeline_helpers import BASE

PACKAGE = "custom_components.roborock_dashboard"
# A waiting test fails, rather than hangs, when nothing answers.
ANSWER_SECONDS = 5


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


async def answer_of(task: asyncio.Future[PhotoAnswer]) -> PhotoAnswer:
    async with asyncio.timeout(ANSWER_SECONDS):
        return await task


TAP = f"Obstacle photo tap of {SHORT}: {{}}"
SAVED = TAP.format("answered from the saved photo")
HELD = TAP.format("answered from the photo in memory")
ASKED = TAP.format("asked from the robot, code 49")
SAME = TAP.format("waits for the same photo")
STORE_KEY = f"{DOMAIN}.photos.{VACUUM}"
UNKNOWN = "0" * 20
OFF: dict[str, Any] = {}


# The answer with a picture.
OK = PhotoAnswer()


def served(vacuum: Setup, photo: str) -> str | None:
    """Where the photo view finds a picture: saved, in memory, or nowhere."""
    if vacuum.store.path(photo) is not None:
        return "saved"
    return "memory" if vacuum.manager.photos.held(photo) is not None else None


async def tap(vacuum: Setup, index: int) -> PhotoAnswer:
    async with asyncio.timeout(ANSWER_SECONDS):
        return await vacuum.manager.async_obstacle_photo(uid(index))


async def answered(vacuum: Setup, index: int) -> str | None:
    """A tap: where its picture is served from, else the error it got."""
    answer = await tap(vacuum, index)
    return answer.error or served(vacuum, uid(index))


async def steps() -> None:
    for _ in range(10):
        await asyncio.sleep(0)


async def tap_held(vacuum: Setup, index: int) -> asyncio.Task[PhotoAnswer]:
    """A tap whose photo request stays in flight until ``vacuum.release``."""
    vacuum.robot.held = {"photo"}
    vacuum.robot.gate = asyncio.Event()
    task = asyncio.ensure_future(tap(vacuum, index))
    await steps()
    return task


def run(vacuum: Setup) -> PhotoRun:
    return vacuum.hass.data[photos_module.PHOTO_RUN]


async def test_a_tap_that_gets_no_answer_fails_the_test(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    """So that no test that awaits ``tap`` can hang."""
    monkeypatch.setattr(sys.modules[__name__], "ANSWER_SECONDS", 0.01, raising=False)
    monkeypatch.setattr(
        setup.manager, "async_obstacle_photo", lambda _: asyncio.Event().wait()
    )
    began = time.perf_counter()
    with pytest.raises(TimeoutError):
        async with asyncio.timeout(1):  # only so that this test ends without it
            await tap(setup, 0)
    assert time.perf_counter() - began < 0.5


def photo_requests(setup: Setup) -> list[str]:
    """The pictures asked, without the capture question."""
    return [r for r in setup.robot.requests if r.startswith("photo")]


# Where the picture comes from.


async def test_a_saved_photo_is_answered_without_a_request(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await saved_first(setup)
    assert await answered(setup, 0) == "saved"
    assert setup.robot.requests == ["enabled", f"photo {IDS[0]}"]
    assert SAVED in caplog.messages


async def test_with_saving_on_the_photo_is_saved_first(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # Also without the capture question: the map says the robot took it.
    assert await answered(setup, 1) == "saved"
    # The collector goes on at once: its capture question follows.
    assert setup.robot.requests == [f"photo {IDS[1]}", "enabled"]
    assert setup.store.path(uid(1)) is not None
    assert setup.files() == [f"{uid(1)}.jpg"]
    assert ASKED in caplog.messages
    assert SAVED in caplog.messages
    # The collector does not ask for it again.
    assert await setup.poll() == [f"photo {IDS[0]}", f"photo {IDS[2]}"]
    assert await setup.poll() == []


@pytest.mark.parametrize("options", [OFF, {CONF_SAVE_PHOTOS: False}])
async def test_with_saving_off_nothing_is_written(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await answered(setup, 0) == "memory"
    assert setup.manager.photos.held(uid(0)) == PICTURE
    assert not setup.store.knows(uid(0))
    assert not setup.store._folder.exists()
    assert f"Obstacle photo of {SHORT} held in memory: saving off" in caplog.messages
    # Asked again, the picture in memory answers.
    assert await answered(setup, 0) == "memory"
    assert setup.robot.requests == [f"photo {IDS[0]}"]
    assert HELD in caplog.messages


@pytest.mark.parametrize("options", [OFF])
async def test_with_saving_off_the_store_is_not_written(
    setup: Setup, hass_storage: dict[str, Any]
) -> None:
    await tap(setup, 0)
    await setup.settle()
    assert STORE_KEY not in hass_storage


async def test_an_unreadable_index_keeps_the_photo_in_memory(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    with patch.object(PhotoStore, "readable", False):
        assert await answered(setup, 0) == "memory"
    assert not setup.store.knows(uid(0))
    assert (
        f"Obstacle photo of {SHORT} held in memory: index unreadable" in caplog.messages
    )


async def test_a_failed_write_keeps_the_photo_in_memory(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    with patch.object(PhotoStore, "async_add", AsyncMock(side_effect=OSError)):
        assert await answered(setup, 0) == "memory"
    assert f"Obstacle photo of {SHORT} held in memory: OSError" in caplog.messages
    # The picture came: no attempt is counted, and the row of timeouts ends.
    assert run(setup).attempts[VACUUM] == {}


async def test_a_deleted_photo_is_asked_again_into_memory(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = setup.robot.refs[:1]  # no other photo to follow
    assert await answered(setup, 0) == "saved"
    assert await setup.store.async_delete(uid(0))
    assert await answered(setup, 0) == "memory"
    assert photo_requests(setup) == [f"photo {IDS[0]}"] * 2
    assert setup.store.get(uid(0)) is None
    assert f"Obstacle photo of {SHORT} held in memory: known before" in (
        caplog.messages
    )


async def test_a_saved_entry_without_its_file_is_asked_into_memory(
    setup: Setup,
) -> None:
    setup.robot.refs = setup.robot.refs[:1]  # no other photo to follow
    assert await answered(setup, 0) == "saved"
    with patch.object(PhotoStore, "path", return_value=None):
        assert await answered(setup, 0) == "memory"
    assert photo_requests(setup) == [f"photo {IDS[0]}"] * 2


# What is held in memory.


@pytest.mark.parametrize("options", [OFF])
async def test_a_photo_in_memory_expires(setup: Setup) -> None:
    assert await answered(setup, 0) == "memory"
    setup.clock.now += PHOTO_HELD_SECONDS
    assert setup.manager.photos.held(uid(0)) == PICTURE
    setup.clock.now += 1
    assert setup.manager.photos.held(uid(0)) is None
    assert await answered(setup, 0) == "memory"
    assert setup.robot.requests == [f"photo {IDS[0]}"] * 2


@pytest.mark.parametrize("options", [OFF])
async def test_memory_holds_a_few_photos(setup: Setup) -> None:
    ids = [f"FAKEPHOTO-MEM{number}" for number in range(PHOTO_HELD_MAX + 1)]
    setup.robot.refs = [ObstaclePhotoRef(photo_id, 49) for photo_id in ids]
    for photo_id in ids:
        assert await setup.manager.async_obstacle_photo(photo_uid(photo_id)) == OK
        assert served(setup, photo_uid(photo_id)) == "memory"
    held = setup.manager.photos.held
    assert held(photo_uid(ids[0])) is None
    assert all(held(photo_uid(photo_id)) == PICTURE for photo_id in ids[1:])


@pytest.mark.parametrize("options", [OFF])
async def test_memory_is_emptied_by_a_stop(setup: Setup) -> None:
    assert await answered(setup, 0) == "memory"
    await setup.manager.async_stop()
    assert setup.manager.photos.held(uid(0)) is None


# Refused before any request.


async def test_an_obstacle_not_on_the_map_is_not_found(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    answer = await setup.manager.async_obstacle_photo(UNKNOWN)
    assert answer.error == "not_found"
    assert setup.robot.requests == []
    assert TAP.format("not found, not on the current map") in caplog.messages


async def test_an_unreadable_map_is_unavailable(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.map_error = RuntimeError(IDS[0])
    assert (await tap(setup, 0)).error == "unavailable"
    assert (
        TAP.format("unavailable, the map cannot be read: RuntimeError")
        in caplog.messages
    )


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ("last_update", "last core update failed"),
        ("no_trait", "robot has no obstacle photos"),
        ("other_channel", "library has another photo channel"),
    ],
)
async def test_unavailable(
    setup: Setup, caplog: pytest.LogCaptureFixture, change: str, reason: str
) -> None:
    if change == "last_update":
        setup.core.last_update_success = False
    elif change == "no_trait":
        setup.robot.supports_photos = False
    else:
        run(setup).unsupported = True
    assert (await tap(setup, 0)).error == "unavailable"
    assert setup.robot.requests == []
    assert TAP.format(f"unavailable, {reason}") in caplog.messages


async def test_a_stopped_manager_is_unavailable(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await setup.manager.async_stop()
    assert (await tap(setup, 0)).error == "unavailable"
    assert setup.robot.requests == []
    assert TAP.format("unavailable, stopping") in caplog.messages


async def test_a_tap_that_cannot_start_frees_the_request(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    with patch.object(
        setup.entry, "async_create_background_task", side_effect=RuntimeError
    ):
        assert (await tap(setup, 0)).error == "unavailable"
    assert TAP.format("unavailable, not started: RuntimeError") in caplog.messages
    assert run(setup).holder is None
    assert setup.manager._photo_task is None
    assert await answered(setup, 0) == "saved"


@pytest.mark.parametrize("options", [OFF])
async def test_a_tap_that_cannot_start_changes_nothing_else(setup: Setup) -> None:
    """The history fill goes on, and the update may still send a photo."""
    setup.robot.ids = [OLDER]
    assert await setup.hold("record") == [f"record {OLDER}"]
    fill = setup.manager._history_task
    with patch.object(
        setup.entry, "async_create_background_task", side_effect=RuntimeError
    ):
        assert (await tap(setup, 0)).error == "unavailable"
    assert setup.manager._history_task is fill
    assert not setup.manager._photo_sent
    await setup.release()


@pytest.mark.parametrize("options", [OFF])
async def test_a_tap_that_sends_nothing_changes_nothing_else(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """The library has another photo channel, which it says at once: no request
    was started, so the history fill goes on and the update may still send one."""
    setup.robot.ids = [OLDER]
    assert await setup.hold("record") == [f"record {OLDER}"]
    fill = setup.manager._history_task
    with patch.object(setup.robot, "photo", AsyncMock(side_effect=PhotosUnsupported())):
        assert (await tap(setup, 0)).error == "unavailable"
    assert setup.manager._history_task is fill
    assert not setup.manager._photo_sent
    assert run(setup).holder is None
    assert not any("Abandoning" in message for message in caplog.messages)
    assert (
        f"Obstacle photo request of {SHORT} not sent: library has another photo "
        "channel" in caplog.messages
    )
    await setup.release()


@pytest.mark.parametrize("options", [OFF])
async def test_a_tap_is_busy_while_a_live_read_waits_for_a_fill(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """The live read waited for the fill: a tap must not start its wait anew."""
    setup.robot.current = make_timeline(1, BASE)
    assert await setup.poll(ACTIVE) == ["live"]
    setup.robot.ids = [OLDER]
    assert await setup.hold("record", values=ACTIVE) == ["live", f"record {OLDER}"]
    fill = setup.manager._history_task
    assert await setup.poll(ACTIVE, seconds=16) == []
    assert "Live timeline of ...1234 waits for the record request" in caplog.messages
    assert (await tap(setup, 0)).error == "busy"
    assert TAP.format("busy, a live read waits") in caplog.messages
    assert setup.manager._history_task is fill
    assert await setup.release() == ["live"]


# What the robot answers, counted as the collector counts it.


async def test_an_error_answer_is_no_photo_and_counts_an_attempt(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["photo"] = [PhotoRefused("an error answer")]
    assert (await tap(setup, 0)).error == "no_photo"
    assert run(setup).attempts[VACUUM] == {uid(0): 1}
    assert TAP.format("no photo, the robot gave none") in caplog.messages
    failed = f"Obstacle photo of {SHORT} failed: code 49, PhotoRefused"
    assert failed in caplog.messages
    assert await answered(setup, 0) == "saved"


async def test_a_request_failed_on_our_side_is_busy_and_counts_nothing(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["photo"] = [ValueError(IDS[0])]
    answer = await tap(setup, 0)
    assert answer.error == "busy"
    assert answer.reason == "the request failed: ValueError"
    assert run(setup).attempts[VACUUM] == {}
    assert run(setup).pauses[VACUUM].row == 0
    assert await answered(setup, 0) == "saved"


@pytest.mark.parametrize("empty", [b"", PhotoMissing("an empty answer")])
async def test_an_empty_picture_is_no_photo_and_given_up(
    setup: Setup, empty: bytes | Exception
) -> None:
    answer = (
        AsyncMock(side_effect=empty)
        if isinstance(empty, Exception)
        else (AsyncMock(return_value=empty))
    )
    with patch.object(setup.robot, "photo", answer):
        assert (await tap(setup, 0)).error == "no_photo"
    # None means none: given up at once, also for the next tap.
    assert run(setup).attempts[VACUUM] == {uid(0): PHOTO_MAX_ATTEMPTS}
    assert not setup.store.knows(uid(0))
    assert setup.manager.photos.held(uid(0)) is None
    assert (await tap(setup, 0)).error == "no_photo"
    assert setup.robot.requests == []


async def test_a_timeout_is_busy_and_the_photo_is_asked_again(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["photo"] = [PhotoTimeout()]
    answer = await tap(setup, 0)
    assert answer.error == "busy"
    assert answer.reason == "the robot did not answer"
    assert run(setup).attempts[VACUUM] == {}
    assert run(setup).pauses[VACUUM].row == 1
    assert f"Obstacle photo of {SHORT} given up: code 49" not in caplog.messages
    # Not given up: another tap asks at once, outside a pause.
    assert (await tap(setup, 0)).error is None
    assert setup.robot.requests == [f"photo {IDS[0]}"] * 2


async def test_a_photo_given_up_by_the_collector_is_not_asked(setup: Setup) -> None:
    run(setup).attempts[VACUUM][uid(0)] = PHOTO_MAX_ATTEMPTS
    assert (await tap(setup, 0)).error == "no_photo"
    assert setup.robot.requests == []


async def test_a_library_with_another_channel_is_noted(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["photo"] = [PhotosUnsupported()]
    # Nothing was asked: nothing about the photo, the library cannot ask.
    assert (await tap(setup, 0)).error == "unavailable"
    assert (
        TAP.format("unavailable, library has another photo channel") in caplog.messages
    )
    assert TAP.format("no photo, the robot gave none") not in caplog.messages
    assert run(setup).unsupported
    assert run(setup).attempts[VACUUM] == {}
    assert (await tap(setup, 1)).error == "unavailable"


@pytest.mark.parametrize("options", [OFF, {CONF_SAVE_PHOTOS: True}])
async def test_a_delivered_picture_ends_the_row_of_timeouts(setup: Setup) -> None:
    setup.manager.photos.note_timeout()
    with patch.object(PhotoStore, "async_add", AsyncMock(side_effect=OSError)):
        assert (await tap(setup, 0)).error is None
    assert run(setup).pauses[VACUUM].row == 0
    assert run(setup).pauses[VACUUM].proofs == 1


# One request in flight per vacuum, and one photo request in the run.


async def test_busy_while_a_live_read_is_in_flight(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.hold("live", values=ACTIVE) == ["live"]
    assert (await tap(setup, 0)).error == "busy"
    assert TAP.format("busy, timeline request in flight") in caplog.messages
    assert await setup.release() == ["enabled"]
    assert setup.robot.requests == ["live", "enabled"]


@pytest.mark.parametrize("options", [OFF])
async def test_busy_while_a_record_asked_on_demand_is_in_flight(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.ids = [OLDER]
    with patch.object(setup.manager.history, "async_next_due", return_value=None):
        assert await setup.poll() == []
    setup.robot.held = {"record"}
    setup.robot.gate = asyncio.Event()
    record = asyncio.ensure_future(setup.manager.async_get_record(OLDER))
    await steps()
    assert (await tap(setup, 0)).error == "busy"
    assert (
        TAP.format("busy, record request asked on demand in flight") in caplog.messages
    )
    await setup.release()
    async with asyncio.timeout(ANSWER_SECONDS):
        assert (await record) is not None
    assert setup.robot.requests == [f"record {OLDER}", f"timeline {OLDER}"]


async def test_busy_while_the_collector_asks_for_another_photo(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    assert (await tap(setup, 1)).error == "busy"
    assert TAP.format("busy, obstacle photo request in flight") in caplog.messages
    await setup.release()


async def test_busy_while_the_capture_is_asked(setup: Setup) -> None:
    assert await setup.hold("enabled") == ["enabled"]
    assert (await tap(setup, 0)).error == "busy"
    await setup.release()


async def test_a_tap_waits_for_the_collector_asking_the_same_photo(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    waiting = asyncio.ensure_future(tap(setup, 0))
    await steps()
    assert not waiting.done()
    assert SAME in caplog.messages
    setup.robot.refs = []  # no photo to follow this one
    await setup.release()
    assert await answer_of(waiting) == OK
    assert served(setup, uid(0)) == "saved"
    assert setup.robot.requests == ["enabled", f"photo {IDS[0]}"]


async def test_a_tap_waits_for_a_collector_job_that_failed(setup: Setup) -> None:
    setup.robot.errors["photo"] = [PhotoRefused("an error answer")]
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    waiting = asyncio.ensure_future(tap(setup, 0))
    await steps()
    await setup.release()
    assert (await answer_of(waiting)).error == "no_photo"


@pytest.mark.parametrize(
    ("added", "readable", "why"),
    [
        (AsyncMock(side_effect=OSError), True, "OSError"),
        (AsyncMock(return_value=False), True, "known before"),
        (AsyncMock(return_value=False), False, "index unreadable"),
    ],
)
async def test_a_tap_waiting_for_the_collector_gets_a_picture_not_saved(
    setup: Setup,
    added: AsyncMock,
    readable: bool,
    why: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The write failed, the photo was deleted meanwhile, or the index became
    unreadable: the picture came."""
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    waiting = asyncio.ensure_future(tap(setup, 0))
    await steps()
    setup.robot.refs = []  # no photo to follow this one
    with (
        patch.object(PhotoStore, "async_add", added),
        patch.object(PhotoStore, "readable", readable),
    ):
        await setup.release()
    assert await answer_of(waiting) == OK
    assert served(setup, uid(0)) == "memory"
    assert setup.robot.requests == ["enabled", f"photo {IDS[0]}"]
    assert f"Obstacle photo of {SHORT} held in memory: {why}" in caplog.messages


@pytest.mark.parametrize("options", [OFF])
async def test_two_taps_on_one_photo_send_one_request(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    first = await tap_held(setup, 0)
    other = asyncio.ensure_future(tap(setup, 0))
    await steps()
    assert setup.robot.requests == [f"photo {IDS[0]}"]
    assert caplog.messages.count(SAME) == 1
    await setup.release()
    assert await answer_of(first) == OK
    assert await answer_of(other) == OK
    assert served(setup, uid(0)) == "memory"
    assert setup.robot.requests == [f"photo {IDS[0]}"]


@pytest.mark.parametrize("options", [OFF])
async def test_a_caller_that_goes_away_cancels_nothing(setup: Setup) -> None:
    """A closed websocket: another card may wait for the same photo."""
    first = await tap_held(setup, 0)
    other = asyncio.ensure_future(tap(setup, 0))
    await steps()
    first.cancel()
    await steps()
    assert first.cancelled()
    task = setup.manager._photo_task
    assert task is not None
    assert not task.done()
    await setup.release()
    assert await answer_of(other) == OK
    assert served(setup, uid(0)) == "memory"


async def test_a_tap_on_another_vacuums_request_is_busy_and_not_queued(
    setup: Setup, second: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    waiting = dict(run(setup).waiting)
    assert (await tap(second, 0)).error == "busy"
    assert run(setup).waiting == waiting
    assert (
        "Obstacle photo tap of ...5678: busy, the photo request of another vacuum"
        in caplog.messages
    )
    # The refused tap holds the first vacuum's next photo back in no way.
    assert await setup.release() == [f"photo {IDS[1]}", f"photo {IDS[2]}"]


async def test_a_tap_does_not_jump_a_vacuum_waiting_for_its_turn(
    setup: Setup, second: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    # The second vacuum's collector is refused and waits for its turn.
    assert await second.poll(settle=False) == []
    await setup.release()
    assert (await tap(setup, 1)).error == "busy"
    assert TAP.format("busy, another vacuum's turn") in caplog.messages
    assert await second.poll() == ["enabled"]
    assert await answered(setup, 1) == "saved"


async def test_a_photo_of_the_list_without_photos_is_found(setup: Setup) -> None:
    """A map without the list with photos: the payload took the plain one."""
    photo_id = "FAKEPHOTO-PLAIN"
    item = MapObstacle(photo_id, photo_uid(photo_id), "k", 49, 80, 0.5, 0.5)
    other = MapObstacle(None, None, "o", 49, None, 0.2, 0.2)
    setup.robot.refs = []
    setup.manager.live = replace(
        setup.manager.live, obstacles=MapObstacles(10, 10, (other, item))
    )
    assert await setup.manager.async_obstacle_photo(photo_uid(photo_id)) == OK
    assert served(setup, photo_uid(photo_id)) == "saved"
    assert setup.robot.requests == [f"photo {photo_id}"]
    assert setup.store.get(photo_uid(photo_id)).accuracy == 80
    assert (await setup.manager.async_obstacle_photo(UNKNOWN)).error == "not_found"


# What a tap does to the other requests.


@pytest.mark.parametrize("options", [OFF])
async def test_a_tap_abandons_a_history_fill(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.ids = [OLDER]
    assert await setup.hold("record") == [f"record {OLDER}"]
    assert await answered(setup, 0) == "memory"
    assert (
        f"Abandoning the record request of {SHORT}: obstacle photo tap"
        in caplog.messages
    )
    assert setup.manager._history_task is None
    assert await setup.release() == []
    # Home Assistant does not wait for a task that is being cancelled.
    await steps()
    assert await setup.poll() == [f"record {OLDER}"]


async def test_a_refused_tap_abandons_no_history_fill(
    setup: Setup, second: Setup
) -> None:
    second.robot.ids = [OLDER]
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    second.robot.held = {"record"}
    second.robot.gate = asyncio.Event()
    assert await second.poll() == [f"record {OLDER}"]
    assert (await tap(second, 0)).error == "busy"
    assert second.manager._history_task is not None
    second.robot.gate.set()
    await setup.release()


@pytest.mark.parametrize("options", [OFF])
async def test_a_live_read_waits_for_a_tap_and_runs_after_it(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    tapped = await tap_held(setup, 0)
    assert await setup.poll(ACTIVE, seconds=5) == []
    assert await setup.poll(ACTIVE, seconds=25) == []  # 30 s: still waits
    assert caplog.messages.count(WAITS) == 1
    assert await setup.release() == ["live"]
    assert await answer_of(tapped) == OK
    assert served(setup, uid(0)) == "memory"


@pytest.mark.parametrize("options", [OFF])
async def test_a_live_read_waits_for_an_old_tap(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    tapped = await tap_held(setup, 0)
    assert await setup.poll(ACTIVE, seconds=31) == []
    assert setup.manager._photo_task is not None
    assert not any("Abandoning" in message for message in caplog.messages)
    assert await setup.release() == ["live"]
    assert await answer_of(tapped) == OK


@pytest.mark.parametrize("options", [OFF])
async def test_a_forced_read_abandons_a_tap(setup: Setup) -> None:
    tapped = await tap_held(setup, 0)
    await setup.manager.async_refresh_live(force=True)
    assert (await answer_of(tapped)).error == "busy"
    await setup.release()


@pytest.mark.parametrize("options", [OFF])
async def test_a_record_asked_on_demand_abandons_a_tap(setup: Setup) -> None:
    setup.robot.ids = [OLDER]
    with patch.object(setup.manager.history, "async_next_due", return_value=None):
        assert await setup.poll() == []
    tapped = await tap_held(setup, 0)
    record = await setup.manager.async_get_record(OLDER)
    assert record is not None
    assert (await answer_of(tapped)).error == "busy"
    await setup.release()


@pytest.mark.parametrize("options", [OFF])
async def test_a_stop_makes_a_waiting_tap_unavailable(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    tapped = await tap_held(setup, 0)
    await setup.manager.async_stop()
    assert (await answer_of(tapped)).error == "unavailable"
    assert setup.manager._photo_task is None
    assert setup.manager._photo_uid is None
    setup.robot.gate.set()


async def test_an_answered_tap_is_followed_by_the_collector_at_once(
    setup: Setup,
) -> None:
    assert await answered(setup, 0) == "saved"
    await setup.settle()
    # The capture question, which goes before the next photo.
    assert setup.robot.requests == [f"photo {IDS[0]}", "enabled"]


async def test_a_tap_during_a_clean(setup: Setup) -> None:
    setup.robot.current = make_timeline(1, BASE)
    assert await setup.poll(ACTIVE) == ["live", "enabled"]
    assert await answered(setup, 1) == "saved"


async def test_logs_hold_no_photo_id_nor_picture(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["photo"] = [ValueError(IDS[0]), PhotoTimeout(IDS[1])]
    for index in (0, 1, 2, 2):
        await tap(setup, index)
    await setup.manager.async_obstacle_photo(UNKNOWN)
    assert ASKED in caplog.messages
    for photo_id in IDS:
        assert photo_id not in caplog.text
        assert photo_uid(photo_id) not in caplog.text
    assert UNKNOWN not in caplog.text
    assert "\\xff" not in caplog.text
