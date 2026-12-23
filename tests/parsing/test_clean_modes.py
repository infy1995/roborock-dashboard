"""The cleaning settings as the Roborock app offers them, Saros 10R first.

The tables are the app's (compared with the app plugin) and the live check on a
Saros 10R. The library's own cases for the part we copy are in
``test_clean_modes_library.py``.
"""

from __future__ import annotations

import dataclasses

import pytest

from custom_components.roborock_dashboard.parsing.clean_modes import (
    APP_MODE_ORDER,
    SEQUENCE_COMMAND,
    AppMode,
    CleaningMode,
    CleaningSetting,
    CleaningSettings,
    CleanModeFeatures,
    CleanModeUnsupported,
    CleanRoutes,
    CleanStatus,
    SettingRow,
    VacuumModes,
    WaterModes,
    get_app_mode,
    get_app_modes,
    get_clean_modes,
    get_cleaning_settings,
    get_current_cleaning_mode,
    get_display_options,
    get_fan_speed_name,
    get_mode_button_codes,
    get_mode_button_commands,
    get_mop_only_vacuum_mode,
    get_mop_route_name,
    get_reported_special_mode,
    get_setting_options,
    get_water_mode_name,
    is_unresolvable_water_level,
    parse_clean_status,
)

# The Saros 10R as its features read (research of the controls, C0): a mop-only
# tab, Max+ in vacuum only, the water slider, the shake mop, the fast and the
# deep+ routes, stored passes, SmartPlan, custom and vac then mop.
SAROS_10R = CleanModeFeatures(
    is_support_water_mode=True,
    is_pure_clean_mop_supported=True,
    is_shake_mop_set_supported=True,
    is_set_clean_motor_mode_supported=True,
    is_clean_route_setting_supported=True,
    is_clean_route_fast_mode_supported=True,
    is_careful_slow_mop_supported=True,
    is_smart_clean_mode_set_supported=True,
    is_custom_mode_supported=True,
    is_max_plus_mode_supported=True,
    is_water_slide_mode_supported=True,
    is_clean_count_setting_supported=True,
    is_clean_then_mop_mode_supported=True,
    is_custom_water_box_distance_supported=True,
)
SLIDER = list(range(221, 251))
# The robot's values in the live check: vac and mop, max, water 225, standard.
NOW = (104, 225, 300)


def features(**changes: bool) -> CleanModeFeatures:
    return dataclasses.replace(SAROS_10R, **changes)


# The modes


def test_modes_come_in_the_app_s_tab_order() -> None:
    # SmartPlan, Vac followed by Mop, Vac & Mop, Mop, Vacuum, Customize.
    assert get_app_modes(SAROS_10R) == [
        "smart_mode",
        "vac_then_mop",
        "vac_and_mop",
        "mop",
        "vacuum",
        "custom",
    ]
    assert tuple(get_app_modes(SAROS_10R)) == APP_MODE_ORDER


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({"is_clean_then_mop_mode_supported": False}, ["smart_mode"]),
        ({"is_smart_clean_mode_set_supported": False}, ["vac_then_mop"]),
        ({"is_custom_mode_supported": False}, ["smart_mode", "vac_then_mop"]),
    ],
)
def test_a_mode_the_model_lacks_is_not_offered(
    changes: dict[str, bool], expected: list[str]
) -> None:
    modes = get_app_modes(features(**changes))
    assert modes == [*expected, "vac_and_mop", "mop", "vacuum"] + (
        [] if "is_custom_mode_supported" in changes else ["custom"]
    )


def test_a_model_without_a_mop_has_no_modes() -> None:
    assert get_app_modes(features(is_support_water_mode=False)) == []


@pytest.mark.parametrize(
    ("values", "seq_type", "expected"),
    [
        # Custom first, then SmartPlan, by any of their codes.
        ((106, 209, 306), 1, "custom"),
        ((102, 204, 300), 0, "custom"),
        ((102, 235, 302), 0, "custom"),
        ((110, 209, 306), 1, "smart_mode"),
        ((102, 235, 306), 0, "smart_mode"),
        # Then the sequence, then vacuum (water off), mop (105), vac and mop.
        ((104, 225, 300), 1, "vac_then_mop"),
        ((102, 200, 300), 1, "vac_then_mop"),
        ((102, 200, 304), 0, "vacuum"),
        ((105, 235, 301), 0, "mop"),
        ((104, 225, 300), 0, "vac_and_mop"),
    ],
)
def test_the_mode_is_decided_in_the_app_s_order(
    values: tuple[int, int, int], seq_type: int, expected: str
) -> None:
    assert get_app_mode(*values, seq_type, SAROS_10R) == expected


