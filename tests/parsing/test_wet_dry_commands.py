"""What a request to the dock of a wet-dry vacuum sends, when, and what confirms it."""

from __future__ import annotations

from collections.abc import Collection, Mapping
from typing import get_args

import pytest

from custom_components.roborock_dashboard.parsing.wet_dry import Phase, WetDryDp
from custom_components.roborock_dashboard.parsing.wet_dry_commands import (
    WRITABLE,
    Action,
    Command,
    CommandRefused,
    DockState,
    Refusal,
    Request,
    Setting,
    battery_block,
    build,
    buttons,
    can_reset,
    confirmed,
    editable_settings,
    held_setting,
    is_for_next_time,
    program_choices,
)
from custom_components.roborock_dashboard.parsing.wet_dry_models import (
    MODELS,
    features_of,
)

ACTIONS: tuple[Action, ...] = get_args(Action.__value__)
STARTS: tuple[Action, ...] = ("start_self_clean", "start_drying")
# The bits of data point 235: a setting changed in a self-clean is for the next one,
# and the vacuum says itself whether it may start.
NEXT_TIME = 1 << 6
TELLS_START = 1 << 10
# The F25 Ultra, idle on its dock with nothing in the way: standard, high, quiet.
IDLE = {209: 100, 213: 0, 223: 1, 225: 22, 235: 0, 239: 0, 242: 3}
REQUESTS: dict[Action, Request] = {
    **{
        action: Request(action)
        for action in ACTIONS
        if action not in ("set_program", "reset_part")
    },
    "set_program": Request("set_program", setting="drying", value=5, seen=22),
    "reset_part": Request("reset_part", part="filter"),
}


def state(
    phase: Phase | None = Phase.DOCKED,
    values: Mapping[int, int | None] | None = None,
    *,
    model: str = "a194",
    battery_rose: bool = False,
) -> DockState:
    """The state of a vacuum; ``None`` takes a value out of ``IDLE``."""
    told = {**IDLE, **(values or {})}
    return DockState(
        features=features_of(f"roborock.wdv.{model}"),
        phase=phase,
        values={WetDryDp(dp): value for dp, value in told.items() if value is not None},
        battery_rose=battery_rose,
    )


def program(setting: Setting, value: int | None, seen: int | None) -> Request:
    return Request("set_program", setting=setting, value=value, seen=seen)


def sent(command: Command) -> list[tuple[int, int]]:
    return [(int(dp), value) for dp, value in command.sends.items()]


def refusal(dock: DockState, request: Request) -> tuple[Refusal, int | None] | None:
    try:
        build(dock, request)
    except CommandRefused as err:
        return err.reason, err.needs
    return None


OVER_SELF_CLEAN = {
    Phase.DOCKED,
    Phase.DRYING,
    Phase.CLEANING,
    Phase.OFF_DOCK,
    Phase.SCHEDULED,
    Phase.HANDHELD,
    Phase.COMBO,
}
OVER_DRYING = {
    Phase.DOCKED,
    Phase.SELF_CLEANING,
    Phase.SELF_CLEAN_PAUSED,
    Phase.CLEANING,
    Phase.OFF_DOCK,
    Phase.SCHEDULED,
    Phase.HANDHELD,
    Phase.COMBO,
}


