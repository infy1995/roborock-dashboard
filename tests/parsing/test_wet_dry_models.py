"""Which wet-dry vacuum a model is, and what it has."""

from __future__ import annotations

import pytest
from roborock.data.dyad.dyad_code_mappings import DyadCleanMode

from custom_components.roborock_dashboard.parsing.wet_dry_models import (
    MODELS,
    BatteryLimits,
    CleanMode,
    WetDryFeatures,
    WetDryGroup,
    drying_choices,
    drying_name,
    features_of,
)

BASIC = WetDryFeatures(
    basic=True,
    modes=(),
    adjustable=False,
    eco_suction=False,
    program=False,
    fast_estimate=False,
    turbo_drying=False,
    query=(),
    pause=False,
    temperatures=(),
    intensities=(),
    dryings=(),
    battery=None,
    paired_suction=False,
    first_query=(),
    settings={},
)
COMMON_QUERY = (201, 205, 206, 207, 212, 213, 223, 225, 235, 237)
FIXED = WetDryGroup.FIXED_MODES
TURBO = WetDryGroup.TURBO_DRYING
ADJUSTABLE = WetDryGroup.ADJUSTABLE
TIMED = WetDryGroup.TIMED_DRYING
LIVE_RUN = WetDryGroup.ADJUSTABLE_LIVE_RUN
HEATED = WetDryGroup.HEATED
GENTLE = WetDryGroup.HEATED_GENTLE
# Every model: its group, and whether the app offers it.
EXPECTED = {
    "a55": (FIXED, True),
    "a56": (FIXED, True),
    "a61": (FIXED, True),
    "a80": (FIXED, True),
    "a81": (FIXED, True),
    "a82": (FIXED, True),
    "a83": (FIXED, True),
    "a99": (FIXED, True),
    "a107": (FIXED, True),
    "a108": (FIXED, True),
    "a109": (TURBO, True),
    "a110": (TURBO, True),
    "a111": (TURBO, True),
    "a112": (TURBO, False),
    "a113": (TURBO, False),
    "a132": (TURBO, True),
    "a137": (TURBO, True),
    "a138": (TURBO, True),
    "a145": (TURBO, False),
    "a150": (ADJUSTABLE, True),
    "a151": (ADJUSTABLE, True),
    "a152": (ADJUSTABLE, False),
    "a163": (ADJUSTABLE, False),
    "a165": (ADJUSTABLE, False),
    "a171": (ADJUSTABLE, False),
    "a173": (ADJUSTABLE, True),
    "a174": (ADJUSTABLE, True),
    "a175": (ADJUSTABLE, False),
    "a177": (ADJUSTABLE, False),
    "a193": (HEATED, True),
    "a194": (HEATED, True),
    "a200": (ADJUSTABLE, False),
    "a202": (GENTLE, True),
    "a238": (ADJUSTABLE, True),
    "a251": (ADJUSTABLE, True),
    "a252": (ADJUSTABLE, True),
    "a253": (ADJUSTABLE, False),
    "a256": (HEATED, True),
    "a257": (HEATED, True),
    "a259": (LIVE_RUN, True),
    "a260": (LIVE_RUN, True),
    "a263": (HEATED, False),
    "a264": (HEATED, False),
    "a280": (ADJUSTABLE, False),
    "a283": (ADJUSTABLE, False),
    "a285": (HEATED, False),
    "a286": (HEATED, False),
    "a289": (HEATED, False),
    "a299": (HEATED, True),
    "a300": (HEATED, True),
    "a301": (HEATED, False),
    "a309": (ADJUSTABLE, False),
    "a310": (ADJUSTABLE, False),
    "a313": (ADJUSTABLE, False),
    "a314": (ADJUSTABLE, False),
    "a315": (ADJUSTABLE, False),
    "a316": (ADJUSTABLE, False),
    "a317": (ADJUSTABLE, False),
    "a318": (ADJUSTABLE, False),
    "a319": (ADJUSTABLE, True),
    "a320": (ADJUSTABLE, True),
    "a321": (HEATED, True),
    "a322": (HEATED, True),
    "a323": (ADJUSTABLE, False),
    "a341": (ADJUSTABLE, True),
    "a342": (ADJUSTABLE, True),
    "a343": (ADJUSTABLE, False),
    "a344": (ADJUSTABLE, False),
    "a356": (HEATED, True),
    "a357": (HEATED, True),
    "a362": (HEATED, True),
    "a363": (HEATED, False),
    "a364": (HEATED, False),
    "a365": (TIMED, True),
    "a366": (TIMED, True),
    "a367": (TIMED, True),
    "a368": (TIMED, True),
    "a369": (TIMED, True),
    "a370": (TIMED, True),
    "a393": (HEATED, True),
    "a396": (HEATED, True),
    "a397": (HEATED, True),
    "a398": (ADJUSTABLE, True),
    "a399": (ADJUSTABLE, True),
    "a400": (ADJUSTABLE, True),
}