@pytest.mark.parametrize("values", [(104, 225, 300), (102, 200, 300), (105, 235, 300)])
def test_without_the_sequence_only_custom_and_smartplan_are_known(
    values: tuple[int, int, int],
) -> None:
    assert get_app_mode(*values, None, SAROS_10R) is None
    assert get_app_mode(110, 209, 306, None, SAROS_10R) == "smart_mode"


def test_a_model_without_vac_then_mop_needs_no_sequence() -> None:
    model = features(is_clean_then_mop_mode_supported=False)
    assert get_app_mode(104, 225, 300, None, model) == "vac_and_mop"
    assert get_app_mode(104, 225, 300, 1, model) == "vac_and_mop"
    assert get_app_mode(None, None, None, None, model) is None


# The rows and their options per mode (the research's section 2)


def options(mode: AppMode | None, model: CleanModeFeatures = SAROS_10R) -> dict:
    keys = ("fan", "water", "route", "passes")
    return {
        key: found
        for key in keys
        if (found := get_setting_options(key, mode, model, ""))
    }


@pytest.mark.parametrize(
    ("mode", "expected"),
    [
        (
            "vac_then_mop",
            {
                "fan": [101, 102, 103, 104],
                "water": SLIDER,
                "route": [304, 300],
                "passes": [1],
            },
        ),
        (
            "vac_and_mop",
            {
                "fan": [101, 102, 103, 104],
                "water": SLIDER,
                "route": [304, 300],
                "passes": [1, 2],
            },
        ),
        ("mop", {"water": SLIDER, "route": [304, 300, 301, 303], "passes": [1, 2]}),
        (
            "vacuum",
            {"fan": [101, 102, 103, 104, 108], "route": [304, 300], "passes": [1, 2]},
        ),
        ("smart_mode", {}),
        ("custom", {}),
        (None, {}),
    ],
)
def test_the_rows_and_options_of_each_mode_on_the_saros(
    mode: AppMode | None, expected: dict
) -> None:
    assert options(mode) == expected


def test_the_custom_water_flow_has_a_button_of_its_own_and_is_not_offered() -> None:
    model = features(
        is_water_slide_mode_supported=False,
        is_pure_clean_mop_supported=False,
        is_custom_water_box_distance_supported=True,
    )
    assert WaterModes.CUSTOM.code not in options("vac_and_mop", model)["water"]
    assert options("vac_and_mop", model)["water"] == [200, 201, 202, 203]


def test_a_model_without_a_mop_has_suction_and_passes_without_a_mode() -> None:
    model = CleanModeFeatures()
    assert options(None, model) == {"fan": [101, 102, 103, 104], "passes": [1, 2]}


# What a mode button writes (the research's section 3)


