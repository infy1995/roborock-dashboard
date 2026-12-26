"""The settings suggested for each room, on made-up homes.

A clean is written as the timeline tells it: the suction, the water and the route
without their hundreds (4 is Max, 0 no water, 2 medium).
"""

from __future__ import annotations

import dataclasses
import random
from collections.abc import Iterable, Mapping
from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    CleanTimelineEvent,
    CleanTimelineEventType,
    RoomPass,
)
from custom_components.roborock_dashboard.parsing.clean_modes import CleanModeFeatures
from custom_components.roborock_dashboard.parsing.room_settings import (
    RoomValues,
    check_values,
)
from custom_components.roborock_dashboard.room_advice import (
    GOALS,
    Advice,
    AdviceInput,
    Goal,
    PastClean,
    Reason,
    RoomAdvice,
    past_clean,
    room_advice,
)
from tests.parsing.test_clean_modes import SAROS_10R

LEVELS = dataclasses.replace(SAROS_10R, is_water_slide_mode_supported=False)
TODAY = date(2026, 6, 30)
WARSAW = ZoneInfo("Europe/Warsaw")
WOOD, TILE = 3, 4
BEDROOM, HALL, DINING, KITCHEN, BATHROOM, STUDY = 1, 8, 13, 14, 15, 9
# How many random homes a suggestion is tried on.
HOMES = 600
# How many cleans with it, and after which it is looked at, from 0.
STEPS = 45
LOOKED_AT = (0, 2, 6, 11, 20, 31, 44)
# On how many homes and in how many turns rooms leave the history.
LEAVING_HOMES, PHASES = 150, 6
# Rooms of the test home; the living room is an ordinary one.
LIVING, OTHER = 1, 2


def run(room: int, **changes: Any) -> RoomPass:
    """A finished pass of a room: balanced, medium water, standard route, once."""
    item = RoomPass(room, 600, True, fan=2, water=2, route=0, passes=1, kind=None)
    return dataclasses.replace(item, **changes)


def cleans(count: int, *passes: RoomPass, first: int = 0) -> list[PastClean]:
    return [PastClean(first + number, passes) for number in range(count)]


def home(past: Iterable[PastClean] = (), **changes: Any) -> AdviceInput:
    """A home of two rooms of the same size, on tiles, without anything known."""
    given = AdviceInput(
        rooms={LIVING: 1000, OTHER: 1000},
        floors={LIVING: TILE, OTHER: TILE},
        cleans=list(past),
        since={},
        visit_days={},
        ever_days={},
        untold_days=[],
        zone=WARSAW,
        today=TODAY,
        own={},
        features=LEVELS,
        keeps_passes=True,
    )
    return dataclasses.replace(given, **changes)


def of(advice: Advice, room: int = OTHER) -> RoomAdvice:
    [found] = [item for item in advice.rooms if item.id == room]
    return found


def values(advice: Advice, room: int = OTHER, goal: Goal = "usual") -> RoomValues:
    return of(advice, room).goals[goal][0]


def reasons(
    advice: Advice, room: int = OTHER, goal: Goal = "usual"
) -> tuple[Reason, ...]:
    return of(advice, room).goals[goal][1]


def codes(advice: Advice, room: int = OTHER, goal: Goal = "usual") -> list[str]:
    return [reason.code for reason in reasons(advice, room, goal)]


def own_passes(passes: int) -> Reason:
    return Reason("own", {"passes": passes})


def days_ago(*days: int) -> list[date]:
    return [TODAY - timedelta(days=day) for day in days]


def on(day: date) -> int:
    """The begin of a clean on a day."""
    return int(datetime.combine(day, time(12), WARSAW).timestamp())


# Every ten days: cleaned rarely.
RARELY = days_ago(1, 11, 21)
BASIC, DRY = Reason("basic"), Reason("dry")
DRY_ROOM = RoomValues("vacuum", 102, 200, 300, 1)


# The usual of the home


def test_a_home_without_a_past_gets_the_basic_settings() -> None:
    advice = room_advice(home())

    assert advice.usual == {}
    assert [room.id for room in advice.rooms] == [LIVING, OTHER]
    both = RoomValues("vac_and_mop", 102, 202, 300, 1)
    assert of(advice).goals == {
        "quick": (both, (BASIC,)),
        "usual": (both, (BASIC,)),
        "thorough": (dataclasses.replace(both, passes=2), (BASIC,)),
    }
    assert (of(advice).kind, of(advice).floor) == (None, "tile")
    assert (of(advice).dry, of(advice).wet) == (None, None)


def test_the_usual_is_what_most_passes_had() -> None:
    past = cleans(3, run(LIVING, fan=4, water=3, route=4, passes=2))
    past += cleans(2, run(LIVING, fan=1, water=1, passes=1))

    advice = room_advice(home(past))

    assert advice.usual == {"fan": 104, "water": 203, "route": 304, "passes": 2}
    assert values(advice) == RoomValues("vac_and_mop", 104, 203, 304, 2)
    assert codes(advice) == ["usual"]


def test_a_value_needs_sixty_percent_and_three_cleans() -> None:
    strong, weak = run(LIVING, fan=4), run(LIVING, fan=1)

    # 3 of 5 are enough, 3 of 6 are not, nor are many passes of two cleans.
    assert room_advice(home(cleans(3, strong) + cleans(2, weak))).usual["fan"] == 104
    assert "fan" not in room_advice(home(cleans(3, strong) + cleans(3, weak))).usual
    assert "fan" not in room_advice(home(cleans(2, *[strong] * 5))).usual


def test_each_setting_is_found_on_its_own() -> None:
    past = [
        PastClean(number, (run(LIVING, fan=4, water=water, passes=None, route=None),))
        for number, water in enumerate([1, 2, 3, 1, 2, 3])
    ]

    advice = room_advice(home(past))

    assert advice.usual == {"fan": 104}
    assert values(advice) == RoomValues("vac_and_mop", 104, 202, 300, 1)


@pytest.mark.parametrize(
    "item",
    [
        run(LIVING, finished=False),
        run(77),
        run(LIVING, kind=KITCHEN),
        run(LIVING, fan=None, water=None, route=None, passes=None),
        # The codes of Customize and SmartPlan, and no suction at all (mopping only).
        run(LIVING, fan=6, water=4, route=2, passes=0),
        run(LIVING, fan=10, water=9, route=6, passes=3),
        run(LIVING, fan=5, water=7, route=1, passes=None),
    ],
)
def test_what_says_nothing_of_the_usual(item: RoomPass) -> None:
    assert room_advice(home(cleans(5, item))).usual == {}


def test_a_skipped_room_says_nothing_of_the_usual() -> None:
    # The robot ends the room and then tells the skip.
    past = [PastClean(n, (run(LIVING, fan=4),), frozenset({LIVING})) for n in range(5)]

    assert room_advice(home(past)).usual == {}
    assert of(room_advice(home(past)), LIVING).wet is None


def test_max_plus_counts_as_max_only_where_it_is_offered() -> None:
    plus = run(LIVING, fan=8, water=0, route=None, passes=None)
    dry = {LIVING: RoomValues("vacuum", 108, 200, 300, 1)}
    wet = {LIVING: RoomValues("vac_then_mop", 102, 202, 300, 1)}

    assert room_advice(home(cleans(3, plus), own=dry)).usual == {"fan": 104}
    assert room_advice(home(cleans(3, plus), own=wet)).usual == {}


@pytest.mark.parametrize(
    ("water", "expected"),
    [
        *((1, 225), (2, 235), (3, 245), (8, 245)),
        *((21, 225), (25, 225), (30, 225), (31, 235), (35, 235)),
        *((41, 245), (45, 245), (50, 245)),
    ],
)
def test_the_water_of_a_slider_goes_by_its_level(water: int, expected: int) -> None:
    past = cleans(3, run(LIVING, water=water))

    advice = room_advice(home(past, features=SAROS_10R))

    assert advice.usual["water"] == expected
    assert values(advice).water == expected


