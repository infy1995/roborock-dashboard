"""The starts of chosen places with settings of their own, in the mode Customize.

``custom_rooms``: the rooms go with the settings the robot keeps for each, by a
command of its own (``app_segment_clean_subdivision``), which the plain start of
rooms refuses in this mode (``custom_per_room``). It goes only while the robot is
surely in Customize, with the settings the user saw, and never twice.

``custom_zones``: drawn zones go with one set of settings from the request
(``app_zoned_clean_subdivision``), by the same rules but without the table.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import pytest
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import RoborockStateCode

from custom_components.roborock_dashboard.const import (
    CONTROL_SPACING_SECONDS,
    MAX_ROOM_ID,
)
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.parsing import MapRooms
from custom_components.roborock_dashboard.parsing.map_blocks import MapGrid
from custom_components.roborock_dashboard.parsing.map_rooms import (
    RoomLabel,
    frame_of,
)
from custom_components.roborock_dashboard.parsing.room_settings import (
    RoomTable,
    table_version,
)
from custom_components.roborock_dashboard.source import (
    ControlAnswerError,
    ControlTimeout,
    RobotTimeout,
)
from tests.integration.test_control_order import (
    DOCKED,
    ROOMS,
    docked,  # noqa: F401 - a fixture
    show_map,
)
from tests.integration.test_control_order import FEATURES as ORDER_FEATURES
from tests.integration.test_room_settings import TABLE, answer, entry, steps
from tests.live_helpers import set_update_success
from tests.photo_robot import SHORT, Setup

PACKAGE = "custom_components.roborock_dashboard"
LINE = "Control custom_rooms of " + SHORT + ": {}"
READ = "room settings"
START = "control app_segment_clean_subdivision"
FEATURES = dataclasses.replace(
    ORDER_FEATURES,
    is_exact_custom_mode_supported=True,
    is_custom_clean_mode_count_supported=True,
)
CUSTOM = DOCKED | {"fan_power": 106, "water_box_mode": 204, "mop_mode": 302}
SMART = {"fan_power": 110, "water_box_mode": 209, "mop_mode": 306}
VACUUM = {"fan_power": 102, "water_box_mode": 200, "mop_mode": 300}
# Tapped in this order; room 4 has no settings.
DATA: dict[str, object] = {
    "map": 0,
    "map_rooms_version": ROOMS.version,
    "segments": [5, 4, 3],
    "settings_version": table_version(TABLE),
}

# A picture of 3 by 2 m in cells of 50 mm, its lower left corner at 25000, 25000 mm;
# the upper 5 rows are no room.
ZONE_LINE = "Control custom_zones of " + SHORT + ": {}"
ZONE_START = "control app_zoned_clean_subdivision"
ZONE_ROOMS = MapRooms(
    map=0,
    version="89abcdef01234567",
    width=60,
    height=40,
    cells="a300q2100",
    labels=(RoomLabel(16, 0.5, 0.5),),
    frame=frame_of(MapGrid(top=500, left=500, height=40, width=60, cells=b"")),
)
VALUES = {"mode": "mop", "fan": 105, "water": 245, "route": 300, "passes": 2}
ZONES: dict[str, object] = {
    "map": 0,
    "map_rooms_version": ZONE_ROOMS.version,
    # The second with its corners the other way round.
    "zones": [[0.0, 0.0, 2 / 3, 1.0], [1.0, 1.0, 0.5, 0.5]],
    "settings": VALUES,
}


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


@pytest.fixture
async def robot(docked: Setup) -> Setup:  # noqa: F811 - the fixture imported above
    """A Saros 10R on its dock in Customize, whose rooms 3 and 5 have settings."""
    docked.robot.control_features = FEATURES
    docked.robot.table = TABLE
    docked.robot.facts = dataclasses.replace(docked.robot.facts, location="de")
    await docked.poll(CUSTOM)
    docked.robot.requests.clear()
    return docked


async def send(
    setup: Setup, data: Mapping[str, object] = DATA, action: str = "custom_rooms"
) -> ControlResult:
    async with asyncio.timeout(5):
        return await async_control(setup.manager, action, data)


def result(code: Any, reason: Any = None, table: RoomTable | None = None) -> Any:
    known = None if table is None else answer(table)
    return ControlResult(code, reason, room_settings=known)


async def held(setup: Setup, kind: str) -> asyncio.Task[ControlResult]:
    """A start whose requests of a kind stay in flight until ``setup.release``."""
    setup.robot.held = {kind}
    setup.robot.gate = asyncio.Event()
    task = asyncio.ensure_future(send(setup))
    await steps()
    assert not task.done()
    return task


def later(setup: Setup) -> None:
    setup.clock.now += CONTROL_SPACING_SECONDS


async def set_mode(setup: Setup, mode: str) -> str:
    data = {"setting": "mode", "option": mode}
    code = (await send(setup, data, "set_setting")).code
    later(setup)
    return code


# What goes


def test_the_row_sends_only_the_start_and_only_once() -> None:
    row = COMMANDS["custom_rooms"]
    assert row.sends == frozenset({"app_segment_clean_subdivision"})
    assert (row.cleaning, row.once, row.waits, row.table) == (False, True, False, True)


async def test_each_room_goes_with_its_own_settings(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    told = await send(robot)
    await robot.settle()

    own = {"fan_power": 103, "water_box_mode": 245, "mop_mode": 300}
    params = {
        "auto_dustCollection": 1,
        "auto_dry": 1,
        "is_new_clean": 1,
        "clean_order_mode": 1,
        "repeat": 1,
        "data": [
            {"id": 5, "need_wash": 1, "wash_mode": 2, **own}
            | {"repeat": 2, "seq_type": 0},
            # Without settings: vacuum and mop, as the card shows it.
            {"id": 4, "need_wash": 1, "wash_mode": 2}
            | {"fan_power": 102, "water_box_mode": 235, "mop_mode": 300}
            | {"repeat": 1, "seq_type": 0, "mop_type": -1, "mop_power": -1},
            # With the field we do not know.
            {"id": 3, "need_wash": 1, "wash_mode": 2, **own}
            | {"repeat": 2, "seq_type": 0, "hint": 7},
        ],
    }
    assert robot.robot.sent == [("app_segment_clean_subdivision", params)]
    assert robot.robot.sent_once == ["app_segment_clean_subdivision"]
    assert robot.robot.requests[:2] == [READ, START]
    assert told == result("ok", table=TABLE)
    assert robot.core.refreshes == 1
    assert robot.manager.start_watched is True
    # Counts only, never an id or a value.
    lines = [m for m in caplog.messages if m.startswith(LINE.format(""))]
    assert lines == [
        LINE.format("3 room(s) with their own settings, order mode 1"),
        LINE.format("sent (app_segment_clean_subdivision)"),
        LINE.format("read back asked"),
        LINE.format("ok"),
    ]


@pytest.mark.parametrize(("region", "mode"), [("us", 0), ("de", 1), (None, 1)])
async def test_only_in_the_us_the_order_mode_is_another(
    robot: Setup, region: str | None, mode: int
) -> None:
    robot.robot.facts = dataclasses.replace(robot.robot.facts, location=region)
    robot.robot.device_answers["robot_location"] = "us"

    assert (await send(robot)).code == "ok"

    [(_, params)] = robot.robot.sent
    assert isinstance(params, dict)
    assert params["clean_order_mode"] == mode


@pytest.mark.parametrize(
    ("stored", "passes", "repeat"), [(True, 2, 2), (True, None, 1), (False, 2, 1)]
)
async def test_the_outer_passes_are_the_robot_s_where_it_keeps_them(
    robot: Setup, stored: bool, passes: int | None, repeat: int
) -> None:
    robot.robot.control_features = dataclasses.replace(
        FEATURES,
        clean_modes=dataclasses.replace(
            FEATURES.clean_modes, is_clean_count_setting_supported=stored
        ),
    )
    await robot.poll(CUSTOM | {"repeat": passes})

    assert (await send(robot)).code == "ok"

    [(_, params)] = robot.robot.sent
    assert isinstance(params, dict)
    assert params["repeat"] == repeat


async def outer_passes(setup: Setup) -> object:
    assert (await send(setup)).code == "ok"
    [params] = [p for n, p in setup.robot.sent if n == "app_segment_clean_subdivision"]
    assert isinstance(params, dict)
    return params["repeat"]


async def test_the_outer_passes_are_those_of_our_own_newer_answer(
    robot: Setup,
) -> None:
    """Our own ``get_status`` told other passes than core's last poll."""
    await robot.poll(CUSTOM | {"repeat": 1})
    codes = {key: CUSTOM[key] for key in ("fan_power", "water_box_mode", "mop_mode")}
    robot.robot.status_values = codes | {"repeat": 2}
    assert await robot.manager.async_read_cleaning() == "ok"

    assert await outer_passes(robot) == 2