@pytest.mark.parametrize(
    ("action", "phase", "values", "sends", "phases", "settles"),
    [
        (
            "start_self_clean",
            Phase.DOCKED,
            {223: 2},
            [(203, 2), (200, 1)],
            {Phase.SELF_CLEANING},
            False,
        ),
        (
            "start_self_clean",
            Phase.DOCKED,
            {223: None},
            [(200, 1)],
            {Phase.SELF_CLEANING},
            False,
        ),
        (
            "start_self_clean",
            Phase.DOCKED,
            {223: 0},
            [(200, 1)],
            {Phase.SELF_CLEANING},
            False,
        ),
        # A code that is no intensity is never written.
        (
            "start_self_clean",
            Phase.DOCKED,
            {223: 9},
            [(200, 1)],
            {Phase.SELF_CLEANING},
            False,
        ),
        (
            "pause_self_clean",
            Phase.SELF_CLEANING,
            {},
            [(200, 2)],
            {Phase.SELF_CLEAN_PAUSED},
            True,
        ),
        (
            "resume_self_clean",
            Phase.SELF_CLEAN_PAUSED,
            {},
            [(200, 1)],
            {Phase.SELF_CLEANING},
            False,
        ),
        (
            "stop_self_clean",
            Phase.SELF_CLEANING,
            {},
            [(200, 0)],
            OVER_SELF_CLEAN,
            True,
        ),
        (
            "stop_self_clean",
            Phase.SELF_CLEAN_PAUSED,
            {},
            [(200, 0)],
            OVER_SELF_CLEAN,
            True,
        ),
        (
            "start_drying",
            Phase.DOCKED,
            {},
            [(204, 1), (200, 1)],
            {Phase.DRYING},
            False,
        ),
        ("stop_drying", Phase.DRYING, {}, [(200, 0)], OVER_DRYING, False),
    ],
)
def test_the_message_of_each_action(  # noqa: PLR0913, PLR0917 - the columns of the table
    action: Action,
    phase: Phase,
    values: dict[int, int | None],
    sends: list[tuple[int, int]],
    phases: set[Phase],
    settles: bool,
) -> None:
    command = build(state(phase, values), Request(action))
    assert sent(command) == sends
    assert command.phases == phases
    assert command.echo == {}
    assert command.settles is settles


@pytest.mark.parametrize(
    ("model", "request_", "sends", "echo"),
    [
        ("a194", program("temperature", 4, 3), [(242, 4)], {242: 4}),
        (
            "a194",
            program("intensity", 1, 1),
            [(203, 1), (223, 1), (239, 0)],
            {223: 1, 239: 0},
        ),
        (
            "a194",
            program("intensity", 3, 1),
            [(203, 1), (223, 1), (239, 1)],
            {223: 1, 239: 1},
        ),
        (
            "a194",
            program("intensity", 2, 1),
            [(203, 2), (223, 2), (239, 0)],
            {223: 2, 239: 0},
        ),
        ("a56", program("intensity", 1, 1), [(203, 1), (223, 1)], {223: 1}),
        ("a56", program("intensity", 2, 1), [(203, 2), (223, 2)], {223: 2}),
        ("a194", program("drying", 22, 22), [(225, 22)], {225: 22}),
        ("a194", Request("reset_part", part="filter"), [(218, 1)], {218: None}),
        ("a194", Request("reset_part", part="brush"), [(219, 1)], {219: None}),
    ],
)
def test_the_message_of_a_setting_and_a_reset(
    model: str,
    request_: Request,
    sends: list[tuple[int, int]],
    echo: dict[int, int | None],
) -> None:
    command = build(state(model=model), request_)
    assert sent(command) == sends
    assert command.echo == echo
    assert command.phases == frozenset()
    assert command.settles is False


def test_the_data_points_that_may_be_written() -> None:
    assert {200, 203, 204, 218, 219, 223, 225, 239, 242} == WRITABLE


def test_no_model_gets_another_data_point_or_an_unknown_value() -> None:
    allowed = {
        200: {0, 1, 2},
        203: {1, 2},
        204: {1},
        218: {1},
        219: {1},
        223: {1, 2},
        225: {5, 13, 15, 22, 30, 60, 90, 120, 180, 240, 300, 360},
        239: {0, 1},
        242: {1, 2, 3, 4},
    }
    came: dict[int, set[int]] = {}
    for model in MODELS:
        for phase in Phase:
            for dock_type in (None, 1, 2):
                dock = state(
                    phase, {235: NEXT_TIME | 1, 243: dock_type, 223: 2}, model=model
                )
                held = {"temperature": 3, "intensity": 2, "drying": 22}
                requests = [
                    *(Request(action) for action in ACTIONS),
                    Request("reset_part", part="filter"),
                    Request("reset_part", part="brush"),
                    *(
                        program(setting, value, held[setting])
                        for setting in get_args(Setting.__value__)
                        for value in range(-2, 400)
                    ),
                ]
                for request in requests:
                    try:
                        command = build(dock, request)
                    except CommandRefused:
                        continue
                    for dp, value in command.sends.items():
                        came.setdefault(int(dp), set()).add(value)
    # Deep was held, so a start sent only that; the rest came from the choices.
    assert came == allowed


