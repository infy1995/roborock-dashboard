"""The settings of each room: the robot's table, its values and what a change writes.

The values are made up; the shape of the table and the rules are the app's
(compared with the app plugin).
"""

from __future__ import annotations

import dataclasses
import json
from typing import Any

import pytest

from custom_components.roborock_dashboard.parsing.clean_modes import (
    AppMode,
    CleanModeFeatures,
    CleanModeUnsupported,
    get_app_modes,
)
from custom_components.roborock_dashboard.parsing.room_settings import (
    RoomTable,
    RoomValues,
    changed_table,
    check_values,
    holds_changes,
    parse_room_settings,
    room_defaults,
    room_modes,
    room_options,
    room_start,
    segment_of,
    table_version,
    values_of,
)
from tests.parsing.test_clean_modes import SAROS_10R, SLIDER

# Named water levels instead of the slider, no vac then mop.
LEVELS = dataclasses.replace(
    SAROS_10R,
    is_water_slide_mode_supported=False,
    is_clean_then_mop_mode_supported=False,
)
# Routes, but no shake mop: the app offers no choice of them.
FIXED_ROUTE = dataclasses.replace(LEVELS, is_shake_mop_set_supported=False)
NO_ROUTES = dataclasses.replace(FIXED_ROUTE, is_clean_route_setting_supported=False)


def entry(segment: int, fan: int, water: int, **more: object) -> dict[str, Any]:
    return {
        "segment": segment,
        "fan_power": fan,
        "water_box_mode": water,
        "mop_mode": 300,
        "repeat": 1,
        "seq_type": 0,
    } | more


def answer() -> list[dict[str, Any]]:
    """Six rooms; 2 has a field we do not know, 6 is a room of no map."""
    return [
        entry(1, 103, 235),
        entry(2, 102, 200, wash_hint=[1, {"b": 2, "a": None}]),
        entry(3, 104, 245, repeat=2),
        entry(4, 105, 225, mop_mode=303),
        entry(5, 102, 235, seq_type=1),
        entry(6, 108, 235),
    ]


def parsed(response: object | None = None, *, routes: bool = True) -> RoomTable:
    return parse_room_settings(
        answer() if response is None else response, routes=routes
    )


# The answer of the robot


def test_parse_keeps_every_entry_as_read() -> None:
    table = parsed()
    assert json.dumps(table) == json.dumps(answer())
    assert [segment_of(item) for item in table] == [1, 2, 3, 4, 5, 6]


def test_parse_accepts_an_empty_table() -> None:
    assert parsed([]) == ()


def test_parse_accepts_missing_passes_and_sequence() -> None:
    bare = {"segment": 1, "fan_power": 102, "water_box_mode": 235, "mop_mode": 300}
    table = parsed([bare])
    assert table == (bare,)
    assert values_of(table[0], SAROS_10R) == RoomValues("vac_and_mop", 102, 235, 300, 1)


@pytest.mark.parametrize("response", [None, "ok", {"segment": 1}, ["ok"], [answer()]])
def test_parse_refuses_another_shape(response: object) -> None:
    with pytest.raises(ValueError, match="not a list of rooms"):
        parse_room_settings(response, routes=True)


def test_parse_refuses_a_room_twice() -> None:
    with pytest.raises(ValueError, match="twice"):
        parsed([entry(1, 102, 235), entry(1, 103, 235)])


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("segment", 0),
        ("segment", True),
        ("segment", "1"),
        ("segment", None),
        ("fan_power", True),
        ("fan_power", None),
        ("water_box_mode", "235"),
        ("water_box_mode", None),
        ("mop_mode", None),
        ("repeat", None),
        ("repeat", True),
        ("seq_type", "0"),
        ("seq_type", False),
    ],
)
def test_parse_refuses_a_bad_field(field: str, value: object) -> None:
    with pytest.raises(ValueError, match=f"^a bad {field} of a room$"):
        parsed([entry(1, 102, 235) | {field: value}])


@pytest.mark.parametrize("field", ["segment", "fan_power", "water_box_mode"])
@pytest.mark.parametrize("routes", [True, False])
def test_parse_refuses_a_missing_field(field: str, routes: bool) -> None:
    item = entry(1, 102, 235)
    del item[field]
    with pytest.raises(ValueError, match=field):
        parsed([item], routes=routes)