def test_the_table_of_models() -> None:
    assert len(EXPECTED) == 85
    assert {
        suffix: (model.group, model.available) for suffix, model in MODELS.items()
    } == EXPECTED


def test_f25_ultra() -> None:
    features = features_of("roborock.wdv.a194")

    assert not features.basic
    assert features.modes == (
        CleanMode.AUTO,
        CleanMode.STEAM,
        CleanMode.HOT_WATER,
        CleanMode.SPONGE,
    )
    assert features.adjustable
    assert features.eco_suction
    assert features.program
    assert features.fast_estimate
    assert not features.turbo_drying
    extra = (239, 242, 244, 247, 271, 272)
    assert features.query == tuple(sorted(COMMON_QUERY + extra))


def test_both_prefixes_and_any_case() -> None:
    expected = features_of("roborock.wdv.a194")

    assert features_of("roborock.wetdryvac.a194") == expected
    assert features_of("roborock.wdv.A194") == expected


def test_heated_gentle_says_gentle() -> None:
    features = features_of("roborock.wdv.a202")

    assert not features.basic
    assert features.adjustable
    assert not features.eco_suction
    assert features.fast_estimate
    assert features.program


def test_another_heated_model_estimates_a_fast_drying() -> None:
    assert features_of("roborock.wdv.a300").fast_estimate


def test_dyad_pro_has_no_suction() -> None:
    features = features_of("roborock.wetdryvac.a56")

    assert not features.basic
    assert not features.adjustable
    assert not features.eco_suction
    assert features.program
    assert features.modes == (
        CleanMode.AUTO,
        CleanMode.MAX,
        CleanMode.SPONGE,
        CleanMode.ECO,
    )
    assert features.query == COMMON_QUERY


@pytest.mark.parametrize(
    ("model", "modes", "adjustable", "extra_query", "turbo_drying"),
    [
        # Fixed modes
        ("a83", (1, 2, 3, 4), False, (), False),
        ("a80", (1, 2, 3, 4), False, (), False),
        # Turbo drying, which goes by the type of the dock
        ("a137", (1, 2, 4), False, (239, 242, 243), True),
        ("a132", (1, 2, 4), False, (239, 242, 243), True),
        # Adjustable
        ("a370", (1, 2, 4, 3), True, (239, 242, 244, 247), False),
        ("a151", (1, 2, 4, 3), True, (239, 242, 244, 247), False),
        # Adjustable, and the current run is reported
        ("a260", (1, 2, 4, 3), True, (239, 242, 244, 247, 271, 272), False),
    ],
)
def test_each_group(
    model: str,
    modes: tuple[int, ...],
    adjustable: bool,
    extra_query: tuple[int, ...],
    turbo_drying: bool,
) -> None:
    features = features_of(f"roborock.wdv.{model}")

    assert features.modes == modes
    assert features.adjustable is adjustable
    assert not features.eco_suction
    assert not features.fast_estimate
    assert features.turbo_drying is turbo_drying
    assert features.program
    assert features.query == tuple(sorted(COMMON_QUERY + extra_query))


@pytest.mark.parametrize(
    "model", ["roborock.wdv.a999", "x", "", "roborock.wdv.a112", "roborock.wdv.a364"]
)
def test_unknown_and_unavailable_models_are_basic(model: str) -> None:
    assert features_of(model) == BASIC