# The kind of a room


@pytest.mark.parametrize(
    ("kind", "name", "fan", "water", "moved"),
    [
        (BEDROOM, "bedroom", 101, 201, {"fan": 101, "water": 201}),
        (2, "bedroom", 101, 201, {"fan": 101, "water": 201}),
        (3, "bedroom", 101, 201, {"fan": 101, "water": 201}),
        (HALL, "hall", 103, 202, {"fan": 103}),
        (DINING, "dining", 103, 203, {"fan": 103, "water": 203}),
        (KITCHEN, "kitchen", 103, 203, {"fan": 103, "water": 203}),
        (BATHROOM, "bathroom", 102, 203, {"water": 203}),
        (STUDY, None, 102, 202, None),
        (6, None, 102, 202, None),
        (99, None, 102, 202, None),
    ],
)
def test_a_kind_moves_the_settings_by_a_step(
    kind: int, name: str | None, fan: int, water: int, moved: dict[str, int] | None
) -> None:
    advice = room_advice(home(cleans(1, run(OTHER, kind=kind))))

    assert of(advice).kind == name
    for goal in GOALS:
        found = values(advice, goal=goal)
        assert (found.fan, found.water) == (fan, water)
        assert reasons(advice, goal=goal) == (
            (BASIC,) if moved is None else (Reason("kind", moved),)
        )


def test_the_newest_start_that_names_a_kind_decides_it() -> None:
    past = [
        PastClean(30, (run(OTHER, kind=None),)),
        PastClean(20, (run(OTHER, kind=HALL), run(OTHER, kind=KITCHEN))),
        PastClean(10, (run(OTHER, kind=BEDROOM),)),
    ]

    assert of(room_advice(home(past))).kind == "kitchen"


def test_in_a_home_of_max_a_bedroom_is_a_step_down_and_a_kitchen_stays() -> None:
    strong = run(LIVING, fan=4, water=3, passes=2)
    past = cleans(3, strong, run(OTHER, kind=BEDROOM), run(3, kind=KITCHEN))
    rooms = {LIVING: 1000, OTHER: 1000, 3: 1000}

    advice = room_advice(home(past, rooms=rooms, floors=dict.fromkeys(rooms, TILE)))

    assert values(advice) == RoomValues("vac_and_mop", 103, 202, 300, 2)
    assert reasons(advice) == (Reason("kind", {"fan": 103, "water": 202}),)
    # Nothing was moved in the kitchen, so its kind is no reason.
    assert values(advice, 3) == RoomValues("vac_and_mop", 104, 203, 300, 2)
    assert codes(advice, 3) == ["usual"]


def test_a_bedroom_never_gets_less_than_the_least() -> None:
    weak = run(LIVING, fan=1, water=1)

    advice = room_advice(home(cleans(3, weak, run(OTHER, kind=BEDROOM))))

    assert values(advice) == RoomValues("vac_and_mop", 101, 201, 300, 1)
    assert codes(advice) == ["usual"]


# The floor


@pytest.mark.parametrize(
    ("code", "floor", "water"),
    [(WOOD, "wood", 202), (TILE, "tile", 203), (9, None, 202), (None, None, 202)],
)
def test_much_water_goes_on_tiles_only(
    code: int | None, floor: str | None, water: int
) -> None:
    floors = {} if code is None else {OTHER: code}

    advice = room_advice(home(cleans(1, run(OTHER, kind=KITCHEN)), floors=floors))

    assert of(advice).floor == floor
    assert values(advice).water == water
    # The kind is a reason for the suction alone where the floor held back the water.
    assert reasons(advice) == (
        (Reason("kind", {"fan": 103, "water": 203}),)
        if floor == "tile"
        else (Reason("kind", {"fan": 103}), Reason("floor", {"water": 202}))
    )


def test_the_floor_holds_back_the_usual_too() -> None:
    advice = room_advice(home(cleans(3, run(LIVING, water=3)), floors={LIVING: TILE}))

    assert advice.usual["water"] == 203
    assert (values(advice, LIVING).water, values(advice).water) == (203, 202)
    assert reasons(advice) == (Reason("floor", {"water": 202}),)


def test_a_room_without_tiles_speaks_for_medium_water_at_most() -> None:
    advice = room_advice(home(cleans(3, run(LIVING, water=3)), floors={LIVING: WOOD}))

    assert advice.usual["water"] == 202


MIXED = {LIVING: TILE, OTHER: WOOD}


@pytest.mark.parametrize(("tiles", "wood"), [(3, 2), (3, 1), (1, 2), (2, 1)])
def test_tiles_and_other_floors_tell_their_water_apart(tiles: int, wood: int) -> None:
    past = cleans(3, run(LIVING, water=tiles), *[run(OTHER, water=wood)] * 4)

    advice = room_advice(home(past, floors=MIXED))

    # One value for the home, by most of all the passes.
    assert advice.usual["water"] == 200 + wood
    assert values(advice, LIVING).water == 200 + tiles
    assert values(advice).water == 200 + wood
    for room, water in ((LIVING, 200 + tiles), (OTHER, 200 + wood)):
        told = {"fan": 102, "water": water, "route": 300, "passes": 1}
        assert reasons(advice, room) == (Reason("usual", told),)


def test_floors_that_tell_too_little_get_the_water_of_the_others() -> None:
    # Two cleans are too few, and so are votes that do not agree.
    few = cleans(3, run(LIVING, water=3)) + cleans(2, run(OTHER, water=1))
    apart = [*few, *cleans(2, run(OTHER, water=2), first=5)]
    for past in (few, apart):
        assert values(room_advice(home(past, floors=MIXED))).water == 202

    past = cleans(2, run(LIVING, water=3)) + cleans(3, run(OTHER, water=1))
    assert values(room_advice(home(past, floors=MIXED)), LIVING).water == 201


def test_a_kind_moves_the_water_that_its_floor_may_get() -> None:
    # As in a home without tiles, where medium water is the most that is told.
    past = cleans(3, run(LIVING, water=3), run(OTHER, kind=BEDROOM))

    advice = room_advice(home(past, floors=MIXED))

    assert values(advice).water == 201
    assert reasons(advice) == (Reason("kind", {"water": 201, "fan": 101}),)


def test_the_water_of_a_floor_is_as_usual_there() -> None:
    held = run(OTHER, fan=None, water=1, route=None)
    past = cleans(3, run(LIVING, fan=None, water=3, route=None), *[held] * 4)

    advice = room_advice(home(past, floors=MIXED, keeps_passes=False))

    assert advice.usual == {"water": 201}
    assert reasons(advice, LIVING) == (Reason("usual", {"water": 203}),)
    assert reasons(advice) == (Reason("usual", {"water": 201}),)
    # Of the other floor, for want of its own.
    past = cleans(3, run(LIVING, fan=None, water=1, route=None))
    advice = room_advice(home(past, floors=MIXED, keeps_passes=False))
    assert reasons(advice) == (Reason("usual", {"water": 201}),)


