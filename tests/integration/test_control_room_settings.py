"""The rows of the settings of each room: some of them changed, or all of them deleted.

The robot takes only the whole table (``set_customize_clean_mode``), so the worst
failure is the settings of another room lost. The table is read right before the
write, in the same control, and nothing goes unless it is the one the user saw. What
became of the write is told by the read after it, not by the robot's answer alone.

``reset_room_settings`` writes a table of none by the same rules, only outside custom
mode, and is ``ok`` only when the robot was seen without any.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
from collections.abc import Callable, Mapping
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import RoborockStateCode
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard.const import (
    CONTROL_SPACING_SECONDS,
    SEQUENCE_FRESH_SECONDS,
)
from custom_components.roborock_dashboard.control import (
    COMMANDS,
    ControlContext,
    ControlRefused,
    ControlResult,
    async_control,
)
from custom_components.roborock_dashboard.manager import RoomSettingsAnswer
from custom_components.roborock_dashboard.parsing import MapRooms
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
LINE = "Control set_room_settings of " + SHORT + ": {}"
READ = "room settings"
WRITE = "control set_customize_clean_mode"
FEATURES = dataclasses.replace(
    ORDER_FEATURES, is_custom_clean_mode_count_supported=True
)
CUSTOM = DOCKED | {"fan_power": 106, "water_box_mode": 204, "mop_mode": 302}
VACUUM = DOCKED | {"fan_power": 102, "water_box_mode": 200, "mop_mode": 300}
# What the user chose for room 5: vacuum and mop, max, more water, two passes.
CHOSEN: dict[str, object] = {
    "id": 5,
    "mode": "vac_and_mop",
    "fan": 104,
    "water": 250,
    "route": 300,
    "passes": 2,
}
DATA: dict[str, object] = {
    "map": 0,
    "map_rooms_version": ROOMS.version,
    "settings_version": table_version(TABLE),
    "rooms": [CHOSEN],
}
# The table the robot then has: the others as they were read, the changed one last.
WANTED: RoomTable = (TABLE[0], TABLE[2], entry(5, fan_power=104, water_box_mode=250))


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    """Photos a test saves go to its own folder, never into the repository."""
    return str(tmp_path)


def takes(setup: Setup, change: Callable[[RoomTable], RoomTable] | None) -> None:
    """What the robot makes of a table it is sent; ``None``: it keeps its own."""
    send_on = type(setup.robot).async_send

    async def async_send(command: str, params: Any, *, once: bool = False) -> object:
        if command == "set_customize_clean_mode" and change is not None:
            setup.robot.table = change(tuple(params))
        return await send_on(setup.robot, command, params, once=once)

    setup.robot.async_send = async_send  # type: ignore[method-assign]


@pytest.fixture
async def robot(docked: Setup) -> Setup:  # noqa: F811 - the fixture imported above
    """A Saros 10R on its dock in custom mode, whose rooms 3 and 5 have settings."""
    docked.robot.control_features = FEATURES
    docked.robot.table = TABLE
    takes(docked, lambda table: table)
    await docked.poll(CUSTOM)
    docked.robot.requests.clear()
    return docked


async def send(
    setup: Setup,
    data: Mapping[str, object] = DATA,
    action: str = "set_room_settings",
) -> ControlResult:
    async with asyncio.timeout(5):
        return await async_control(setup.manager, action, data)


def result(code: Any, reason: Any = None, table: RoomTable | None = None) -> Any:
    known = None if table is None else answer(table)
    return ControlResult(code, reason, room_settings=known)


def chosen(**changes: object) -> dict[str, object]:
    return DATA | {"rooms": [CHOSEN | changes]}


# What goes


def test_the_row_sends_only_the_table() -> None:
    row = COMMANDS["set_room_settings"]
    assert row.sends == frozenset({"set_customize_clean_mode"})
    # No setting of the whole home, and the robot may be sent the same table twice.
    assert (row.cleaning, row.once, row.waits, row.table) == (False, False, True, True)


async def test_the_whole_table_goes_with_every_other_room_as_read(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    refreshes = robot.core.refreshes
    new = {**CHOSEN, "id": 4, "mode": "vac_then_mop", "passes": 1}

    told = await send(robot, DATA | {"rooms": [CHOSEN, new]})
    await robot.settle()

    table = [
        # Room 3 with the field we do not know, 25 on another map.
        {"segment": 3, "fan_power": 103, "water_box_mode": 245, "mop_mode": 300}
        | {"repeat": 2, "seq_type": 0, "hint": 7},
        {"segment": 25, "fan_power": 103, "water_box_mode": 245, "mop_mode": 300}
        | {"repeat": 2, "seq_type": 0},
        {"segment": 4, "fan_power": 104, "water_box_mode": 250, "mop_mode": 300}
        | {"repeat": 1, "seq_type": 1},
        {"segment": 5, "fan_power": 104, "water_box_mode": 250, "mop_mode": 300}
        | {"repeat": 2, "seq_type": 0},
    ]
    assert robot.robot.sent == [("set_customize_clean_mode", table)]
    assert robot.robot.sent_once == []
    assert robot.robot.requests == [READ, WRITE, READ]
    assert told == result("ok", table=tuple(table))
    # Core holds nothing of it.
    assert robot.core.refreshes == refreshes
    # Counts only, never an id or a value.
    lines = [m for m in caplog.messages if m.startswith(LINE.format(""))]
    assert lines == [
        LINE.format("a table of 4 room(s)"),
        LINE.format("sent (set_customize_clean_mode)"),
        LINE.format("ok (read back as asked)"),
    ]


async def test_the_first_settings_of_a_home_make_the_table(robot: Setup) -> None:
    robot.robot.table = ()
    first = {**CHOSEN, "id": 1, "fan": 103, "water": 235, "passes": 1}

    told = await send(
        robot, DATA | {"settings_version": table_version(()), "rooms": [first]}
    )

    assert told.code == "ok"
    assert robot.robot.sent == [
        (
            "set_customize_clean_mode",
            [
                {
                    "segment": 1,
                    "fan_power": 103,
                    "water_box_mode": 235,
                    "mop_mode": 300,
                    "repeat": 1,
                    "seq_type": 0,
                }
            ],
        )
    ]


# The table read right before


@pytest.mark.parametrize(
    "table",
    [(), TABLE[:2], (*TABLE, entry(6)), (entry(3), *TABLE[1:])],
    ids=["empty", "shorter", "longer", "a field changed"],
)
async def test_another_table_than_the_user_saw_sends_nothing(
    robot: Setup, caplog: pytest.LogCaptureFixture, table: RoomTable
) -> None:
    # The integration's own memory says otherwise: only the read counts.
    await robot.manager.async_read_room_settings()
    robot.robot.table = table

    assert await send(robot) == result("refused", "settings_changed", table)

    assert robot.robot.sent == []
    assert LINE.format("refused (settings_changed: another table)") in caplog.messages


async def test_the_next_request_with_the_fresh_version_goes_at_once(
    robot: Setup,
) -> None:
    robot.robot.table = (*TABLE, entry(6))
    told = await send(robot)
    assert told.room_settings is not None
    assert told.room_settings.kept is not None
    version = table_version(told.room_settings.kept.value)
    robot.clock.now += CONTROL_SPACING_SECONDS

    assert (await send(robot, DATA | {"settings_version": version})).code == "ok"

    assert robot.robot.requests == [READ, READ, WRITE, READ]
    assert robot.robot.table == (TABLE[0], TABLE[2], entry(6), WANTED[2])


@pytest.mark.parametrize(
    ("error", "table"),
    [
        (RobotTimeout("timed out"), TABLE),
        (RoborockException("unknown"), TABLE),
        (ValueError("a room twice"), TABLE),
        # Of another floor: none of its rooms is on the map.
        (None, (entry(25), entry(26))),
    ],
    ids=["no answer", "an error", "malformed", "another floor"],
)
async def test_without_a_table_nothing_goes(
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception | None,
    table: RoomTable,
) -> None:
    # A moment ago it was read: that one is not used, and is told no more.
    await robot.manager.async_read_room_settings()
    robot.robot.errors[READ] = [error]
    robot.robot.table = table

    told = await send(robot, DATA | {"settings_version": table_version(table)})

    assert told == result("unavailable")
    assert robot.robot.sent == []
    why = "MapChangedError" if error is None else type(error).__name__
    line = f"unavailable (the read before it failed: {why})"
    assert LINE.format(line) in caplog.messages


async def test_core_lost_during_the_read_sends_nothing(robot: Setup) -> None:
    asked = await held(robot, READ)
    set_update_success(robot.core, False)
    await robot.release()

    assert (await asked).code == "unavailable"
    assert robot.robot.sent == []


def test_a_build_without_the_read_of_this_request_makes_nothing() -> None:
    context = ControlContext(
        FEATURES,
        SimpleNamespace(**CUSTOM),
        map_flag=0,
        rooms=ROOMS,
    )
    with pytest.raises(ControlRefused, match="settings_changed"):
        COMMANDS["set_room_settings"].build(context, DATA)


async def held(
    setup: Setup,
    kind: str,
    data: Mapping[str, object] = DATA,
    action: str = "set_room_settings",
) -> asyncio.Task[ControlResult]:
    """A control whose requests of a kind stay in flight until ``setup.release``."""
    setup.robot.held = {kind}
    setup.robot.gate = asyncio.Event()
    task = asyncio.ensure_future(send(setup, data, action))
    await steps()
    assert not task.done()
    return task


# The robot and the map


@pytest.mark.parametrize(
    ("values", "detail"),
    [
        ({"state": RoborockStateCode.cleaning}, "state cleaning"),
        ({"state": RoborockStateCode.paused}, "state paused"),
        ({"state": RoborockStateCode.updating}, "state updating"),
        (
            {"in_cleaning": RoborockInCleaning.segment_clean_not_complete},
            "a clean is open",
        ),
    ],
)
async def test_a_robot_that_does_not_wait_is_not_asked(
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    values: dict[str, Any],
    detail: str,
) -> None:
    await robot.poll(DOCKED | values)
    robot.robot.requests.clear()

    # The table is told too where it is known without a request.
    assert await send(robot) == result("refused", "robot_busy")

    assert READ not in robot.robot.requests
    assert robot.robot.sent == []
    assert LINE.format(f"refused (robot_busy: {detail})") in caplog.messages


async def test_a_start_being_watched_is_robot_busy(robot: Setup) -> None:
    robot.manager.note_start()

    assert await send(robot) == result("refused", "robot_busy")
    assert robot.robot.requests == []


async def test_a_clean_that_starts_during_the_read_sends_nothing(robot: Setup) -> None:
    asked = await held(robot, READ)
    await robot.poll(DOCKED | {"state": RoborockStateCode.segment_cleaning})
    await robot.release()

    assert await asked == result("refused", "robot_busy", TABLE)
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
    await robot.poll(DOCKED, seconds=0)
    await robot.release()
    # Meanwhile: what was read is of no use.
    assert await asked == result("unavailable")

    robot.clock.now += CONTROL_SPACING_SECONDS
    robot.robot.requests.clear()
    # Before: the robot is not asked.
    assert await send(robot) == result("refused", "map_changed")
    assert robot.robot.requests == []
    assert robot.robot.sent == []


# What is asked


@pytest.mark.parametrize(
    ("rooms", "detail"),
    [
        ([CHOSEN | {"id": 18}], "a room not on the map"),
        ([CHOSEN, CHOSEN], "not a list of rooms"),
        ([], "not a list of rooms"),
    ],
)
async def test_rooms_that_are_none_of_the_map_are_refused_before_the_read(
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    rooms: list[object],
    detail: str,
) -> None:
    told = await send(robot, DATA | {"rooms": rooms})

    assert told == result("refused", "not_offered")
    assert robot.robot.requests == []
    assert LINE.format(f"refused (not_offered: {detail})") in caplog.messages


async def test_a_robot_without_settings_of_rooms_is_not_offered(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    robot.robot.control_features = dataclasses.replace(
        FEATURES,
        clean_modes=dataclasses.replace(
            FEATURES.clean_modes, is_custom_mode_supported=False
        ),
    )

    assert await send(robot) == result("refused", "not_offered")
    assert robot.robot.requests == []
    line = "refused (not_offered: no settings of each room)"
    assert LINE.format(line) in caplog.messages


@pytest.mark.parametrize(
    "changes",
    [
        {"mode": "custom"},
        {"mode": "something"},
        {"fan": 105},
        {"fan": 106},
        {"water": 204},
        {"route": None},
        {"route": 302},
        {"passes": 3},
        # Its own two passes, but in another mode, which takes one.
        {"mode": "vac_then_mop"},
    ],
)
async def test_a_value_the_mode_does_not_offer_is_refused(
    robot: Setup, caplog: pytest.LogCaptureFixture, changes: dict[str, object]
) -> None:
    told = await send(robot, chosen(**changes))

    # The fresh table comes with it.
    assert told == result("refused", "not_offered", TABLE)
    assert robot.robot.sent == []
    line = "refused (not_offered: a value the mode does not offer)"
    assert LINE.format(line) in caplog.messages


async def test_a_value_the_room_has_already_may_stay(robot: Setup) -> None:
    table = (entry(3), entry(5, fan_power=109), entry(25))
    robot.robot.table = table
    data = {"settings_version": table_version(table)}

    told = await send(robot, chosen(fan=109) | data)

    assert told.code == "ok"
    assert robot.robot.table[2] == entry(5, fan_power=109, water_box_mode=250)


@pytest.mark.parametrize(
    ("room", "passes", "goes"),
    [(5, 1, True), (5, 2, True), (4, 1, True), (4, 2, False), (5, 3, False)],
)
async def test_without_passes_of_a_room_none_are_chosen(
    robot: Setup, room: int, passes: int, goes: bool
) -> None:
    """Room 5 has two of its own, 4 no settings; ``repeat`` is never written."""
    robot.robot.control_features = dataclasses.replace(
        FEATURES, is_custom_clean_mode_count_supported=False
    )

    told = await send(robot, chosen(id=room, passes=passes))

    if not goes:
        assert told == result("refused", "not_offered", TABLE)
        return
    assert told.code == "ok"
    [(_, table)] = robot.robot.sent
    assert isinstance(table, list)
    assert table[-1].get("repeat") == (2 if room == 5 else None)


@pytest.mark.parametrize("many", [True, False])
async def test_more_than_sixteen_rooms_need_their_feature(
    robot: Setup, caplog: pytest.LogCaptureFixture, many: bool
) -> None:
    robot.robot.control_features = dataclasses.replace(
        FEATURES, is_max_zone_opened_supported=many
    )
    table = tuple(entry(room) for room in range(1, 17))
    robot.robot.table = table
    data = {"settings_version": table_version(table)}

    told = await send(robot, chosen(id=17) | data)

    if many:
        assert told.code == "ok"
        assert len(robot.robot.table) == 17
        return
    assert told == result("refused", "too_many", table)
    assert robot.robot.sent == []
    assert LINE.format("refused (too_many: more than 16 rooms)") in caplog.messages
    # One that has settings may change: the table does not grow.
    robot.clock.now += CONTROL_SPACING_SECONDS
    assert (await send(robot, chosen(id=16) | data)).code == "ok"


# What became of it


SILENCE = ControlTimeout("a control request timed out")
REFUSAL = ControlAnswerError("RoborockException")


@pytest.mark.parametrize(
    ("error", "taken", "code", "found"),
    [
        (None, True, "ok", "read back as asked"),
        (SILENCE, True, "ok", "read back as asked"),
        (REFUSAL, True, "ok", "read back as asked"),
        (None, False, "timeout", "read back without the change"),
        (SILENCE, False, "timeout", "read back without the change"),
        (REFUSAL, False, "failed", "read back without the change"),
    ],
)
async def test_the_read_after_the_write_decides(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception | None,
    taken: bool,
    code: str,
    found: str,
) -> None:
    robot.robot.errors["control"] = [error]
    takes(robot, (lambda table: table) if taken else None)

    assert await send(robot) == result(code, table=WANTED if taken else TABLE)

    # Once, and never again by itself.
    await robot.poll(DOCKED, seconds=3600)
    assert robot.robot.requests.count(WRITE) == 1
    assert LINE.format(f"{code} ({found})") in caplog.messages
    # The changed room is none of the others, also where it came back as it was.
    assert not [m for m in caplog.messages if "other room(s)" in m]


@pytest.mark.parametrize(
    ("error", "code"), [(None, "ok"), (SILENCE, "timeout"), (REFUSAL, "failed")]
)
async def test_without_the_read_after_it_the_robot_s_answer_counts(
    robot: Setup, caplog: pytest.LogCaptureFixture, error: Exception | None, code: str
) -> None:
    robot.robot.errors["control"] = [error]
    robot.robot.errors[READ] = [None, RobotTimeout("timed out")]

    # The table before the write is told no more.
    assert await send(robot) == result(code)
    unknown = RoomSettingsAnswer("unavailable")
    assert robot.manager.room_settings_answer() == unknown
    assert LINE.format(f"{code} (not read back)") in caplog.messages

    # The next read of a client asks the robot at once.
    robot.robot.errors[READ] = []
    assert (await robot.manager.async_read_room_settings()).code == "ok"
    assert robot.robot.requests.count(READ) == 3


@pytest.mark.parametrize(
    "other",
    [
        dataclasses.replace(ROOMS, map=1),
        dataclasses.replace(ROOMS, version="fedcba9876543210"),
    ],
    ids=["another map", "another version"],
)
@pytest.mark.parametrize(
    ("error", "there", "code"),
    [
        # The same room id of the other rooms has the chosen values.
        (SILENCE, WANTED, "timeout"),
        (None, TABLE, "ok"),
    ],
    ids=["not taken", "taken"],
)
async def test_a_read_after_it_of_other_rooms_does_not_judge_the_write(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception | None,
    there: RoomTable,
    code: Any,
    other: MapRooms,
) -> None:
    takes(robot, None)
    robot.robot.errors["control"] = [error]
    asked = await held(robot, "control")
    show_map(robot, other.map, other)
    robot.robot.table = there
    await robot.poll(DOCKED, seconds=0)
    await robot.release()

    told = await asked

    # What is known now is told, of the map it belongs to.
    assert told == ControlResult(code, room_settings=answer(there, other))
    assert LINE.format(f"{code} (not read back)") in caplog.messages
    assert not [m for m in caplog.messages if "other room(s)" in m]


async def test_the_table_is_forgotten_before_the_write(robot: Setup) -> None:
    asked = await held(robot, "control")

    assert robot.robot.requests == [READ, WRITE]
    assert robot.manager.room_settings_answer().kept is None

    await robot.release()
    assert (await asked).code == "ok"


async def test_other_rooms_that_came_back_different_are_counted(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    # Room 3 lost a field, 25 is gone and 6 is new.
    takes(robot, lambda table: (entry(3), table[-1], entry(6)))

    assert (await send(robot)).code == "ok"

    line = "3 other room(s) read back not as sent"
    assert LINE.format(line) in caplog.messages


# Beside other controls


async def test_a_change_waits_for_the_one_before_it(
    robot: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(f"{PACKAGE}.manager.CONTROL_SPACING_SECONDS", 0)
    first = await held(robot, "control")
    second = asyncio.ensure_future(
        send(robot, chosen(fan=103) | {"settings_version": table_version(WANTED)})
    )
    await steps()
    assert robot.robot.requests == [READ, WRITE]

    await robot.release()

    assert (await first).code == "ok"
    assert (await second).code == "ok"
    assert robot.robot.requests == [READ, WRITE, READ] * 2


async def test_a_stop_after_the_send_is_a_timeout(robot: Setup) -> None:
    asked = await held(robot, "control")
    await robot.manager.async_stop()

    assert await asked == result("timeout")


async def test_a_refusal_before_the_read_tells_the_table_that_is_known(
    robot: Setup,
) -> None:
    await robot.manager.async_read_room_settings()
    await robot.poll(DOCKED | {"state": RoborockStateCode.paused})

    assert await send(robot) == result("refused", "robot_busy", TABLE)


# All of them deleted


RESET = "reset_room_settings"
RESET_DATA = {key: value for key, value in DATA.items() if key != "rooms"}
RESET_LINE = "Control reset_room_settings of " + SHORT + ": {}"


@pytest.fixture
async def vacuuming(robot: Setup) -> None:
    """The user left custom mode, as a reset needs."""
    await robot.poll(VACUUM)
    robot.robot.requests.clear()


async def reset(setup: Setup, **changes: object) -> ControlResult:
    return await send(setup, RESET_DATA | changes, RESET)


async def set_mode(setup: Setup, mode: str) -> ControlResult:
    return await send(setup, {"setting": "mode", "option": mode}, "set_setting")


def test_the_row_of_the_reset_sends_only_the_table() -> None:
    row = COMMANDS[RESET]
    assert row.sends == frozenset({"set_customize_clean_mode"})
    # Once: a second one that comes late would delete what was set meanwhile. And it
    # never waits for another control: the user would no longer be looking.
    assert (row.cleaning, row.once, row.waits, row.table) == (False, True, False, True)


@pytest.mark.usefixtures("vacuuming")
async def test_a_reset_reads_first_and_sends_a_table_of_none(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    told = await reset(robot)
    await robot.poll(DOCKED, seconds=3600)

    assert robot.robot.sent == [("set_customize_clean_mode", [])]
    assert robot.robot.sent_once == ["set_customize_clean_mode"]
    assert [one for one in robot.robot.requests if one in {READ, WRITE}] == [
        READ,
        WRITE,
        READ,
    ]
    assert robot.robot.table == ()
    assert told == result("ok", table=())
    lines = [m for m in caplog.messages if m.startswith(RESET_LINE.format(""))]
    assert lines == [
        RESET_LINE.format("a table of 0 room(s)"),
        RESET_LINE.format("sent (set_customize_clean_mode)"),
        RESET_LINE.format("ok (read back empty)"),
    ]


@pytest.mark.parametrize(
    "table",
    [TABLE[:2], (*TABLE, entry(6)), (entry(3), *TABLE[1:])],
    ids=["shorter", "longer", "a field changed"],
)
@pytest.mark.usefixtures("vacuuming")
async def test_a_reset_of_another_table_than_the_user_saw_sends_nothing(
    robot: Setup, caplog: pytest.LogCaptureFixture, table: RoomTable
) -> None:
    await robot.manager.async_read_room_settings()
    robot.robot.table = table

    assert await reset(robot) == result("refused", "settings_changed", table)

    assert robot.robot.sent == []
    line = "refused (settings_changed: another table)"
    assert RESET_LINE.format(line) in caplog.messages


@pytest.mark.usefixtures("vacuuming")
async def test_a_reset_of_none_is_done_already(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    robot.robot.table = ()

    # Whatever version the user saw: there is nothing left to delete.
    assert await reset(robot) == result("ok", table=())
    assert robot.robot.sent == []
    assert RESET_LINE.format("ok (already so, nothing sent)") in caplog.messages


@pytest.mark.usefixtures("vacuuming")
async def test_a_reset_without_the_read_before_it_sends_nothing(robot: Setup) -> None:
    robot.robot.errors[READ] = [RobotTimeout("timed out")]

    assert await reset(robot) == result("unavailable")
    assert robot.robot.sent == []


def test_a_reset_built_without_the_read_of_this_request_makes_nothing() -> None:
    context = ControlContext(
        FEATURES, SimpleNamespace(**DOCKED), map_flag=0, rooms=ROOMS
    )
    with pytest.raises(ControlRefused, match="settings_changed"):
        COMMANDS[RESET].build(context, RESET_DATA)


@pytest.mark.parametrize(
    ("error", "left", "code", "found"),
    [
        (None, (), "ok", "read back empty"),
        (SILENCE, (), "ok", "read back empty"),
        (REFUSAL, (), "ok", "read back empty"),
        (None, TABLE, "timeout", "read back with settings"),
        (SILENCE, TABLE, "timeout", "read back with settings"),
        # It could not go over MQTT, so nothing was sent.
        (ValueError("made up"), TABLE, "timeout", "read back with settings"),
        (REFUSAL, TABLE, "failed", "read back with settings"),
        # Not all of them: that is not what was asked either.
        (None, TABLE[:1], "timeout", "read back with settings"),
    ],
)
@pytest.mark.usefixtures("vacuuming")
async def test_only_an_empty_table_after_it_makes_a_reset_ok(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    error: Exception | None,
    left: RoomTable,
    code: str,
    found: str,
) -> None:
    robot.robot.errors["control"] = [error]
    takes(robot, lambda _table: left)

    assert await reset(robot) == result(code, table=left)

    # Once, and never again by itself.
    await robot.poll(DOCKED, seconds=3600)
    assert robot.robot.requests.count(WRITE) == 1
    assert RESET_LINE.format(f"{code} ({found})") in caplog.messages


@pytest.mark.parametrize(
    ("error", "code"),
    [(None, "timeout"), (SILENCE, "timeout"), (REFUSAL, "failed")],
)
@pytest.mark.usefixtures("vacuuming")
async def test_a_reset_that_was_not_read_back_is_never_ok(
    robot: Setup, caplog: pytest.LogCaptureFixture, error: Exception | None, code: str
) -> None:
    robot.robot.errors["control"] = [error]
    robot.robot.errors[READ] = [None, RobotTimeout("timed out")]

    assert await reset(robot) == result(code)
    assert RESET_LINE.format(f"{code} (not read back)") in caplog.messages

    # What it left is not known: the next read of a client asks the robot at once.
    robot.robot.errors[READ] = []
    told = await robot.manager.async_read_room_settings()
    assert told.code == "ok"
    assert robot.robot.requests.count(READ) == 3


@pytest.mark.usefixtures("vacuuming")
async def test_an_empty_table_of_another_map_does_not_make_a_reset_ok(
    robot: Setup,
) -> None:
    other = dataclasses.replace(ROOMS, map=1)
    asked = await held(robot, "control", RESET_DATA, RESET)
    show_map(robot, other.map, other)
    await robot.poll(DOCKED, seconds=0)
    await robot.release()

    assert await asked == ControlResult("timeout", room_settings=answer((), other))


@pytest.mark.parametrize(
    "values",
    [
        {"state": RoborockStateCode.cleaning},
        {"state": RoborockStateCode.paused},
        {"in_cleaning": RoborockInCleaning.segment_clean_not_complete},
    ],
    ids=["cleaning", "paused", "an open clean"],
)
@pytest.mark.usefixtures("vacuuming")
async def test_a_clean_holds_back_a_reset(robot: Setup, values: dict[str, Any]) -> None:
    await robot.poll(DOCKED | values)
    robot.robot.requests.clear()

    assert await reset(robot) == result("refused", "robot_busy")
    assert READ not in robot.robot.requests
    assert robot.robot.sent == []


@pytest.mark.usefixtures("vacuuming")
async def test_a_start_being_watched_holds_back_a_reset(robot: Setup) -> None:
    robot.manager.note_start()

    assert await reset(robot) == result("refused", "robot_busy")
    assert robot.robot.requests == []


@pytest.mark.usefixtures("vacuuming")
async def test_a_clean_that_starts_during_the_read_holds_back_a_reset(
    robot: Setup,
) -> None:
    asked = await held(robot, READ, RESET_DATA, RESET)
    await robot.poll(DOCKED | {"state": RoborockStateCode.segment_cleaning})
    await robot.release()

    assert await asked == result("refused", "robot_busy", TABLE)
    assert robot.robot.sent == []


@pytest.mark.parametrize(
    "changes",
    [{"map": 1}, {"map_rooms_version": "fedcba9876543210"}],
    ids=["another map", "another version"],
)
@pytest.mark.usefixtures("vacuuming")
async def test_a_reset_of_other_rooms_sends_nothing(
    robot: Setup, changes: dict[str, object]
) -> None:
    assert await reset(robot, **changes) == result("refused", "map_changed")
    assert robot.robot.requests == []


@pytest.mark.usefixtures("vacuuming")
async def test_a_robot_without_settings_of_rooms_has_no_reset(robot: Setup) -> None:
    robot.robot.control_features = dataclasses.replace(
        FEATURES,
        clean_modes=dataclasses.replace(
            FEATURES.clean_modes, is_custom_mode_supported=False
        ),
    )

    assert await reset(robot) == result("refused", "not_offered")
    assert robot.robot.requests == []


async def test_another_control_makes_a_reset_busy_at_once(robot: Setup) -> None:
    first = await held(robot, "control")

    assert await reset(robot) == ControlResult("busy")

    await robot.release()
    assert (await first).code == "ok"
    assert len(robot.robot.sent) == 1


@pytest.mark.usefixtures("vacuuming")
async def test_a_stop_after_the_send_of_a_reset_is_a_timeout(robot: Setup) -> None:
    asked = await held(robot, "control", RESET_DATA, RESET)
    await robot.manager.async_stop()

    assert await asked == result("timeout")


# A reset and the mode


async def test_in_customize_nothing_is_reset(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    await robot.poll(CUSTOM)
    robot.robot.requests.clear()

    assert await reset(robot) == result("refused", "not_offered")

    assert robot.robot.requests == []
    line = "refused (not_offered: in custom mode)"
    assert RESET_LINE.format(line) in caplog.messages


@pytest.fixture
def no_spacing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(f"{PACKAGE}.manager.CONTROL_SPACING_SECONDS", 0)


@pytest.mark.usefixtures("no_spacing")
async def test_a_reset_goes_right_after_our_own_change_of_the_mode(
    robot: Setup,
) -> None:
    """Core's status shows Customize until its next poll, about 30 s."""
    await robot.poll(CUSTOM)
    assert await set_mode(robot, "vacuum") == ControlResult("ok")
    assert robot.core.properties_api.status.fan_power == 106

    assert await reset(robot) == result("ok", table=())
    assert robot.robot.sent[-1] == ("set_customize_clean_mode", [])


