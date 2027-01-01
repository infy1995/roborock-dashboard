"""The map of a finished clean: the last background job, and a user's request."""

from __future__ import annotations

import asyncio
import contextlib
import gzip
import logging
import threading
from collections.abc import Awaitable, Callable
from dataclasses import replace
from pathlib import Path
from types import MappingProxyType, SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry
from roborock import RoborockStateCode

from custom_components.roborock_dashboard import control
from custom_components.roborock_dashboard import past_map_store as store_module
from custom_components.roborock_dashboard import photos as photos_module
from custom_components.roborock_dashboard.const import (
    CONF_KEEP_PAST_MAPS,
    CONF_SAVE_PHOTOS,
    DOMAIN,
    HISTORY_YIELD_SECONDS,
)
from custom_components.roborock_dashboard.control import (
    CommandRule,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.history import CleanHistory
from custom_components.roborock_dashboard.history_jobs import HistoryJob
from custom_components.roborock_dashboard.layer_store import LayerStore
from custom_components.roborock_dashboard.manager import PastMapAnswer, VacuumManager
from custom_components.roborock_dashboard.map_view import MapDrawingNone
from custom_components.roborock_dashboard.options import keep_past_maps
from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    CleanTimeline,
    CleanTimelineEventType,
    MapObstacle,
    MapObstacles,
    ObstaclePhotoRef,
    PastMap,
    PastMapUnavailable,
    cut_layers,
)
from custom_components.roborock_dashboard.past_map_store import PastMapStore, StoredMap
from custom_components.roborock_dashboard.photos import PhotoRun
from custom_components.roborock_dashboard.request_pause import RequestPause
from custom_components.roborock_dashboard.source import (
    PastMapsRefused,
    PastMapsUnsupported,
    PhotoTimeout,
    RobotTimeout,
)
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_properties_api,
    timeline_event,
)
from tests.map_helpers import layered_map_file
from tests.parsing.test_device_settings import DRYER, SAROS_10R
from tests.photo_robot import DUID, IDS, SHORT, VACUUM, Robot, Setup, uid

PACKAGE = "custom_components.roborock_dashboard"
BASE = 1_700_000_000
OLD = BASE
SILENT = (OLD, OLD + 100, OLD + 200)
N1 = BASE + 1000
N2 = BASE + 2000
PNG = b"\x89PNG\r\n\x1a\n a map"
# The layers that come with each map (`PastMap.layers`), from a made-up map.
LAYERS = cut_layers(layered_map_file())
# A waiting test fails, rather than hangs, when nothing answers.
ANSWER_SECONDS = 5

FETCHING = f"Past map of {SHORT}: fetching record {{}}"
STORED = f"Past map of {SHORT}: stored ({len(PNG)} bytes)"
SWITCHED_OFF = f"Past maps of {SHORT}: switched off"
STOPPED = f"Past maps of {SHORT}: stopped for this run: {{}}"
AGAIN = (
    f"Past map of {SHORT}: record {{}} not answered ({{}}): {{}}, asked again in {{}}"
)
SKIPPED = (
    f"Past maps of {SHORT}: {{}} records not fetched in the background: {{}} "
    "(newest {}, oldest {})"
)
NOT_FETCHED = "records not fetched in the background"
FETCHING_N2 = f"Past map of {SHORT}: fetching record {{}}"
NO_ANSWER = "the robot did not answer"
WAITS = f"Live timeline of {SHORT} waits for the past map request"
YIELDED = f"Past map of {SHORT} yielded to the live timeline"
ABANDONED = f"Abandoning the past map request of {SHORT}: "
PROBE = f"Photo and map requests of {SHORT}: the probe goes: {{}}"
RESUMED = f"Photo and map requests of {SHORT} resumed: {{}}"


class MapRobot(Robot):
    """A robot that also keeps the map of each past clean."""

    def __init__(self) -> None:
        super().__init__()
        self.supports_history = False
        self.supports_past_maps = True
        self.found = PastMap(PNG, MapObstacles(100, 100, ()), layers=LAYERS)
        # What a back-read of the layers answers.
        self.layers: bytes | None = LAYERS
        self.refs = []
        # The clean type a record reports, if it reports one.
        self.clean_types: dict[int, int] = {}
        # The maps asked as those of a patrol.
        self.patrols_asked: list[int] = []

    async def record(self, record_id: int) -> CleanRecordDetail:
        found = await super().record(record_id)
        return replace(found, raw_clean_type=self.clean_types.get(record_id))

    async def record_map(self, begin: int, *, patrol: bool = False) -> PastMap:
        if patrol:
            self.patrols_asked.append(begin)
        return await self._answer("map", f"map {begin}", self.found)

    async def record_layers(self, begin: int) -> bytes | None:
        return await self._answer("layers", f"layers {begin}", self.layers)

    def maps(self) -> list[int]:
        return [int(r[4:]) for r in self.requests if r.startswith("map ")]


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def options() -> dict[str, Any]:
    return {}


@pytest.fixture
def silent() -> tuple[int, ...]:
    """The cleans the robot lists when the history is created: not news."""
    return (OLD,)


@pytest.fixture
async def setup(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    options: dict[str, Any],
    silent: tuple[int, ...],
):
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    robot = MapRobot()
    robot.ids = list(silent)
    result = Setup(hass, clock, entry, core, robot)
    await result.start()
    # The first fill: the silent records are read; no map goes while one is due.
    for record_id in sorted(silent, reverse=True):
        assert records(await result.poll()) == [f"record {record_id}"]
    yield result
    if robot.gate is not None:
        robot.gate.set()
    await result.manager.async_stop()


def records(requests: list[str]) -> list[str]:
    return [r for r in requests if r.startswith("record ")]


def give_photos(setup: Setup) -> None:
    """The robot's map now holds obstacle photos."""
    setup.robot.refs = [ObstaclePhotoRef(photo_id, 49) for photo_id in IDS]


def run(setup: Setup) -> PhotoRun:
    return setup.hass.data[photos_module.PHOTO_RUN]


def pause_of(setup: Setup) -> RequestPause:
    return run(setup).pauses[VACUUM]


def timeout() -> RobotTimeout:
    return RobotTimeout("a map request timed out")


def robot_of(setup: Setup) -> MapRobot:
    assert isinstance(setup.robot, MapRobot)
    return setup.robot


def maps(setup: Setup) -> PastMapStore:
    return setup.manager.past_maps


async def steps() -> None:
    for _ in range(10):
        await asyncio.sleep(0)


async def news(setup: Setup, *ids: int) -> None:
    """New cleans appear; their records are read, oldest first."""
    setup.robot.ids.extend(ids)
    for record_id in sorted(ids):
        assert records(await setup.poll()) == [f"record {record_id}"]


async def hold_map(setup: Setup) -> list[str]:
    """A core update whose map request stays in flight."""
    requests = await setup.hold("map")
    assert requests == [f"map {N1}"]
    assert setup.manager._map_task is not None
    return requests


async def asked(setup: Setup, record_id: int, fetch: bool = True) -> PastMapAnswer:
    async with asyncio.timeout(ANSWER_SECONDS):
        return await setup.manager.async_past_map(record_id, fetch)


def lines(caplog: pytest.LogCaptureFixture, start: str) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.getMessage().startswith(start)]


def no_map_requests(requests: list[str]) -> None:
    assert [r for r in requests if r.startswith("map ")] == []


# The option and the small helpers.


@pytest.mark.parametrize(
    ("options", "expected"),
    [
        ({}, True),
        ({CONF_KEEP_PAST_MAPS: True}, True),
        ({CONF_KEEP_PAST_MAPS: None}, True),
        ({CONF_KEEP_PAST_MAPS: False}, False),
    ],
)
def test_keep_past_maps_is_on_unless_switched_off(
    options: dict[str, Any], expected: bool
) -> None:
    assert keep_past_maps(options) is expected


async def test_history_names_the_records_due_a_map_and_the_final_ones(
    setup: Setup,
) -> None:
    history = setup.manager.history
    assert history.map_candidates() == [OLD]  # also a silent record
    assert history.map_skipped() == {}
    assert history.is_final(OLD)
    assert not history.is_final(N1)  # not cached
    await news(setup, N1, N2)
    assert history.map_candidates() == [N2, N1, OLD]  # newest first
    assert history.is_final(N1)
    history._cache.reread.add(N1)  # its second read is still to come
    assert not history.is_final(N1)
    assert history.map_candidates() == [N2, OLD]
    assert history.map_skipped() == {N1: "not read for good yet"}


# The background job.


type Clear = Callable[[], Awaitable[None]]


async def _unsupported(setup: Setup) -> Clear:
    robot_of(setup).supports_past_maps = False

    async def clear() -> None:
        robot_of(setup).supports_past_maps = True

    return clear


async def _unreadable(setup: Setup) -> Clear:
    patcher = patch.object(PastMapStore, "readable", False)
    patcher.start()

    async def clear() -> None:
        patcher.stop()

    return clear


async def _core_failed(setup: Setup) -> Clear:
    setup.core.last_update_success = False

    async def clear() -> None:
        setup.core.last_update_success = True

    return clear


async def _paused(setup: Setup) -> Clear:
    for _ in range(3):
        setup.manager.photos.note_timeout()

    async def clear() -> None:
        setup.manager.photos.note_answer(proof=False)

    return clear


async def _live_in_flight(setup: Setup) -> Clear:
    """A forced live read, even while idle, stays in flight."""
    setup.robot.held = {"live"}
    setup.robot.gate = asyncio.Event()
    read = asyncio.ensure_future(setup.manager.async_refresh_live(force=True))
    await steps()
    assert setup.manager._task is not None

    async def clear() -> None:
        assert setup.robot.gate is not None
        setup.robot.gate.set()
        setup.robot.gate = None
        setup.robot.held = set()
        await read

    return clear


async def test_a_background_map_waits_for_the_reads_of_the_settings(
    setup: Setup,
) -> None:
    robot = setup.robot
    robot.facts = SAROS_10R
    robot.device_answers = {
        "wash_water_temperature": 2,
        "cleaning_fluid": 1,
        "dryer": DRYER,
    }
    assert setup.manager.async_read_device_settings("dock") == "ok"

    # This update comes before the first read is sent.
    requests = await setup.poll()

    assert [r.split()[0] for r in requests] == ["device"] * 3
    assert await setup.poll() == [f"map {OLD}"]


async def test_a_background_map_waits_for_the_reads_of_the_schedules(
    setup: Setup,
) -> None:
    setup.robot.control_features = replace(
        setup.robot.control_features, is_support_fetch_timer_summary=True
    )
    assert setup.manager.async_read_schedules("schedule") == "ok"

    assert await setup.poll() == ["init", "zone", "summary"]
    assert await setup.poll() == [f"map {OLD}"]


@pytest.mark.parametrize(
    "blocker",
    [_unsupported, _unreadable, _core_failed, _paused, _live_in_flight],
)
async def test_background_job_only_when_nothing_else_is_due_or_in_flight(
    setup: Setup, blocker: Callable[[Setup], Awaitable[Clear]]
) -> None:
    await news(setup, N1)
    clear = await blocker(setup)
    try:
        for _ in range(2):
            no_map_requests(await setup.poll())
    finally:
        await clear()  # also when an assertion fails: it undoes a class patch
    await setup.settle()
    assert await setup.poll() == [f"map {N1}"]
    assert maps(setup).get(N1) is not None


