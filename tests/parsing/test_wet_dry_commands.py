"""What a request to the dock of a wet-dry vacuum sends, when, and what confirms it."""

from __future__ import annotations

from collections.abc import Collection, Mapping
from typing import get_args

import pytest

from custom_components.roborock_dashboard.parsing.wet_dry import Phase, WetDryDp
from custom_components.roborock_dashboard.parsing.wet_dry_commands import (
    WRITABLE,
    Action,
    Cleaning,
    CleaningSetting,
    Command,
    CommandRefused,
    DockState,
    Period,
    Refusal,
    Request,
    Setting,
    SettingState,
    Value,
    battery_block,
    build,
    buttons,
    can_reset,
    can_set,
    cleaning,
    confirmed,
    editable_settings,
    held_setting,
    is_for_next_time,
    program_choices,
    settings,
)
from custom_components.roborock_dashboard.parsing.wet_dry_models import (
    MODELS,
    CleanMode,
    SettingKey,
    features_of,
)
from tests.parsing.test_wet_dry_models import SETTINGS_ROWS

ACTIONS: tuple[Action, ...] = get_args(Action.__value__)
STARTS: tuple[Action, ...] = ("start_self_clean", "start_drying")
# The bits of data point 235: a setting changed in a self-clean is for the next one,
# and the vacuum says itself whether it may start.
NEXT_TIME = 1 << 6
TELLS_START = 1 << 10
# Data point 222 is not the start when unlocked.
OTHER_UNLOCK = 1 << 3
# The F25 Ultra, idle on its dock with nothing in the way: standard, high, quiet; the
# lowest suction in both modes, medium water.
IDLE = {
    **{205: 1, 206: 2, 207: 3, 208: 1, 244: 2, 245: 1},
    **{209: 100, 213: 0, 223: 1, 225: 22, 235: 0, 239: 0, 242: 3},
    **{212: 0, 221: 50, 222: 0, 226: 0, 227: 1320, 228: 360},
    **{238: 2, 240: 1, 241: 2},
}
REQUESTS: dict[Action, Request] = {
    **{
        action: Request(action)
        for action in ACTIONS
        if action not in ("set_program", "reset_part", "set_cleaning", "set_setting")
    },
    "set_program": Request("set_program", setting="drying", value=5, seen=22),
    "reset_part": Request("reset_part", part="filter"),
    "set_cleaning": Request("set_cleaning", setting="water", value=4, seen=3, mode=1),
    "set_setting": Request("set_setting", setting="volume", value=0, seen=50),
}


def state(
    phase: Phase | None = Phase.DOCKED,
    values: Mapping[int, int | None] | None = None,
    *,
    model: str = "a194",
    battery_rose: bool = False,
    old: Collection[int] = (),
) -> DockState:
    """The state of a vacuum; ``None`` takes a value out of ``IDLE``.

    ``old``: held, but not told since the last gap or our last command with it.
    """
    merged = {**IDLE, **(values or {})}
    held = {WetDryDp(dp): value for dp, value in merged.items() if value is not None}
    return DockState(
        features=features_of(f"roborock.wdv.{model}"),
        phase=phase,
        values=held,
        battery_rose=battery_rose,
        told=frozenset(held) - {WetDryDp(dp) for dp in old},
    )


def program(setting: Setting, value: int | None, seen: int | None) -> Request:
    return Request("set_program", setting=setting, value=value, seen=seen)


def adjust(
    setting: CleaningSetting, value: Value | None, seen: Value | None, mode: int = 1
) -> Request:
    return Request("set_cleaning", setting=setting, value=value, seen=seen, mode=mode)


def change(setting: SettingKey, value: Value | None, seen: Value | None) -> Request:
    return Request("set_setting", setting=setting, value=value, seen=seen)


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
    assert {
        *(200, 203, 204, 206, 207, 208, 212, 213, 218, 219, 221, 222, 223, 225),
        *(226, 227, 228, 238, 239, 240, 241, 242, 244, 245),
    } == WRITABLE
    assert len(WRITABLE) == 24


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
    "set_cleaning": {Phase.DOCKED, Phase.OFF_DOCK},
    "set_setting": set(Phase) - {Phase.UNKNOWN},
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
    assert cleaning(dock) is None
    assert settings(dock) == ()
    assert can_set(dock) is False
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


