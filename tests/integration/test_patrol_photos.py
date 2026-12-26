"""The photos of a recorded patrol: asked on a user's tap, kept in memory only."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard.const import (
    CONF_SAVE_PHOTOS,
    DOMAIN,
    PATROL_PHOTO_HELD_BYTES,
    PATROL_PHOTO_HELD_MAX,
    PATROL_PHOTO_HELD_SECONDS,
)
from custom_components.roborock_dashboard.parsing import PastMap, PatrolPoint
from custom_components.roborock_dashboard.patrol_photos import (
    PatrolPhotoAnswer,
    patrol_photo_uid,
)
from custom_components.roborock_dashboard.photos import PHOTO_RUN
from custom_components.roborock_dashboard.source import (
    PhotoMissing,
    PhotoNotSent,
    PhotoRefused,
    PhotosUnsupported,
    PhotoTimeout,
)
from tests.integration.test_manager_past_maps import (
    N1,
    N2,
    OLD,
    PNG,
    MapRobot,
    patrol,
    steps,
)
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_properties_api,
)
from tests.photo_robot import DUID, IDS, SHORT, VACUUM, Setup, uid

PACKAGE = "custom_components.roborock_dashboard"
ANSWER_SECONDS = 5
# Two places, the first with two photos.
POINTS = (
    PatrolPoint(1_711_222_333, 23457, 34568, 2),
    PatrolPoint(1_711_222_333, 45679, 56780, 1),
)
ONE, TWO, THREE = (b"\xff\xd8\xff %d \xff\xd9" % n for n in range(3))
LINE = f"Patrol photos of {SHORT}: {{}}"
ASKED = LINE.format("asked from the robot")


class PatrolRobot(MapRobot):
    """A robot that took photos on its patrols."""

    def __init__(self) -> None:
        super().__init__()
        self.supports_patrol_photos = True
        self.found = PastMap(PNG, None, patrol_points=POINTS)
        self.pictures: tuple[tuple[bytes, ...], ...] = ((ONE, TWO), (THREE,))

    async def patrol_photos(self, point: PatrolPoint) -> tuple[bytes, ...]:
        await asyncio.sleep(0)
        place = POINTS.index(point)
        return await self._answer("patrol", f"patrol {place}", self.pictures[place])


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def options() -> dict[str, Any]:
    return {CONF_SAVE_PHOTOS: False}


@pytest.fixture
async def setup(hass: HomeAssistant, clock: SimpleNamespace, options: dict[str, Any]):
    """A robot with two patrols, their maps kept."""
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    robot = PatrolRobot()
    robot.ids = [OLD]
    result = Setup(hass, clock, entry, core, robot)
    await result.start()
    await result.poll()
    await patrol(result, N1, N2)
    for _ in range(3):
        await result.poll()
    robot.requests.clear()
    yield result
    if robot.gate is not None:
        robot.gate.set()
    await result.manager.async_stop()


async def tap(setup: Setup, place: int, record_id: int = N1) -> PatrolPhotoAnswer:
    async with asyncio.timeout(ANSWER_SECONDS):
        return await setup.manager.async_patrol_photos(record_id, place)


async def tap_held(setup: Setup, place: int) -> asyncio.Task[PatrolPhotoAnswer]:
    """A tap whose request stays in flight until ``setup.release``."""
    setup.robot.held = {"patrol"}
    setup.robot.gate = asyncio.Event()
    task = asyncio.ensure_future(tap(setup, place))
    await steps()
    return task


def pictures(setup: Setup, answer: PatrolPhotoAnswer) -> list[bytes | None]:
    """What the photo view serves for an answer."""
    return [setup.manager.held_photo(photo) for photo in answer.uids]


def pause(setup: Setup) -> tuple[int, int | None]:
    """The row of timeouts and the level of the pause, ``None`` without one."""
    kept = setup.manager.photos.pause
    return kept.row, kept.level


async def test_a_tap_asks_for_one_place_and_keeps_the_photos_in_memory(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    proofs = setup.manager.photos.pause.proofs
    answer = await tap(setup, 0)
    assert (answer.error, pictures(setup, answer)) == (None, [ONE, TWO])
    assert setup.robot.requests == ["patrol 0"]
    assert setup.manager.photos.last_answered
    # The photos come over MQTT.
    assert setup.manager.photos.pause.proofs == proofs + 1
    assert ASKED in caplog.messages
    assert LINE.format("2 came, 2 in memory") in caplog.messages
    # Neither saved nor one of the photos of the Photos tab.
    assert setup.files() == []
    assert setup.store.photos() == []

    assert await tap(setup, 0) == answer
    assert LINE.format("answered from memory") in caplog.messages
    assert setup.robot.requests == ["patrol 0"]
    assert pictures(setup, await tap(setup, 1)) == [THREE]
    assert setup.robot.requests == ["patrol 0", "patrol 1"]


async def test_no_update_ever_asks_for_the_photos_of_a_patrol(setup: Setup) -> None:
    for _ in range(3):
        await setup.poll()
    assert [r for r in setup.robot.requests if r.startswith("patrol")] == []


@pytest.mark.parametrize(
    ("record_id", "place"), [(N1, 2), (N1, -1), (OLD, 0), (N1 + 1, 0)]
)
async def test_what_is_no_place_with_photos_is_not_found(
    setup: Setup, record_id: int, place: int
) -> None:
    assert (await tap(setup, place, record_id)).error == "not_found"
    assert setup.robot.requests == []


async def test_the_photos_go_with_their_record(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    answer = await tap(setup, 0)
    get = setup.manager.history.get
    monkeypatch.setattr(
        setup.manager.history, "get", lambda r: None if r == N1 else get(r)
    )
    assert pictures(setup, answer) == [None, None]
    assert (await tap(setup, 0)).error == "not_found"
    assert setup.manager.patrol_photos.count == 0


async def test_the_photos_are_kept_for_a_while_and_of_one_patrol(setup: Setup) -> None:
    first = await tap(setup, 0)
    setup.clock.now += PATROL_PHOTO_HELD_SECONDS
    assert pictures(setup, first) == [ONE, TWO]
    setup.clock.now += 1
    assert pictures(setup, first) == [None, None]

    first = await tap(setup, 0)
    second = await tap(setup, 1, N2)
    assert pictures(setup, first) == [None, None]
    assert pictures(setup, second) == [THREE]
    # Nor are they taken for those of the other patrol.
    setup.robot.requests.clear()
    await tap(setup, 0, N2)
    assert setup.robot.requests == ["patrol 0"]


async def test_old_photos_leave_the_memory_at_an_update(setup: Setup) -> None:
    await tap(setup, 0)
    await setup.poll(seconds=PATROL_PHOTO_HELD_SECONDS + 1)
    assert setup.manager.patrol_photos._held == {}


@pytest.mark.parametrize(
    "large",
    [
        (ONE,) * PATROL_PHOTO_HELD_MAX,
        (ONE + bytes(PATROL_PHOTO_HELD_BYTES),),
    ],
)
async def test_the_memory_has_a_limit(setup: Setup, large: tuple[bytes, ...]) -> None:
    """The oldest place goes, never the one that was asked for."""
    setup.robot.pictures = ((ONE,), large)
    first, second = await tap(setup, 0), await tap(setup, 1)
    assert pictures(setup, first) == [None]
    assert len(second.uids) == len(large)
    assert None not in pictures(setup, second)


async def test_a_stop_forgets_the_photos(setup: Setup) -> None:
    answer = await tap(setup, 0)
    await setup.manager.async_stop()
    assert pictures(setup, answer) == [None, None]
    stopped = await tap(setup, 0)
    assert (stopped.error, stopped.reason) == ("unavailable", "stopping")


async def test_a_stop_ends_a_tap_that_waits(setup: Setup) -> None:
    task = await tap_held(setup, 0)
    await setup.manager.async_stop()
    answer = await task
    assert (answer.error, answer.reason) == ("unavailable", "stopping")


async def test_a_second_tap_for_the_place_waits_for_the_same_request(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    first = await tap_held(setup, 0)
    second = asyncio.ensure_future(tap(setup, 0))
    await steps()
    assert setup.manager.job_in_flight == "patrol photo"
    assert LINE.format("waits for the same ones") in caplog.messages
    # One place at a time, and no other request of the vacuum meanwhile.
    other = await tap(setup, 1)
    assert (other.error, other.reason) == ("busy", "patrol photo request in flight")
    await setup.release()
    assert (await first) == (await second)
    assert setup.robot.requests == ["patrol 0"]
    assert setup.manager.job_in_flight is None


async def test_a_live_read_waits_for_the_photos(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    task = await tap_held(setup, 0)
    assert await setup.poll(ACTIVE) == []
    waits = f"Live timeline of {SHORT} waits for the patrol photo request"
    assert waits in caplog.messages
    assert "live" in await setup.release()
    assert (await task).error is None


async def test_an_abandoned_request_is_busy_and_gives_the_probe_back(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    task = await tap_held(setup, 0)
    setup.manager._cancel_photo("another request")
    answer = await task
    assert (answer.error, answer.reason) == ("busy", "abandoned for another request")
    line = f"Abandoning the patrol photo request of {SHORT}: another request"
    assert line in caplog.messages
    setup.robot.held = set()

    # The one probe of a pause may go again when it was abandoned.
    setup.robot.errors["patrol"] = [PhotoTimeout("silent")] * 3
    for _ in range(3):
        await tap(setup, 0)
    task = await tap_held(setup, 0)
    setup.manager._cancel_photo("another request")
    assert (await task).error == "busy"
    setup.robot.held = set()
    assert (await tap(setup, 0)).error is None


@pytest.mark.parametrize(
    ("error", "code", "reason", "row"),
    [
        (PhotoMissing("none"), "no_photo", "the robot gave none", 0),
        (PhotoNotSent("late"), "not_sent", "the robot sent none", 0),
        (PhotoRefused("no key"), "unavailable", "the robot gave no key", 0),
        (PhotoTimeout("silent"), "busy", "the robot did not answer", 1),
        (
            RoborockException("made up"),
            "busy",
            "the request failed: RoborockException",
            0,
        ),
        (
            PhotosUnsupported("another channel"),
            "unavailable",
            "library has another photo channel",
            0,
        ),
    ],
)
async def test_a_failure_is_told_and_touches_no_obstacle_photo(  # noqa: PLR0913, PLR0917 - fixtures and the case
    setup: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception,
    code: str,
    reason: str,
    row: int,
) -> None:
    setup.robot.errors["patrol"] = [error]
    proofs = setup.manager.photos.pause.proofs
    # What a live read goes by that waits for this request; not what it was before.
    silent = isinstance(error, (PhotoTimeout, RoborockException))
    setup.manager.photos.last_answered = silent
    answer = await tap(setup, 0)
    assert (answer.error, answer.reason) == (code, reason)
    failed = f"Patrol photos of {SHORT} failed: {type(error).__name__}"
    assert failed in caplog.messages
    assert LINE.format(f"{code.replace('_', ' ')}, {reason}") in caplog.messages
    assert pause(setup) == (row, None)
    assert setup.manager.photos.last_answered is not silent
    # The key may come over the local connection, and an "ok" without the photos
    # rather says that pictures get lost: neither proves that MQTT brings them.
    assert setup.manager.photos.pause.proofs - proofs == (code == "no_photo")
    # Nothing of the obstacle photos is given up, counted or stopped.
    run = setup.hass.data[PHOTO_RUN]
    assert run.attempts == {VACUUM: {}}
    assert not run.unsupported
    assert setup.manager.photos.pause.photo_retries == {}
    assert setup.manager.photos.supported
    assert not setup.manager.photos.maps_stopped
    # Not asked again by itself, only by another tap.
    await setup.poll()
    assert setup.robot.requests.count("patrol 0") == 1
    assert (await tap(setup, 0)).error is None


async def test_silence_pauses_as_a_tap_on_an_obstacle(setup: Setup) -> None:
    """Three in a row pause; a tap may be the one probe of a step."""
    setup.robot.errors["patrol"] = [PhotoTimeout("silent")] * 4
    for _ in range(3):
        await tap(setup, 0)
    assert pause(setup)[1] == 0
    assert (await tap(setup, 0)).reason == "the robot did not answer"
    assert len(setup.robot.requests) == 4
    paused = await tap(setup, 0)
    assert paused.error == "busy"
    assert "paused" in (paused.reason or "")
    assert len(setup.robot.requests) == 4


async def test_a_probe_that_sent_nothing_may_go_again(setup: Setup) -> None:
    unsupported = PhotosUnsupported("another channel")
    setup.robot.errors["patrol"] = [*[PhotoTimeout("silent")] * 3, unsupported]
    for _ in range(3):
        await tap(setup, 0)
    assert (await tap(setup, 0)).error == "unavailable"
    assert (await tap(setup, 0)).error is None


async def test_a_robot_without_the_feature_shows_no_places(setup: Setup) -> None:
    kept = setup.manager.past_map_state(N1)
    assert getattr(kept, "points", None) == POINTS
    setup.robot.supports_patrol_photos = False
    kept = setup.manager.past_map_state(N1)
    assert getattr(kept, "points", None) == ()
    answer = await tap(setup, 0)
    assert (answer.error, answer.reason) == (
        "unavailable",
        "robot has no photos of patrols",
    )
    assert setup.robot.requests == []


async def test_a_robot_without_obstacle_photos_in_this_run_may_be_asked(
    setup: Setup,
) -> None:
    """Whether the photos of obstacles can be asked says nothing about a patrol's."""
    setup.hass.data[PHOTO_RUN].unsupported = True
    assert (await tap(setup, 0)).error is None


