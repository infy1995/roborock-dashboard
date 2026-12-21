"""The row ``zones``: a clean of zones drawn on the current map.

What the robot gets, compared with the app plugin (each zone's corners in the
robot's mm, rounded to its 50 mm cells, y flipped, and the passes), and the
checks the integration makes itself before anything goes: the robot waits idle
or on its dock, the map and its grid are the current ones, 1 to 5 zones, each
on a room and at least 500 mm on each side, and no custom mode on a robot whose
app cleans each zone with its own settings.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
import math
from collections.abc import Mapping
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import RoborockStateCode

from custom_components.roborock_dashboard import control
from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.const import (
    MIN_ZONE_MM,
    START_WATCH_SECONDS,
)
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlContext,
    ControlRefused,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.parsing import MapRooms, cell_letters
from custom_components.roborock_dashboard.parsing.map_blocks import MapGrid
from custom_components.roborock_dashboard.parsing.map_rooms import (
    RoomLabel,
    frame_of,
)
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlFeatures,
    ControlTimeout,
)
from tests.parsing.test_clean_modes import SAROS_10R
from tests.photo_robot import SHORT, Setup

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Control zones of " + SHORT + ": {}"
SAROS = "roborock.vacuum.a144"
# Docked and charged, vac and mop: max, the slider at 225, standard, one pass.
DOCKED: dict[str, Any] = {
    "state": RoborockStateCode.charging,
    "in_cleaning": RoborockInCleaning.complete,
    "fan_power": 104,
    "water_box_mode": 225,
    "mop_mode": 300,
    "repeat": 1,
}
CUSTOM = {"fan_power": 106, "water_box_mode": 204, "mop_mode": 302}
# The grid of the current map (flag 0): 40 by 30 cells of 50 mm (2 m by
# 1.5 m), its cell (0, 0) at cell (500, 400) of the robot's frame. The top 10
# rows of the picture are no room; below them room 16 on the left half and
# room 17 on the right.
LEFT, TOP, WIDTH, HEIGHT = 500, 400, 40, 30
GRID = MapGrid(top=TOP, left=LEFT, height=HEIGHT, width=WIDTH, cells=b"")
ROOMS = MapRooms(
    map=0,
    version="0123456789abcdef",
    width=WIDTH,
    height=HEIGHT,
    cells="a400" + "q20r20" * 20,
    labels=(RoomLabel(16, 0.25, 0.6667), RoomLabel(17, 0.75, 0.6667)),
    frame=frame_of(GRID),
)
# Two zones; the first with its corners the other way round.
ZONES = [[0.6, 0.9, 0.1, 0.5], [0.5, 0.4, 1.0, 1.0]]
DATA: dict[str, object] = {
    "map": 0,
    "map_rooms_version": ROOMS.version,
    "zones": ZONES,
    "repeat": 2,
}


def app_zone(zone: list[float], repeat: int) -> list[int]:
    """A zone as the app's map plugin computes it (the older map plugin's formula).

    The app's rectangle on the map picture in cells (``x``, ``y`` from the top
    left, ``width``, ``height``), then ``left + x``, ``top + height - (y +
    height)``, each rounded to a whole cell (half away from zero) and times 50.
    """
    x, y = min(zone[0], zone[2]) * WIDTH, min(zone[1], zone[3]) * HEIGHT
    w, h = abs(zone[2] - zone[0]) * WIDTH, abs(zone[3] - zone[1]) * HEIGHT
    p = LEFT + x
    q = TOP + HEIGHT - (y + h)

    def fixed(value: float) -> int:
        return 50 * math.floor(value + 0.5)

    return [fixed(p), fixed(q), fixed(p + w), fixed(q + h), repeat]


APP_ZONES = ("app_zoned_clean", [app_zone(zone, 2) for zone in ZONES])


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


def features(*, exact: bool = True, stored: bool = True) -> ControlFeatures:
    """A Saros 10R; ``exact``: the exact custom mode, ``stored``: the robot
    keeps its passes (the clean count setting)."""
    return ControlFeatures(
        segment_clean_options=True,
        clean_modes=dataclasses.replace(
            SAROS_10R, is_clean_count_setting_supported=stored
        ),
        model=SAROS,
        is_exact_custom_mode_supported=exact,
    )


def show_map(setup: Setup, flag: int | None, rooms: MapRooms | None) -> None:
    """Core's current map: its flag, and the rooms read from its bytes."""
    raw = object()  # other bytes: the manager reads the rooms again
    setup.robot.current_map_flag = lambda: flag  # type: ignore[method-assign]
    setup.robot.map_rooms_origin = lambda: (None, raw)  # type: ignore[attr-defined]
    setup.robot.map_rooms = lambda: rooms  # type: ignore[attr-defined]