async def test_the_outer_passes_are_those_just_set(robot: Setup) -> None:
    """Core still shows one pass; our change to two went through."""
    # Customize offers no passes, so they are set in another mode before it.
    await robot.poll(DOCKED | {"repeat": 1})
    two = {"setting": "passes", "option": "2"}
    assert (await send(robot, two, "set_setting")).code == "ok"
    later(robot)
    assert await set_mode(robot, "custom") == "ok"

    assert await outer_passes(robot) == 2


async def test_the_one_pass_of_vac_then_mop_is_not_asked_of_it(robot: Setup) -> None:
    """That is a rule of the mode of the whole home; each room has its own."""
    robot.robot.sequence = 1
    assert await robot.manager.async_read_cleaning() is not None

    assert (await send(robot)).code == "ok"


# The mode


@pytest.mark.parametrize(
    "values",
    [
        VACUUM,
        SMART,
        # Codes of no mode.
        {"fan_power": 999, "water_box_mode": 999, "mop_mode": 999},
        {"fan_power": 102, "water_box_mode": None, "mop_mode": None},
    ],
    ids=["another mode", "SmartPlan", "no mode", "not told"],
)
async def test_out_of_customize_nothing_is_asked(
    robot: Setup, caplog: pytest.LogCaptureFixture, values: dict[str, Any]
) -> None:
    await robot.poll(DOCKED | values)
    robot.robot.requests.clear()

    assert await send(robot) == result("refused", "not_custom")

    assert robot.robot.requests == []
    assert robot.robot.sent == []
    assert LINE.format("refused (not_custom)") in caplog.messages


