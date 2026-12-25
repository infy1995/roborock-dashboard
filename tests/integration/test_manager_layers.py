"""The one-time back-read of the layers of maps kept without them."""

from __future__ import annotations

import gzip
import logging
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard.const import (
    CONF_KEEP_PAST_MAPS,
    DOMAIN,
    HISTORY_YIELD_SECONDS,
)
from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    PastMapUnavailable,
)
from custom_components.roborock_dashboard.source import (
    PastMapsRefused,
    PastMapsUnsupported,
    RobotTimeout,
)
from tests.integration.test_manager_past_maps import (
    LAYERS,
    N1,
    N2,
    OLD,
    PNG,
    MapRobot,
    maps,
    news,
    pause_of,
    robot_of,
)
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    make_properties_api,
)
from tests.photo_robot import DUID, VACUUM, Setup

PACKAGE = "custom_components.roborock_dashboard"
WALL = 1_800_000_000
# The day the back-read of a record ends, waited out in one core update.
LATER = 3 * 3600
LAYER = f"Layers {VACUUM[:6]}: "
BACK_READ = LAYER + "back-read of record {}"
TO_READ = LAYER + "{} records still to read"
WITHOUT_DATA = LAYER + "back-read of record {} ends without data: {}"
STOPPED = LAYER + "back-read stopped: {}"
NO_ANSWER = "the robot did not answer"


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
async def setup(hass: HomeAssistant, clock: SimpleNamespace, options: dict[str, Any]):
    """A vacuum with three finished cleans whose maps were kept without layers.

    As by a version before the layers: their pictures are on disk, and the
    background has no map left to fetch.
    """
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    robot = MapRobot()
    robot.ids = [OLD]
    result = Setup(hass, clock, entry, core, robot)
    await result.start()
    assert await result.poll() == [f"record {OLD}"]
    robot.ids.extend((N1, N2))
    assert await result.poll() == [f"record {N1}"]
    assert await result.poll() == [f"record {N2}"]
    for record_id in (OLD, N1, N2):
        assert await maps(result).async_add(record_id, PNG, None, WALL)
    yield result
    if robot.gate is not None:
        robot.gate.set()
    await result.manager.async_stop()


def layer_files(setup: Setup) -> dict[int, bytes]:
    folder = Path(setup.hass.config.path(DOMAIN, "layers", VACUUM))
    if not folder.is_dir():
        return {}
    return {
        int(path.name.split(".")[0]): gzip.decompress(path.read_bytes())
        for path in folder.iterdir()
    }


def pictures(setup: Setup) -> dict[str, bytes]:
    folder = Path(setup.hass.config.path(DOMAIN, "maps", VACUUM))
    return {path.name: path.read_bytes() for path in folder.iterdir()}


def timeout() -> RobotTimeout:
    return RobotTimeout("a map request timed out")


def back_reads(requests: list[str]) -> list[str]:
    return [r for r in requests if r.startswith(("layers ", "map "))]


async def only_n2_to_read(setup: Setup) -> None:
    """The other records have their layers already."""
    for record_id in (N1, OLD):
        assert await setup.manager.layers.async_write(record_id, LAYERS)


def not_given_up_or_stopped(setup: Setup) -> None:
    """The past maps learned nothing from the back-reads."""
    manager = setup.manager
    assert manager._maps_given_up == {}
    assert not manager._maps_stopped
    assert pause_of(setup).map_timeouts == {}
    assert pause_of(setup).map_retries == {}


async def test_one_back_read_per_core_update_newest_first(setup: Setup) -> None:
    before = pictures(setup)

    assert await setup.poll() == [f"layers {N2}"]
    assert await setup.poll() == [f"layers {N1}"]
    assert await setup.poll() == [f"layers {OLD}"]
    assert await setup.poll() == []

    assert layer_files(setup) == {N2: LAYERS, N1: LAYERS, OLD: LAYERS}
    # The pictures are never touched.
    assert pictures(setup) == before
    assert robot_of(setup).maps() == []


async def test_a_map_that_is_due_goes_before_the_back_read(setup: Setup) -> None:
    await maps(setup).async_prune({OLD, N1})

    assert await setup.poll() == [f"map {N2}"]
    assert layer_files(setup) == {N2: LAYERS}  # from the same answer
    assert await setup.poll() == [f"layers {N1}"]
    assert await setup.poll() == [f"layers {OLD}"]
    assert await setup.poll() == []


async def test_the_kept_map_of_a_patrol_gets_no_back_read(setup: Setup) -> None:
    records = setup.manager.history._cache.records
    records[N2] = replace(records[N2], raw_clean_type=6)

    assert await setup.poll() == [f"layers {N1}"]
    assert await setup.poll() == [f"layers {OLD}"]
    assert await setup.poll() == []


