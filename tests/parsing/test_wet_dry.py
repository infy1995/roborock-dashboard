"""The values, phases and parts of a wet-dry vacuum."""

from __future__ import annotations

import pytest
from roborock.roborock_message import RoborockDyadDataProtocol

from custom_components.roborock_dashboard.parsing.wet_dry import (
    PART_LIFE_MINUTES,
    Phase,
    WetDryDp,
    clean_values,
    has_feature,
    percent_left,
    phase_of,
    shows_percent,
)


@pytest.mark.parametrize(
    ("code", "phase"),
    [
        (0, Phase.UNKNOWN),
        (1, Phase.CLEANING),
        (2, Phase.OFF_DOCK),
        (3, Phase.DOCKED),
        (4, Phase.SELF_CLEANING),
        (5, Phase.SELF_CLEANING),
        (6, Phase.SELF_CLEANING),
        (7, Phase.SELF_CLEANING),
        (8, Phase.SELF_CLEANING),
        (9, Phase.DRYING),
        (10, Phase.DRYING),
        (11, Phase.DRYING),
        (12, Phase.SCHEDULED),
        (13, Phase.SELF_CLEAN_PAUSED),
        (14, Phase.HANDHELD),
        (15, Phase.COMBO),
        (16, Phase.UNKNOWN),
    ],
)
def test_phase_of(code: int, phase: Phase) -> None:
    assert phase_of(code) is phase


def test_a_bad_value_drops_only_itself() -> None:
    assert clean_values(
        {201: "3", 209: None, 216: True, 205: 1.5, 214: 60, 9999: 1}
    ) == {WetDryDp.STATUS: 3, WetDryDp.MESH_LEFT: 60}


@pytest.mark.parametrize("value", ["", "-1", "1.5", " 3", "²", "9" * 5000, [3], {}])
def test_a_string_that_is_no_decimal_number_is_dropped(value: object) -> None:
    assert clean_values({201: value}) == {}


def test_a_number_that_is_too_long_is_dropped() -> None:
    """The same bound for an integer as for a string."""
    longest = 10**18 - 1
    for value in (longest, str(longest)):
        assert clean_values({201: value}) == {WetDryDp.STATUS: longest}
    assert clean_values({201: -longest}) == {WetDryDp.STATUS: -longest}
    for bad in (10**18, -(10**18), str(10**18), 1 << 70):
        assert clean_values({201: bad, 209: 5}) == {WetDryDp.POWER: 5}


@pytest.mark.parametrize(
    ("used", "left"), [(0, 100), (3600, 40), (5999, 1), (6000, 0), (7000, 0)]
)
def test_percent_left(used: int, left: int) -> None:
    assert PART_LIFE_MINUTES == 6000
    assert percent_left(used) == left


def test_names_agree_with_the_library() -> None:
    # The library's ``name`` is the member's name in lower case.
    library = {member.value: member.name for member in RoborockDyadDataProtocol}
    for dp in WetDryDp:
        if dp.value in library:
            assert dp.name.lower() == library[dp.value]
    # The ones the library does not have, as the module says.
    assert [dp for dp in WetDryDp if dp.value not in library] == [
        WetDryDp.SELF_CLEAN_PROGRESS,
        WetDryDp.START_ALLOWED,
    ]


@pytest.mark.parametrize(
    ("dp", "number"),
    [
        (WetDryDp.SELF_CLEAN_LEVEL, 203),
        (WetDryDp.WARM_LEVEL, 204),
        (WetDryDp.MESH_RESET, 218),
        (WetDryDp.BRUSH_RESET, 219),
        (WetDryDp.DOCK_TYPE, 243),
        (WetDryDp.START_ALLOWED, 276),
    ],
)
def test_the_data_points_of_the_dock(dp: WetDryDp, number: int) -> None:
    assert dp == number
    assert clean_values({number: "1"}) == {dp: 1}


@pytest.mark.parametrize(
    ("feature_info", "bit", "has"),
    [
        (None, 0, None),
        (None, 10, None),
        (0, 0, False),
        (1, 0, True),
        (2, 0, False),
        (1 << 10, 10, True),
        (1 << 10, 6, False),
    ],
)
def test_has_feature(feature_info: int | None, bit: int, has: bool | None) -> None:
    assert has_feature(feature_info, bit) is has


@pytest.mark.parametrize(
    ("feature_info", "shows"), [(None, None), (0, False), (2, True), (1, False)]
)
def test_shows_percent(feature_info: int | None, shows: bool | None) -> None:
    assert shows_percent(feature_info) is shows