async def test_right_after_a_change_to_customize_the_rooms_go(robot: Setup) -> None:
    """Core shows the old mode still; ours went through."""
    await robot.poll(DOCKED)
    assert await set_mode(robot, "custom") == "ok"

    assert (await send(robot)).code == "ok"


async def test_right_after_a_change_out_of_customize_they_do_not(robot: Setup) -> None:
    assert await set_mode(robot, "vac_and_mop") == "ok"

    assert (await send(robot)).reason == "not_custom"


async def test_a_mode_that_only_may_be_customize_is_not_enough(robot: Setup) -> None:
    """Out of Customize and back, the second without an answer: core shows Customize."""
    assert await set_mode(robot, "vac_and_mop") == "ok"
    robot.robot.errors["control"] = [ControlTimeout("timed out")]
    assert await set_mode(robot, "custom") == "timeout"

    assert (await send(robot)).reason == "not_custom"
    # The plain start is refused too: it may be Customize.
    plain = {k: v for k, v in DATA.items() if k != "settings_version"} | {"repeat": 1}
    assert (await send(robot, plain, "rooms")).reason == "custom_per_room"


async def test_a_change_out_of_it_without_an_answer_is_not_known(robot: Setup) -> None:
    """A known limit: nothing of ours was held before it, so core's status counts.

    The rooms carry their own settings, so they are cleaned as the user saw.
    """
    robot.robot.errors["control"] = [ControlTimeout("timed out")]
    assert await set_mode(robot, "vac_and_mop") == "timeout"

    assert (await send(robot)).code == "ok"