# The suction and the water of the mode that is on, and the settings of the vacuum.


ON = Period(on=True, start=1320, end=420)
NIGHT_ON = Period(on=True, start=1320, end=360)
NIGHT_OFF = Period(on=False, start=1320, end=360)
SPONGE = {205: 3}


@pytest.mark.parametrize(
    ("model", "phase", "values", "request_", "sends"),
    [
        # A pair: both in one message, the suction first.
        ("a194", Phase.DOCKED, {}, adjust("suction", 2, 2), [(206, 2), (208, 1)]),
        ("a194", Phase.DOCKED, {}, adjust("suction", 3, 2), [(206, 3), (208, 2)]),
        ("a194", Phase.DOCKED, {}, adjust("suction", 4, 2), [(206, 4), (208, 2)]),
        *(
            ("a194", Phase.OFF_DOCK, SPONGE, adjust("suction", value, 2, 3), pair)
            for value, pair in (
                (2, [(244, 2), (245, 1)]),
                (3, [(244, 3), (245, 2)]),
                (4, [(244, 4), (245, 2)]),
            )
        ),
        *(
            (model, Phase.DOCKED, values, adjust("suction", 3, 2, mode), [(dp, 3)])
            for model in ("a251", "a366")
            for values, mode, dp in (({}, 1, 206), (SPONGE, 3, 244))
        ),
        *(
            (model, Phase.DOCKED, {}, adjust("water", value, 3), [(207, value)])
            for model in ("a194", "a251")
            for value in (2, 3, 4)
        ),
        ("a56", Phase.DOCKED, {}, change("self_clean_docked", 1, 0), [(212, 1)]),
        ("a194", Phase.DOCKED, {213: 1}, change("auto_dry", 0, 1), [(213, 0)]),
        ("a194", Phase.DOCKED, {}, change("solution", 3, 2), [(238, 3)]),
        ("a194", Phase.DOCKED, {}, change("wheel_assist", 1, 2), [(241, 1)]),
        ("a202", Phase.DOCKED, {}, change("dirt_light", 2, 1), [(240, 2)]),
        ("a56", Phase.DOCKED, {}, change("start_unlocked", 1, 0), [(222, 1)]),
        ("a194", Phase.DOCKED, {}, change("volume", 0, 50), [(221, 0)]),
        ("a194", Phase.DOCKED, {}, change("volume", 100, 50), [(221, 100)]),
        (
            "a56",
            Phase.DOCKED,
            {},
            change("screen_off", ON, NIGHT_OFF),
            [(226, 1), (227, 1320), (228, 420)],
        ),
        (
            "a56",
            Phase.DOCKED,
            {226: 1},
            change("screen_off", NIGHT_OFF, NIGHT_ON),
            [(226, 0), (227, 1320), (228, 360)],
        ),
    ],
)
def test_the_message_of_a_change(
    model: str,
    phase: Phase,
    values: dict[int, int | None],
    request_: Request,
    sends: list[tuple[int, int]],
) -> None:
    command = build(state(phase, values, model=model), request_)
    assert sent(command) == sends
    assert command.echo == dict(sends)
    assert command.phases == frozenset()
    assert command.settles is False
    # Only a change of the suction or the water hangs on the mode.
    assert command.mode == request_.mode


@pytest.mark.parametrize("phase", [*Phase, None])
@pytest.mark.parametrize("mode", [1, 3])
def test_suction_and_water_go_in_two_phases_only(
    mode: int, phase: Phase | None
) -> None:
    dock = state(phase, {205: mode})
    goes = phase in {Phase.DOCKED, Phase.OFF_DOCK}
    requests = [adjust("suction", 3, 2, mode)]
    if mode == 1:
        requests.append(adjust("water", 4, 3))
    for request in requests:
        assert refusal(dock, request) == (None if goes else ("state_changed", None))
        if goes:
            assert build(dock, request).during == {Phase.DOCKED, Phase.OFF_DOCK}
    held = cleaning(dock)
    assert held is not None
    assert held.editable == (tuple(r.setting for r in requests) if goes else ())


