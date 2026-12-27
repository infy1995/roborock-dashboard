"""The command ``record_drawing``: the kept map of a clean or patrol, to be drawn."""

from __future__ import annotations

import gzip
import logging
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from roborock.data import RoborockCleanType

from custom_components.roborock_dashboard.const import DOMAIN
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    MapObstacle,
    MapObstacles,
    cut_layers,
    read_map_drawing,
    read_map_rooms,
    split_map_file,
)
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from tests.integration.test_websocket_past_map import (
    MAP,
    OTHER,
    PACKAGE,
    RECORD,
    Env,
    _ask,
    _setup,
)
from tests.map_drawings import KINDS, carpet, drawn_file, places
from tests.map_drawings import ROOMS as ROOMS_PICTURE
from tests.map_helpers import block, map_file
from tests.photo_helpers import DUID

WHOLE, ZONES, ROOMS, PATROL = 1, 2, 3, 5
PINS = MapObstacles(
    40,
    24,
    (
        MapObstacle("ROBOT-PHOTO-ID", "our-uid", "one", 49, 86, 0.25, 0.5),
        MapObstacle(None, None, "two", None, None, 0.75, 0.25),
    ),
)
# What a file of 0.21.1 has.
OLD_BLOCKS = {1, 2, 3, 6, 11, 17, 18, 42}

