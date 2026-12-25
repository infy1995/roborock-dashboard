"""The settings suggested for each room, on made-up homes.

A clean is written as the timeline tells it: the suction, the water and the route
without their hundreds (4 is Max, 0 no water, 2 medium).
"""

from __future__ import annotations

import dataclasses
from collections.abc import Iterable, Mapping
from datetime import date, timedelta
from typing import Any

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
DAY = 86_400
WOOD, TILE = 3, 4
BEDROOM, HALL, DINING, KITCHEN, BATHROOM, STUDY = 1, 8, 13, 14, 15, 9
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
        visit_days={},
        untold_days=[],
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


def days_ago(*days: int) -> list[date]:
    return [TODAY - timedelta(days=day) for day in days]


# Every ten days: cleaned rarely.
RARELY = days_ago(1, 11, 21)
USUAL, BASIC, DRY = Reason("usual"), Reason("basic"), Reason("dry")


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
    assert reasons(advice) == (USUAL,)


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
    assert reasons(advice, 3) == (USUAL,)


def test_a_bedroom_never_gets_less_than_the_least() -> None:
    weak = run(LIVING, fan=1, water=1)

    advice = room_advice(home(cleans(3, weak, run(OTHER, kind=BEDROOM))))

    assert values(advice) == RoomValues("vac_and_mop", 101, 201, 300, 1)
    assert reasons(advice) == (USUAL,)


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


@pytest.mark.parametrize("goal", GOALS)
@pytest.mark.parametrize(
    "own",
    [RoomValues("vacuum", 104, 200, 300, 1), RoomValues(None, 105, 200, 300, 1)],
)
def test_a_room_the_user_set_dry_stays_dry(own: RoomValues, goal: Goal) -> None:
    # Mopped in each clean, as one in another mode than Customize does.
    past = cleans(5, run(LIVING, water=3), run(OTHER, water=3, kind=BATHROOM))

    advice = room_advice(home(past, own={OTHER: own}))

    found = values(advice, goal=goal)
    assert (found.mode, found.water, found.route) == ("vacuum", 200, 300)
    # The user knows why.
    assert reasons(advice, goal=goal) == (USUAL,)


def test_a_dry_room_is_not_as_usual_for_its_water() -> None:
    past = cleans(3, run(LIVING, fan=None, passes=None))
    own = {OTHER: RoomValues("vacuum", 104, 200, 300, 1)}

    advice = room_advice(home(past, own=own))

    assert advice.usual == {"water": 202, "route": 300}
    assert reasons(advice) == (BASIC,)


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
    assert reasons(advice, goal=goal) == (USUAL,)


def test_a_room_with_one_pass_only_says_nothing_of_the_passes() -> None:
    own = {LIVING: RoomValues("vac_then_mop", 102, 202, 300, 1)}

    assert "passes" not in room_advice(home(cleans(5, run(LIVING)), own=own)).usual


@pytest.mark.parametrize(
    ("own", "mode"),
    [
        (RoomValues("mop", 105, 203, 300, 1), "vac_and_mop"),
        (RoomValues(None, 102, 202, 300, 1), "vacuum"),
        (RoomValues("vac_and_mop", 102, 202, 300, 1), "vacuum"),
    ],
)
def test_other_modes_of_a_room_give_way(own: RoomValues, mode: str) -> None:
    # A room that is only mopped is vacuumed too; else its past decides.
    advice = room_advice(home(cleans(3, NEVER_WET), own={OTHER: own}))

    assert values(advice).mode == mode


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
    assert reasons(advice) == (USUAL,)
    # The passes are of the goal there, but the suction is as usual.
    assert reasons(advice, goal="quick") == (USUAL,)


def test_a_room_with_nothing_of_the_usual_has_basic_settings() -> None:
    past = cleans(3, run(LIVING, fan=None, water=None, route=None, passes=2))

    advice = room_advice(home(past))

    assert reasons(advice) == (USUAL,)
    assert reasons(advice, goal="quick") == (BASIC,)