@pytest.mark.parametrize("phase", [*Phase, None])
def test_a_setting_goes_in_every_known_phase(phase: Phase | None) -> None:
    goes = phase in {
        Phase.SELF_CLEANING,
        Phase.SELF_CLEAN_PAUSED,
        Phase.DRYING,
        Phase.CLEANING,
        Phase.OFF_DOCK,
        Phase.DOCKED,
        Phase.HANDHELD,
        Phase.COMBO,
        Phase.SCHEDULED,
    }
    dock = state(phase, model="a56")
    for request in (change("auto_dry", 1, 0), change("screen_off", ON, NIGHT_OFF)):
        assert refusal(dock, request) == (None if goes else ("state_changed", None))
        if goes:
            assert build(dock, request).during == set(Phase) - {Phase.UNKNOWN}
    assert can_set(dock) is goes
    # The rows stay.
    assert settings(dock) == settings(state(model="a56"))


@pytest.mark.parametrize(
    ("held", "old", "request_", "asked", "came", "expected"),
    [
        ({206: 2, 208: 1}, (), adjust("suction", 3, 2), (3, 2), {206}, False),
        ({206: 2, 208: 1}, (), adjust("suction", 3, 2), (3, 2), {208}, False),
        ({206: 2, 208: 1}, (), adjust("suction", 3, 2), (3, 2), {206, 208}, True),
        ({206: 3, 208: 2}, (), adjust("suction", 4, 3), (4, 2), {206}, True),
        ({206: 3, 208: 2}, (), adjust("suction", 4, 3), (4, 2), {208}, False),
        ({206: 3, 208: 2}, {208}, adjust("suction", 4, 3), (4, 2), {206}, False),
        ({206: 3, 208: 2}, {208}, adjust("suction", 4, 3), (4, 2), {206, 208}, True),
        ({206: 3, 208: 2}, (), adjust("suction", 4, 3), (4, 2), set(), False),
        # Held and told as asked: any of them, but one has to come.
        ({206: 3, 208: 2}, (), adjust("suction", 3, 3), (3, 2), {208}, True),
        ({206: 3, 208: 2}, (), adjust("suction", 3, 3), (3, 2), {201}, False),
        (
            {},
            (),
            change("screen_off", NIGHT_ON, NIGHT_OFF),
            (1, 1320, 360),
            {226},
            True,
        ),
        ({}, (), change("screen_off", ON, NIGHT_OFF), (1, 1320, 420), {226}, False),
        ({}, (), change("screen_off", ON, NIGHT_OFF), (1, 1320, 420), {228}, False),
        (
            {},
            (),
            change("screen_off", ON, NIGHT_OFF),
            (1, 1320, 420),
            {226, 228},
            True,
        ),
        ({}, (), change("screen_off", ON, NIGHT_OFF), (1, 1320, 420), set(), False),
    ],
)
def test_what_confirms_a_message_of_several_values(  # noqa: PLR0913, PLR0917 - the columns of the table
    held: dict[int, int | None],
    old: Collection[int],
    request_: Request,
    asked: tuple[int, ...],
    came: Collection[int],
    expected: bool,
) -> None:
    """What had to change has to come; what is so already may be left out."""
    dock = state(values=held, model="a56" if len(asked) == 3 else "a194", old=old)
    command = build(dock, request_)
    assert tuple(command.sends.values()) == asked
    # What came is as asked, the rest is held as before.
    now = {**dock.values, **{dp: v for dp, v in command.sends.items() if dp in came}}
    assert confirmed(command, None, now, {WetDryDp(dp) for dp in came}) is expected
    # Whatever is held, all that must come has to.
    must = {dp for dp, value in command.sends.items() if dock.values[dp] != value}
    assert command.must_come == must | {WetDryDp(dp) for dp in old}