ALLOWED: dict[Action, set[Phase]] = {
    "start_self_clean": {Phase.DOCKED},
    "pause_self_clean": {Phase.SELF_CLEANING},
    "resume_self_clean": {Phase.SELF_CLEAN_PAUSED},
    "stop_self_clean": {Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED},
    "start_drying": {Phase.DOCKED},
    "stop_drying": {Phase.DRYING},
    "set_program": {Phase.DOCKED, Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED},
    "reset_part": {
        Phase.DOCKED,
        Phase.CLEANING,
        Phase.OFF_DOCK,
        Phase.SELF_CLEANING,
        Phase.SELF_CLEAN_PAUSED,
        Phase.DRYING,
        Phase.SCHEDULED,
        Phase.HANDHELD,
        Phase.COMBO,
    },
}


@pytest.mark.parametrize("phase", [*Phase, None])
@pytest.mark.parametrize("action", ACTIONS)
def test_an_action_goes_only_in_its_phases(action: Action, phase: Phase | None) -> None:
    expected = None if phase in ALLOWED[action] else ("state_changed", None)
    assert refusal(state(phase), REQUESTS[action]) == expected


@pytest.mark.parametrize(
    "phase",
    [
        Phase.CLEANING,
        Phase.OFF_DOCK,
        Phase.HANDHELD,
        Phase.COMBO,
        Phase.SCHEDULED,
        Phase.UNKNOWN,
        None,
    ],
)
@pytest.mark.parametrize("model", ["a194", "a111", "a56"])
def test_nothing_that_stops_goes_while_the_vacuum_cleans(
    model: str, phase: Phase | None
) -> None:
    dock = state(phase, {243: 2}, model=model)
    for request in (*REQUESTS.values(), Request("reset_part", part="brush")):
        try:
            command = build(dock, request)
        except CommandRefused:
            continue
        assert WetDryDp.START not in command.sends


@pytest.mark.parametrize("phase", list(Phase))
@pytest.mark.parametrize("action", ACTIONS)
def test_the_phase_of_the_request_confirms_nothing(
    action: Action, phase: Phase
) -> None:
    """Else a state from before the send would pass for the answer."""
    try:
        command = build(state(phase), REQUESTS[action])
    except CommandRefused:
        return
    assert phase not in command.phases
    assert Phase.UNKNOWN not in command.phases
    assert bool(command.phases) is not bool(command.echo)


# The battery.


@pytest.mark.parametrize(
    ("model", "values", "action", "expected"),
    [
        # The limit itself is enough.
        ("a194", {209: 14, 242: 4}, "start_self_clean", ("battery", 15)),
        ("a194", {209: 15, 242: 4}, "start_self_clean", None),
        ("a194", {209: 9}, "start_self_clean", ("battery", 10)),
        ("a194", {209: 10}, "start_self_clean", None),
        ("a194", {209: 9}, "start_drying", ("battery", 10)),
        ("a194", {209: 10}, "start_drying", None),
        ("a111", {209: 19}, "start_self_clean", ("battery", 20)),
        # Auto drying counts only when it is on, and by its mode.
        ("a321", {209: 1, 213: 0, 225: 5}, "start_self_clean", ("battery", 10)),
        ("a321", {209: 1, 213: 1, 225: 22}, "start_self_clean", ("battery", 15)),
        ("a321", {209: 1, 213: 1, 225: 16}, "start_self_clean", ("battery", 15)),
        ("a321", {209: 1, 213: 1, 225: 15}, "start_self_clean", ("battery", 20)),
        (
            "a321",
            {209: 1, 213: 1, 225: 5, 242: 4},
            "start_self_clean",
            ("battery", 25),
        ),
        ("a321", {209: 1, 225: 22}, "start_drying", ("battery", 5)),
        ("a321", {209: 1, 225: 5}, "start_drying", ("battery", 10)),
        # What is not known counts as the value with the highest limit.
        ("a194", {209: 14, 242: None}, "start_self_clean", ("battery", 15)),
        (
            "a321",
            {209: 24, 213: None, 225: None, 242: None},
            "start_self_clean",
            ("battery", 25),
        ),
        ("a321", {209: 1, 213: 2, 225: 22}, "start_self_clean", ("battery", 15)),
        ("a321", {209: 9, 225: None}, "start_drying", ("battery", 10)),
        # Without the level nothing starts, but a drying that is not checked.
        ("a194", {209: None}, "start_self_clean", ("battery_unknown", None)),
        ("a194", {209: None}, "start_drying", ("battery_unknown", None)),
        ("a56", {209: None}, "start_self_clean", ("battery_unknown", None)),
        ("a56", {209: None}, "start_drying", None),
        ("a111", {209: 0}, "start_drying", None),
        # Without the features of the vacuum the table decides.
        ("a194", {209: 9, 235: None, 276: 3}, "start_drying", ("battery", 10)),
        ("a194", {209: 10, 235: None, 276: 0}, "start_drying", None),
        ("a194", {209: 10, 235: 0, 276: 0}, "start_drying", None),
    ],
)
def test_a_start_needs_enough_battery(
    model: str,
    values: dict[int, int | None],
    action: Action,
    expected: tuple[Refusal, int | None] | None,
) -> None:
    dock = state(values=values, model=model)
    assert battery_block(dock, action) == expected
    assert refusal(dock, Request(action)) == expected