async def test_a_mode_changed_during_the_read_sends_nothing(robot: Setup) -> None:
    asked = await held(robot, READ)
    await robot.poll(DOCKED, seconds=0)
    await robot.release()

    assert await asked == result("refused", "not_custom", TABLE)
    assert robot.robot.sent == []


# The table and the map


@pytest.mark.parametrize("table", [(), TABLE[:2], (*TABLE, entry(6))])
async def test_other_settings_than_the_user_saw_send_nothing(
    robot: Setup, caplog: pytest.LogCaptureFixture, table: RoomTable
) -> None:
    await robot.manager.async_read_room_settings()
    robot.robot.table = table

    assert await send(robot) == result("refused", "settings_changed", table)

    assert robot.robot.sent == []
    assert LINE.format("refused (settings_changed: another table)") in caplog.messages


@pytest.mark.parametrize("error", [RobotTimeout("timed out"), ValueError("bad")])
async def test_without_the_table_nothing_goes(robot: Setup, error: Exception) -> None:
    await robot.manager.async_read_room_settings()
    robot.robot.errors[READ] = [error]

    assert await send(robot) == result("unavailable")
    assert robot.robot.sent == []


@pytest.mark.parametrize(
    ("flag", "rooms"),
    [
        (1, dataclasses.replace(ROOMS, map=1)),
        (0, None),
        (0, dataclasses.replace(ROOMS, version="fedcba9876543210")),
    ],
    ids=["another map", "no rooms", "another version"],
)
async def test_other_rooms_than_the_user_saw_send_nothing(
    robot: Setup, flag: int, rooms: MapRooms | None
) -> None:
    asked = await held(robot, READ)
    show_map(robot, flag, rooms)
    await robot.poll(CUSTOM, seconds=0)
    await robot.release()
    assert await asked == result("unavailable")

    later(robot)
    robot.robot.requests.clear()
    assert await send(robot) == result("refused", "map_changed")
    assert robot.robot.requests == []
    assert robot.robot.sent == []


@pytest.mark.parametrize(
    "segments", [[], [5, 5], [18], [5, True], list(range(1, MAX_ROOM_ID + 2))]
)
async def test_what_is_no_list_of_rooms_of_the_map_is_not_offered(
    robot: Setup, segments: list[int]
) -> None:
    told = await send(robot, DATA | {"segments": segments})

    assert told == result("refused", "not_offered")
    assert robot.robot.requests == []


# The robot


