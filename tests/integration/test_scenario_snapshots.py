"""The scenario snapshots of the card demo are what the integration sends now.

Each scenario of `tests.sim.scenarios` is played on the simulated vacuum and
compared with `card/demo/scenarios/<name>/`. A change of what the integration
sends, or of core's map picture, fails here; `scripts/wsl_snapshots.sh` runs
these tests with `ROBOROCK_UPDATE_SNAPSHOTS=1`, which writes the folders.
"""

from __future__ import annotations

import base64
import io
import json
import os
import shutil
import zlib
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from PIL import Image

from custom_components.roborock_dashboard.clean_rows import to_json
from custom_components.roborock_dashboard.const import (
    CLEAN_ROWS_STORAGE_VERSION,
    DOMAIN,
)
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from tests.sim.core import FROZEN_AT, Simulated
from tests.sim.scenarios import INSTANT, SCENARIOS, Scenario, read_schedules
from tests.sim.script import Script
from tests.sim.snapshot import (
    FRAMES,
    REGENERATE,
    SCENARIOS_DIR,
    Recorder,
    Snapshot,
    difference,
    dumps,
    write,
)
from tests.sim.vacuum import SimulatedVacuum

UPDATE = os.environ.get("ROBOROCK_UPDATE_SNAPSHOTS") == "1"


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    # The files of saved photos and kept maps go here, their index into the
    # test's own storage (the `simulated` fixture checks it).
    return str(tmp_path)


@pytest.fixture
def scenario(request: pytest.FixtureRequest) -> Scenario:
    return SCENARIOS[request.param]


@pytest.fixture
def simulated_vacuum(
    scenario: Scenario, hass_storage: dict[str, Any]
) -> SimulatedVacuum:
    """The robot, with the figures that Home Assistant kept of its older cleans."""
    vacuum = scenario.vacuum()
    if scenario.rows:
        key = f"{DOMAIN}.cleans.{vacuum_hash(vacuum.duid)}"
        rows = [json.dumps(to_json(row)) for row in scenario.rows]
        hass_storage[key] = {
            "version": CLEAN_ROWS_STORAGE_VERSION,
            "key": key,
            "data": {"rows": rows},
        }
    return vacuum


@pytest.fixture
def simulated_options(scenario: Scenario) -> dict[str, Any]:
    return scenario.options


@pytest.fixture
def simulated_start(scenario: Scenario) -> str:
    return scenario.start.isoformat()


@pytest.mark.timeout(120)
@pytest.mark.parametrize("scenario", list(SCENARIOS), indirect=True)
async def test_snapshot_is_current(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    scenario: Scenario,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    hass_ws_client: Any,
    hass_client_no_auth: Any,
    hass_access_token: str,
    request: pytest.FixtureRequest,
) -> None:
    name = request.node.callspec.params["scenario"]
    refresh = hass.auth.async_validate_access_token(hass_access_token)
    assert refresh is not None

    async def ws_client() -> Any:
        token = hass.auth.async_create_access_token(refresh)
        return await hass_ws_client(hass, access_token=token)

    recorder = Recorder(hass, simulated, ws_client, await hass_client_no_auth())
    script = Script(hass, simulated, freezer)
    await script.settle()
    await scenario.build(script, freezer)
    await read_schedules(script)
    for index, frame in enumerate(scenario.frames):
        await frame.steps(script, freezer)
        if index == 0:
            # The instant of the recording: nothing of frame 0 is after it.
            assert datetime.now(INSTANT.tzinfo) == INSTANT
        await recorder.record()
    await recorder.tap_pins()

    directory = SCENARIOS_DIR / name
    if UPDATE:
        write(directory, recorder.snapshot)
    found = difference(directory, recorder.snapshot)
    assert found is None, f"{found}\n{REGENERATE}"


def test_snapshots_have_no_strays() -> None:
    """Every file of the scenarios' folder is of a scenario, named in its frames."""
    if UPDATE:
        for path in SCENARIOS_DIR.iterdir():
            if path.is_dir() and path.name not in SCENARIOS:
                shutil.rmtree(path)
    assert {p.name for p in SCENARIOS_DIR.iterdir()} == {"README.md", *SCENARIOS}
    for name in SCENARIOS:
        directory = SCENARIOS_DIR / name
        frames = (directory / FRAMES).read_text(encoding="utf-8")
        unnamed = [
            p.name
            for p in directory.iterdir()
            if p.name != FRAMES and f'"{p.name}"' not in frames
        ]
        assert unnamed == [], f"{name}: {unnamed}\n{REGENERATE}"


def _picture(colour: int, *, level: int = 6) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (4, 4), (colour, 0, 0)).save(
        out, format="PNG", compress_level=level
    )
    return out.getvalue()


def _sample(duration: int = 100, colour: int = 1) -> Snapshot:
    frame = {"replies": [{"result": {"duration_s": duration}}]}
    return Snapshot([frame], {"map-0.png": _picture(colour)}, "vacuum.demo_robot")


def test_a_stale_snapshot_names_the_file_and_the_key(tmp_path: Path) -> None:
    directory = tmp_path / "cleaning"
    write(directory, _sample())
    assert difference(directory, _sample()) is None

    assert difference(directory, _sample(101)) == (
        "cleaning/frames.json: frames[0].replies[0].result.duration_s: 100, now 101"
    )
    assert difference(directory, _sample(colour=2)) == (
        "cleaning/map-0.png: other pixels"
    )
    assert difference(directory, Snapshot([], {}, "vacuum.demo_robot")) == (
        "cleaning/frames.json: frames: 1 items, now 0"
    )
    (directory / "map-1.png").write_bytes(_picture(1))
    assert difference(directory, _sample()) == "cleaning/map-1.png: not recorded"
    assert REGENERATE.endswith("wsl -- bash -l scripts/wsl_snapshots.sh")


def test_another_encoder_changes_nothing(tmp_path: Path) -> None:
    write(tmp_path, _sample())
    kept = _picture(1, level=0)
    (tmp_path / "map-0.png").write_bytes(kept)
    assert difference(tmp_path, _sample()) is None
    write(tmp_path, _sample())
    assert (tmp_path / "map-0.png").read_bytes() == kept


def test_another_zlib_changes_nothing(tmp_path: Path) -> None:
    def drawing(level: int, cells: bytes = b"room" * 50) -> Snapshot:
        packed = base64.b64encode(zlib.compress(cells, level)).decode()
        route = {"points": packed, "flags": None}
        result = {"code": "ok", "cells": packed, "route": route}
        return Snapshot([{"replies": [{"result": result}]}], {}, "vacuum.demo_robot")

    assert drawing(0) != drawing(9)
    write(tmp_path, drawing(9))
    assert difference(tmp_path, drawing(0)) is None
    found = difference(tmp_path, drawing(9, b"doom" + b"room" * 49))
    assert found is not None
    assert "result.cells[0]: 114, now 100" in found


def test_frames_are_written_line_by_line() -> None:
    value = {"frames": [{"short": [1, 2]}, {"long": "x" * 200}], "instant": FROZEN_AT}
    text = dumps(value)
    assert json.loads(text) == value
    assert '\n  {"short": [1, 2]},\n' in text