def test_the_settings_of_the_rooms_tell_what_the_past_does_not() -> None:
    strong = RoomValues("vac_and_mop", 104, 203, 304, 2)
    past = cleans(1, run(LIVING, fan=None, water=None, route=None, passes=None))
    past += cleans(1, run(OTHER, fan=1))

    # As the past would, but not with the reason that it did.
    advice = room_advice(home(past, own={LIVING: strong}))
    assert advice.usual == {}
    assert values(advice) == RoomValues("vac_and_mop", 104, 203, 304, 1)
    # The living room has them; the other gets what is neither usual nor basic.
    own = {"fan": 104, "water": 203, "route": 304}
    assert reasons(advice, LIVING) == (Reason("own", {**own, "passes": 2}),)
    assert reasons(advice, LIVING, "quick") == (Reason("own", own),)
    assert reasons(advice) == ()
    # They have to agree, and to be of a room that a clean tells of.
    weak = dataclasses.replace(strong, fan=101)
    advice = room_advice(home(past, own={LIVING: strong, OTHER: weak}))
    assert values(advice) == RoomValues("vac_and_mop", 102, 203, 304, 2)
    assert values(room_advice(home(own={LIVING: strong}))).fan == 102


# A dry room

NEVER_WET = run(OTHER, fan=4, water=0)


@pytest.mark.parametrize("goal", GOALS)
def test_a_room_that_was_never_mopped_stays_dry(goal: Goal) -> None:
    past = cleans(3, run(LIVING, fan=4, water=3, route=4), NEVER_WET)

    advice = room_advice(home(past))

    # Neither the water nor the route of the rooms that are mopped.
    found = values(advice, goal=goal)
    assert found == RoomValues("vacuum", 104, 200, 300, 2 if goal == "thorough" else 1)
    assert reasons(advice, goal=goal) == (DRY,)


@pytest.mark.parametrize("held", [1, 2])
def test_a_dry_room_that_is_cleaned_rarely_stays_dry(held: int) -> None:
    # Every 15 days in a home cleaned daily, of which 30 cleans are held.
    past = cleans(28, run(LIVING)) + cleans(held, NEVER_WET, first=28)
    rarely = {OTHER: days_ago(0, 15, 30, 45)}
    given = home(past, visit_days=rarely, ever_days=rarely)

    advice = room_advice(given)
    assert values(advice).mode == "vacuum"
    assert [item.code for item in reasons(advice)] == ["dry", "often"]
    # Not when a clean held had water, none tells it, or there were too few.
    wet = [*past, *cleans(1, run(OTHER), first=40)]
    untold = cleans(3, run(OTHER, water=None))
    for cleaned_with in (wet, untold):
        advice = room_advice(dataclasses.replace(given, cleans=cleaned_with))
        assert values(advice).mode == "vac_and_mop"
    few = dataclasses.replace(given, ever_days={OTHER: days_ago(0, 0, 15)})
    assert values(room_advice(few)).mode == "vac_and_mop"


def test_a_dry_kitchen_moves_its_suction_only() -> None:
    past = cleans(3, dataclasses.replace(NEVER_WET, kind=KITCHEN))

    advice = room_advice(home(past, floors={OTHER: WOOD}))

    assert values(advice) == RoomValues("vacuum", 103, 200, 300, 1)
    assert reasons(advice) == (DRY, Reason("kind", {"fan": 103}))


@pytest.mark.parametrize(
    "past",
    [
        cleans(2, NEVER_WET),
        # One clean with water, also when it was not finished.
        cleans(5, NEVER_WET) + cleans(1, run(OTHER, finished=False)),
        # A pass that does not tell its water proves nothing.
        [*cleans(2, NEVER_WET), *cleans(5, run(OTHER, water=None))],
        cleans(1, NEVER_WET, NEVER_WET, NEVER_WET),
        # Of another room.
        cleans(5, dataclasses.replace(NEVER_WET, room=LIVING)),
    ],
)
def test_a_room_is_dry_only_after_three_dry_cleans(past: list[PastClean]) -> None:
    assert values(room_advice(home(past))).mode == "vac_and_mop"


@pytest.mark.parametrize(
    ("changes", "is_dry"),
    [
        ({"seconds": 1}, True),
        ({"seconds": 29}, True),
        ({"seconds": None}, True),
        ({"finished": False}, True),
        # It was mopped before it was skipped.
        ({"seconds": 30}, False),
    ],
)
def test_a_skipped_room_was_not_mopped(changes: Any, is_dry: bool) -> None:
    skipped = PastClean(9, (run(LIVING), run(OTHER, **changes)), frozenset({OTHER}))
    past = [*cleans(4, run(LIVING), NEVER_WET), skipped]

    advice = room_advice(home(past))

    assert values(advice).mode == ("vacuum" if is_dry else "vac_and_mop")
    # Nor is it a clean without water.
    dry = PastClean(9, (dataclasses.replace(NEVER_WET, **changes),), frozenset({OTHER}))
    advice = room_advice(home([*cleans(2, NEVER_WET), dry]))
    assert values(advice).mode == ("vac_and_mop" if is_dry else "vacuum")


@pytest.mark.parametrize("goal", GOALS)
@pytest.mark.parametrize(
    "own",
    [
        RoomValues("vacuum", 104, 200, 300, 1),
        RoomValues(None, 105, 200, 300, 1),
        RoomValues("vac_and_mop", 104, 200, 300, 1),
        RoomValues("vac_then_mop", 104, 200, 300, 1),
    ],
)
def test_a_room_the_user_set_dry_stays_dry(own: RoomValues, goal: Goal) -> None:
    # Mopped in each clean, as one in another mode than Customize does.
    past = cleans(5, run(LIVING, water=3), run(OTHER, water=3, kind=BATHROOM))

    advice = room_advice(home(past, own={OTHER: own}))

    found = values(advice, goal=goal)
    assert (found.mode, found.water, found.route) == ("vacuum", 200, 300)
    # The user knows why.
    assert codes(advice, goal=goal) == ["usual"]


def test_a_dry_room_is_not_as_usual_for_its_water() -> None:
    past = cleans(3, run(LIVING, fan=None, passes=None))
    own = {OTHER: RoomValues("vacuum", 104, 200, 300, 1)}

    advice = room_advice(home(past, own=own))

    assert advice.usual == {"water": 202, "route": 300}
    assert reasons(advice) == (own_passes(1), BASIC)
    assert reasons(advice, goal="quick") == (BASIC,)


@pytest.mark.parametrize("water", [0, None])
def test_a_pass_without_water_says_nothing_of_the_route(water: int | None) -> None:
    past = cleans(3, run(LIVING, water=water)) + cleans(1, run(LIVING))

    assert room_advice(home(past)).usual == {"fan": 102, "passes": 1}


def test_a_dry_room_says_nothing_of_water_and_route() -> None:
    own = {LIVING: RoomValues("vacuum", 102, 200, 300, 1)}

    advice = room_advice(home(cleans(3, run(LIVING)), own=own))

    assert advice.usual == {"fan": 102, "passes": 1}


# The settings the room has


@pytest.mark.parametrize("goal", GOALS)
def test_vacuum_then_mop_set_by_hand_stays_with_its_one_pass(goal: Goal) -> None:
    own = {OTHER: RoomValues("vac_then_mop", 101, 201, 300, 1)}
    past = cleans(5, run(LIVING, fan=4, passes=2), NEVER_WET)

    advice = room_advice(home(past, own=own, visit_days={OTHER: RARELY}))

    assert values(advice, goal=goal) == RoomValues("vac_then_mop", 104, 202, 300, 1)
    assert codes(advice, goal=goal) == ["usual"]


def test_a_room_with_one_pass_only_says_nothing_of_the_passes() -> None:
    own = {LIVING: RoomValues("vac_then_mop", 102, 202, 300, 1)}

    assert "passes" not in room_advice(home(cleans(5, run(LIVING)), own=own)).usual


@pytest.mark.parametrize("mode", ["mop", "vac_and_mop", None])
def test_other_modes_of_a_room_give_way(mode: Any) -> None:
    # A room that is only mopped is vacuumed too, but one never mopped stays dry.
    own = {OTHER: RoomValues(mode, 102, 202, 300, 1)}

    advice = room_advice(home(cleans(3, run(OTHER)), own=own))
    assert values(advice).mode == "vac_and_mop"
    advice = room_advice(home(cleans(3, NEVER_WET), own=own))
    assert values(advice).mode == "vacuum"