@pytest.mark.parametrize(
    ("model", "allowed", "level", "self_clean", "drying"),
    [
        # The vacuum's word goes before the table, both ways.
        ("a194", 1, 1, None, ("battery_vacuum", None)),
        ("a194", 2, 100, ("battery_vacuum", None), None),
        ("a194", 3, 1, None, None),
        ("a194", 0, 100, ("battery_vacuum", None), ("battery_vacuum", None)),
        ("a194", None, 100, ("battery_unknown", None), ("battery_unknown", None)),
        ("a194", 3, None, ("battery_unknown", None), ("battery_unknown", None)),
        # A drying that the table does not check is not asked about.
        ("a56", 0, 100, ("battery_vacuum", None), None),
        ("a56", None, 100, ("battery_unknown", None), None),
    ],
)
def test_a_vacuum_that_says_itself_whether_it_may_start(
    model: str,
    allowed: int | None,
    level: int | None,
    self_clean: tuple[Refusal, int | None] | None,
    drying: tuple[Refusal, int | None] | None,
) -> None:
    dock = state(values={235: TELLS_START, 276: allowed, 209: level}, model=model)
    assert refusal(dock, Request("start_self_clean")) == self_clean
    assert refusal(dock, Request("start_drying")) == drying


def test_an_old_no_of_the_vacuum_gives_way_to_the_table() -> None:
    def block(level: int, allowed: int | None) -> tuple[Refusal, int | None] | None:
        values = {235: TELLS_START, 276: allowed, 209: level}
        return battery_block(state(values=values, battery_rose=True), "start_drying")

    assert block(9, 0) == ("battery", 10)
    assert block(10, 0) is None
    # A yes stays one, and an answer that never came does not become one.
    assert block(9, 2) is None
    assert block(100, None) == ("battery_unknown", None)


@pytest.mark.parametrize(
    ("action", "phase"),
    [(action, phase) for action in ACTIONS for phase in sorted(ALLOWED[action])],
)
def test_only_a_start_asks_for_the_battery(action: Action, phase: Phase) -> None:
    for values in ({209: None}, {209: 0}, {235: TELLS_START | NEXT_TIME, 276: 0}):
        dock = state(phase, values)
        blocked = action in STARTS
        assert (battery_block(dock, action) is not None) is blocked
        assert (refusal(dock, REQUESTS[action]) is not None) is blocked


# What a model offers.


@pytest.mark.parametrize("action", ["pause_self_clean", "resume_self_clean"])
@pytest.mark.parametrize("phase", list(Phase))
def test_a_model_without_a_pause(action: Action, phase: Phase) -> None:
    dock = state(phase, model="a111")
    assert refusal(dock, Request(action)) == ("not_offered", None)


@pytest.mark.parametrize("model", ["a999", "a112"])
@pytest.mark.parametrize("phase", [*Phase, None])
def test_a_basic_model_has_no_control(model: str, phase: Phase | None) -> None:
    dock = state(phase, model=model)
    for request in REQUESTS.values():
        assert refusal(dock, request) == ("not_offered", None)
    assert buttons(dock) == ()
    assert program_choices(dock) == {}
    for action in STARTS:
        assert battery_block(dock, action) == ("battery_unknown", None)