def test_an_intensity_still_confirms_with_one_value() -> None:
    command = build(state(values={239: 1}, old={223}), program("intensity", 2, 3))
    assert command.must_come == frozenset()
    now = {WetDryDp(223): 2, WetDryDp(239): 0}
    assert confirmed(command, Phase.DOCKED, now, {WetDryDp(223)})


@pytest.mark.parametrize(
    ("model", "request_", "told"),
    [
        ("a194", adjust("suction", 3, 2), {206: 3, 208: 1}),
        ("a194", adjust("suction", 3, 2), {206: 4, 208: 2}),
        ("a194", adjust("suction", 3, 2), {206: 2, 208: 1}),
        ("a194", adjust("water", 4, 3), {207: 2}),
        ("a56", change("screen_off", ON, NIGHT_OFF), {226: 1, 227: 1320, 228: 360}),
        ("a194", change("volume", 0, 50), {221: 50}),
    ],
)
def test_a_whole_echo_of_other_values_does_not_confirm(
    model: str, request_: Request, told: dict[int, int]
) -> None:
    command = build(state(model=model), request_)
    values = {WetDryDp(dp): value for dp, value in told.items()}
    assert set(values) == set(command.echo)
    assert not confirmed(command, Phase.DOCKED, values, set(values))


KEYS: dict[SettingKey, tuple[Value, ...]] = {
    "self_clean_docked": (0, 1),
    "auto_dry": (0, 1),
    "solution": (0, 1, 2, 3),
    "wheel_assist": (1, 2, 3),
    "dirt_light": (0, 1),
    "start_unlocked": (0, 1),
    "volume": (0, 1, 50, 99, 100),
    "screen_off": (ON, NIGHT_OFF, Period(on=True, start=0, end=1439)),
}
HELD: dict[SettingKey, Value] = {
    "self_clean_docked": 0,
    "auto_dry": 0,
    "solution": 2,
    "wheel_assist": 2,
    "dirt_light": 1,
    "start_unlocked": 0,
    "volume": 50,
    "screen_off": NIGHT_OFF,
}


@pytest.mark.parametrize("model", [*MODELS, "a999"])
def test_every_request_of_every_model(model: str) -> None:
    rows = {
        suffix: keys.split()
        for models, keys in SETTINGS_ROWS
        for suffix in models.split()
    }
    dock = state(model=model)
    for key, values in KEYS.items():
        for value in values:
            request = change(key, value, HELD[key])
            expected = None if key in rows.get(model, ()) else ("not_offered", None)
            assert refusal(dock, request) == expected, (key, value)
    assert [row.key for row in settings(dock)] == rows.get(model, [])


def test_no_message_of_a_setting_holds_the_start() -> None:
    """Nor the mode: nothing here starts, stops or changes the work itself."""
    allowed = {
        **{206: {2, 3, 4}, 207: {2, 3, 4}, 208: {1, 2}, 244: {2, 3, 4}, 245: {1, 2}},
        **{212: {0, 1}, 213: {0, 1}, 221: set(range(101)), 222: {0, 1}},
        **{226: {0, 1}, 227: {0, 1320}, 228: {360, 420, 1439}},
        **{238: {0, 1, 2, 3}, 240: {0, 1, 2}, 241: {1, 2, 3}},
    }
    came: dict[int, set[int]] = {}
    periods = [v for v in KEYS["screen_off"] if isinstance(v, Period)]
    for model in MODELS:
        for mode in range(8):
            dock = state(values={205: mode}, model=model)
            for request in (
                *(
                    adjust(setting, value, seen, mode)
                    for setting, seen in (("suction", 2), ("water", 3))
                    for value in range(-1, 7)
                ),
                *(
                    change(key, value, HELD[key])
                    for key in KEYS
                    for value in (*range(-1, 103), *periods)
                ),
            ):
                try:
                    command = build(dock, request)
                except CommandRefused:
                    continue
                for dp, value in command.sends.items():
                    came.setdefault(int(dp), set()).add(value)
    assert came == allowed
    assert not {200, 205} & came.keys()