type Ask = Callable[..., Awaitable[dict[str, Any]]]


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
async def env(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> Env:
    return await _setup(hass, make_roborock_entry, hass_storage)


@pytest.fixture
async def ask(hass_ws_client, env: Env) -> Ask:
    client = await hass_ws_client()

    async def drawing(record_id: int = RECORD, entity: str | None = None) -> Any:
        return await _ask(
            client, "record_drawing", entity or env.entity, record_id=record_id
        )

    return drawing


def detail(kind: int) -> CleanRecordDetail:
    return CleanRecordDetail(
        begin=RECORD,
        clean_type=RoborockCleanType(kind),
        raw_clean_type=kind,
        map_flag=1,
    )


def damage(hass: HomeAssistant, content: bytes) -> None:
    """Put something else in the place of the one layer file."""
    folder = Path(hass.config.path(DOMAIN, "layers", vacuum_hash(DUID)))
    (path,) = folder.iterdir()
    path.write_bytes(content)


async def keep(
    manager: VacuumManager,
    kind: int = WHOLE,
    layers: bytes | None = None,
    pins: MapObstacles | None = PINS,
) -> None:
    """Keep the map of the record, whose clean was of a kind, with its file."""
    manager.history._add(RECORD, detail(kind), False)
    assert await manager.past_maps.async_add(RECORD, MAP, pins, 1.0)
    if layers is None:
        layers = cut_layers(drawn_file(), patrol=kind == PATROL)
    assert await manager.layers.async_write(RECORD, layers)


def notes(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [line for line in caplog.messages if line.startswith("Record drawing of ")]


async def test_a_new_clean_is_drawn_with_the_names_and_pins_of_its_map(
    env: Env, ask: Ask, caplog: pytest.LogCaptureFixture
) -> None:
    await keep(env.manager)
    found = (await ask())["result"]

    plan, rooms = (read(drawn_file(), 1) for read in (read_map_drawing, read_map_rooms))
    assert (found["code"], found["held"]) == ("ok", False)
    assert (found["map"], found["map_rooms_version"]) == (None, None)
    assert found["cells"] == plan.packed.cells
    assert found["robot"] == {"x": 10350, "y": 5100, "angle": -45}
    assert found["route"] == {"points": plan.packed.points, "flags": plan.packed.flags}
    assert [label["id"] for label in found["labels"]] == [
        label.id for label in rooms.labels
    ]
    assert found["pins"] == [
        {"key": "one", "x": 0.25, "y": 0.5},
        {"key": "two", "x": 0.75, "y": 0.25},
    ]
    assert len(found["dirty"]) == 2
    assert len(found["limits"]["no_go"]) == 2
    # The zones and the target that the robot still knew are not of this clean.
    assert [found[name] for name in ("task_rooms", "task_zones", "target")] == [
        None
    ] * 3
    # Nothing is asked of the robot.
    env.channel.assert_not_awaited()
    (note,) = notes(caplog)
    assert str(RECORD) not in note
    assert f"version {found['version']}, 2 rooms, 8 points" in note


async def test_only_a_clean_of_zones_has_zones_and_only_one_of_rooms_rooms(
    env: Env, ask: Ask
) -> None:
    await keep(env.manager, ZONES)
    of_zones = (await ask())["result"]
    env.manager.history._add(RECORD, detail(ROOMS), False)
    of_rooms = (await ask())["result"]

    assert (len(of_zones["task_zones"]), of_zones["task_rooms"]) == (3, None)
    assert (of_rooms["task_zones"], of_rooms["task_rooms"]) == (None, [1])
    assert of_zones["target"] is of_rooms["target"] is None
    assert of_zones["version"] != of_rooms["version"]


async def test_a_new_patrol_is_drawn_without_what_is_of_cleans(
    env: Env, ask: Ask
) -> None:
    # An older version kept pins of a patrol too; its file is of this one.
    await keep(env.manager, PATROL)
    found = (await ask())["result"]

    assert found["code"] == "ok"
    assert (found["pins"], found["dirty"], found["route"]["flags"]) == ([], None, None)
    assert found["task_rooms"] is found["task_zones"] is None
    assert len(places(found["route"]["points"])) == 8
    assert found["labels"]


async def test_a_room_that_the_robot_removed_has_no_name_and_was_not_cleaned(
    env: Env, ask: Ask
) -> None:
    """The file keeps the cells that the robot marks as removed, with their rooms."""
    of_room = [
        (x, y)
        for y, row in enumerate(ROOMS_PICTURE)
        for x, char in enumerate(row)
        if char == "b"
    ]
    changes: dict[int, bytes | None] = {
        11: block(11, bytes([1, 2, 9]), count=3),
        17: carpet(ROOMS_PICTURE, of_room),
    }
    await keep(env.manager, ROOMS, cut_layers(drawn_file(changes=changes)))
    found = (await ask())["result"]

    assert [label["id"] for label in found["labels"]] == [1]
    assert found["task_rooms"] == [1]


@pytest.mark.parametrize("kind", [WHOLE, PATROL])
async def test_a_file_of_an_older_version_is_drawn_only_for_a_patrol(
    env: Env, ask: Ask, kind: int
) -> None:
    """A clean's file without the robot's place is from before; a patrol had none."""
    blocks = [
        one.header + one.payload
        for one in split_map_file(drawn_file()).blocks
        if one.type in OLD_BLOCKS
    ]
    await keep(env.manager, kind, map_file(*blocks))
    found = (await ask())["result"]

    if kind == PATROL:
        assert found["code"] == "ok"
    else:
        assert found == {"code": "none", "reason": "no_data"}


@pytest.mark.parametrize("layers", [b"", None])
async def test_without_a_file_or_with_one_of_no_data_there_is_none(
    env: Env, ask: Ask, layers: bytes | None, caplog: pytest.LogCaptureFixture
) -> None:
    assert await env.manager.past_maps.async_add(RECORD, MAP, PINS, 1.0)
    if layers is not None:
        assert await env.manager.layers.async_write(RECORD, layers)

    assert (await ask())["result"] == {"code": "none", "reason": "no_data"}
    (note,) = notes(caplog)
    assert note.endswith(": none (no_data)")


async def test_a_file_without_its_picture_is_not_drawn(env: Env, ask: Ask) -> None:
    assert await env.manager.layers.async_write(RECORD, cut_layers(drawn_file()))
    assert (await ask())["result"] == {"code": "none", "reason": "no_data"}


async def test_a_rotated_map_of_a_clean_stays_its_picture(env: Env, ask: Ask) -> None:
    await keep(env.manager, pins=None)
    assert (await ask())["result"] == {"code": "none", "reason": "rotated"}


@pytest.mark.parametrize(
    ("content", "error"),
    [
        (b"no gzip", ""),
        (gzip.compress(b"SECRET"), ": MapFileParseError"),
        (gzip.compress(map_file(block(8, bytes(8)))), ": MapRoomsError"),
    ],
    ids=["no gzip", "no map file", "no grid"],
)
async def test_a_damaged_file_gives_none_and_one_line_without_the_record(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    env: Env,
    ask: Ask,
    caplog: pytest.LogCaptureFixture,
    content: bytes,
    error: str,
) -> None:
    await keep(env.manager)
    damage(hass, content)
    caplog.clear()

    assert (await ask())["result"] == {"code": "none", "reason": "unreadable"}
    (note,) = notes(caplog)
    assert note.endswith(f": none (unreadable{error})")
    assert str(RECORD) not in note
    assert "SECRET" not in caplog.text


async def test_a_record_that_the_history_does_not_hold_is_not_found(
    env: Env, ask: Ask
) -> None:
    unknown = await ask(1_600_000_000)
    no_vacuum = await ask(OTHER, "vacuum.nothing")

    assert unknown["error"]["code"] == "not_found"
    assert no_vacuum["error"]["code"] == "unavailable"


async def test_the_file_is_read_and_worked_out_beside_the_event_loop(
    hass: HomeAssistant, env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    await keep(env.manager, layers=cut_layers(drawn_file(KINDS)))
    jobs: list[str] = []
    run = hass.async_add_executor_job

    def counted(job: Callable[..., Any], *args: Any) -> Any:
        jobs.append(job.__name__)
        return run(job, *args)

    monkeypatch.setattr(hass, "async_add_executor_job", counted)
    view = await env.manager.async_record_drawing(RECORD)

    assert view.drawn is not None
    assert jobs == ["_unpack_file", "record_view"]
    # Packed there too, as that takes the longest.
    assert "packed" in vars(view.drawing)