def test_parse_wants_the_route_only_on_a_robot_with_routes() -> None:
    item = entry(1, 102, 235)
    del item["mop_mode"]
    with pytest.raises(ValueError, match="mop_mode"):
        parsed([item])
    assert parsed([item], routes=False) == (item,)


@pytest.mark.parametrize("routes", [True, False])
@pytest.mark.parametrize(
    ("field", "code"),
    [
        ("fan_power", 106),
        ("fan_power", 110),
        ("water_box_mode", 204),
        ("water_box_mode", 209),
        ("mop_mode", 302),
        ("mop_mode", 306),
    ],
)
def test_parse_refuses_the_code_of_a_mode(field: str, code: int, routes: bool) -> None:
    with pytest.raises(ValueError, match=f"^the code of a mode as {field} of a room$"):
        parsed([entry(1, 102, 235) | {field: code}], routes=routes)


# The version


def test_version_ignores_only_the_order_of_the_entries() -> None:
    version = table_version(parsed())
    assert len(version) == 16
    assert int(version, 16) >= 0
    assert table_version(parsed(answer()[::-1])) == version
    fields_turned = [dict(reversed(item.items())) for item in answer()]
    assert table_version(parsed(fields_turned)) == version


def test_version_follows_every_field_and_room() -> None:
    changed = answer()
    changed[2]["repeat"] = 1
    unknown = answer()
    unknown[1]["wash_hint"][1]["b"] = 3
    tables = [answer(), changed, unknown, answer()[:-1], []]
    assert len({table_version(parsed(table)) for table in tables}) == len(tables)


# The values


def test_values_of_the_rooms() -> None:
    assert [values_of(item, SAROS_10R) for item in parsed()] == [
        RoomValues("vac_and_mop", 103, 235, 300, 1),
        RoomValues("vacuum", 102, 200, 300, 1),
        RoomValues("vac_and_mop", 104, 245, 300, 2),
        RoomValues("mop", 105, 225, 303, 1),
        RoomValues("vac_then_mop", 102, 235, 300, 1),
        RoomValues("vac_and_mop", 108, 235, 300, 1),
    ]


def test_values_have_no_route_on_a_robot_without_routes() -> None:
    item = parsed([entry(1, 102, 202)], routes=False)[0]
    assert values_of(item, NO_ROUTES) == RoomValues("vac_and_mop", 102, 202, None, 1)


def test_values_of_codes_of_no_mode() -> None:
    item = parsed([entry(1, 999, 235)])[0]
    assert values_of(item, SAROS_10R) == RoomValues(None, 999, 235, 300, 1)


def test_modes_are_the_apps_without_the_two_that_set_everything() -> None:
    assert {"custom", "smart_mode"} <= set(get_app_modes(SAROS_10R))
    assert room_modes(SAROS_10R) == ("vac_then_mop", "vac_and_mop", "mop", "vacuum")
    assert room_modes(LEVELS) == ("vac_and_mop", "mop", "vacuum")


@pytest.mark.parametrize(
    ("features", "mode", "expected"),
    [
        (SAROS_10R, "vac_and_mop", (102, 235, 300, 1)),
        (SAROS_10R, "vac_then_mop", (102, 235, 300, 1)),
        (SAROS_10R, "mop", (105, 235, 300, 1)),
        (SAROS_10R, "vacuum", (102, 200, 300, 1)),
        (LEVELS, "vac_and_mop", (102, 202, 300, 1)),
        (LEVELS, "mop", (105, 202, 300, 1)),
        (FIXED_ROUTE, "vac_and_mop", (102, 202, 300, 1)),
        (FIXED_ROUTE, "vacuum", (102, 200, 300, 1)),
        (NO_ROUTES, "vac_and_mop", (102, 202, None, 1)),
        (NO_ROUTES, "vacuum", (102, 200, None, 1)),
    ],
)
def test_defaults(
    features: CleanModeFeatures,
    mode: AppMode,
    expected: tuple[int, int, int | None, int],
) -> None:
    values = room_defaults(mode, features)
    assert values == RoomValues(mode, *expected)
    assert check_values(values, None, features)


@pytest.mark.parametrize(
    ("features", "mode"),
    [(SAROS_10R, "custom"), (SAROS_10R, "smart_mode"), (LEVELS, "vac_then_mop")],
)
def test_no_defaults_for_a_mode_a_room_cannot_have(
    features: CleanModeFeatures, mode: AppMode
) -> None:
    with pytest.raises(CleanModeUnsupported):
        room_defaults(mode, features)


