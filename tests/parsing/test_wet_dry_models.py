"""Which wet-dry vacuum a model is, and what it has."""

from __future__ import annotations

import pytest
from roborock.data.dyad.dyad_code_mappings import DyadCleanMode

from custom_components.roborock_dashboard.parsing.wet_dry_models import (
    MODELS,
    CleanMode,
    WetDryFeatures,
    WetDryGroup,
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
)
COMMON_QUERY = (201, 205, 206, 207, 212, 213, 223, 225, 235, 237)
FIXED = WetDryGroup.FIXED_MODES
TURBO = WetDryGroup.TURBO_DRYING
ADJUSTABLE = WetDryGroup.ADJUSTABLE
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
    "a365": (ADJUSTABLE, True),
    "a366": (ADJUSTABLE, True),
    "a367": (ADJUSTABLE, True),
    "a368": (ADJUSTABLE, True),
    "a369": (ADJUSTABLE, True),
    "a370": (ADJUSTABLE, True),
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
        # Turbo drying
        ("a137", (1, 2, 4), False, (239, 242), True),
        ("a132", (1, 2, 4), False, (239, 242), True),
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