@pytest.mark.parametrize(
    ("model", "code", "name"),
    [
        ("a194", 5, ("fast", None)),
        ("a194", 15, None),
        ("a132", 5, ("turbo", None)),
        ("a132", 15, ("fast", None)),
        ("a137", 5, ("turbo", None)),
        ("a370", 5, ("fast", None)),
        ("a194", 22, ("quiet", None)),
        ("a132", 13, ("deep", None)),
        ("a132", 30, ("minutes", 30)),
        ("a56", 120, ("minutes", 120)),
        ("a56", 360, ("minutes", 360)),
        ("a999", 5, ("fast", None)),
        ("a194", 7, None),
        ("a194", 29, None),
        ("a194", 361, None),
        ("a194", 0, None),
    ],
)
def test_drying_names(
    model: str, code: int, name: tuple[str, int | None] | None
) -> None:
    assert drying_name(features_of(f"roborock.wdv.{model}"), code) == name


def test_never_asks_private_data() -> None:
    assert not any(
        10005 in features_of(f"roborock.wdv.{suffix}").query for suffix in MODELS
    )


def test_clean_modes_agree_with_the_library() -> None:
    known = {mode.value for mode in DyadCleanMode} - {DyadCleanMode.unknown.value}

    assert {mode.value for mode in CleanMode} == known


@pytest.mark.parametrize(
    ("models", "auto", "steam", "fast", "limit"),
    [
        ("a55 a56 a61 a80 a81 a82 a83 a99 a107 a108 a137 a138", False, False, True, 10),
        ("a109 a110 a111 a132", False, False, True, 20),
        ("a365 a366 a367 a368 a369 a370", True, False, False, 10),
        (
            "a150 a151 a173 a174 a238 a251 a252 a341 a342 a398 a399 a400",
            True,
            False,
            True,
            15,
        ),
        ("a319 a320", False, False, True, 15),
        ("a319 a320", True, False, False, 25),
        ("a259 a260", False, False, True, 10),
        ("a259 a260", True, False, False, 15),
        ("a259 a260", True, False, True, 20),
        ("a194", True, False, True, 10),
        ("a194", False, True, True, 15),
        ("a193 a202 a299 a300 a362 a397", True, True, True, 10),
        ("a256 a257", True, True, False, 15),
        ("a256 a257", True, True, True, 20),
        ("a256 a257", False, True, True, 10),
        ("a321 a322 a356 a357 a393 a396", False, True, True, 15),
        ("a321 a322 a356 a357 a393 a396", True, False, False, 15),
        ("a321 a322 a356 a357 a393 a396", True, False, True, 20),
        ("a321 a322 a356 a357 a393 a396", True, True, True, 25),
        # What is not known counts as the value with the higher limit.
        ("a194", None, None, None, 15),
        ("a321", None, None, None, 25),
        ("a319", None, False, False, 25),
    ],
)
def test_battery_limit_of_a_self_clean(
    models: str,
    auto: bool | None,
    steam: bool | None,
    fast: bool | None,
    limit: int,
) -> None:
    for suffix in models.split():
        battery = features_of(f"roborock.wdv.{suffix}").battery
        assert battery is not None
        found = battery.for_self_clean(auto_dry=auto, steam=steam, fast=fast)
        assert found == limit, suffix


@pytest.mark.parametrize(
    ("models", "quiet", "fast"),
    [
        # Not checked: Combo, Halberd, Saber, Saber Plus, Dagger, Marvis.
        (
            "a55 a56 a61 a80 a81 a82 a83 a99 a107 a108 a137 a138 a109 a110 a111 a132 "
            "a365 a366 a367 a368 a369 a370",
            0,
            0,
        ),
        ("a150 a151 a173 a174 a238 a251 a252 a341 a342 a398 a399 a400", 15, 15),
        ("a319 a320", 15, 20),
        ("a259 a260", 10, 10),
        ("a194", 10, 10),
        ("a193 a202 a299 a300 a362 a397 a256 a257 a356 a357 a393", 5, 5),
        ("a321 a322 a396", 5, 10),
    ],
)
def test_battery_limit_of_a_drying(models: str, quiet: int, fast: int) -> None:
    for suffix in models.split():
        battery = features_of(f"roborock.wdv.{suffix}").battery
        assert battery is not None
        assert battery.for_drying(fast=False) == quiet, suffix
        assert battery.for_drying(fast=True) == fast, suffix
        assert battery.for_drying(fast=None) == max(quiet, fast), suffix