@pytest.fixture
async def docked(setup: Setup) -> Setup:
    """A Saros 10R on its dock, map 0 with two rooms, nothing in flight."""
    setup.robot.refs = []
    setup.robot.camera = 0x400
    setup.robot.control_features = features()
    show_map(setup, 0, ROOMS)
    await setup.poll(DOCKED)
    assert setup.manager.map_rooms == ROOMS
    return setup


async def send(setup: Setup, data: Mapping[str, object] = DATA) -> ControlResult:
    async with asyncio.timeout(5):
        return await async_control(setup.manager, "zones", data)


def zone_cleans(setup: Setup) -> list[tuple[str, object]]:
    return [item for item in setup.robot.sent if item[0] == "app_zoned_clean"]


def context(**changes: Any) -> ControlContext:
    """The context of a docked robot in vac and mop on map 0."""
    values = {
        "features": features(),
        "status": SimpleNamespace(**DOCKED),
        "map_flag": 0,
        "rooms": ROOMS,
    }
    return ControlContext(**(values | changes))


def build(data: Mapping[str, object], **changes: Any) -> list[Any]:
    return COMMANDS["zones"].build(context(**changes), data)


def refusal(data: Mapping[str, object], **changes: Any) -> tuple[str, str | None]:
    with pytest.raises(ControlRefused) as refused:
        build(data, **changes)
    return refused.value.reason, refused.value.detail


# What goes


def test_the_row_sends_only_the_zone_clean() -> None:
    assert COMMANDS["zones"].sends == frozenset({"app_zoned_clean"})