# How often


@pytest.mark.parametrize(
    ("visits", "untold", "gap"),
    [
        (RARELY, [], 10),
        (RARELY * 2, [], 10),
        # At least three days, over at least 14, and five days between them.
        (days_ago(1, 21), [], None),
        (days_ago(0, 6, 13), [], None),
        (days_ago(0, 7, 14), [], 7),
        (days_ago(0, 5, 10, 15), [], 5),
        (days_ago(0, 4, 9, 14), [], None),
        # Six and a half days are said as seven.
        (days_ago(0, 6, 13, 19, 26), [], 7),
        # Older days do not count, nor one after today.
        (days_ago(39, 49, 59), [], 10),
        (days_ago(40, 50, 60), [], None),
        (days_ago(-10, 0, 10), [], None),
        # A clean that did not tell its rooms may have been of this one.
        (RARELY, days_ago(5), None),
        (RARELY, days_ago(0, 1, 21, 22), 10),
        ([], [], None),
        # Eight days away from a home that is cleaned every day.
        (days_ago(*range(8, 40)), [], None),
        (days_ago(0, *range(9, 40)), [], None),
    ],
)
def test_a_room_that_is_cleaned_rarely_gets_two_passes(
    visits: list[date], untold: list[date], gap: int | None
) -> None:
    advice = room_advice(home(visit_days={OTHER: visits}, untold_days=untold))

    assert values(advice).passes == (1 if gap is None else 2)
    assert reasons(advice) == (
        (BASIC,) if gap is None else (Reason("often", {"passes": 2}, gap),)
    )
    # The goals say themselves how many passes there are.
    for goal, passes in (("quick", 1), ("thorough", 2)):
        assert values(advice, goal=goal).passes == passes
        assert reasons(advice, goal=goal) == (BASIC,)
    assert values(advice, LIVING).passes == 1


def test_where_two_passes_are_usual_the_gap_is_no_reason() -> None:
    past = cleans(3, run(LIVING, passes=2))

    advice = room_advice(home(past, visit_days={OTHER: RARELY}))

    assert values(advice).passes == 2
    told = {"fan": 102, "water": 202, "route": 300}
    assert reasons(advice) == (Reason("usual", {**told, "passes": 2}),)
    # The passes are of the goal there, but the rest is as usual.
    assert reasons(advice, goal="quick") == (Reason("usual", told),)


def test_a_rare_room_that_has_one_pass_gets_two_where_two_are_usual() -> None:
    past = cleans(3, run(LIVING, passes=2))
    own = {OTHER: RoomValues("vac_and_mop", 102, 202, 300, 1)}

    advice = room_advice(home(past, own=own, visit_days={OTHER: RARELY}))

    assert advice.usual["passes"] == 2
    assert values(advice).passes == 2
    assert [reason.code for reason in reasons(advice)] == ["often"]
    # Saved, they are still two for the same reason.
    twice = {OTHER: dataclasses.replace(own[OTHER], passes=2)}
    advice = room_advice(home(own=twice, visit_days={OTHER: RARELY}))
    assert [reason.code for reason in reasons(advice)] == ["often"]


def test_a_room_with_nothing_of_the_usual_has_basic_settings() -> None:
    past = cleans(3, run(LIVING, fan=None, water=None, route=None, passes=2))

    advice = room_advice(home(past))

    assert codes(advice) == ["usual"]
    assert reasons(advice, goal="quick") == (BASIC,)


def told_passes(
    days: Iterable[int], ever: Iterable[int], passes: Iterable[int]
) -> int | None:
    """The usual passes of a home whose room was cleaned some days ago.

    ``ever``: also the days of cleans that the history does not hold any more.
    """
    past = [
        PastClean(on(TODAY - timedelta(day)), (run(OTHER, passes=number),))
        for day, number in zip(days, passes, strict=False)
    ]
    given = home(past, ever_days={OTHER: days_ago(*days, *ever)})
    return room_advice(given).usual.get("passes")


@pytest.mark.parametrize(
    ("days", "ever", "expected"),
    [
        (range(30), [], 2),
        # A holiday is not rare, nor are some days that are too few or too short.
        ([*range(10), *range(24, 70)], [], 2),
        ([0, 1, 13], [], 2),
        ([0, 6, 13], [], 2),
        # Rare: the cleans since then may be with a suggestion, also when that was
        # before the oldest clean held.
        ([0, 7, 14], [], None),
        ([*range(30), 37, 44, 51, 58], [], None),
        (range(30), [400, 407, 414], None),
        # Rare only while the daily cleans were too old to count and the others not.
        (range(3), [66, 76, 86, *range(100, 107)], None),
        # Those before it was rare are of the user.
        ([0, 10, 20, *range(80, 100)], [], 2),
    ],
)
def test_two_passes_count_until_the_room_was_first_cleaned_rarely(
    days: Iterable[int], ever: Iterable[int], expected: int | None
) -> None:
    assert told_passes(days, ever, [2] * 99) == expected


def test_the_day_of_a_clean_is_that_of_the_zone() -> None:
    # Just after midnight, as the room was cleaned rarely from that day on; it was the
    # day before in UTC.
    first = TODAY - timedelta(20)
    night = int(datetime.combine(first, time(0, 30), WARSAW).timestamp())
    past = [PastClean(night + n, (run(OTHER, passes=2),)) for n in range(3)]
    rare = [first - timedelta(14), first - timedelta(7), first]

    def usual(days: list[date]) -> int | None:
        return room_advice(home(past, ever_days={OTHER: days})).usual.get("passes")

    assert usual(rare) is None
    assert usual([day + timedelta(1) for day in rare]) == 2


def test_a_room_that_is_rare_since_it_was_split_counts_as_one() -> None:
    past = [PastClean(on(day), (run(OTHER, passes=2),)) for day in days_ago(*range(4))]
    daily = {OTHER: days_ago(*range(25))}

    given = home(past, ever_days=daily)
    assert room_advice(given).usual["passes"] == 2
    given = home(past, ever_days=daily, visit_days={OTHER: RARELY})
    assert "passes" not in room_advice(given).usual
    # The first time counts, also when it was rare again later.
    past = [PastClean(on(day), (run(OTHER, passes=2),)) for day in days_ago(20, 21, 22)]
    given = home(
        past,
        ever_days={OTHER: days_ago(*range(25), 400, 407, 414)},
        visit_days={OTHER: days_ago(0, 7, 14)},
    )
    assert "passes" not in room_advice(given).usual


def test_two_passes_that_may_be_of_the_rule_are_still_against_one() -> None:
    days = [*range(30), 37, 44, 51]

    assert told_passes(days, [], [1] * 99) == 1
    assert told_passes(days, [], [1, 2] * 50) is None


def test_a_habit_of_two_passes_is_never_answered_with_one_as_usual() -> None:
    # Cleaned weekly from the start and always twice, by the settings of the app.
    past = [
        PastClean(on(day), (run(LIVING, passes=2), run(OTHER, passes=2)))
        for day in days_ago(*range(3, 90, 7))
    ]
    days = {room: days_ago(*range(3, 90, 7)) for room in (LIVING, OTHER)}
    given = home(past, ever_days=days, visit_days=days)
    assert values(room_advice(given)).passes == 2

    # No longer rare, as a clean between did not tell its rooms.
    given = dataclasses.replace(given, untold_days=days_ago(20))
    advice = room_advice(given)
    assert "passes" not in advice.usual
    told = Reason("usual", {"fan": 102, "water": 202, "route": 300})
    assert (values(advice).passes, reasons(advice)) == (1, (told,))
    own = {OTHER: RoomValues("vac_and_mop", 102, 202, 300, 2)}
    advice = room_advice(dataclasses.replace(given, own=own))
    assert (values(advice).passes, reasons(advice)) == (2, (own_passes(2), told))
    # What it has moves no other room, and the goals still say their own.
    assert values(advice, LIVING).passes == 1
    assert values(advice, goal="quick").passes == 1
    assert reasons(advice, goal="quick") == (told,)