@pytest.mark.usefixtures("no_spacing")
@pytest.mark.parametrize("shown", [CUSTOM, VACUUM], ids=["custom", "vacuum"])
async def test_an_unsure_mode_holds_back_a_reset(
    robot: Setup, shown: dict[str, Any]
) -> None:
    """The robot did not say whether it left Customize, whatever core shows."""
    await robot.poll(shown)
    if shown is VACUUM:
        assert await set_mode(robot, "custom") == ControlResult("ok")
    robot.robot.errors["control"] = [SILENCE]
    assert await set_mode(robot, "vacuum") == ControlResult("timeout")
    sent = list(robot.robot.sent)

    assert await reset(robot) == result("refused", "not_offered")
    assert robot.robot.sent == sent


# The mode the robot is in: its table is the user's in custom mode only

SMART = DOCKED | {"fan_power": 110, "water_box_mode": 209, "mop_mode": 306}
# The suction or the water of SmartPlan is enough, also beside one of custom mode.
MIXED = [CUSTOM | {"water_box_mode": 209}, CUSTOM | {"fan_power": 110}]
IN_SMART_PLAN = [SMART, *MIXED]
SMART_IDS = ["all", "water", "suction"]


@pytest.mark.parametrize(
    ("shown", "detail"),
    [
        (VACUUM, "not surely in custom mode"),
        *((shown, "maybe in SmartPlan") for shown in MIXED),
        (SMART, "not surely in custom mode"),
    ],
    ids=["vacuum", *SMART_IDS[1:], "all"],
)
async def test_outside_customize_no_settings_are_written(
    robot: Setup,
    caplog: pytest.LogCaptureFixture,
    shown: dict[str, Any],
    detail: str,
) -> None:
    await robot.poll(shown)
    robot.robot.requests.clear()

    told = await send(robot)

    assert (told.code, told.reason) == ("refused", "not_custom")
    assert robot.robot.requests == []
    assert LINE.format(f"refused (not_custom: {detail})") in caplog.messages