def test_a_limit_of_zero_is_not_checked() -> None:
    limits = BatteryLimits(self_clean=10)

    assert limits.for_self_clean(auto_dry=None, steam=None, fast=None) == 10
    assert limits.for_drying(fast=None) == 0


@pytest.mark.parametrize(
    ("model", "temperatures", "intensities", "pause"),
    [
        ("a56", (), (1, 2), True),
        ("a111", (1, 2, 3), (3, 1, 2), False),
        ("a138", (1, 2, 3), (3, 1, 2), False),
        ("a366", (1, 2, 3), (3, 1, 2), True),
        ("a151", (1, 3), (3, 1, 2), True),
        ("a320", (1, 3), (3, 1, 2), True),
        ("a260", (1, 3), (3, 1, 2), True),
        ("a194", (3, 4), (3, 1, 2), True),
        ("a202", (1, 3), (3, 1, 2), True),
    ],
)
def test_what_the_dock_program_offers(
    model: str,
    temperatures: tuple[int, ...],
    intensities: tuple[int, ...],
    pause: bool,
) -> None:
    features = features_of(f"roborock.wdv.{model}")

    assert features.temperatures == temperatures
    assert features.intensities == intensities
    assert features.pause is pause


@pytest.mark.parametrize(
    ("model", "dock", "info", "codes"),
    [
        ("a56", None, None, (60, 120, 180, 240, 300, 360)),
        ("a194", None, None, (5, 22)),
        ("a320", 2, 1, (5, 22)),
        ("a260", None, None, (5, 22)),
        ("a202", None, None, (5, 22)),
        ("a366", None, None, (30, 60, 90)),
        ("a111", 1, 1, (30, 60, 90)),
        ("a111", 2, 0, (5, 15)),
        ("a111", 2, 1, (5, 13, 15)),
        ("a138", 2, 1, (5, 13, 15)),
        ("a111", 2, None, (5, 15)),
        ("a111", None, 1, ()),
        ("a111", 0, 1, ()),
        ("a999", 2, 1, ()),
    ],
)
def test_drying_choices(
    model: str, dock: int | None, info: int | None, codes: tuple[int, ...]
) -> None:
    features = features_of(f"roborock.wdv.{model}")

    assert drying_choices(features, dock_type=dock, feature_info=info) == codes


def test_every_offered_model_has_limits_and_names_for_its_dryings() -> None:
    for suffix, model in MODELS.items():
        features = features_of(f"roborock.wdv.{suffix}")
        if not model.available:
            assert features == BASIC, suffix
            continue
        assert features.battery is not None, suffix
        codes = {
            code
            for dock in (None, 0, 1, 2)
            for code in drying_choices(features, dock_type=dock, feature_info=1)
        }
        assert codes, suffix
        assert all(drying_name(features, code) for code in codes), suffix


def test_a_basic_model_offers_no_dryings() -> None:
    assert drying_choices(BASIC, dock_type=2, feature_info=1) == ()


@pytest.mark.parametrize(
    ("models", "keys"),
    [
        (
            "a55 a56 a61 a80 a81 a82 a83 a107",
            "self_clean_docked auto_dry solution start_unlocked volume screen_off",
        ),
        ("a99 a108", "self_clean_docked auto_dry start_unlocked volume screen_off"),
        ("a109 a132", "self_clean_docked auto_dry start_unlocked volume"),
        (
            "a110 a111 a137 a138",
            "self_clean_docked auto_dry wheel_assist dirt_light start_unlocked volume",
        ),
        (
            "a150 a151 a173 a174 a238",
            "self_clean_docked solution wheel_assist volume",
        ),
        (
            "a251 a252 a319 a320 a341 a342 a398 a399 a400 a259 a260 a365 a366 a367 "
            "a368 a369 a370",
            "self_clean_docked auto_dry solution wheel_assist volume",
        ),
        (
            "a193 a194 a202 a256 a257 a299 a300 a321 a322 a356 a357 a362 a393 a396 "
            "a397",
            "self_clean_docked auto_dry solution wheel_assist dirt_light volume",
        ),
    ],
)
def test_the_settings_of_each_model(models: str, keys: str) -> None:
    for suffix in models.split():
        features = features_of(f"roborock.wdv.{suffix}")
        assert list(features.settings) == keys.split(), suffix