def test_a_home_that_was_cleaned_weekly_first_keeps_its_two_passes_as_its_own() -> None:
    weekly, daily = days_ago(*range(100, 200, 7)), days_ago(*range(30))
    past = [PastClean(on(day), (run(OTHER, passes=2),)) for day in daily]
    days = {OTHER: [*weekly, *daily]}
    own = {OTHER: RoomValues("vac_and_mop", 102, 202, 300, 2)}

    advice = room_advice(home(past, visit_days=days, ever_days=days, own=own))

    assert "passes" not in advice.usual
    assert values(advice).passes == 2
    told = {"fan": 102, "water": 202, "route": 300}
    assert reasons(advice) == (own_passes(2), Reason("usual", told))


def test_a_room_keeps_the_passes_it_has() -> None:
    past = cleans(3, run(LIVING, passes=2))
    once = RoomValues("vac_and_mop", 102, 202, 300, 1)

    advice = room_advice(home(past, own={OTHER: once}))

    assert advice.usual["passes"] == 2
    told = {"fan": 102, "water": 202, "route": 300}
    assert values(advice).passes == 1
    assert reasons(advice) == (own_passes(1), Reason("usual", told))
    assert values(advice, LIVING).passes == 2
    assert reasons(advice, LIVING) == (Reason("usual", {**told, "passes": 2}),)
    # The goals say themselves how many there are, and as many as usual need no word.
    assert codes(advice, goal="quick") == codes(advice, goal="thorough") == ["usual"]
    twice = {OTHER: dataclasses.replace(once, passes=2)}
    assert codes(room_advice(home(past, own=twice))) == ["usual"]
    # Without a past the rest is its own too, and beside another reason it has no word.
    advice = room_advice(home(own={OTHER: once}))
    assert reasons(advice) == (Reason("own", {**told, "passes": 1}),)
    kitchen = [*past, *cleans(1, run(OTHER, kind=KITCHEN))]
    assert codes(room_advice(home(kitchen, own={OTHER: once}))) == ["kind", "own"]
    # A number that is none of ours is no choice.
    odd = dataclasses.replace(once, passes=3)
    assert values(room_advice(home(past, own={OTHER: odd}))).passes == 2


def test_a_vacuum_that_keeps_no_passes_of_a_room_gets_one() -> None:
    past = cleans(3, run(LIVING, passes=2))

    advice = room_advice(home(past, keeps_passes=False, visit_days={OTHER: RARELY}))

    assert "passes" not in advice.usual
    assert {goal: values(advice, goal=goal).passes for goal in GOALS} == dict.fromkeys(
        GOALS, 1
    )
    assert codes(advice) == ["usual"]


def test_the_reasons_come_in_their_order() -> None:
    past = cleans(1, run(OTHER, kind=KITCHEN))

    advice = room_advice(home(past, floors={}, visit_days={OTHER: RARELY}))

    assert [item.code for item in reasons(advice)] == ["kind", "floor", "often"]


# A suggestion that was saved


def cleaned_as(
    own: Mapping[int, RoomValues],
    rooms: Iterable[int],
    kinds: Mapping[int, int],
    day: date,
) -> PastClean:
    """A clean of some rooms with the settings that they have."""
    return PastClean(
        on(day),
        tuple(
            RoomPass(
                room,
                600,
                True,
                fan=own[room].fan - 100,
                water=own[room].water - 200,
                route=None if own[room].route is None else own[room].route - 300,
                passes=own[room].passes,
                kind=kinds.get(room),
            )
            for room in rooms
        ),
    )


def saved(given: AdviceInput, advice: Advice) -> AdviceInput:
    """The home with the suggestion for the goal usual as its settings."""
    own = {room.id: room.goals["usual"][0] for room in advice.rooms}
    return dataclasses.replace(given, own=own)


def cleaned(
    given: AdviceInput,
    rooms: Iterable[int],
    day: date,
    limit: int | None = None,
    kinds: Mapping[int, int] | None = None,
) -> AdviceInput:
    """The home after a clean with its settings; ``limit``: how many cleans are held.

    ``kinds``: those of the rooms, else as the cleans held tell them.
    """
    kinds = kinds or {
        room: told.kind
        for clean in given.cleans
        for room, told in clean.rooms.items()
        if told.kind is not None
    }
    past = [*given.cleans, cleaned_as(given.own, rooms, kinds, day)]
    days = {
        name: {
            room: [
                *getattr(given, name).get(room, ()),
                *([day] if room in rooms else ()),
            ]
            for room in given.rooms
        }
        for name in ("visit_days", "ever_days")
    }
    held = past if limit is None else past[-limit:]
    return dataclasses.replace(given, cleans=held, today=day, **days)


def assert_as_saved(given: AdviceInput, first: Advice, now: Advice) -> None:
    """A home is suggested what it has; a room cleaned rarely by now gets two passes."""
    for before, room in zip(first.rooms, now.rooms, strict=True):
        for goal in GOALS:
            old, (found, why) = before.goals[goal][0], room.goals[goal]
            if goal == "usual":
                old = given.own[room.id]
                if any(reason.code == "often" for reason in why):
                    old = dataclasses.replace(old, passes=2)
            for reason in why:
                for key, value in reason.settings.items():
                    assert getattr(found, key) == value
                    if reason.code == "usual" and key != "water":
                        assert now.usual[key] == value
            assert found == old


@pytest.mark.parametrize("limit", [None, 10, 30])
@pytest.mark.parametrize("is_saved_again", [True, False])
def test_two_passes_for_a_rare_room_never_become_the_usual(
    is_saved_again: bool, limit: int | None
) -> None:
    given = saved(home(), room_advice(home()))
    day = TODAY
    for _ in range(4):
        given = cleaned(given, given.rooms, day, limit)
        day += timedelta(7)
    given = saved(given, room_advice(given))
    assert given.own[OTHER].passes == 2

    # Eight weeks with the suggestion, then every day.
    for gap in [7] * 8 + [1] * 60:
        given = cleaned(given, given.rooms, day, limit)
        now = room_advice(given)
        assert now.usual.get("passes") != 2
        if is_saved_again:
            given = saved(given, now)
        day += timedelta(gap)

    # The rooms keep them, but a room without settings does not get them.
    now = room_advice(dataclasses.replace(given, own={LIVING: given.own[LIVING]}))
    assert values(now, LIVING).passes == 2
    assert reasons(now, LIVING)[0] == own_passes(2)
    assert values(now).passes == 1
    assert "passes" not in reasons(now)[0].settings