@pytest.mark.parametrize(
    ("model", "phase", "values", "request_", "expected"),
    [
        # Each one first, with all that is judged later wrong too.
        ("a56", None, {205: None}, adjust("suction", 9, 9, 9), "not_offered"),
        ("a111", None, {205: None}, adjust("water", 9, 9, 9), "not_offered"),
        ("a194", None, {205: None}, adjust("suction", 9, 9, 9), "state_changed"),
        ("a194", Phase.DOCKED, {205: None}, adjust("suction", 9, 9, 9), "not_known"),
        (
            "a194",
            Phase.DOCKED,
            {205: 2},
            adjust("suction", 9, 9, 1),
            "settings_changed",
        ),
        (
            "a194",
            Phase.DOCKED,
            {205: 3},
            adjust("suction", 3, 2, 1),
            "settings_changed",
        ),
        (
            "a194",
            Phase.DOCKED,
            {},
            Request("set_cleaning", setting="suction", value=3, seen=2),
            "settings_changed",
        ),
        *(
            (
                "a194",
                Phase.DOCKED,
                {205: mode},
                adjust(setting, 3, 2, mode),
                "not_offered",
            )
            # The fixed ones, and one that nobody knows.
            for mode in (2, 4, 5, 6, 99)
            for setting in ("suction", "water")
        ),
        ("a194", Phase.DOCKED, SPONGE, adjust("water", 4, 3, 3), "not_offered"),
        *(
            (
                "a194",
                Phase.DOCKED,
                {208: None},
                adjust("suction", value, 2),
                "not_offered",
            )
            for value in (0, 1, 5, None, ON)
        ),
        ("a194", Phase.DOCKED, {207: None}, adjust("water", 1, 3), "not_offered"),
        ("a194", Phase.DOCKED, {208: 2}, adjust("suction", True, None), "not_offered"),
        (
            "a194",
            Phase.DOCKED,
            {},
            Request("set_cleaning", value=3, mode=1),
            "not_offered",
        ),
        (
            "a194",
            Phase.DOCKED,
            {},
            Request("set_cleaning", setting="volume", value=3, seen=50, mode=1),
            "not_offered",
        ),
        ("a194", Phase.DOCKED, {206: None}, adjust("suction", 3, 9), "not_known"),
        ("a194", Phase.DOCKED, {208: None}, adjust("suction", 3, 9), "not_known"),
        ("a194", Phase.DOCKED, {208: None}, adjust("suction", 3, None), "not_known"),
        (
            "a194",
            Phase.DOCKED,
            {**SPONGE, 245: None},
            adjust("suction", 3, 2, 3),
            "not_known",
        ),
        ("a194", Phase.DOCKED, {207: None}, adjust("water", 4, None), "not_known"),
        # A single one never looks at the second value.
        ("a251", Phase.DOCKED, {208: None}, adjust("suction", 3, 2), None),
        ("a251", Phase.DOCKED, {**SPONGE, 245: None}, adjust("suction", 3, 2, 3), None),
        ("a194", Phase.DOCKED, {}, adjust("suction", 3, 4), "settings_changed"),
        ("a194", Phase.DOCKED, {}, adjust("suction", 3, None), "settings_changed"),
        ("a194", Phase.DOCKED, {}, adjust("water", 4, 2), "settings_changed"),
        # The other mode keeps its own suction.
        ("a194", Phase.DOCKED, {244: 4, 245: 2}, adjust("suction", 3, 2), None),
        # A water that is not offered can be left, as "none of the three".
        ("a194", Phase.DOCKED, {207: 1}, adjust("water", 2, None), None),
        ("a194", Phase.DOCKED, {207: 1}, adjust("water", 2, 1), "settings_changed"),
    ],
)
def test_why_a_change_of_the_cleaning_is_refused(
    model: str,
    phase: Phase | None,
    values: dict[int, int | None],
    request_: Request,
    expected: str | None,
) -> None:
    result = refusal(state(phase, values, model=model), request_)
    assert result == (None if expected is None else (expected, None))