def test_a_room_that_is_cleaned_rarely_says_nothing_of_the_passes() -> None:
    past = cleans(3, run(OTHER, passes=2))

    assert room_advice(home(past)).usual["passes"] == 2
    advice = room_advice(home(past, visit_days={OTHER: RARELY}))
    assert "passes" not in advice.usual
    assert values(advice, LIVING).passes == 1


def test_a_vacuum_that_keeps_no_passes_of_a_room_gets_one() -> None:
    past = cleans(3, run(LIVING, passes=2))

    advice = room_advice(home(past, keeps_passes=False, visit_days={OTHER: RARELY}))

    assert "passes" not in advice.usual
    assert {goal: values(advice, goal=goal).passes for goal in GOALS} == dict.fromkeys(
        GOALS, 1
    )
    assert reasons(advice) == (USUAL,)


def test_the_reasons_come_in_their_order() -> None:
    past = cleans(1, run(OTHER, kind=KITCHEN))

    advice = room_advice(home(past, floors={}, visit_days={OTHER: RARELY}))

    assert [item.code for item in reasons(advice)] == ["kind", "floor", "often"]


# A suggestion that was saved


def cleaned_as(advice: Advice, kinds: Mapping[int, int], begin: int) -> PastClean:
    """A clean of the whole home with what was suggested for each room."""
    found = []
    for room in advice.rooms:
        value = room.goals["usual"][0]
        found.append(
            RoomPass(
                room.id,
                600,
                True,
                fan=value.fan - 100,
                water=value.water - 200,
                route=None if value.route is None else value.route - 300,
                passes=value.passes,
                kind=kinds.get(room.id),
            )
        )
    return PastClean(begin, tuple(found))


@pytest.mark.parametrize("features", [LEVELS, SAROS_10R])
@pytest.mark.parametrize(
    "floors", [{}, {1: WOOD, 2: TILE, 3: WOOD, 4: TILE}, dict.fromkeys(range(1, 7), 4)]
)
@pytest.mark.parametrize(
    "past",
    [
        cleans(3, run(1, fan=4, water=3, passes=2), run(2, fan=4, water=3, passes=2)),
        cleans(4, run(1, fan=1, water=1), run(2, fan=1, water=1), run(6, water=0)),
        cleans(3, run(1, fan=8, water=3), run(6, fan=8, water=0)),
        cleans(3, run(1, fan=3, water=2), run(2, fan=3, water=3)),
    ],
)
def test_a_saved_suggestion_never_moves_itself(
    past: list[PastClean], floors: dict[int, int], features: CleanModeFeatures
) -> None:
    kinds = {3: BEDROOM, 4: KITCHEN, 5: BATHROOM}
    past = past + cleans(1, *(run(room, kind=kind) for room, kind in kinds.items()))
    given = home(
        past,
        rooms=dict.fromkeys(range(1, 7), 1000),
        floors=floors,
        # Room 2 is an ordinary one that is cleaned rarely.
        visit_days={2: RARELY},
        features=features,
    )
    first = room_advice(given)
    assert first.usual

    now = first
    for step in range(10):
        saved = {room.id: room.goals["usual"][0] for room in now.rooms}
        clean = cleaned_as(now, kinds, 100 + step)
        given = dataclasses.replace(given, cleans=[*given.cleans, clean], own=saved)
        now = room_advice(given)
        # A setting that was not told before is told once the basic one was used.
        assert now.usual.items() >= first.usual.items()
        assert [{g: v for g, (v, _) in r.goals.items()} for r in now.rooms] == [
            {g: v for g, (v, _) in r.goals.items()} for r in first.rooms
        ]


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
    assert of(advice).wet == (None if expected is None else (200, 320))
    # Nothing is known of a clean without water.
    assert [room.dry for room in advice.rooms] == [None] * 3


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
