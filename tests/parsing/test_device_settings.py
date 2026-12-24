"""The settings of the vacuum and its dock as the Roborock app offers them.

Saros 10R first. The tables are the app's (compared with the app plugin). Made-up
values of the robots; nothing here is real data.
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
    DndSetting,
    DryerSetting,
    RobotStatus,
    blocked,
    build_dnd_actions,
    build_dryer,
    dnd_keys,
    get_device_settings,
    groups_reading,
    other_option,
    parse_button_light,
    parse_carpet_boost,
    parse_carpet_clean_mode,
    parse_cleaning_fluid,
    parse_dnd,
    parse_dryer,
    parse_offline_map,
    parse_robot_location,
    parse_robot_status,
    parse_setting_status,
    parse_switch_status,
    parse_voice_assistant,
    parse_water_temperature,
    period_params,
    period_text,
    robot_settings,
    setting_groups,
    vacuum_only_code,
    volume_steps,
    with_answers,
)

CARPET_KEYS = [
    "carpet_mode",
    "carpet_first",
    "carpet_boost",
    "carpet_deep_clean",
    "carpet_side_brush",
    "carpet_wires",
]
FLOOR_KEYS = [
    "clean_direction",
    "remove_mop",
    "side_brush_reach",
    "mop_reach",
    "gap_clean",
    "mop_again",
    "heavy_dirt",
    "pet_things",
    "collision",
]
ROBOT_KEYS = [
    "volume",
    "voice_assistant",
    "assistant_light",
    "child_lock",
    "button_light",
    "status_light",
    "off_peak",
    "offline_map",
]
# Do not disturb and what it suppresses.
DND_KEYS = ["dnd", "dnd_vol", "dnd_led", "dnd_dust", "dnd_dry", "dnd_resume"]
SETTINGS = {setting.key: setting for setting in DEVICE_SETTINGS}
# Of the dock.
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
CAMERA_KEYS = [
    "obstacle_recognition",
    "pet_care",
    "fill_light",
    "obstacle_photos",
    "pet_photos",
]

# A dock that washes, empties and dries, with everything of a Saros 10R. What the
# robot does on carpets and floors, and its own settings but the volume, are left out
# here: `CARPETS`, `FLOORS`, `ROBOT` and `DND` have them.
SAROS_10R = DeviceFacts(
    model="roborock.vacuum.a144",
    dock_type=16,
    is_dock_known=True,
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
    is_carpet_supported=False,
    is_carpet_custom_clean_supported=False,
    is_setting_carpet_first_supported=False,
    is_no_need_carpet_press_set_supported=False,
    is_carpet_deep_clean_supported=False,
    is_side_brush_lift_carpet_supported=False,
    is_carpet_shape_type_supported=False,
    is_detect_wire_carpet_supported=False,
    is_clean_direct_status_supported=False,
    is_auto_tear_down_mop_supported=False,
    is_right_brush_stretch_supported=False,
    is_corner_mop_stretch_supported=False,
    is_gap_deep_clean_supported=False,
    is_dirty_replenish_clean_supported=False,
    is_dirty_object_detect_supported=False,
    is_pet_supplies_deep_clean_supported=False,
    is_avoid_collision_mode_supported=False,
    is_two_gears_no_collision_supported=False,
    is_voice_control_supported=False,
    is_voice_control_led_supported=False,
    is_set_child_supported=False,
    is_led_status_switch_supported=False,
    is_flow_led_setting_supported=False,
    is_supported_valley_electricity=False,
    is_offline_map_supported=False,
    is_support_custom_dnd=False,
    has_dnd_list=True,
    is_ai_recognition_setting_supported=False,
    is_pet_snapshot_supported=False,
    product_features=frozenset(),
    may_take_photos=True,
)
# The same robot in Europe with its settings of the carpets.
CARPETS = replace(
    SAROS_10R,
    is_carpet_supported=True,
    is_carpet_custom_clean_supported=True,
    is_setting_carpet_first_supported=True,
    is_no_need_carpet_press_set_supported=True,
    is_carpet_deep_clean_supported=True,
    is_side_brush_lift_carpet_supported=True,
    is_detect_wire_carpet_supported=True,
    location="de",
)
CARPET_VALUES = DeviceValues(
    carpet_clean_mode=3,
    switch_status=19,
    carpet_boost=1,
    carpet_deep_clean=0,
    carpet_side_brush=1,
    carpet_wires=0,
)
# And with those of the floors too: it recognizes obstacles.
FLOORS = replace(
    CARPETS,
    is_clean_direct_status_supported=True,
    is_auto_tear_down_mop_supported=True,
    is_right_brush_stretch_supported=True,
    is_corner_mop_stretch_supported=True,
    is_gap_deep_clean_supported=True,
    is_dirty_replenish_clean_supported=True,
    is_dirty_object_detect_supported=True,
    is_pet_supplies_deep_clean_supported=True,
    is_avoid_collision_mode_supported=True,
    recognizes_obstacles=True,
)
FLOOR_VALUES = replace(
    CARPET_VALUES,
    clean_direction=2,
    remove_mop=1,
    side_brush_reach=1,
    mop_reach=0,
    gap_clean=0,
    heavy_dirt=1,
    pet_things=0,
    collision=1,
)
# The same robot with every setting of its own, also the one a Saros 10R lacks.
ROBOT = replace(
    SAROS_10R,
    is_voice_control_supported=True,
    is_voice_control_led_supported=True,
    is_set_child_supported=True,
    is_led_status_switch_supported=True,
    is_flow_led_setting_supported=True,
    is_supported_valley_electricity=True,
    is_offline_map_supported=True,
)
# And with do not disturb.
DND = replace(ROBOT, is_support_custom_dnd=True, has_dnd_list=False)
# And with every option of its camera, all of them on.
CAMERA = replace(
    SAROS_10R,
    is_ai_recognition_setting_supported=True,
    is_pet_snapshot_supported=True,
    product_features=frozenset({"airecognition_pet", "camera_rgb", "realtimevideo"}),
    camera=28071,
    recognizes_obstacles=True,
)
ROBOT_VALUES = DeviceValues(
    volume=50,
    voice_assistant=1,
    assistant_light=0,
    child_lock=1,
    button_light=0,
    status_light=1,
    off_peak=0,
    offline_map=1,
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
    assert keys(DEVICE_SETTINGS) == [
        *ALL_KEYS,
        *CARPET_KEYS,
        *FLOOR_KEYS,
        *ROBOT_KEYS,
        *DND_KEYS,
        *CAMERA_KEYS,
    ]
    groups = {
        group: [s.key for s in DEVICE_SETTINGS if s.group == group]
        for group in setting_groups()
    }
    assert groups == {
        "dock": ALL_KEYS,
        "carpet": CARPET_KEYS,
        "floor": FLOOR_KEYS,
        "robot": ROBOT_KEYS + DND_KEYS,
        "camera": CAMERA_KEYS,
    }
    reads = {s.key: s.reads(FLOORS) for s in DEVICE_SETTINGS}
    assert {key: names for key, names in reads.items() if names} == {
        "wash_water_temperature": ("wash_water_temperature",),
        "cleaning_fluid": ("cleaning_fluid",),
        "dry_status": ("dryer",),
        "dry_time": ("dryer",),
        "carpet_mode": ("carpet_clean_mode", "switch_status"),
        "carpet_first": ("switch_status",),
        "carpet_boost": ("carpet_boost",),
        "carpet_deep_clean": ("carpet_deep_clean",),
        "carpet_side_brush": ("carpet_side_brush",),
        "carpet_wires": ("carpet_wires",),
        "clean_direction": ("clean_direction",),
        "remove_mop": ("remove_mop",),
        "side_brush_reach": ("side_brush_reach",),
        "mop_reach": ("mop_reach",),
        "gap_clean": ("gap_clean",),
        "mop_again": ("switch_status",),
        "heavy_dirt": ("heavy_dirt",),
        "pet_things": ("pet_things",),
        "voice_assistant": ("voice_assistant",),
        "assistant_light": ("assistant_light",),
        "button_light": ("button_light",),
        "offline_map": ("offline_map",),
        **dict.fromkeys(DND_KEYS, ("dnd",)),
    }
    # A change is read back with the row's own reads; another carpet mode may turn the
    # other options off.
    assert {s.key: s.read_back for s in DEVICE_SETTINGS if s.read_back} == {
        "carpet_mode": (
            "carpet_clean_mode",
            "switch_status",
            "carpet_side_brush",
            "carpet_wires",
        )
    }


# The rows of the dock that are there although nothing of the dock is known.
UNREAD_KEYS = ["wash_water_temperature", "cleaning_fluid", "dry_status", "dry_time"]


def test_the_groups_and_whose_reads_are_whose() -> None:
    assert setting_groups() == ("dock", "carpet", "floor", "robot", "camera")
    assert groups_reading(SAROS_10R, ["dryer"]) == ("dock",)
    assert groups_reading(SAROS_10R, []) == ()
    assert groups_reading(SAROS_10R, ["switch_status"]) == ()
    assert groups_reading(CARPETS, ["dryer", "switch_status"]) == ("dock", "carpet")
    assert groups_reading(FLOORS, ["switch_status"]) == ("carpet", "floor")
    assert groups_reading(ROBOT, ["offline_map", "dryer"]) == ("dock", "robot")
    # A robot that mops again and has no carpet settings reads it for the floors.
    only = replace(SAROS_10R, is_dirty_replenish_clean_supported=True)
    assert groups_reading(only, ["switch_status"]) == ("floor",)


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
        lambda code: [code],
    ],
    ids=["an object", "with a name", "a list", "alone in a list"],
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


def test_what_holds_each_row_back() -> None:
    held = {s.key: (s.idle_only, s.needs) for s in DEVICE_SETTINGS}
    assert {key: why for key, why in held.items() if why != (False, None)} == {
        **dict.fromkeys(CARPET_KEYS, (True, "map")),
        "gap_clean": (True, None),
        "mop_again": (True, None),
        "heavy_dirt": (True, None),
        "pet_things": (True, None),
        "collision": (False, "recognition"),
        **dict.fromkeys(
            (key for key in CAMERA_KEYS if key != "fill_light"), (True, None)
        ),
    }


@pytest.mark.parametrize(
    ("facts", "running", "map_row", "recognition_row", "collision_row", "dock_row"),
    [
        ({}, False, None, None, None, None),
        ({}, True, "task_running", "task_running", None, None),
        ({"saves_map": False}, False, "map_not_saved", None, None, None),
        ({"saves_map": False}, True, "map_not_saved", "task_running", None, None),
        (
            {"recognizes_obstacles": False},
            True,
            "task_running",
            "recognition_off",
            "recognition_off",
            None,
        ),
        # What the robot does not tell blocks nothing.
        (
            {"saves_map": None, "recognizes_obstacles": None},
            False,
            None,
            None,
            None,
            None,
        ),
    ],
)
def test_why_a_setting_is_blocked(  # noqa: PLR0913, PLR0917 - a row of the table
    facts: dict[str, Any],
    running: bool,
    map_row: str | None,
    recognition_row: str | None,
    collision_row: str | None,
    dock_row: str | None,
) -> None:
    known = replace(CARPETS, **{"recognizes_obstacles": True, **facts})
    carpets = SETTINGS["carpet_mode"]
    for setting, reason in (
        (carpets, map_row),
        (replace(carpets, needs="recognition"), recognition_row),
        (SETTINGS["collision"], collision_row),
        (SETTINGS["smart_wash"], dock_row),
    ):
        assert blocked(setting, known, option="1", task_running=running) == reason


def test_the_voice_assistant_is_only_turned_off() -> None:
    """Turning it on comes with a consent in the app, so 1 is never even built."""
    row = SETTINGS["voice_assistant"]
    for running in (False, True):
        for option, reason in (("0", None), ("1", "app_only"), (None, None)):
            assert blocked(row, ROBOT, option=option, task_running=running) == reason
    for value in (0, 1, None):
        values = replace(ROBOT_VALUES, voice_assistant=value)
        off = row.build("0", None, ROBOT, values)
        assert off == (("set_voice_service_switch", {"data": 0}),)
        for option in ("1", "01", "2", "-1", ""):
            with pytest.raises(ValueError, match=r"^only to be turned off$"):
                row.build(option, None, ROBOT, values)
    assert [s.key for s in DEVICE_SETTINGS if s.off_only] == ["voice_assistant"]
    sending = [
        s.key for s in DEVICE_SETTINGS if "set_voice_service_switch" in s.commands
    ]
    assert sending == ["voice_assistant"]
    # Its light goes both ways.
    light = SETTINGS["assistant_light"]
    assert blocked(light, ROBOT, option="1", task_running=False) is None


def test_the_other_option_is_a_switch_s() -> None:
    assert [other_option(v) for v in ("0", "1", "2", "", None)] == [
        "1",
        "0",
        *[None] * 3,
    ]


def test_what_carries_more_than_was_changed_goes_once_after_a_fresh_read() -> None:
    fresh = {
        "dry_status": DryerSetting,
        "dry_time": DryerSetting,
        **dict.fromkeys(DND_KEYS[1:], DndSetting),
    }
    assert {s.key: s.fresh for s in DEVICE_SETTINGS if s.fresh} == fresh
    # The camera word goes once too, with reads of its own before it.
    assert {s.key for s in DEVICE_SETTINGS if s.once} == {*fresh, *CAMERA_KEYS}


def test_which_time_is_a_period() -> None:
    timed = {s.key: s.period for s in DEVICE_SETTINGS if s.timed is not None}
    assert timed == {"dry_status": False, "off_peak": True, "dnd": True}
    assert not [s.key for s in DEVICE_SETTINGS if s.period and s.timed is None]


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
    assert SETTINGS[key].value(SAROS_10R, VALUES) == value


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
    assert SETTINGS[key].value(SAROS_10R, DeviceValues()) is None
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
    assert SETTINGS["smart_wash"].value(SAROS_10R, values) == value
    assert bool(SETTINGS["smart_wash"].options(SAROS_10R, values)) is choice


def test_the_water_amounts_are_the_library_s_without_the_very_deep_one() -> None:
    older = replace(SAROS_10R, wash_towel_modes=(0, 1, 2, 8))
    assert options("wash_towel_mode", older, wash_mode=1) == ["0", "1", "2"]
    very_deep = replace(VALUES, wash_mode=8)
    assert SETTINGS["wash_towel_mode"].value(SAROS_10R, very_deep) == "8"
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
    assert SETTINGS["dry_time"].value(SAROS_10R, VALUES) == "10800"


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
    assert setting.value(SAROS_10R, after) == option
    others = [other for other in DEVICE_SETTINGS if other.key != key]
    assert [o.value(SAROS_10R, after) for o in others] == [
        o.value(SAROS_10R, values) for o in others
    ]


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
    # The location is a fact, not a value.
    unread = replace(CARPETS, location=None)
    reads = {n for s in DEVICE_SETTINGS for n in s.reads(unread)}
    assert reads - set(READ_FIELDS) == {"robot_location"}
    assert set(READ_FIELDS) < reads
    core = DeviceValues(wash_mode=10, water_temperature=0)
    assert with_answers(core, {}) == core
    assert with_answers(
        core, {"wash_water_temperature": 2, "cleaning_fluid": 1, "dryer": DRYER}
    ) == DeviceValues(wash_mode=10, water_temperature=2, cleaning_fluid=1, dryer=DRYER)


def test_of_the_dock_only_when_to_dry_has_a_time() -> None:
    # The stored one, also while another value is chosen (the status is 1).
    assert {key: setting.time(VALUES) for key, setting in SETTINGS.items()} == {
        **dict.fromkeys(SETTINGS),
        "dry_status": "13:33",
    }
    assert SETTINGS["dry_status"].time(DeviceValues()) is None
    other = replace(VALUES, dryer=replace(DRYER, cron=COMPLEX))
    assert SETTINGS["dry_status"].time(other) is None


# The carpets


def carpet(key: str, facts: DeviceFacts = CARPETS, **values: object) -> list[str]:
    changed = replace(CARPET_VALUES, **values)  # type: ignore[arg-type]
    return list(SETTINGS[key].options(facts, changed))


def carpet_mode(facts: DeviceFacts = CARPETS, **values: object) -> str | None:
    changed = replace(CARPET_VALUES, **values)  # type: ignore[arg-type]
    return SETTINGS["carpet_mode"].value(facts, changed)


@pytest.mark.parametrize(
    ("key", "offered", "value"),
    [
        ("carpet_mode", ["vacuum", "mop", "cross", "avoid"], "vacuum"),
        ("carpet_first", ["0", "1"], "0"),
        ("carpet_boost", ["0", "1"], "1"),
        ("carpet_deep_clean", ["0", "1"], "0"),
        ("carpet_side_brush", ["0", "1"], "1"),
        ("carpet_wires", ["0", "1"], "0"),
    ],
)
def test_a_saros_10r_has_every_carpet_row(
    key: str, offered: list[str], value: str
) -> None:
    assert SETTINGS[key].present(CARPETS)
    assert carpet(key) == offered
    assert SETTINGS[key].value(CARPETS, CARPET_VALUES) == value
    assert SETTINGS[key].value(CARPETS, DeviceValues()) is None
    assert SETTINGS[key].options(CARPETS, DeviceValues()) == ()


@pytest.mark.parametrize(
    ("change", "gone"),
    [
        ({"is_carpet_supported": False}, CARPET_KEYS),
        ({"model": "roborock.vacuum.a37", "location": "us"}, CARPET_KEYS),
        ({"model": "roborock.vacuum.a38", "location": "us"}, CARPET_KEYS),
        ({"model": "roborock.vacuum.a38", "location": "de"}, []),
        # Shown until the location is known.
        ({"model": "roborock.vacuum.a38", "location": None}, []),
        ({"location": "us"}, []),
        ({"is_setting_carpet_first_supported": False}, ["carpet_first"]),
        ({"model": "roborock.vacuum.t4"}, ["carpet_boost"]),
        ({"model": "roborock.vacuum.s4"}, ["carpet_boost"]),
        ({"model": None}, []),
        # Without it the boost is shown without a choice.
        ({"is_no_need_carpet_press_set_supported": False}, []),
        ({"is_carpet_deep_clean_supported": False}, ["carpet_deep_clean"]),
        ({"is_side_brush_lift_carpet_supported": False}, ["carpet_side_brush"]),
        ({"is_carpet_shape_type_supported": True}, ["carpet_side_brush"]),
        ({"is_detect_wire_carpet_supported": False}, ["carpet_wires"]),
        ({"is_carpet_custom_clean_supported": False}, []),
    ],
)
def test_which_robot_has_which_carpet_row(
    change: dict[str, Any], gone: list[str]
) -> None:
    has = keys(robot_settings(replace(CARPETS, **change)))
    assert [key for key in CARPET_KEYS if key not in has] == gone


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        ({}, CARPET_KEYS),
        ({"carpet_clean_mode": 1}, CARPET_KEYS),
        ({"carpet_clean_mode": 2}, ["carpet_mode"]),
        ({"carpet_clean_mode": 0}, ["carpet_mode"]),
        ({"switch_status": 32}, ["carpet_mode"]),
        ({"carpet_clean_mode": None}, ["carpet_mode"]),
    ],
)
def test_the_other_carpet_rows_show_only_while_it_only_vacuums(
    values: dict[str, Any], expected: list[str]
) -> None:
    known = replace(CARPET_VALUES, **values)
    assert keys(get_device_settings(CARPETS, known)) == UNREAD_KEYS + expected
    # Read all the same, so that a change to `vacuum` shows them at once.
    assert keys(robot_settings(CARPETS)) == [*ALL_KEYS, *CARPET_KEYS, "volume"]


@pytest.mark.parametrize(
    ("mode", "switch", "custom", "value"),
    [
        (0, 0, True, "avoid"),
        (1, 0, True, "vacuum"),
        (2, 0, True, "mop"),
        (3, 0, True, "vacuum"),
        (7, 0, True, "mode_7"),
        (3, 32, True, "cross"),
        (0, 51, True, "cross"),
        # Without the feature the bit is not looked at.
        (3, 32, False, "vacuum"),
        (3, None, False, "vacuum"),
        (3, None, True, None),
        (None, 32, True, None),
        (None, 0, False, None),
    ],
)
def test_the_carpet_mode_comes_from_both_of_its_reads(
    mode: int | None, switch: int | None, custom: bool, value: str | None
) -> None:
    facts = replace(CARPETS, is_carpet_custom_clean_supported=custom)
    assert carpet_mode(facts, carpet_clean_mode=mode, switch_status=switch) == value


def test_the_carpet_mode_waits_for_the_location_and_asks_for_it_once() -> None:
    row = SETTINGS["carpet_mode"]
    unread = replace(CARPETS, location=None)
    assert row.reads(unread) == ("robot_location", "carpet_clean_mode", "switch_status")
    assert row.value(unread, CARPET_VALUES) is None
    assert carpet("carpet_mode", unread) == []
    assert keys(get_device_settings(unread, CARPET_VALUES))[-1] == "carpet_mode"
    assert "robot_location" not in row.reads(CARPETS)

    without = replace(unread, is_carpet_custom_clean_supported=False)
    assert row.reads(without) == ("robot_location", "carpet_clean_mode")


def test_what_the_carpet_mode_offers() -> None:
    plain = replace(CARPETS, is_carpet_custom_clean_supported=False)
    assert carpet("carpet_mode", plain) == ["vacuum", "mop", "avoid"]
    # A value the card cannot show is never replaced.
    assert carpet("carpet_mode", carpet_clean_mode=7) == []

    # The app has no way to vacuum only on this robot.
    without = replace(CARPETS, is_carpet_deep_clean_supported=False)
    for mode in (1, 3):
        assert carpet_mode(without, carpet_clean_mode=mode) == "vacuum"
        assert carpet("carpet_mode", without, carpet_clean_mode=mode) == []
    offered = carpet("carpet_mode", without, carpet_clean_mode=0)
    assert offered == ["mop", "cross", "avoid"]
    with pytest.raises(ValueError, match=r"^no code of this mode$"):
        SETTINGS["carpet_mode"].build("vacuum", None, without, CARPET_VALUES)


DE_ONE = "a14 a15 a23 a24 a29 a30 a76 a46 a47 a66 a62 a26 a27".split()
US_THREE = "a26 a27 a64 a65 a50 a51 a68 a69 a70 a74 a75".split()


@pytest.mark.parametrize(
    ("location", "models", "deep_clean", "code"),
    [
        ("de", DE_ONE, True, 1),
        ("de", DE_ONE, False, 1),
        # A Saros 10R among them.
        ("de", ["a144", "a64", "a75"], True, 3),
        ("de", ["a144", "a64", "a75"], False, None),
        ("us", US_THREE, True, 3),
        ("us", US_THREE, False, 3),
        ("us", ["a144", "a14"], True, 1),
        ("cn", ["a144", "a26", "a14"], True, 1),
        ("cn", ["a144", "a26", "a14"], False, 1),
        (None, ["a144", "a26", "a14"], True, None),
    ],
)
def test_vacuum_only_is_a_code_of_the_region_and_the_model(
    location: str | None, models: list[str], deep_clean: bool, code: int | None
) -> None:
    for model in models:
        facts = replace(
            CARPETS,
            model=f"roborock.vacuum.{model}",
            location=location,
            is_carpet_deep_clean_supported=deep_clean,
        )
        assert vacuum_only_code(facts) == code, model


MODE_COMMAND = "set_carpet_clean_mode"
CROSS_COMMAND = "app_set_cross_carpet_cleaning_status"


@pytest.mark.parametrize(
    ("key", "option", "commands"),
    [
        (
            "carpet_mode",
            "vacuum",
            ((MODE_COMMAND, {"carpet_clean_mode": 3}), (CROSS_COMMAND, {"status": 0})),
        ),
        (
            "carpet_mode",
            "mop",
            ((MODE_COMMAND, {"carpet_clean_mode": 2}), (CROSS_COMMAND, {"status": 0})),
        ),
        (
            "carpet_mode",
            "avoid",
            ((MODE_COMMAND, {"carpet_clean_mode": 0}), (CROSS_COMMAND, {"status": 0})),
        ),
        ("carpet_mode", "cross", ((CROSS_COMMAND, {"status": 1}),)),
        *(
            (key, str(code), ((command, params(code)),))
            for key, command, params in (
                (
                    "carpet_first",
                    "app_set_priority_carpet_cleaning_status",
                    lambda code: {"status": code},
                ),
                ("carpet_boost", "set_carpet_mode", lambda code: [{"enable": code}]),
                (
                    "carpet_deep_clean",
                    "app_set_carpet_deep_clean_status",
                    lambda code: {"status": code},
                ),
                (
                    "carpet_side_brush",
                    "app_set_robot_setting",
                    lambda code: {
                        "name": "disable_sidebrush_lift_status",
                        "status": code,
                    },
                ),
                (
                    "carpet_wires",
                    "app_set_robot_setting",
                    lambda code: {
                        "name": "nearbycarpet_detecting_wire_status",
                        "status": code,
                    },
                ),
            )
            for code in (0, 1)
        ),
    ],
)
def test_every_option_of_the_carpets_has_its_commands(
    key: str, option: str, commands: tuple[tuple[str, object], ...]
) -> None:
    row = SETTINGS[key]
    assert row.build(option, None, CARPETS, CARPET_VALUES) == commands
    assert {name for name, _ in commands} <= row.commands
    # Once taken, the row shows it.
    assert row.value(CARPETS, row.sent(CARPET_VALUES, commands)) == option


def test_the_carpet_mode_without_crossing_is_one_command() -> None:
    plain = replace(CARPETS, is_carpet_custom_clean_supported=False)
    row = SETTINGS["carpet_mode"]
    assert row.commands == {MODE_COMMAND, CROSS_COMMAND}
    for option, code in (("vacuum", 3), ("mop", 2), ("avoid", 0)):
        commands = row.build(option, None, plain, CARPET_VALUES)
        assert commands == ((MODE_COMMAND, {"carpet_clean_mode": code}),)


def test_avoid_and_back() -> None:
    row, values = SETTINGS["carpet_mode"], CARPET_VALUES
    for option in ("avoid", "vacuum", "cross", "mop", "cross", "vacuum"):
        assert option in row.options(CARPETS, values)
        values = row.sent(values, row.build(option, None, CARPETS, values))
        assert row.value(CARPETS, values) == option
    assert values == CARPET_VALUES


def test_the_boost_has_a_choice_only_where_it_can_be_set() -> None:
    facts = replace(CARPETS, is_no_need_carpet_press_set_supported=False)
    assert SETTINGS["carpet_boost"].value(facts, CARPET_VALUES) == "1"
    assert carpet("carpet_boost", facts) == []


def test_a_change_of_one_bit_keeps_the_others() -> None:
    first = SETTINGS["carpet_first"]

    on = first.sent(CARPET_VALUES, first.build("1", None, CARPETS, CARPET_VALUES))
    assert on == replace(CARPET_VALUES, switch_status=27)
    assert first.value(CARPETS, on) == "1"
    off = first.sent(on, first.build("0", None, CARPETS, on))
    assert off == CARPET_VALUES

    # A number that is not known stays so.
    commands = first.build("1", None, CARPETS, DeviceValues())
    assert first.sent(DeviceValues(), commands) == DeviceValues()


# The floors


def floor(key: str, facts: DeviceFacts = FLOORS, **values: object) -> list[str]:
    changed = replace(FLOOR_VALUES, **values)  # type: ignore[arg-type]
    return list(SETTINGS[key].options(facts, changed))


@pytest.mark.parametrize(
    ("key", "offered", "value"),
    [
        ("clean_direction", ["0", "1", "2"], "2"),
        ("remove_mop", ["0", "1"], "1"),
        ("side_brush_reach", ["0", "1"], "1"),
        ("mop_reach", ["0", "1"], "0"),
        ("gap_clean", ["0", "1"], "0"),
        ("mop_again", ["0", "1"], "1"),
        ("heavy_dirt", ["0", "1"], "1"),
        ("pet_things", ["0", "1"], "0"),
        ("collision", ["0", "1", "2"], "1"),
    ],
)
def test_a_saros_10r_has_every_floor_row(
    key: str, offered: list[str], value: str
) -> None:
    row = SETTINGS[key]
    assert row.present(FLOORS)
    assert floor(key) == offered
    assert row.value(FLOORS, FLOOR_VALUES) == value
    assert row.value(FLOORS, DeviceValues()) is None
    assert row.options(FLOORS, DeviceValues()) == ()


@pytest.mark.parametrize(
    ("flag", "gone"),
    [
        ("is_clean_direct_status_supported", "clean_direction"),
        ("is_auto_tear_down_mop_supported", "remove_mop"),
        ("is_right_brush_stretch_supported", "side_brush_reach"),
        ("is_corner_mop_stretch_supported", "mop_reach"),
        ("is_gap_deep_clean_supported", "gap_clean"),
        ("is_dirty_replenish_clean_supported", "mop_again"),
        ("is_dirty_object_detect_supported", "heavy_dirt"),
        ("is_pet_supplies_deep_clean_supported", "pet_things"),
        ("is_avoid_collision_mode_supported", "collision"),
    ],
)
def test_which_robot_has_which_floor_row(flag: str, gone: str) -> None:
    has = keys(robot_settings(replace(FLOORS, **{flag: False})))  # type: ignore[arg-type]
    assert [key for key in FLOOR_KEYS if key not in has] == [gone]
    # Without anything else it is there alone.
    alone = keys(robot_settings(replace(SAROS_10R, **{flag: True})))  # type: ignore[arg-type]
    assert [key for key in alone if key not in ALL_KEYS] == [gone, "volume"]


def test_every_floor_row_shows_whatever_the_carpets_are() -> None:
    values = replace(FLOOR_VALUES, carpet_clean_mode=0)
    shown = keys(get_device_settings(FLOORS, values))
    assert shown[-9:] == FLOOR_KEYS
    # Core has to know how it avoids collisions; the others come by our reads.
    unread = keys(get_device_settings(FLOORS, DeviceValues()))
    assert unread[-8:] == FLOOR_KEYS[:-1]


@pytest.mark.parametrize(
    ("key", "codes", "command", "extra"),
    [
        (
            "clean_direction",
            (0, 1, 2),
            "app_set_robot_setting",
            {"name": "clean_direction_status"},
        ),
        (
            "remove_mop",
            (0, 1),
            "app_set_robot_setting",
            {"name": "enable_remove_mop_status"},
        ),
        ("side_brush_reach", (0, 1), "set_right_brush_stretch_status", {}),
        ("mop_reach", (0, 1), "set_stretch_tag_status", {}),
        ("gap_clean", (0, 1), "set_gap_deep_clean_status", {}),
        ("mop_again", (0, 1), "app_set_dirty_replenish_clean_status", {}),
        ("heavy_dirt", (0, 1), "set_dirty_object_detect_status", {}),
        ("pet_things", (0, 1), "set_pet_supplies_deep_clean_status", {}),
        ("collision", (0, 1, 2), "set_collision_avoid_status", {}),
    ],
)
def test_every_option_of_the_floors_has_its_command(
    key: str, codes: tuple[int, ...], command: str, extra: dict[str, object]
) -> None:
    row = SETTINGS[key]
    assert row.commands == {command}
    assert floor(key) == [str(code) for code in codes]
    for code in codes:
        commands = row.build(str(code), None, FLOORS, FLOOR_VALUES)
        assert commands == ((command, {**extra, "status": code}),)
        assert row.value(FLOORS, row.sent(FLOOR_VALUES, commands)) == str(code)


def test_two_gears_of_collisions_have_no_zero() -> None:
    two = replace(FLOORS, is_two_gears_no_collision_supported=True)
    assert floor("collision", two) == ["1", "2"]
    assert floor("collision", two, collision=2) == ["1", "2"]
    # A stored 0 shows, and nothing the card cannot show is replaced.
    assert SETTINGS["collision"].value(two, replace(FLOOR_VALUES, collision=0)) == "0"
    assert floor("collision", two, collision=0) == []


def test_the_two_groups_change_their_own_bits() -> None:
    first, again = SETTINGS["carpet_first"], SETTINGS["mop_again"]

    def after(values: DeviceValues, row: DeviceSetting, option: str) -> DeviceValues:
        return row.sent(values, row.build(option, None, FLOORS, values))

    off = after(FLOOR_VALUES, again, "0")
    assert off == replace(FLOOR_VALUES, switch_status=3)
    assert (first.value(FLOORS, off), again.value(FLOORS, off)) == ("0", "0")
    both = after(after(off, first, "1"), again, "1")
    assert both.switch_status == 27
    crossing = after(both, SETTINGS["carpet_mode"], "cross")
    assert crossing.switch_status == 59
    assert again.value(FLOORS, crossing) == "1"


CODE_PARSERS = [
    (parse_carpet_clean_mode, "carpet_clean_mode", "carpet mode"),
    (parse_carpet_boost, "enable", "carpet boost"),
    (parse_setting_status, "status", "status of a setting"),
]
BROKEN: list[object] = ["ok", "", [], {}, None, 3, [{}, {}], [[3]]]


@pytest.mark.parametrize(("parse", "key", "what"), CODE_PARSERS)
def test_the_code_of_a_carpet_answer(parse: Any, key: str, what: str) -> None:
    assert parse([{key: 3}]) == 3
    assert parse({key: 0}) == 0
    for answer in [*BROKEN, *({key: odd} for odd in (True, "1", None, 1.0, [1]))]:
        with pytest.raises(ValueError, match=rf"^no {what}$"):
            parse(answer)


def test_the_switches_are_a_number_of_a_whole_status() -> None:
    assert parse_switch_status([{"state": 8, "switch_status": 19}]) == 19
    assert parse_switch_status({"state": 8, "switch_status": 0}) == 0
    # The robot leaves the field out while it is 0.
    assert parse_switch_status([{"state": 8}]) == 0
    broken = [
        *BROKEN,
        [{"switch_status": 19}],
        [{"state": True, "switch_status": 19}],
        [{"state": "8", "switch_status": 19}],
        *([{"state": 8, "switch_status": odd}] for odd in (True, "19", None)),
    ]
    for answer in broken:
        with pytest.raises(ValueError, match=r"^no whole status$"):
            parse_switch_status(answer)


def test_the_robot_s_own_status() -> None:
    whole = {"state": 8, "in_cleaning": 0, "in_fresh_state": 1, "switch_status": 19}
    assert parse_robot_status([whole]) == RobotStatus(8, 0, 1, 19)
    assert parse_robot_status({"state": 8}) == RobotStatus(8, None, None, 0)
    odd = {"state": 8, "in_cleaning": True, "in_fresh_state": "1"}
    assert parse_robot_status(odd) == RobotStatus(8, None, None, 0)
    with pytest.raises(ValueError, match=r"^no whole status$"):
        parse_robot_status([{"in_cleaning": 0, "in_fresh_state": 1}])


def test_the_location_is_all_that_is_taken_of_the_init_status() -> None:
    answer = [{"local_info": {"location": "DE", "name": "x"}, "feature_info": [1]}]
    assert parse_robot_location(answer) == "de"
    broken = [
        *BROKEN,
        [{"local_info": None}],
        [{"local_info": "de"}],
        *([{"local_info": {"location": odd}}] for odd in (None, "", True, 1, ["de"])),
    ]
    for wrong in broken:
        with pytest.raises(ValueError, match=r"^no location$"):
            parse_robot_location(wrong)


# The robot's own settings


def robot(key: str, facts: DeviceFacts = ROBOT, **values: object) -> list[str]:
    changed = replace(ROBOT_VALUES, **values)  # type: ignore[arg-type]
    return list(SETTINGS[key].options(facts, changed))


VOLUMES = [str(volume) for volume in range(10, 101, 5)]


def test_a_robot_with_every_setting_of_its_own() -> None:
    rows = [s for s in get_device_settings(ROBOT, ROBOT_VALUES) if s.group == "robot"]
    assert keys(tuple(rows)) == ROBOT_KEYS
    assert {s.key: s.value(ROBOT, ROBOT_VALUES) for s in rows} == {
        "volume": "50",
        "voice_assistant": "1",
        "assistant_light": "0",
        "child_lock": "1",
        "button_light": "0",
        "status_light": "1",
        "off_peak": "0",
        "offline_map": "1",
    }
    assert {key: robot(key) for key in ROBOT_KEYS} == {
        **{key: ["0", "1"] for key in ROBOT_KEYS},
        "volume": VOLUMES,
    }


@pytest.mark.parametrize(
    ("flag", "key"),
    [
        ("is_voice_control_supported", "voice_assistant"),
        ("is_voice_control_led_supported", "assistant_light"),
        ("is_set_child_supported", "child_lock"),
        ("is_led_status_switch_supported", "button_light"),
        ("is_flow_led_setting_supported", "status_light"),
        ("is_supported_valley_electricity", "off_peak"),
        ("is_offline_map_supported", "offline_map"),
    ],
)
def test_each_row_of_the_robot_goes_by_its_one_feature(flag: str, key: str) -> None:
    def rows(facts: DeviceFacts) -> list[str]:
        return [s.key for s in robot_settings(facts) if s.group == "robot"]

    without = replace(ROBOT, **{flag: False})  # type: ignore[arg-type]
    assert rows(without) == [other for other in ROBOT_KEYS if other != key]
    only = replace(SAROS_10R, **{flag: True})  # type: ignore[arg-type]
    assert rows(only) == ["volume", key]


def test_a_vacuum_without_a_dock_has_its_volume_once_core_has_it() -> None:
    assert keys(robot_settings(NO_DOCK)) == ["volume"]
    assert get_device_settings(NO_DOCK, DeviceValues()) == ()
    shown = get_device_settings(NO_DOCK, DeviceValues(volume=50))
    assert keys(shown) == ["volume"]


@pytest.mark.parametrize("key", ROBOT_KEYS)
def test_a_row_of_the_robot_without_a_value_has_no_choice(key: str) -> None:
    assert SETTINGS[key].value(ROBOT, DeviceValues()) is None
    assert SETTINGS[key].options(ROBOT, DeviceValues()) == ()


def test_only_the_volume_has_a_choice_from_any_value() -> None:
    assert SETTINGS["volume"].value(ROBOT, DeviceValues(volume=33)) == "33"
    assert robot("volume", volume=33) == VOLUMES
    assert robot("volume", volume=0) == VOLUMES
    assert robot("child_lock", child_lock=2) == []
    assert robot("off_peak", off_peak=2) == []


@pytest.mark.parametrize(
    ("models", "first", "last"),
    [
        (("a26", "a27"), 5, 90),
        (("a14", "a15", "p6", "s5e", "a05"), 30, 100),
        (("t7", "a11"), 50, 90),
        (("t7p", "a09", "a10"), 20, 90),
        (("a144", "a147", "s7", "a1"), 10, 100),
    ],
)
def test_the_volumes_of_a_model(models: tuple[str, ...], first: int, last: int) -> None:
    for model in models:
        steps = volume_steps(model)
        assert (steps[0], steps[1], steps[-1]) == (first, first + 5, last)
        offered = robot("volume", replace(ROBOT, model=f"roborock.vacuum.{model}"))
        assert offered == [str(step) for step in steps]
        assert not {str(first - 5), str(last + 5)} & set(offered)


def test_the_volumes_of_an_unknown_model() -> None:
    assert [*volume_steps(None)] == [*volume_steps("x")] == [*range(10, 101, 5)]
    assert robot("volume", replace(ROBOT, model=None)) == VOLUMES


NIGHT = "22:00-07:00"
ROBOT_COMMANDS: list[tuple[str, str, str | None, str, object]] = [
    *(
        ("volume", str(volume), None, "change_sound_volume", [volume])
        for volume in range(10, 101, 5)
    ),
    *(
        (key, str(code), None, command, params(code))
        for key, command, params in (
            ("voice_assistant", "set_voice_service_switch", lambda n: {"data": n}),
            ("assistant_light", "set_ap_mic_led_status", lambda n: {"status": n}),
            ("child_lock", "set_child_lock_status", lambda n: {"lock_status": n}),
            ("button_light", "set_led_status", lambda n: [n]),
            ("status_light", "set_flow_led_status", lambda n: {"status": n}),
            ("offline_map", "set_offline_map_status", lambda n: {"status": n}),
        )
        for code in ((0,) if key == "voice_assistant" else (0, 1))
    ),
    ("off_peak", "0", None, "close_valley_electricity_timer", []),
    ("off_peak", "1", NIGHT, "set_valley_electricity_timer", [22, 0, 7, 0]),
]


@pytest.mark.parametrize(
    ("key", "option", "time", "command", "params"),
    ROBOT_COMMANDS,
    ids=[f"{c[0]} {c[1]}" for c in ROBOT_COMMANDS],
)
def test_every_option_of_the_robot_has_its_command(
    key: str, option: str, time: str | None, command: str, params: object
) -> None:
    setting = SETTINGS[key]
    assert option in setting.options(ROBOT, ROBOT_VALUES)
    commands = setting.build(option, time, ROBOT, ROBOT_VALUES)
    assert commands == ((command, params),)
    assert command in setting.commands
    # What was sent is what the robot has then, and nothing else changed.
    after = setting.sent(ROBOT_VALUES, commands)
    assert setting.value(ROBOT, after) == option
    assert setting.time(after) == time
    others = [other for other in DEVICE_SETTINGS if other.key != key]
    assert [o.value(ROBOT, after) for o in others] == [
        o.value(ROBOT, ROBOT_VALUES) for o in others
    ]


def test_the_robot_s_commands_are_all_tried() -> None:
    sends = {name for key in ROBOT_KEYS for name in SETTINGS[key].commands}
    assert sends == {command for _, _, _, command, _ in ROBOT_COMMANDS}
    tried = {(key, option) for key, option, *_ in ROBOT_COMMANDS}
    offered = {(key, option) for key in ROBOT_KEYS for option in robot(key)}
    # Offered as the other end of the switch, and refused (``app_only``).
    assert offered - tried == {("voice_assistant", "1")}
    assert tried < offered


def test_off_peak_has_its_hours_only_while_it_is_on() -> None:
    row = SETTINGS["off_peak"]
    on = replace(ROBOT_VALUES, off_peak=1, off_peak_time=NIGHT)
    assert row.timed == "1"
    assert row.time(on) == NIGHT
    assert row.time(replace(on, off_peak=0)) is None
    assert row.time(replace(on, off_peak_time=None)) is None
    off = row.sent(on, row.build("0", None, ROBOT, on))
    assert (off.off_peak, off.off_peak_time) == (0, None)


@pytest.mark.parametrize(
    ("period", "params"),
    [
        (NIGHT, [22, 0, 7, 0]),
        ("00:00-23:59", [0, 0, 23, 59]),
        ("23:59-00:00", [23, 59, 0, 0]),
        ("08:05-08:06", [8, 5, 8, 6]),
        ("08:06-08:05", [8, 6, 8, 5]),
    ],
)
def test_a_period(period: str, params: list[int]) -> None:
    assert period_params(period) == params
    assert period_text(*params) == period


@pytest.mark.parametrize(
    "period",
    [
        None,
        "",
        "22:00",
        "22:00-",
        "24:00-07:00",
        "22:00-24:00",
        "22:60-07:00",
        "2:00-07:00",
        "22:00-07:00\n",
        "22:00 - 07:00",
        "22:00-07:00-08:00",
        "garbage",
    ],
)
def test_what_is_no_period(period: str | None) -> None:
    with pytest.raises(ValueError, match=r"^no period$"):
        period_params(period)


@pytest.mark.parametrize("period", ["00:00-00:00", "22:00-22:00"])
def test_equal_ends_are_no_period(period: str) -> None:
    with pytest.raises(ValueError, match=r"^too short$"):
        period_params(period)
    hour = int(period[:2])
    assert period_text(hour, 0, hour, 0) is None


@pytest.mark.parametrize(
    "parts",
    [
        (24, 0, 7, 0),
        (22, 60, 7, 0),
        (22, 0, 7, -1),
        (100, 0, 7, 0),
        (22, 0, 7, None),
        ("22", 0, 7, 0),
        (22, True, 7, 0),
        (22.0, 0, 7, 0),
    ],
)
def test_numbers_that_are_no_period(parts: tuple[object, ...]) -> None:
    assert period_text(*parts) is None


@pytest.mark.parametrize(
    ("period", "goes"),
    [
        ("10:00-16:00", True),
        ("10:00-15:59", False),
        ("22:00-04:00", True),
        ("22:00-03:59", False),
        # 23 hours and 59 minutes.
        ("22:00-21:59", True),
        ("22:00-22:00", False),
        ("22:00", False),
        (None, False),
    ],
)
def test_off_peak_takes_at_least_six_hours(period: str | None, goes: bool) -> None:
    build = SETTINGS["off_peak"].build
    if goes:
        [(_, params)] = build("1", period, ROBOT, ROBOT_VALUES)
        assert period_text(*params) == period
        return
    with pytest.raises(ValueError, match=r"^(no period|too short)$"):
        build("1", period, ROBOT, ROBOT_VALUES)


def test_no_command_is_ever_all_zero() -> None:
    """Core turns off-peak charging that was never set on with four zeros; not we."""
    timed = [setting for setting in DEVICE_SETTINGS if setting.timed is not None]
    assert keys(tuple(timed)) == ["dry_status", "off_peak", "dnd"]
    values = replace(ROBOT_VALUES, dryer=DRYER)
    for setting in timed:
        assert setting.timed is not None
        with pytest.raises(ValueError, match=r"too short|no time of day"):
            setting.build(setting.timed, "00:00-00:00", ROBOT, values)


def test_the_answers_of_the_robot_s_own_settings() -> None:
    for code in (0, 1):
        assert parse_voice_assistant({"data": code}) == code
        assert parse_voice_assistant([{"data": code}]) == code
        assert parse_button_light([code]) == code
    # Bit 0 of a number that other settings share.
    assert parse_offline_map({"common_switch_status": 19}) == 1
    assert parse_offline_map([{"common_switch_status": 18}]) == 0


@pytest.mark.parametrize(
    ("parse", "key", "what"),
    [
        (parse_voice_assistant, "data", "voice assistant setting"),
        (parse_offline_map, "common_switch_status", "offline map setting"),
    ],
)
def test_a_wrong_answer_of_the_robot_is_refused(
    parse: Any, key: str, what: str
) -> None:
    odd = [{key: wrong} for wrong in (True, "1", None, 1.0, [1])]
    for answer in [*BROKEN, {"status": 1}, *odd]:
        with pytest.raises(ValueError, match=rf"^no {what}$"):
            parse(answer)


def test_a_wrong_answer_of_the_button_light_is_refused() -> None:
    odd = [[True], ["1"], [None], [1.0], [0, 1], [{"status": 1}], {"status": 1}, 1]
    for answer in [*BROKEN, *odd]:
        with pytest.raises(ValueError, match=r"^no button light setting$"):
            parse_button_light(answer)


# Do not disturb

QUIET = DndSetting(
    enabled=1,
    period=NIGHT,
    actions=(("resume", 1), ("vol", 0), ("led", 1), ("dust", 0), ("dry", 1)),
)
QUIET_VALUES = DeviceValues(dnd=QUIET)
QUIET_ANSWER = {
    "start_hour": 22,
    "start_minute": 0,
    "end_hour": 7,
    "end_minute": 0,
    "enabled": 1,
    "actions": {"resume": 1, "vol": 0, "led": 1, "dust": 0, "dry": 1},
}


def dnd_rows(facts: DeviceFacts, values: DeviceValues = QUIET_VALUES) -> list[str]:
    rows = get_device_settings(facts, values)
    return [s.key for s in rows if s.key.startswith("dnd")]


def test_do_not_disturb_is_on_every_robot_with_one_period() -> None:
    assert dnd_rows(DND) == DND_KEYS
    # Without the feature only when; before the read the one row that waits for it.
    assert dnd_rows(replace(DND, is_support_custom_dnd=False)) == ["dnd"]
    assert dnd_rows(DND, DeviceValues()) == ["dnd"]
    assert dnd_rows(replace(DND, has_dnd_list=True)) == []
    read = {name for s in robot_settings(DND) for name in s.reads(DND)}
    assert "dnd" in read
    none = replace(DND, has_dnd_list=True)
    assert "dnd" not in {name for s in robot_settings(none) for name in s.reads(none)}


def test_what_the_rows_of_do_not_disturb_show() -> None:
    values = {key: SETTINGS[key].value(DND, QUIET_VALUES) for key in DND_KEYS}
    assert values == {
        "dnd": "1",
        "dnd_vol": "0",
        "dnd_led": "1",
        "dnd_dust": "0",
        "dnd_dry": "1",
        "dnd_resume": "1",
    }
    for key in DND_KEYS:
        assert SETTINGS[key].options(DND, QUIET_VALUES) == ("0", "1")
        assert SETTINGS[key].options(DND, DeviceValues()) == ()
        assert SETTINGS[key].value(DND, DeviceValues()) is None


def test_off_hides_what_is_suppressed_and_keeps_the_hours() -> None:
    row = SETTINGS["dnd"]
    commands = row.build("0", None, DND, QUIET_VALUES)
    assert commands == (("close_dnd_timer", []),)
    off = row.sent(QUIET_VALUES, commands)
    assert off.dnd == replace(QUIET, enabled=0)
    assert dnd_rows(DND, off) == ["dnd"]
    assert row.time(off) == NIGHT
    assert row.time(DeviceValues()) is None


def test_do_not_disturb_turns_on_with_its_hours() -> None:
    row = SETTINGS["dnd"]
    off = DeviceValues(dnd=replace(QUIET, enabled=0))
    commands = row.build("1", "23:30-06:05", DND, off)
    assert commands == (("set_dnd_timer", [23, 30, 6, 5]),)
    assert row.sent(off, commands).dnd == replace(QUIET, period="23:30-06:05")
    # One minute is enough, equal ends are no period.
    assert row.build("1", "22:00-22:01", DND, off)
    for period in ("22:00-22:00", "00:00-00:00", "22:00", None):
        with pytest.raises(ValueError, match=r"^(no period|too short)$"):
            row.build("1", period, DND, off)


def test_a_change_of_do_not_disturb_that_is_not_known() -> None:
    row = SETTINGS["dnd"]
    on = row.sent(DeviceValues(), (("set_dnd_timer", [22, 0, 7, 0]),))
    assert on.dnd == DndSetting(enabled=1, period=NIGHT)


@pytest.mark.parametrize("option", ["0", "1"])
@pytest.mark.parametrize("key", ["resume", "vol", "led", "dust", "dry"])
@pytest.mark.parametrize("flipped", [False, True])
def test_one_is_silenced(key: str, option: str, flipped: bool) -> None:
    """1 is suppressed, on the card as in the command; the others go as read."""
    told = {name: 1 - code if flipped else code for name, code in QUIET.actions}
    values = DeviceValues(dnd=replace(QUIET, actions=tuple(told.items())))
    setting = SETTINGS[f"dnd_{key}"]

    commands = setting.build(option, None, DND, values)

    assert commands == (("set_dnd_timer_actions", told | {key: int(option)}),)
    assert setting.commands == {"set_dnd_timer_actions"}
    after = setting.sent(values, commands)
    assert setting.value(DND, after) == option
    assert after.dnd is not None
    assert (after.dnd.enabled, after.dnd.period) == (1, NIGHT)
    for other in told.keys() - {key}:
        assert SETTINGS[f"dnd_{other}"].value(DND, after) == str(told[other])


@pytest.mark.parametrize(
    ("change", "gone"),
    [
        ({"is_collectable": False}, {"dust"}),
        ({"is_dryable": False}, {"dry"}),
        ({"is_collectable": False, "is_dryable": False}, {"dust", "dry"}),
        # The robot says itself that it has no drying on such a dock.
        (
            {"dock_type": 3, "is_dryable": False, "is_supported_drying": False},
            {"dry"},
        ),
    ],
)
def test_a_dock_that_lacks_a_job_has_no_action_for_it(
    change: dict[str, Any], gone: set[str]
) -> None:
    facts = replace(DND, **change)
    left = [key for key in ("resume", "vol", "led", "dust", "dry") if key not in gone]
    assert dnd_keys(facts) == tuple(left)
    assert dnd_rows(facts) == [
        key for key in DND_KEYS if key.removeprefix("dnd_") not in gone
    ]
    # Neither in the command, though the robot told it.
    _, params = build_dnd_actions("vol", "1", QUIET, facts)
    assert params == {
        k: v for k, v in (dict(QUIET.actions) | {"vol": 1}).items() if k in left
    }


def test_a_dock_whose_drying_the_library_leaves_out_keeps_it() -> None:
    o3_dock = replace(DND, dock_type=3, is_dryable=False)
    assert dnd_rows(o3_dock) == DND_KEYS
    _, params = build_dnd_actions("vol", "1", QUIET, o3_dock)
    assert params == dict(QUIET.actions) | {"vol": 1}


# A dock the library does not know, and none reported, which it takes for a plain one.
@pytest.mark.parametrize("dock_type", [None, 0])
def test_on_a_dock_that_is_not_known_no_action_is_left_out(
    dock_type: int | None,
) -> None:
    facts = replace(
        DND,
        dock_type=dock_type,
        is_dock_known=False,
        is_collectable=False,
        is_dryable=False,
    )
    others = {k: v for k, v in QUIET.actions if k not in ("dust", "dry")}
    keys_left = ["dnd", "dnd_vol", "dnd_led", "dnd_resume"]
    for extra in ({"dust": 1}, {"dry": 0}, {"dust": 0, "dry": 1}):
        told = replace(QUIET, actions=tuple((others | extra).items()))
        values = DeviceValues(dnd=told)
        assert dnd_rows(facts, values) == keys_left
        for key in keys_left[1:]:
            assert SETTINGS[key].options(facts, values) == ()
            with pytest.raises(ValueError, match=r"a dock that is not known$"):
                SETTINGS[key].build("1", None, facts, values)
        # When, and off, carry none of them.
        assert SETTINGS["dnd"].options(facts, values) == ("0", "1")
        assert SETTINGS["dnd"].build("0", None, facts, values)
        # On a known dock without the jobs they are left out.
        known = replace(facts, dock_type=0, is_dock_known=True)
        [(_, params)] = SETTINGS["dnd_vol"].build("1", None, known, values)
        assert params == others | {"vol": 1}
    # Without any of the dock's nothing could be lost.
    values = DeviceValues(dnd=replace(QUIET, actions=tuple(others.items())))
    assert SETTINGS["dnd_vol"].options(facts, values) == ("0", "1")


def test_without_every_action_none_is_changed() -> None:
    told = tuple(item for item in QUIET.actions if item[0] != "resume")
    values = DeviceValues(dnd=replace(QUIET, actions=told))
    assert dnd_rows(DND, values) == DND_KEYS[:-1]
    for key in DND_KEYS[1:]:
        assert SETTINGS[key].options(DND, values) == ()
        with pytest.raises(ValueError, match=r"^not every action known$"):
            SETTINGS[key].build("1", None, DND, values)
        with pytest.raises(ValueError, match=r"^do not disturb is not read$"):
            SETTINGS[key].build("1", None, DND, DeviceValues())
    # A robot without them at all.
    assert dnd_rows(DND, DeviceValues(dnd=replace(QUIET, actions=()))) == ["dnd"]
    # One the dock has no job for does not count.
    dry = tuple(item for item in QUIET.actions if item[0] != "dry")
    values = DeviceValues(dnd=replace(QUIET, actions=dry))
    no_drying = replace(DND, is_dryable=False)
    assert SETTINGS["dnd_vol"].options(no_drying, values) == ("0", "1")


@pytest.mark.parametrize("wrap", [False, True])
def test_the_answer_of_do_not_disturb(wrap: bool) -> None:
    def read(**change: object) -> DndSetting:
        answer = QUIET_ANSWER | change
        return parse_dnd([answer] if wrap else answer)

    assert read() == QUIET
    assert read(enabled=0) == replace(QUIET, enabled=0)
    assert read(end_hour=22) == replace(QUIET, period=None)
    assert read(start_hour=None) == replace(QUIET, period=None)
    for none in (None, [], "secret", {}):
        assert read(actions=none) == replace(QUIET, actions=())
    odd = {"resume": True, "vol": 2, "led": "1", "dust": None, "dry": 1, "new": 1}
    assert read(actions=odd) == replace(QUIET, actions=(("dry", 1),))


def test_an_answer_that_is_no_do_not_disturb_is_refused() -> None:
    odd = [QUIET_ANSWER | {"enabled": code} for code in (True, 2, -1, "1", None)]
    for answer in [*BROKEN, {"actions": {}}, *odd]:
        with pytest.raises(ValueError, match=r"^no do not disturb setting$"):
            parse_dnd(answer)


# The options of the camera


def camera_values(facts: DeviceFacts) -> dict[str, tuple[str | None, list[str]]]:
    """The value and the choice of each row that shows."""
    return {
        s.key: (s.value(facts, VALUES), list(s.options(facts, VALUES)))
        for s in get_device_settings(facts, VALUES)
        if s.group == "camera"
    }


def test_the_rows_of_the_camera_show_its_word() -> None:
    both = ["0", "1"]
    assert camera_values(CAMERA) == dict.fromkeys(CAMERA_KEYS, ("1", both))
    # Recognition and the light alone, then all of them off.
    assert camera_values(replace(CAMERA, camera=1)) == {
        "obstacle_recognition": ("1", both),
        "pet_care": ("0", both),
        "fill_light": ("1", both),
        "obstacle_photos": ("0", both),
        "pet_photos": ("0", both),
    }
    off = replace(CAMERA, camera=0b10 << 3)
    assert camera_values(off) == dict.fromkeys(CAMERA_KEYS, ("0", both))
    # Core has no word.
    assert camera_values(replace(CAMERA, camera=None)) == {}


@pytest.mark.parametrize(
    ("facts", "gone"),
    [
        ({"is_ai_recognition_setting_supported": False}, {"obstacle_recognition"}),
        ({"is_pet_snapshot_supported": False}, {"pet_photos"}),
        (
            {"product_features": {"camera_rgb", "realtimevideo"}},
            {"pet_care", "pet_photos"},
        ),
        ({"product_features": {"airecognition_pet", "realtimevideo"}}, {"fill_light"}),
        (
            {"product_features": {"airecognition_pet", "camera_rgb"}},
            {"obstacle_photos", "pet_photos"},
        ),
        # A model the library does not know.
        ({"product_features": set()}, set(CAMERA_KEYS) - {"obstacle_recognition"}),
    ],
)
def test_each_option_of_the_camera_needs_its_feature(
    facts: dict[str, Any], gone: set[str]
) -> None:
    if "product_features" in facts:
        facts = {"product_features": frozenset(facts["product_features"])}
    assert set(CAMERA_KEYS) - set(camera_values(replace(CAMERA, **facts))) == gone


@pytest.mark.parametrize(
    "facts",
    [
        {"camera": 32768},
        {"camera": -1},
        {"product_features": frozenset({"airecognition_pet", "camera_rgb"})},
    ],
    ids=["too large", "negative", "a model whose app does not ask for it"],
)
def test_a_word_that_is_only_shown(facts: dict[str, Any]) -> None:
    known = replace(CAMERA, **facts)
    rows = camera_values(known)
    assert rows
    for key, (value, options_) in rows.items():
        assert value in {"0", "1"}
        assert options_ == []
        for option in ("0", "1", None):
            why = blocked(SETTINGS[key], known, option=option, task_running=True)
            assert why is None


def test_a_robot_with_two_lines_of_light_may_change_its_word() -> None:
    known = replace(CAMERA, product_features=frozenset({"camera_dualline"}))
    assert camera_values(known) == {"obstacle_recognition": ("1", ["0", "1"])}


@pytest.mark.parametrize(
    ("key", "word", "option", "why"),
    [
        # Without an option the row goes by the direction its switch can go.
        ("pet_care", 28071, None, None),
        ("pet_care", 28071 & ~3, None, "recognition_off"),
        ("pet_care", 28071 & ~3, "0", None),
        ("pet_photos", 28071 & ~2 & ~(1 << 14), None, "pet_care_off"),
        ("pet_photos", 28071 & ~1024 & ~(1 << 14), None, "photos_off"),
        ("obstacle_photos", 28071 & ~1024 & ~2048, None, "app_only"),
        ("obstacle_photos", 28071 & ~2048, None, None),
        ("fill_light", 28071 & ~(3 << 12) | 1 << 12, None, "camera_busy"),
    ],
)
def test_why_an_option_of_the_camera_is_blocked(
    key: str, word: int, option: str | None, why: str | None
) -> None:
    known = replace(CAMERA, camera=word)
    assert blocked(SETTINGS[key], known, option=option, task_running=False) == why


def test_a_clean_holds_back_the_options_of_the_camera_but_the_light() -> None:
    running = {
        key: blocked(SETTINGS[key], CAMERA, option=None, task_running=True)
        for key in CAMERA_KEYS
    }
    assert running == dict.fromkeys(CAMERA_KEYS, "task_running") | {"fill_light": None}


def test_a_consent_that_does_not_count_keeps_photos_off() -> None:
    known = replace(CAMERA, camera=10663, may_take_photos=False)
    photos = SETTINGS["obstacle_photos"]
    assert blocked(photos, known, option="1", task_running=False) == "app_only"
    assert blocked(photos, known, option="0", task_running=False) is None


@pytest.mark.parametrize(
    ("key", "option", "before", "after"),
    [
        ("obstacle_recognition", "0", 28071, 10662),
        ("obstacle_recognition", "1", 10662, 10663),
        ("pet_care", "0", 28071, 11685),
        ("pet_care", "1", 11685, 11687),
        ("fill_light", "0", 28071, 28087),
        ("fill_light", "1", 28087, 28071),
        ("obstacle_photos", "0", 28071, 10663),
        ("obstacle_photos", "1", 10663, 11687),
        ("pet_photos", "0", 28071, 11687),
        ("pet_photos", "1", 11687, 28071),
    ],
)
def test_an_option_of_the_camera_is_the_whole_word(
    key: str, option: str, before: int, after: int
) -> None:
    setting = SETTINGS[key]
    commands = setting.build(option, None, replace(CAMERA, camera=before), VALUES)
    assert commands == (("set_camera_status", [after]),)
    assert setting.commands == {"set_camera_status"}
    # The source holds what was written, not the values.
    assert setting.sent(VALUES, commands) == VALUES


def test_no_word_is_built_without_one_or_past_the_second_look(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pets = SETTINGS["pet_care"]
    with pytest.raises(ValueError, match=r"^the camera word is not read$"):
        pets.build("0", None, replace(CAMERA, camera=None), VALUES)
    # A wrong change, here one that turns live video off, is stopped.
    monkeypatch.setattr(
        device_settings, "changed_word", lambda _row, word, *, on: word & ~(2 | 4)
    )
    with pytest.raises(ValueError, match=r"^the camera word may not become this$"):
        pets.build("0", None, CAMERA, VALUES)


def test_the_status_tells_the_camera_word() -> None:
    assert parse_robot_status([{"state": 8, "camera_status": 3457}]) == RobotStatus(
        8, None, None, 0, camera_status=3457
    )
    for odd in (True, "3457", None):
        status = parse_robot_status([{"state": 8, "camera_status": odd}])
        assert status.camera_status is None