async def test_zones_are_sent_in_robot_mm_multiples_of_50_y_flipped(
    docked: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await send(docked) == ControlResult("ok")
    await docked.settle()

    # Worked out by hand: the first zone covers cells 504 to 524 across and,
    # the picture's y going down, rows 403 to 415 of the robot's y (up); the
    # second the right half of the picture from 0.4 of its height down.
    assert docked.robot.sent == [
        (
            "app_zoned_clean",
            [[25200, 20150, 26200, 20750, 2], [26000, 20000, 27000, 20900, 2]],
        )
    ]
    # The app's map plugin's formula gives the same.
    assert docked.robot.sent == [APP_ZONES]
    # One read-back by core; no status read of ours first.
    assert docked.core.refreshes == 1
    assert "sequence" not in docked.robot.requests
    assert LINE.format("2 zone(s), 2 pass(es)") in caplog.messages
    assert LINE.format("sent (app_zoned_clean)") in caplog.messages
    assert LINE.format("ok") in caplog.messages
    assert LINE.format("read back asked") in caplog.messages
    # No place of a zone is logged.
    assert not [m for m in caplog.messages if "2520" in m or "0.6" in m]


@pytest.mark.parametrize(
    ("zone", "sent"),
    [
        # 2.5 cells from the left: rounded half away from zero, as the app's
        # toFixed does (not to the even 502).
        ([0.0625, 0.5, 0.6, 0.9], [25150, 20150, 26200, 20750]),
        # 0.123 of the width is 4.92 cells: 505 cells, 25250 mm.
        ([0.123, 0.5, 0.6, 0.9], [25250, 20150, 26200, 20750]),
        # The whole picture: its edges are cell edges, not the cells' places.
        ([0.0, 0.0, 1.0, 1.0], [25000, 20000, 27000, 21500]),
    ],
)
def test_each_edge_is_rounded_to_a_cell_as_the_app_does(
    zone: list[float], sent: list[int]
) -> None:
    [(name, [found])] = build(DATA | {"zones": [zone], "repeat": 1})

    assert name == "app_zoned_clean"
    assert found == [*sent, 1] == app_zone(zone, 1)
    assert all(mm % 50 == 0 for mm in found[:4])


def test_the_corners_go_lower_left_first_in_any_order() -> None:
    zone = [0.1, 0.5, 0.6, 0.9]
    orders = [zone, [0.6, 0.9, 0.1, 0.5], [0.1, 0.9, 0.6, 0.5], [0.6, 0.5, 0.1, 0.9]]

    found = [build(DATA | {"zones": [order]}) for order in orders]

    assert all(f == found[0] for f in found)
    [(_, [[x1, y1, x2, y2, _]])] = found[0]
    assert x1 < x2
    assert y1 < y2


async def test_one_zone_and_five_zones_go(docked: Setup) -> None:
    whole = [0.0, 0.0, 1.0, 1.0]
    assert await send(docked, DATA | {"zones": [whole]}) == ControlResult("ok")
    # Past the watch of the first start, which the robot never showed.
    docked.clock.now += START_WATCH_SECONDS
    assert await send(docked, DATA | {"zones": [whole] * 5}) == ControlResult("ok")

    sent = [p for _, p in zone_cleans(docked) if isinstance(p, list)]
    assert [len(zones) for zones in sent] == [1, 5]


def test_the_passes_of_a_zone_clean_are_not_the_robot_s_setting() -> None:
    assert control._sent_values([APP_ZONES]) == {}
    assert control._settings_of([APP_ZONES]) == ()


# The size and the place of the zones


@pytest.mark.parametrize(
    "zones",
    [
        # 0.2 of the width: 8 cells, 400 mm across.
        [[0.1, 0.5, 0.3, 0.9]],
        # 0.3 of the height: 9 cells, 450 mm high.
        [[0.1, 0.5, 0.6, 0.8]],
        # Nothing but a point.
        [[0.5, 0.5, 0.5, 0.5]],
        # One good zone and one too small.
        [[0.1, 0.5, 0.6, 0.9], [0.1, 0.5, 0.3, 0.9]],
        # From 4.5 to 13.5 cells across: both edges round up, 9 cells.
        [[0.1125, 0.5, 0.3375, 0.9]],
    ],
)
async def test_too_small_is_refused(
    docked: Setup, caplog: pytest.LogCaptureFixture, zones: list[list[float]]
) -> None:
    assert await send(docked, DATA | {"zones": zones}) == ControlResult(
        "refused", "too_small"
    )

    assert docked.robot.sent == []
    assert docked.core.refreshes == 0
    assert LINE.format(f"refused (too_small: a side under {MIN_ZONE_MM} mm)") in (
        caplog.messages
    )


def test_500_mm_after_rounding_is_enough() -> None:
    # 0.25 of the width (10 cells) by 1/3 of the height (10 cells).
    [(_, [[x1, y1, x2, y2, _]])] = build(DATA | {"zones": [[0.5, 0.5, 0.75, 0.8333]]})

    assert (x2 - x1, y2 - y1) == (MIN_ZONE_MM, MIN_ZONE_MM)


@pytest.mark.parametrize(
    "zones",
    [
        # The top rows of the picture hold no room.
        [[0.1, 0.0, 0.6, 0.34]],
        [[0.0, 0.0, 1.0, 0.3333]],
        # One good zone and one on no room.
        [[0.1, 0.5, 0.6, 0.9], [0.1, 0.0, 0.6, 0.34]],
    ],
)
async def test_outside_the_map_is_refused(
    docked: Setup, caplog: pytest.LogCaptureFixture, zones: list[list[float]]
) -> None:
    assert await send(docked, DATA | {"zones": zones}) == ControlResult(
        "refused", "outside_map"
    )

    assert docked.robot.sent == []
    assert LINE.format("refused (outside_map: a zone on no room)") in caplog.messages


def test_a_zone_whose_last_row_is_a_room_goes() -> None:
    # 11/30 of the height: 11 rows, only the last of them rooms 16 and 17.
    assert build(DATA | {"zones": [[0.1, 0.0, 0.6, 0.3667]]})
    # One row less stops just above the rooms.
    assert refusal(DATA | {"zones": [[0.1, 0.0, 0.6, 0.3333]]}) == (
        "outside_map",
        "a zone on no room",
    )


def test_a_zone_whose_first_row_is_a_room_goes() -> None:
    # The rooms in the top 10 rows instead: a zone from row 9 to row 19 holds
    # a room in its first row only.
    above = dataclasses.replace(ROOMS, cells="q20r20" * 10 + "a800")

    assert build(DATA | {"zones": [[0.1, 0.3, 0.6, 0.6667]]}, rooms=above)
    # One row lower holds none.
    assert refusal(DATA | {"zones": [[0.1, 0.3333, 0.6, 0.7]]}, rooms=above) == (
        "outside_map",
        "a zone on no room",
    )


def test_on_a_map_without_rooms_any_zone_on_the_picture_goes() -> None:
    bare = dataclasses.replace(ROOMS, cells="a1200", labels=())

    assert build(DATA | {"zones": [[0.1, 0.0, 0.6, 0.34]]}, rooms=bare)


async def test_more_than_5_zones_are_refused_too_many(
    docked: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # The schema refuses them already; the row does not rely on it.
    data = DATA | {"zones": [[0.1, 0.5, 0.6, 0.9]] * 6}

    assert await send(docked, data) == ControlResult("refused", "too_many")

    assert docked.robot.sent == []
    assert LINE.format("refused (too_many: more than 5 zones)") in caplog.messages


@pytest.mark.parametrize(
    "zones",
    [
        [],
        "0.1,0.5,0.6,0.9",
        [0.1, 0.5, 0.6, 0.9],
        [[0.1, 0.5, 0.6]],
        [[0.1, 0.5, 0.6, 0.9, 0.1]],
        [[0.1, 0.5, 0.6, 1.5]],
        [[0.1, -0.1, 0.6, 0.9]],
        [[0.1, 0.5, 0.6, math.nan]],
        [[0.1, 0.5, 0.6, math.inf]],
        [[0.1, 0.5, True, 0.9]],
        [[0.1, 0.5, "0.6", 0.9]],
        [(0.1, 0.5, 0.6, 0.9)],
        None,
    ],
)
async def test_what_is_no_list_of_zones_is_not_offered(
    docked: Setup, caplog: pytest.LogCaptureFixture, zones: object
) -> None:
    assert await send(docked, DATA | {"zones": zones}) == ControlResult(
        "refused", "not_offered"
    )

    assert docked.robot.sent == []
    assert LINE.format("refused (not_offered: not a list of zones)") in caplog.messages


# The passes


@pytest.mark.parametrize(
    ("stored", "repeat"),
    [
        (True, 3),
        (True, 0),
        (False, 4),
        (False, 0),
        (False, "2"),
        (False, 1.0),
        (False, True),
        (False, None),
    ],
)
async def test_passes_out_of_range_are_refused(
    docked: Setup, caplog: pytest.LogCaptureFixture, stored: bool, repeat: object
) -> None:
    docked.robot.control_features = features(stored=stored)

    assert await send(docked, DATA | {"repeat": repeat}) == ControlResult(
        "refused", "not_offered"
    )

    assert docked.robot.sent == []
    assert LINE.format("refused (not_offered: passes out of range)") in caplog.messages


@pytest.mark.parametrize(
    ("stored", "repeat"), [(True, 1), (True, 2), (False, 1), (False, 3)]
)
def test_the_passes_go_as_the_app_sends_them(stored: bool, repeat: int) -> None:
    [(_, zones)] = build(DATA | {"repeat": repeat}, features=features(stored=stored))

    assert [zone[4] for zone in zones] == [repeat, repeat]


@pytest.mark.parametrize(
    ("sequence", "repeat", "refused"),
    [(1, 2, True), (1, 1, False), (0, 2, False), (None, 2, False)],
)
def test_vac_then_mop_takes_one_pass(
    sequence: int | None, repeat: int, refused: bool
) -> None:
    data = DATA | {"repeat": repeat}
    if not refused:
        assert build(data, sequence=sequence)
        return
    assert refusal(data, sequence=sequence) == (
        "not_offered",
        "one pass in vac then mop",
    )


# The map


@pytest.mark.parametrize(
    ("flag", "rooms", "data", "detail"),
    [
        (0, ROOMS, DATA | {"map": 1}, "not the current map"),
        (1, ROOMS, DATA, "not the current map"),
        (None, None, DATA, "not the current map"),
        # No frame of the current map (rotated, no bytes).
        (0, None, DATA, "no rooms of the current map"),
        (
            2,
            dataclasses.replace(ROOMS, map=3),
            DATA | {"map": 2},
            "no rooms of the current map",
        ),
        # The grid, and with it the frame, changed since the zones were drawn.
        (
            0,
            dataclasses.replace(ROOMS, version="fedcba9876543210"),
            DATA,
            "an older grid of the map",
        ),
        (
            0,
            ROOMS,
            {k: v for k, v in DATA.items() if k != "map_rooms_version"},
            "an older grid of the map",
        ),
    ],
)
async def test_another_map_is_refused(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    flag: int | None,
    rooms: MapRooms | None,
    data: dict[str, object],
    detail: str,
) -> None:
    show_map(docked, flag, rooms)
    await docked.poll(DOCKED)

    assert await send(docked, data) == ControlResult("refused", "map_changed")

    assert docked.robot.sent == []
    assert docked.core.refreshes == 0
    assert LINE.format(f"refused (map_changed: {detail})") in caplog.messages


# Custom mode


async def test_custom_on_an_exact_custom_mode_model_is_refused(
    docked: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await docked.poll(DOCKED | CUSTOM)

    assert await send(docked) == ControlResult("refused", "custom_per_room")

    assert docked.robot.sent == []
    assert docked.core.refreshes == 0
    assert LINE.format("refused (custom_per_room)") in caplog.messages


async def test_custom_on_a_model_without_the_exact_custom_mode_goes(
    docked: Setup,
) -> None:
    docked.robot.control_features = features(exact=False)
    await docked.poll(DOCKED | CUSTOM)

    assert await send(docked) == ControlResult("ok")
    assert docked.robot.sent == [APP_ZONES]


# The robot's state


@pytest.mark.parametrize(
    ("values", "detail"),
    [
        (
            {
                "state": RoborockStateCode.cleaning,
                "in_cleaning": RoborockInCleaning.global_clean_not_complete,
            },
            "state cleaning",
        ),
        (
            {
                "state": RoborockStateCode.zoned_cleaning,
                "in_cleaning": RoborockInCleaning.zone_clean_not_complete,
            },
            "state zoned_cleaning",
        ),
        (
            {
                "state": RoborockStateCode.paused,
                "in_cleaning": RoborockInCleaning.zone_clean_not_complete,
            },
            "state paused",
        ),
        ({"state": RoborockStateCode.returning_home}, "state returning_home"),
        ({"state": RoborockStateCode.washing_the_mop}, "state washing_the_mop"),
        ({"state": RoborockStateCode.updating}, "state updating"),
        ({"state": RoborockStateCode.mapping}, "state mapping"),
        ({"state": RoborockStateCode.error}, "state error"),
        # Off the dock with no clean: not one of the three states either.
        (
            {"state": RoborockStateCode.charger_disconnected},
            "state charger_disconnected",
        ),
        ({"state": None}, "no state"),
        (
            {"in_cleaning": RoborockInCleaning.zone_clean_not_complete},
            "a clean is open",
        ),
        ({"is_locating": 1}, "being located"),
        ({"fan_power": None}, "no suction"),
    ],
)
async def test_while_cleaning_refused_robot_busy(
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    values: dict[str, Any],
    detail: str,
) -> None:
    await docked.poll(DOCKED | values)

    assert await send(docked) == ControlResult("refused", "robot_busy")

    assert docked.robot.sent == []
    assert docked.core.refreshes == 0
    assert LINE.format(f"refused (robot_busy: {detail})") in caplog.messages


@pytest.mark.parametrize(
    "state",
    [
        RoborockStateCode.idle,
        RoborockStateCode.charging,
        RoborockStateCode.charging_complete,
    ],
)
async def test_idle_or_on_the_dock_the_zones_go(
    docked: Setup, state: RoborockStateCode
) -> None:
    await docked.poll(DOCKED | {"state": state})

    assert await send(docked) == ControlResult("ok")
    assert docked.robot.sent == [APP_ZONES]


# Only on a user's request, one at a time


async def test_a_second_start_within_the_spacing_waits_then_is_robot_busy(
    docked: Setup, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0.05)
    assert await send(docked) == ControlResult("ok")

    # It waits for the spacing, and is refused while the first is watched.
    assert await send(docked) == ControlResult("refused", "robot_busy")
    assert [message for message in caplog.messages if " after the last one" in message]
    assert await send(docked) == ControlResult("refused", "robot_busy")
    docked.clock.now += START_WATCH_SECONDS
    assert await send(docked) == ControlResult("ok")
    assert zone_cleans(docked) == [APP_ZONES, APP_ZONES]
    assert docked.core.refreshes == 2


@pytest.mark.parametrize(
    ("error", "code", "why"),
    [
        (
            ControlTimeout("a control request timed out"),
            "timeout",
            "timeout (the robot did not answer)",
        ),
        (
            ControlAnswerError("RoborockException"),
            "failed",
            "failed (RoborockException)",
        ),
    ],
)
async def test_a_command_that_does_not_go_through_is_not_retried_nor_read_back(
    docked: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception,
    code: str,
    why: str,
) -> None:
    docked.robot.errors["control"] = [error]

    assert await send(docked) == ControlResult(code)  # type: ignore[arg-type]
    await docked.settle()
    await docked.poll(DOCKED)

    assert zone_cleans(docked) == [APP_ZONES]
    assert docked.core.refreshes == 0
    assert LINE.format(why) in caplog.messages


def test_the_cells_of_the_grid_come_back_from_their_runs() -> None:
    letters = cell_letters(ROOMS.cells)

    assert len(letters) == WIDTH * HEIGHT
    assert letters[: WIDTH * 10] == "a" * WIDTH * 10
    assert letters[WIDTH * 10 : WIDTH * 11] == "q" * 20 + "r" * 20