@pytest.mark.parametrize(
    ("mode", "current", "last", "expected"),
    [
        ("smart_mode", NOW, (None, None, None), (110, 209, 306)),
        ("custom", NOW, (None, None, None), (106, 204, 302)),
        # The live check: vac then mop takes the current values, or the last.
        ("vac_then_mop", NOW, (None, None, None), (104, 225, 300)),
        ("vac_then_mop", (110, 209, 306), (103, 225, 300), (103, 225, 300)),
        # From SmartPlan without memory: the special codes give way to defaults.
        ("vac_then_mop", (110, 209, 306), (None, None, None), (102, 235, 300)),
        ("vac_and_mop", (106, 204, 302), (None, None, None), (102, 235, 300)),
        # Max+, the mop-only 105 and water off give way in vac and mop.
        ("vac_and_mop", (108, 200, 304), (None, None, None), (102, 235, 304)),
        ("vac_and_mop", (105, 230, 301), (None, None, None), (102, 230, 300)),
        # Vacuum keeps Max+, writes water off, resets the deep routes.
        ("vacuum", (108, 230, 303), (None, None, None), (108, 200, 300)),
        ("vacuum", (110, 209, 306), (None, None, None), (102, 200, 300)),
        # Mopping only writes 105 and keeps the deep routes.
        ("mop", (104, 240, 303), (None, None, None), (105, 240, 303)),
        ("mop", (104, 200, 306), (None, None, None), (105, 235, 300)),
        # The last values win over the current ones, one by one.
        ("vac_and_mop", NOW, (101, None, 304), (101, 225, 304)),
        ("mop", NOW, (None, 250, 301), (105, 250, 301)),
        # A last value the mode does not offer is not written.
        ("vac_and_mop", NOW, (107, 251, 301), (102, 235, 300)),
        ("vac_and_mop", NOW, (108, 220, 305), (102, 235, 300)),
    ],
)
def test_each_mode_button_s_values(
    mode: AppMode,
    current: tuple[int, int, int],
    last: tuple[int | None, int | None, int | None],
    expected: tuple[int, int, int | None],
) -> None:
    got = get_mode_button_codes(mode, SAROS_10R, "", current=current, last=last)
    assert got == expected


@pytest.mark.parametrize(
    ("water", "custom", "expected"),
    [
        # The app's levels stand for a step of the slider.
        (201, True, 225),
        (202, True, 235),
        (203, True, 245),
        (208, True, 250),
        # The custom water flow is kept where the model has it.
        (207, True, 207),
        (207, False, 235),
        (230, True, 230),
    ],
)
def test_a_mode_button_carries_the_water_as_the_app_does(
    water: int, custom: bool, expected: int
) -> None:
    model = features(is_custom_water_box_distance_supported=custom)
    for mode in ("vac_and_mop", "mop", "vac_then_mop"):
        got = get_mode_button_codes(mode, model, "", current=(104, water, 300))
        assert got[1] == expected


def test_without_the_slider_the_levels_are_kept_and_water_off_resets() -> None:
    model = features(
        is_water_slide_mode_supported=False,
        is_pure_clean_mop_supported=False,
    )
    assert get_mode_button_codes("vac_and_mop", model, "", current=(104, 201, 300)) == (
        104,
        201,
        300,
    )
    assert get_mode_button_codes("vac_and_mop", model, "", current=(104, 200, 300)) == (
        104,
        202,
        300,
    )


@pytest.mark.parametrize(("fast", "route"), [(True, 304), (False, 300)])
def test_a_mode_button_keeps_only_a_route_the_model_offers(
    fast: bool, route: int
) -> None:
    model = features(is_clean_route_fast_mode_supported=fast)
    for mode in ("vac_and_mop", "mop"):
        got = get_mode_button_codes(
            mode, model, "", current=NOW, last=(None, None, 304)
        )
        assert got[2] == route


def test_max_plus_gives_way_in_vac_and_mop_where_it_is_offered() -> None:
    # A model without a mop-only mode offers Max+ also in vac and mop.
    model = features(
        is_pure_clean_mop_supported=False, is_none_pure_clean_mop_with_max_plus=True
    )
    assert 108 in get_setting_options("fan", "vac_and_mop", model, "")
    got = get_mode_button_codes("vac_and_mop", model, "", current=(108, 230, 300))
    assert got[0] == 102


def test_a_mode_button_without_last_values_takes_the_current_ones() -> None:
    assert get_mode_button_codes(
        "vac_and_mop", SAROS_10R, "", current=NOW
    ) == get_mode_button_codes(
        "vac_and_mop", SAROS_10R, "", current=(None, None, None), last=NOW
    )
    assert get_mode_button_codes(
        "vac_and_mop", SAROS_10R, "", current=(None, None, None)
    ) == (102, 235, 300)


def test_a_mode_the_model_does_not_offer_writes_nothing() -> None:
    with pytest.raises(CleanModeUnsupported):
        get_mode_button_codes(
            "vac_then_mop",
            features(is_clean_then_mop_mode_supported=False),
            "",
            current=NOW,
        )
    with pytest.raises(CleanModeUnsupported):
        get_mode_button_codes(
            "mop", features(is_pure_clean_mop_supported=False), "", current=NOW
        )