def test_options_with_the_slider() -> None:
    assert room_options("fan", "vac_and_mop", SAROS_10R) == (101, 102, 103, 104)
    assert room_options("fan", "vacuum", SAROS_10R) == (101, 102, 103, 104, 108)
    assert room_options("fan", "mop", SAROS_10R) == ()
    assert room_options("water", "mop", SAROS_10R) == tuple(SLIDER)
    assert room_options("water", "vacuum", SAROS_10R) == ()
    assert room_options("route", "vac_and_mop", SAROS_10R) == (304, 300)
    assert room_options("route", "mop", SAROS_10R) == (304, 300, 301, 303)
    assert room_options("passes", "vac_and_mop", SAROS_10R) == (1, 2)
    assert room_options("passes", "vac_then_mop", SAROS_10R) == (1,)


def test_options_without_the_slider_or_the_shake_mop() -> None:
    assert room_options("water", "vac_and_mop", LEVELS) == (201, 202, 203)
    assert room_options("route", "vac_and_mop", FIXED_ROUTE) == ()
    assert room_options("route", "vac_and_mop", NO_ROUTES) == ()


# What a change may hold


def test_check_takes_a_value_not_offered_only_unchanged_in_the_same_mode() -> None:
    before = RoomValues("vac_and_mop", 108, 235, 300, 1)
    assert not check_values(before, None, SAROS_10R)
    assert check_values(before, before, SAROS_10R)
    assert check_values(dataclasses.replace(before, water=240), before, SAROS_10R)
    other = dataclasses.replace(before, fan=104)
    assert not check_values(before, other, SAROS_10R)
    elsewhere = RoomValues("vacuum", 108, 200, 300, 1)
    assert not check_values(before, elsewhere, SAROS_10R)


@pytest.mark.parametrize(
    ("features", "values"),
    [
        (SAROS_10R, RoomValues("vac_and_mop", 102, 202, 300, 1)),
        (SAROS_10R, RoomValues("vac_and_mop", 102, 235, 303, 1)),
        (SAROS_10R, RoomValues("vac_and_mop", 102, 235, None, 1)),
        (SAROS_10R, RoomValues("vac_and_mop", 102, 235, 300, 3)),
        (SAROS_10R, RoomValues("vac_then_mop", 102, 235, 300, 2)),
        (SAROS_10R, RoomValues("mop", 102, 235, 300, 1)),
        (SAROS_10R, RoomValues("vacuum", 102, 235, 300, 1)),
        (FIXED_ROUTE, RoomValues("vac_and_mop", 102, 202, 304, 1)),
        (NO_ROUTES, RoomValues("vac_and_mop", 102, 202, 300, 1)),
    ],
)
def test_check_refuses_a_value_the_mode_does_not_have(
    features: CleanModeFeatures, values: RoomValues
) -> None:
    assert not check_values(values, None, features)


@pytest.mark.parametrize(
    ("features", "values"),
    [
        (SAROS_10R, RoomValues("custom", 106, 204, 302, 1)),
        (SAROS_10R, RoomValues("smart_mode", 110, 209, 306, 1)),
        (SAROS_10R, RoomValues(None, 102, 235, 300, 1)),
        (LEVELS, RoomValues("vac_then_mop", 102, 202, 300, 1)),
    ],
)
def test_check_refuses_a_mode_a_room_cannot_have(
    features: CleanModeFeatures, values: RoomValues
) -> None:
    assert not check_values(values, values, features)


# What a change writes


def test_change_of_one_room_leaves_the_others_as_read() -> None:
    values = RoomValues("vac_then_mop", 103, 240, 304, 1)
    table = changed_table(parsed(), {3: values}, SAROS_10R, passes=True)
    others = [item for item in answer() if item["segment"] != 3]
    assert json.dumps(table[:-1]) == json.dumps(others)
    assert table[-1] == entry(3, 103, 240, mop_mode=304, seq_type=1)


def test_changed_rooms_go_last_by_id_and_keep_unknown_fields() -> None:
    vacuum = RoomValues("vacuum", 104, 200, 300, 2)
    table = changed_table(
        parsed(), {9: vacuum, 2: vacuum, 5: vacuum}, SAROS_10R, passes=True
    )
    assert [item["segment"] for item in table] == [1, 3, 4, 6, 2, 5, 9]
    assert table[4] == answer()[1] | {"fan_power": 104, "repeat": 2}
    # It was vac then mop.
    assert table[5] == entry(5, 104, 200, repeat=2)
    assert table[6] == entry(9, 104, 200, repeat=2)


