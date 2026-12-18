"""The refresh of core's state a client asks for (``roborock_dashboard/refresh``).

Core's own poll brought forward, once per vacuum every ten seconds, never a
request of ours: no slot, no write, nothing on its own.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

import pytest

from custom_components.roborock_dashboard.const import STATE_REFRESH_SPACING_SECONDS
from tests.live_helpers import ACTIVE, set_update_success
from tests.photo_robot import SHORT, Setup

PACKAGE = "custom_components.roborock_dashboard"


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


def change_state(setup: Setup) -> None:
    """Core's refresh finds the robot cleaning, as the real one does after Start."""

    async def refresh() -> None:
        setup.core.poll(**ACTIVE)

    setup.core.on_refresh = refresh


async def test_it_asks_core_once_and_answers_ok(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    change_state(setup)
    requests = len(setup.robot.requests)

    assert await setup.manager.async_refresh_state() == "ok"

    assert setup.core.full_refreshes == 1
    # Core's own poll, not a request of ours: nothing of the robot's slot ran.
    assert setup.core.refreshes == 0
    assert setup.manager._control_task is None
    assert setup.robot.sent == []
    assert len(setup.robot.requests) >= requests
    assert f"State refresh of {SHORT}: core's state charging -> cleaning" in (
        caplog.messages
    )


async def test_the_second_within_ten_seconds_is_busy_and_the_log_says_so(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await setup.manager.async_refresh_state() == "ok"
    setup.clock.now += STATE_REFRESH_SPACING_SECONDS - 1

    assert await setup.manager.async_refresh_state() == "busy"

    assert setup.core.full_refreshes == 1
    assert (
        f"State refresh of {SHORT}: not asked "
        f"(asked {STATE_REFRESH_SPACING_SECONDS - 1} s ago)"
    ) in caplog.messages
    setup.clock.now += 1
    assert await setup.manager.async_refresh_state() == "ok"
    assert setup.core.full_refreshes == 2


async def test_one_that_failed_still_counts_for_the_spacing(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    async def failing() -> None:
        raise RuntimeError("secret detail")

    setup.core.on_refresh = failing

    assert await setup.manager.async_refresh_state() == "unavailable"
    setup.core.on_refresh = None
    assert await setup.manager.async_refresh_state() == "busy"

    assert setup.core.full_refreshes == 1
    assert f"State refresh of {SHORT} failed: RuntimeError" in caplog.messages
    assert "secret detail" not in caplog.text


async def test_one_that_runs_makes_another_busy(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    gate = asyncio.Event()

    async def held() -> None:
        await gate.wait()

    setup.core.on_refresh = held
    first = asyncio.ensure_future(setup.manager.async_refresh_state())
    for _ in range(5):
        await asyncio.sleep(0)
    # Past the spacing, so that only the one in flight is the reason.
    setup.clock.now += STATE_REFRESH_SPACING_SECONDS + 1

    # Without the guard this would wait for the held refresh and never answer.
    async with asyncio.timeout(2):
        assert await setup.manager.async_refresh_state() == "busy"
    gate.set()
    assert await first == "ok"

    assert setup.core.full_refreshes == 1
    assert f"State refresh of {SHORT}: not asked (one runs)" in caplog.messages


async def test_after_a_failed_core_update_it_is_unavailable(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    set_update_success(setup.core, False)

    assert await setup.manager.async_refresh_state() == "unavailable"

    assert setup.core.full_refreshes == 0
    assert (
        f"State refresh of {SHORT}: not asked (core's last update failed)"
        in caplog.messages
    )
    # A refusal asks nothing, so it does not hold the next one back.
    set_update_success(setup.core, True)
    assert await setup.manager.async_refresh_state() == "ok"


async def test_a_stopped_manager_is_unavailable(
    setup: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await setup.manager.async_stop()

    assert await setup.manager.async_refresh_state() == "unavailable"

    assert setup.core.full_refreshes == 0
    assert f"State refresh of {SHORT}: not asked (stopping)" in caplog.messages


async def test_it_is_never_run_on_an_update_or_a_reload(setup: Setup) -> None:
    await setup.poll(ACTIVE)
    await setup.reload()
    await setup.poll()

    assert setup.core.full_refreshes == 0