@pytest.mark.parametrize(
    ("model", "phase", "expected"),
    [
        ("a194", Phase.DOCKED, ("start_self_clean", "start_drying")),
        ("a194", Phase.SELF_CLEANING, ("pause_self_clean", "stop_self_clean")),
        ("a194", Phase.SELF_CLEAN_PAUSED, ("resume_self_clean", "stop_self_clean")),
        ("a194", Phase.DRYING, ("stop_drying",)),
        ("a111", Phase.SELF_CLEANING, ("stop_self_clean",)),
        ("a111", Phase.SELF_CLEAN_PAUSED, ("stop_self_clean",)),
        ("a194", Phase.CLEANING, ()),
        ("a194", Phase.OFF_DOCK, ()),
        ("a194", Phase.SCHEDULED, ()),
        ("a194", Phase.HANDHELD, ()),
        ("a194", Phase.COMBO, ()),
        ("a194", Phase.UNKNOWN, ()),
        ("a194", None, ()),
    ],
)
def test_the_buttons_of_each_phase(
    model: str, phase: Phase | None, expected: tuple[Action, ...]
) -> None:
    # Also with an empty battery: a start that is held back keeps its button.
    assert buttons(state(phase, {209: 0}, model=model)) == expected


@pytest.mark.parametrize(
    ("model", "values", "expected"),
    [
        (
            "a194",
            {},
            {"temperature": (3, 4), "intensity": (3, 1, 2), "drying": (5, 22)},
        ),
        (
            "a56",
            {},
            {"intensity": (1, 2), "drying": (60, 120, 180, 240, 300, 360)},
        ),
        ("a111", {}, {"temperature": (1, 2, 3), "intensity": (3, 1, 2)}),
        (
            "a111",
            {243: 2, 235: 1},
            {
                "temperature": (1, 2, 3),
                "intensity": (3, 1, 2),
                "drying": (5, 13, 15),
            },
        ),
    ],
)
def test_the_program_to_choose_from(
    model: str,
    values: dict[int, int | None],
    expected: dict[Setting, tuple[int, ...]],
) -> None:
    assert program_choices(state(values=values, model=model)) == expected


@pytest.mark.parametrize(
    ("model", "request_"),
    [
        ("a194", program("temperature", 1, 3)),
        ("a194", program("intensity", 0, 1)),
        ("a194", program("drying", 15, 22)),
        ("a194", program("drying", None, 22)),
        ("a194", Request("set_program", value=4, seen=3)),
        ("a194", Request("reset_part")),
        ("a56", program("temperature", 3, 3)),
        ("a56", program("intensity", 3, 1)),
        # The type of the dock is not known.
        ("a111", program("drying", 5, 22)),
    ],
)
def test_what_a_model_does_not_offer_is_refused(model: str, request_: Request) -> None:
    # Before anything else is looked at.
    for phase in (Phase.DOCKED, Phase.DRYING, None):
        dock = state(phase, model=model)
        assert refusal(dock, request_) == ("not_offered", None)


# A change of the program.


@pytest.mark.parametrize(
    ("setting", "value", "held", "seen", "expected"),
    [
        ("temperature", 4, {}, 4, "settings_changed"),
        ("temperature", 4, {}, None, "settings_changed"),
        ("temperature", 4, {242: None}, 3, "settings_changed"),
        ("temperature", 4, {242: None}, None, None),
        ("drying", 5, {}, 5, "settings_changed"),
        # A value that is not offered can be left.
        ("drying", 5, {225: 60}, 60, None),
        # Smart is held as standard with a flag.
        ("intensity", 2, {239: 1}, 1, "settings_changed"),
        ("intensity", 2, {239: 1}, 3, None),
        ("intensity", 2, {239: 0}, 3, "settings_changed"),
        ("intensity", 1, {223: 2}, 2, None),
    ],
)
def test_a_change_goes_only_from_the_value_the_user_saw(
    setting: Setting,
    value: int,
    held: dict[int, int | None],
    seen: int | None,
    expected: str | None,
) -> None:
    result = refusal(state(values=held), program(setting, value, seen))
    assert result == (None if expected is None else (expected, None))


