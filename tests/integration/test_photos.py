"""Collecting the obstacle photos: one request at a time, after the others."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.components.roborock.coordinator import (
    RoborockDataUpdateCoordinator,
)
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard import photos as photos_module
from custom_components.roborock_dashboard.const import (
    CONF_HISTORY_KEYS,
    CONF_PHOTO_DAYS,
    CONF_PHOTO_KEYS,
    CONF_SAVE_PHOTOS,
    DOMAIN,
    HISTORY_YIELD_SECONDS,
    PHOTO_TURN_SECONDS,
)
from custom_components.roborock_dashboard.history_file import history_store_key
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import (
    ObstaclePhotoRef,
    photo_uid,
)
from custom_components.roborock_dashboard.photo_store import (
    PhotoStore,
    vacuum_hash,
)
from custom_components.roborock_dashboard.photos import PhotoRun
from custom_components.roborock_dashboard.request_pause import RequestPause
from custom_components.roborock_dashboard.source import (
    PhotoMissing,
    PhotoRefused,
    PhotosUnsupported,
    PhotoTimeout,
)
from tests import photo_helpers
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_properties_api,
    make_timeline,
)
from tests.photo_robot import (
    DAY,
    DUID,
    DUID_2,
    IDS,
    OLDER,
    PICTURE,
    SHORT,
    STATUS,
    VACUUM,
    WAITS,
    WAITS_FOR_OTHER,
    WALL,
    Setup,
    saved_first,
    uid,
)
from tests.timeline_helpers import BASE

PACKAGE = "custom_components.roborock_dashboard"
PHOTOS = [f"photo {photo_id}" for photo_id in IDS]
PAUSED = f"Photo and map requests of {SHORT} paused for {{}} after {{}} timeouts"
RESUMED = f"Photo and map requests of {SHORT} resumed: {{}}"
PROBE = f"Photo and map requests of {SHORT}: the probe goes: {{}}"
AGAIN = f"Obstacle photo of {SHORT} asked again in {{}} while it is on the map: code 49"


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.mark.parametrize("options", [{}, {CONF_SAVE_PHOTOS: False}])
async def test_saving_off_sends_nothing(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    for _ in range(3):
        assert await setup.poll() == []
    assert caplog.messages.count(STATUS.format("off")) == 1
    assert STATUS.format("on") not in caplog.messages


async def test_without_the_feature_sends_nothing(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.supports_photos = False
    for _ in range(3):
        assert await setup.poll() == []
    assert caplog.messages.count(STATUS.format("not supported")) == 1


async def test_an_unreadable_store_sends_nothing(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    with patch.object(PhotoStore, "readable", False):
        for _ in range(3):
            assert await setup.poll() == []
    assert caplog.messages.count(STATUS.format("store unreadable")) == 1
    assert await setup.poll() == ["enabled"]
    assert caplog.messages.count(STATUS.format("on")) == 1


async def test_one_job_per_photo(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    assert setup.manager.photos.next_job() == ("photo", setup.robot.refs[0])
    assert await setup.poll() == PHOTOS
    # A saved photo gets no second job.
    assert setup.manager.photos.next_job() is None
    assert await setup.poll() == []
    assert [photo.uid for photo in setup.store.photos()] == [uid(0), uid(1), uid(2)]
    assert setup.store.get(uid(0)).seen == int(WALL)
    assert caplog.messages.count(STATUS.format("on")) == 1
    assert f"Obstacle photo of {SHORT} saved: code 49, accuracy None" in caplog.messages
    assert "Obstacle photo capture of ...1234: on (asked)" in caplog.messages


async def test_a_failing_photo_does_not_hold_back_the_others(setup: Setup) -> None:
    setup.robot.errors["photo"] = [PhotoRefused("an error answer")]
    assert await setup.poll() == ["enabled"]
    # The failed one again after the others.
    assert await setup.poll() == [*PHOTOS, PHOTOS[0]]
    assert setup.store.knows(uid(0))


async def test_a_library_with_another_channel_is_asked_once(
    setup: Setup, second: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    status = STATUS.format("library has another photo channel")
    setup.robot.errors["photo"] = [PhotosUnsupported()]
    heard: list[bool] = []
    setup.manager.photos.add_listener(
        lambda: heard.append(setup.manager.photos.supported)
    )
    assert setup.manager.photos.supported is True
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]
    # For the tab, a vacuum without photo support now.
    assert heard == [False]
    for _ in range(3):
        assert await setup.poll(seconds=700) == []
    assert setup.manager.photos.next_job() is None
    assert caplog.messages.count(status) == 1
    assert (
        f"Obstacle photo of {SHORT} failed: code 49, PhotosUnsupported"
        in caplog.messages
    )
    saved = f"Obstacle photo of {SHORT} saved: code 49, accuracy None"
    assert saved not in caplog.messages
    # No attempt of the photo, and no timeout.
    run = setup.hass.data[photos_module.PHOTO_RUN]
    assert run.attempts[VACUUM] == {}
    assert run.pauses[VACUUM].row == 0
    # The library is the same for every vacuum, and after a reload.
    assert await second.poll() == []
    await setup.reload()
    assert await setup.poll() == []


TAB_QUESTION = (
    "Obstacle photo capture of ...1234 is asked for the Photos tab: "
    "no photo saved and none to fetch"
)


async def test_without_photos_the_capture_is_asked_for_the_tab(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # With capture off in the app the map has no photos.
    setup.robot.refs = []
    setup.robot.enabled = False
    heard: list[bool] = []
    setup.manager.photos.add_listener(
        lambda: heard.append(setup.manager.photos.capture_off)
    )
    assert await setup.poll() == ["enabled"]
    assert setup.manager.photos.capture_off is True
    assert heard == [True]
    # No more often than the capture question always is.
    assert await setup.poll(seconds=300) == []
    assert await setup.poll(seconds=300) == []
    assert await setup.poll(seconds=1) == ["enabled"]
    assert caplog.messages.count(TAB_QUESTION) == 1
    assert heard == [True]


async def test_with_a_saved_photo_nothing_is_asked_for_the_tab(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = setup.robot.refs[:1]
    await saved_first(setup)
    for _ in range(3):
        assert await setup.poll(seconds=700) == []
    assert TAB_QUESTION not in caplog.messages


def failing_once(setup: Setup, result: Any):
    """The store's next save raises or returns ``result``; later ones are real."""
    add = setup.store.async_add
    calls: list[None] = []

    async def once(*args: Any) -> bool:
        calls.append(None)
        if len(calls) > 1:
            return await add(*args)
        if isinstance(result, Exception):
            raise result
        return result

    return patch.object(setup.store, "async_add", once)