@pytest.mark.parametrize(
    ("current_route", "expected"),
    [(306, 300), (302, 300), (304, None), (None, None)],
)
def test_without_the_shake_mop_the_route_is_sent_only_to_reset_a_special_one(
    current_route: int | None, expected: int | None
) -> None:
    model = features(is_shake_mop_set_supported=False)
    got = get_mode_button_codes(
        "vac_and_mop", model, "", current=(104, 225, current_route)
    )
    assert got == (104, 225, expected)


# The commands of a mode button


@pytest.mark.parametrize(
    ("mode", "seq_type", "expected"),
    [
        # Entering vac then mop: only the sequence command, with one pass.
        (
            "vac_then_mop",
            0,
            [
                (
                    SEQUENCE_COMMAND,
                    {
                        "type": 1,
                        "fan_power": 104,
                        "water_box_mode": 225,
                        "mop_mode": 300,
                        "repeat": 1,
                    },
                )
            ],
        ),
        # Leaving it, to any mode: the sequence command with type 0, no pass.
        (
            "vacuum",
            1,
            [
                (
                    SEQUENCE_COMMAND,
                    {
                        "type": 0,
                        "fan_power": 104,
                        "water_box_mode": 225,
                        "mop_mode": 300,
                    },
                )
            ],
        ),
        # Within one side of it: the model's command.
        (
            "vac_and_mop",
            0,
            [
                (
                    "set_clean_motor_mode",
                    [{"fan_power": 104, "water_box_mode": 225, "mop_mode": 300}],
                )
            ],
        ),
        (
            "vac_then_mop",
            1,
            [
                (
                    "set_clean_motor_mode",
                    [{"fan_power": 104, "water_box_mode": 225, "mop_mode": 300}],
                )
            ],
        ),
    ],
)
def test_entering_and_leaving_vac_then_mop_use_the_sequence_command(
    mode: AppMode, seq_type: int, expected: list
) -> None:
    assert get_mode_button_commands(mode, NOW, seq_type, SAROS_10R) == expected


def test_the_sequence_command_has_no_route_where_none_is_sent() -> None:
    assert get_mode_button_commands("vac_then_mop", (104, 225, None), 0, SAROS_10R) == [
        (
            SEQUENCE_COMMAND,
            {"type": 1, "fan_power": 104, "water_box_mode": 225, "repeat": 1},
        )
    ]


def test_an_unknown_sequence_sends_nothing() -> None:
    with pytest.raises(CleanModeUnsupported):
        get_mode_button_commands("vacuum", NOW, None, SAROS_10R)


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        (
            {"is_shake_mop_set_supported": False},
            [
                ("set_clean_motor_mode", [{"fan_power": 104, "water_box_mode": 225}]),
                ("set_mop_mode", [300]),
            ],
        ),
        (
            {
                "is_shake_mop_set_supported": False,
                "is_set_clean_motor_mode_supported": False,
            },
            [
                ("set_custom_mode", [104]),
                ("set_water_box_custom_mode", [225]),
                ("set_mop_mode", [300]),
            ],
        ),
    ],
)
def test_the_commands_of_a_mode_button_follow_the_model(
    changes: dict[str, bool], expected: list
) -> None:
    model = features(is_clean_then_mop_mode_supported=False, **changes)
    assert get_mode_button_commands("vac_and_mop", NOW, None, model) == expected


def test_the_commands_are_plain_names() -> None:
    ((name, _),) = get_mode_button_commands("vac_and_mop", NOW, 0, SAROS_10R)
    assert type(name) is str


# What the card shows


def test_the_settings_of_the_saros_in_vac_and_mop() -> None:
    shown = get_cleaning_settings(
        SAROS_10R,
        "",
        fan_power=104,
        water_box_mode=225,
        mop_mode=300,
        repeat=2,
        seq_type=0,
    )
    assert shown == CleaningSettings(
        mode="vac_and_mop",
        modes=APP_MODE_ORDER,
        settings=(
            SettingRow("fan", 104, (101, 102, 103, 104)),
            SettingRow("water", 225, tuple(SLIDER)),
            SettingRow("route", 300, (304, 300)),
            SettingRow("passes", 2, (1, 2)),
        ),
        passes_stored=True,
    )
    assert shown.editable is True