async def test_no_back_read_during_a_clean_or_its_dock_work(setup: Setup) -> None:
    setup.robot.current = CleanTimeline(N2 + 500, [])
    requests = await setup.poll(ACTIVE)
    requests += await setup.poll(ACTIVE)
    requests += await setup.poll(IDLE)  # the tail of the clean
    requests += await setup.poll(IDLE)

    assert back_reads(requests) == []
    assert setup.manager._activity.in_tail


async def test_a_live_read_waits_and_then_abandons_it_as_a_past_map(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.hold("layers") == [f"layers {N2}"]
    assert setup.manager._map_task is not None
    assert setup.manager.job_in_flight == "past map"

    assert await setup.poll(ACTIVE, seconds=10) == []
    assert setup.manager._map_task is not None
    assert await setup.poll(ACTIVE, seconds=HISTORY_YIELD_SECONDS) == ["live"]

    assert setup.manager._map_task is None
    assert any("Abandoning the past map request of" in m for m in caplog.messages)
    # Nothing counted and the record is still due (the probe: see the reload test).
    assert pause_of(setup).row == 0
    assert setup.manager._layer_run.retries == {}
    assert layer_files(setup) == {}
    assert setup.manager._next_layer_read() == N2
    not_given_up_or_stopped(setup)


async def test_a_back_read_probe_cancelled_by_a_reload_goes_again(
    setup: Setup,
) -> None:
    for _ in range(3):
        setup.manager.photos.note_timeout()
    level = pause_of(setup).level
    setup.clock.now += 300
    assert await setup.hold("layers") == [f"layers {N2}"]
    assert pause_of(setup).probe_spent

    await setup.reload()

    # Given back: the step is the same and its probe goes again.
    assert not pause_of(setup).probe_spent
    assert pause_of(setup).level == level
    assert pause_of(setup).paused
    setup.robot.gate = None
    setup.robot.held = set()
    assert await setup.poll() == [f"layers {N2}"]
    assert not pause_of(setup).paused
    assert layer_files(setup) == {N2: LAYERS}


@pytest.mark.parametrize(
    ("error", "why"),
    [(PastMapUnavailable("empty"), "given up"), (timeout(), "in its retry delay")],
)
async def test_a_record_without_a_kept_map_gets_no_back_read(
    setup: Setup, error: Exception, why: str
) -> None:
    await maps(setup).async_prune({OLD, N1})
    setup.robot.errors["map"] = [error]
    assert await setup.poll() == [f"map {N2}"]
    assert maps(setup).get(N2) is None, why

    assert await setup.poll() == [f"layers {N1}"]
    assert await setup.poll() == [f"layers {OLD}"]
    assert await setup.poll() == []
    assert N2 not in layer_files(setup)


@pytest.mark.parametrize(
    ("answer", "error", "kept", "why"),
    [
        (LAYERS, None, LAYERS, None),
        (b"", None, b"", None),
        (None, None, b"", "not cut"),
        (None, PastMapUnavailable("error answer"), b"", "no map: error answer"),
        (None, PastMapUnavailable("empty"), b"", "no map: empty"),
        (None, PastMapUnavailable("unparseable"), b"", "no map: unparseable"),
    ],
)
async def test_each_final_answer_leaves_a_file_and_is_not_asked_again(  # noqa: PLR0913, PLR0917 - parameters
    setup: Setup,
    caplog: pytest.LogCaptureFixture,
    answer: bytes | None,
    error: Exception | None,
    kept: bytes,
    why: str | None,
) -> None:
    robot_of(setup).layers = answer
    setup.robot.errors["layers"] = [error]

    assert await setup.poll() == [f"layers {N2}"]

    assert layer_files(setup)[N2] == kept
    if why is not None:
        assert WITHOUT_DATA.format(N2, why) in caplog.messages
    assert pause_of(setup).row == 0
    # A restart: a new manager over the same folder asks only the others.
    await setup.reload()
    requests = [await setup.poll() for _ in range(4)]
    assert requests == [[f"layers {N1}"], [f"layers {OLD}"], [], []]
    not_given_up_or_stopped(setup)


async def test_three_timeouts_of_a_record_end_it_without_data(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await only_n2_to_read(setup)
    setup.robot.errors["layers"] = [timeout(), timeout(), timeout()]

    assert await setup.poll() == [f"layers {N2}"]
    assert pause_of(setup).row == 1
    assert await setup.poll() == []  # it waits for its time
    assert await setup.poll(seconds=LATER) == [f"layers {N2}"]
    assert pause_of(setup).row == 2
    assert N2 not in layer_files(setup)
    assert await setup.poll(seconds=LATER) == [f"layers {N2}"]

    assert layer_files(setup)[N2] == b""
    assert WITHOUT_DATA.format(N2, NO_ANSWER) in caplog.messages
    # The third counted nothing towards the pause.
    assert pause_of(setup).row == 2
    assert await setup.poll(seconds=LATER) == []
    not_given_up_or_stopped(setup)


async def test_a_sign_that_mqtt_works_ends_it_at_the_second_timeout(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await only_n2_to_read(setup)
    setup.robot.errors["layers"] = [timeout(), timeout()]
    assert await setup.poll() == [f"layers {N2}"]
    # A photo answered meanwhile: MQTT works.
    setup.manager.photos.note_answer(proof=True)

    assert await setup.poll(seconds=LATER) == [f"layers {N2}"]

    assert layer_files(setup)[N2] == b""
    assert WITHOUT_DATA.format(N2, NO_ANSWER) in caplog.messages
    not_given_up_or_stopped(setup)


async def test_a_robot_that_does_not_know_the_command_stops_only_the_back_reads(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["layers"] = [PastMapsRefused("unknown_method")]

    assert await setup.poll() == [f"layers {N2}"]

    assert layer_files(setup) == {}
    assert setup.manager.back_reads_stopped
    assert not setup.manager.layers_stopped
    assert STOPPED.format("the robot does not know the command") in caplog.messages
    assert await setup.poll() == []
    # The maps of other records are still fetched, with their layers.
    newer = N2 + 1000
    await news(setup, newer)
    assert await setup.poll() == [f"map {newer}"]
    assert maps(setup).get(newer) is not None
    assert layer_files(setup) == {newer: LAYERS}
    assert await setup.poll() == []
    not_given_up_or_stopped(setup)


async def test_no_map_channel_stops_the_back_reads(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["layers"] = [PastMapsUnsupported("no map channel")]

    assert await setup.poll() == [f"layers {N2}"]

    assert setup.manager.back_reads_stopped
    assert not setup.manager.layers_stopped
    assert STOPPED.format("not supported") in caplog.messages
    assert await setup.poll() == []
    # Still stopped after a reload; the layers of a new map are written.
    await setup.reload()
    assert setup.manager.back_reads_stopped
    newer = N2 + 1000
    await news(setup, newer)
    assert await setup.poll() == [f"map {newer}"]
    assert layer_files(setup) == {newer: LAYERS}
    assert await setup.poll() == []


async def test_a_failure_of_ours_is_asked_again_and_counts_nothing(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["layers"] = [ConnectionError("no connection")]

    assert await setup.poll() == [f"layers {N2}"]
    assert pause_of(setup).row == 0
    assert layer_files(setup) == {}
    assert (
        f"{LAYER}back-read of record {N2} not answered (1): the request failed: "
        "ConnectionError, asked again in 5 min" in caplog.messages
    )
    # The others go meanwhile, and it comes again after its time.
    assert await setup.poll() == [f"layers {N1}"]
    assert await setup.poll() == [f"layers {OLD}"]
    assert await setup.poll(seconds=LATER) == [f"layers {N2}"]
    assert layer_files(setup)[N2] == LAYERS


async def test_a_record_the_robot_no_longer_lists_is_not_asked(setup: Setup) -> None:
    setup.robot.ids.remove(N2)

    assert await setup.poll() == [f"layers {N1}"]
    assert await setup.poll() == [f"layers {OLD}"]
    assert await setup.poll() == []


async def test_a_write_that_fails_ends_the_back_reads(
    setup: Setup, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def full(record_id: int, layers: bytes) -> bool:
        raise OSError("disk full")

    write = setup.manager.layers.async_write
    monkeypatch.setattr(setup.manager.layers, "async_write", full)

    assert await setup.poll() == [f"layers {N2}"]

    assert setup.manager.layers_stopped
    assert f"{LAYER}writes stopped until a restart: OSError" in caplog.messages
    for _ in range(3):
        assert await setup.poll(seconds=LATER) == []
    # Nor are the layers of a new map written.
    monkeypatch.setattr(setup.manager.layers, "async_write", write)  # works again
    newer = N2 + 1000
    await news(setup, newer)
    assert await setup.poll() == [f"map {newer}"]
    assert maps(setup).get(newer) is not None
    assert layer_files(setup) == {}
    not_given_up_or_stopped(setup)


@pytest.mark.parametrize("options", [{CONF_KEEP_PAST_MAPS: False}])
async def test_with_the_option_off_nothing_is_asked(setup: Setup) -> None:
    for _ in range(3):
        assert await setup.poll() == []
    assert layer_files(setup) == {}


async def test_the_debug_lines_of_the_back_read(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    setup.robot.errors["layers"] = [None, PastMapUnavailable("empty")]

    await setup.poll()
    await setup.poll()

    lines = [m for m in caplog.messages if m.startswith(LAYER)]
    assert [m for m in lines if "record kept" not in m] == [
        TO_READ.format(3),
        BACK_READ.format(N2),
        TO_READ.format(2),
        BACK_READ.format(N1),
        WITHOUT_DATA.format(N1, "no map: empty"),
    ]
    # Logged on change only.
    await setup.poll(seconds=LATER)
    assert caplog.messages.count(TO_READ.format(1)) == 1
    await setup.poll()
    assert caplog.messages.count(TO_READ.format(0)) == 1
    await setup.poll()
    assert caplog.messages.count(TO_READ.format(0)) == 1