async def test_an_old_route_of_smart_plan_does_not_count(robot: Setup) -> None:
    """The robot pushes the suction and the water, not the route: it left SmartPlan."""
    await robot.poll(CUSTOM | {"mop_mode": 306})

    assert (await send(robot)).code == "ok"
    assert robot.robot.sent[-1][0] == "set_customize_clean_mode"


@pytest.mark.usefixtures("no_spacing")
@pytest.mark.parametrize("held_before", [False, True], ids=["core's", "ours"])
async def test_a_smart_plan_without_an_answer_counts(
    robot: Setup, caplog: pytest.LogCaptureFixture, held_before: bool
) -> None:
    """The robot may have taken it, though core still shows Customize."""
    manager = robot.manager
    if held_before:
        await robot.poll(VACUUM)
        assert await set_mode(robot, "custom") == ControlResult("ok")
    assert (await manager.async_read_room_settings()).code == "ok"
    robot.robot.errors["control"] = [SILENCE]
    assert await set_mode(robot, "smart_mode") == ControlResult("timeout")
    robot.robot.requests.clear()
    sent = list(robot.robot.sent)

    # The kept table is gone at once, not only withheld.
    line = f"Room settings of {SHORT} forgotten: the robot may be in SmartPlan"
    assert line in caplog.messages
    assert await manager.async_read_room_settings() == RoomSettingsAnswer("unavailable")
    assert manager.room_advice(robot.robot.features()) is None
    told = await send(robot)
    assert (told.code, told.reason, told.room_settings) == (
        "refused",
        "not_custom",
        None,
    )
    assert robot.robot.requests == []
    assert robot.robot.sent == sent

    # Core's first update may be older than the command, the second is not.
    await robot.poll(CUSTOM if not held_before else VACUUM, seconds=0)
    assert manager.may_be_in_smart_plan()
    await robot.poll(CUSTOM, seconds=0)
    await robot.poll(CUSTOM, seconds=0)
    assert not manager.may_be_in_smart_plan()
    assert (await manager.async_read_room_settings()).code == "ok"
    assert (await send(robot)).code == "ok"