def random_home(rng: random.Random) -> AdviceInput:
    """A home with a past, whose rooms are cleaned by habits that waver."""
    rooms = range(1, rng.randint(2, 5) + 1)
    kinds = {r: rng.choice([None] * 5 + [BEDROOM, KITCHEN, BATHROOM]) for r in rooms}
    habits = {
        room: {
            "fan": rng.choice([1, 2, 2, 3, 4, 4, 5, 8]),
            "water": rng.choice([0, 1, 2, 2, 3, 3]),
            "route": rng.choice([0, 0, 4, None]),
            "passes": rng.choice([1, 1, 2]),
        }
        for room in rooms
    }
    sure = rng.choice([0.6, 0.9, 1])
    day, every = TODAY, rng.choice([1, 1, 3, 5, 7, 10])
    past, untold = [], []
    visits: dict[int, list[date]] = {room: [] for room in rooms}
    for _ in range(rng.randint(0, 12)):
        day += timedelta(rng.randint(1, every))
        if rng.random() < 0.1:
            untold.append(day)
            continue
        items = []
        for room in rooms:
            if rng.random() > 0.8:
                continue
            told = habits[room if rng.random() < sure else rng.choice(rooms)]
            items.append(run(room, kind=kinds[room], **told))
            visits[room].append(day)
        past.append(PastClean(on(day), tuple(items)))
    own = [
        RoomValues("vacuum", 102, 200, 300, 1),
        RoomValues("vac_then_mop", 102, 202, 300, 1),
        RoomValues("vac_then_mop", 102, 200, 300, 1),
        RoomValues("vac_and_mop", 104, 202, 300, 2),
        RoomValues("vac_and_mop", 102, 203, 304, 1),
        RoomValues(None, 105, 200, 300, 1),
        RoomValues("mop", 105, 203, 300, 1),
    ]
    since = {room: on(rng.choice(visits[room] or [day])) for room in rooms}
    since = {room: begin for room, begin in since.items() if rng.random() < 0.2}
    return home(
        past,
        rooms=dict.fromkeys(rooms, 1000),
        floors={room: rng.choice([0, WOOD, TILE, TILE]) for room in rooms},
        since=since,
        own={room: rng.choice(own) for room in rooms if rng.random() < 0.3},
        visit_days={
            room: [day for day in days if on(day) >= since.get(room, 0)]
            for room, days in visits.items()
        },
        ever_days=visits,
        untold_days=untold,
        today=day,
        features=rng.choice([LEVELS, SAROS_10R]),
        keeps_passes=rng.random() < 0.9,
    )


def test_a_room_whose_cleans_all_left_keeps_what_was_saved() -> None:
    past = cleans(3, run(LIVING, fan=1, water=1, route=4), run(OTHER, kind=KITCHEN))
    visits = {room: days_ago(4, 3, 2) for room in (LIVING, OTHER)}
    given = home(past, visit_days=visits)
    given = saved(given, room_advice(given))
    assert (given.own[LIVING].fan, given.own[OTHER].fan) == (101, 102)
    assert (given.own[LIVING].water, given.own[OTHER].water) == (201, 202)

    # Only the kitchen is cleaned: nothing held tells the usual any more.
    only = dataclasses.replace(given, cleans=cleans(5, run(OTHER, kind=KITCHEN)))
    advice = room_advice(only)
    assert {room.id: values(advice, room.id) for room in advice.rooms} == given.own
    # Its kind is no reason where nothing was moved by it.
    for room, fan, water in ((LIVING, 101, 201), (OTHER, 102, 202)):
        assert values(advice, room, "quick") == given.own[room]
        kept = {"fan": fan, "water": water, "route": 304}
        assert reasons(advice, room, "quick") == (Reason("own", kept),)
        assert reasons(advice, room)[0].settings.items() >= kept.items()

    # Only the ordinary one: of the other nobody knows that it is a kitchen.
    only = dataclasses.replace(given, cleans=cleans(5, run(LIVING, fan=1, water=1)))
    advice = room_advice(only)
    assert (values(advice).fan, values(advice).water) == (102, 202)
    kept = {"fan": 102, "water": 202, "route": 304}
    assert reasons(advice, goal="quick")[0] == Reason("own", kept)
    assert codes(advice, LIVING) == ["usual"]


def test_a_room_that_was_never_cleaned_gets_what_is_usual() -> None:
    # Its settings are the user's, not a suggestion that was forgotten.
    own = {OTHER: RoomValues("vac_and_mop", 104, 203, 304, 1)}
    past = cleans(3, run(LIVING))

    assert values(room_advice(home(past, own=own))).fan == 102
    assert values(room_advice(home(own=own))).fan == 102
    # One of a kind keeps them only once an ordinary room is forgotten.
    kitchen = run(OTHER, kind=KITCHEN)
    given = home(cleans(3, kitchen), own=own)
    assert values(room_advice(given)).fan == 103
    left = dataclasses.replace(given, visit_days={LIVING: days_ago(5)})
    assert values(room_advice(left)).fan == 104
    # And then one that was never cleaned keeps what was saved with it.
    rooms = {LIVING: 1000, OTHER: 1000, 3: 1000}
    # Not while another ordinary room is held.
    held = cleans(3, kitchen, run(3))
    told = dataclasses.replace(left, rooms=rooms, cleans=held)
    assert values(room_advice(told)).fan == 103
    left = dataclasses.replace(left, rooms=rooms, own=own | {3: own[OTHER]})
    assert values(room_advice(left), 3).fan == 104
    both = cleans(1, run(LIVING), kitchen)
    assert values(room_advice(home(both, own=own))).fan == 103


def test_the_water_of_a_floor_without_a_clean_held_is_kept() -> None:
    # A bathroom, and a room on tiles that is forgotten; the third is of wood.
    bathroom = run(OTHER, kind=BATHROOM)
    past = cleans(3, run(LIVING), bathroom)
    own = {OTHER: RoomValues("vac_and_mop", 102, 202, 300, 1)}
    given = home(
        past,
        own=own,
        rooms=dict.fromkeys((LIVING, OTHER, 3), 1000),
        floors={LIVING: WOOD, OTHER: TILE, 3: TILE},
        visit_days={3: days_ago(5)},
    )
    advice = room_advice(given)
    assert values(advice) == own[OTHER]
    assert reasons(advice) == (
        Reason("own", {"water": 202}),
        Reason("usual", {"fan": 102, "route": 300, "passes": 1}),
    )
    # One of wood may have told it too, where no tiles did, but never a dry one.
    wooden = dataclasses.replace(given, floors={OTHER: TILE})
    assert values(room_advice(wooden)).water == 202
    dry = dataclasses.replace(given, own=own | {3: DRY_ROOM})
    assert values(room_advice(dry)).water == 203
    # A dry one of tiles that is held does not tell it either, one with water does.
    for held, water in ((4, 202), (5, 203)):
        item = run(held, water=0 if held == 4 else 2)
        rooms, tiles = given.rooms | {held: 1000}, given.floors | {held: TILE}
        more = cleans(3, run(LIVING), bathroom, item)
        now = dataclasses.replace(given, rooms=rooms, floors=tiles, cleans=more)
        assert values(room_advice(now)).water == water


def test_the_floor_is_no_reason_for_water_that_was_kept() -> None:
    # Without a room of wood held the water is that of tiles, much, so medium at most.
    past = cleans(3, run(LIVING, water=3))
    own = {OTHER: RoomValues("vac_and_mop", 102, 201, 300, 1)}
    given = home(past, own=own, floors=MIXED)
    assert codes(room_advice(given), goal="quick") == ["floor"]

    given = dataclasses.replace(given, visit_days={OTHER: days_ago(5)})
    advice = room_advice(given)
    assert values(advice).water == 201
    assert reasons(advice, goal="quick")[0] == Reason("own", {"water": 201})
    assert "floor" not in codes(advice, goal="quick")


def test_two_rooms_that_agree_have_settings_of_their_own() -> None:
    strong = RoomValues("vac_and_mop", 104, 203, 300, 1)
    past = cleans(1, run(LIVING), run(OTHER))

    advice = room_advice(home(past, own={LIVING: strong, OTHER: strong}))

    own = {"fan": 104, "water": 203, "route": 300}
    for room in (LIVING, OTHER):
        assert values(advice, room) == strong
        assert reasons(advice, room, "quick") == (Reason("own", own),)
        assert reasons(advice, room) == (Reason("own", {**own, "passes": 1}),)