@pytest.mark.parametrize("phase", [Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED])
@pytest.mark.parametrize(
    ("setting", "value", "seen"), [("temperature", 4, 3), ("intensity", 2, 1)]
)
def test_a_change_that_would_end_the_self_clean_is_refused(
    phase: Phase, setting: Setting, value: int, seen: int
) -> None:
    request = program(setting, value, seen)
    for info in (0, None, ~NEXT_TIME & 0xFFF):
        assert refusal(state(phase, {235: info}), request) == ("next_time_only", None)
    assert refusal(state(phase, {235: NEXT_TIME}), request) is None
    # The drying of the next time never needs the vacuum to say so.
    drying = program("drying", 5, 22)
    for info in (0, None):
        assert refusal(state(phase, {235: info}), drying) is None


@pytest.mark.parametrize(
    ("setting", "value", "seen"),
    [("temperature", 4, 3), ("intensity", 2, 1), ("drying", 5, 22)],
)
def test_no_change_goes_while_it_dries(setting: Setting, value: int, seen: int) -> None:
    dock = state(Phase.DRYING, {235: NEXT_TIME})
    assert refusal(dock, program(setting, value, seen)) == ("state_changed", None)


def test_the_order_of_the_refusals() -> None:
    """The first that applies: the offer, the phase, what was seen, the next time."""
    paused = Phase.SELF_CLEAN_PAUSED
    assert refusal(state(Phase.DRYING), program("temperature", 9, 4)) == (
        "not_offered",
        None,
    )
    assert refusal(state(Phase.DRYING), program("temperature", 4, 4)) == (
        "state_changed",
        None,
    )
    assert refusal(state(paused), program("temperature", 4, 4)) == (
        "settings_changed",
        None,
    )
    assert refusal(state(paused, {209: 0}), Request("start_drying")) == (
        "state_changed",
        None,
    )


def test_a_refusal_says_why() -> None:
    err = CommandRefused("battery", 15)
    assert (str(err), err.reason, err.needs) == ("battery", "battery", 15)
    assert CommandRefused("not_offered").needs is None


# What confirms a request.


@pytest.mark.parametrize(
    ("phase", "request_", "after", "values", "came", "expected"),
    [
        # The phase alone judges a resume, whatever came.
        (
            Phase.SELF_CLEAN_PAUSED,
            Request("resume_self_clean"),
            Phase.SELF_CLEANING,
            {},
            {200},
            True,
        ),
        (
            Phase.SELF_CLEAN_PAUSED,
            Request("resume_self_clean"),
            Phase.SELF_CLEAN_PAUSED,
            {200: 1},
            {200},
            False,
        ),
        # A level that came back does not prove a start.
        (
            Phase.DOCKED,
            Request("start_self_clean"),
            Phase.DOCKED,
            {200: 1, 203: 1},
            {200, 203},
            False,
        ),
        (
            Phase.DOCKED,
            Request("start_self_clean"),
            Phase.DRYING,
            {},
            {200, 201},
            False,
        ),
        (Phase.DRYING, Request("stop_drying"), Phase.DOCKED, {}, {201}, True),
        (Phase.DRYING, Request("stop_drying"), Phase.UNKNOWN, {}, {201}, False),
        (Phase.DRYING, Request("stop_drying"), None, {}, {200}, False),
        # An intensity: the vacuum may not repeat what did not change.
        (
            Phase.DOCKED,
            program("intensity", 2, 3),
            Phase.DOCKED,
            {203: 2, 223: 2, 239: 0},
            {223},
            True,
        ),
        # The level of a run alone may be a late echo of another request.
        (
            Phase.DOCKED,
            program("intensity", 2, 3),
            Phase.DOCKED,
            {203: 2, 223: 2, 239: 0},
            {203},
            False,
        ),
        (
            Phase.DOCKED,
            program("intensity", 2, 3),
            Phase.DOCKED,
            {203: 2, 223: 2, 239: 1},
            {203, 223},
            False,
        ),
        (
            Phase.DOCKED,
            program("intensity", 2, 3),
            Phase.DOCKED,
            {203: 2, 223: 2},
            {203, 223},
            False,
        ),
        (
            Phase.DOCKED,
            program("intensity", 2, 3),
            Phase.DOCKED,
            {203: 2, 223: 2, 239: 0},
            {201, 209},
            False,
        ),
        # A value held from before the send is no answer.
        (
            Phase.DOCKED,
            program("temperature", 4, 3),
            Phase.DOCKED,
            {242: 4},
            set(),
            False,
        ),
        (
            Phase.DOCKED,
            program("temperature", 4, 3),
            Phase.DOCKED,
            {242: 4},
            {242},
            True,
        ),
        (
            Phase.DOCKED,
            program("temperature", 4, 3),
            Phase.DOCKED,
            {242: 3},
            {242},
            False,
        ),
        # A setting does not need the phase.
        (Phase.DOCKED, program("temperature", 4, 3), None, {242: 4}, {242}, True),
        (
            Phase.DOCKED,
            Request("reset_part", part="filter"),
            Phase.DOCKED,
            {218: 1},
            set(),
            False,
        ),
        (
            Phase.DOCKED,
            Request("reset_part", part="filter"),
            Phase.DOCKED,
            {218: 1, 219: 1},
            {219},
            False,
        ),
        (
            Phase.DOCKED,
            Request("reset_part", part="filter"),
            Phase.DOCKED,
            {218: 0},
            {218},
            True,
        ),
    ],
)
def test_what_confirms_a_request(  # noqa: PLR0913, PLR0917 - the columns of the table
    phase: Phase,
    request_: Request,
    after: Phase | None,
    values: dict[int, int],
    came: Collection[int],
    expected: bool,
) -> None:
    held = {239: 1} if request_.setting == "intensity" else {}
    command = build(state(phase, held), request_)
    told = {WetDryDp(dp): value for dp, value in values.items()}
    assert confirmed(command, after, told, {WetDryDp(dp) for dp in came}) is expected