@pytest.mark.usefixtures("no_spacing")
async def test_a_later_mode_that_went_through_ends_an_unsure_smart_plan(
    robot: Setup,
) -> None:
    robot.robot.errors["control"] = [SILENCE]
    assert await set_mode(robot, "smart_mode") == ControlResult("timeout")
    # As long as a real silence lasts: the robot is read again before the next mode.
    robot.clock.now += SEQUENCE_FRESH_SECONDS
    assert await set_mode(robot, "custom") == ControlResult("ok")

    assert (await send(robot)).code == "ok"


@pytest.mark.usefixtures("no_spacing")
async def test_a_later_control_gives_an_unsure_smart_plan_another_turn(
    robot: Setup,
) -> None:
    """Core's next update after it may not have read the mode yet."""
    await robot.poll(VACUUM)
    robot.robot.errors["control"] = [SILENCE]
    assert await set_mode(robot, "smart_mode") == ControlResult("timeout")
    await robot.poll(VACUUM, seconds=0)
    passes = {"setting": "passes", "option": "2"}
    assert await send(robot, passes, "set_setting") == ControlResult("ok")

    await robot.poll(VACUUM, seconds=0)
    assert robot.manager.may_be_in_smart_plan()
    await robot.poll(VACUUM, seconds=0)
    assert not robot.manager.may_be_in_smart_plan()