def test_basic_is_only_what_comes_from_the_defaults() -> None:
    # They agree on the suction alone; of the water and the route nobody tells.
    first = RoomValues("vac_and_mop", 104, 203, 300, 1)
    second = RoomValues("vac_and_mop", 104, 201, 304, 1)
    past = cleans(1, run(LIVING), run(OTHER))

    advice = room_advice(home(past, own={LIVING: first, OTHER: second}))

    assert values(advice) == RoomValues("vac_and_mop", 104, 202, 300, 1)
    assert reasons(advice, goal="quick") == (Reason("own", {"fan": 104}), BASIC)
    # Its route is the default one and its own.
    own = Reason("own", {"fan": 104, "route": 300})
    assert reasons(advice, LIVING, "quick") == (own, BASIC)


def test_water_that_only_both_floors_tell_together_is_basic() -> None:
    untold = {"fan": None, "route": None, "passes": None, "water": 1}
    past = cleans(2, run(LIVING, **untold)) + cleans(2, run(OTHER, **untold), first=2)
    # Its water, that of Customize, tells nothing.
    now = RoomValues("vac_and_mop", 102, 204, 300, 1)

    advice = room_advice(home(past, floors=MIXED, own={OTHER: now}))

    assert advice.usual == {"water": 201}
    assert values(advice).water == 202
    own = Reason("own", {"fan": 102, "route": 300})
    assert reasons(advice, goal="quick") == (own, BASIC)


def test_a_route_that_nobody_chooses_has_no_reason() -> None:
    features = dataclasses.replace(LEVELS, is_shake_mop_set_supported=False)
    now = RoomValues("vac_and_mop", 102, 202, 300, 1)

    advice = room_advice(home(own={OTHER: now}, features=features))

    assert values(advice).route == 300
    own = Reason("own", {"fan": 102, "water": 202})
    assert reasons(advice, goal="quick") == (own,)


@pytest.mark.parametrize(
    ("stored", "features", "expected", "named", "code"),
    [
        # Max+ as Max: no reason names it.
        ({"mode": "vacuum", "fan": 108}, LEVELS, {"fan": 104}, {}, "usual"),
        # Much water on wood, by its name and by the slider.
        ({"water": 203}, LEVELS, {"water": 202}, {}, "floor"),
        ({"water": 244}, SAROS_10R, {"water": 235}, {}, "floor"),
        # A place of the slider as the nearest step; what is as stored is named.
        (
            {"water": 228, "fan": 103},
            SAROS_10R,
            {"water": 225, "fan": 103},
            {"fan": 103},
            "usual",
        ),
    ],
)
def test_own_names_only_what_is_as_stored(
    stored: dict[str, Any],
    features: CleanModeFeatures,
    expected: dict[str, int],
    named: dict[str, int],
    code: str,
) -> None:
    # Another step is usual than the one that is kept.
    usual = 1 if stored.get("water") != 228 else 2
    past = cleans(3, run(LIVING, water=usual))
    now = dataclasses.replace(RoomValues("vac_and_mop", 102, 202, 300, 1), **stored)
    given = home(
        past,
        own={OTHER: now},
        floors=dict.fromkeys((LIVING, OTHER), WOOD),
        visit_days={OTHER: days_ago(5)},
        features=features,
    )

    advice = room_advice(given)

    for key, value in expected.items():
        assert getattr(values(advice), key) == value
    why = {reason.code: reason.settings for reason in reasons(advice)}
    assert why.pop("own", {}) == named
    assert list(why) == [code]
    # Nor does the other one name what is just the nearest.
    assert expected.keys() & why[code].keys() == (
        {"water"} if code == "floor" else set()
    )