def test_smartplan_shows_no_rows() -> None:
    shown = get_cleaning_settings(
        SAROS_10R,
        "",
        fan_power=110,
        water_box_mode=209,
        mop_mode=306,
        repeat=1,
        seq_type=None,
    )
    assert shown is not None
    assert (shown.mode, shown.settings) == ("smart_mode", ())


def unknown_mode(
    fan: int, water: int, route: int, model: CleanModeFeatures = SAROS_10R
) -> CleaningSettings:
    shown = get_cleaning_settings(
        model,
        "",
        fan_power=fan,
        water_box_mode=water,
        mop_mode=route,
        repeat=2,
        seq_type=None,
    )
    assert shown is not None
    assert shown.mode is None
    return shown


def test_unknown_sequence_with_vac_and_mop_values_gives_the_rows_of_vac_and_mop() -> (
    None
):
    # Fan, water and route as Vac & Mop has them, the passes without options.
    shown = unknown_mode(104, 225, 300)

    assert shown.settings == (
        SettingRow("fan", 104, (101, 102, 103, 104)),
        SettingRow("water", 225, tuple(SLIDER)),
        SettingRow("route", 300, (304, 300)),
        SettingRow("passes", 2, ()),
    )
    assert shown.modes == APP_MODE_ORDER


def test_unknown_sequence_with_vacuum_or_mop_values_gives_no_rows() -> None:
    assert unknown_mode(102, 200, 300).settings == ()  # water off: Vacuum
    assert unknown_mode(105, 235, 300).settings == ()  # 105: Mop
    # A value that is none of the library's: no mode, no rows.
    assert unknown_mode(999, 225, 300).settings == ()


def test_a_model_without_a_route_setting_gets_no_empty_route_row_while_unknown() -> (
    None
):
    shown = unknown_mode(
        104, 225, 300, features(is_clean_route_setting_supported=False)
    )

    assert [row.key for row in shown.settings] == ["fan", "water", "passes"]
    assert shown.settings[-1].options == ()


def test_a_known_mode_is_unchanged() -> None:
    known = get_cleaning_settings(
        SAROS_10R,
        "",
        fan_power=104,
        water_box_mode=225,
        mop_mode=300,
        repeat=1,
        seq_type=1,
    )
    assert known is not None
    assert known.mode == "vac_then_mop"
    assert known.settings == (
        SettingRow("fan", 104, (101, 102, 103, 104)),
        SettingRow("water", 225, tuple(SLIDER)),
        SettingRow("route", 300, (304, 300)),
        SettingRow("passes", 1, (1,)),
    )
    # What a control is checked against is the same while the mode is unknown:
    # nothing is offered.
    assert options(None) == {}


def test_without_stored_passes_the_passes_have_no_current_value() -> None:
    shown = get_cleaning_settings(
        features(is_clean_count_setting_supported=False),
        "",
        fan_power=102,
        water_box_mode=200,
        mop_mode=300,
        repeat=2,
        seq_type=0,
    )
    assert shown is not None
    assert shown.passes_stored is False
    assert shown.settings[-1] == SettingRow("passes", None, (1, 2))


def test_no_settings_before_core_read_the_status() -> None:
    assert (
        get_cleaning_settings(
            SAROS_10R,
            "",
            fan_power=None,
            water_box_mode=None,
            mop_mode=None,
            repeat=None,
            seq_type=None,
        )
        is None
    )


# The cleaning sequence of our own status read


@pytest.mark.parametrize(
    ("response", "expected"),
    [
        ([{"state": 8, "seq_type": 1}], CleanStatus(seq_type=1, state=8)),
        ({"seq_type": 0}, CleanStatus(seq_type=0)),
        ([{"state": 8}], CleanStatus(state=8)),
        ([], CleanStatus()),
        ([{"seq_type": True}], CleanStatus()),
        ([{"seq_type": "1"}], CleanStatus()),
        ("ok", CleanStatus()),
        (None, CleanStatus()),
        (
            [
                {
                    "seq_type": 0,
                    "fan_power": 104,
                    "water_box_mode": 225,
                    "mop_mode": 300,
                    "repeat": 2,
                }
            ],
            CleanStatus(0, 104, 225, 300, 2),
        ),
        ([{"fan_power": "104", "water_box_mode": None}], CleanStatus()),
        ([{"state": 8, "is_locating": 1}], CleanStatus(state=8, is_locating=1)),
        (
            [{"state": 26, "in_cleaning": 3, "in_returning": 0}],
            CleanStatus(state=26, in_cleaning=3, in_returning=0),
        ),
        ([{"state": "6", "in_cleaning": True, "in_returning": None}], CleanStatus()),
        (
            [{"state": 23, "wash_status": 1538, "dss": 168}],
            CleanStatus(state=23, wash_status=1538, dss=168),
        ),
        ([{"wash_status": "1538", "dss": True}], CleanStatus()),
    ],
)
def test_the_cleaning_values_of_a_status_answer(
    response: object, expected: CleanStatus
) -> None:
    assert parse_clean_status(response) == expected