@pytest.mark.usefixtures("no_spacing")
async def test_a_smart_plan_of_two_commands_counts_when_one_was_silent(
    robot: Setup,
) -> None:
    """A model that takes the suction and the water apart."""
    robot.robot.control_features = dataclasses.replace(
        FEATURES,
        clean_modes=dataclasses.replace(
            FEATURES.clean_modes,
            is_set_clean_motor_mode_supported=False,
            is_shake_mop_set_supported=False,
        ),
    )
    robot.robot.errors["control"] = [SILENCE]
    assert (await set_mode(robot, "smart_mode")).code == "timeout"
    assert robot.robot.sent[-1][0] == "set_custom_mode"

    assert robot.manager.may_be_in_smart_plan()
    assert (await send(robot)).reason == "not_custom"


@pytest.mark.usefixtures("no_spacing")
async def test_a_smart_plan_of_ours_makes_the_table_forgotten(robot: Setup) -> None:
    """There and back before any update of core's: the next read asks the robot."""
    manager = robot.manager
    assert (await manager.async_read_room_settings()).code == "ok"
    assert await set_mode(robot, "smart_mode") == ControlResult("ok")
    assert await set_mode(robot, "custom") == ControlResult("ok")
    robot.robot.table = TABLE[:2]
    robot.robot.requests.clear()

    assert await manager.async_read_room_settings() == answer(TABLE[:2])
    assert robot.robot.requests == [READ]