async def test_a_robot_without_the_start_is_not_offered(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    robot.robot.control_features = ORDER_FEATURES

    assert await send(robot) == result("refused", "not_offered")

    assert robot.robot.requests == []
    line = "refused (not_offered: no start with settings of each room)"
    assert LINE.format(line) in caplog.messages


@pytest.mark.parametrize(
    "values",
    [
        {"state": RoborockStateCode.segment_cleaning},
        {"state": RoborockStateCode.paused},
        {"in_cleaning": RoborockInCleaning.segment_clean_not_complete},
    ],
)
async def test_a_robot_that_does_not_wait_is_robot_busy(
    robot: Setup, values: dict[str, Any]
) -> None:
    await robot.poll(CUSTOM | values)
    robot.robot.requests.clear()

    assert await send(robot) == result("refused", "robot_busy")
    assert READ not in robot.robot.requests
    assert robot.robot.sent == []


async def test_a_clean_that_starts_during_the_read_sends_nothing(robot: Setup) -> None:
    asked = await held(robot, READ)
    await robot.poll(CUSTOM | {"state": RoborockStateCode.cleaning})
    await robot.release()

    assert (await asked).reason == "robot_busy"
    assert robot.robot.sent == []


async def test_a_second_start_is_refused_while_the_first_is_watched(
    robot: Setup,
) -> None:
    assert (await send(robot)).code == "ok"
    later(robot)

    assert (await send(robot)).reason == "robot_busy"
    assert robot.robot.requests.count(START) == 1


async def test_a_dock_job_that_was_just_sent_holds_it_back(robot: Setup) -> None:
    robot.manager.note_dock_action("clean_tray")

    assert (await send(robot)).reason == "robot_busy"
    assert robot.robot.requests == []


async def test_core_lost_during_the_read_sends_nothing(robot: Setup) -> None:
    asked = await held(robot, READ)
    set_update_success(robot.core, False)
    await robot.release()

    assert (await asked).code == "unavailable"
    assert robot.robot.sent == []


# Without an answer


@pytest.mark.parametrize("error", [ControlTimeout("timed out"), OSError("x")])
async def test_silence_is_a_timeout_with_one_read_back(
    robot: Setup, caplog: pytest.LogCaptureFixture, error: Exception
) -> None:
    robot.robot.errors["control"] = [error]

    assert await send(robot) == result("timeout", table=TABLE)
    await robot.settle()

    assert robot.core.refreshes == 1
    assert caplog.messages.count(LINE.format("read back asked")) == 1
    # Not known to have begun; and never sent again.
    assert robot.manager.start_watched is False
    await robot.poll(CUSTOM, seconds=3600)
    assert robot.robot.requests.count(START) == 1
    assert robot.core.refreshes == 1


async def test_an_error_of_the_robot_asks_core_for_nothing(robot: Setup) -> None:
    robot.robot.errors["control"] = [ControlAnswerError("RoborockException")]

    assert await send(robot) == result("failed", table=TABLE)
    await robot.settle()

    assert robot.core.refreshes == 0
    assert robot.manager.start_watched is False


async def test_a_refusal_asks_core_for_nothing(robot: Setup) -> None:
    assert (await send(robot, DATA | {"settings_version": "0" * 16})).code == "refused"
    await robot.settle()

    assert robot.core.refreshes == 0


# The plain starts stay as they were


@pytest.mark.parametrize("exact", [True, False])
@pytest.mark.parametrize("action", ["rooms", "zones"])
async def test_the_plain_starts_in_customize(
    robot: Setup, action: str, exact: bool
) -> None:
    robot.robot.control_features = FEATURES if exact else ORDER_FEATURES
    data = {"map": 0, "map_rooms_version": ROOMS.version, "repeat": 1}
    places: dict[str, object] = (
        {"segments": [5]} if action == "rooms" else {"zones": [[0.0, 0.0, 1.0, 1.0]]}
    )
    # Tall enough for a zone.
    frame = dataclasses.replace(ROOMS.frame, e=-850.0)
    square = dataclasses.replace(ROOMS, height=17, cells="b289", frame=frame)
    show_map(robot, 0, square)
    await robot.poll(CUSTOM)

    told = await send(robot, data | places, action)

    if exact:
        assert told == ControlResult("refused", "custom_per_room")
        assert robot.robot.sent == []
        return
    assert told == ControlResult("ok")
    plain = "app_segment_clean" if action == "rooms" else "app_zoned_clean"
    assert [name for name, _ in robot.robot.sent] == [plain]


# Zones


@pytest.fixture
async def zoned(robot: Setup) -> Setup:
    """The same robot on a map large enough for zones."""
    show_map(robot, 0, ZONE_ROOMS)
    await robot.poll(CUSTOM)
    robot.robot.requests.clear()
    return robot


async def send_zones(setup: Setup, **changes: object) -> ControlResult:
    return await send(setup, ZONES | changes, "custom_zones")


def test_the_row_of_zones_reads_nothing_and_goes_once() -> None:
    row = COMMANDS["custom_zones"]
    assert row.sends == frozenset({"app_zoned_clean_subdivision"})
    assert (row.cleaning, row.once, row.waits, row.table) == (False, True, False, False)
    assert row.before is None


async def test_the_zones_go_with_the_settings_of_the_request(
    zoned: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    zoned.robot.facts = dataclasses.replace(zoned.robot.facts, location="us")
    # The robot's own passes, not those of the zones.
    await zoned.poll(CUSTOM | {"repeat": 1})
    zoned.robot.requests.clear()

    told = await send_zones(zoned)
    await zoned.settle()

    own = {"need_wash": 1, "wash_mode": 2}
    own |= {"fan_power": 105, "water_box_mode": 245, "mop_mode": 300}
    own |= {"seq_type": 0, "repeat": 2, "mop_type": -1, "mop_power": -1}
    params = {
        "auto_dustCollection": 1,
        "auto_dry": 1,
        "is_new_clean": 1,
        "clean_order_mode": 0,
        "repeat": 1,
        # The corners in mm: upper left, upper right, lower right, lower left, with
        # the robot's y growing upwards.
        "data": [
            {
                "zones": [25000, 27000, 27000, 27000, 27000, 25000, 25000, 25000],
                "id": 41,
            }
            | own,
            {
                "zones": [26500, 26000, 28000, 26000, 28000, 25000, 26500, 25000],
                "id": 42,
            }
            | own,
        ],
    }
    assert zoned.robot.sent == [("app_zoned_clean_subdivision", params)]
    assert zoned.robot.sent_once == ["app_zoned_clean_subdivision"]
    # The settings of the rooms are not asked for.
    assert zoned.robot.requests[0] == ZONE_START
    assert READ not in zoned.robot.requests
    assert told == ControlResult("ok")
    assert zoned.core.refreshes == 1
    assert zoned.manager.start_watched is True
    # Counts only, never a place or a value.
    lines = [m for m in caplog.messages if m.startswith(ZONE_LINE.format(""))]
    assert lines == [
        ZONE_LINE.format("2 zone(s) with their own settings, order mode 0"),
        ZONE_LINE.format("sent (app_zoned_clean_subdivision)"),
        ZONE_LINE.format("read back asked"),
        ZONE_LINE.format("ok"),
    ]


async def test_zones_vacuumed_then_mopped_say_so(zoned: Setup) -> None:
    values = {"mode": "vac_then_mop", "fan": 102, "water": 235}
    values |= {"route": 300, "passes": 1}

    assert (await send_zones(zoned, settings=values)).code == "ok"

    [(_, params)] = zoned.robot.sent
    assert isinstance(params, dict)
    assert [zone["seq_type"] for zone in params["data"]] == [1, 1]


async def test_without_passes_of_a_place_the_zones_go_once(zoned: Setup) -> None:
    """The robot offers no choice there (feature 51), only the default."""
    zoned.robot.control_features = dataclasses.replace(
        FEATURES, is_custom_clean_mode_count_supported=False
    )

    assert await send_zones(zoned) == ControlResult("refused", "not_offered")
    assert zoned.robot.sent == []

    assert (await send_zones(zoned, settings=VALUES | {"passes": 1})).code == "ok"
    [(_, params)] = zoned.robot.sent
    assert isinstance(params, dict)
    assert [zone["repeat"] for zone in params["data"]] == [1, 1]


async def test_five_zones_are_the_most(zoned: Setup) -> None:
    whole = [0.0, 0.0, 1.0, 1.0]
    assert (await send_zones(zoned, zones=[whole] * 6)).reason == "too_many"

    assert (await send_zones(zoned, zones=[whole] * 5)).code == "ok"

    [(_, params)] = zoned.robot.sent
    assert isinstance(params, dict)
    assert [zone["id"] for zone in params["data"]] == [41, 42, 43, 44, 45]


@pytest.mark.parametrize("values", [VACUUM, SMART], ids=["vac and mop", "SmartPlan"])
async def test_out_of_customize_no_zone_goes(
    zoned: Setup, values: dict[str, Any]
) -> None:
    await zoned.poll(DOCKED | values)

    assert await send_zones(zoned) == ControlResult("refused", "not_custom")
    assert zoned.robot.sent == []


async def test_a_robot_without_the_start_takes_no_zones(zoned: Setup) -> None:
    zoned.robot.control_features = ORDER_FEATURES

    assert await send_zones(zoned) == ControlResult("refused", "not_offered")
    assert zoned.robot.sent == []


@pytest.mark.parametrize(
    "changes",
    [
        # Of the mode vacuum, of mop only, and of no mode.
        {"mode": "vac_and_mop", "fan": 108},
        {"mode": "vacuum", "fan": 105, "water": 200},
        {"water": 200},
        {"route": 999},
        # The robot has routes.
        {"route": None},
        {"passes": 3},
        # The modes that set everything themselves, and none.
        {"mode": "custom", "fan": 106, "water": 204, "route": 302},
        {"mode": "smart_mode", "fan": 110, "water": 209, "route": 306},
        {"mode": "x"},
    ],
)
async def test_a_value_the_mode_does_not_offer_is_refused(
    zoned: Setup, caplog: pytest.LogCaptureFixture, changes: dict[str, object]
) -> None:
    told = await send_zones(zoned, settings=VALUES | changes)

    assert told == ControlResult("refused", "not_offered")
    assert zoned.robot.sent == []
    line = "refused (not_offered: a value the mode does not offer)"
    assert ZONE_LINE.format(line) in caplog.messages


@pytest.mark.parametrize(
    ("changes", "reason"),
    [
        ({"map": 1}, "map_changed"),
        ({"map_rooms_version": "0" * 16}, "map_changed"),
        ({"zones": []}, "not_offered"),
        ({"zones": [[0.0, 0.0, 1.0]]}, "not_offered"),
        ({"zones": [[0.0, 0.5, 0.1, 1.0]]}, "too_small"),
    ],
)
async def test_zones_are_judged_as_in_a_plain_clean(
    zoned: Setup, changes: dict[str, object], reason: str
) -> None:
    assert await send_zones(zoned, **changes) == ControlResult("refused", reason)  # type: ignore[arg-type]
    assert zoned.robot.sent == []


async def test_a_zone_on_no_room_is_outside_the_map(zoned: Setup) -> None:
    # Ten rows of no room above the others.
    rooms = dataclasses.replace(ZONE_ROOMS, cells="a600q1800")
    show_map(zoned, 0, rooms)
    await zoned.poll(CUSTOM)

    told = await send_zones(zoned, zones=[[0.0, 0.0, 1.0, 0.25]])

    assert told == ControlResult("refused", "outside_map")
    assert zoned.robot.sent == []


@pytest.mark.parametrize("state", ["segment_cleaning", "paused", "washing_the_mop"])
async def test_a_robot_that_works_takes_no_zones(zoned: Setup, state: str) -> None:
    await zoned.poll(CUSTOM | {"state": RoborockStateCode[state]})

    assert (await send_zones(zoned)).reason == "robot_busy"
    assert zoned.robot.sent == []


async def test_no_second_start_while_zones_are_watched(zoned: Setup) -> None:
    assert (await send_zones(zoned)).code == "ok"
    later(zoned)

    assert (await send_zones(zoned)).reason == "robot_busy"
    assert zoned.robot.requests.count(ZONE_START) == 1


@pytest.mark.parametrize(
    ("error", "code", "refreshes"),
    [
        (ControlTimeout("timed out"), "timeout", 1),
        (ControlAnswerError("RoborockException"), "failed", 0),
    ],
)
async def test_only_silence_asks_core_after_zones(
    zoned: Setup, error: Exception, code: Any, refreshes: int
) -> None:
    zoned.robot.errors["control"] = [error]

    assert await send_zones(zoned) == ControlResult(code)
    await zoned.settle()

    assert zoned.core.refreshes == refreshes
    assert zoned.manager.start_watched is False
    assert zoned.robot.requests.count(ZONE_START) == 1