# The names, as the library gives them


@pytest.mark.parametrize(
    ("code", "model", "expected"),
    [
        (102, SAROS_10R, "balanced"),
        (110, SAROS_10R, "smart_mode"),
        (106, SAROS_10R, "custom"),
        (105, SAROS_10R, "off"),
        (105, features(is_pure_clean_mop_supported=False), "gentle"),
        (105, features(is_soft_clean_mode_supported=True), "gentle"),
        (109, SAROS_10R, None),
    ],
)
def test_the_names_of_the_suction(
    code: int, model: CleanModeFeatures, expected: str | None
) -> None:
    assert get_fan_speed_name(code, model) == expected


@pytest.mark.parametrize(
    ("code", "model", "expected"),
    [
        (225, SAROS_10R, "low"),
        (250, SAROS_10R, "extreme"),
        (200, SAROS_10R, "off"),
        (210, SAROS_10R, "smart_water"),
        (209, SAROS_10R, "smart_mode"),
        (204, SAROS_10R, "custom"),
        (251, SAROS_10R, None),
        (219, SAROS_10R, None),
        (202, features(is_water_slide_mode_supported=False), "medium"),
        (
            202,
            features(
                is_water_slide_mode_supported=False, is_mop_shake_module_supported=True
            ),
            "standard",
        ),
        (208, features(is_water_slide_mode_supported=False), None),
    ],
)
def test_the_names_of_the_water(
    code: int, model: CleanModeFeatures, expected: str | None
) -> None:
    assert get_water_mode_name(code, model) == expected


@pytest.mark.parametrize(
    ("code", "region", "expected"),
    [
        (304, "", "fast"),
        (303, "", "deep_plus"),
        (306, "", "smart_mode"),
        (302, "", "custom"),
        (305, "", None),
    ],
)
def test_the_names_of_the_route(code: int, region: str, expected: str | None) -> None:
    assert get_mop_route_name(code, SAROS_10R, region) == expected


def test_the_china_only_deep_plus_route() -> None:
    model = features(is_clean_route_deep_slow_plus_supported=True)
    assert get_mop_route_name(305, model, "cn") == "deep_plus"
    assert get_mop_route_name(303, model, "cn") is None


# The library's classification, by its edges


def test_the_classification_takes_enums_and_codes_alike() -> None:
    assert (
        get_current_cleaning_mode(
            VacuumModes.TURBO,
            WaterModes.PURE_WATER_FLOW_SMALL,
            CleanRoutes.FAST,
            SAROS_10R,
        )
        == CleaningMode.VAC_AND_MOP
    )
    assert get_current_cleaning_mode(105, 240, None, SAROS_10R) == CleaningMode.MOP
    assert (
        get_current_cleaning_mode(
            105, 202, 300, features(is_water_slide_mode_supported=False)
        )
        == CleaningMode.MOP
    )


@pytest.mark.parametrize(
    ("values", "model"),
    [
        ((None, 225, 300), SAROS_10R),
        ((104, None, 300), SAROS_10R),
        ((104, 225, 300), CleanModeFeatures()),
        # A model without the custom mode does not classify as in it.
        ((106, 225, 300), features(is_custom_mode_supported=False)),
    ],
)
def test_no_mode_when_it_cannot_be_told_or_is_not_offered(
    values: tuple, model: CleanModeFeatures
) -> None:
    assert get_current_cleaning_mode(*values, model) is None


