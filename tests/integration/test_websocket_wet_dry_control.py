"""The control of a wet-dry vacuum and its dock over the websocket, and what the state
says of it, on the simulated vacuum.

What a request sends, when it goes and what confirms it is in
``test_wet_dry_commands.py`` and ``test_wet_dry_control.py``. Here: that the websocket
asks for the right thing, for whom, and that the state offers what would be let through.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant

from custom_components.roborock_dashboard.const import CONF_CHANGE_DEVICE_SETTINGS
from custom_components.roborock_dashboard.parsing.wet_dry import WetDryDp
from custom_components.roborock_dashboard.websocket_wet_dry import wet_dry_payload
from custom_components.roborock_dashboard.wet_dry_manager import (
    WetDryManager,
    async_get_wet_dry_managers,
)
from tests.integration.test_simulated_wet_dry import _answered, _manager, _poll
from tests.integration.test_websocket_wet_dry import Card, _ask, _awake, _device_id
from tests.sim.core import SetUpWetDry, SimulatedWetDryHome, pass_time, until
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.wet_dry import MODEL, SimulatedWetDry

pytestmark = pytest.mark.timeout(30)

type Payload = dict[str, Any]

FAST = {"kind": "fast", "minutes": None}
QUIET = {"kind": "quiet", "minutes": None}
DOCKED = {200: 0, 201: 3}
SELF_CLEANING = {200: 1, 201: 4}
PAUSED = {200: 2, 201: 13}
DRYING = {200: 1, 201: 10}
SCHEDULED = {200: 0, 201: 12}
OFF_DOCK = {200: 0, 201: 2}
CLEANING = {200: 1, 201: 1}
# The bits of data point 235: a setting changed in a self-clean is for the next one,
# and the vacuum says itself whether it may start.
NEXT_TIME = 1 << 6
TELLS_START = 1 << 10
ALL = ["temperature", "intensity", "drying"]

SET = {"action": "set_program", "setting": "temperature", "value": 4, "seen": 3}
SET_DRYING = {"action": "set_program", "setting": "drying", "value": QUIET}

# Has the hours of its screen and the start when unlocked, but only fixed modes.
A56 = "roborock.wdv.a56"
NIGHT = {"on": False, "from": 1320, "to": 360}
SUCTION = {
    **{"action": "set_cleaning", "setting": "suction"},
    **{"value": 4, "seen": 3, "mode": 1},
}
WATER = SUCTION | {"setting": "water"}
VOLUME = {"action": "set_setting", "setting": "volume", "value": 35, "seen": 50}
SCREEN = {
    **{"action": "set_setting", "setting": "screen_off"},
    **{"value": {"on": True, "from": 1320, "to": 420}, "seen": NIGHT},
}


def _row(key: str, value: Any, choices: list[int] | None) -> Payload:
    return {"key": key, "value": value, "choices": choices, "known": True}


ON_OFF = [0, 1]
ROWS_A194 = [
    _row("self_clean_docked", 1, ON_OFF),
    _row("auto_dry", 1, ON_OFF),
    _row("solution", 2, [0, 1, 2, 3]),
    _row("wheel_assist", 2, [1, 2, 3]),
    _row("dirt_light", 1, ON_OFF),
    _row("volume", 50, None),
]
ROWS_A56 = [
    _row("self_clean_docked", 1, ON_OFF),
    _row("auto_dry", 1, ON_OFF),
    _row("solution", 2, [0, 1, 2, 3]),
    _row("start_unlocked", 1, ON_OFF),
    _row("volume", 50, None),
    _row("screen_off", NIGHT, None),
]


@dataclass
class Dock:
    """A vacuum that rests on its dock and answered our query, and a client."""

    hass: HomeAssistant
    home: SimulatedWetDryHome
    vacuum: SimulatedWetDry
    client: Any

    @property
    def manager(self) -> WetDryManager:
        return _manager(self.hass)

    async def control(self, client: Any = None, **fields: Any) -> Payload:
        """The whole answer to a request."""
        return await _ask(
            client or self.client,
            "wet_dry_control",
            device_id=_device_id(self.hass),
            **fields,
        )

    async def set(self, setting: str, value: Any, seen: Any) -> Payload:
        """The result of a change of the program."""
        answer = await self.control(
            action="set_program", setting=setting, value=value, seen=seen
        )
        assert answer["success"], answer
        result: Payload = answer["result"]
        return result

    def shown(self) -> Payload:
        return wet_dry_payload(self.manager, locked=False)

    def controls(self) -> Payload:
        found: Payload = self.shown()["controls"]
        return found

    async def only_administrators_change_settings(self) -> None:
        """Set the option so; ours is loaded again, and the vacuum tells all anew."""
        before = self.manager
        self.hass.config_entries.async_update_entry(
            self.home.entry, options={CONF_CHANGE_DEVICE_SETTINGS: "admins"}
        )
        await until(
            lambda: any(m is not before for m in async_get_wet_dry_managers(self.hass)),
            "the reload of ours",
        )
        await self.hass.async_block_till_done()
        await _poll(self.home)
        await _answered(self.manager)
        await self.hass.async_block_till_done(wait_background_tasks=True)


type SetUpDock = Callable[..., Awaitable[Dock]]


@pytest.fixture
def set_up_dock(
    hass: HomeAssistant, set_up: SetUpWetDry, hass_ws_client: Any
) -> SetUpDock:
    async def start(
        model: str = MODEL,
        values: Mapping[int, int] | None = None,
        *,
        without: int | None = None,
    ) -> Dock:
        """``without``: a data point that the vacuum does not tell."""
        vacuum = SimulatedWetDry(model)
        vacuum.status.update(values or {})  # type: ignore[arg-type]
        vacuum.status.pop(without, None)  # type: ignore[call-overload]
        home, _ = await _awake(hass, set_up, vacuum)
        # Also the second half of the answer to our query.
        await hass.async_block_till_done(wait_background_tasks=True)
        return Dock(hass, home, vacuum, await hass_ws_client(hass))

    return start


@pytest.fixture
async def dock(set_up_dock: SetUpDock) -> Dock:
    return await set_up_dock()


def _actions(controls: Payload) -> list[str]:
    return [button["action"] for button in controls["buttons"]]


async def test_a_docked_vacuum_can_start_and_be_set(dock: Dock) -> None:
    assert dock.controls() == {
        "buttons": [
            {"action": "start_self_clean", "blocked": None, "needs": None},
            {"action": "start_drying", "blocked": None, "needs": None},
        ],
        "program": {
            "choices": {
                "temperature": [3, 4],
                "intensity": [3, 1, 2],
                "drying": [FAST, QUIET],
            },
            "editable": ALL,
            "locked": False,
            "next_time": False,
        },
        "parts": True,
        "cleaning": {
            "mode": 1,
            "suction": {"value": 3, "choices": [2, 3, 4]},
            "water": {"value": 3, "choices": [2, 3, 4]},
            "editable": ["suction", "water"],
        },
        "settings": {"rows": ROWS_A194, "editable": True, "locked": False},
    }


@pytest.mark.parametrize(
    ("model", "values", "without", "expected"),
    [
        # Of a pair only both values together are a choice; any may be left.
        (
            MODEL,
            {206: 2, 208: 2},
            None,
            {
                "mode": 1,
                "suction": {"value": None, "choices": [2, 3, 4]},
                "water": {"value": 3, "choices": [2, 3, 4]},
                "editable": ["suction", "water"],
            },
        ),
        (
            MODEL,
            {},
            208,
            {
                "mode": 1,
                "suction": {"value": None, "choices": [2, 3, 4]},
                "water": {"value": 3, "choices": [2, 3, 4]},
                "editable": ["water"],
            },
        ),
        # The sponge has a suction of its own and no water.
        (
            MODEL,
            {205: 3},
            None,
            {
                "mode": 3,
                "suction": {"value": 2, "choices": [2, 3, 4]},
                "water": None,
                "editable": ["suction"],
            },
        ),
        # Steam is fixed, as is a mode that nobody knows.
        (MODEL, {205: 6}, None, None),
        (MODEL, {205: 99}, None, None),
        (MODEL, {}, 205, None),
        (A56, {}, None, None),
    ],
)
async def test_the_suction_and_the_water_of_the_mode(
    set_up_dock: SetUpDock,
    model: str,
    values: dict[int, int],
    without: int | None,
    expected: Payload | None,
) -> None:
    dock = await set_up_dock(model, values, without=without)
    assert dock.controls()["cleaning"] == expected


@pytest.mark.parametrize(
    ("model", "values", "rows"),
    [
        (MODEL, {}, ROWS_A194),
        (A56, {235: 0}, ROWS_A56),
        # The same data point is another setting there.
        (
            A56,
            {235: 1 << 3},
            [row for row in ROWS_A56 if row["key"] != "start_unlocked"],
        ),
        (
            "roborock.wdv.a202",
            {240: 2},
            [
                _row("self_clean_docked", 1, ON_OFF),
                _row("auto_dry", 1, ON_OFF),
                _row("solution", 2, [0, 1, 2, 3]),
                _row("wheel_assist", 2, [1, 2, 3]),
                _row("dirt_light", 2, [0, 1, 2]),
                _row("volume", 50, None),
            ],
        ),
        (
            "roborock.wdv.a111",
            {},
            [
                _row("self_clean_docked", 1, ON_OFF),
                _row("auto_dry", 1, ON_OFF),
                _row("wheel_assist", 2, [1, 2, 3]),
                _row("dirt_light", 1, ON_OFF),
                _row("start_unlocked", 1, ON_OFF),
                _row("volume", 50, None),
            ],
        ),
    ],
)
async def test_the_settings_of_a_model(
    set_up_dock: SetUpDock, model: str, values: dict[int, int], rows: list[Payload]
) -> None:
    dock = await set_up_dock(model, values)
    assert dock.controls()["settings"] == {
        "rows": rows,
        "editable": True,
        "locked": False,
    }


@pytest.mark.parametrize(
    ("values", "without", "key"),
    [
        ({}, 221, "volume"),
        # The hours are one setting: with one of the three unknown all of it is.
        ({}, 228, "screen_off"),
        ({227: 1440}, None, "screen_off"),
    ],
)
async def test_a_change_of_a_setting_that_is_not_known_has_the_vacuum_asked(
    set_up_dock: SetUpDock,
    freezer: FrozenDateTimeFactory,
    values: dict[int, int],
    without: int | None,
    key: str,
) -> None:
    dock = await set_up_dock(A56, values, without=without)
    rows = dock.controls()["settings"]["rows"]
    assert rows == [
        row | {"value": None, "known": False} if row["key"] == key else row
        for row in ROWS_A56
    ]
    await pass_time(dock.hass, freezer, 700)
    asked = len(dock.vacuum.our_queries)
    request = VOLUME if key == "volume" else SCREEN
    answer = await dock.control(**request | {"seen": None})
    assert answer["result"] == {"code": "refused", "reason": "not_known"}
    await dock.hass.async_block_till_done(wait_background_tasks=True)
    assert len(dock.vacuum.our_queries) == asked + 1
    assert dock.vacuum.commands == []


@pytest.mark.parametrize(
    ("told", "features", "actions", "editable", "next_time"),
    [
        (DOCKED, 0, ["start_self_clean", "start_drying"], ALL, False),
        (SELF_CLEANING, 0, ["pause_self_clean", "stop_self_clean"], ["drying"], True),
        (
            SELF_CLEANING,
            NEXT_TIME,
            ["pause_self_clean", "stop_self_clean"],
            ALL,
            True,
        ),
        (PAUSED, 0, ["resume_self_clean", "stop_self_clean"], ["drying"], True),
        (DRYING, NEXT_TIME, ["stop_drying"], [], False),
        (SCHEDULED, 0, [], [], False),
        (OFF_DOCK, 0, [], [], False),
        (CLEANING, 0, [], [], False),
    ],
)
async def test_what_each_state_offers(  # noqa: PLR0913, PLR0917 - one case each
    dock: Dock,
    told: dict[int, int],
    features: int,
    actions: list[str],
    editable: list[str],
    next_time: bool,
) -> None:
    dock.vacuum.push({**told, 235: features})
    controls = dock.controls()
    assert _actions(controls) == actions
    assert controls["program"]["editable"] == editable
    assert controls["program"]["next_time"] is next_time
    # What can be chosen is told all the same, and a part can be new at any time.
    assert set(controls["program"]["choices"]) == set(ALL)
    assert controls["parts"] is True
    # The suction and the water wait for the end of the work, the settings do not.
    resting = told in (DOCKED, OFF_DOCK)
    assert controls["cleaning"]["editable"] == (["suction", "water"] if resting else [])
    assert controls["cleaning"]["suction"]["value"] == 3
    assert controls["settings"]["editable"] is True


@pytest.mark.parametrize("told", [DOCKED, SELF_CLEANING, DRYING])
@pytest.mark.parametrize("why", ["offline", "no cloud", "not told again", "unknown"])
async def test_nothing_is_offered_in_a_state_that_is_not_of_now(
    dock: Dock, told: dict[int, int], why: str
) -> None:
    vacuum, manager = dock.vacuum, dock.manager
    vacuum.push(told)
    gap = manager.gap
    if why == "offline":
        vacuum.online(False)
    elif why == "no cloud":
        vacuum.lose_cloud()
    elif why == "not told again":
        vacuum.online(False)
        vacuum.online(True)
    else:
        vacuum.push({200: 0, 201: 99})
    controls = dock.controls()
    if why == "no cloud":
        # The payload does not look, as it is made while the listeners are told.
        assert manager.gap is gap
        vacuum.find_cloud()
    assert (controls["buttons"], controls["program"]["editable"]) == ([], [])
    assert controls["parts"] is False
    assert controls["cleaning"]["editable"] == []
    # What was told last can still be read.
    assert controls["cleaning"]["suction"]["value"] == 3
    assert controls["settings"] == {
        "rows": ROWS_A194,
        "editable": False,
        "locked": False,
    }


async def test_a_drying_that_cannot_be_chosen_can_be_left(
    set_up_dock: SetUpDock,
) -> None:
    """A Dagger on a turbo dock, which has no pause either."""
    dock = await set_up_dock("roborock.wdv.a111", {225: 22})
    assert "drying" not in dock.controls()["program"]["choices"]
    # The type of the dock, which the simulated product does not list.
    dock.vacuum.push({243: 2})
    turbo = {"kind": "turbo", "minutes": None}
    assert dock.controls()["program"]["choices"] == {
        "temperature": [1, 2, 3],
        "intensity": [3, 1, 2],
        "drying": [turbo, FAST],
    }
    dock.vacuum.expects_commands = True
    shown = dock.shown()["program"]["drying"]
    assert shown == QUIET
    assert await dock.set("drying", turbo, shown) == {"code": "ok"}
    # A code without a name is seen as null, but is not the same as another one.
    dock.vacuum.push({225: 7})
    shown = dock.shown()["program"]["drying"]
    assert shown is None
    assert await dock.set("drying", FAST, turbo) == {
        "code": "refused",
        "reason": "settings_changed",
    }
    assert await dock.set("drying", FAST, shown) == {"code": "ok"}
    assert dock.vacuum.commands == [{225: 5}, {225: 15}]
    dock.vacuum.push(SELF_CLEANING)
    assert _actions(dock.controls()) == ["stop_self_clean"]


async def test_a_drying_by_the_minutes_and_no_water_to_choose(
    set_up_dock: SetUpDock,
) -> None:
    dock = await set_up_dock("roborock.wdv.a56", {225: 120})
    program = dock.controls()["program"]
    hours = [{"kind": "minutes", "minutes": 60 * hour} for hour in range(1, 7)]
    assert program["choices"] == {"intensity": [1, 2], "drying": hours}
    assert program["editable"] == ["intensity", "drying"]
    dock.vacuum.expects_commands = True
    assert await dock.set("drying", hours[2], hours[1]) == {"code": "ok"}
    assert dock.vacuum.commands == [{225: 180}]


async def test_a_basic_model_has_no_controls(set_up_dock: SetUpDock) -> None:
    dock = await set_up_dock("roborock.wetdryvac.a999")
    assert dock.controls() is None
    refused = {"code": "refused", "reason": "not_offered"}
    for fields in (
        {"action": "start_self_clean"},
        {"action": "reset_part", "part": "brush"},
        SET,
        SET_DRYING | {"seen": None},
        SUCTION,
        VOLUME,
    ):
        assert (await dock.control(**fields))["result"] == refused


async def test_a_low_battery_blocks_the_starts(dock: Dock) -> None:
    """A self-clean with steam needs more than a drying."""
    dock.vacuum.push({209: 12, 242: 4})
    assert dock.controls()["buttons"] == [
        {"action": "start_self_clean", "blocked": "battery", "needs": 15},
        {"action": "start_drying", "blocked": None, "needs": None},
    ]
    answer = await dock.control(action="start_self_clean")
    assert answer["result"] == {"code": "refused", "reason": "battery", "needs": 15}
    dock.vacuum.push({209: 90, 235: TELLS_START, 276: 0})
    assert dock.controls()["buttons"] == [
        {"action": action, "blocked": "battery_vacuum", "needs": None}
        for action in ("start_self_clean", "start_drying")
    ]


async def test_each_request_goes_as_asked_and_shows_in_the_open_card(
    dock: Dock, hass_ws_client: Any
) -> None:
    dock.vacuum.expects_commands = True
    card = await Card.open(await hass_ws_client(dock.hass), _device_id(dock.hass))
    assert _actions((await card.next())["controls"])[0] == "start_self_clean"
    assert await dock.set("temperature", 4, 3) == {"code": "ok"}
    assert await dock.set("intensity", 2, 1) == {"code": "ok"}
    assert await dock.set("drying", QUIET, FAST) == {"code": "ok"}
    for fields in (
        {"action": "reset_part", "part": "brush"},
        {"action": "reset_part", "part": "filter"},
        {"action": "start_self_clean"},
    ):
        assert (await dock.control(**fields))["result"] == {"code": "ok"}
    assert dock.vacuum.commands == [
        {242: 4},
        {203: 2, 223: 2, 239: 0},
        {225: 22},
        {219: 1},
        {218: 1},
        {203: 2, 200: 1},
    ]
    payload = await card.next()
    while payload["phase"] != "self_cleaning":
        payload = await card.next()
    assert _actions(payload["controls"]) == ["pause_self_clean", "stop_self_clean"]
    assert payload["program"] == {"temperature": 4, "intensity": 2, "drying": QUIET}


async def test_the_suction_the_water_and_the_settings_go_as_asked(
    set_up_dock: SetUpDock, hass_ws_client: Any, caplog: pytest.LogCaptureFixture
) -> None:
    dock = await set_up_dock(MODEL, {206: 2, 208: 2})
    dock.vacuum.expects_commands = True
    card = await Card.open(await hass_ws_client(dock.hass), _device_id(dock.hass))
    # None of the choices was held, so the card showed none.
    for fields in (SUCTION | {"value": 3, "seen": None}, WATER, VOLUME):
        assert (await dock.control(**fields))["result"] == {"code": "ok"}
    assert dock.vacuum.commands == [{206: 3, 208: 2}, {207: 4}, {221: 35}]
    payload = await card.next()
    while payload["controls"]["settings"]["rows"][-1] != _row("volume", 35, None):
        payload = await card.next()
    assert payload["mode"] == {"mode": 1, "suction": 3, "water": 4}
    assert payload["controls"]["cleaning"] == {
        "mode": 1,
        "suction": {"value": 3, "choices": [2, 3, 4]},
        "water": {"value": 4, "choices": [2, 3, 4]},
        "editable": ["suction", "water"],
    }
    assert "Wet-dry control set_cleaning water of ...0001: ok" in caplog.messages


async def test_the_hours_of_the_screen_go_as_one(set_up_dock: SetUpDock) -> None:
    dock = await set_up_dock(A56)
    dock.vacuum.expects_commands = True
    assert (await dock.control(**SCREEN))["result"] == {"code": "ok"}
    assert dock.vacuum.commands == [{226: 1, 227: 1320, 228: 420}]
    row = _row("screen_off", SCREEN["value"], None)
    assert dock.controls()["settings"]["rows"][-1] == row


@pytest.mark.parametrize(
    ("fields", "reason"),
    [
        (SUCTION | {"seen": 2}, "settings_changed"),
        (SUCTION | {"seen": None}, "settings_changed"),
        # Another mode than the vacuum's, also one that nobody knows.
        (SUCTION | {"mode": 2}, "settings_changed"),
        (SUCTION | {"mode": 99}, "settings_changed"),
        (WATER | {"value": 1}, "not_offered"),
        (VOLUME | {"seen": 51}, "settings_changed"),
        (VOLUME | {"seen": None}, "settings_changed"),
        (VOLUME | {"value": 101}, "not_offered"),
        # Settings that this model lacks.
        (SCREEN, "not_offered"),
        (
            {"action": "set_setting", "setting": "start_unlocked", "value": 0}
            | {"seen": 1},
            "not_offered",
        ),
    ],
)
async def test_a_suction_or_a_setting_that_does_not_fit_is_refused(
    dock: Dock, caplog: pytest.LogCaptureFixture, fields: Payload, reason: str
) -> None:
    answer = await dock.control(**fields)
    assert answer["result"] == {"code": "refused", "reason": reason}
    name = f"{fields['action']} {fields['setting']}"
    line = f"Wet-dry control {name} of ...0001: refused ({reason})"
    assert caplog.messages.count(line) == 1
    assert dock.vacuum.commands == []


@pytest.mark.parametrize("mode", [1, 3])
async def test_a_mode_from_before_a_gap_has_the_vacuum_asked_once(
    dock: Dock, freezer: FrozenDateTimeFactory, mode: int
) -> None:
    """Also when the user saw another one: which of them is right is not known."""
    vacuum = dock.vacuum
    await pass_time(dock.hass, freezer, 700)
    vacuum.online(False)
    vacuum.online(True)
    vacuum.push(DOCKED)
    await dock.hass.async_block_till_done(wait_background_tasks=True)
    asked = len(vacuum.our_queries)
    # What is held is offered all the same.
    assert dock.controls()["cleaning"]["editable"] == ["suction", "water"]

    answer = await dock.control(**SUCTION | {"mode": mode})
    assert answer["result"] == {"code": "refused", "reason": "not_known"}
    await dock.hass.async_block_till_done(wait_background_tasks=True)
    assert len(vacuum.our_queries) == asked + 1
    # Its answer sets nothing off: only another tap does.
    assert vacuum.commands == []
    vacuum.expects_commands = True
    assert (await dock.control(**SUCTION))["result"] == {"code": "ok"}
    assert vacuum.commands == [{206: 4, 208: 2}]


@pytest.mark.parametrize(
    ("setting", "value", "seen", "reason"),
    [
        # Not what the user saw; null for a setting that was not known then.
        ("temperature", 4, 4, "settings_changed"),
        ("temperature", 4, None, "settings_changed"),
        ("intensity", 2, 3, "settings_changed"),
        ("drying", QUIET, QUIET, "settings_changed"),
        ("drying", QUIET, None, "settings_changed"),
        # Not what this model has, whatever was seen.
        ("temperature", 1, 3, "not_offered"),
        ("temperature", 0, 4, "not_offered"),
        ("intensity", 4, 1, "not_offered"),
        ("drying", {"kind": "turbo", "minutes": None}, FAST, "not_offered"),
        ("drying", {"kind": "minutes", "minutes": 60}, FAST, "not_offered"),
        ("drying", {"kind": "quiet", "minutes": 60}, FAST, "not_offered"),
    ],
)
async def test_a_change_that_does_not_fit_is_refused(  # noqa: PLR0913, PLR0917
    dock: Dock,
    caplog: pytest.LogCaptureFixture,
    setting: str,
    value: Any,
    seen: Any,
    reason: str,
) -> None:
    assert await dock.set(setting, value, seen) == {"code": "refused", "reason": reason}
    line = f"Wet-dry control set_program of ...0001: refused ({reason})"
    assert caplog.text.count(line) == 1
    assert dock.vacuum.commands == []


@pytest.mark.parametrize(
    "fields",
    [
        {},
        {"action": "stop"},
        {"action": ["start_drying"]},
        {"action": "start_drying", "part": "brush"},
        {"action": "start_drying", "value": 1},
        {"action": "reset_part"},
        {"action": "reset_part", "part": "hose"},
        {"action": "reset_part", "part": "brush", "setting": "temperature"},
        SET | {"part": "brush"},
        SET | {"setting": "suction"},
        {key: value for key, value in SET.items() if key != "value"},
        {key: value for key, value in SET.items() if key != "seen"},
        SET | {"value": None},
        SET | {"value": -1},
        SET | {"value": True},
        SET | {"value": 4.0},
        SET | {"value": "4"},
        SET | {"value": FAST},
        SET | {"seen": True},
        SET | {"seen": 3.0},
        SET | {"seen": FAST},
        SET_DRYING,
        SET_DRYING | {"seen": 5},
        SET_DRYING | {"seen": FAST, "value": 22},
        SET_DRYING | {"seen": FAST, "value": None},
        SET_DRYING | {"seen": FAST, "value": {"kind": "quiet"}},
        SET_DRYING | {"seen": FAST, "value": QUIET | {"code": 22}},
        SET_DRYING | {"seen": FAST, "value": {"kind": "wet", "minutes": None}},
        SET_DRYING | {"seen": {"kind": "minutes", "minutes": True}},
        SET_DRYING | {"seen": {"kind": "minutes", "minutes": -60}},
        SET_DRYING | {"seen": {"kind": "minutes", "minutes": 60.0}},
        SUCTION | {"value": True},
        SUCTION | {"value": "4"},
        SUCTION | {"value": -1},
        SUCTION | {"value": None},
        SUCTION | {"seen": True},
        SUCTION | {"seen": -1},
        SUCTION | {"mode": "foo"},
        SUCTION | {"mode": "auto"},
        SUCTION | {"mode": True},
        SUCTION | {"mode": -1},
        SUCTION | {"mode": None},
        {key: value for key, value in SUCTION.items() if key != "mode"},
        {key: value for key, value in SUCTION.items() if key != "seen"},
        # A setting of another action, or none.
        SUCTION | {"setting": "volume"},
        SUCTION | {"setting": "temperature"},
        SUCTION | {"setting": "power"},
        SET | {"setting": "volume"},
        VOLUME | {"setting": "suction"},
        VOLUME | {"setting": "intensity"},
        VOLUME | {"setting": "schedule"},
        VOLUME | {"mode": 1},
        VOLUME | {"part": "brush"},
        VOLUME | {"value": True},
        VOLUME | {"value": "35"},
        VOLUME | {"value": -1},
        VOLUME | {"seen": False},
        {key: value for key, value in VOLUME.items() if key != "seen"},
        VOLUME | {"value": NIGHT},
        VOLUME | {"seen": NIGHT},
        SCREEN | {"value": 1},
        SCREEN | {"seen": 0},
        SCREEN | {"value": None},
        SCREEN | {"value": NIGHT | {"from": 1440}},
        SCREEN | {"value": NIGHT | {"to": -1}},
        SCREEN | {"value": NIGHT | {"to": True}},
        SCREEN | {"value": NIGHT | {"on": 1}},
        SCREEN | {"value": NIGHT | {"at": 5}},
        SCREEN | {"value": {"on": True, "from": 1320}},
        SCREEN | {"seen": {"on": True, "from": 1320}},
    ],
)
async def test_a_malformed_request_is_refused_as_such(
    dock: Dock, fields: dict[str, Any]
) -> None:
    answer = await dock.control(**fields)
    assert answer["error"]["code"] == "invalid_format"
    assert dock.vacuum.commands == []


async def test_only_an_administrator_changes_the_program(
    dock: Dock,
    hass_ws_client: Any,
    hass_read_only_access_token: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """With the option so; the buttons and the parts stay for everybody.

    Each open card is told of its own user, for the program and the settings.
    """
    hass, vacuum = dock.hass, dock.vacuum
    user = await hass_ws_client(hass, access_token=hass_read_only_access_token)
    watchers = [
        await hass_ws_client(hass),
        await hass_ws_client(hass, access_token=hass_read_only_access_token),
    ]
    cards = [await Card.open(client, _device_id(hass)) for client in watchers]
    for card in cards:
        controls = (await card.next())["controls"]
        assert controls["program"]["locked"] is False
        assert controls["settings"]["locked"] is False

    await dock.only_administrators_change_settings()

    for card, locked in zip(cards, (False, True), strict=True):
        payload = await card.next()
        # Until the answer to the query of the new start, which has the mode.
        while payload["state"] == "waiting" or not payload["controls"]["cleaning"]:
            payload = await card.next()
        program = payload["controls"]["program"]
        assert (program["locked"], program["editable"]) == (locked, ALL)
        shown = payload["controls"]["settings"]
        assert (shown["locked"], shown["editable"]) == (locked, True)
        # The suction and the water have no lock.
        assert "locked" not in payload["controls"]["cleaning"]

    refused = {"code": "refused", "reason": "admins_only"}
    assert (await dock.control(user, **SET))["result"] == refused
    line = "Wet-dry control set_program of ...0001: refused (admins_only)"
    assert caplog.text.count(line) == 1
    assert vacuum.commands == []

    vacuum.expects_commands = True
    assert (await dock.control(**SET))["result"] == {"code": "ok"}
    for fields in (
        {"action": "reset_part", "part": "filter"},
        {"action": "start_drying"},
        {"action": "stop_drying"},
    ):
        assert (await dock.control(user, **fields))["result"] == {"code": "ok"}
    assert vacuum.commands == [{242: 4}, {218: 1}, {204: 1, 200: 1}, {200: 0}]


async def test_only_an_administrator_changes_the_settings(
    dock: Dock,
    hass_ws_client: Any,
    hass_read_only_access_token: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """With the option so, and before the turn is taken; the suction is for all."""
    hass, vacuum = dock.hass, dock.vacuum
    vacuum.expects_commands = True
    user = await hass_ws_client(hass, access_token=hass_read_only_access_token)
    assert (await dock.control(user, **VOLUME))["result"] == {"code": "ok"}
    await dock.only_administrators_change_settings()

    refused = {"code": "refused", "reason": "admins_only"}
    other = VOLUME | {"value": 0, "seen": 35}
    assert (await dock.control(user, **other))["result"] == refused
    line = "Wet-dry control set_setting volume of ...0001: refused (admins_only)"
    assert caplog.messages.count(line) == 1

    # While another request waits for the vacuum: who may not is never told `busy`.
    vacuum.answers = "late"
    waits = asyncio.create_task(dock.control(**other))
    await until(lambda: len(vacuum.commands) == 2, "the change of the administrator")
    for fields in (other, SET):
        assert (await dock.control(user, **fields))["result"] == refused
    assert (await dock.control(user, **SUCTION))["result"] == {"code": "busy"}
    vacuum.confirm()
    assert (await waits)["result"] == {"code": "ok"}

    vacuum.answers = "obey"
    for fields in (SUCTION, WATER):
        assert (await dock.control(user, **fields))["result"] == {"code": "ok"}
    assert vacuum.commands == [{221: 35}, {221: 0}, {206: 4, 208: 2}, {207: 4}]


async def test_another_device_and_a_vacuum_that_is_not_set_up(
    hass: HomeAssistant,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    robot = SimulatedVacuum()
    home = await set_up([SimulatedWetDry()], robot=robot)
    client = await hass_ws_client(hass)

    async def ask(device_id: str, **fields: Any) -> Payload:
        fields = {"action": "stop_drying"} | fields
        return await _ask(client, "wet_dry_control", device_id=device_id, **fields)

    answer = await ask(_device_id(hass, robot.duid))
    assert answer["error"]["code"] == "not_wet_dry"
    answer = await ask("0123456789abcdef0123456789abcdef")
    assert answer["error"]["code"] == "not_found"
    command = "roborock_dashboard/wet_dry_control"
    assert f"{command} of *** refused: not_found" in caplog.text

    await hass.config_entries.async_unload(home.entry.entry_id)
    for fields in ({}, SET, SUCTION, VOLUME):
        answer = await ask(_device_id(hass), **fields)
        assert answer["result"] == {"code": "unavailable"}
    for name in ("stop_drying", "set_cleaning suction", "set_setting volume"):
        assert f"Wet-dry control {name} of ...0001: unavailable" in caplog.text


async def test_the_controls_name_no_data_point(set_up_dock: SetUpDock) -> None:
    def found(value: Any) -> set[int | str]:
        if isinstance(value, dict):
            return set(value).union(*map(found, value.values()))
        if isinstance(value, list):
            return set().union(*map(found, value))
        return {value} if type(value) is int else set()

    dock = await set_up_dock()
    points = {number for dp in WetDryDp for number in (int(dp), str(int(dp)))}
    names = found(dock.controls())
    assert {name for name in names if type(name) is int} == {0, 1, 2, 3, 4, 50}
    assert names.isdisjoint(points)