@pytest.mark.parametrize("limit", [10, 30])
@pytest.mark.parametrize("is_saved_again", [True, False])
def test_a_saved_suggestion_stays_as_rooms_leave_the_history(
    is_saved_again: bool, limit: int
) -> None:
    rng = random.Random(20261226)
    forgotten = 0
    for number in range(LEAVING_HOMES):
        given = dataclasses.replace(random_home(rng), since={}, untold_days=[])
        told = [
            (room, item.kind)
            for clean in given.cleans
            for room, item in clean.rooms.items()
        ]
        kinds = {room: kind for room, kind in told if kind is not None}
        rooms = {room for room, _ in told} or set(given.rooms)
        given = saved(given, room_advice(given))
        # Until all cleans held are with the suggestion: while the user's own leave one
        # by one, those that are left may agree on another value.
        day = given.today
        for _ in range(limit):
            day += timedelta(1)
            given = cleaned(given, rooms, day, limit, kinds)
        first = room_advice(given)
        given = saved(given, first)
        for phase in range(PHASES):
            # Some rooms are not cleaned for a while, mostly until they are forgotten.
            some = {room for room in rooms if rng.random() < 0.5} or {min(rooms)}
            for _ in range(rng.choice([limit // 2, limit + 2, limit + 2])):
                day += timedelta(1)
                given = cleaned(given, some, day, limit, kinds)
                held = {room for clean in given.cleans for room in clean.rooms}
                forgotten += not rooms <= held
                if not is_saved_again and rng.random() < 0.8:
                    continue
                now = room_advice(given)
                try:
                    assert_as_saved(given, first, now)
                except AssertionError as error:
                    error.add_note(f"home {number}, phase {phase}")
                    raise
                if is_saved_again:
                    given = saved(given, now)
    assert forgotten > LEAVING_HOMES


def test_a_saved_suggestion_stays_and_never_wets_a_dry_room() -> None:
    # Rooms that leave the history: above.
    rng = random.Random(20261225)
    for number in range(HOMES):
        given = random_home(rng)
        first = room_advice(given)
        dry = {room for room, own in given.own.items() if own.water == 200}
        dry |= {room.id for room in first.rooms if DRY in room.goals["usual"][1]}
        given = saved(given, first)
        is_saved_again = rng.random() < 0.3
        share = rng.choice([1, 0.8, 0.5, 0.2])
        every = rng.choice([1, 2, 5, 7, 10])
        for step in range(STEPS):
            rooms = [room for room in given.rooms if rng.random() < share]
            day = given.today + timedelta(rng.randint(1, every))
            given = cleaned(given, rooms, day)
            if not is_saved_again and step not in LOOKED_AT:
                continue
            now = room_advice(given)
            try:
                assert_as_saved(given, first, now)
                for room in now.rooms:
                    for found, _ in room.goals.values():
                        assert check_values(found, given.own[room.id], given.features)
                        assert (found.water == 200) is (room.id in dry)
            except AssertionError as error:
                error.add_note(f"home {number}, clean {step + 1}")
                raise
            if is_saved_again:
                given = saved(given, now)


# A room that was split or merged


def test_the_cleans_before_a_split_tell_only_that_a_room_is_dry() -> None:
    old = run(OTHER, fan=4, water=0, passes=2, kind=KITCHEN)
    past = [*cleans(5, old), *cleans(2, run(OTHER, seconds=300), first=5)]
    rooms = {OTHER: 1000}

    whole = of(room_advice(home(past, rooms=rooms)))
    assert (whole.kind, whole.dry) == ("kitchen", (375, 600))
    split = room_advice(home(past, rooms=rooms, since={OTHER: 5}))
    assert (of(split).kind, of(split).dry, of(split).wet) == (None, None, (300, 480))
    assert (split.usual, reasons(split)) == ({}, (BASIC,))
    # Never mopped was the room before, too.
    dry = home(cleans(5, old), rooms=rooms)
    assert values(room_advice(dry)).mode == "vacuum"
    # It still was not when it was split or merged, but for a clean with water.
    split = room_advice(dataclasses.replace(dry, since={OTHER: 5}))
    assert (values(split).mode, reasons(split)) == ("vacuum", (DRY,))
    since = [*past, *cleans(3, run(OTHER, water=0), first=7)]
    assert values(room_advice(home(since, rooms=rooms))).mode == "vac_and_mop"
    # One before the split is not of the room, which was dry since.
    split = room_advice(home(since, rooms=rooms, since={OTHER: 7}))
    assert values(split).mode == "vacuum"


# What a vacuum can do


@pytest.mark.parametrize(
    "features",
    [
        SAROS_10R,
        LEVELS,
        dataclasses.replace(LEVELS, is_clean_route_setting_supported=False),
        dataclasses.replace(LEVELS, is_clean_route_fast_mode_supported=False),
        dataclasses.replace(LEVELS, is_clean_then_mop_mode_supported=False),
        dataclasses.replace(LEVELS, is_shake_mop_set_supported=False),
        # Without the mode Mop, where a mode Vacuum has water levels too.
        dataclasses.replace(
            LEVELS,
            is_pure_clean_mop_supported=False,
            is_none_pure_clean_mop_with_max_plus=True,
            is_soft_clean_mode_supported=True,
        ),
        CleanModeFeatures(is_support_water_mode=True),
    ],
)
@pytest.mark.parametrize("keeps_passes", [True, False])
@pytest.mark.parametrize("level", [1, 3])
def test_a_suggestion_is_one_the_vacuum_takes(
    features: CleanModeFeatures, keeps_passes: bool, level: int
) -> None:
    kinds = {2: BEDROOM, 3: KITCHEN, 4: BATHROOM, 5: HALL}
    items = [
        run(room, fan=level + 1, water=level, route=4, passes=2, kind=kinds.get(room))
        for room in range(1, 6)
    ]
    own = {5: RoomValues("vacuum", 102, 200, None, 1)}
    past = cleans(3, *items, run(6, water=0))
    given = home(
        past,
        rooms=dict.fromkeys(range(1, 7), 1000),
        floors={3: TILE, 4: WOOD},
        own=own,
        features=features,
        keeps_passes=keeps_passes,
    )

    advice = room_advice(given)

    assert len(advice.rooms) == 6
    for room in advice.rooms:
        for goal in GOALS:
            found, why = room.goals[goal]
            assert check_values(found, own.get(room.id), features)
            assert found.fan in (101, 102, 103, 104)
            assert (found.water == 200) is (found.mode == "vacuum")
            assert (found.mode == "vacuum") is (room.id in (5, 6))
            assert why


def test_a_vacuum_whose_rooms_have_no_settings_gets_none() -> None:
    advice = room_advice(home(cleans(3, run(LIVING)), features=CleanModeFeatures()))

    assert advice == Advice({}, ())


# The time


def timed(
    seconds: Iterable[int | None], room: int = OTHER, **changes: Any
) -> list[PastClean]:
    return [
        PastClean(number, (run(room, seconds=value, **changes),))
        for number, value in enumerate(seconds)
    ]


def test_the_time_is_the_median_by_water_and_passes() -> None:
    past = (
        timed([200, 210, 900], water=0)
        + timed([330, 350], water=0, passes=2)
        + timed([300, 310], water=3)
        + timed([500, 520, 540], passes=2)
        + timed([200], room=LIVING)
    )

    room = of(room_advice(home(past, rooms={OTHER: 1000})))

    assert (room.dry, room.wet) == ((210, 340), (305, 520))


def test_one_number_of_passes_tells_the_other() -> None:
    past = timed([200, 200], water=0) + timed([800, 800], passes=2)

    room = of(room_advice(home(past, rooms={OTHER: 1000})))

    assert (room.dry, room.wet) == ((200, 320), (500, 800))


@pytest.mark.parametrize(
    "bad",
    [
        PastClean(9, (run(OTHER, finished=False),)),
        PastClean(9, (run(OTHER), run(OTHER, finished=False))),
        PastClean(9, (run(OTHER, seconds=None),)),
        PastClean(9, (run(OTHER), run(OTHER, seconds=None))),
        PastClean(9, (run(OTHER),), frozenset({OTHER})),
        PastClean(9, (run(OTHER, seconds=29),)),
        PastClean(9, (run(OTHER, water=None),)),
        PastClean(9, (run(OTHER, passes=None),)),
        PastClean(9, (run(OTHER, passes=3),)),
        PastClean(9, (run(LIVING),)),
        PastClean(9, ()),
    ],
)
def test_a_clean_that_does_not_tell_the_time_of_a_room(bad: PastClean) -> None:
    rooms = {OTHER: 1000}

    assert of(room_advice(home([*timed([600]), bad], rooms=rooms))).wet is None
    assert of(room_advice(home([*timed([600, 600]), bad], rooms=rooms))).wet == (
        600,
        960,
    )


def test_a_room_that_took_just_long_enough_has_a_time() -> None:
    # Of 29 s none is taken (above).
    past = timed([30, 30])

    assert of(room_advice(home(past, rooms={OTHER: 1000}))).wet == (30, 48)


def test_the_parts_of_a_room_in_one_clean_are_one_time() -> None:
    # Left for another place and gone on with; and vacuumed first, mopped after.
    parts = cleans(2, run(OTHER, seconds=100), run(OTHER, seconds=250))
    phases = cleans(2, run(OTHER, water=0, seconds=120), run(OTHER, seconds=350))

    room = of(room_advice(home(parts + phases, rooms={OTHER: 1000})))

    assert room.wet == (350, 560)
    assert room.dry == (120, 192)


@pytest.mark.parametrize(
    ("cells", "expected"),
    # 2000 of 3000 cells are two thirds.
    [(1000, (150, 240)), (1001, None)],
)
def test_a_room_without_a_time_gets_the_pace_of_the_others(
    cells: int, expected: tuple[int, int] | None
) -> None:
    past = timed([200, 200]) + timed([100, 100], room=LIVING)
    rooms = {LIVING: 1000, OTHER: 1000, 3: cells}

    advice = room_advice(home(past, rooms=rooms))

    assert of(advice, 3).wet == expected
    # Their own is told in any case.
    assert (of(advice).wet, of(advice, LIVING).wet) == ((200, 320), (100, 160))
    # Nothing is known of a clean without water.
    assert [room.dry for room in advice.rooms] == [None] * 3


def test_a_dry_and_a_wet_room_each_have_their_time() -> None:
    past = timed([200, 200], water=0) + timed([300, 300], room=LIVING)

    advice = room_advice(home(past))

    assert (of(advice).dry, of(advice).wet) == ((200, 320), None)
    assert (of(advice, LIVING).dry, of(advice, LIVING).wet) == (None, (300, 480))


# A clean of the history


def event(time: int, kind: CleanTimelineEventType, room: int) -> CleanTimelineEvent:
    values = {2: room} | ({3: 4, 4: 2} if kind.name == "segment_clean_start" else {})
    return CleanTimelineEvent(time, kind, kind.value, values)


def test_a_clean_of_the_history_is_read_with_its_skips() -> None:
    kind = CleanTimelineEventType
    timeline = [
        event(100, kind.segment_clean_start, 1),
        event(200, kind.segment_clean_start, 2),
        event(300, kind.segment_clean_end, 2),
        # Told after the room's end, so it is not in the pass.
        event(300, kind.segment_skipped, 2),
        event(310, kind.segment_clean_start, 3),
        event(350, kind.segment_clean_end, 3),
    ]

    clean = past_clean(CleanRecordDetail(begin=100, end=400, complete=1), timeline)

    assert (clean.begin, clean.skipped) == (100, {2})
    assert [(item.room, item.seconds, item.finished) for item in clean.passes] == [
        (1, 100, True),
        (2, 100, True),
        (3, 40, True),
    ]
    # One that was not completed does not vouch for a room at its very end.
    cut = past_clean(CleanRecordDetail(begin=100, end=355, complete=0), timeline)
    assert [item.finished for item in cut.passes] == [True, True, False]
