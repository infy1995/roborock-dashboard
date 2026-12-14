"""The pause of a vacuum's photo and map requests, and the photos asked again."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

import pytest

from custom_components.roborock_dashboard import photos as photos_module
from custom_components.roborock_dashboard.const import (
    PAUSE_AFTER_TIMEOUTS,
    PAUSE_STEPS_SECONDS,
)
from custom_components.roborock_dashboard.manager import PhotoAnswer
from custom_components.roborock_dashboard.photos import PhotoRun
from custom_components.roborock_dashboard.request_pause import (
    RequestPause,
    retry_delay,
)
from custom_components.roborock_dashboard.source import (
    PhotoRefused,
    PhotosUnsupported,
    PhotoTimeout,
)
from tests.photo_robot import IDS, SHORT, VACUUM, Setup, uid

PACKAGE = "custom_components.roborock_dashboard"
PHOTOS = [f"photo {photo_id}" for photo_id in IDS]
NOW = 1000.0
PAUSED = f"Photo and map requests of {SHORT} paused for {{}} after {{}} timeouts"
RESUMED = f"Photo and map requests of {SHORT} resumed: {{}}"
PROBE = f"Photo and map requests of {SHORT}: the probe goes: {{}}"
TAP = f"Obstacle photo tap of {SHORT}: {{}}"
# A waiting test fails, rather than hangs, when nothing answers.
ANSWER_SECONDS = 5


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


def paused(times: int = PAUSE_AFTER_TIMEOUTS) -> RequestPause:
    pause = RequestPause()
    for _ in range(times):
        pause.note_timeout(NOW)
    return pause


def test_the_constants_are_the_owners_steps() -> None:
    assert PAUSE_AFTER_TIMEOUTS == 3
    assert PAUSE_STEPS_SECONDS == (300, 600, 1200, 1800)


def test_no_pause_after_two_timeouts_a_pause_after_three() -> None:
    pause = RequestPause()
    assert pause.note_timeout(NOW) is None
    assert pause.note_timeout(NOW) is None
    assert not pause.paused
    assert pause.may_send(NOW, user=False)
    assert pause.note_timeout(NOW) == 300
    assert pause.paused
    assert pause.level == 0
    assert pause.seconds_left(NOW + 100) == 200
    assert not pause.may_send(NOW + 299, user=False)


def test_an_answer_between_timeouts_breaks_the_row() -> None:
    pause = RequestPause()
    pause.note_timeout(NOW)
    pause.note_timeout(NOW)
    assert pause.note_answer() is False  # no pause ended
    assert pause.note_timeout(NOW) is None
    assert not pause.paused


def test_the_probe_goes_when_the_step_ends() -> None:
    pause = paused()
    assert not pause.may_send(NOW + 299, user=False)
    assert pause.step_over(NOW + 300)
    assert pause.may_send(NOW + 300, user=False)
    assert pause.start_request() is True  # the probe
    # Answered: all is normal and the level is reset.
    assert pause.note_answer() is True
    assert not pause.paused
    assert pause.level is None
    assert pause.seconds_left(NOW) is None
    assert pause.start_request() is False  # no pause, no probe
    assert pause.note_timeout(NOW) is None  # a new row starts at one


def test_the_end_of_a_step_is_seen_once() -> None:
    pause = paused()
    assert not pause.newly_over(NOW + 299)
    assert pause.newly_over(NOW + 300)
    assert not pause.newly_over(NOW + 400)
    pause.start_request()
    pause.note_timeout(NOW + 400)
    assert pause.newly_over(NOW + 1000)
    assert not RequestPause().newly_over(NOW)


def test_the_steps_grow_and_stop_at_thirty_minutes() -> None:
    pause = paused()
    now = NOW
    for expected in (600, 1200, 1800, 1800, 1800):
        now += 10_000
        assert pause.may_send(now, user=False)
        pause.start_request()
        assert pause.note_timeout(now) == expected
        assert pause.seconds_left(now) == expected
    assert pause.level == len(PAUSE_STEPS_SECONDS) - 1


def test_a_user_may_probe_once_per_step_before_it_ends() -> None:
    pause = paused()
    assert not pause.may_send(NOW + 10, user=False)
    assert pause.may_send(NOW + 10, user=True)  # a tap or an opened clean
    assert pause.start_request() is True
    assert not pause.may_send(NOW + 10, user=True)  # spent
    # It timed out: the next step, and the user waits until it ends.
    assert pause.note_timeout(NOW + 20) == 600
    assert not pause.may_send(NOW + 30, user=True)
    assert pause.may_send(NOW + 620, user=True)


def test_a_cancelled_probe_is_given_back() -> None:
    pause = paused()
    assert pause.start_request() is True
    pause.give_back(True)
    assert pause.may_send(NOW + 10, user=True)
    # A request that was not the probe gives nothing back.
    pause.start_request()
    pause.give_back(False)
    assert not pause.may_send(NOW + 10, user=True)


def test_a_new_core_map_ends_the_pause_once_until_an_answer() -> None:
    pause = paused()
    assert pause.note_new_core_map(NOW + 10) is True
    assert pause.proofs == 1
    assert pause.may_send(NOW + 10, user=False)
    pause.start_request()
    assert pause.note_timeout(NOW + 20) == 600
    # Used: another new map does not end this step.
    assert pause.note_new_core_map(NOW + 30) is False
    assert pause.proofs == 2
    assert not pause.may_send(NOW + 30, user=False)
    # After an answer it works again.
    pause.start_request()
    pause.note_answer()
    for _ in range(PAUSE_AFTER_TIMEOUTS):
        pause.note_timeout(NOW + 40)
    assert pause.note_new_core_map(NOW + 50) is True


def test_a_new_core_map_without_a_pause_is_only_proof() -> None:
    pause = RequestPause()
    assert pause.note_new_core_map(NOW) is False
    assert pause.proofs == 1
    # A step that is over already needs no early end.
    pause = paused()
    assert pause.note_new_core_map(NOW + 300) is False


def test_a_probe_without_an_outcome_starts_its_step_again() -> None:
    pause = paused()
    pause.start_request()
    pause.note_timeout(NOW)  # level 1
    assert pause.note_no_outcome(NOW + 700, probe=False) is None
    assert pause.until == NOW + 600
    pause.start_request()
    assert pause.note_no_outcome(NOW + 700, probe=True) == 600
    assert pause.level == 1  # the same step, again
    assert pause.until == NOW + 1300
    assert pause.row == PAUSE_AFTER_TIMEOUTS + 1  # no timeout counted
    assert not pause.may_send(NOW + 800, user=True)  # a user waits for its end
    assert pause.note_no_outcome(NOW, probe=True) is not None
    assert RequestPause().note_no_outcome(NOW, probe=True) is None


def test_a_new_core_map_during_the_probe_ends_the_next_step() -> None:
    pause = paused()
    assert pause.start_request() is True
    assert pause.note_new_core_map(NOW + 10) is False  # kept for the outcome
    assert pause.early_end_due
    assert pause.note_timeout(NOW + 20) == 600
    assert pause.until == NOW + 20  # over at once: the probe may go
    assert pause.may_send(NOW + 20, user=False)
    assert not pause.newly_over(NOW + 20)  # logged as the early end
    assert not pause.early_end_due
    # Once until an answer.
    pause.start_request()
    pause.note_new_core_map(NOW + 30)
    assert not pause.early_end_due
    assert pause.note_timeout(NOW + 40) == 1200
    assert pause.until == NOW + 1240


def test_a_new_core_map_during_a_probe_that_is_answered_is_dropped() -> None:
    pause = paused()
    pause.start_request()
    pause.note_new_core_map(NOW + 10)
    pause.note_answer()
    assert not pause.early_end_due
    pause.start_request()
    pause.give_back(True)
    assert not pause.probe_in_flight


@pytest.mark.parametrize(
    ("timeouts", "seconds"), [(1, 300), (2, 600), (3, 1200), (4, 1800), (9, 1800)]
)
def test_a_photo_that_did_not_come_is_asked_again_on_the_steps(
    timeouts: int, seconds: int
) -> None:
    assert retry_delay(timeouts) == seconds


# The pause of a vacuum, with its collector and manager.


def run_of(setup: Setup) -> PhotoRun:
    return setup.hass.data[photos_module.PHOTO_RUN]


def pause_of(setup: Setup) -> RequestPause:
    return run_of(setup).pauses[VACUUM]


async def tap(setup: Setup, index: int) -> PhotoAnswer:
    async with asyncio.timeout(ANSWER_SECONDS):
        return await setup.manager.async_obstacle_photo(uid(index))


async def pause_photos(setup: Setup) -> None:
    """Three photos time out in a row: the first step of a pause starts."""
    setup.robot.errors["photo"] = [PhotoTimeout()] * PAUSE_AFTER_TIMEOUTS
    assert await setup.poll() == ["enabled"]
    for photo_id in IDS:
        assert await setup.poll() == [f"photo {photo_id}"]
    assert pause_of(setup).level == 0


async def test_three_timeouts_pause_until_the_probe_is_answered(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["photo"] = [PhotoTimeout(), PhotoTimeout()]
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == [f"photo {IDS[0]}"]
    assert await setup.poll() == [f"photo {IDS[1]}"]
    assert not pause_of(setup).paused  # two are no pause
    setup.robot.errors["photo"] = [PhotoTimeout()]
    assert await setup.poll() == [f"photo {IDS[2]}"]
    assert caplog.messages.count(PAUSED.format("5 min", 3)) == 1
    # Nothing during the step, also not the photos due again.
    assert await setup.poll(seconds=200) == []
    assert await setup.poll(seconds=99) == []
    assert RESUMED.format("pause over") not in caplog.messages
    # The step is over: one photo goes as the probe, and it is answered; all
    # is normal, so the others go at once, with no probe.
    assert await setup.poll(seconds=1) == PHOTOS
    assert caplog.messages.count(RESUMED.format("pause over")) == 1
    assert caplog.messages.count(PROBE.format("obstacle photo")) == 1
    assert caplog.messages.count(RESUMED.format("answered")) == 1
    assert not pause_of(setup).paused
    assert pause_of(setup).level is None


async def test_the_steps_grow_while_the_probes_time_out(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await pause_photos(setup)
    for minutes, row in ((10, 4), (20, 5), (30, 6), (30, 7)):
        setup.robot.errors["photo"] = [PhotoTimeout()]
        # Not before the step ends.
        assert (
            await setup.poll(seconds=pause_of(setup).seconds_left(setup.clock.now) - 1)
            == []
        )
        requests = await setup.poll(seconds=1)
        assert len(requests) == 1
        assert requests[0].startswith("photo ")
        assert caplog.messages.count(PAUSED.format(f"{minutes} min", row)) == 1
    assert pause_of(setup).level == len(PAUSE_STEPS_SECONDS) - 1


async def test_the_capture_question_is_not_the_probe(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await pause_photos(setup)
    # The step is over and the capture answer is old: still a photo goes, and
    # the question only after it.
    assert await setup.poll(seconds=700) == [f"photo {IDS[0]}", "enabled"]
    assert not pause_of(setup).paused


async def test_a_new_core_map_ends_the_pause_once(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await pause_photos(setup)
    setup.robot.core_map = b"a new map"
    setup.robot.errors["photo"] = [PhotoTimeout()]
    # The same update sends the probe.
    assert await setup.poll() == [f"photo {IDS[0]}"]
    assert caplog.messages.count(RESUMED.format("a new map from the robot")) == 1
    assert pause_of(setup).level == 1
    # Once until an answer: another new map does not end this step.
    setup.robot.core_map = b"another map"
    assert await setup.poll() == []
    assert caplog.messages.count(RESUMED.format("a new map from the robot")) == 1
    # Answered, and the capture answer is old by then.
    assert await setup.poll(seconds=600) == [f"photo {IDS[1]}", "enabled"]
    assert not pause_of(setup).paused
    # After an answer it works again.
    for _ in range(PAUSE_AFTER_TIMEOUTS):
        setup.manager.photos.note_timeout()
    setup.robot.core_map = b"a third map"
    assert await setup.poll() == [PHOTOS[2], PHOTOS[0]]
    assert caplog.messages.count(RESUMED.format("a new map from the robot")) == 2


async def test_the_first_core_map_seen_is_no_change(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await pause_photos(setup)
    # The map seen at the start was ``None``; one that went away is no sign.
    setup.robot.core_map = b"a map"
    await setup.reload()  # the reload takes a new first look
    assert await setup.poll() == []
    setup.robot.core_map = None
    assert await setup.poll() == []
    assert RESUMED.format("a new map from the robot") not in caplog.messages
    assert pause_of(setup).proofs == 0


async def test_a_reload_keeps_the_pause(setup: Setup) -> None:
    await pause_photos(setup)
    setup.clock.now += 100
    await setup.reload()
    assert pause_of(setup).level == 0
    assert setup.manager.photos.pause_seconds_left() == 200
    assert await setup.poll() == []
    # The new collector does not know the capture answer: asked first, which
    # is not the probe and does not end the pause.
    assert await setup.poll(seconds=200) == ["enabled"]
    assert pause_of(setup).paused
    assert await setup.poll() == PHOTOS
    assert not pause_of(setup).paused


async def test_a_probe_cancelled_by_a_reload_goes_again(setup: Setup) -> None:
    await pause_photos(setup)
    setup.clock.now += 300
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    assert pause_of(setup).probe_spent
    await setup.reload()  # cancels the request in flight
    assert not pause_of(setup).probe_spent
    setup.robot.gate = None
    setup.robot.held = set()
    assert await setup.poll() == ["enabled"]
    assert await setup.poll() == PHOTOS
    assert not pause_of(setup).paused


# A tap during a pause.


async def test_a_tap_during_a_pause_is_its_probe(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await pause_photos(setup)
    setup.robot.refs = setup.robot.refs[:1]
    # Before the step ends, the tap is the probe; it is answered.
    assert (await tap(setup, 0)).error is None
    assert caplog.messages.count(PROBE.format("obstacle photo tap")) == 1
    assert not pause_of(setup).paused
    assert caplog.messages.count(RESUMED.format("answered")) == 1


async def test_a_tap_probe_that_times_out_is_busy_and_the_next_waits(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await pause_photos(setup)
    setup.robot.errors["photo"] = [PhotoTimeout()]
    answer = await tap(setup, 0)
    assert answer.error == "busy"
    assert answer.reason == "the robot did not answer"
    assert pause_of(setup).level == 1
    # Further taps wait for the end of the new step.
    refused = await tap(setup, 1)
    assert refused.error == "busy"
    assert refused.reason == "requests paused: the robot did not answer"
    assert setup.robot.requests.count(f"photo {IDS[1]}") == 1  # from the row
    setup.clock.now += 600
    assert (await tap(setup, 1)).error is None
    assert not pause_of(setup).paused


async def test_a_refused_tap_does_not_spend_the_probe(setup: Setup) -> None:
    await pause_photos(setup)
    setup.hass.data[photos_module.PHOTO_RUN].holder = object()  # another vacuum's
    assert (await tap(setup, 0)).error == "busy"
    assert not pause_of(setup).probe_spent
    setup.hass.data[photos_module.PHOTO_RUN].holder = None
    assert (await tap(setup, 0)).error is None


# What the probe's outcome does.


async def test_an_error_answer_to_the_probe_ends_the_pause(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await pause_photos(setup)
    # One photo, refused each time, so that no picture follows the probe.
    setup.robot.refs = setup.robot.refs[:1]
    setup.robot.errors["photo"] = [PhotoRefused("an error answer")] * 3
    # An answer: the same photo is asked again at once, up to its attempts.
    assert await setup.poll(seconds=300) == [PHOTOS[0]] * 3
    assert caplog.messages.count(RESUMED.format("answered")) == 1
    assert not pause_of(setup).paused
    assert pause_of(setup).proofs == 0  # maybe the key's, over the local path
    assert run_of(setup).attempts[VACUUM] == {uid(0): 3}


async def test_a_probe_that_fails_on_our_side_starts_its_step_again(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await pause_photos(setup)
    setup.robot.errors["photo"] = [RuntimeError("No available connection")]
    assert await setup.poll(seconds=300) == [f"photo {IDS[0]}"]
    again = f"Photo and map requests of {SHORT} paused for 5 min again: the probe "
    assert caplog.messages.count(again + "failed without an answer") == 1
    assert pause_of(setup).level == 0
    assert pause_of(setup).row == PAUSE_AFTER_TIMEOUTS
    # No repeated probe until the step ends again, and no photo meanwhile.
    for _ in range(3):
        assert await setup.poll() == []
    assert (await tap(setup, 1)).error == "busy"
    assert caplog.messages.count(PROBE.format("obstacle photo")) == 1
    assert setup.manager.photos.pause_seconds_left() == 300 - 90
    # Answered, and the capture answer is old by then.
    assert await setup.poll(seconds=210) == [f"photo {IDS[1]}", "enabled"]
    assert caplog.messages.count(PROBE.format("obstacle photo")) == 2
    assert not pause_of(setup).paused


async def test_a_core_map_seen_during_the_probe_ends_the_next_step(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await pause_photos(setup)
    setup.clock.now += 300
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    setup.robot.core_map = b"a new core map"
    assert await setup.poll(settle=False) == []  # seen while the probe runs
    setup.robot.errors["photo"] = [PhotoTimeout()]
    assert await setup.release() == []
    assert caplog.messages.count(PAUSED.format("10 min", 4)) == 1
    assert caplog.messages.count(RESUMED.format("a new map from the robot")) == 1
    # The next probe goes at once, not after ten minutes.
    assert await setup.poll() == PHOTOS[1:]
    assert not pause_of(setup).paused


async def test_a_tap_probe_abandoned_for_a_forced_read_is_given_back(
    setup: Setup,
) -> None:
    await pause_photos(setup)
    setup.robot.held = {"photo"}
    setup.robot.gate = asyncio.Event()
    asked = asyncio.ensure_future(tap(setup, 0))
    for _ in range(10):
        await asyncio.sleep(0)
    assert pause_of(setup).probe_spent
    await setup.manager.async_refresh_live(force=True)
    answer = await asked
    assert answer.error == "busy"
    assert answer.reason == "abandoned for another request"
    assert not pause_of(setup).probe_spent
    setup.robot.gate.set()
    setup.robot.gate = None
    setup.robot.held = set()
    assert (await tap(setup, 0)).error is None  # the probe went again


async def test_a_tap_probe_that_sends_nothing_is_given_back(setup: Setup) -> None:
    await pause_photos(setup)
    setup.robot.errors["photo"] = [PhotosUnsupported()]
    assert (await tap(setup, 0)).error == "unavailable"
    assert not pause_of(setup).probe_spent


async def test_a_photo_probe_that_sends_nothing_is_given_back(setup: Setup) -> None:
    await pause_photos(setup)
    setup.robot.errors["photo"] = [PhotosUnsupported()]
    assert await setup.poll(seconds=300) == [f"photo {IDS[0]}"]
    assert not pause_of(setup).probe_spent
    assert pause_of(setup).paused


async def test_a_tap_timeout_stays_busy_after_another_photo_failed(
    setup: Setup,
) -> None:
    setup.robot.errors["photo"] = [PhotoTimeout(), PhotoRefused("an error answer")]
    assert (await tap(setup, 0)).error == "busy"
    assert (await tap(setup, 1)).error == "no_photo"
    assert setup.manager.photos.unanswered(uid(0)) == "the robot did not answer"
    assert setup.manager.photos.unanswered(uid(1)) is None


async def test_a_core_map_seen_during_a_probe_that_fails_on_our_side_counts(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await pause_photos(setup)
    setup.clock.now += 300
    assert await setup.hold("photo") == [f"photo {IDS[0]}"]
    setup.robot.core_map = b"a new core map"
    assert await setup.poll(settle=False) == []
    setup.robot.errors["photo"] = [RuntimeError("No available connection")]
    assert await setup.release() == []
    assert caplog.messages.count(RESUMED.format("a new map from the robot")) == 1
    assert pause_of(setup).level == 0
    assert await setup.poll() == PHOTOS[1:]  # at once
    assert not pause_of(setup).paused
