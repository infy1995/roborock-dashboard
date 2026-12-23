"""The settings of the dock as the Roborock app offers them, Saros 10R first.

The tables are the app's (compared with the app plugin). Made-up values of the
robots; nothing here is real data.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest

from custom_components.roborock_dashboard.parsing import device_settings
from custom_components.roborock_dashboard.parsing.device_settings import (
    DEVICE_SETTINGS,
    OTHER_DRY_TIMES_MODELS,
    READ_FIELDS,
    ROOM_WASH_MODELS,
    DeviceFacts,
    DeviceSetting,
    DeviceValues,
    DryerSetting,
    build_dryer,
    get_device_settings,
    groups_reading,
    parse_cleaning_fluid,
    parse_dryer,
    parse_water_temperature,
    robot_settings,
    setting_groups,
    with_answers,
)

SETTINGS = {setting.key: setting for setting in DEVICE_SETTINGS}
ALL_KEYS = [
    "smart_wash",
    "wash_towel_mode",
    "wash_water_temperature",
    "cleaning_fluid",
    "dust_collection_switch",
    "dust_collection_mode",
    "dry_status",
    "dry_time",
]

# A dock that washes, empties and dries, with everything of a Saros 10R.
SAROS_10R = DeviceFacts(
    model="roborock.vacuum.a144",
    dock_type=16,
    is_washable=True,
    is_collectable=True,
    is_dryable=True,
    is_simple_wash_mode_supported=False,
    is_high_tmp_water_supported=False,
    is_steam_wash_supported=False,
    is_clean_fluid_auto_delivery_supported=True,
    is_hot_wash_towel_supported=True,
    is_auto_collection_2_supported=True,
    is_dry_interval_timer_supported=True,
    is_clean_fluid_delivery_supported=True,
    is_dust_collection_setting_supported=True,
    is_collect_dust_mode_supported=True,
    is_supported_drying=True,
    wash_towel_modes=(0, 1, 2, 10),
    has_cleaning_fluid=True,
    saves_map=True,
)
DRYER = DryerSetting(status=1, dry_time=10800, cron="33 13 * * *")
VALUES = DeviceValues(
    smart_wash=1,
    wash_interval=1200,
    wash_mode=10,
    dust_switch=2,
    dust_mode=4,
    water_temperature=2,
    cleaning_fluid=1,
    dryer=DRYER,
)
# The same robot on a dock that only empties the bin.
EMPTIES_ONLY = replace(
    SAROS_10R,
    dock_type=1,
    is_washable=False,
    is_dryable=False,
    is_clean_fluid_auto_delivery_supported=False,
    wash_towel_modes=(),
    has_cleaning_fluid=False,
)
NO_DOCK = replace(EMPTIES_ONLY, dock_type=0, is_collectable=False)
COMPLEX = "0 7,19 * * *"


def options(key: str, facts: DeviceFacts = SAROS_10R, **values: object) -> list[str]:
    changed = replace(VALUES, **values)  # type: ignore[arg-type]
    return list(SETTINGS[key].options(facts, changed))


def keys(settings: tuple[DeviceSetting, ...]) -> list[str]:
    return [setting.key for setting in settings]


def test_the_rows_are_in_the_card_s_order_with_their_reads() -> None:
    assert keys(DEVICE_SETTINGS) == ALL_KEYS
    assert {setting.group for setting in DEVICE_SETTINGS} == {"dock"}
    reads = {s.key: s.reads(SAROS_10R) for s in DEVICE_SETTINGS}
    assert {key: names for key, names in reads.items() if names} == {
        "wash_water_temperature": ("wash_water_temperature",),
        "cleaning_fluid": ("cleaning_fluid",),
        "dry_status": ("dryer",),
        "dry_time": ("dryer",),
    }
    # A change is read back with the row's own reads.
    assert {s.read_back for s in DEVICE_SETTINGS} == {None}


def test_the_groups_and_whose_reads_are_whose() -> None:
    assert setting_groups() == ("dock",)
    assert groups_reading(SAROS_10R, ["dryer"]) == ("dock",)
    assert groups_reading(SAROS_10R, []) == ()


def test_a_shared_read_names_only_the_groups_of_the_robot(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fluid = SETTINGS["cleaning_fluid"]
    second = replace(fluid, group="second", present=lambda facts: facts.is_dryable)  # type: ignore[arg-type]
    monkeypatch.setattr(device_settings, "DEVICE_SETTINGS", (fluid, second))

    assert groups_reading(SAROS_10R, ["cleaning_fluid"]) == ("dock", "second")
    without = replace(SAROS_10R, is_dryable=False)
    assert groups_reading(without, ["cleaning_fluid"]) == ("dock",)


def test_a_hidden_row_is_one_the_robot_has(monkeypatch: pytest.MonkeyPatch) -> None:
    hidden = replace(
        SETTINGS["cleaning_fluid"], shown=lambda _facts, values: values.wash_mode == 0
    )
    monkeypatch.setattr(device_settings, "DEVICE_SETTINGS", (hidden,))

    assert robot_settings(SAROS_10R) == (hidden,)
    assert robot_settings(NO_DOCK) == ()
    assert get_device_settings(SAROS_10R, VALUES) == ()
    assert get_device_settings(SAROS_10R, replace(VALUES, wash_mode=0)) == (hidden,)


@pytest.mark.parametrize(
    "params",
    [
        lambda code: {"status": code},
        lambda code: {"name": "a_name", "status": code},
        lambda code: [{"enable": code}],
    ],
    ids=["an object", "with a name", "a list"],
)
def test_a_setting_of_one_code_in_every_form_of_parameters(params: Any) -> None:
    setting = device_settings._code_setting(
        "dock",
        "a_key",
        "wash_mode",
        "set_something",
        params,
        present=lambda _facts: True,
        offered=lambda _facts: [0, 1, 2],
    )
    assert setting.commands == {"set_something"}

    commands = setting.build("2", None, SAROS_10R, VALUES)

    assert commands == (("set_something", params(2)),)
    assert setting.sent(VALUES, commands) == replace(VALUES, wash_mode=2)


def test_only_drying_goes_once_and_after_a_fresh_read() -> None:
    assert {s.key for s in DEVICE_SETTINGS if s.once} == {"dry_status", "dry_time"}
    assert {s.key for s in DEVICE_SETTINGS if s.fresh} == {"dry_status", "dry_time"}


@pytest.mark.parametrize(
    ("key", "offered", "value"),
    [
        ("smart_wash", ["room", "600", "900", "1200", "1500"], "room"),
        ("wash_towel_mode", ["10", "0", "1", "2"], "10"),
        ("wash_water_temperature", ["0", "1", "2"], "2"),
        ("cleaning_fluid", ["0", "1", "3"], "1"),
        ("dust_collection_switch", ["0", "1", "2"], "2"),
        ("dust_collection_mode", ["0", "1", "2", "4"], "4"),
        ("dry_status", ["0", "1", "2"], "1"),
        ("dry_time", ["7200", "10800", "14400"], "10800"),
    ],
)
def test_a_saros_10r_has_every_row(key: str, offered: list[str], value: str) -> None:
    assert SETTINGS[key].present(SAROS_10R)
    assert options(key) == offered
    assert SETTINGS[key].value(VALUES) == value


@pytest.mark.parametrize(
    ("facts", "expected"),
    [
        (SAROS_10R, ALL_KEYS),
        (EMPTIES_ONLY, ["dust_collection_switch", "dust_collection_mode"]),
        (NO_DOCK, []),
    ],
)
def test_the_rows_a_robot_has(facts: DeviceFacts, expected: list[str]) -> None:
    assert keys(get_device_settings(facts, VALUES)) == expected


def test_what_core_does_not_know_leaves_the_row_out_and_an_unread_one_stays() -> None:
    # Our own reads come row by row: such a row is there before its value is.
    assert keys(get_device_settings(SAROS_10R, DeviceValues())) == [
        "wash_water_temperature",
        "cleaning_fluid",
        "dry_status",
        "dry_time",
    ]


@pytest.mark.parametrize("key", ALL_KEYS)
def test_an_unknown_value_gives_no_choice(key: str) -> None:
    assert SETTINGS[key].value(DeviceValues()) is None
    assert SETTINGS[key].options(SAROS_10R, DeviceValues()) == ()


@pytest.mark.parametrize(
    ("key", "change", "present"),
    [
        ("wash_water_temperature", {"is_hot_wash_towel_supported": False}, False),
        ("wash_water_temperature", {"dock_type": 21}, False),
        ("wash_water_temperature", {"model": "roborock.vacuum.a170"}, False),
        ("wash_water_temperature", {"model": "roborock.vacuum.a169"}, False),
        (
            "wash_water_temperature",
            {"model": "roborock.vacuum.a170", "dock_type": 30},
            True,
        ),
        ("cleaning_fluid", {"has_cleaning_fluid": False}, False),
        ("cleaning_fluid", {"dock_type": 34}, False),
        ("cleaning_fluid", {"is_clean_fluid_delivery_supported": False}, True),
        ("cleaning_fluid", {"is_clean_fluid_auto_delivery_supported": False}, True),
        (
            "cleaning_fluid",
            {
                "is_clean_fluid_delivery_supported": False,
                "is_clean_fluid_auto_delivery_supported": False,
            },
            False,
        ),
        (
            "dust_collection_mode",
            {"is_dust_collection_setting_supported": False},
            False,
        ),
        ("dust_collection_mode", {"is_collect_dust_mode_supported": False}, False),
        (
            "dust_collection_switch",
            {"is_dust_collection_setting_supported": False},
            True,
        ),
        ("dry_status", {"is_dryable": False}, False),
        ("dry_time", {"is_dryable": False}, False),
        ("dry_status", {"is_dryable": False, "dock_type": 2}, True),
        ("dry_time", {"is_dryable": False, "dock_type": 3}, True),
        (
            "dry_status",
            {"is_dryable": False, "dock_type": 3, "is_supported_drying": False},
            False,
        ),
        ("dry_status", {"is_supported_drying": False}, True),
    ],
)
def test_when_a_row_is_there(
    key: str, change: dict[str, object], present: bool
) -> None:
    facts = replace(SAROS_10R, **change)  # type: ignore[arg-type]
    assert SETTINGS[key].present(facts) is present


@pytest.mark.parametrize(
    ("model", "saves_map", "rooms"),
    [
        ("roborock.vacuum.a144", False, True),
        ("roborock.vacuum.a1", False, False),
        ("roborock.vacuum.a1", True, True),
        (None, False, False),
        (None, True, True),
    ],
)
def test_after_each_room_needs_a_listed_model_or_a_saved_map(
    model: str | None, saves_map: bool, rooms: bool
) -> None:
    facts = replace(SAROS_10R, model=model, saves_map=saves_map)
    times = ["600", "900", "1200", "1500"]
    assert options("smart_wash", facts, smart_wash=0) == (
        ["room", *times] if rooms else times
    )
    # A stored "after each room" that is not offered gives no choice.
    assert bool(options("smart_wash", facts)) is rooms


@pytest.mark.parametrize(
    ("smart_wash", "interval", "value", "choice"),
    [
        (0, 600, "600", True),
        (0, 2400, "2400", False),  # 40 minutes, no value of the app's list
        (0, None, None, False),
        (1, None, "room", True),
        (2, 1200, "mode_2", False),
    ],
)
def test_the_value_of_when_to_wash(
    smart_wash: int, interval: int | None, value: str | None, choice: bool
) -> None:
    values = replace(VALUES, smart_wash=smart_wash, wash_interval=interval)
    assert SETTINGS["smart_wash"].value(values) == value
    assert bool(SETTINGS["smart_wash"].options(SAROS_10R, values)) is choice


def test_the_water_amounts_are_the_library_s_without_the_very_deep_one() -> None:
    older = replace(SAROS_10R, wash_towel_modes=(0, 1, 2, 8))
    assert options("wash_towel_mode", older, wash_mode=1) == ["0", "1", "2"]
    assert SETTINGS["wash_towel_mode"].value(replace(VALUES, wash_mode=8)) == "8"
    assert options("wash_towel_mode", older, wash_mode=8) == []
    simple = replace(SAROS_10R, is_simple_wash_mode_supported=True)
    assert options("wash_towel_mode", simple) == []


def test_the_water_temperatures_by_dock() -> None:
    high = replace(SAROS_10R, is_high_tmp_water_supported=True)
    assert options("wash_water_temperature", high) == ["0", "2"]
    steam = replace(SAROS_10R, is_steam_wash_supported=True)
    assert options("wash_water_temperature", steam) == []
    assert options("wash_water_temperature", water_temperature=4) == []


def test_the_values_that_need_a_feature_of_the_robot() -> None:
    plain = replace(
        SAROS_10R,
        is_clean_fluid_delivery_supported=False,
        is_auto_collection_2_supported=False,
        is_dry_interval_timer_supported=False,
    )
    assert options("cleaning_fluid", plain) == ["0", "1"]
    assert options("dust_collection_switch", plain, dust_switch=1) == ["0", "1"]
    assert options("dust_collection_switch", plain) == []  # 2 is stored
    assert options("dry_status", plain) == ["0", "1"]


@pytest.mark.parametrize(
    ("model", "choice"),
    [("a144", True), ("a97", True), ("a245", False), ("a1", False)],
)
def test_the_drying_times_by_model(model: str, choice: bool) -> None:
    facts = replace(SAROS_10R, model=f"roborock.vacuum.{model}")
    assert bool(options("dry_time", facts)) is choice
    assert SETTINGS["dry_time"].value(VALUES) == "10800"


def test_the_model_lists() -> None:
    assert {
        f"a{number}"
        for number in (
            *(144, 170, 279, 168, 226, 296, 294, 326, 328),
            *(159, 179, 187, 288, 298, 307, 185, 245, 97),
        )
    } == ROOM_WASH_MODELS
    assert {"a245", "a307", "a328", "a168"} == OTHER_DRY_TIMES_MODELS


@pytest.mark.parametrize(
    ("cron", "at"),
    [
        ("33 13 * * *", "13:33"),
        ("5 7 * * *", "07:05"),
        ("05 07 * * *", "07:05"),
        ("0 0 * * *", "00:00"),
        ("59 23 * * *", "23:59"),
        ("60 7 * * *", None),
        ("0 24 * * *", None),
        (COMPLEX, None),
        ("*/5 7 * * *", None),
        ("5 7 * * 1", None),
        ("5 7 * *", None),
        ("\u0665 7 * * *", None),  # a digit that is not ASCII
        ("5 7 * * *\n", None),
        ("", None),
        (None, None),
    ],
)
def test_the_time_of_a_schedule(cron: str | None, at: str | None) -> None:
    assert DryerSetting(status=2, dry_time=10800, cron=cron).at == at


@pytest.mark.parametrize(
    ("status", "cron", "offered"),
    [
        (2, "5 7 * * *", ["0", "1", "2"]),
        (2, COMPLEX, []),
        (2, "", []),
        (1, COMPLEX, ["0", "1"]),
        (0, COMPLEX, ["0", "1"]),
        (1, None, ["0", "1", "2"]),
        (1, "", ["0", "1", "2"]),  # nothing stored that could be lost
        (3, None, []),
    ],
)
def test_a_schedule_the_card_cannot_show_is_not_offered(
    status: int, cron: str | None, offered: list[str]
) -> None:
    dryer = DryerSetting(status=status, dry_time=10800, cron=cron)
    assert options("dry_status", dryer=dryer) == offered


@pytest.mark.parametrize(
    ("key", "option", "command", "params"),
    [
        *(
            (
                "smart_wash",
                option,
                "set_smart_wash_params",
                {"smart_wash": smart, "wash_interval": interval},
            )
            for option, smart, interval in (
                ("room", 1, 900),
                ("600", 0, 600),
                ("900", 0, 900),
                ("1200", 0, 1200),
                ("1500", 0, 1500),
            )
        ),
        *(
            (key, str(code), command, {name: code})
            for key, command, name, codes in (
                ("wash_towel_mode", "set_wash_towel_mode", "wash_mode", (10, 0, 1, 2)),
                (
                    "wash_water_temperature",
                    "set_wash_water_temperature",
                    "values",
                    (0, 1, 2),
                ),
                (
                    "cleaning_fluid",
                    "set_auto_delivery_cleaning_fluid",
                    "status",
                    (0, 1, 3),
                ),
                (
                    "dust_collection_switch",
                    "set_dust_collection_switch_status",
                    "status",
                    (0, 1, 2),
                ),
                (
                    "dust_collection_mode",
                    "set_dust_collection_mode",
                    "mode",
                    (0, 1, 2, 4),
                ),
            )
            for code in codes
        ),
        *(
            (
                "dry_status",
                str(code),
                "app_set_dryer_setting",
                {"on": {"dry_time": 10800}, "status": code, "cron": "33 13 * * *"},
            )
            for code in (0, 1, 2)
        ),
        *(
            (
                "dry_time",
                str(seconds),
                "app_set_dryer_setting",
                {"on": {"dry_time": seconds}, "status": 1, "cron": "33 13 * * *"},
            )
            for seconds in (7200, 10800, 14400)
        ),
    ],
)
def test_the_command_of_every_option(
    key: str, option: str, command: str, params: dict[str, object]
) -> None:
    setting = SETTINGS[key]
    values = replace(VALUES, wash_interval=900)
    commands = setting.build(option, None, SAROS_10R, values)
    assert commands == ((command, params),)
    assert setting.commands == {command}
    # What was sent is what the robot has then, and nothing else changed.
    after = setting.sent(values, commands)
    assert setting.value(after) == option
    others = [other for other in DEVICE_SETTINGS if other.key != key]
    assert [o.value(after) for o in others] == [o.value(values) for o in others]


def test_after_each_room_sends_the_interval_just_set_back() -> None:
    wash = SETTINGS["smart_wash"]
    commands = wash.build("600", None, SAROS_10R, VALUES)
    [(_, params)] = wash.build("room", None, SAROS_10R, wash.sent(VALUES, commands))
    assert params == {"smart_wash": 1, "wash_interval": 600}


def test_after_each_room_takes_20_minutes_only_without_an_interval() -> None:
    values = replace(VALUES, wash_interval=None)
    [(_, params)] = SETTINGS["smart_wash"].build("room", None, SAROS_10R, values)
    assert params == {"smart_wash": 1, "wash_interval": 1200}


def test_a_time_of_day_is_sent_as_the_robot_s_schedule() -> None:
    setting = SETTINGS["dry_status"]
    commands = setting.build("2", "07:05", SAROS_10R, VALUES)
    [(command, params)] = commands
    assert command == "app_set_dryer_setting"
    assert params == {"on": {"dry_time": 10800}, "status": 2, "cron": "5 7 * * *"}
    after = setting.sent(VALUES, commands)
    assert after.dryer == DryerSetting(status=2, dry_time=10800, cron="5 7 * * *")
    # The other choices have no time: one that came with them changes nothing.
    [(_, params)] = setting.build("1", "07:05", SAROS_10R, VALUES)
    assert isinstance(params, dict)
    assert params["cron"] == "33 13 * * *"


@pytest.mark.parametrize("key", ["dry_status", "dry_time"])
def test_drying_is_not_built_without_its_read(key: str) -> None:
    with pytest.raises(ValueError, match="not read"):
        SETTINGS[key].build("7200", None, SAROS_10R, DeviceValues())


@pytest.mark.parametrize("cron", [None, COMPLEX, "33 13 * * *", ""])
@pytest.mark.parametrize(
    ("change", "status", "dry_time"),
    [({"dry_time": 7200}, 1, 7200), ({"status": 0}, 0, 10800)],
)
def test_one_half_of_drying_changes_and_the_other_goes_back_as_read(
    cron: str | None, change: dict[str, int], status: int, dry_time: int
) -> None:
    read = DryerSetting(status=1, dry_time=10800, cron=cron)
    _, params = build_dryer(read, **change)  # type: ignore[arg-type]
    expected: dict[str, object] = {"on": {"dry_time": dry_time}, "status": status}
    if cron is not None:
        expected["cron"] = cron
    assert params == expected


def test_the_drying_time_changes_under_a_schedule_the_card_cannot_show() -> None:
    read = DryerSetting(status=2, dry_time=10800, cron=COMPLEX)
    _, params = build_dryer(read, dry_time=7200)
    assert params == {"on": {"dry_time": 7200}, "status": 2, "cron": COMPLEX}


def test_a_first_schedule_is_added() -> None:
    read = DryerSetting(status=0, dry_time=7200)
    _, params = build_dryer(read, status=2, at="23:00")
    assert params == {"on": {"dry_time": 7200}, "status": 2, "cron": "0 23 * * *"}


@pytest.mark.parametrize(
    ("cron", "at"),
    [
        (COMPLEX, "07:05"),  # it would be overwritten
        (COMPLEX, None),  # it would start, and the card cannot show it
        (None, None),
        ("", None),
    ],
)
def test_a_schedule_is_never_overwritten_or_started_unseen(
    cron: str | None, at: str | None
) -> None:
    read = DryerSetting(status=1, dry_time=10800, cron=cron)
    with pytest.raises(ValueError, match="schedule"):
        build_dryer(read, status=2, at=at)


@pytest.mark.parametrize("at", ["7:05", "24:00", "07:60", "07:05:00", "", "07:05\n"])
def test_a_time_that_is_none_is_not_sent(at: str) -> None:
    with pytest.raises(ValueError, match="time of day"):
        build_dryer(DRYER, status=2, at=at)


FULL = {
    "status": 1,
    "on": {"cliff_on": 1, "dry_time": 10800},
    "off": {"cliff_on": 2},
    "cron": "33 13 * * *",
}


@pytest.mark.parametrize("response", [FULL, [FULL]])
def test_the_drying_answer(response: object) -> None:
    assert parse_dryer(response) == DRYER


@pytest.mark.parametrize("cron", [{}, {"cron": None}])
def test_a_drying_answer_without_a_schedule(cron: dict[str, object]) -> None:
    answer = {"status": 0, "on": {"dry_time": 7200}, **cron}
    assert parse_dryer(answer) == DryerSetting(status=0, dry_time=7200, cron=None)


@pytest.mark.parametrize(
    "response",
    [
        None,
        "secret",
        [],
        {},
        [FULL, FULL],
        ["secret"],
        {"status": 1},
        {"on": {"dry_time": 10800}},
        {"status": 1, "on": None},
        {"status": 1, "on": {}},
        {"status": 1, "on": ["secret"]},
        *(FULL | {"status": status} for status in (3, -1, True, "1", None)),
        *(FULL | {"on": {"dry_time": time}} for time in (0, -1, True, "7200", 1.5)),
        {"status": 2, "on": {"dry_time": 10800}},
        FULL | {"status": 2, "cron": None},
        # Not a text: it could not be sent back as it was read.
        FULL | {"cron": 7},
        FULL | {"cron": ["secret"]},
    ],
)
def test_an_incomplete_drying_answer_is_refused(response: object) -> None:
    with pytest.raises(ValueError, match=r"^no complete drying setting$"):
        parse_dryer(response)


@pytest.mark.parametrize("wrap", [False, True])
def test_the_answers_of_the_two_single_values(wrap: bool) -> None:
    water: object = {"wash_water_temperature": 2}
    fluid: object = {"status": 3}
    assert parse_water_temperature([water] if wrap else water) == 2
    assert parse_cleaning_fluid([fluid] if wrap else fluid) == 3


@pytest.mark.parametrize(
    "value", [None, "secret", True, 1.0, [2]], ids=lambda value: type(value).__name__
)
def test_a_single_value_that_is_no_number_is_refused(value: object) -> None:
    with pytest.raises(ValueError, match=r"^no water temperature$"):
        parse_water_temperature({"wash_water_temperature": value})
    with pytest.raises(ValueError, match=r"^no cleaning fluid setting$"):
        parse_cleaning_fluid({"status": value})


@pytest.mark.parametrize("response", [None, "secret", [], {}, [{}, {}], 2, ["x"]])
def test_an_answer_without_the_single_value_is_refused(response: object) -> None:
    with pytest.raises(ValueError, match=r"^no water temperature$"):
        parse_water_temperature(response)
    with pytest.raises(ValueError, match=r"^no cleaning fluid setting$"):
        parse_cleaning_fluid(response)


def test_each_answer_goes_to_its_own_value() -> None:
    assert set(READ_FIELDS) == {n for s in DEVICE_SETTINGS for n in s.reads(SAROS_10R)}
    core = DeviceValues(wash_mode=10, water_temperature=0)
    assert with_answers(core, {}) == core
    assert with_answers(
        core, {"wash_water_temperature": 2, "cleaning_fluid": 1, "dryer": DRYER}
    ) == DeviceValues(wash_mode=10, water_temperature=2, cleaning_fluid=1, dryer=DRYER)


def test_only_when_to_dry_has_a_time() -> None:
    # The stored one, also while another value is chosen (the status is 1).
    assert {key: setting.time(VALUES) for key, setting in SETTINGS.items()} == {
        **dict.fromkeys(ALL_KEYS),
        "dry_status": "13:33",
    }
    assert SETTINGS["dry_status"].time(DeviceValues()) is None
    other = replace(VALUES, dryer=replace(DRYER, cron=COMPLEX))
    assert SETTINGS["dry_status"].time(other) is None