@pytest.mark.parametrize(
    ("model", "pair", "suction"),
    [
        ("a194", (2, 1), 2),
        ("a194", (3, 2), 3),
        ("a194", (4, 2), 4),
        ("a194", (2, 2), None),
        ("a194", (1, 1), None),
        ("a194", (3, 1), None),
        ("a251", (3, 1), 3),
        ("a251", (4, None), 4),
        ("a251", (1, 1), None),
    ],
)
@pytest.mark.parametrize(("mode", "points"), [(1, (206, 208)), (3, (244, 245))])
def test_the_suction_that_is_held(
    mode: int,
    points: tuple[int, int],
    model: str,
    pair: tuple[int, int | None],
    suction: int | None,
) -> None:
    values = {205: mode, **dict(zip(points, pair, strict=True))}
    dock = state(values=values, model=model)
    held = cleaning(dock)
    assert held is not None
    assert held.suction == suction
    assert "suction" in held.editable
    for seen in (None, 1, 2, 3, 4):
        expected = None if seen == suction else ("settings_changed", None)
        assert refusal(dock, adjust("suction", 3, seen, mode)) == expected


@pytest.mark.parametrize(
    ("model", "values", "expected"),
    [
        (
            "a194",
            {},
            Cleaning(CleanMode.AUTO, 2, (2, 3, 4), 3, (2, 3, 4), ("suction", "water")),
        ),
        (
            "a194",
            {**SPONGE, 244: 4, 245: 2},
            Cleaning(CleanMode.SPONGE, 4, (2, 3, 4), None, (), ("suction",)),
        ),
        (
            "a194",
            {208: None},
            Cleaning(CleanMode.AUTO, None, (2, 3, 4), 3, (2, 3, 4), ("water",)),
        ),
        (
            "a194",
            {207: None},
            Cleaning(CleanMode.AUTO, 2, (2, 3, 4), None, (2, 3, 4), ("suction",)),
        ),
        (
            "a194",
            {207: 1},
            Cleaning(
                CleanMode.AUTO, 2, (2, 3, 4), None, (2, 3, 4), ("suction", "water")
            ),
        ),
        ("a194", {205: None}, None),
        *(("a194", {205: mode}, None) for mode in (2, 4, 5, 6, 99)),
        ("a56", {}, None),
        ("a111", {}, None),
    ],
)
def test_the_cleaning_that_can_be_adjusted(
    model: str, values: dict[int, int | None], expected: Cleaning | None
) -> None:
    assert cleaning(state(values=values, model=model)) == expected