def test_a_true_is_no_number() -> None:
    dock = state(values={223: 2})
    assert refusal(dock, program("intensity", True, 2)) == ("not_offered", None)


@pytest.mark.parametrize(
    ("phase", "request_", "during"),
    [
        (Phase.DRYING, Request("stop_drying"), {Phase.DRYING}),
        # What would be the next one's only is not for a self-clean that runs.
        (Phase.DOCKED, program("temperature", 4, 3), {Phase.DOCKED}),
        (
            Phase.DOCKED,
            program("drying", 5, 22),
            {Phase.DOCKED, Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED},
        ),
        (
            Phase.CLEANING,
            Request("reset_part", part="brush"),
            set(Phase) - {Phase.UNKNOWN},
        ),
    ],
)
def test_a_command_knows_in_which_phases_it_may_go(
    phase: Phase, request_: Request, during: set[Phase]
) -> None:
    assert build(state(phase), request_).during == during


@pytest.mark.parametrize(
    "request_",
    [
        Request("start_self_clean"),
        program("temperature", 4, 3),
        Request("reset_part", part="brush"),
    ],
)
def test_a_command_cannot_be_changed(request_: Request) -> None:
    command = build(state(Phase.DOCKED), request_)
    for values in (command.sends, command.echo):
        with pytest.raises(TypeError):
            values[WetDryDp.START] = 0  # type: ignore[index]  # that is the point


def test_an_unchanged_value_of_an_intensity_that_came_alone_confirms_it() -> None:
    """The known limit that ``confirmed`` names."""
    command = build(state(Phase.DOCKED), program("intensity", 1, 1))
    held = {
        WetDryDp.AUTO_SELF_CLEAN_SET_MODE: 1,
        WetDryDp.AUTO_SMART_SELF_CLEAN_SET: 0,
    }
    came = {WetDryDp.AUTO_SMART_SELF_CLEAN_SET}
    assert confirmed(command, Phase.DOCKED, held, came)


@pytest.mark.parametrize("phase", [*Phase, None])
@pytest.mark.parametrize("features", [0, NEXT_TIME, None])
@pytest.mark.parametrize("model", ["a194", "a111", "a56", "a999"])
def test_what_is_offered_is_what_goes(
    model: str, features: int | None, phase: Phase | None
) -> None:
    """The card shows by the same rules as those that judge a request."""
    dock = state(phase, {235: features, 243: 2}, model=model)
    goes = [
        setting
        for setting, values in program_choices(dock).items()
        if refusal(dock, program(setting, values[0], held_setting(dock, setting)))
        is None
    ]
    assert list(editable_settings(dock)) == goes
    reset = Request("reset_part", part="filter")
    assert can_reset(dock) is (refusal(dock, reset) is None)
    assert is_for_next_time(dock) is (
        phase in {Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED}
    )