async def test_busy_while_another_vacuum_asks_for_a_photo(setup: Setup) -> None:
    run = setup.hass.data[PHOTO_RUN]
    claim = run.holder = object()
    answer = await tap(setup, 0)
    assert (answer.error, answer.reason) == (
        "busy",
        "the photo request of another vacuum",
    )
    run.release(claim)
    assert (await tap(setup, 0)).error is None


async def test_a_request_that_cannot_start_is_unavailable(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("made up")

    monkeypatch.setattr(setup.manager, "_start_photo", fail)
    answer = await tap(setup, 0)
    assert (answer.error, answer.reason) == ("unavailable", "not started: RuntimeError")


async def test_an_obstacle_photo_asked_meanwhile_is_not_mixed_up(setup: Setup) -> None:
    """The two kinds share the one request, never the pictures."""
    answer = await tap(setup, 0)
    assert uid(0) not in answer.uids
    assert setup.manager.photos.held(answer.uids[0]) is None
    assert setup.manager.held_photo(uid(0)) is None
    assert patrol_photo_uid(N1, 0, 1) != patrol_photo_uid(N1, 1, 0)


async def test_no_log_line_names_the_patrol_the_place_or_a_photo(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.clear()
    answer = await tap(setup, 0)
    setup.robot.errors["patrol"] = [PhotoTimeout("1711222333")]
    await tap(setup, 1)
    for secret in (
        "1711222333",
        "23457",
        "34568",
        "45679",
        str(N1),
        *answer.uids,
        *IDS,
    ):
        assert secret not in caplog.text