@pytest.mark.parametrize(
    ("model", "phase", "values", "old", "request_", "expected"),
    [
        # Each one first, with all that is judged later wrong too.
        ("a56", None, {241: None}, (), change("wheel_assist", 9, 9), "not_offered"),
        ("a194", None, {}, (), change("screen_off", 9, 9), "not_offered"),
        ("a194", None, {}, (), Request("set_setting", value=1), "not_offered"),
        (
            "a194",
            None,
            {},
            (),
            Request("set_setting", setting="suction", value=3, seen=2),
            "not_offered",
        ),
        ("a194", None, {221: None}, (), change("volume", 101, 9), "state_changed"),
        ("a194", Phase.DOCKED, {221: None}, (), change("volume", 101, 9), "not_known"),
        ("a194", Phase.DOCKED, {221: None}, (), change("volume", 9, None), "not_known"),
        *(
            ("a56", Phase.DOCKED, {dp: None}, (), request, "not_known")
            for dp in (226, 227, 228)
            for request in (
                change("screen_off", ON, None),
                change("screen_off", NIGHT_OFF, NIGHT_OFF),
            )
        ),
        *(
            ("a56", Phase.DOCKED, {}, {dp}, request, "not_known")
            for dp in (226, 227, 228)
            for request in (
                change("screen_off", ON, NIGHT_OFF),
                change("screen_off", NIGHT_OFF, NIGHT_OFF),
            )
        ),
        # A code or a time that nobody knows is not written over.
        *(
            (
                "a56",
                Phase.DOCKED,
                values,
                (),
                change("screen_off", ON, None),
                "not_known",
            )
            for values in ({226: 2}, {227: 1440}, {228: 1440}, {228: -1})
        ),
        # A single value may be from before a gap.
        ("a194", Phase.DOCKED, {}, {221}, change("volume", 9, 50), None),
        *(
            ("a194", Phase.DOCKED, {}, (), change(key, value, 9), "not_offered")
            for key, value in (
                ("volume", -1),
                ("volume", 101),
                ("volume", True),
                ("volume", None),
                ("volume", ON),
                ("auto_dry", 2),
                ("auto_dry", True),
                ("auto_dry", ON),
                ("auto_dry", None),
                ("solution", 4),
                ("wheel_assist", 0),
                ("dirt_light", 2),
            )
        ),
        *(
            ("a56", Phase.DOCKED, {}, (), change("screen_off", value, 9), "not_offered")
            for value in (
                0,
                1,
                None,
                Period(on=True, start=-1, end=420),
                Period(on=True, start=1440, end=420),
                Period(on=True, start=1320, end=-1),
                Period(on=True, start=1320, end=1440),
                Period(on=True, start=True, end=420),
                Period(on=True, start=1320, end=True),
                Period(on=1, start=1320, end=420),  # type: ignore[arg-type]  # that is the point
                Period(on=True, start=1320, end=1320),
            )
        ),
        # Off changes the switch alone.
        *(
            (
                "a56",
                Phase.DOCKED,
                {226: 1},
                (),
                change("screen_off", value, NIGHT_ON),
                why,
            )
            for value, why in (
                (Period(on=False, start=1320, end=420), "not_offered"),
                (Period(on=False, start=0, end=360), "not_offered"),
                (NIGHT_OFF, None),
            )
        ),
        (
            "a56",
            Phase.DOCKED,
            {226: 1, 228: 1320},
            (),
            change(
                "screen_off",
                Period(on=False, start=1320, end=1320),
                Period(on=True, start=1320, end=1320),
            ),
            None,
        ),
        # Hours that changed meanwhile are told as that.
        (
            "a56",
            Phase.DOCKED,
            {226: 1, 228: 420},
            (),
            change("screen_off", NIGHT_OFF, NIGHT_ON),
            "settings_changed",
        ),
        *(
            ("a56", Phase.DOCKED, {}, (), change("screen_off", ON, seen), why)
            for seen, why in (
                (NIGHT_OFF, None),
                (NIGHT_ON, "settings_changed"),
                (ON, "settings_changed"),
                (None, "settings_changed"),
                (0, "settings_changed"),
            )
        ),
        ("a194", Phase.DOCKED, {}, (), change("volume", 9, 51), "settings_changed"),
        ("a194", Phase.DOCKED, {}, (), change("volume", 9, None), "settings_changed"),
        # A value that is not offered can be left.
        ("a194", Phase.DOCKED, {241: 0}, (), change("wheel_assist", 1, 0), None),
        (
            "a56",
            Phase.DOCKED,
            {235: None},
            (),
            change("start_unlocked", 1, 0),
            "not_offered",
        ),
        (
            "a56",
            Phase.DOCKED,
            {235: OTHER_UNLOCK},
            (),
            change("start_unlocked", 1, 0),
            "not_offered",
        ),
        (
            "a56",
            Phase.DOCKED,
            {235: 0xFFF & ~OTHER_UNLOCK},
            (),
            change("start_unlocked", 1, 0),
            None,
        ),
    ],
)
def test_why_a_change_of_a_setting_is_refused(  # noqa: PLR0913, PLR0917 - the columns of the table
    model: str,
    phase: Phase | None,
    values: dict[int, int | None],
    old: Collection[int],
    request_: Request,
    expected: str | None,
) -> None:
    result = refusal(state(phase, values, model=model, old=old), request_)
    assert result == (None if expected is None else (expected, None))