def pause_of(setup: Setup) -> RequestPause:
    return setup.hass.data[photos_module.PHOTO_RUN].pauses[VACUUM]


async def test_the_tab_question_waits_for_the_end_of_a_step(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = []
    for _ in range(3):
        setup.manager.photos.note_timeout()
    assert await setup.poll(seconds=299) == []
    # The step is over: the question may go, but its answer is no sign that
    # MQTT works, so the pause stays.
    assert await setup.poll(seconds=1) == ["enabled"]
    assert RESUMED.format("pause over") in caplog.messages
    assert pause_of(setup).paused
    assert pause_of(setup).level == 0
    assert RESUMED.format("answered") not in caplog.messages
    # A photo answered (here for a tap) ends it.
    setup.robot.refs = [ObstaclePhotoRef(IDS[0], 49)]
    assert (await setup.manager.async_obstacle_photo(uid(0))).error is None
    assert not pause_of(setup).paused
    assert RESUMED.format("answered") in caplog.messages


async def test_no_tab_question_while_a_photo_waits_to_be_asked_again(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = setup.robot.refs[:1]
    setup.robot.errors["photo"] = [PhotoTimeout()]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]
    # Nothing is saved and no photo is due, but one is on the map.
    assert await setup.poll(seconds=100) == []
    assert TAB_QUESTION not in caplog.messages
    assert pause_of(setup).row == 1  # no answer of the tab's question broke it
    assert await setup.poll(seconds=600) == ["enabled"]  # before the photo
    assert await setup.poll() == [f"photo {IDS[0]}"]
    assert TAB_QUESTION not in caplog.messages


async def test_an_answered_tab_question_breaks_the_row_of_timeouts(
    setup: Setup,
) -> None:
    """Asked while nothing is saved, its timeouts days apart pause nothing."""
    pause = pause_of(setup)
    setup.robot.refs = []
    setup.robot.errors["enabled"] = [
        PhotoTimeout(),
        PhotoTimeout(),
        None,
        PhotoTimeout(),
    ]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll(seconds=601) == ["enabled"]
    assert pause.row == 2
    assert await setup.poll(seconds=601) == ["enabled"]
    assert pause.row == 0
    assert await setup.poll(seconds=601) == ["enabled"]
    assert pause.row == 1
    assert not pause.paused


async def test_capture_off_is_kept_through_a_failed_question(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.enabled = False
    heard: list[bool] = []
    setup.manager.photos.add_listener(
        lambda: heard.append(setup.manager.photos.capture_off)
    )
    assert await setup.poll() == ["enabled"]
    setup.robot.errors["enabled"] = [ValueError()]
    assert await setup.poll(seconds=601) == ["enabled"]
    assert "Obstacle photo capture of ...1234: ValueError" in caplog.messages
    # The last real answer stands, and no photo is asked meanwhile.
    assert setup.manager.photos.capture_off is True
    assert await setup.poll() == []
    assert await setup.poll(seconds=601) == ["enabled"]
    assert heard == [True]


async def test_capture_off_asks_for_no_photo(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.enabled = False
    # What it knows is told on change, for the tab of the card.
    heard: list[bool] = []
    remove = setup.manager.photos.add_listener(
        lambda: heard.append(setup.manager.photos.capture_off)
    )
    assert setup.manager.photos.capture_off is False  # not known yet
    assert await setup.poll() == ["enabled"]
    assert await setup.poll(seconds=300) == []
    assert await setup.poll(seconds=300) == []  # 600 s: not more than that
    assert await setup.poll(seconds=1) == ["enabled"]  # still off
    assert caplog.messages.count("Obstacle photo capture of ...1234: off (asked)") == 1
    assert heard == [True]
    setup.robot.enabled = True
    assert await setup.poll(seconds=601) == ["enabled"]
    assert await setup.poll() == PHOTOS
    assert heard == [True, False]
    remove()
    remove()  # harmless again


async def test_a_failing_capture_listener_is_logged(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    def broken() -> None:
        raise RuntimeError

    setup.manager.photos.add_listener(broken)
    setup.robot.enabled = False
    assert await setup.poll() == ["enabled"]
    assert "Obstacle photo capture of ...1234: a listener failed: RuntimeError" in (
        caplog.messages
    )


async def test_a_failed_capture_check_is_asked_again_later(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["enabled"] = [ValueError()]
    heard: list[bool] = []
    setup.manager.photos.add_listener(lambda: heard.append(True))
    assert await setup.poll() == ["enabled"]
    assert "Obstacle photo capture of ...1234: ValueError" in caplog.messages
    # Not known before, not known now: nobody is told.
    assert heard == []
    assert await setup.poll() == []
    assert await setup.poll(seconds=600) == ["enabled"]
    assert await setup.poll() == PHOTOS


async def test_a_capture_check_timeout_counts(setup: Setup) -> None:
    setup.robot.errors["enabled"] = [PhotoTimeout()]
    setup.robot.errors["photo"] = [PhotoTimeout()]
    assert await setup.poll() == ["enabled"]
    # Asked before a photo fetch, its answer resets nothing.
    assert await setup.poll(seconds=601) == ["enabled"]
    assert pause_of(setup).row == 1
    assert await setup.poll() == [f"photo {IDS[0]}"]
    assert pause_of(setup).row == 2


async def test_a_success_between_timeouts_resets_the_count(setup: Setup) -> None:
    setup.robot.errors["photo"] = [PhotoTimeout(), None, PhotoTimeout()]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]  # times out
    # Saved, so the next goes at once and times out.
    assert await setup.poll() == [f"photo {IDS[1]}", f"photo {IDS[2]}"]
    # The two that timed out wait for their turn again, and nothing pauses.
    assert await setup.poll() == []
    assert pause_of(setup).row == 1
    assert not pause_of(setup).paused


async def test_a_photo_that_times_out_is_asked_again_while_on_the_map(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    every = setup.robot.refs
    setup.robot.refs = every[:2]
    # The first photo does not answer at first; the second one does.
    setup.robot.errors["photo"] = [PhotoTimeout(), None, PhotoTimeout()]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]
    assert await setup.poll() == [f"photo {IDS[1]}"]
    assert setup.store.knows(uid(1))
    # Five minutes after its timeout, then ten after the next one.
    assert await setup.poll(seconds=269) == []
    assert await setup.poll(seconds=1) == [f"photo {IDS[0]}"]
    assert await setup.poll(seconds=599) == []
    # The capture answer is old by then: asked first, outside a pause.
    assert await setup.poll(seconds=1) == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]
    assert setup.store.knows(uid(0))
    assert caplog.messages.count(AGAIN.format("5 min")) == 1
    assert caplog.messages.count(AGAIN.format("10 min")) == 1
    assert f"Obstacle photo of {SHORT} given up: code 49" not in caplog.messages
    assert pause_of(setup).photo_retries == {}


async def test_a_photo_that_timed_out_is_not_asked_once_gone_from_the_map(
    setup: Setup,
) -> None:
    every = setup.robot.refs
    setup.robot.refs = every[:1]
    setup.robot.errors["photo"] = [PhotoTimeout()]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]
    assert uid(0) in pause_of(setup).photo_retries
    setup.robot.refs = every[1:2]  # another map
    assert await setup.poll(seconds=400) == [f"photo {IDS[1]}"]
    assert pause_of(setup).photo_retries == {}
    assert setup.robot.requests.count(f"photo {IDS[0]}") == 1


async def test_a_photo_the_robot_has_none_of_is_given_up_at_once(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    every = setup.robot.refs
    setup.robot.refs = every[:1]
    setup.robot.errors["photo"] = [PhotoTimeout(), PhotoMissing()]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]  # times out
    assert await setup.poll(seconds=300) == [f"photo {IDS[0]}"]  # none
    assert caplog.messages.count(f"Obstacle photo of {SHORT} given up: code 49") == 1
    # The answer came over MQTT: the row ends, and it counts as a sign.
    assert pause_of(setup).row == 0
    assert pause_of(setup).proofs == 1
    assert pause_of(setup).photo_retries == {}
    for _ in range(2):
        assert await setup.poll(seconds=2000) == ["enabled"]  # for the tab only
    await setup.reload()  # given up for the run
    assert setup.manager.photos.given_up(uid(0))


async def test_a_photo_is_given_up_after_three_failures(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    every = setup.robot.refs
    setup.robot.refs = every[:1]
    setup.robot.errors["photo"] = [PhotoRefused("an error answer")] * 3
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [PHOTOS[0]] * 3
    assert await setup.poll() == []
    failed = f"Obstacle photo of {SHORT} failed: code 49, PhotoRefused"
    assert caplog.messages.count(failed) == 3
    assert caplog.messages.count(f"Obstacle photo of {SHORT} given up: code 49") == 1
    await setup.reload()  # the attempts are counted for the run
    # Nothing to fetch and no photo saved: asked for the Photos tab only.
    assert await setup.poll() == ["enabled"]
    setup.robot.refs = every
    assert await setup.poll() == PHOTOS[1:]


async def test_a_photo_that_cannot_be_written_counts_an_attempt(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """The robot answered: a failed write counts an attempt, as an error answer."""
    setup.robot.refs = setup.robot.refs[:2]
    assert await setup.poll() == ["enabled"]
    with failing_once(setup, OSError()):
        assert await setup.poll() == [PHOTOS[0], PHOTOS[1], PHOTOS[0]]
    assert f"Obstacle photo of {SHORT} failed: code 49, OSError" in caplog.messages
    assert AGAIN.format("5 min") not in caplog.messages
    assert setup.hass.data[photos_module.PHOTO_RUN].attempts[VACUUM] == {uid(0): 1}
    assert setup.store.knows(uid(0))


async def test_a_photo_the_store_did_not_save_is_not_called_saved(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["photo"] = [PhotoTimeout(), None, PhotoTimeout()]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]  # times out
    # Not saved, so asked again at once; that request times out.
    with failing_once(setup, False):
        assert await setup.poll() == [PHOTOS[1], PHOTOS[1]]
    not_saved = f"Obstacle photo of {SHORT} not saved: already known or no store"
    assert not_saved in caplog.messages
    saved = f"Obstacle photo of {SHORT} saved: code 49, accuracy None"
    assert saved not in caplog.messages
    # No attempt of that photo; the picture came, which ends the row of
    # timeouts as a saved one does (else it would be two now): a tap may be
    # given it from memory.
    run = setup.hass.data[photos_module.PHOTO_RUN]
    assert run.attempts[VACUUM] == {}
    assert run.pauses[VACUUM].row == 1


async def test_a_photo_that_came_but_could_not_be_written_ends_the_timeouts(
    setup: Setup,
) -> None:
    setup.robot.errors["photo"] = [PhotoTimeout(), None, PhotoTimeout()]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]  # times out
    with failing_once(setup, OSError()):
        assert await setup.poll() == PHOTOS[1:]  # the next one times out
    # The failed write counts an attempt of that photo, and the picture came,
    # which ended the row: else it would be two now.
    run = setup.hass.data[photos_module.PHOTO_RUN]
    assert run.attempts[VACUUM] == {uid(1): 1}
    assert uid(1) not in run.pauses[VACUUM].photo_retries
    assert run.pauses[VACUUM].row == 1
    assert run.pauses[VACUUM].proofs == 1


async def test_expired_photo_on_the_map_is_not_fetched_again(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = setup.robot.refs[:1]
    await saved_first(setup)
    setup.clock.wall += 7 * DAY + 1
    assert await setup.poll() == []
    assert f"Obstacle photos of {SHORT}: 1 expired" in caplog.messages
    assert setup.store.photos() == []
    assert setup.files() == []
    # Only the question for the Photos tab, as no photo is saved any more.
    for _ in range(2):
        assert await setup.poll(seconds=700) == ["enabled"]


@pytest.mark.parametrize("options", [{CONF_PHOTO_DAYS: 2}])
async def test_photos_expire_also_with_saving_off(setup: Setup) -> None:
    await setup.store.async_add(uid(0), 49, PICTURE, WALL)
    assert await setup.poll() == []
    assert setup.store.knows(uid(0))
    setup.clock.wall += 2 * DAY + 1
    assert await setup.poll() == []
    assert setup.store.photos() == []


@pytest.mark.parametrize("options", [{CONF_SAVE_PHOTOS: True, CONF_PHOTO_DAYS: 2}])
async def test_the_start_expires_old_photos(setup: Setup) -> None:
    await setup.store.async_add(uid(0), 49, PICTURE, WALL - 3 * DAY)
    await setup.reload()
    assert setup.store.photos() == []


async def test_live_read_waits_for_the_photo_and_runs_after_it(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    caplog.clear()
    assert await setup.poll(ACTIVE, seconds=5) == []
    assert await setup.poll(ACTIVE, seconds=25) == []  # 30 s: still waits
    assert caplog.messages.count(WAITS) == 1
    # The live read, then the next photo at once.
    assert await setup.release() == ["live", *PHOTOS[1:]]
    assert setup.store.knows(uid(0))


async def test_live_read_waits_for_an_old_photo_job(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """However old: the library ends the request, a photo abandoned may be lost."""
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    assert await setup.poll(ACTIVE, seconds=HISTORY_YIELD_SECONDS + 1) == []
    assert await setup.poll(ACTIVE, seconds=300) == []
    assert setup.manager._photo_task is not None
    assert caplog.messages.count(WAITS) == 1
    assert not [m for m in caplog.messages if m.startswith("Abandoning")]
    # The live read goes before the next photo.
    assert await setup.release() == ["live", f"photo {IDS[1]}", f"photo {IDS[2]}"]
    assert setup.store.knows(uid(0))


def test_only_the_holder_releases_the_photo_job() -> None:
    run = PhotoRun()
    token = run.claim("a", 0.0)
    assert token is not None
    run.release(object())
    assert run.claim("b", 1.0) is None
    run.release(token)
    assert run.claim("b", 2.0) is not None


def test_the_vacuum_that_waited_longest_goes_first() -> None:
    run = PhotoRun()
    held = run.claim("a", 0.0)
    assert held is not None
    assert run.claim("c", 1.0) is None
    assert run.claim("b", 2.0) is None
    assert run.claim("c", 3.0) is None  # asking again keeps the place
    run.release(held)
    assert run.claim("b", 4.0) is None
    first = run.claim("c", 5.0)
    assert first is not None
    run.release(first)
    assert run.claim("b", 6.0) is not None


def test_a_waiter_exactly_the_turn_old_still_counts() -> None:
    run = PhotoRun()
    held = run.claim("a", 0.0)
    assert held is not None
    assert run.claim("b", 1.0) is None
    run.release(held)
    assert run.claim("c", 1.0 + PHOTO_TURN_SECONDS) is None
    assert run.claim("b", 1.0 + PHOTO_TURN_SECONDS) is not None


async def test_forced_read_cancels_the_photo(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    await setup.manager.async_refresh_live(force=True)
    assert setup.robot.requests[-1] == "live"
    assert (
        f"Abandoning the obstacle photo request of {SHORT}: timeline read"
        in caplog.messages
    )
    assert setup.manager._photo_task is None


async def test_photo_waits_for_live_and_history(setup: Setup) -> None:
    refs, setup.robot.refs = setup.robot.refs, []
    assert await setup.poll() == ["enabled"]  # for the Photos tab
    setup.robot.ids = [OLDER]
    assert await setup.hold("record") == [f"record {OLDER}"]
    setup.robot.refs = refs[:1]
    assert await setup.poll(seconds=5) == []
    # The photo that waited goes when the history's request ends, and the
    # history's next request after it.
    assert await setup.release() == [PHOTOS[0], f"timeline {OLDER}"]


async def test_photo_after_a_held_live_read(setup: Setup) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("live", values=ACTIVE) == ["live"]
    assert await setup.release() == PHOTOS


async def test_no_photo_after_a_failed_live_read(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    setup.robot.errors["live"] = [ValueError()]
    assert await setup.hold("live", values=ACTIVE) == ["live"]
    # The robot did not answer: no photo is put to it now.
    assert await setup.release() == []
    assert "Live timeline refresh of ...1234 failed: ValueError" in caplog.messages
    assert await setup.poll(ACTIVE, seconds=5) == PHOTOS


async def test_photo_during_a_clean_after_the_timeline_read(setup: Setup) -> None:
    setup.robot.current = make_timeline(1, BASE)
    assert await setup.poll(ACTIVE) == ["live", "enabled"]
    assert await setup.poll(ACTIVE) == ["live", *PHOTOS]


async def test_history_waits_for_the_photo(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    setup.robot.ids = [OLDER]
    assert await setup.poll(seconds=5) == []
    assert "fetch waits: obstacle photo request in flight" in caplog.text
    # The record goes after the last photo.
    assert await setup.release() == [
        f"photo {IDS[1]}",
        f"photo {IDS[2]}",
        f"record {OLDER}",
    ]


async def test_record_on_demand_cancels_the_photo_and_is_served(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    setup.robot.ids = [OLDER]
    setup.robot.held = {"photo"}
    setup.robot.gate = asyncio.Event()
    with patch.object(setup.manager.history, "async_next_due", return_value=None):
        assert await setup.poll() == [f"photo {IDS[0]}"]
    record = await setup.manager.async_get_record(OLDER)
    assert record is not None
    assert record.begin == OLDER
    assert (
        f"Abandoning the obstacle photo request of {SHORT}: record on demand"
        in caplog.messages
    )
    assert not setup.store.knows(uid(0))


@pytest.mark.parametrize("kind", ["record", "timeline"])
async def test_an_open_during_the_retry_wait_abandons_no_photo(
    setup: Setup, caplog: pytest.LogCaptureFixture, kind: str
) -> None:
    assert await setup.poll() == ["enabled"]
    setup.robot.ids = [OLDER]
    setup.robot.errors[kind] = [TimeoutError()]
    refs, setup.robot.refs = setup.robot.refs, []  # no photo after the open
    # The open fails: the record, or the timeline after it.
    first = await setup.manager.async_get_record(OLDER)
    assert (first is None) == (kind == "record")
    assert setup.robot.requests[-1] == f"{kind} {OLDER}"
    setup.robot.refs = refs
    setup.robot.held = {"photo"}
    setup.robot.gate = asyncio.Event()
    with patch.object(setup.manager.history, "async_next_due", return_value=None):
        assert await setup.poll() == [f"photo {IDS[0]}"]
    caplog.clear()
    setup.robot.refs = refs[:1]  # no further photo after the one held
    # Opened again within 30 minutes: refused before anything is abandoned.
    second = await setup.manager.async_get_record(OLDER)
    assert (second is None) == (kind == "record")
    assert not [m for m in caplog.messages if "Abandoning" in m]
    assert f"Record {OLDER} of {SHORT}" in caplog.text
    assert "not requested: waiting for retry" in caplog.text
    assert await setup.release() == []
    assert setup.store.knows(uid(0))


async def test_nothing_while_the_last_update_failed(setup: Setup) -> None:
    setup.core.last_update_success = False
    for _ in range(3):
        assert await setup.poll() == []
    setup.core.last_update_success = True
    assert await setup.poll() == ["enabled"]


async def test_a_broken_map_read_does_not_raise(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.map_error = RuntimeError("broken")
    # Nothing to fetch: only the question for the Photos tab.
    assert await setup.poll() == ["enabled"]
    for _ in range(2):
        assert await setup.poll() == []
    assert (
        caplog.messages.count(f"Obstacle photos of {SHORT} unreadable: RuntimeError")
        == 1
    )
    assert "Status update" not in caplog.text
    setup.robot.map_error = None
    # The answer is still fresh.
    assert await setup.poll() == PHOTOS


async def test_a_failure_after_the_photo_is_logged(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    with patch.object(VacuumManager, "_schedule", side_effect=RuntimeError):
        await setup.release()
    assert (
        f"Requests of {SHORT} after the obstacle photo request skipped: RuntimeError"
        in caplog.messages
    )


async def test_a_failure_after_the_timeline_read_is_logged(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.hold("live", values=ACTIVE) == ["live"]
    with patch.object(VacuumManager, "_schedule_photos", side_effect=RuntimeError):
        await setup.release()
    assert (
        f"Obstacle photo request of {SHORT} after the timeline read skipped: "
        "RuntimeError" in caplog.messages
    )


async def test_stop_cancels_and_flushes(setup: Setup) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    task = setup.manager._photo_task
    assert task is not None
    with patch.object(
        PhotoStore, "async_flush", AsyncMock(wraps=setup.store.async_flush)
    ) as flush:
        await setup.manager.async_stop()
    assert task.cancelled()
    flush.assert_awaited_once()
    assert not setup.store.knows(uid(0))
    # A stopped manager starts nothing more.
    setup.robot.gate = None
    assert await setup.poll() == []


async def test_stop_cancels_a_running_expire(setup: Setup) -> None:
    gate = asyncio.Event()
    started = asyncio.Event()

    async def prune(now: float, days: int) -> int:
        started.set()
        await gate.wait()
        return 0

    with patch.object(setup.store, "async_prune", prune):
        setup.core.poll(**IDLE)
        await started.wait()
        task = setup.manager._expire_task
        assert task is not None
        setup.core.poll(**IDLE)  # not while one runs
        assert setup.manager._expire_task is task
        await setup.manager.async_stop()
    assert task.done()
    gate.set()


async def test_a_failed_expire_does_not_raise(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    with patch.object(PhotoStore, "async_prune", AsyncMock(side_effect=OSError)):
        assert await setup.poll() == ["enabled"]
    assert f"Obstacle photos of {SHORT} not expired: OSError" in caplog.messages


async def test_a_stop_during_the_start_loads_no_photos(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN, options={CONF_SAVE_PHOTOS: True})
    entry.add_to_hass(hass)
    manager = VacuumManager(hass, entry, core)
    load = manager.history.async_load

    async def stop_meanwhile() -> None:
        await load()
        await manager.async_stop()

    with (
        patch.object(manager.history, "async_load", stop_meanwhile),
        patch.object(PhotoStore, "async_load", AsyncMock()) as photo_load,
    ):
        await manager.async_start()
    photo_load.assert_not_awaited()
    assert core.listeners == []


async def test_a_stop_during_the_photo_load_subscribes_nothing(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN, options={CONF_SAVE_PHOTOS: True})
    entry.add_to_hass(hass)
    manager = VacuumManager(hass, entry, core)

    async def stop_meanwhile(store: PhotoStore) -> None:
        await manager.async_stop()

    with (
        patch.object(PhotoStore, "async_load", stop_meanwhile),
        patch.object(manager.photos, "async_expire", AsyncMock()) as expire,
    ):
        await manager.async_start()
    expire.assert_not_awaited()
    assert core.listeners == []


async def test_a_stop_during_the_first_expiry_subscribes_nothing(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN, options={CONF_SAVE_PHOTOS: True})
    entry.add_to_hass(hass)
    manager = VacuumManager(hass, entry, core)

    async def stop_meanwhile(now: float) -> None:
        await manager.async_stop()

    with patch.object(manager.photos, "async_expire", stop_meanwhile):
        await manager.async_start()
    assert core.listeners == []


async def test_logs_hold_no_photo_id(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["photo"] = [ValueError(IDS[0]), PhotoTimeout(IDS[1])]
    for _ in range(6):
        await setup.poll()
    setup.robot.map_error = RuntimeError(IDS[0])
    await setup.poll()
    assert setup.store.photos()
    for photo_id in IDS:
        assert photo_id not in caplog.text
        assert photo_uid(photo_id) not in caplog.text
    assert DUID not in caplog.text


async def test_the_photos_go_on_after_a_waiting_live_read(setup: Setup) -> None:
    assert await setup.poll() == ["enabled"]
    setup.robot.current = make_timeline(1, BASE)
    assert await setup.hold("photo", values=ACTIVE) == ["live", f"photo {IDS[0]}"]
    setup.clock.now += 30  # the live throttle ends while the photo is asked
    # The photo's end starts the live read; its end starts the next photo.
    assert await setup.release() == ["live", f"photo {IDS[1]}", f"photo {IDS[2]}"]


# Several vacuums of one account: one photo request of the run at a time.


async def test_a_second_vacuum_waits_for_the_first_photo_job(
    setup: Setup, second: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.hold("enabled") == ["enabled"]
    assert await second.poll(settle=False) == []
    assert await second.poll(settle=False) == []
    assert caplog.messages.count(WAITS_FOR_OTHER) == 1
    assert await setup.release() == []
    # The vacuum that waited goes first.
    assert await setup.poll() == []
    assert await second.poll() == ["enabled"]
    assert await setup.poll() == PHOTOS


async def test_a_waiter_that_is_gone_holds_nothing_back_for_long(
    setup: Setup, second: Setup
) -> None:
    assert await setup.hold("enabled") == ["enabled"]
    assert await second.poll(settle=False) == []
    await second.manager.async_stop()
    assert await setup.release() == []
    assert await setup.poll(seconds=60) == []
    assert await setup.poll(seconds=61) == PHOTOS


async def test_a_stopped_photo_job_frees_the_request(
    setup: Setup, second: Setup
) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    assert await second.poll(settle=False) == []
    await setup.manager.async_stop()
    assert await second.poll() == ["enabled"]


async def test_a_cancelled_photo_job_frees_the_request(
    setup: Setup, second: Setup
) -> None:
    assert await setup.poll() == ["enabled"]
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    assert await second.poll(settle=False) == []
    await setup.manager.async_refresh_live(force=True)
    assert await second.poll(settle=False) == ["enabled"]


async def test_a_job_that_cannot_start_frees_the_request(
    setup: Setup, second: Setup
) -> None:
    with patch.object(
        setup.entry, "async_create_background_task", side_effect=RuntimeError
    ):
        assert await setup.poll() == []
    assert await second.poll() == ["enabled"]


async def test_the_pause_is_per_vacuum(setup: Setup, second: Setup) -> None:
    setup.robot.errors["photo"] = [PhotoTimeout()] * 3
    second.robot.refs = second.robot.refs[:1]
    assert await setup.poll() == ["enabled"]
    assert await second.poll() == ["enabled"]
    for photo_id in IDS:
        assert await setup.poll() == [f"photo {photo_id}"]  # times out
    assert pause_of(setup).paused
    # A sick vacuum does not hold back another's photos.
    assert await setup.poll() == []
    assert await second.poll() == [f"photo {IDS[0]}"]
    assert await setup.poll() == []
    assert (
        not setup.hass.data[photos_module.PHOTO_RUN].pauses[vacuum_hash(DUID_2)].paused
    )


# The entry: setup, removal and the vacuum hashes in its data.


def v1(core: FakeCoordinator) -> Mock:
    """A stand-in that core takes for a V1 coordinator, as in ``test_setup``."""
    return Mock(
        spec=RoborockDataUpdateCoordinator,
        duid=core.duid,
        duid_slug=core.duid_slug,
        device_info=core.device_info,
        properties_api=core.properties_api,
        last_update_success=True,
        async_add_listener=core.async_add_listener,
    )


def vacuum_core() -> Mock:
    return v1(FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID))


async def set_up(hass: HomeAssistant, data: dict[str, Any] | None = None):
    entry = MockConfigEntry(domain=DOMAIN, data=data or {})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_setup_prunes_the_photos_of_a_vacuum_that_is_gone(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    tmp_path: Path,
    make_roborock_entry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    gone = vacuum_hash("fake-duid-gone-0001")
    store = PhotoStore(hass, gone)
    await store.async_load()
    await store.async_add(uid(0), 49, PICTURE, WALL - 8 * DAY)
    await store.async_add(uid(1), 50, PICTURE, WALL)
    make_roborock_entry([])
    await set_up(hass, {CONF_PHOTO_KEYS: [gone]})
    folder = tmp_path / DOMAIN / "photos" / gone
    assert sorted(p.name for p in folder.iterdir()) == [f"{uid(1)}.jpg"]
    assert f"Obstacle photos of {gone[:6]}: 1 expired" in caplog.messages


async def test_a_vacuum_with_noted_photos_shares_the_setup_store(
    hass: HomeAssistant, clock: SimpleNamespace, make_roborock_entry
) -> None:
    make_roborock_entry([vacuum_core()])
    with patch.object(PhotoStore, "async_load", autospec=True) as load:
        entry = await set_up(hass, {CONF_PHOTO_KEYS: [VACUUM]})
    load.assert_awaited_once()
    assert load.await_args.args[0] is entry.runtime_data[0].photos.store


async def test_entry_notes_the_vacuum_hash(
    hass: HomeAssistant, clock: SimpleNamespace, make_roborock_entry
) -> None:
    make_roborock_entry([vacuum_core()])
    entry = await set_up(hass)
    assert entry.data[CONF_PHOTO_KEYS] == [VACUUM]
    assert entry.runtime_data[0].photos.vacuum == VACUUM
    assert DUID not in str(entry.data)
    # Noted once, also after a reload.
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.data[CONF_PHOTO_KEYS] == [VACUUM]


async def test_an_entry_with_a_history_notes_the_photos_too(
    hass: HomeAssistant, clock: SimpleNamespace, make_roborock_entry
) -> None:
    make_roborock_entry([vacuum_core()])
    history = {CONF_HISTORY_KEYS: [history_store_key(DUID)]}
    entry = await set_up(hass, history)
    assert entry.data == {**history, CONF_PHOTO_KEYS: [VACUUM]}


async def test_a_noted_key_that_is_no_hash_is_not_loaded(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    make_roborock_entry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    make_roborock_entry([])
    with patch.object(PhotoStore, "async_load", autospec=True) as load:
        await set_up(hass, {CONF_PHOTO_KEYS: ["../elsewhere"]})
    load.assert_not_awaited()
    assert "Not loading obstacle photos: not a vacuum hash" in caplog.messages


@pytest.mark.parametrize("noted", [None, 5, "abc"])
async def test_noted_photos_that_are_no_list_do_not_fail_the_setup(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    make_roborock_entry,
    caplog: pytest.LogCaptureFixture,
    noted: object,
) -> None:
    make_roborock_entry([vacuum_core()])
    entry = await set_up(hass, {CONF_PHOTO_KEYS: noted})
    assert entry.state is ConfigEntryState.LOADED
    assert "Not loading obstacle photos: the noted vacuums are no list" in (
        caplog.messages
    )
    # The attached vacuum is noted anew, in place of what was there.
    assert entry.data[CONF_PHOTO_KEYS] == [VACUUM]


async def test_remove_entry_deletes_photos(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    tmp_path: Path,
    hass_storage: dict[str, Any],
    make_roborock_entry,
) -> None:
    make_roborock_entry([vacuum_core()])
    entry = await set_up(hass)
    await entry.runtime_data[0].photos.store.async_add(uid(0), 49, PICTURE, WALL)
    folder = tmp_path / DOMAIN / "photos" / VACUUM
    assert folder.is_dir()
    assert f"{DOMAIN}.photos.{VACUUM}" in hass_storage

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert not folder.exists()
    assert f"{DOMAIN}.photos.{VACUUM}" not in hass_storage


async def test_remove_entry_stops_the_managers_when_the_unload_failed(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    tmp_path: Path,
    hass_storage: dict[str, Any],
    make_roborock_entry,
) -> None:
    make_roborock_entry([vacuum_core()])
    entry = await set_up(hass)
    manager = entry.runtime_data[0]
    await manager.photos.store.async_add(uid(0), 49, PICTURE, WALL)
    folder = tmp_path / DOMAIN / "photos" / VACUUM
    with patch.object(
        hass.config_entries, "async_unload_platforms", AsyncMock(return_value=False)
    ):
        await hass.config_entries.async_remove(entry.entry_id)
        await hass.async_block_till_done()
    assert manager._stopped
    assert not folder.exists()
    assert f"{DOMAIN}.photos.{VACUUM}" not in hass_storage


async def test_a_history_that_cannot_be_deleted_keeps_no_photo(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    tmp_path: Path,
    make_roborock_entry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    make_roborock_entry([vacuum_core()])
    entry = await set_up(hass)
    await entry.runtime_data[0].photos.store.async_add(uid(0), 49, PICTURE, WALL)
    folder = tmp_path / DOMAIN / "photos" / VACUUM
    with patch(
        f"{PACKAGE}.async_delete_history",
        AsyncMock(side_effect=PermissionError("secret")),
    ):
        await hass.config_entries.async_remove(entry.entry_id)
        await hass.async_block_till_done()
    assert "History not deleted: PermissionError" in caplog.messages
    assert "secret" not in caplog.text
    assert not folder.exists()


async def test_photos_that_cannot_be_deleted_keep_no_other_vacuums(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    other = vacuum_hash(DUID_2)
    entry = _noted_entry(hass, VACUUM, other)
    with patch(
        f"{PACKAGE}.async_delete_photos",
        AsyncMock(side_effect=[RuntimeError("secret"), None]),
    ) as delete:
        await hass.config_entries.async_remove(entry.entry_id)
        await hass.async_block_till_done()
    assert [call.args[1] for call in delete.await_args_list] == [VACUUM, other]
    assert f"Obstacle photos {VACUUM[:6]} not deleted: RuntimeError" in caplog.messages
    assert "secret" not in caplog.text


async def test_options_log_names_the_photo_options(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    make_roborock_entry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    make_roborock_entry([])
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    hass.config_entries.async_update_entry(
        entry, options={CONF_SAVE_PHOTOS: True, CONF_PHOTO_DAYS: 30}
    )
    await hass.async_block_till_done()
    assert "save_obstacle_photos=True" in caplog.text
    assert "photo_retention_days=30" in caplog.text


def _noted_entry(hass: HomeAssistant, *vacuums: str) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN, data={CONF_PHOTO_KEYS: list(vacuums)})
    entry.add_to_hass(hass)
    return entry


async def test_old_photos_expire_without_a_loaded_core_entry(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    """As after the removal of core's integration: the setup is never ready."""
    old, new = uid(0), uid(1)
    photo_helpers.seed(
        hass,
        hass_storage,
        [
            photo_helpers.photo(old, photo_helpers.seen_at(60, 12, 0)),
            photo_helpers.photo(new, photo_helpers.seen_at(1, 12, 0)),
        ],
        vacuum=VACUUM,
    )
    entry = _noted_entry(hass, VACUUM)

    assert not await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_RETRY
    folder = photo_helpers.folder(hass, VACUUM)
    assert [path.name for path in folder.iterdir()] == [f"{new}.jpg"]
    stored = hass_storage[f"{DOMAIN}.photos.{VACUUM}"]["data"]
    assert stored["gone"] == [old]
    assert f"Obstacle photos of {VACUUM[:6]}: 1 expired" in caplog.messages


async def test_every_setup_works_on_the_same_photo_store(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    entry = _noted_entry(hass, VACUUM)
    with patch(f"{PACKAGE}.PhotoStore", side_effect=PhotoStore) as made:
        assert not await hass.config_entries.async_setup(entry.entry_id)
        await hass.config_entries.async_reload(entry.entry_id)
        assert entry.state is ConfigEntryState.SETUP_RETRY
        make_roborock_entry([vacuum_core()])
        await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    made.assert_called_once_with(hass, VACUUM)


async def test_a_reload_keeps_the_store_a_manager_made(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    """A vacuum seen for the first time: its manager makes the store."""
    make_roborock_entry([vacuum_core()])
    entry = _noted_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    store = entry.runtime_data[0].photos.store

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()

    assert entry.runtime_data[0].photos.store is store


@pytest.mark.parametrize("core_loaded", [True, False])
async def test_photos_that_cannot_be_loaded_do_not_fail_the_setup(
    hass: HomeAssistant,
    make_roborock_entry,
    caplog: pytest.LogCaptureFixture,
    core_loaded: bool,
) -> None:
    if core_loaded:
        make_roborock_entry([vacuum_core()])
    entry = _noted_entry(hass, VACUUM)

    with patch.object(PhotoStore, "async_load", side_effect=RuntimeError("secret")):
        await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()

    expected = ConfigEntryState.LOADED if core_loaded else ConfigEntryState.SETUP_RETRY
    assert entry.state is expected
    assert f"Obstacle photos {VACUUM[:6]} not loaded: RuntimeError" in caplog.messages
    assert "secret" not in caplog.text


async def test_the_accuracy_is_saved_with_the_photo(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = [ObstaclePhotoRef(IDS[0], 69, 86)]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]
    assert setup.store.get(uid(0)).accuracy == 86
    assert f"Obstacle photo of {SHORT} saved: code 69, accuracy 86" in caplog.messages


async def test_a_photo_request_that_fails_on_our_side_is_asked_again(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = setup.robot.refs[:1]
    setup.robot.errors["photo"] = [RuntimeError("No available connection")] * 4
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]
    for seconds in (300, 600, 1200):
        assert await setup.poll(seconds=seconds - 1) == []
        requests = await setup.poll(seconds=1)
        if requests == ["enabled"]:  # an old capture answer is asked first
            requests = await setup.poll(seconds=0)
        assert requests == [f"photo {IDS[0]}"]
    # Never given up, and no timeout counted.
    assert not setup.manager.photos.given_up(uid(0))
    assert pause_of(setup).row == 0
    assert setup.hass.data[photos_module.PHOTO_RUN].attempts[VACUUM] == {}
    assert f"Obstacle photo of {SHORT} given up: code 49" not in caplog.messages


async def test_an_unreadable_map_keeps_a_photo_s_retry_but_not_its_wait(
    setup: Setup,
) -> None:
    """Nothing is known of the map: the tab's question goes, the retry stays."""
    setup.robot.refs = setup.robot.refs[:1]
    setup.robot.errors["photo"] = [PhotoTimeout()]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]
    assert await setup.poll() == []  # it waits to be asked again
    setup.robot.map_error = RuntimeError("unreadable")
    # No photo is known to wait now: the question for the Photos tab goes.
    assert await setup.poll(seconds=700) == ["enabled"]
    assert uid(0) in pause_of(setup).photo_retries  # kept for a readable map
    setup.robot.map_error = None
    assert await setup.poll() == [f"photo {IDS[0]}"]


FROM_STATUS = "Obstacle photo capture of ...1234: {} (from the camera status)"
ASKED = "Obstacle photo capture of ...1234: {} (asked)"
NO_CAMERA_STATUS = (
    "Obstacle photo capture of ...1234: core's status has no camera status; "
    "the question to the robot is the fallback"
)
CAMERA_ON = 28071
CAMERA_OFF = 10663


async def test_core_status_on_asks_no_question(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.camera = CAMERA_ON
    assert await setup.poll() == PHOTOS
    for _ in range(3):
        assert await setup.poll(seconds=700) == []
    assert "enabled" not in setup.robot.requests
    assert setup.manager.photos.capture_off is False
    assert setup.manager.photos.capture_source == "status"
    assert caplog.messages.count(FROM_STATUS.format("on")) == 1
    assert NO_CAMERA_STATUS not in caplog.messages


@pytest.mark.parametrize(
    "camera", [CAMERA_OFF, 1, 0], ids=["app", "camera only", "zero"]
)
async def test_core_status_off_asks_nothing(
    setup: Setup, caplog: pytest.LogCaptureFixture, camera: int
) -> None:
    setup.robot.camera = camera
    heard: list[bool] = []
    setup.manager.photos.add_listener(
        lambda: heard.append(setup.manager.photos.capture_off)
    )
    for _ in range(3):
        assert await setup.poll(seconds=700) == []
    assert setup.manager.photos.capture_off is True
    assert setup.manager.photos.capture_source == "status"
    assert heard == [True]
    assert caplog.messages.count(FROM_STATUS.format("off")) == 1


async def test_a_change_of_the_core_status_is_told_and_logged_once(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = []
    heard: list[bool] = []
    setup.manager.photos.add_listener(
        lambda: heard.append(setup.manager.photos.capture_off)
    )
    for camera in (CAMERA_ON, CAMERA_ON, CAMERA_OFF, CAMERA_OFF, CAMERA_ON):
        setup.robot.camera = camera
        assert await setup.poll() == []
    assert heard == [True, False]
    assert caplog.messages.count(FROM_STATUS.format("on")) == 2
    assert caplog.messages.count(FROM_STATUS.format("off")) == 1


async def test_the_photos_tab_asks_nothing_while_core_status_answers(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = []
    setup.robot.camera = CAMERA_ON
    for _ in range(3):
        setup.manager.photos.note_timeout()
    for _ in range(3):
        assert await setup.poll(seconds=700) == []
    assert TAB_QUESTION not in caplog.messages
    # No answer was counted either: nothing was sent.
    assert pause_of(setup).row == 3


async def test_the_question_is_the_fallback_without_a_camera_status(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.camera = None
    # Logged at the start, in this test's own log.
    await setup.reload()
    assert await setup.poll() == ["enabled"]
    assert setup.manager.photos.capture_source == "question"
    assert caplog.messages.count(NO_CAMERA_STATUS) == 1
    assert caplog.messages.count(ASKED.format("on")) == 1
    for _ in range(3):
        await setup.poll(seconds=1)
    assert caplog.messages.count(NO_CAMERA_STATUS) == 1


async def test_a_status_that_turns_unknown_keeps_its_value_until_the_question(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = []
    await setup.reload()
    assert await setup.poll() == ["enabled"]  # asked, nothing known by status
    setup.robot.camera = CAMERA_OFF
    assert await setup.poll(seconds=100) == []
    assert setup.manager.photos.capture_off is True
    setup.robot.camera = None
    # Photos follow the last status value, and the question waits for its
    # spacing since the last real ask.
    assert await setup.poll(seconds=100) == []
    assert setup.manager.photos.capture_off is True
    assert setup.manager.photos.capture_source == "status"
    # Logged when it first had none, and again when it turned unknown.
    assert caplog.messages.count(NO_CAMERA_STATUS) == 2
    assert await setup.poll(seconds=401) == ["enabled"]
    assert setup.manager.photos.capture_off is False
    assert setup.manager.photos.capture_source == "question"


async def test_the_status_never_counts_for_the_pause(setup: Setup) -> None:
    setup.robot.refs = []
    setup.robot.camera = CAMERA_ON
    for _ in range(3):
        setup.manager.photos.note_timeout()
    assert pause_of(setup).paused
    pause = pause_of(setup).level
    for _ in range(3):
        assert await setup.poll(seconds=700) == []
    assert pause_of(setup).paused
    assert pause_of(setup).level == pause


async def test_a_question_in_flight_does_not_replace_the_status(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = []
    assert await setup.hold("enabled") == ["enabled"]
    # Core's status answers while the question is out; it says off, the robot
    # says on.
    setup.robot.camera = CAMERA_OFF
    await setup.poll(seconds=1)
    assert setup.manager.photos.capture_off is True
    assert await setup.release() == []
    assert setup.manager.photos.capture_off is True
    assert setup.manager.photos.capture_source == "status"
    assert ASKED.format("on") not in caplog.messages
    assert pause_of(setup).row == 0


async def test_a_question_in_flight_that_times_out_still_feeds_the_pause(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.refs = []
    setup.robot.errors["enabled"] = [PhotoTimeout()]
    assert await setup.hold("enabled") == ["enabled"]
    setup.robot.camera = CAMERA_ON
    await setup.poll(seconds=1)
    assert await setup.release() == []
    assert pause_of(setup).row == 1
    assert setup.manager.photos.capture_off is False
    assert setup.manager.photos.capture_source == "status"
    assert "Obstacle photo capture of ...1234: PhotoTimeout" not in caplog.messages
    # A failure other than a timeout changes nothing either.
    setup.robot.errors["enabled"] = [ValueError()]
    await setup.manager.photos.async_run(("enabled", None))
    assert setup.manager.photos.capture_source == "status"
    assert pause_of(setup).row == 1
    assert "Obstacle photo capture of ...1234: ValueError" not in caplog.messages


async def test_a_vacuum_without_photos_ignores_the_core_status(
    setup: Setup,
) -> None:
    setup.robot.supports_photos = False
    setup.robot.camera = CAMERA_OFF
    assert await setup.poll() == []
    assert setup.manager.photos.capture_off is False
    assert setup.manager.photos.capture_source is None
    assert setup.manager.photos.camera_status is None


async def test_a_start_reads_the_core_status_before_the_first_update(
    setup: Setup,
) -> None:
    setup.robot.camera = CAMERA_OFF
    await setup.reload()
    # No update yet: nothing asked, and the answer is known.
    assert setup.robot.requests == []
    assert setup.manager.photos.capture_off is True
    assert setup.manager.photos.capture_source == "status"