def test_a_gentle_105_without_the_mop_only_tab_is_vac_and_mop() -> None:
    model = features(
        is_pure_clean_mop_supported=False, is_water_slide_mode_supported=False
    )
    assert get_current_cleaning_mode(105, 202, 300, model) == CleaningMode.VAC_AND_MOP


def test_the_reported_special_mode_takes_enums() -> None:
    assert (
        get_reported_special_mode(
            VacuumModes.SMART_MODE, WaterModes.OFF, None, SAROS_10R
        )
        == CleaningMode.SMART_MODE
    )
    assert get_reported_special_mode(None, None, None, SAROS_10R) is None


def test_the_classification_knows_smartplan_by_its_codes() -> None:
    assert (
        get_current_cleaning_mode(110, 209, 306, SAROS_10R) == CleaningMode.SMART_MODE
    )


def test_the_extreme_water_of_the_shake_module() -> None:
    model = features(
        is_water_slide_mode_supported=False,
        is_mop_shake_module_supported=True,
        is_mop_shake_water_max_supported=True,
    )
    assert get_water_mode_name(208, model) == "extreme"


@pytest.mark.parametrize(
    ("model", "code", "expected"),
    [
        # Mopping only sets the suction itself: a SmartPlan value left over.
        (SAROS_10R, 110, [VacuumModes.SMART_MODE]),
        # An unknown mode of a model without the mop-only tab: the gentle 105.
        (features(is_pure_clean_mop_supported=False), 105, [VacuumModes.GENTLE]),
    ],
)
def test_the_suction_a_mode_sets_itself_is_shown_read_only(
    model: CleanModeFeatures, code: int, expected: list[VacuumModes]
) -> None:
    mode = CleaningMode.MOP if model.is_pure_clean_mop_supported else None
    shown = get_display_options(
        CleaningSetting.FAN_SPEED, mode, model, get_clean_modes(model), code
    )
    assert shown == expected


def test_mop_only_needs_the_tab() -> None:
    assert get_mop_only_vacuum_mode(SAROS_10R) == VacuumModes.OFF
    with pytest.raises(CleanModeUnsupported):
        get_mop_only_vacuum_mode(features(is_pure_clean_mop_supported=False))


@pytest.mark.parametrize(
    ("code", "changes", "unresolvable"),
    [
        # A slider model pushes the old levels, which its slider cannot name.
        (201, {}, True),
        (202, {}, True),
        (203, {}, True),
        (208, {}, True),
        (205, {}, True),
        # Off, custom, smart mode, smart water and the slider stay.
        (200, {}, False),
        (204, {}, False),
        (209, {}, False),
        (210, {}, False),
        (221, {}, False),
        (235, {}, False),
        (250, {}, False),
        (None, {}, False),
        # The custom water flow only where the model has it.
        (207, {"is_custom_water_box_distance_supported": False}, True),
        (207, {"is_custom_water_box_distance_supported": True}, False),
        # A model without the slider names its levels.
        (202, {"is_water_slide_mode_supported": False}, False),
    ],
)
def test_an_old_water_level_is_unresolvable_only_on_a_slider_model(
    code: int | None, changes: dict[str, bool], unresolvable: bool
) -> None:
    features = dataclasses.replace(SAROS_10R, **changes)
    assert is_unresolvable_water_level(code, features) is unresolvable


def test_the_routes_and_the_gentle_suction_come_first_as_in_the_app() -> None:
    # Compared with the app plugin: Fast leads the routes (the library lists it
    # last), Gentle leads the suction levels; the rest keeps the library's order.
    assert get_setting_options("route", "vac_and_mop", SAROS_10R, "") == [304, 300]
    assert get_setting_options("route", "mop", SAROS_10R, "")[0] == 304
    assert get_setting_options("route", "mop", SAROS_10R, "")[1:] == [300, 301, 303]
    soft = features(is_soft_clean_mode_supported=True)
    assert get_setting_options("fan", "vacuum", soft, "")[:2] == [105, 101]
    # Without a Gentle level or a Fast route nothing moves.
    assert get_setting_options("fan", "vacuum", SAROS_10R, "")[0] == 101
    plain = features(is_clean_route_fast_mode_supported=False)
    assert get_setting_options("route", "mop", plain, "")[0] == 300