def test_the_table_of_settings_names_every_available_model() -> None:
    """The suffixes of the test above are those of the available models."""
    mark = test_the_settings_of_each_model.pytestmark[0]  # type: ignore[attr-defined]  # set by parametrize
    named = [suffix for models, _ in mark.args[1] for suffix in models.split()]

    assert sorted(named) == sorted(
        suffix for suffix, model in MODELS.items() if model.available
    )


@pytest.mark.parametrize(
    ("model", "light"),
    [("a202", (0, 1, 2)), ("a194", (0, 1)), ("a111", (0, 1))],
)
def test_the_choices_of_the_light(model: str, light: tuple[int, ...]) -> None:
    assert features_of(f"roborock.wdv.{model}").settings["dirt_light"] == light


def test_the_choices_of_the_settings() -> None:
    expected = {
        "self_clean_docked": (0, 1),
        "auto_dry": (0, 1),
        "solution": (0, 1, 2, 3),
        "wheel_assist": (1, 2, 3),
        "start_unlocked": (0, 1),
        "volume": None,
        "screen_off": None,
    }
    for suffix in MODELS:
        for key, choices in features_of(f"roborock.wdv.{suffix}").settings.items():
            if key != "dirt_light":
                assert choices == expected[key], (suffix, key)


def test_which_models_pair_the_suction() -> None:
    paired = (
        "a150 a151 a173 a174 a193 a194 a202 a238 a256 a257 a259 a260 a299 a300 a319 "
        "a320 a321 a322 a341 a342 a356 a357 a362 a393 a396 a397"
    )

    assert {
        suffix
        for suffix in MODELS
        if features_of(f"roborock.wdv.{suffix}").paired_suction
    } == set(paired.split())
    for suffix in ("a56", "a111", "a251", "a366", "a999"):
        assert not features_of(f"roborock.wdv.{suffix}").paired_suction, suffix


@pytest.mark.parametrize(
    ("model", "added"),
    [
        ("a56", {221, 222, 226, 227, 228, 238}),
        ("a99", {221, 222, 226, 227, 228}),
        ("a109", {221, 222}),
        ("a111", {221, 222, 240, 241}),
        ("a150", {208, 221, 238, 241, 245}),
        ("a251", {221, 238, 241}),
        ("a366", {221, 238, 241}),
        ("a260", {208, 221, 238, 241, 245}),
        ("a194", {208, 221, 238, 240, 241, 245}),
        ("a202", {208, 221, 238, 240, 241, 245}),
    ],
)
def test_what_the_first_query_gained(model: str, added: set[int]) -> None:
    features = features_of(f"roborock.wdv.{model}")

    assert set(features.first_query) - set(features.query) == added
    assert set(features.query) <= set(features.first_query)
    assert list(features.first_query) == sorted(set(features.first_query))


@pytest.mark.parametrize(
    ("model", "extra"),
    [
        ("a56", ()),
        ("a99", ()),
        ("a109", (239, 242, 243)),
        ("a111", (239, 242, 243)),
        ("a150", (239, 242, 244, 247)),
        ("a251", (239, 242, 244, 247)),
        ("a366", (239, 242, 244, 247)),
        ("a260", (239, 242, 244, 247, 271, 272)),
        ("a194", (239, 242, 244, 247, 271, 272)),
        ("a202", (239, 242, 244, 247, 271, 272)),
    ],
)
def test_the_query_is_that_of_before(model: str, extra: tuple[int, ...]) -> None:
    features = features_of(f"roborock.wdv.{model}")

    assert features.query == tuple(sorted(COMMON_QUERY + extra))


def test_the_first_query_never_asks_private_data() -> None:
    assert not any(
        10005 in features_of(f"roborock.wdv.{suffix}").first_query for suffix in MODELS
    )