@pytest.mark.parametrize("setting", ["suction", "water"])
def test_a_mode_from_before_a_gap_gets_nothing(setting: CleaningSetting) -> None:
    """It may be another one by now, and nobody told."""
    request = adjust(setting, 4, 2 if setting == "suction" else 3)
    old = state(old={205})
    assert refusal(old, request) == ("not_known", None)
    # Also before the mode that the user saw is judged; what is told goes.
    assert refusal(old, adjust(setting, 9, 9, 9)) == ("not_known", None)
    assert refusal(state(old={206, 207, 208}), request) is None
    # The card still offers them, so that a tap can make us ask.
    held = cleaning(state(old={205, 206, 207, 208}))
    assert held is not None
    assert held.editable == ("suction", "water")


def test_the_settings_as_the_card_shows_them() -> None:
    assert settings(state(model="a56")) == (
        SettingState("self_clean_docked", 0, (0, 1), known=True),
        SettingState("auto_dry", 0, (0, 1), known=True),
        SettingState("solution", 2, (0, 1, 2, 3), known=True),
        SettingState("start_unlocked", 0, (0, 1), known=True),
        SettingState("volume", 50, None, known=True),
        SettingState("screen_off", NIGHT_OFF, None, known=True),
    )
    light = settings(state(model="a202"))[4]
    assert light == SettingState("dirt_light", 1, (0, 1, 2), known=True)
    # A vacuum that answers does not prove that its model has the setting.
    assert not {"start_unlocked", "screen_off"} & {
        row.key for row in settings(state(values={222: 1}))
    }


@pytest.mark.parametrize(
    ("model", "values", "old", "key", "value", "known"),
    [
        ("a56", {228: None}, (), "screen_off", None, False),
        ("a56", {227: 1440}, (), "screen_off", None, False),
        ("a56", {226: 2}, (), "screen_off", None, False),
        # From before a gap: shown, and refused by ``build`` until it is told again.
        ("a56", {}, {228}, "screen_off", NIGHT_OFF, True),
        ("a56", {226: 1}, (), "screen_off", NIGHT_ON, True),
        ("a194", {241: 0}, (), "wheel_assist", 0, True),
        ("a194", {}, {241}, "wheel_assist", 2, True),
        ("a194", {241: None}, (), "wheel_assist", None, False),
        ("a194", {221: None}, (), "volume", None, False),
    ],
)
def test_the_value_of_a_setting_and_whether_it_can_be_changed(  # noqa: PLR0913, PLR0917 - the columns of the table
    model: str,
    values: dict[int, int | None],
    old: Collection[int],
    key: SettingKey,
    value: Value | None,
    known: bool,
) -> None:
    rows = {
        row.key: row for row in settings(state(values=values, model=model, old=old))
    }
    assert (rows[key].value, rows[key].known) == (value, known)


@pytest.mark.parametrize(
    ("features", "there"),
    [(0, True), (OTHER_UNLOCK, False), (None, False), (OTHER_UNLOCK | 1, False)],
)
def test_when_the_start_when_unlocked_is_there(
    features: int | None, there: bool
) -> None:
    rows = settings(state(values={235: features}, model="a56"))
    assert ("start_unlocked" in [row.key for row in rows]) is there


@pytest.mark.parametrize(
    ("model", "auto_dry", "needs"),
    [("a319", 0, 15), ("a319", 1, 25), ("a194", 0, 10), ("a194", 1, 10)],
)
def test_the_battery_limit_follows_the_drying_after_a_self_clean(
    model: str, auto_dry: int, needs: int
) -> None:
    dock = state(values={209: 1, 213: auto_dry}, model=model)
    assert battery_block(dock, "start_self_clean") == ("battery", needs)