async def test_no_job_while_a_clean_or_its_tail_lasts(setup: Setup) -> None:
    await news(setup, N1)
    setup.robot.current = CleanTimeline(BASE + 500, [])
    reqs = await setup.poll(ACTIVE)
    reqs += await setup.poll(ACTIVE)
    reqs += await setup.poll(IDLE)  # the tail of the clean
    reqs += await setup.poll(IDLE)
    no_map_requests(reqs)
    assert setup.manager._activity.in_tail


async def test_no_background_map_while_the_robot_patrols(setup: Setup) -> None:
    await news(setup, N1)
    for _ in range(2):
        no_map_requests(await setup.poll({"state": RoborockStateCode.patrol}))
    # Back on its dock the map is asked.
    assert await setup.poll(IDLE) == [f"map {N1}"]


async def test_history_goes_before_the_map(setup: Setup) -> None:
    await news(setup, N1)
    setup.robot.ids.append(N2)
    # The record is due: it goes first, and the map waits for the next update.
    assert await setup.poll() == [f"record {N2}"]
    assert await setup.poll() == [f"map {N2}"]


async def test_one_request_per_core_update(setup: Setup) -> None:
    await news(setup, N1, N2)
    # A map is one request: the update that sent it sends no second one.
    assert await setup.poll() == [f"map {N2}"]
    assert await setup.poll() == [f"map {N1}"]
    assert await setup.poll() == [f"map {OLD}"]
    assert await setup.poll() == []


async def test_newest_first_also_for_a_silent_record(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1, N2)
    assert await setup.poll() == [f"map {N2}"]
    assert await setup.poll() == [f"map {N1}"]
    assert lines(caplog, "Past map of") == [
        FETCHING.format(N2),
        STORED,
        FETCHING.format(N1),
        STORED,
    ]
    assert await setup.poll() == [f"map {OLD}"]
    assert maps(setup).get(OLD) is not None
    assert await setup.poll() == []