@pytest.mark.usefixtures("no_spacing", "vacuuming")
async def test_customize_that_we_set_counts_before_core_shows_it(robot: Setup) -> None:
    assert await set_mode(robot, "custom") == ControlResult("ok")
    assert robot.core.properties_api.status.fan_power == 102

    assert (await send(robot)).code == "ok"
    assert robot.robot.sent[-1][0] == "set_customize_clean_mode"


@pytest.mark.usefixtures("no_spacing")
@pytest.mark.parametrize("shown", [CUSTOM, VACUUM], ids=["custom", "vacuum"])
async def test_an_unsure_customize_holds_back_the_settings(
    robot: Setup, shown: dict[str, Any]
) -> None:
    """The robot did not say whether it is in Customize, whatever core shows."""
    await robot.poll(shown)
    if shown is CUSTOM:
        assert await set_mode(robot, "vacuum") == ControlResult("ok")
    robot.robot.errors["control"] = [SILENCE]
    assert await set_mode(robot, "custom") == ControlResult("timeout")
    sent = list(robot.robot.sent)

    told = await send(robot)

    assert (told.code, told.reason) == ("refused", "not_custom")
    assert robot.robot.sent == sent


async def test_customize_left_during_the_read_writes_nothing(robot: Setup) -> None:
    asked = await held(robot, READ)
    await robot.poll(VACUUM, seconds=0)
    await robot.release()

    assert await asked == result("refused", "not_custom", TABLE)
    assert robot.robot.sent == []