def test_change_writes_only_the_fields_the_robot_has() -> None:
    changes = {1: RoomValues("vac_and_mop", 103, 203, None, 2)}
    assert changed_table((), changes, NO_ROUTES, passes=False) == [
        {"segment": 1, "fan_power": 103, "water_box_mode": 203}
    ]


def test_holds_changes_wants_each_field_written() -> None:
    changes = {
        3: RoomValues("vac_then_mop", 103, 240, 304, 1),
        9: RoomValues("vacuum", 104, 200, 300, 2),
    }
    written = changed_table(parsed(), changes, SAROS_10R, passes=True)
    # Another room or a field of the robot's own does not count.
    later = [item | {"new": 1} for item in written if item["segment"] != 1]
    assert holds_changes(parsed(later), changes, SAROS_10R, passes=True)
    assert not holds_changes(parsed(), changes, SAROS_10R, passes=True)
    assert not holds_changes(parsed(written[:-1]), changes, SAROS_10R, passes=True)
    for field in ("fan_power", "water_box_mode", "mop_mode", "repeat", "seq_type"):
        last = written[-1] | {field: 7}
        other = parsed([*written[:-1], last])
        assert not holds_changes(other, changes, SAROS_10R, passes=True), field


def test_holds_changes_reads_a_field_left_out_as_the_values_do() -> None:
    changes = {3: RoomValues("vac_and_mop", 104, 245, 300, 1)}
    bare = entry(3, 104, 245)
    del bare["repeat"], bare["seq_type"]
    assert values_of(bare, SAROS_10R) == changes[3]
    assert holds_changes(parsed([bare]), changes, SAROS_10R, passes=True)
    twice = {3: dataclasses.replace(changes[3], passes=2)}
    assert not holds_changes(parsed([bare]), twice, SAROS_10R, passes=True)
    then = {3: RoomValues("vac_then_mop", 104, 245, 300, 1)}
    assert not holds_changes(parsed([bare]), then, SAROS_10R, passes=True)


def test_holds_changes_ignores_passes_that_were_not_written() -> None:
    changes = {3: RoomValues("vac_and_mop", 104, 245, 300, 1)}
    assert holds_changes(parsed(), changes, SAROS_10R, passes=False)
    assert not holds_changes(parsed(), changes, SAROS_10R, passes=True)


# A start


def test_start_of_rooms_goes_in_the_order_given_with_each_entry_as_read() -> None:
    table = parsed([entry(1, 103, 235, hint=7), entry(2, 102, 200)])

    start = room_start(table, [2, 1], SAROS_10R, order_mode=0, repeat=2)

    places = start.pop("data")
    assert start == {
        "auto_dustCollection": 1,
        "auto_dry": 1,
        "is_new_clean": 1,
        "clean_order_mode": 0,
        "repeat": 2,
    }
    assert isinstance(places, list)
    for place, own in zip(places, (table[1], table[0]), strict=True):
        rest = {key: value for key, value in own.items() if key != "segment"}
        assert place == {**rest, "id": own["segment"], "need_wash": 1, "wash_mode": 2}
    # The table is that of the robot's answer, which stays as it was.
    assert [one["segment"] for one in table] == [1, 2]


def test_start_does_not_let_an_entry_replace_what_the_start_says() -> None:
    odd = entry(1, 103, 235, id=9, need_wash=0, wash_mode=0)

    start = room_start(parsed([odd]), [1], SAROS_10R, order_mode=1, repeat=1)

    [place] = start["data"]  # type: ignore[misc]
    assert (place["id"], place["need_wash"], place["wash_mode"]) == (1, 1, 2)


def test_start_of_a_room_without_settings_uses_the_defaults() -> None:
    fixed = {"need_wash": 1, "wash_mode": 2, "seq_type": 0, "repeat": 1}
    fixed |= {"mop_type": -1, "mop_power": -1}
    for features, water, route in (
        (SAROS_10R, 235, {"mop_mode": 300}),
        (LEVELS, 202, {"mop_mode": 300}),
        (NO_ROUTES, 202, {}),
    ):
        start = room_start((), [4], features, order_mode=1, repeat=1)
        assert start["data"] == [
            {"id": 4, "fan_power": 102, "water_box_mode": water, **route, **fixed}
        ]