@pytest.mark.parametrize("silent", [SILENT])
async def test_after_a_restart_every_listed_record_gets_its_map_one_per_update(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await setup.reload()  # a restart: no record is news of this run
    newest = sorted(SILENT, reverse=True)
    assert await setup.poll() == [f"map {newest[0]}"]
    # A clean that is opened meanwhile gets its map on demand, once.
    assert await asked(setup, newest[2]) == PastMapAnswer("ready")
    assert await setup.poll() == [f"map {newest[1]}"]
    for _ in range(3):
        assert await setup.poll() == []
    assert setup.robot.maps() == [newest[0], newest[2], newest[1]]
    assert all(maps(setup).get(i) is not None for i in SILENT)
    assert [m for m in caplog.messages if NOT_FETCHED in m] == []


@pytest.mark.parametrize("silent", [SILENT])
async def test_a_timeout_after_a_restart_lets_the_older_records_go_first(
    setup: Setup,
) -> None:
    await setup.reload()
    newest = sorted(SILENT, reverse=True)
    setup.robot.errors["map"] = [timeout()]
    assert await setup.poll() == [f"map {newest[0]}"]
    assert maps(setup).get(newest[0]) is None
    # The newest waits for its retry: the older ones are asked meanwhile.
    assert await setup.poll() == [f"map {newest[1]}"]
    assert await setup.poll() == [f"map {newest[2]}"]
    assert await setup.poll() == []
    assert await setup.poll(seconds=300) == [f"map {newest[0]}"]
    assert maps(setup).get(newest[0]) is not None


def skip_lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [m for m in caplog.messages if NOT_FETCHED in m]


async def test_records_left_out_are_logged_once_per_reason_in_one_line(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1, N2)
    # A list that cannot be read calls no record unlisted, and asks nothing.
    with patch.object(MapRobot, "record_ids", side_effect=OSError):
        for _ in range(2):
            no_map_requests(await setup.poll())
    assert skip_lines(caplog) == []
    setup.robot.ids.remove(N1)
    setup.robot.ids.remove(N2)
    assert await setup.poll() == [f"map {OLD}"]
    for _ in range(3):
        assert await setup.poll() == []
    unlisted = SKIPPED.format(2, "not listed by the robot", N2, N1)
    assert skip_lines(caplog) == [unlisted]
    # Listed again: fetched, and no new line.
    setup.robot.ids.extend([N1, N2])
    assert await setup.poll() == [f"map {N2}"]
    assert await setup.poll() == [f"map {N1}"]
    assert await setup.poll() == []
    assert skip_lines(caplog) == [unlisted]


async def test_an_empty_list_is_no_list_unless_the_robot_has_no_cleans(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    setup.robot.ids.clear()
    no_map_requests(await setup.poll())
    assert skip_lines(caplog) == []
    with patch.object(MapRobot, "lists_no_cleans", return_value=True):
        no_map_requests(await setup.poll())
    assert skip_lines(caplog) == [SKIPPED.format(2, "not listed by the robot", N1, OLD)]


@pytest.mark.parametrize("clear", [_unsupported, _unreadable])
async def test_nothing_is_logged_as_skipped_when_maps_cannot_be_read(
    setup: Setup, caplog: pytest.LogCaptureFixture, clear: Callable[..., Any]
) -> None:
    await news(setup, N1)
    setup.robot.ids.remove(N1)
    undo = await clear(setup)
    for _ in range(2):
        no_map_requests(await setup.poll())
    await undo()
    assert skip_lines(caplog) == []


async def test_a_given_up_or_kept_record_is_not_logged_as_skipped(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1, N2)
    assert await setup.poll() == [f"map {N2}"]  # kept
    setup.manager._maps_given_up[N1] = "no map: empty"
    setup.robot.ids.remove(N1)
    setup.robot.ids.remove(N2)
    setup.robot.ids.remove(OLD)
    setup.robot.ids.append(BASE + 5000)  # the list is not empty
    setup.manager._next_past_map()
    # Only OLD is neither kept nor given up.
    assert skip_lines(caplog) == [
        SKIPPED.format(1, "not listed by the robot", OLD, OLD)
    ]


async def test_a_record_not_read_for_good_is_logged_as_skipped(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    setup.manager.history._cache.reread.add(N1)  # its second read is still to come
    setup.manager._next_past_map()
    assert skip_lines(caplog) == [SKIPPED.format(1, "not read for good yet", N1, N1)]
    setup.manager._next_past_map()
    assert len(skip_lines(caplog)) == 1


# A patrol: its map is read as that of a clean, after theirs, and only the picture
# is kept.


async def patrol(setup: Setup, *ids: int, clean_type: int = 5) -> None:
    """New patrols appear; their records are read, oldest first."""
    robot_of(setup).clean_types |= dict.fromkeys(ids, clean_type)
    await news(setup, *ids)


@pytest.mark.parametrize("clean_type", [5, 6, 10])
async def test_the_map_of_a_patrol_is_asked_after_those_of_the_cleans(
    setup: Setup, caplog: pytest.LogCaptureFixture, clean_type: int
) -> None:
    await patrol(setup, N1, N2, clean_type=clean_type)
    history = setup.manager.history
    assert history.map_candidates() == [N2, N1, OLD]
    assert history.layer_candidates() == [OLD]
    history._cache.reread.add(N2)
    assert history.map_skipped() == {N2: "not read for good yet"}
    history._cache.reread.clear()
    # One request per update, the clean first, then the patrols, the newest first.
    for record_id in (OLD, N2, N1):
        assert await setup.poll() == [f"map {record_id}"]
    assert await setup.poll() == []
    assert robot_of(setup).patrols_asked == [N2, N1]
    assert skip_lines(caplog) == []


async def test_a_clean_that_waits_for_its_retry_holds_no_patrol_back(
    setup: Setup,
) -> None:
    await patrol(setup, N1)
    setup.robot.errors["map"] = [timeout()]
    assert await setup.poll() == [f"map {OLD}"]
    assert await setup.poll() == [f"map {N1}"]
    # Due again, the clean goes before the patrol that is asked for the first time.
    await patrol(setup, N2)
    assert await setup.poll(seconds=300) == [f"map {OLD}"]
    assert await setup.poll() == [f"map {N2}"]


async def test_a_patrol_keeps_its_picture_and_its_file_but_no_pins(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    robot_of(setup).found = PastMap(
        PNG,
        MapObstacles(100, 100, (MapObstacle(None, None, "k", 49, 86, 0.5, 0.5),)),
        layers=LAYERS,
    )
    await patrol(setup, N1)
    assert await asked(setup, N1) == PastMapAnswer("ready")
    stored = maps(setup).get(N1)
    assert stored is not None
    assert stored.obstacles is None
    assert setup.manager.past_map_state(N1) == stored
    assert layer_files(setup) == {N1: LAYERS}
    assert STORED in caplog.messages
    assert f"Past map of {SHORT}: stored without pins, a patrol" in caplog.messages
    # Nothing more is asked: only the map of the clean is still due.
    assert await setup.poll() == [f"map {OLD}"]
    assert await setup.poll() == []


@pytest.mark.parametrize(
    ("found", "why"),
    [
        (PastMap(PNG, MapObstacles(100, 100, ()), None, "truncated"), "truncated"),
        (PastMap(PNG, None, layers=LAYERS), "rotated map"),
    ],
)
async def test_a_patrol_without_a_file_stays_a_picture_and_is_not_asked_again(
    setup: Setup, caplog: pytest.LogCaptureFixture, found: PastMap, why: str
) -> None:
    robot_of(setup).found = found
    await patrol(setup, N1)
    assert await asked(setup, N1) == PastMapAnswer("ready")
    assert layer_files(setup) == {}
    assert f"{LAYER}none of a patrol, which stays a picture ({why})" in caplog.messages
    robot_of(setup).found = PastMap(PNG, MapObstacles(100, 100, ()), layers=LAYERS)
    assert await setup.poll() == [f"map {OLD}"]
    assert await setup.poll() == []
    assert robot_of(setup).maps() == [N1, OLD]


@pytest.mark.parametrize("options", [{}, {CONF_KEEP_PAST_MAPS: False}])
async def test_a_patrol_map_that_an_older_version_kept_is_shown_without_its_pins(
    setup: Setup,
) -> None:
    await patrol(setup, N1)
    pins = MapObstacles(100, 100, (MapObstacle(None, None, "k", 49, 86, 0.5, 0.5),))
    assert await maps(setup).async_add(N1, PNG, pins, 1)
    before = list(setup.robot.requests)
    for fetch in (True, False):
        assert await asked(setup, N1, fetch) == PastMapAnswer("ready")
    shown = setup.manager.past_map_state(N1)
    assert isinstance(shown, StoredMap)
    assert shown.obstacles is None
    assert setup.robot.requests == before


async def test_an_opened_patrol_asks_once_and_only_with_fetch(setup: Setup) -> None:
    await patrol(setup, N1)
    assert await asked(setup, N1, fetch=False) == PastMapAnswer("pending")
    assert robot_of(setup).maps() == []
    assert await asked(setup, N1) == PastMapAnswer("ready")
    assert await asked(setup, N1) == PastMapAnswer("ready")
    assert robot_of(setup).maps() == [N1]


@pytest.mark.parametrize("options", [{CONF_KEEP_PAST_MAPS: False}])
async def test_with_the_option_off_no_map_of_a_patrol_is_asked(setup: Setup) -> None:
    await patrol(setup, N1)
    no_map_requests(await setup.poll())
    answer = await asked(setup, N1)
    assert (answer.status, answer.reason) == ("unavailable", "saving off")
    assert robot_of(setup).maps() == []


async def test_the_map_of_a_patrol_is_never_asked_early(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """As that of a clean would be here: the clean is over, the dock still works."""
    robot_of(setup).clean_types = {N1: 5}
    await early_in_the_tail(setup)
    answer = await asked(setup, N1)
    why = "a patrol that is not read for good yet"
    assert (answer.status, answer.reason) == ("busy", why)
    assert f"Past map of {SHORT}: not requested: {why}" in caplog.messages
    assert robot_of(setup).maps() == []


async def test_while_the_robot_patrols_the_map_of_a_patrol_is_not_asked(
    setup: Setup,
) -> None:
    await patrol(setup, N1)
    await news(setup, N2)
    assert await asked(setup, OLD) == PastMapAnswer("ready")
    no_map_requests(await setup.poll({"state": RoborockStateCode.patrol}))
    answer = await asked(setup, N1)
    assert (answer.status, answer.reason) == ("busy", "the robot is on patrol")
    # A kept one is shown, and an open asks for that of a clean.
    assert await asked(setup, OLD) == PastMapAnswer("ready")
    assert await asked(setup, N2) == PastMapAnswer("ready")
    assert robot_of(setup).maps() == [OLD, N2]


async def test_a_silent_patrol_is_no_reason_to_stop_the_maps_of_the_cleans(
    setup: Setup,
) -> None:
    """A patrol without an answer, a sign that MQTT works, a clean without one."""
    await patrol(setup, N1)
    setup.robot.errors["map"] = [timeout(), timeout()]
    assert (await asked(setup, N1)).status == "busy"
    assert pause_of(setup).row == 1  # it counts towards the pause as any
    assert pause_of(setup).map_timeout_proofs is None
    setup.robot.core_map = b"a new core map"
    assert await setup.poll() == [f"map {OLD}"]
    assert not setup.manager._maps_stopped
    assert setup.manager._maps_given_up == {}
    assert await setup.poll(seconds=300) == [f"map {OLD}"]
    assert maps(setup).get(OLD) is not None


@pytest.mark.parametrize("kept", [False, True])
async def test_the_map_of_a_patrol_does_not_prove_that_there_are_past_maps(
    setup: Setup, kept: bool
) -> None:
    await patrol(setup, N1)
    assert await asked(setup, N1) == PastMapAnswer("ready")
    assert not pause_of(setup).maps_received
    if kept:  # as after a restart
        run(setup).pauses.clear()
        await setup.reload()
    setup.robot.errors["map"] = [timeout(), timeout()]
    assert await setup.poll() == [f"map {OLD}"]
    setup.robot.core_map = b"a new core map"
    assert await setup.poll(seconds=300) == [f"map {OLD}"]
    assert setup.manager._maps_stopped
    assert setup.manager._maps_given_up == {}


async def test_a_patrol_silent_after_a_sign_is_given_up_alone(setup: Setup) -> None:
    await patrol(setup, N1)
    setup.robot.errors["map"] = [None, timeout(), timeout()]
    assert await setup.poll() == [f"map {OLD}"]
    assert await setup.poll() == [f"map {N1}"]
    setup.robot.core_map = b"a new core map"
    assert await setup.poll(seconds=300) == [f"map {N1}"]
    assert setup.manager._maps_given_up == {N1: NO_ANSWER}
    assert not setup.manager._maps_stopped
    assert pause_of(setup).row == 1  # MQTT works: the second one did not count


async def test_a_patrol_silent_three_times_is_given_up_without_a_sign(
    setup: Setup,
) -> None:
    await patrol(setup, N1)
    assert await asked(setup, OLD) == PastMapAnswer("ready")
    setup.robot.errors["map"] = [timeout()] * 3
    assert await setup.poll() == [f"map {N1}"]
    assert await setup.poll(seconds=300) == [f"map {N1}"]
    assert setup.manager._maps_given_up == {}
    assert await setup.poll(seconds=600) == [f"map {N1}"]
    assert setup.manager._maps_given_up == {N1: NO_ANSWER}
    assert not setup.manager._maps_stopped
    # Nothing says that MQTT works, so all three count: the requests pause.
    assert pause_of(setup).level == 0


async def silent_three_times(setup: Setup) -> None:
    """The map of the patrol N1 is given up, and nothing said that MQTT works."""
    await patrol(setup, N1)
    assert await asked(setup, OLD) == PastMapAnswer("ready")
    setup.robot.errors["map"] = [timeout()] * 3
    for seconds in (30, 300, 600):
        assert await setup.poll(seconds=seconds) == [f"map {N1}"]
    assert (await asked(setup, N1)).reason == f"given up: {NO_ANSWER}"
    assert await setup.poll(seconds=3600) == []


async def test_a_patrol_given_up_without_a_sign_is_asked_again_after_one(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await silent_three_times(setup)
    await news(setup, N2)
    setup.robot.core_map = b"a new core map"
    # A clean still goes first.
    assert await setup.poll() == [f"map {N2}"]
    assert "asked once more" not in caplog.text
    assert await asked(setup, N1, fetch=False) == PastMapAnswer("pending")
    assert await setup.poll() == [f"map {N1}"]
    assert f"record {N1} asked once more, as MQTT works again" in caplog.text
    assert maps(setup).get(N1) is not None


@pytest.mark.parametrize("last", [timeout(), PastMapUnavailable("empty")])
async def test_that_one_more_request_is_the_last(setup: Setup, last: Exception) -> None:
    await silent_three_times(setup)
    setup.robot.errors["map"] = [last]
    for number, requests in ((1, [f"map {N1}"]), (2, []), (3, [])):
        setup.robot.core_map = b"core map %d" % number
        assert await setup.poll(seconds=3600) == requests
    assert N1 in setup.manager._maps_given_up
    assert not setup.manager._maps_stopped


async def test_a_failure_of_ours_leaves_that_one_more_request(setup: Setup) -> None:
    await silent_three_times(setup)
    await news(setup, N2)
    setup.robot.core_map = b"a new core map"
    # The update that shows the sign asks for the map of a clean.
    assert await setup.poll() == [f"map {N2}"]
    setup.robot.errors["map"] = [RuntimeError("no connection"), timeout()]
    # The open tells that it will be asked again, not that it is given up.
    assert (await asked(setup, N1)).status == "busy"
    assert await setup.poll(seconds=3600) == [f"map {N1}"]
    assert (await asked(setup, N1)).reason == f"given up: {NO_ANSWER}"


async def test_a_clean_silent_twice_does_not_hold_the_patrols_back_in_a_pause(
    setup: Setup,
) -> None:
    await patrol(setup, N1)
    setup.robot.errors["map"] = [timeout()] * 4
    assert await setup.poll() == [f"map {OLD}"]
    assert await setup.poll() == [f"map {N1}"]
    assert await setup.poll(seconds=300) == [f"map {OLD}"]
    assert pause_of(setup).paused
    # The probe of the step is the patrol, silent once, not the clean, silent twice.
    assert await setup.poll(seconds=300) == [f"map {N1}"]
    # Both silent twice: the clean goes first again.
    assert await setup.poll(seconds=600) == [f"map {OLD}"]
    assert await setup.poll() == [f"map {N1}"]


async def test_the_probe_of_a_patrol_given_up_on_a_sign_ends(setup: Setup) -> None:
    await patrol(setup, N1)
    assert await asked(setup, OLD) == PastMapAnswer("ready")
    setup.robot.errors["map"] = [timeout(), timeout()]
    assert await setup.poll() == [f"map {N1}"]
    for _ in range(2):  # with the map's, three in a row
        setup.manager.photos.note_timeout()
    setup.robot.core_map = b"a new core map"  # a sign, and the step ends
    assert await setup.poll() == [f"map {N1}"]
    assert setup.manager._maps_given_up == {N1: NO_ANSWER}
    pause = pause_of(setup)
    assert not pause.probe_in_flight
    assert pause.level == 0  # its step starts again
    assert setup.manager.photos.pause_seconds_left() == 300


async def test_a_patrol_that_left_the_history_meanwhile_times_out_as_a_patrol(
    setup: Setup,
) -> None:
    assert await asked(setup, OLD) == PastMapAnswer("ready")
    await patrol(setup, N1)
    setup.robot.errors["map"] = [timeout()]
    await hold_map(setup)
    del setup.manager.history._cache.records[N1]
    await setup.release()
    assert pause_of(setup).row == 1
    assert pause_of(setup).map_timeout_proofs is None


async def test_a_map_asked_as_that_of_a_patrol_is_kept_as_one(setup: Setup) -> None:
    """Also when the record tells another type by the time it comes."""
    robot_of(setup).found = PastMap(
        PNG, MapObstacles(100, 100, (MapObstacle(None, None, "k", 49, 86, 0.5, 0.5),))
    )
    assert await asked(setup, OLD) == PastMapAnswer("ready")
    await patrol(setup, N1)
    await hold_map(setup)
    records = setup.manager.history._cache.records
    records[N1] = replace(records[N1], raw_clean_type=None)
    await setup.release()
    stored = maps(setup).get(N1)
    assert stored is not None
    assert stored.obstacles is None


async def test_a_command_the_robot_does_not_know_for_a_patrol_stops_all_maps(
    setup: Setup,
) -> None:
    await patrol(setup, N1)
    setup.robot.errors["map"] = [PastMapsRefused("unknown_method")]
    assert (await asked(setup, N1)).status == "unavailable"
    assert setup.manager._maps_stopped


async def test_an_unreadable_map_of_a_patrol_is_given_up_at_once(setup: Setup) -> None:
    await patrol(setup, N1)
    setup.robot.errors["map"] = [PastMapUnavailable("unparseable")]
    answer = await asked(setup, N1)
    assert answer.reason == "given up: no map: unparseable"
    assert await setup.poll() == [f"map {OLD}"]
    assert await setup.poll(seconds=3600) == []


async def early_in_the_tail(setup: Setup) -> None:
    """A clean ended; the dock works on; its record is read early (and again later)."""
    robot = robot_of(setup)
    finished = CleanTimeline(
        N1,
        [
            timeline_event(CleanTimelineEventType.clean_start, N1),
            timeline_event(CleanTimelineEventType.task_end, N1 + 1),
        ],
    )
    robot.current = finished
    await setup.poll(ACTIVE)
    await setup.poll(IDLE)  # the tail begins, and its first read sees the task end
    robot.ids.append(N1)
    assert await setup.poll(IDLE) == ["live", f"record {N1}"]
    assert N1 in setup.manager.history._cache.reread
    assert setup.manager._activity.in_tail


async def test_early_record_is_not_due_until_its_second_read(setup: Setup) -> None:
    await early_in_the_tail(setup)
    reqs: list[str] = []
    for _ in range(8):  # until the tail is over, then the second read
        reqs += await setup.poll(IDLE, seconds=60)
    plain = [r for r in reqs if r != "live"]
    assert plain == [f"record {N1}", f"map {N1}", f"map {OLD}"]
    assert setup.manager.history.is_final(N1)
    assert maps(setup).get(N1) is not None


# A user's open before the record's second read: the clean has ended.


EARLY = f"Past map of {SHORT}: record {N1} asked before its second read"
EARLY_FAILED = f"Past map of {SHORT}: no map of record {N1} before its second read: "
EARLY_REASON = "no map before the record's second read"
NOT_FINAL = "the record is read again after the dock work: "


async def test_an_open_after_the_task_end_fetches_and_keeps_the_map(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await early_in_the_tail(setup)
    assert await asked(setup, N1) == PastMapAnswer("ready")
    assert maps(setup).get(N1) is not None
    assert setup.manager._activity.in_tail
    assert EARLY in caplog.messages
    reqs: list[str] = []
    for _ in range(8):  # the tail ends, the record is read again
        reqs += await setup.poll(IDLE, seconds=60)
    assert [r for r in reqs if r != "live"] == [f"record {N1}", f"map {OLD}"]


async def test_the_dock_work_without_a_reported_end_still_refuses(
    setup: Setup,
) -> None:
    await early_in_the_tail(setup)
    robot_of(setup).current = CleanTimeline(
        N1,
        [
            *robot_of(setup).current.events,
            timeline_event(CleanTimelineEventType.clean_resume, N1 + 2),
        ],
    )
    await setup.poll(IDLE)
    assert (await asked(setup, N1)).status == "busy"
    no_map_requests(setup.robot.requests)


@pytest.mark.parametrize(
    ("live", "why"),
    [
        (CleanTimeline(None, []), "no live events"),
        (
            CleanTimeline(
                N2, [timeline_event(CleanTimelineEventType.task_end, N2 + 1)]
            ),
            f"the live timeline begins at {N2}, the record at {N1} (-1000 s)",
        ),
        (
            CleanTimeline(N1, [timeline_event(CleanTimelineEventType.clean_start, N1)]),
            "no task end",
        ),
    ],
    ids=["no events", "another clean", "no task end"],
)
async def test_a_record_not_read_for_good_needs_a_reported_end(
    setup: Setup,
    caplog: pytest.LogCaptureFixture,
    live: CleanTimeline,
    why: str,
) -> None:
    await news(setup, N1)
    setup.manager.history._cache.reread.add(N1)  # its second read is still to come
    setup.manager.live = replace(setup.manager.live, timeline=live)
    answer = await asked(setup, N1)
    assert (answer.status, answer.reason) == ("busy", NOT_FINAL + why)
    assert f"Past map of {SHORT}: not requested: {answer.reason}" in caplog.messages
    no_map_requests(setup.robot.requests)


@pytest.mark.parametrize(
    ("live_begin", "status"),
    [(N1, "ready"), (N1 - 1, "ready"), (N1 - 5, "ready"), (N1 - 6, "busy")],
    ids=["same second", "record one second later", "the largest skew", "too far"],
)
async def test_the_early_open_takes_a_record_begun_a_moment_after_the_live_timeline(
    setup: Setup, live_begin: int, status: str
) -> None:
    await news(setup, N1)
    setup.manager.history._cache.reread.add(N1)  # its second read is still to come
    live = CleanTimeline(
        live_begin,
        [
            timeline_event(CleanTimelineEventType.clean_start, live_begin),
            timeline_event(CleanTimelineEventType.task_end, live_begin + 100),
        ],
    )
    setup.manager.live = replace(setup.manager.live, timeline=live)
    assert (await asked(setup, N1)).status == status


def nothing_left(setup: Setup) -> None:
    pause = pause_of(setup)
    assert (pause.map_timeouts, pause.map_timeout_proofs, pause.map_retries) == (
        {},
        None,
        {},
    )
    assert (pause.paused, pause.row) == (False, 0)
    assert setup.manager._maps_silent == {}
    assert setup.manager._maps_given_up == {}
    assert not setup.manager._maps_stopped


@pytest.mark.parametrize(
    ("error", "why"),
    [
        (PastMapUnavailable("error answer"), "no map: error answer"),
        (PastMapUnavailable("empty"), "no map: empty"),
        (RobotTimeout("silent"), "the robot did not answer"),
        (ConnectionError("down"), "the request failed: ConnectionError"),
    ],
    ids=["error", "empty", "timeout", "failure"],
)
async def test_a_failed_early_map_leaves_no_trace(
    setup: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception,
    why: str,
) -> None:
    await early_in_the_tail(setup)
    setup.robot.errors["map"] = [error] * 3
    for _ in range(3):  # three timeouts in a row would pause
        answer = await asked(setup, N1)
        assert (answer.status, answer.reason) == ("busy", EARLY_REASON)
        nothing_left(setup)
    assert EARLY_FAILED + why in caplog.messages
    # The background stays silent in the tail, and asks after the second read.
    reqs: list[str] = []
    for _ in range(8):
        reqs += await setup.poll(IDLE, seconds=60)
    assert [r for r in reqs if r != "live"][:2] == [f"record {N1}", f"map {N1}"]
    assert maps(setup).get(N1) is not None


async def test_an_early_map_that_cannot_be_kept_gives_nothing_up(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await early_in_the_tail(setup)
    robot_of(setup).found = PastMap(b"not a png", None)
    answer = await asked(setup, N1)
    assert (answer.status, answer.reason) == ("busy", EARLY_REASON)
    nothing_left(setup)
    assert EARLY_FAILED + "not stored: refused or known before" in caplog.messages


async def test_an_early_map_of_an_unknown_command_stops_the_maps(
    setup: Setup,
) -> None:
    await early_in_the_tail(setup)
    setup.robot.errors["map"] = [PastMapsRefused("unknown_method")]
    answer = await asked(setup, N1)
    assert answer.status == "unavailable"
    assert setup.manager._maps_stopped


async def held_open(setup: Setup) -> asyncio.Future[PastMapAnswer]:
    """An open of N1 whose map request stays in flight."""
    setup.robot.held = {"map"}
    setup.robot.gate = asyncio.Event()
    opened = asyncio.ensure_future(asked(setup, N1))
    await steps()
    assert setup.manager._map_task is not None
    return opened


async def test_a_clean_that_starts_during_an_early_request_keeps_the_map(
    setup: Setup,
) -> None:
    await early_in_the_tail(setup)
    opened = await held_open(setup)
    robot_of(setup).current = CleanTimeline(N2, [])
    await setup.poll(ACTIVE, seconds=10)
    assert setup.manager._activity.was_active
    await setup.release()
    assert await opened == PastMapAnswer("ready")
    assert maps(setup).get(N1) is not None


async def test_a_live_read_abandons_an_early_request_after_30_seconds(
    setup: Setup,
) -> None:
    await early_in_the_tail(setup)
    opened = await held_open(setup)
    assert await setup.poll(IDLE, seconds=10) == []  # the read waits
    assert await setup.poll(IDLE, seconds=HISTORY_YIELD_SECONDS) == ["live"]
    answer = await opened
    assert (answer.status, answer.reason) == ("busy", "the request was abandoned")
    nothing_left(setup)


@pytest.mark.parametrize(
    ("error", "row"),
    [
        (PastMapUnavailable("error answer"), 0),
        (PastMapUnavailable("empty"), 0),
        (RobotTimeout("silent"), 2),
    ],
    ids=["error", "empty", "timeout"],
)
async def test_only_an_answer_to_an_early_request_breaks_the_row_of_timeouts(
    setup: Setup, error: Exception, row: int
) -> None:
    await early_in_the_tail(setup)
    pause_of(setup).row = 2
    setup.robot.errors["map"] = [error]
    assert (await asked(setup, N1)).reason == EARLY_REASON
    assert (pause_of(setup).row, pause_of(setup).paused) == (row, False)


async def test_an_early_failure_is_not_told_for_a_later_request(
    setup: Setup,
) -> None:
    await early_in_the_tail(setup)
    setup.robot.errors["map"] = [PastMapUnavailable("empty")]
    assert (await asked(setup, N1)).reason == EARLY_REASON
    opened = await held_open(setup)
    assert await setup.poll(IDLE, seconds=10) == []  # the read waits
    assert await setup.poll(IDLE, seconds=HISTORY_YIELD_SECONDS) == ["live"]
    assert (await opened).reason == "the request was abandoned"


async def test_an_open_while_a_live_read_is_in_flight_is_busy(setup: Setup) -> None:
    await early_in_the_tail(setup)
    assert await setup.hold("live") == ["live"]
    assert (await asked(setup, N1)).status == "busy"
    await setup.release()
    no_map_requests(setup.robot.requests)


async def test_open_refused_for_the_clean_in_progress_and_the_dock_tail(
    setup: Setup,
) -> None:
    await news(setup, N1)  # its map has not been fetched yet
    # A clean begins before N1: the id N1 and above belong to the clean in progress.
    setup.robot.current = CleanTimeline(BASE + 500, [])
    await setup.poll(ACTIVE)
    assert setup.manager._clean_begin == BASE + 500
    assert (await asked(setup, N1)).status == "busy"
    # An older finished clean may be asked while the clean runs.
    assert await asked(setup, OLD) == PastMapAnswer("ready")
    assert setup.robot.maps() == [OLD]
    # In the tail after the clean nothing is asked.
    await setup.poll(IDLE)
    assert setup.manager._activity.in_tail
    assert (await asked(setup, N1)).status == "busy"
    assert setup.robot.maps() == [OLD]


async def test_live_read_waits_then_abandons_without_counting(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    await hold_map(setup)
    # A clean starts; its live read waits for the young map request.
    assert await setup.poll(ACTIVE, seconds=10) == []
    assert WAITS in caplog.messages
    assert setup.manager._map_task is not None
    # The request is older than the limit: the read abandons it.
    seconds = HISTORY_YIELD_SECONDS
    assert await setup.poll(ACTIVE, seconds=seconds) == ["live"]
    assert YIELDED in caplog.messages
    assert any(m.startswith(ABANDONED) for m in caplog.messages)
    assert setup.manager._map_task is None
    # Nothing counted: no timeout, not given up, and the map is still due.
    assert pause_of(setup).row == 0
    assert setup.manager._maps_given_up == {}
    assert setup.manager._next_past_map() == N1
    assert maps(setup).get(N1) is None


async def test_a_request_exactly_as_old_as_the_limit_still_waits(setup: Setup) -> None:
    await news(setup, N1)
    await hold_map(setup)
    assert await setup.poll(ACTIVE, seconds=HISTORY_YIELD_SECONDS) == []
    assert setup.manager._map_task is not None


async def test_history_request_waits_for_map_and_starts_when_it_ends(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    await hold_map(setup)
    setup.robot.ids.append(N2)
    assert await setup.poll() == []  # the record waits
    assert any(
        "past map request in flight" in m and m.startswith("History of")
        for m in caplog.messages
    )
    assert await setup.release() == [f"record {N2}"]
    assert maps(setup).get(N1) is not None


async def test_tap_gets_busy_while_a_map_job_runs(setup: Setup) -> None:
    give_photos(setup)
    await news(setup, N1)
    await hold_map(setup)
    async with asyncio.timeout(ANSWER_SECONDS):
        answer = await setup.manager.async_obstacle_photo(uid(0))
    assert answer.error == "busy"
    assert answer.reason == "past map request in flight"
    assert setup.robot.maps() == [N1]
    # The map job was not abandoned by the tap.
    assert setup.manager._map_task is not None
    await setup.release()
    assert maps(setup).get(N1) is not None


@pytest.mark.parametrize("options", [{CONF_SAVE_PHOTOS: True}])
async def test_photo_request_waits_while_a_map_job_runs(setup: Setup) -> None:
    await news(setup, N1)  # the capture question, for the tab, has gone already
    await hold_map(setup)
    give_photos(setup)  # a photo is wanted now
    assert await setup.poll() == []
    # It does not even queue for the run's photo job.
    assert run(setup).waiting == {}
    assert setup.manager._photo_task is None
    assert not [r for r in setup.robot.requests if r.startswith("photo")]
    # Once the map is kept, the photos go at once.
    assert await setup.release() == [f"photo {photo_id}" for photo_id in IDS]


@pytest.mark.parametrize("options", [{CONF_SAVE_PHOTOS: True}])
async def test_map_job_does_not_start_while_a_photo_request_is_in_flight(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    give_photos(setup)
    requests = await setup.hold("photo")
    assert [r.startswith("photo") for r in requests] == [True]
    task = setup.manager._photo_task
    assert task is not None
    for _ in range(2):
        no_map_requests(await setup.poll())
    assert not task.done()
    assert not [m for m in caplog.messages if m.startswith("Abandoning")]
    await setup.release()
    assert not task.cancelled()
    # The photos go first, then the maps.
    seen: list[str] = []
    for _ in range(5):
        seen += await setup.poll()
    assert seen[-2:] == [f"map {N1}", f"map {OLD}"]


@pytest.mark.parametrize("kind", ["history", "live"])
async def test_map_job_never_cancels_photo_history_or_live(
    setup: Setup, caplog: pytest.LogCaptureFixture, kind: str
) -> None:
    await news(setup, N1)
    manager = setup.manager
    if kind == "history":
        setup.robot.ids.append(N2)
        assert await setup.hold("record") == [f"record {N2}"]
        task = manager._history_task

        async def clear() -> None:
            await setup.release()

    else:
        clear = await _live_in_flight(setup)
        task = manager._task
    assert task is not None
    # With the other request in flight, the map is not sent, nor abandons it.
    for _ in range(2):
        no_map_requests(await setup.poll())
    assert not task.done()
    assert not [m for m in caplog.messages if m.startswith("Abandoning")]
    assert manager._map_task is None
    await clear()
    await setup.settle()
    assert not task.cancelled()
    if kind == "history":
        assert manager.history.get(N2) is not None


async def test_record_on_demand_waits_for_map_job(setup: Setup) -> None:
    await news(setup, N1)
    await hold_map(setup)
    setup.robot.ids.append(N2)  # listed, not read yet
    ask = asyncio.ensure_future(setup.manager.async_get_record(N2))
    await steps()
    assert not ask.done()
    assert setup.robot.requests.count(f"record {N2}") == 0
    assert setup.manager._map_task is not None  # not abandoned
    await setup.release()
    async with asyncio.timeout(ANSWER_SECONDS):
        record = await ask
    assert record is not None
    assert record.begin == N2
    assert setup.robot.requests.count(f"record {N2}") == 1
    assert maps(setup).get(N1) is not None


# The robot's answers.


async def test_a_timeout_is_asked_again_and_counts_towards_the_pause(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1, N2)
    setup.robot.errors["map"] = [timeout(), None, None, timeout()]
    assert await setup.poll() == [f"map {N2}"]
    assert pause_of(setup).row == 1
    assert AGAIN.format(N2, 1, NO_ANSWER, "5 min") in caplog.messages
    # Not given up, and the maps of the vacuum go on: the other record meanwhile.
    assert setup.manager._maps_given_up == {}
    assert not setup.manager._maps_stopped
    assert setup.manager.past_map_state(N2) == PastMapAnswer("pending")
    assert await setup.poll() == [f"map {N1}"]
    assert maps(setup).get(N1) is not None
    assert pause_of(setup).row == 0
    assert await setup.poll() == [f"map {OLD}"]  # an older record goes on too
    # Asked again 5 minutes after its timeout, then 10.
    assert await setup.poll(seconds=239) == []
    assert await setup.poll(seconds=1) == [f"map {N2}"]
    assert AGAIN.format(N2, 2, NO_ANSWER, "10 min") in caplog.messages
    assert await setup.poll(seconds=599) == []
    assert await setup.poll(seconds=1) == [f"map {N2}"]
    assert maps(setup).get(N2) is not None
    assert pause_of(setup).map_retries == {}


async def test_an_open_that_timed_out_is_busy(setup: Setup) -> None:
    await news(setup, N1)
    setup.robot.errors["map"] = [timeout()]
    answer = await asked(setup, N1)
    assert answer == PastMapAnswer("busy")
    assert answer.reason == NO_ANSWER
    assert setup.manager.past_map_state(N1) == PastMapAnswer("pending")
    assert await asked(setup, N1) == PastMapAnswer("ready")


async def test_a_photo_timeout_is_a_robot_timeout() -> None:
    assert issubclass(PhotoTimeout, RobotTimeout)


@pytest.mark.parametrize(
    ("error", "after"),
    [
        (None, 0),
        (PastMapUnavailable("empty"), 0),
        (PastMapsRefused("unknown_method"), 0),
        (ValueError("x"), 1),
    ],
)
async def test_any_answer_ends_the_row_of_timeouts(
    setup: Setup, error: Exception | None, after: int
) -> None:
    await news(setup, N1)
    setup.manager.photos.note_timeout()
    setup.robot.errors["map"] = [error]
    assert await setup.poll() == [f"map {N1}"]
    assert pause_of(setup).row == after
    # No answer is a sign that MQTT works: only photos and core's map are.
    assert pause_of(setup).proofs == 0


async def test_a_pause_holds_map_jobs_back_and_an_open_is_its_probe(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    for _ in range(3):
        setup.manager.photos.note_timeout()
    assert await setup.poll() == []
    # Pending, so that the card still opens it.
    assert await asked(setup, N1, fetch=False) == PastMapAnswer("pending")
    setup.robot.errors["map"] = [timeout()]
    answer = await asked(setup, N1)  # the probe
    assert answer == PastMapAnswer("busy")
    assert answer.reason == NO_ANSWER
    assert PROBE.format("past map") in caplog.messages
    assert pause_of(setup).level == 1
    # The next step: an open waits for its end.
    paused = await asked(setup, N1)
    assert paused == PastMapAnswer("busy")
    assert paused.reason == "requests paused: the robot did not answer"
    assert setup.robot.maps() == [N1]
    setup.clock.now += 600
    assert await asked(setup, N1) == PastMapAnswer("ready")  # answered
    assert not pause_of(setup).paused
    assert RESUMED.format("answered") in caplog.messages


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (PastMapUnavailable("empty"), "no map: empty"),
        (PastMapUnavailable("unparseable"), "no map: unparseable"),
        (PastMapUnavailable("error answer"), "no map: error answer"),
        (PastMapsUnsupported("no map channel"), "not supported"),
    ],
)
async def test_unavailable_gives_up_with_logged_reason(
    setup: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception,
    reason: str,
) -> None:
    await news(setup, N1)
    setup.robot.errors["map"] = [error]
    assert await setup.poll() == [f"map {N1}"]
    assert f"Past map of {SHORT}: given up record {N1}: {reason}" in caplog.messages
    assert "secret payload" not in caplog.text
    # Not asked again in this run, and the vacuum's other maps are not stopped.
    assert await setup.poll() == [f"map {OLD}"]
    assert await setup.poll() == []
    assert not setup.manager._maps_stopped
    answer = await asked(setup, N1)
    assert answer == PastMapAnswer("unavailable")
    assert answer.reason == f"given up: {reason}"


async def test_open_asks_once_with_fetch_true_and_nothing_with_false(
    setup: Setup,
) -> None:
    # Before the background got to it: only a user's request asks.
    assert await asked(setup, OLD, fetch=False) == PastMapAnswer("pending")
    assert setup.robot.maps() == []
    assert await asked(setup, OLD, fetch=True) == PastMapAnswer("ready")
    assert setup.robot.maps() == [OLD]
    assert await asked(setup, OLD, fetch=True) == PastMapAnswer("ready")
    assert await asked(setup, OLD, fetch=False) == PastMapAnswer("ready")
    assert await setup.poll() == []
    assert setup.robot.maps() == [OLD]
    assert maps(setup).get(OLD) is not None


async def test_open_requires_listed_id(
    setup: Setup,
) -> None:
    answer = await asked(setup, BASE - 5)
    assert answer == PastMapAnswer("unavailable")
    assert answer.reason == "not in the history"
    # A record kept, but no longer listed: the robot would time out for the id.
    setup.robot.ids.remove(OLD)
    answer = await asked(setup, OLD)
    assert answer == PastMapAnswer("unavailable")
    assert answer.reason == "not listed by the robot"
    assert setup.robot.maps() == []


async def test_open_joins_a_job_in_flight_for_the_same_record(setup: Setup) -> None:
    await news(setup, N1)
    await hold_map(setup)
    joined = asyncio.ensure_future(asked(setup, N1))
    other = await asked(setup, OLD)
    await steps()
    assert not joined.done()
    assert other.status == "busy"
    assert other.reason == "past map request for another record in flight"
    await setup.release()
    assert await joined == PastMapAnswer("ready")
    # One request served both.
    assert setup.robot.maps() == [N1]


async def test_the_caller_going_away_leaves_the_job_running(setup: Setup) -> None:
    await news(setup, N1)
    await hold_map(setup)
    joined = asyncio.ensure_future(asked(setup, N1))
    await steps()
    joined.cancel()
    await steps()
    assert setup.manager._map_task is not None
    assert not setup.manager._map_task.cancelled()
    await setup.release()
    assert maps(setup).get(N1) is not None


async def test_stop_during_write_finishes_the_write(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    await news(setup, N1)
    writing, proceed = threading.Event(), threading.Event()
    real = store_module._write

    def slow(path: Path, content: bytes) -> None:
        writing.set()
        assert proceed.wait(ANSWER_SECONDS)
        real(path, content)

    monkeypatch.setattr(store_module, "_write", slow)
    # No settling: the write waits for us.
    setup.clock.now += 30
    setup.core.poll(**IDLE)
    try:
        assert await setup.hass.async_add_executor_job(writing.wait, ANSWER_SECONDS)
        stopping = asyncio.ensure_future(setup.manager.async_stop())
        await steps()
        # The job is cancelled, but stopping waits for the write of the store.
        assert not stopping.done()
    finally:
        proceed.set()  # never leave the writer waiting
    async with asyncio.timeout(ANSWER_SECONDS):
        await stopping
    assert maps(setup).get(N1) is not None
    path = maps(setup).path(N1)
    assert path is not None
    assert path.read_bytes() == PNG


async def test_stop_abandons_the_map_request_in_flight(setup: Setup) -> None:
    await news(setup, N1)
    await hold_map(setup)
    task = setup.manager._map_task
    assert task is not None
    async with asyncio.timeout(ANSWER_SECONDS):
        await setup.manager.async_stop()
    assert task.cancelled()
    assert maps(setup).get(N1) is None
    assert pause_of(setup).row == 0
    assert setup.manager._maps_given_up == {}


async def test_an_id_the_robot_no_longer_lists_is_not_asked_in_the_background(
    setup: Setup,
) -> None:
    await news(setup, N1)
    setup.robot.ids.remove(N1)
    assert await setup.poll() == [f"map {OLD}"]  # the next one goes instead
    assert await setup.poll() == []
    setup.robot.ids.append(N1)
    assert await setup.poll() == [f"map {N1}"]


async def test_stored_map_is_never_fetched_again(setup: Setup) -> None:
    await news(setup, N1)
    assert await setup.poll() == [f"map {N1}"]
    assert await setup.poll() == [f"map {OLD}"]
    assert await setup.poll() == []
    assert await asked(setup, N1) == PastMapAnswer("ready")
    # A restart: the maps are kept.
    await setup.reload()
    assert await setup.poll() == []
    assert await asked(setup, N1) == PastMapAnswer("ready")
    assert setup.robot.maps() == [N1, OLD]


async def test_early_map_is_never_stored(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    await hold_map(setup)
    # While the request is out the record turns out not to be read for good.
    setup.manager.history._cache.reread.add(N1)
    await setup.release()
    assert maps(setup).get(N1) is None
    assert (
        f"Past map of {SHORT}: record {N1} not stored: not read for good yet"
        in caplog.messages
    )
    # It is not given up: its second read comes, and then the map is asked.
    setup.manager.history._cache.reread.discard(N1)
    assert await setup.poll() == [f"map {N1}"]
    assert maps(setup).get(N1) is not None


async def test_a_record_that_left_the_history_is_not_stored(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    await hold_map(setup)
    del setup.manager.history._cache.records[N1]
    await setup.release()
    assert maps(setup).get(N1) is None
    assert any("no longer in the history" in m for m in caplog.messages)


async def test_a_rotated_map_is_stored_without_pins(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    robot_of(setup).found = PastMap(PNG, None)  # as on a rotated map
    assert await setup.poll() == [f"map {N1}"]
    stored = maps(setup).get(N1)
    assert stored is not None
    assert stored.obstacles is None
    assert f"Past map of {SHORT}: stored without pins, rotated map" in caplog.messages


async def test_a_refused_write_gives_the_record_up(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    robot_of(setup).found = PastMap(b"not a png", None)
    assert await setup.poll() == [f"map {N1}"]
    assert await setup.poll() == [f"map {OLD}"]  # refused too
    assert await setup.poll() == []  # not asked in every update
    assert maps(setup).get(N1) is None
    assert any("given up record" in m and "not stored" in m for m in caplog.messages)


# The option.


@pytest.mark.parametrize("options", [{CONF_KEEP_PAST_MAPS: False}])
async def test_option_off_fetches_nothing_in_background_or_on_open(
    setup: Setup,
) -> None:
    await news(setup, N1)
    for _ in range(3):
        assert await setup.poll() == []
    for fetch in (True, False):
        answer = await asked(setup, N1, fetch=fetch)
        assert answer == PastMapAnswer("unavailable")
        assert answer.reason == "saving off"
    assert setup.robot.maps() == []
    assert maps(setup).count == 0


async def test_switched_off_is_logged_once_per_change(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    off = {CONF_KEEP_PAST_MAPS: False}
    setup.hass.config_entries.async_update_entry(setup.entry, options=off)
    for _ in range(3):
        await setup.poll()
    await asked(setup, OLD)
    assert caplog.messages.count(SWITCHED_OFF) == 1
    setup.hass.config_entries.async_update_entry(setup.entry, options={})
    await setup.poll()
    setup.hass.config_entries.async_update_entry(setup.entry, options=off)
    await setup.poll()
    assert caplog.messages.count(SWITCHED_OFF) == 2


async def test_option_off_still_serves_kept_maps(setup: Setup) -> None:
    await news(setup, N1)
    assert await setup.poll() == [f"map {N1}"]
    setup.hass.config_entries.async_update_entry(
        setup.entry, options={CONF_KEEP_PAST_MAPS: False}
    )
    # What is kept stays shown and is never fetched again; nothing new is asked.
    assert await asked(setup, N1) == PastMapAnswer("ready")
    answer = await asked(setup, OLD)
    assert answer.status == "unavailable"
    assert answer.reason == "saving off"
    await news(setup, N2)
    assert await setup.poll() == []
    assert setup.robot.maps() == [N1]


# What goes wrong.


async def test_nothing_else_due_is_a_condition_of_the_background_job(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    await news(setup, N1)
    due = HistoryJob(N2)
    # Something is due that the manager did not start, whatever the reason.
    monkeypatch.setattr(setup.manager.history, "async_next_due", lambda *_: due)
    monkeypatch.setattr(setup.manager, "_schedule_history", lambda: None)
    assert await setup.poll() == []
    monkeypatch.undo()
    assert await setup.poll() == [f"map {N1}"]


async def test_the_map_wait_is_logged_once_and_ends_with_the_limit(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    await hold_map(setup)
    assert await setup.poll(ACTIVE, seconds=10) == []
    assert await setup.poll(ACTIVE, seconds=10) == []
    assert caplog.messages.count(WAITS) == 1


async def test_a_busy_run_answers_busy_and_sends_nothing(setup: Setup) -> None:
    run(setup).holder = object()  # another vacuum's photo or map job
    answer = await asked(setup, OLD)
    assert answer == PastMapAnswer("busy")
    assert answer.reason == "another photo or map request runs"
    run(setup).holder = None
    assert await asked(setup, OLD) == PastMapAnswer("ready")


async def test_open_when_the_robot_has_no_past_maps_or_the_index_is_unreadable(
    setup: Setup,
) -> None:
    robot_of(setup).supports_past_maps = False
    answer = await asked(setup, OLD)
    assert answer == PastMapAnswer("unavailable")
    assert answer.reason == "robot or library has no past maps"
    robot_of(setup).supports_past_maps = True
    with patch.object(PastMapStore, "readable", False):
        answer = await asked(setup, OLD)
    assert answer == PastMapAnswer("unavailable")
    assert answer.reason == "map index unreadable"
    assert setup.robot.maps() == []


@pytest.mark.parametrize("options", [{CONF_SAVE_PHOTOS: True}])
async def test_open_is_busy_while_a_photo_request_is_in_flight(setup: Setup) -> None:
    await news(setup, N1)
    give_photos(setup)
    assert [r.startswith("photo") for r in await setup.hold("photo")] == [True]
    answer = await asked(setup, OLD)
    assert answer == PastMapAnswer("busy")
    assert answer.reason == "obstacle photo request in flight"
    assert setup.robot.maps() == []
    await setup.release()


async def test_a_stopped_manager_answers_nothing_and_stores_nothing(
    setup: Setup,
) -> None:
    await setup.manager.async_stop()
    answer = await asked(setup, OLD)
    assert answer == PastMapAnswer("unavailable")
    assert answer.reason == "stopping"
    # A map that arrives after the stop is not kept.
    await setup.manager._keep_past_map(OLD, PastMap(PNG, None), False, patrol=False)
    assert maps(setup).get(OLD) is None


async def test_a_failed_write_gives_the_record_up(
    setup: Setup,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def failing(*_: Any) -> bool:
        raise OSError("disk full")

    monkeypatch.setattr(maps(setup), "async_add", failing)
    assert await asked(setup, OLD) == PastMapAnswer("unavailable")
    assert f"Past map of {SHORT}: given up record {OLD}: not stored: OSError" in (
        caplog.messages
    )
    assert "disk full" not in caplog.text


async def test_a_failure_after_the_map_request_is_logged_not_raised(
    setup: Setup,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await news(setup, N1)
    await hold_map(setup)

    def broken() -> None:
        raise RuntimeError("boom")

    monkeypatch.setattr(setup.manager, "_schedule", broken)
    await setup.release()
    assert f"Requests of {SHORT} after the past map request skipped: RuntimeError" in (
        caplog.messages
    )
    assert maps(setup).get(N1) is not None


async def test_a_task_that_cannot_be_created_frees_the_claim(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refuse(*_: Any, **__: Any) -> None:
        raise RuntimeError("no task")

    monkeypatch.setattr(setup.entry, "async_create_background_task", refuse)
    with pytest.raises(RuntimeError):
        setup.manager._start_past_map(OLD, OLD)
    assert run(setup).holder is None


async def test_a_record_on_demand_goes_ahead_when_the_map_job_ends_and_nothing_waits(
    setup: Setup,
) -> None:
    await news(setup, N1)  # the history sent its request in this update
    ask = asyncio.ensure_future(asked(setup, OLD))
    setup.robot.held = {"map"}
    setup.robot.gate = asyncio.Event()
    await steps()
    ask.cancel()  # a joiner going away leaves the job running
    held = asyncio.ensure_future(asked(setup, OLD))
    await steps()
    setup.robot.ids.append(N2)
    record = asyncio.ensure_future(setup.manager.async_get_record(N2))
    await steps()
    assert not record.done()
    await setup.release()
    async with asyncio.timeout(ANSWER_SECONDS):
        assert (await record) is not None
        assert await held == PastMapAnswer("ready")
    assert setup.robot.requests.count(f"record {N2}") == 1


async def test_a_joiner_hears_why_the_job_failed(setup: Setup) -> None:
    await news(setup, N1)
    setup.robot.errors["map"] = [PastMapUnavailable("empty")]
    await hold_map(setup)
    joined = asyncio.ensure_future(asked(setup, N1))
    await steps()
    await setup.release()
    answer = await joined
    assert answer == PastMapAnswer("unavailable")
    assert answer.reason == "given up: no map: empty"


async def test_a_joiner_of_an_abandoned_job_is_told_busy(setup: Setup) -> None:
    await news(setup, N1)
    await hold_map(setup)
    joined = asyncio.ensure_future(asked(setup, N1))
    await steps()
    # A live read that waited the limit abandons the job.
    await setup.poll(ACTIVE, seconds=HISTORY_YIELD_SECONDS + 1)
    answer = await joined
    assert answer == PastMapAnswer("busy")
    assert answer.reason == "the request was abandoned"


async def test_a_joiner_and_a_record_on_demand_are_told_of_the_stop(
    setup: Setup,
) -> None:
    await news(setup, N1)
    await hold_map(setup)
    joined = asyncio.ensure_future(asked(setup, N1))
    setup.robot.ids.append(N2)
    record = asyncio.ensure_future(setup.manager.async_get_record(N2))
    await steps()
    async with asyncio.timeout(ANSWER_SECONDS):
        await setup.manager.async_stop()
        assert await joined == PastMapAnswer("unavailable")
        assert await record is None


# The run's memory, the window of a record on demand, and what a client is told.


async def test_a_reload_keeps_what_the_run_learned_about_maps(
    setup: Setup,
) -> None:
    await news(setup, N1, N2)
    setup.robot.errors["map"] = [PastMapsRefused("unknown_method")]
    assert await setup.poll() == [f"map {N2}"]
    # Every change of the options reloads the integration.
    await setup.reload()
    answer = await asked(setup, N1)
    assert answer.status == "unavailable"  # maps stay stopped for this vacuum
    assert answer.reason == "maps stopped for this run"
    assert await asked(setup, N1, fetch=False) == PastMapAnswer("unavailable")
    assert setup.robot.maps() == [N2]


async def test_a_second_map_job_in_the_window_still_holds_the_record_back(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    await news(setup, N1)
    await hold_map(setup)
    # The background history has nothing to start when the first job ends.
    monkeypatch.setattr(setup.manager, "_schedule_history", lambda: None)
    first_gate = setup.robot.gate
    task = setup.manager._map_task
    assert task is not None
    assert first_gate is not None

    second_started = asyncio.Event()

    def start_another(_: object) -> None:
        # Another client's job takes the slot between the end of the first one
        # and the moment the waiting caller runs again.
        setup.robot.gate = asyncio.Event()
        assert setup.manager._start_past_map(OLD, OLD) is not None
        second_started.set()

    task.add_done_callback(start_another)
    setup.robot.ids.append(N2)
    record = asyncio.ensure_future(setup.manager.async_get_record(N2))
    await steps()
    first_gate.set()
    async with asyncio.timeout(ANSWER_SECONDS):
        await second_started.wait()
    await steps()  # the record caller gets its turn
    # The second map request is in flight: no record request goes out beside it.
    assert setup.manager._map_task is not None
    assert setup.robot.requests.count(f"record {N2}") == 0
    assert not record.done()
    assert setup.robot.gate is not None
    setup.robot.gate.set()
    async with asyncio.timeout(ANSWER_SECONDS):
        assert await record is not None
    assert setup.robot.requests.count(f"record {N2}") == 1


async def test_the_payload_says_unavailable_once_maps_are_stopped_or_the_manager_stops(
    setup: Setup,
) -> None:
    manager = setup.manager
    assert manager.past_map_state(OLD) == PastMapAnswer("pending")
    for _ in range(3):
        manager.photos.note_timeout()
    # A pause is no reason: the card still opens the clean, as the probe.
    assert manager.past_map_state(OLD) == PastMapAnswer("pending")
    manager.photos.stop_maps()
    assert manager.past_map_state(OLD) == PastMapAnswer("unavailable")
    run(setup).maps_stopped.clear()
    assert manager.past_map_state(OLD) == PastMapAnswer("pending")
    await manager.async_stop()
    assert manager.past_map_state(OLD) == PastMapAnswer("unavailable")


async def test_a_refused_background_map_does_not_queue_for_the_run(
    setup: Setup,
) -> None:
    await news(setup, N1)
    run(setup).holder = object()  # another vacuum's photo or map job
    assert await setup.poll() == []
    # Not queued: it must not hold another vacuum's photos back.
    assert run(setup).waiting == {}


async def test_a_joiner_is_not_told_busy_when_the_map_was_left_unstored(
    setup: Setup,
) -> None:
    await news(setup, N1)
    await hold_map(setup)
    joined = asyncio.ensure_future(asked(setup, N1))
    await steps()
    setup.manager.history._cache.reread.add(N1)  # not read for good after all
    await setup.release()
    answer = await joined
    assert answer.status == "unavailable"
    assert answer.reason == "not stored: not read for good yet"


async def test_a_joiner_hears_that_the_record_left_the_history(setup: Setup) -> None:
    await news(setup, N1)
    await hold_map(setup)
    joined = asyncio.ensure_future(asked(setup, N1))
    await steps()
    del setup.manager.history._cache.records[N1]
    await setup.release()
    answer = await joined
    assert answer.status == "unavailable"
    assert answer.reason == "not stored: no longer in the history"


async def test_open_needs_a_readable_history_but_serves_a_kept_map(
    setup: Setup,
) -> None:
    assert await asked(setup, OLD) == PastMapAnswer("ready")
    await news(setup, N1)
    with patch.object(CleanHistory, "readable", False):
        answer = await asked(setup, N1)
        assert answer == PastMapAnswer("unavailable")
        assert answer.reason == "history not readable"
        assert await asked(setup, OLD) == PastMapAnswer("ready")
    assert setup.robot.maps() == [OLD]


async def test_a_reload_keeps_a_give_up_that_did_not_stop_the_maps(
    setup: Setup,
) -> None:
    await news(setup, N1)
    setup.robot.errors["map"] = [PastMapUnavailable("empty")]
    assert await setup.poll() == [f"map {N1}"]
    assert not setup.manager._maps_stopped
    await setup.reload()
    answer = await asked(setup, N1)
    assert answer == PastMapAnswer("unavailable")
    assert answer.reason == "given up: no map: empty"
    assert setup.robot.maps() == [N1]


async def test_two_joiners_of_an_unstored_job_hear_the_same(setup: Setup) -> None:
    await news(setup, N1)
    await hold_map(setup)
    first = asyncio.ensure_future(asked(setup, N1))
    second = asyncio.ensure_future(asked(setup, N1))
    await steps()
    setup.manager.history._cache.reread.add(N1)  # not read for good after all
    await setup.release()
    for joined in (first, second):
        answer = await joined
        assert answer.status == "unavailable"
        assert answer.reason == "not stored: not read for good yet"


# Timeouts: asked again, given up for a record, or the maps of a vacuum stop.


async def test_map_timeouts_with_nothing_else_answering_are_an_ordinary_pause(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1, N2)
    setup.robot.errors["map"] = [timeout(), timeout(), timeout()]
    assert await setup.poll() == [f"map {N2}"]
    assert await setup.poll() == [f"map {N1}"]
    assert await setup.poll(seconds=270) == [f"map {N2}"]  # due again
    assert pause_of(setup).level == 0
    assert not setup.manager._maps_stopped
    assert setup.manager._maps_given_up == {}
    assert await setup.poll() == []
    # The step is over: the background asks one map as the probe, without
    # waiting for its own time; N2, without an answer twice, goes behind N1.
    assert await setup.poll(seconds=300) == [f"map {N1}"]
    assert PROBE.format("past map") in caplog.messages
    assert not pause_of(setup).paused
    assert maps(setup).get(N1) is not None


@pytest.mark.parametrize("sign", ["core map", "photo"])
async def test_a_vacuum_without_maps_stops_them_when_mqtt_works(
    setup: Setup, caplog: pytest.LogCaptureFixture, sign: str
) -> None:
    await news(setup, N1, N2)
    setup.robot.errors["map"] = [timeout(), timeout()]
    assert await setup.poll() == [f"map {N2}"]
    # Meanwhile MQTT works: core gets a new map, or a photo comes for a tap.
    if sign == "core map":
        setup.robot.core_map = b"a new core map"
    else:
        give_photos(setup)
        async with asyncio.timeout(ANSWER_SECONDS):
            answer = await setup.manager.async_obstacle_photo(uid(0))
        assert answer.error is None
    assert pause_of(setup).proofs == (sign == "photo")
    assert await setup.poll() == [f"map {N1}"]  # any map of the vacuum
    reason = "map requests time out while the robot answers others"
    assert STOPPED.format(reason) in caplog.messages
    assert setup.manager._maps_stopped
    # The second one did not count (a photo answered broke the row).
    assert pause_of(setup).row == (sign == "core map")
    assert await setup.poll() == []
    answer = await asked(setup, N1)
    assert answer == PastMapAnswer("unavailable")
    assert answer.reason == "maps stopped for this run"


async def test_a_vacuum_with_a_kept_map_gives_up_only_the_record(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await asked(setup, OLD) == PastMapAnswer("ready")  # a kept map
    # As after a restart: the map is kept, none was received in this run.
    run(setup).pauses.clear()
    await setup.reload()
    assert not pause_of(setup).maps_received
    await news(setup, N2)
    setup.robot.errors["map"] = [timeout(), timeout()]
    assert await setup.poll() == [f"map {N2}"]
    # The sign is a new core map; no other past map is fetched meanwhile.
    setup.robot.core_map = b"a new core map"
    assert await setup.poll(seconds=300) == [f"map {N2}"]
    assert f"Past map of {SHORT}: given up record {N2}: {NO_ANSWER}" in (
        caplog.messages
    )
    assert not setup.manager._maps_stopped
    assert not pause_of(setup).maps_received
    assert maps(setup).get(OLD) is not None
    assert pause_of(setup).row == 1  # the second timeout did not count
    assert pause_of(setup).map_retries == {}


async def test_a_map_received_in_the_run_counts_as_having_maps(
    setup: Setup,
) -> None:
    await news(setup, N1, N2)
    setup.robot.errors["map"] = [None, timeout(), timeout()]
    assert await setup.poll() == [f"map {N2}"]
    assert pause_of(setup).maps_received
    with patch.object(VacuumManager, "_holds_map_of_a_clean", return_value=False):
        assert await setup.poll(seconds=1) == [f"map {N1}"]
        setup.robot.core_map = b"a new core map"
        assert await setup.poll(seconds=300) == [f"map {N1}"]
    assert setup.manager._maps_given_up == {N1: NO_ANSWER}
    assert not setup.manager._maps_stopped


async def test_without_a_sign_between_them_the_record_is_not_given_up(
    setup: Setup,
) -> None:
    assert await asked(setup, OLD) == PastMapAnswer("ready")
    await news(setup, N1)
    setup.robot.core_map = b"a new core map"
    setup.robot.errors["map"] = [timeout(), timeout()]
    assert await setup.poll() == [f"map {N1}"]  # the sign came before it
    assert await setup.poll(seconds=300) == [f"map {N1}"]
    assert setup.manager._maps_given_up == {}
    assert pause_of(setup).row == 2


async def test_a_robot_that_does_not_know_the_command_stops_the_maps(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """For a library that delivers the answer; 7.41.0's map channel does not."""
    await news(setup, N1, N2)
    setup.manager.photos.note_timeout()
    setup.robot.errors["map"] = [PastMapsRefused("unknown_method")]
    assert await setup.poll() == [f"map {N2}"]
    assert STOPPED.format("the robot does not know the command") in caplog.messages
    assert pause_of(setup).row == 0  # it answered
    assert await setup.poll() == []
    assert setup.manager.past_map_state(N1) == PastMapAnswer("unavailable")


async def test_a_map_probe_cancelled_by_a_reload_goes_again(setup: Setup) -> None:
    await news(setup, N1)
    for _ in range(3):
        setup.manager.photos.note_timeout()
    setup.clock.now += 300
    await hold_map(setup)
    assert pause_of(setup).probe_spent
    await setup.reload()
    assert not pause_of(setup).probe_spent
    setup.robot.gate = None
    setup.robot.held = set()
    # The new manager has no news for the background: an open is the probe.
    assert await asked(setup, N1) == PastMapAnswer("ready")
    assert not pause_of(setup).paused


@pytest.mark.parametrize(
    ("error", "level"),
    [(PastMapUnavailable("error answer"), None), (ValueError("ours"), 0)],
)
async def test_the_outcome_of_a_map_probe(
    setup: Setup, error: Exception, level: int | None
) -> None:
    """An error answer ends the pause; a failure of ours starts the step again."""
    await news(setup, N1)
    for _ in range(3):
        setup.manager.photos.note_timeout()
    setup.robot.errors["map"] = [error]
    assert await setup.poll(seconds=300) == [f"map {N1}"]
    assert pause_of(setup).level == level
    if level is None:
        assert setup.manager._maps_given_up[N1] == "no map: error answer"
    else:
        assert setup.manager._maps_given_up == {}
        assert setup.manager.photos.pause_seconds_left() == 300


async def test_a_map_probe_that_sends_nothing_is_given_back(setup: Setup) -> None:
    await news(setup, N1)
    for _ in range(3):
        setup.manager.photos.note_timeout()
    setup.robot.errors["map"] = [PastMapsUnsupported("no map channel")]
    assert (await asked(setup, N1)).status == "unavailable"
    assert not pause_of(setup).probe_spent


async def test_a_map_request_that_fails_on_our_side_is_asked_again(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    """Only the robot's answer is final: the record stays a candidate."""
    setup.robot.ids.remove(OLD)
    await news(setup, N2)  # a lone candidate: the robot lists only this clean
    setup.robot.errors["map"] = [ValueError("secret payload")] * 2
    answer = await asked(setup, N2)
    assert answer == PastMapAnswer("busy")
    why = "the request failed: ValueError"
    assert answer.reason == why
    assert "secret payload" not in caplog.text
    assert AGAIN.format(N2, 1, why, "5 min") in caplog.messages
    assert setup.manager._maps_given_up == {}
    assert setup.manager.past_map_state(N2) == PastMapAnswer("pending")
    assert pause_of(setup).row == 0  # no timeout counted
    # One request per step of the schedule, not one per update.
    for _ in range(9):
        assert await setup.poll() == []
    assert await setup.poll(seconds=30) == [f"map {N2}"]  # the second failure
    assert AGAIN.format(N2, 2, why, "10 min") in caplog.messages
    for _ in range(19):
        assert await setup.poll() == []
    assert await setup.poll(seconds=30) == [f"map {N2}"]
    assert maps(setup).get(N2) is not None
    # A line per request and per change, none per update.
    assert caplog.messages.count(FETCHING_N2.format(N2)) == 3
    assert len(lines(caplog, f"Past map of {SHORT}: record {N2} not answered")) == 2
    assert setup.manager._maps_given_up == {}


async def test_a_map_probe_given_up_on_a_sign_ends_the_probe(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await asked(setup, OLD) == PastMapAnswer("ready")  # has past maps
    await news(setup, N1)
    setup.robot.errors["map"] = [timeout(), timeout()]
    assert await setup.poll() == [f"map {N1}"]
    for _ in range(2):  # with the map's, three in a row
        setup.manager.photos.note_timeout()
    setup.robot.core_map = b"a new core map"  # a sign, and the step ends
    assert await setup.poll() == [f"map {N1}"]  # the probe, given up on the sign
    assert setup.manager._maps_given_up == {N1: NO_ANSWER}
    pause = pause_of(setup)
    assert not pause.probe_in_flight
    assert pause.level == 0  # its step starts again
    assert setup.manager.photos.pause_seconds_left() == 300
    assert caplog.messages.count(PROBE.format("past map")) == 1


@pytest.mark.parametrize("sign", [False, True])
async def test_an_open_that_stopped_the_maps_is_unavailable(
    setup: Setup, sign: bool
) -> None:
    """unknown_method, or silence on a sign for a vacuum without maps."""
    setup.robot.ids.remove(OLD)
    await news(setup, N2)  # a lone candidate: the robot lists only this clean
    if sign:
        setup.robot.errors["map"] = [timeout(), timeout()]
        assert await setup.poll() == [f"map {N2}"]
        setup.robot.core_map = b"a new core map"
        assert await setup.poll() == []  # seen; the record waits for its time
    else:
        setup.robot.errors["map"] = [PastMapsRefused("unknown_method")]
    answer = await asked(setup, N2)  # this request stops the maps
    assert answer == PastMapAnswer("unavailable")
    assert answer.reason == "maps stopped for this run"
    assert setup.manager._maps_stopped
    assert setup.robot.maps().count(N2) == 1 + sign


@pytest.mark.parametrize("options", [{CONF_SAVE_PHOTOS: True}])
async def test_no_map_starts_while_a_photo_is_due(setup: Setup) -> None:
    await news(setup, N1)
    give_photos(setup)
    # A photo that could start but did not: the maps wait for it all the same.
    with patch.object(VacuumManager, "_schedule_photos"):
        no_map_requests(await setup.poll())
    setup.robot.refs = []
    assert await setup.poll() == [f"map {N1}"]


async def test_a_photo_that_cannot_follow_a_map_holds_no_history_back(
    setup: Setup,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await news(setup, N1)
    await hold_map(setup)

    def broken() -> None:
        raise RuntimeError("boom")

    history = Mock(wraps=setup.manager._schedule_history)
    monkeypatch.setattr(setup.manager, "_schedule_photos", broken)
    monkeypatch.setattr(setup.manager, "_schedule_history", history)
    await setup.release()
    assert history.call_count == 1
    assert (
        f"Obstacle photo request of {SHORT} after the past map request skipped: "
        "RuntimeError" in caplog.messages
    )


# A user's control holds the vacuum: no map, and no photo after one.


def allow_rooms(monkeypatch: pytest.MonkeyPatch) -> None:
    """A stub row of the allowlist; nothing real is allowed yet."""
    rule = CommandRule(
        "rooms",
        frozenset({"app_segment_clean"}),
        lambda _c, _d: [("app_segment_clean", [1])],
    )
    monkeypatch.setattr(control, "COMMANDS", MappingProxyType({"rooms": rule}))


def control_started(setup: Setup) -> asyncio.Task[ControlResult]:
    data = {"map": 0, "segments": [16], "repeat": 1}
    return asyncio.ensure_future(async_control(setup.manager, "rooms", data))


async def test_no_map_starts_on_an_update_while_a_control_is_in_flight(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    allow_rooms(monkeypatch)
    await news(setup, N1)
    setup.robot.held = {"control"}
    setup.robot.gate = asyncio.Event()
    held = control_started(setup)
    await steps()

    no_map_requests(await setup.poll())

    await setup.release()
    assert await held == ControlResult("ok")
    # The map was due all along: the next update asks for it.
    assert await setup.poll() == [f"map {N1}"]


@pytest.mark.parametrize("options", [{CONF_SAVE_PHOTOS: True}])
async def test_a_map_that_ends_while_a_control_waits_starts_no_photo(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The map's done callback sees the slot taken: the control goes next."""
    allow_rooms(monkeypatch)
    setup.robot.camera = 0x400  # core's status: the robot takes photos
    await news(setup, N1)
    await hold_map(setup)
    give_photos(setup)
    waiting = control_started(setup)
    await steps()
    assert not waiting.done()

    assert setup.robot.gate is not None
    setup.robot.gate.set()
    setup.robot.gate = None
    setup.robot.held = set()
    assert await waiting == ControlResult("ok")
    await setup.settle()

    # The control went right after the map; the photos only after it.
    requests = setup.robot.requests
    assert requests[requests.index(f"map {N1}") + 1 :] == [
        "control app_segment_clean",
        *(f"photo {photo_id}" for photo_id in IDS),
    ]


# The layers kept beside a kept picture, from the same answer.


LAYER = f"Layers {VACUUM[:6]}: "


def layer_files(setup: Setup) -> dict[int, bytes]:
    """The layer files of the vacuum, decompressed, by record."""
    folder = Path(setup.hass.config.path(DOMAIN, "layers", VACUUM))
    if not folder.is_dir():
        return {}
    return {
        int(path.name.split(".")[0]): gzip.decompress(path.read_bytes())
        for path in folder.iterdir()
    }


async def test_a_kept_map_keeps_its_layers_from_the_same_answer(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)

    assert await setup.poll() == [f"map {N1}"]

    assert maps(setup).get(N1) is not None
    assert layer_files(setup) == {N1: LAYERS}
    assert setup.manager.layers.has(N1)
    assert any(m.startswith(f"{LAYER}record kept, ") for m in caplog.messages)


async def test_a_map_without_any_layer_keeps_a_file_without_data(setup: Setup) -> None:
    await news(setup, N1)
    robot_of(setup).found = PastMap(PNG, None, layers=b"")

    assert await setup.poll() == [f"map {N1}"]

    assert layer_files(setup) == {N1: b""}


async def test_a_cut_that_failed_keeps_the_picture_and_no_layers(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await news(setup, N1)
    robot_of(setup).found = PastMap(PNG, None, layers=None, layers_error="RuntimeError")

    assert await setup.poll() == [f"map {N1}"]

    assert maps(setup).get(N1) is not None
    assert layer_files(setup) == {}
    assert f"{LAYER}not cut (RuntimeError)" in caplog.messages


async def test_the_layers_are_there_before_the_picture_is_told(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A client that reads ``ready`` finds the file to draw the map from."""
    await news(setup, N1)
    add = PastMapStore.async_add
    there: list[bool] = []

    async def adding(store: PastMapStore, record_id: int, *args: Any) -> bool:
        there.append(setup.manager.layers.has(record_id))
        return await add(store, record_id, *args)

    monkeypatch.setattr(PastMapStore, "async_add", adding)
    assert await setup.poll() == [f"map {N1}"]
    assert there == [True]
    assert maps(setup).get(N1) is not None


@pytest.mark.parametrize("of_patrol", [False, True])
async def test_a_request_cut_off_before_the_picture_is_asked_again(
    setup: Setup, monkeypatch: pytest.MonkeyPatch, of_patrol: bool
) -> None:
    """The file alone is no kept map, and it is the file of the map that comes then."""
    robot_of(setup).found = PastMap(PNG, MapObstacles(100, 100, ()), layers=LAYERS)
    await (patrol if of_patrol else news)(setup, N1)
    add = PastMapStore.async_add

    async def cut_off(*_args: Any) -> bool:
        raise asyncio.CancelledError

    monkeypatch.setattr(PastMapStore, "async_add", cut_off)
    with contextlib.suppress(asyncio.CancelledError):
        await asked(setup, N1)
    assert layer_files(setup) == {N1: LAYERS}
    assert maps(setup).get(N1) is None
    assert setup.manager.past_map_state(N1) == PastMapAnswer("pending")
    view = await setup.manager.async_record_drawing(N1)
    assert view.drawing == MapDrawingNone("no_data")

    monkeypatch.setattr(PastMapStore, "async_add", add)
    assert await asked(setup, N1) == PastMapAnswer("ready")
    assert robot_of(setup).maps().count(N1) == 2
    assert layer_files(setup)[N1] == LAYERS
    # The figures of a clean have both, of the file and of the picture.
    await setup.settle()
    row = setup.manager.clean_rows.get(N1)
    assert row is not None
    assert (row.map_rooms is None, row.obstacles) == (
        (True, None) if of_patrol else (False, {})
    )


async def test_a_file_without_a_picture_goes_with_its_record(setup: Setup) -> None:
    await news(setup, N1)
    robot_of(setup).found = PastMap(b"not a png", None, layers=LAYERS)

    assert await setup.poll() == [f"map {N1}"]

    assert maps(setup).get(N1) is None
    assert layer_files(setup) == {N1: LAYERS}
    await setup.manager._async_prune_past_maps()
    assert layer_files(setup) == {N1: LAYERS}
    del setup.manager.history._cache.records[N1]
    await setup.manager._async_prune_past_maps()
    assert layer_files(setup) == {}


@pytest.mark.parametrize("why", ["left the history", "not read for good"])
async def test_a_picture_not_kept_keeps_no_layers(setup: Setup, why: str) -> None:
    await news(setup, N1)
    await hold_map(setup)
    if why == "left the history":
        del setup.manager.history._cache.records[N1]
    else:
        setup.manager.history._cache.reread.add(N1)

    await setup.release()

    assert maps(setup).get(N1) is None
    assert layer_files(setup) == {}


async def test_an_early_map_that_was_kept_keeps_its_layers(setup: Setup) -> None:
    await early_in_the_tail(setup)

    assert await asked(setup, N1) == PastMapAnswer("ready")

    assert layer_files(setup) == {N1: LAYERS}


@pytest.mark.parametrize("suspends", [False, True])
async def test_a_record_that_left_the_history_meanwhile_gets_no_picture(
    setup: Setup, monkeypatch: pytest.MonkeyPatch, suspends: bool
) -> None:
    await news(setup, N1)
    write = LayerStore.async_write

    async def write_and_forget(store: LayerStore, record_id: int, data: bytes) -> bool:
        # Written: for real after a suspension, or, so that the job cannot
        # suspend anywhere (the robot here never does), without touching the
        # store, whose writes may or may not suspend.
        written = True
        if suspends:
            await asyncio.sleep(0)
            written = await write(store, record_id, data)
        del setup.manager.history._cache.records[record_id]
        return written

    monkeypatch.setattr(LayerStore, "async_write", write_and_forget)
    create = setup.manager.entry.async_create_background_task
    done_at_start: list[bool] = []

    def created(*args: Any, **kwargs: Any) -> asyncio.Task[Any]:
        task = create(*args, **kwargs)
        if "past map" in args[2]:
            done_at_start.append(task.done())
        return task

    monkeypatch.setattr(setup.manager.entry, "async_create_background_task", created)

    # The record the robot still lists is read again once the map job ended,
    # also when the job ended before it suspended (Home Assistant starts tasks
    # eagerly).
    assert await setup.poll() == [f"map {N1}", f"record {N1}"]
    # Each variant took its own branch of `_start_map_job`.
    assert done_at_start == [not suspends]

    assert maps(setup).get(N1) is None


async def test_a_layer_write_that_fails_stops_the_layers_and_keeps_the_picture(
    setup: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    await news(setup, N1, N2)
    write = AsyncMock(side_effect=OSError("disk full"))
    monkeypatch.setattr(setup.manager.layers, "async_write", write)

    assert await setup.poll() == [f"map {N2}"]

    assert maps(setup).get(N2) is not None
    assert N2 not in setup.manager._maps_given_up
    assert setup.manager.layers_stopped
    assert f"{LAYER}writes stopped until a restart: OSError" in caplog.messages
    # The maps go on; no layer is written again in this run, also after a reload.
    assert await setup.poll() == [f"map {N1}"]
    assert maps(setup).get(N1) is not None
    write.assert_awaited_once()
    await setup.reload()
    assert setup.manager.layers_stopped