@pytest.mark.parametrize(
    ("action", "data", "before"),
    [("set_room_settings", DATA, CUSTOM), (RESET, RESET_DATA, VACUUM)],
    ids=["set", "reset"],
)
async def test_smart_plan_that_comes_during_the_read_writes_nothing(
    robot: Setup, action: str, data: dict[str, object], before: dict[str, Any]
) -> None:
    await robot.poll(before)
    asked = await held(robot, READ, data, action)
    await robot.poll(SMART, seconds=0)
    await robot.release()

    # The table that came may be SmartPlan's: neither used nor told.
    assert await asked == result("unavailable")
    assert robot.robot.sent == []


@pytest.mark.parametrize("shown", IN_SMART_PLAN, ids=SMART_IDS)
async def test_in_smart_plan_nothing_is_reset(
    robot: Setup, shown: dict[str, Any]
) -> None:
    await robot.poll(shown)
    robot.robot.requests.clear()

    assert await reset(robot) == result("refused", "not_offered")
    assert robot.robot.requests == []


@pytest.mark.usefixtures("no_spacing", "vacuuming")
async def test_a_smart_plan_that_may_have_been_left_holds_back_a_reset(
    robot: Setup, caplog: pytest.LogCaptureFixture
) -> None:
    assert await set_mode(robot, "smart_mode") == ControlResult("ok")
    robot.robot.errors["control"] = [SILENCE]
    assert await set_mode(robot, "vacuum") == ControlResult("timeout")
    sent = list(robot.robot.sent)

    assert await reset(robot) == result("refused", "not_offered")

    assert robot.robot.sent == sent
    line = "refused (not_offered: maybe in SmartPlan)"
    assert RESET_LINE.format(line) in caplog.messages


async def test_a_table_read_back_in_smart_plan_is_not_told(robot: Setup) -> None:
    """The robot answered the write; the read after it may be SmartPlan's table."""
    asked = await held(robot, "control")
    await robot.poll(SMART, seconds=0)
    await robot.release()

    assert await asked == result("ok")
    assert robot.robot.requests == [READ, WRITE]
