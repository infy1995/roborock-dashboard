"""The commands of the card for wet-dry vacuums, on the simulated vacuum.

What they send is pinned by ``tests/fixtures/websocket/wet_dry_*.json``, which the card
reads too; the `set_up` fixture checks that nothing is published to the vacuum.
"""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from pytest_homeassistant.common import MockConfigEntry
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard import websocket_wet_dry
from custom_components.roborock_dashboard.const import CONF_CHANGE_DEVICE_SETTINGS
from custom_components.roborock_dashboard.entity import async_get_core_device
from custom_components.roborock_dashboard.parsing.wet_dry import WetDryDp
from custom_components.roborock_dashboard.parsing.wet_dry_sessions import (
    Session,
    SessionKind,
)
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.util import short_id
from custom_components.roborock_dashboard.websocket_wet_dry import (
    wet_dry_history_payload,
    wet_dry_payload,
    wet_dry_statistics_payload,
)
from custom_components.roborock_dashboard.wet_dry_manager import (
    WetDryManager,
    async_get_wet_dry_managers,
)
from tests.integration.test_setup import _setup_ours
from tests.integration.test_simulated_wet_dry import (
    _answered,
    _manager,
    _poll,
    _reload_core,
)
from tests.json_helpers import as_json
from tests.sim.core import (
    SetUpWetDry,
    SimulatedWetDryHome,
    pass_time,
    until,
    wait_for_core,
)
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import Subscription, within
from tests.sim.wet_dry import (
    DUID,
    SCHEDULE_DP,
    SimulatedWetDry,
    WetDryScript,
    schedule_text,
)
from tests.wet_dry_helpers import washer_coordinator

pytestmark = pytest.mark.timeout(30)

FIXTURES = Path(__file__).parents[1] / "fixtures" / "websocket"

type Payload = dict[str, Any]


def _device_id(hass: HomeAssistant, duid: str = DUID) -> str:
    device = async_get_core_device(hass, duid)
    assert device is not None
    return device.id


async def _ask(client: Any, command: str, **fields: Any) -> Payload:
    await client.send_json_auto_id({"type": f"roborock_dashboard/{command}"} | fields)
    answer: Payload = await within(client.receive_json(), lambda: f"the {command}")
    return answer


class Card:
    """An open card: a subscription whose messages are read one by one."""

    def __init__(self, client: Any, subscription_id: int) -> None:
        self.client = client
        self.subscription_id = subscription_id
        self._subscription = Subscription(client, "subscribe_wet_dry")

    @classmethod
    async def open(cls, client: Any, device_id: str) -> Card:
        answer = await _ask(client, "subscribe_wet_dry", device_id=device_id)
        assert answer["success"], answer
        return cls(client, answer["id"])

    async def next(self) -> Payload:
        return await self._subscription.until(lambda _: True, "the next payload")

    async def has_no_more(self) -> None:
        """Whatever was sent before the answer to a ping would have come first."""
        await self.client.send_json_auto_id({"type": "ping"})
        answer = await within(self.client.receive_json(), lambda: "the pong")
        assert answer["type"] == "pong", answer


async def _awake(
    hass: HomeAssistant, set_up: SetUpWetDry, vacuum: SimulatedWetDry
) -> tuple[SimulatedWetDryHome, WetDryManager]:
    """A home whose vacuum has told all it can; one of a basic model is not asked."""
    home = await set_up([vacuum])
    manager = _manager(hass)
    await _poll(home)
    if not manager.features.basic:
        await _answered(manager)
    return home, manager


def _use(script: WetDryScript, seconds: int = 60) -> None:
    """A clean with a self-clean and a full drying after it."""
    script.clean(seconds)
    script.leave_cleaning()
    script.tick(10)
    script.dock()
    script.self_clean(130)
    script.dry()
    script.end_drying()


def _docked(script: WetDryScript) -> None:
    # Eco, with much water; the next clean is standard, with medium water.
    script.vacuum.status.update({206: 2, 207: 4})
    _use(script)
    script.tick(3600)
    script.vacuum.status.update({206: 3, 207: 3})
    _use(script, 300)
    script.tick(60)


def _cleaning(script: WetDryScript) -> None:
    _use(script)
    script.tick(3590)
    script.lift(10)
    script.clean(60)
    script.leave_cleaning()
    script.tick(90)
    script.clean(47)


def _drying(script: WetDryScript) -> None:
    script.clean(60)
    script.leave_cleaning()
    script.tick(10)
    script.dock()
    script.self_clean(130)
    script.dry(42)
    # The next drying will be another one.
    script.vacuum.push({225: 22, 239: 1})


def _offline(script: WetDryScript) -> None:
    _use(script)
    script.tick(3600)
    script.clean(60)
    script.vacuum.push({216: 20001})
    script.tick(5)
    script.vacuum.online(False)
    script.tick(600)


def _asleep(script: WetDryScript) -> None:
    """Left alone in a pause: the vacuum goes offline after five minutes."""
    script.lift(10)
    script.clean(60)
    script.leave_cleaning()
    script.tick(300)
    script.vacuum.online(False)
    script.tick(600)


def _basic(script: WetDryScript) -> None:
    _use(script)
    script.vacuum.push({216: 20001})


# The schedule of the app of an example; none is set in the others.
_SCHEDULES = {
    "docked": schedule_text(),
    "drying": schedule_text("30 7 2 1 *"),
}
# What a vacuum of an example never tells, so that it has a value that is not known.
_NEVER_TOLD = {"fixed_modes": (int(WetDryDp.VOLUME_SET),)}


@pytest.mark.parametrize(
    ("name", "play", "model"),
    [
        ("docked", _docked, "roborock.wdv.a194"),
        ("cleaning", _cleaning, "roborock.wdv.a194"),
        ("drying", _drying, "roborock.wdv.a194"),
        ("offline", _offline, "roborock.wdv.a194"),
        ("asleep", _asleep, "roborock.wdv.a194"),
        ("basic", _basic, "roborock.wetdryvac.a999"),
        # Has the screen's hours and the start as it is unlocked.
        ("fixed_modes", _docked, "roborock.wdv.a56"),
    ],
)
async def test_a_card_gets_the_example(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
    name: str,
    play: Callable[[WetDryScript], None],
    model: str,
) -> None:
    vacuum = SimulatedWetDry(model)
    for dp in _NEVER_TOLD.get(name, ()):
        del vacuum.status[dp]
    if (schedule := _SCHEDULES.get(name)) is not None:
        vacuum.status[SCHEDULE_DP] = schedule
    await _awake(hass, set_up, vacuum)
    # Before the clock moves: its token lasts half an hour.
    client = await hass_ws_client(hass)
    play(WetDryScript(vacuum, freezer))
    await hass.async_block_till_done()
    asked = len(vacuum.queries)

    card = await Card.open(client, _device_id(hass))
    payload = await card.next()

    text = (FIXTURES / f"wet_dry_{name}.json").read_text(encoding="utf-8")
    assert as_json(payload) == as_json(json.loads(text))
    await card.has_no_more()
    # Opening it asks the vacuum nothing.
    await pass_time(hass, freezer, 700)
    assert len(vacuum.queries) == asked
    assert DUID not in json.dumps(payload)
    assert vacuum.device_info.name not in json.dumps(payload)


def test_the_examples_name_no_data_point() -> None:
    """The card knows none, so no key is the number of one."""

    def keys(value: Any) -> set[str]:
        if isinstance(value, dict):
            return set(value).union(*map(keys, value.values()))
        return set().union(*map(keys, value)) if isinstance(value, list) else set()

    found = [
        keys(json.loads(path.read_text(encoding="utf-8")))
        for path in FIXTURES.glob("wet_dry_*.json")
    ]
    assert len(found) == 9
    assert not set().union(*found) & {str(int(dp)) for dp in WetDryDp}


async def test_the_editor_gets_the_devices(
    hass: HomeAssistant,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
    hass_read_only_access_token: str,
) -> None:
    """Any signed-in user gets them, and the state; the robot is not among them."""
    other = SimulatedWetDry(duid="sim-wet-dry-0002")
    await set_up([SimulatedWetDry(), other], robot=SimulatedVacuum())
    client = await hass_ws_client(hass, access_token=hass_read_only_access_token)

    answer = await _ask(client, "wet_dry_devices")

    ids = [_device_id(hass), _device_id(hass, other.duid)]
    assert sorted(answer["result"]["devices"]) == sorted(ids)
    card = await Card.open(client, ids[0])
    assert (await card.next())["state"] == "ready"


async def test_before_the_vacuum_speaks(
    hass: HomeAssistant, set_up: SetUpWetDry, hass_ws_client: Any
) -> None:
    """What core knew has no time, and what the vacuum did not tell is not known."""
    await set_up([SimulatedWetDry()])
    card = await Card.open(await hass_ws_client(hass), _device_id(hass))
    payload = await card.next()
    assert payload["battery"] == {"level": 100, "at": None}
    assert [part["key"] for part in payload["parts"]] == ["filter", "brush"]
    assert payload["last_seen"] is not None
    assert (payload["connection"], payload["fresh"]) == ("unknown", False)
    unknown = (
        "phase",
        "code",
        "phase_since",
        "error",
        "mode",
        "program",
        "run",
        "dry",
        "self_clean",
        "schedule",
        "session",
        "last",
    )
    assert {key: payload[key] for key in unknown} == dict.fromkeys(unknown)


async def test_a_card_follows_each_change_and_a_reload_of_core(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    vacuum = SimulatedWetDry()
    home, before = await _awake(hass, set_up, vacuum)
    card = await Card.open(await hass_ws_client(hass), _device_id(hass))
    assert (await card.next())["phase"] == "docked"
    vacuum.push({200: 1, 201: 10})
    assert (await card.next())["phase"] == "drying"
    # The same second and the same values: nothing new to tell.
    for level in (90, 90, 89):
        vacuum.push({209: level})
    assert [(await card.next())["battery"]["level"] for _ in range(2)] == [90, 89]
    vacuum.push({247: 30})
    assert (await card.next())["run"]["percent"] == 30

    await _reload_core(hass, freezer, home)
    assert await card.next() == {"state": "waiting"}
    again = await card.next()
    assert (again["state"], again["fresh"], again["session"]) == ("ready", False, None)
    assert before._listeners == []
    vacuum.silent = True
    vacuum.push({200: 1, 201: 10})
    resumed = await card.next()
    assert resumed["session"]["start_unknown"]
    # The percent before the reload is not that of this run.
    assert resumed["run"]["percent"] is None
    lines = [
        record.getMessage()
        for record in caplog.records
        if record.getMessage().startswith("Card of wet-dry vacuum")
    ]
    assert lines == [
        f"Card of wet-dry vacuum ...0001: {state}"
        for state in ("ready", "waiting", "ready")
    ]


async def test_a_card_stays_with_its_vacuum_when_another_one_comes(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
) -> None:
    vacuum, late = SimulatedWetDry(), SimulatedWetDry(duid="sim-wet-dry-0002")
    late.mqtt_channel.inject_error(RoborockException("made-up-text"))
    home = await set_up([vacuum], late=[late])
    card = await Card.open(await hass_ws_client(hass), _device_id(hass))
    assert (await card.next())["state"] == "ready"
    late.mqtt_channel.clear_error()
    await pass_time(hass, freezer, 11)
    await wait_for_core(hass, home.core_entry, 2)
    await until(lambda: len(async_get_wet_dry_managers(hass)) == 2, "the second one")
    late.push({200: 1, 201: 1})
    await card.has_no_more()
    vacuum.push({200: 1, 201: 10})
    assert (await card.next())["phase"] == "drying"


async def _unload_ours(hass: HomeAssistant, home: SimulatedWetDryHome) -> None:
    assert await hass.config_entries.async_unload(home.entry.entry_id)


async def _set_ours_up(
    hass: HomeAssistant, _freezer: FrozenDateTimeFactory, home: SimulatedWetDryHome
) -> None:
    assert await hass.config_entries.async_setup(home.entry.entry_id)


async def _unload_core(hass: HomeAssistant, home: SimulatedWetDryHome) -> None:
    assert await hass.config_entries.async_unload(home.core_entry.entry_id)
    await hass.async_block_till_done()
    assert home.entry.state is ConfigEntryState.SETUP_RETRY


async def _set_core_up(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, home: SimulatedWetDryHome
) -> None:
    assert await hass.config_entries.async_setup(home.core_entry.entry_id)
    await wait_for_core(hass, home.core_entry, 1)
    await pass_time(hass, freezer, 60)


async def _add_ours_anew(
    hass: HomeAssistant, _freezer: FrozenDateTimeFactory, home: SimulatedWetDryHome
) -> None:
    """The integration was removed meanwhile: its new entry has another id."""
    await hass.config_entries.async_remove(home.entry.entry_id)
    home.entry = await _setup_ours(hass)


type Step = Callable[..., Awaitable[None]]


@pytest.mark.parametrize(
    ("take_away", "bring_back"),
    [
        (_unload_ours, _set_ours_up),
        (_unload_core, _set_core_up),
        (_unload_ours, _add_ours_anew),
    ],
)
async def test_a_card_waits_for_a_vacuum_that_is_not_set_up(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
    take_away: Step,
    bring_back: Step,
) -> None:
    vacuum = SimulatedWetDry()
    home, _ = await _awake(hass, set_up, vacuum)
    device_id = _device_id(hass)
    open_card = await Card.open(await hass_ws_client(hass), device_id)
    assert (await open_card.next())["state"] == "ready"

    await take_away(hass, home)
    assert await open_card.next() == {"state": "waiting"}
    late_card = await Card.open(await hass_ws_client(hass), device_id)
    assert await late_card.next() == {"state": "waiting"}

    await bring_back(hass, freezer, home)
    for card in (open_card, late_card):
        assert (await card.next())["state"] == "ready"
    vacuum.push({200: 1, 201: 1})
    for card in (open_card, late_card):
        assert (await card.next())["phase"] == "cleaning"


async def test_a_closed_card_is_let_go(
    hass: HomeAssistant, set_up: SetUpWetDry, hass_ws_client: Any
) -> None:
    vacuum = SimulatedWetDry()
    home, manager = await _awake(hass, set_up, vacuum)
    client = await hass_ws_client(hass)
    card = await Card.open(client, _device_id(hass))
    await card.next()
    assert len(manager._listeners) == 1
    await client.send_json_auto_id(
        {"type": "unsubscribe_events", "subscription": card.subscription_id}
    )
    assert (await client.receive_json())["success"]
    assert manager._listeners == []
    assert manager.listening
    # Nor does it follow a manager that comes later.
    assert await hass.config_entries.async_reload(home.entry.entry_id)
    assert _manager(hass)._listeners == []
    await card.has_no_more()


async def test_opening_a_card_notes_a_lost_connection_once(
    hass: HomeAssistant, set_up: SetUpWetDry, hass_ws_client: Any
) -> None:
    """What it finds is in its first payload, and is told to the other cards."""
    vacuum = SimulatedWetDry()
    await _awake(hass, set_up, vacuum)
    device_id = _device_id(hass)
    first = await Card.open(await hass_ws_client(hass), device_id)
    assert (await first.next())["fresh"]
    vacuum.lose_cloud()

    second = await Card.open(await hass_ws_client(hass), device_id)

    for card in (second, first):
        payload = await card.next()
        assert (payload["phase"], payload["fresh"]) == ("docked", False)
        await card.has_no_more()
    vacuum.find_cloud()


async def test_opening_a_card_in_a_long_pause_shows_the_clean_that_goes_on(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    client = await hass_ws_client(hass)
    script = WetDryScript(vacuum, freezer)
    script.clean(60)
    script.leave_cleaning()
    left = manager.last_seen
    assert left is not None
    script.tick(1200)
    card = await Card.open(client, _device_id(hass))
    paused = await card.next()
    assert (paused["phase"], paused["last"]) == ("off_dock", None)
    assert paused["session"]["pauses"] == [{"start": left, "end": None}]
    script.clean(0)
    # The settings come first, in a message of their own.
    told = [await card.next() for _ in range(2)]
    assert [payload["phase"] for payload in told] == ["off_dock", "cleaning"]
    session = told[1]["session"]
    assert session["pauses"] == [{"start": left, "end": left + 1200}]
    assert (session["seconds"], session["end"]) == (60, None)


async def test_a_payload_that_fails_is_logged_and_heals(
    hass: HomeAssistant,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    vacuum = SimulatedWetDry()
    await _awake(hass, set_up, vacuum)

    def fail(_manager: WetDryManager, *, locked: bool) -> Payload:
        raise ValueError("made-up-text")

    client = await hass_ws_client(hass)
    with pytest.MonkeyPatch.context() as broken:
        broken.setattr(websocket_wet_dry, "wet_dry_payload", fail)
        card = await Card.open(client, _device_id(hass))
        vacuum.push({209: 90})
        await card.has_no_more()
    line = "Card of wet-dry vacuum ...0001: no payload, ValueError"
    assert caplog.text.count(line) == 1
    assert "made-up-text" not in caplog.text
    vacuum.push({209: 89})
    assert (await card.next())["battery"]["level"] == 89


async def test_another_kind_of_vacuum_is_refused(
    hass: HomeAssistant,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
    make_roborock_entry: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    robot = SimulatedVacuum()
    await set_up([SimulatedWetDry()], robot=robot)
    registry = dr.async_get(hass)
    core = make_roborock_entry([washer_coordinator("made-up-washer-0003")])
    unready = make_roborock_entry([], ConfigEntryState.SETUP_IN_PROGRESS)
    other = MockConfigEntry(domain="other")
    other.add_to_hass(hass)

    def device(entry: Any, domain: str, name: str) -> str:
        return registry.async_get_or_create(
            config_entry_id=entry.entry_id, identifiers={(domain, name)}
        ).id

    [dock] = registry.async_get_devices(
        identifiers={("roborock", f"{robot.duid}_dock")}
    )
    codes = {}
    for name, device_id in {
        "robot": _device_id(hass, robot.duid),
        "dock": dock.id,
        "washer": device(core, "roborock", "made-up-washer-0003"),
        # Core may still find out what it is.
        "unknown kind": device(unready, "roborock", "made-up-device-0004"),
        "of another integration": device(other, "other", "made-up-device-0005"),
        "no device": "0123456789abcdef0123456789abcdef",
    }.items():
        client = await hass_ws_client(hass)
        answer = await _ask(client, "subscribe_wet_dry", device_id=device_id)
        codes[name] = "ok" if answer["success"] else answer["error"]["code"]
        if answer["success"]:
            event = await client.receive_json()
            assert event["event"] == {"state": "waiting"}
    assert codes == {
        "robot": "not_wet_dry",
        "dock": "not_wet_dry",
        "washer": "not_wet_dry",
        "unknown kind": "ok",
        "of another integration": "not_found",
        "no device": "not_found",
    }
    ours = "\n".join(
        record.getMessage()
        for record in caplog.records
        if record.name.startswith("custom_components.roborock_dashboard")
    )
    command = "roborock_dashboard/subscribe_wet_dry"
    assert f"{command} of ...0003 refused: not_wet_dry" in ours
    assert f"{command} of *** refused: not_found" in ours
    assert "made-up-washer" not in ours


async def test_the_time_worked_of_a_clean_with_a_pause_can_be_counted_on(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    """As docs/websocket.md says: ``seconds`` is that of the last message."""
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    script = WetDryScript(vacuum, freezer)
    script.clean(50)
    script.leave_cleaning()
    script.tick(200)
    paused = wet_dry_payload(manager, locked=False)
    assert (paused["phase"], paused["session"]["seconds"]) == ("off_dock", 50)
    script.clean(33)
    payload = wet_dry_payload(manager, locked=False)
    since = payload["now"] - payload["last_seen"]
    assert (payload["phase"], since) == ("cleaning", 13)
    assert payload["session"]["seconds"] + since == 83


@pytest.mark.parametrize(
    ("model", "told", "mode"),
    [
        ("a194", {205: 1, 206: 3, 207: 2, 244: 4}, (1, 3, 2)),
        # The sponge has a suction of its own, the other modes have fixed ones.
        ("a194", {205: 3, 206: 3, 207: 2, 244: 4}, (3, 4, None)),
        ("a194", {205: 6, 206: 3, 207: 2, 244: 4}, (6, None, None)),
        # A mode that nobody knows is told by its code.
        ("a194", {205: 99, 206: 3, 207: 2, 244: 4}, (99, None, None)),
        ("a56", {205: 1, 206: 3, 207: 2, 244: 4}, (1, None, None)),
        ("a999", {205: 1, 206: 3, 207: 2, 244: 4}, None),
    ],
)
async def test_the_mode_has_what_can_be_chosen_in_it(
    hass: HomeAssistant,
    set_up: SetUpWetDry,
    model: str,
    told: dict[int, int],
    mode: tuple[int, int | None, int | None] | None,
) -> None:
    vacuum = SimulatedWetDry(f"roborock.wetdryvac.{model}")
    _, manager = await _awake(hass, set_up, vacuum)
    vacuum.push(told)
    payload = wet_dry_payload(manager, locked=False)
    names = ("mode", "suction", "water")
    assert payload["mode"] == (mode and dict(zip(names, mode, strict=True)))
    # The clean that begins has the same.
    vacuum.push({200: 1, 201: 1})
    session = wet_dry_payload(manager, locked=False)["session"]
    assert tuple(session[name] for name in names) == (mode or (None, None, None))


@pytest.mark.parametrize(
    ("model", "feature_info", "run"),
    [
        ("a194", 2, (40, 3, True, "fast")),
        # Without the percent it tells the time.
        ("a194", 0, (None, 12, False, "fast")),
        # Not known yet which of the two it tells.
        ("a194", None, (None, None, False, "fast")),
        # The same code has another name, and nobody measured how long it takes.
        ("a109", 2, (40, None, False, "turbo")),
        ("a999", 2, (40, None, False, None)),
    ],
)
async def test_how_far_a_drying_is(
    hass: HomeAssistant,
    set_up: SetUpWetDry,
    model: str,
    feature_info: int | None,
    run: tuple[int | None, int | None, bool, str | None],
) -> None:
    vacuum = SimulatedWetDry(f"roborock.wetdryvac.{model}")
    await set_up([vacuum])
    vacuum.silent = True
    manager = _manager(hass)
    if feature_info is not None:
        vacuum.push({235: feature_info})
    vacuum.push({272: 5})
    vacuum.push({200: 1, 201: 10})
    vacuum.push({247: 40, 237: 12})
    percent, minutes, estimate, name = run
    # What tells nothing has no time.
    at = None if percent is None and minutes is None else manager.last_seen
    found = wet_dry_payload(manager, locked=False)["run"]
    assert found == {
        "kind": "drying",
        "percent": percent,
        "minutes_left": minutes,
        "estimate": estimate,
        "at": at,
        "drying": name and {"kind": name, "minutes": None},
    }


async def test_a_self_clean_that_tells_its_percent(
    hass: HomeAssistant, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    vacuum.push({200: 1, 201: 4})
    run = {"kind": "self_clean", "minutes_left": None, "estimate": False}
    found = wet_dry_payload(manager, locked=False)["run"]
    assert found == run | {"percent": None, "at": None, "drying": None}
    vacuum.push({251: 35})
    found = wet_dry_payload(manager, locked=False)["run"]
    assert (found["percent"], found["at"]) == (35, manager.last_seen)


@pytest.mark.parametrize(
    ("told", "minutes"),
    [({235: 0, 237: 120}, 120), ({235: 2, 247: 40, 237: 120}, 3)],
)
async def test_the_time_left_is_that_of_the_message_that_told_it(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    told: dict[int, int],
    minutes: int,
) -> None:
    """As docs/websocket.md says how to count on from it."""
    vacuum = SimulatedWetDry()
    await set_up([vacuum])
    vacuum.silent = True
    manager = _manager(hass)
    script = WetDryScript(vacuum, freezer)
    vacuum.push({200: 1, 201: 10, 272: 5})
    vacuum.push(told)
    at = manager.last_seen
    for level in (50, 60, 70):
        script.tick(60)
        vacuum.push({209: level})
    # The time left is told beside a percent, but nothing rests on it.
    if 247 in told:
        vacuum.push({237: 119})
    payload = wet_dry_payload(manager, locked=False)
    assert (payload["run"]["minutes_left"], payload["run"]["at"]) == (minutes, at)
    assert payload["now"] - payload["run"]["at"] == 180


@pytest.mark.parametrize("feature_info", [0, None])
@pytest.mark.parametrize("percent", [0, 42, 100])
async def test_a_percent_of_a_drying_counts_only_where_the_vacuum_tells_it(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    feature_info: int | None,
    percent: int,
) -> None:
    vacuum = SimulatedWetDry()
    await set_up([vacuum])
    vacuum.silent = True
    manager = _manager(hass)
    script = WetDryScript(vacuum, freezer)
    if feature_info is not None:
        vacuum.push({235: feature_info})
    vacuum.push({200: 1, 201: 1})
    script.tick(60)
    vacuum.push({200: 0, 201: 3})

    def outcomes() -> list[tuple[int | None, bool | None]]:
        payload = wet_dry_payload(manager, locked=False)
        dryings = [*payload["last"]["steps"], payload["session"] or {}]
        return [
            (drying["percent"], drying["complete"])
            for drying in dryings
            if drying.get("kind") == "drying"
        ]

    vacuum.push({200: 1, 201: 10, 272: 5})
    vacuum.push({247: percent, 237: 12})
    script.tick(60)
    assert outcomes() == [(None, None)] * 2
    vacuum.push({200: 0, 201: 3})
    until = {"kind": "until", "at": manager.docked_since, "percent": None}
    assert wet_dry_payload(manager, locked=False)["dry"] == until
    assert outcomes() == [(None, None)]
    assert manager.store.rows()[-1].percent is None
    # It was not known in that drying, so what the vacuum says later changes nothing.
    vacuum.push({235: 2})
    assert wet_dry_payload(manager, locked=False)["dry"] == until
    assert outcomes() == [(None, None)]


@pytest.mark.parametrize("cleaned", [False, True])
async def test_a_complete_drying_stays_complete_through_a_reload(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    cleaned: bool,
) -> None:
    """Also while the vacuum sleeps and answers no query."""
    vacuum = SimulatedWetDry()
    home, manager = await _awake(hass, set_up, vacuum)
    script = WetDryScript(vacuum, freezer)
    _use(script)
    ended = manager.docked_since
    if cleaned:
        script.tick(3600)
        script.clean(60)
        script.leave_cleaning()
        script.tick(700)
    vacuum.online(False)

    def said() -> tuple[Any, Any, bool]:
        payload = wet_dry_payload(_manager(hass), locked=False)
        chain = payload["earlier"][0] if cleaned else payload["last"]
        step = chain["steps"][-1]
        return payload["dry"], step["percent"], step["complete"]

    dry = {"kind": "last_complete", "at": ended, "percent": None}
    expected = (None if cleaned else dry, 100, True)
    assert said() == expected
    assert await hass.config_entries.async_reload(home.entry.entry_id)
    assert _manager(hass) is not manager
    assert WetDryDp.FEATURE_INFO not in _manager(hass).values
    assert said() == expected


async def test_a_drying_under_way_at_the_start(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    """The answer that tells of the percent comes a few seconds after the percent."""
    vacuum = SimulatedWetDry()
    await set_up([vacuum])
    vacuum.silent = True
    manager = _manager(hass)
    script = WetDryScript(vacuum, freezer)
    vacuum.push({200: 1, 201: 10, 272: 5})
    vacuum.push({247: 42})

    def percents() -> tuple[int | None, int | None]:
        payload = wet_dry_payload(manager, locked=False)
        return payload["session"]["percent"], payload["run"]["percent"]

    assert percents() == (None, None)
    script.tick(4)
    vacuum.push({235: 2})
    assert percents() == (42, 42)
    script.tick(60)
    vacuum.push({200: 0, 201: 3})
    dry = wet_dry_payload(manager, locked=False)["dry"]
    assert (dry["kind"], dry["percent"]) == ("stopped", 42)


def _row(kind: SessionKind, start: int, *, end_unknown: bool = False) -> Session:
    end = start + 60
    return Session(kind, start, end, 60, end, end_unknown=end_unknown)


async def test_the_last_clean_of_many(hass: HomeAssistant, set_up: SetUpWetDry) -> None:
    await set_up([SimulatedWetDry()])
    manager = _manager(hass)
    manager.store.upsert(
        [_row(SessionKind.CLEAN, 1_000_000 + 1000 * n) for n in range(1000)]
    )
    payload = wet_dry_payload(manager, locked=False)
    assert payload["last"]["clean"]["start"] == 1_999_000
    starts = [chain["clean"]["start"] for chain in payload["earlier"]]
    assert starts == [1_998_000, 1_997_000, 1_996_000]


async def test_a_clean_before_many_dryings_that_were_cut_off(
    hass: HomeAssistant, set_up: SetUpWetDry
) -> None:
    await set_up([SimulatedWetDry()])
    manager = _manager(hass)
    manager.store.upsert(
        [
            _row(SessionKind.CLEAN, 1_000_000),
            *(
                _row(SessionKind.DRYING, 1_000_100 + 100 * n, end_unknown=True)
                for n in range(201)
            ),
        ]
    )
    last = wet_dry_payload(manager, locked=False)["last"]
    assert last["clean"]["start"] == 1_000_000
    assert len(last["steps"]) == 201


async def test_no_drying_is_told_while_the_dock_cleans_the_brush(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    script = WetDryScript(vacuum, freezer)
    script.dry(42)
    vacuum.push({200: 0, 201: 3})
    stopped = wet_dry_payload(manager, locked=False)["dry"]
    assert (stopped["kind"], stopped["percent"]) == ("stopped", 42)
    for code in (4, 5, 6, 7, 8, 13):
        vacuum.push({201: code})
        assert wet_dry_payload(manager, locked=False)["dry"] is None
    # Taken off its dock before the next drying.
    vacuum.push({200: 0, 201: 2})
    assert wet_dry_payload(manager, locked=False)["dry"] == stopped


async def test_a_clock_set_back_does_not_bring_an_old_drying_back(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    script = WetDryScript(vacuum, freezer)
    vacuum.push({200: 0, 201: 3})
    script.tick(5)
    _use(script)
    assert wet_dry_payload(manager, locked=False)["dry"]["kind"] == "dried"
    old = manager.store.rows()[0]
    freezer.move_to(freezer.time_to_freeze - timedelta(hours=1))
    for values, seconds in (
        ({200: 1, 201: 1}, 300),
        ({200: 0, 201: 2}, 10),
        # Docked with a wet brush, before the self-clean.
        ({201: 3}, 60),
        ({200: 1, 201: 4}, 130),
        ({200: 1, 201: 10, 247: 0}, 126),
        ({247: 42}, 1),
    ):
        vacuum.push(values)
        assert wet_dry_payload(manager, locked=False)["dry"] is None
        script.tick(seconds)
        assert wet_dry_payload(manager, locked=False)["dry"] is None
    vacuum.push({200: 0, 201: 3})
    payload = wet_dry_payload(manager, locked=False)
    assert payload["dry"] == {
        "kind": "stopped",
        "at": manager.docked_since,
        "percent": 42,
    }
    assert payload["last"]["clean"]["start"] < old.start
    assert [step["kind"] for step in payload["last"]["steps"]] == [
        "self_clean",
        "drying",
    ]
    assert [chain["clean"]["start"] for chain in payload["earlier"]] == [old.start]


async def test_a_gap_after_the_last_clean_with_the_clock_set_back(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    _use(WetDryScript(vacuum, freezer))
    assert wet_dry_payload(manager, locked=False)["gap"] is False
    freezer.move_to(freezer.time_to_freeze - timedelta(seconds=3600))
    vacuum.online(False)
    assert wet_dry_payload(manager, locked=False)["gap"] is True


@pytest.mark.parametrize("back", [0, 3600])
async def test_by_hand_after_a_drying_the_brush_is_wet(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry, back: int
) -> None:
    """There is no session of it, so only the phase tells."""
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    _use(WetDryScript(vacuum, freezer))
    freezer.move_to(freezer.time_to_freeze - timedelta(seconds=back - 5))
    for code in (14, 3):
        vacuum.push({201: code})
        assert wet_dry_payload(manager, locked=False)["dry"] is None


async def test_a_self_clean_seen_only_as_it_was_paused_is_not_missing(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    script = WetDryScript(vacuum, freezer)

    def clean(*after: int) -> Any:
        for code, seconds in ((1, 300), *((code, 60) for code in after)):
            vacuum.push({200: 0, 201: code})
            script.tick(seconds)
        return wet_dry_payload(manager, locked=False)["self_clean"]

    assert clean(2, 13, 3) is None
    assert clean(2, 3) == {
        "kind": "none",
        "from": manager.docked_since + 180,  # type: ignore[operator]  # it is docked
        "planned": None,
    }


async def test_the_program_has_the_stored_settings_that_were_told(
    hass: HomeAssistant, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    await set_up([vacuum])
    vacuum.silent = True
    manager = _manager(hass)
    vacuum.push({201: 3})
    assert wet_dry_payload(manager, locked=False)["program"] is None
    vacuum.push({223: 2})
    told: Payload = {"temperature": None, "intensity": 2, "drying": None}
    assert wet_dry_payload(manager, locked=False)["program"] == told
    # Smart goes before the level; a time is a number of minutes.
    vacuum.push({239: 1, 242: 0, 225: 120})
    assert wet_dry_payload(manager, locked=False)["program"] == {
        "temperature": 0,
        "intensity": 3,
        "drying": {"kind": "minutes", "minutes": 120},
    }
    # A code that nobody knows.
    vacuum.push({225: 7})
    assert wet_dry_payload(manager, locked=False)["program"]["drying"] is None


@pytest.mark.parametrize(
    ("used", "left"), [(0, 100), (5990, 1), (6000, 0), (7000, 0), (2460, 59)]
)
async def test_a_part_has_the_hours_and_the_percent_left(
    hass: HomeAssistant, set_up: SetUpWetDry, used: int, left: int
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    vacuum.push({215: used})
    [_, brush] = wet_dry_payload(manager, locked=False)["parts"]
    assert brush == {
        "key": "brush",
        "left_hours": left,
        "life_hours": 100,
        "percent": left,
    }


async def test_the_last_clean_and_the_three_before_it(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    script = WetDryScript(vacuum, freezer)

    def seconds(payload: Payload) -> tuple[int | None, list[int]]:
        last = payload["last"] and payload["last"]["clean"]["seconds"]
        return last, [chain["clean"]["seconds"] for chain in payload["earlier"]]

    for length in (31, 32, 33, 34, 35):
        script.clean(length)
        script.leave_cleaning()
        script.tick(5)
        vacuum.push({200: 0, 201: 3})
        script.tick(60)
    assert seconds(wet_dry_payload(manager, locked=False)) == (35, [34, 33, 32])
    script.self_clean(40)
    assert seconds(wet_dry_payload(manager, locked=False)) == (35, [34, 33, 32])
    script.clean(20)
    payload = wet_dry_payload(manager, locked=False)
    assert seconds(payload) == (None, [35, 34, 33])
    assert [step["kind"] for step in payload["earlier"][0]["steps"]] == ["self_clean"]


async def test_a_gap_after_the_last_clean(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    script = WetDryScript(vacuum, freezer)

    def said() -> bool:
        return bool(wet_dry_payload(manager, locked=False)["gap"])

    # The gap of the start is no news without a clean.
    assert not said()
    script.tick(5)
    _use(script)
    assert not said()
    script.tick(5)
    vacuum.online(False)
    assert said()
    vacuum.online(True)
    vacuum.push({200: 0, 201: 3})
    assert said()
    script.clean(60)
    assert not said()
    script.leave_cleaning()
    vacuum.push({200: 0, 201: 3})
    assert not said()


@pytest.mark.parametrize("asleep", [600, 3 * 3600])
async def test_a_sleep_in_a_pause_is_no_gap_after_the_clean(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    asleep: int,
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    script = WetDryScript(vacuum, freezer)
    # So that the gap of the start is before the clean.
    script.tick(5)
    script.clean(60)
    script.leave_cleaning()
    script.tick(300)
    vacuum.online(False)
    script.tick(asleep)
    vacuum.online(True)
    vacuum.push({200: 0, 201: 3})
    payload = wet_dry_payload(manager, locked=False)
    assert (payload["gap"], payload["session"]) == (False, None)
    # Not that one may have been missed; true once the three minutes are over.
    assert payload["self_clean"] == {
        "kind": "none",
        "from": payload["now"] + 180,
        "planned": None,
    }
    script.tick(20)
    script.self_clean(130)
    script.dry()
    script.end_drying()
    payload = wet_dry_payload(manager, locked=False)
    assert (payload["gap"], payload["self_clean"]) == (False, None)
    assert payload["last"]["clean"]["seconds"] == 60
    assert [step["kind"] for step in payload["last"]["steps"]] == [
        "self_clean",
        "drying",
    ]


async def test_a_card_that_comes_while_the_sessions_are_read(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    """Its listener is told once they are there."""
    vacuum = SimulatedWetDry()
    home, manager = await _awake(hass, set_up, vacuum)
    _use(WetDryScript(vacuum, freezer))
    await manager.async_stop()
    late = WetDryManager(hass, home.entry, home.coordinator(DUID))
    seen: list[Payload] = []
    late.add_listener(lambda: seen.append(wet_dry_payload(late, locked=False)))
    await late.async_start()
    assert [payload["last"]["clean"]["seconds"] for payload in seen] == [60]
    await late.async_stop()


# The two commands for what is recorded.
READS = ("wet_dry_history", "wet_dry_statistics")


def _no_step(script: WetDryScript) -> None:
    """A clean, and then the dock where nothing began."""
    script.clean(120)
    script.leave_cleaning()
    script.tick(10)
    script.dock()
    script.vacuum.push({200: 0, 201: 3})


def _past(script: WetDryScript) -> None:
    """Two weeks with one of each word of the history, but for the unknown."""
    _use(script)
    script.tick(6 * 86_400)
    # Paused twice, with another suction and an error; its self-clean is stopped.
    script.lift(20)
    script.clean(120)
    script.leave_cleaning()
    script.tick(40)
    script.clean(60)
    script.vacuum.push({206: 2, 216: 20001})
    script.leave_cleaning()
    script.tick(200)
    script.clean(60)
    script.vacuum.push({206: 3, 216: 0})
    script.leave_cleaning()
    script.tick(10)
    script.dock()
    script.self_clean(60)
    script.vacuum.push({200: 0, 201: 3})
    # A self-clean that belongs to no clean, its drying stopped.
    script.tick(86_400)
    script.self_clean(130)
    script.dry(60)
    script.vacuum.push({200: 0, 201: 3})
    # The first two cleans of the last day have no self-clean; the last one may have.
    script.tick(5 * 86_400)
    _no_step(script)
    script.tick(4 * 3600)
    script.clean(60)
    script.leave_cleaning()
    script.tick(10)
    script.dock()
    script.self_clean(130)
    script.dry(60)
    script.vacuum.push({200: 0, 201: 3})
    script.tick(7200)
    _no_step(script)
    script.tick(60)


@pytest.mark.parametrize("command", READS)
async def test_what_is_recorded_is_as_in_the_example(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
    command: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    # Before the clock moves: its token lasts half an hour.
    client = await hass_ws_client(hass)
    _past(WetDryScript(vacuum, freezer))
    await hass.async_block_till_done()
    caplog.clear()

    answer = await _ask(client, command, device_id=_device_id(hass))

    text = (FIXTURES / f"{command}.json").read_text(encoding="utf-8")
    assert as_json(answer["result"]) == as_json(json.loads(text))
    assert DUID not in json.dumps(answer)
    lines = _our_lines(caplog)
    assert {
        "wet_dry_history": "Wet-dry history of ...0a01: 6 entries, older: False",
        "wet_dry_statistics": "Wet-dry statistics of ...0a01: 12 rows, 2 weeks, "
        "1 months",
    }[command].replace("...0a01", short_id(DUID)) in lines
    keys = [session.key for session in manager.sessions()]
    times = [str(session.start) for session in manager.sessions()]
    assert keys
    assert not [told for told in (*keys, *times) if told in lines]


def _our_lines(caplog: pytest.LogCaptureFixture) -> str:
    return "\n".join(
        record.getMessage()
        for record in caplog.records
        if record.name.startswith("custom_components.roborock_dashboard")
    )


async def test_the_weeks_since_a_restart_are_no_proof_of_none(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
) -> None:
    """No session tells of that gap yet, only the manager."""
    vacuum = SimulatedWetDry()
    home, _ = await _awake(hass, set_up, vacuum)
    # Before the clock moves: its token lasts half an hour.
    client = await hass_ws_client(hass)
    _use(WetDryScript(vacuum, freezer))
    freezer.tick(14 * 86_400)

    async def weeks() -> list[tuple[int, bool]]:
        answer = await _ask(client, "wet_dry_statistics", device_id=_device_id(hass))
        found = answer["result"]["weeks"]
        return [(week["cleans"], week["partial"]) for week in found]

    assert await weeks() == [(1, False), (0, False), (0, False)]
    assert await hass.config_entries.async_reload(home.entry.entry_id)
    await hass.async_block_till_done()
    assert await weeks() == [(1, False), (0, True), (0, True)]


async def test_the_weeks_since_a_self_clean_seen_only_paused_are_no_proof_of_none(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
) -> None:
    """A message was lost, though neither a session nor a gap of the manager says so."""
    vacuum = SimulatedWetDry()
    home, manager = await _awake(hass, set_up, vacuum)
    # Before the clock moves: its token lasts half an hour.
    client = await hass_ws_client(hass)
    _use(WetDryScript(vacuum, freezer))
    rows, gap = manager.sessions(), manager.gap
    freezer.tick(3600)
    vacuum.push({201: 13})
    freezer.tick(20)
    vacuum.push({200: 0, 201: 3})
    assert (manager.sessions(), manager.gap) == (rows, gap)
    freezer.tick(14 * 86_400)

    async def weeks() -> list[tuple[int, bool]]:
        answer = await _ask(client, "wet_dry_statistics", device_id=_device_id(hass))
        found = answer["result"]["weeks"]
        return [(week["cleans"], week["partial"]) for week in found]

    assert await weeks() == [(1, False), (0, True), (0, True)]
    # Nothing of it is stored: the start is a gap of its own.
    assert await hass.config_entries.async_reload(home.entry.entry_id)
    await hass.async_block_till_done()
    assert await weeks() == [(1, False), (0, True), (0, True)]


async def test_every_user_reads_the_history_and_the_vacuum_is_asked_nothing(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
    hass_read_only_access_token: str,
) -> None:
    vacuum = SimulatedWetDry()
    home, _ = await _awake(hass, set_up, vacuum)
    # Whatever the options say; this loads the integration again.
    hass.config_entries.async_update_entry(
        home.entry, options={CONF_CHANGE_DEVICE_SETTINGS: "admins"}
    )
    await hass.async_block_till_done()
    manager = _manager(hass)
    await _poll(home)
    await _answered(manager)
    client = await hass_ws_client(hass, access_token=hass_read_only_access_token)
    _use(WetDryScript(vacuum, freezer))
    # More than a page of them, recorded after it.
    manager.store.upsert(
        [_row(SessionKind.CLEAN, 1_800_000_000 + 1000 * n) for n in range(60)]
    )
    await hass.async_block_till_done()
    asked, device_id = len(vacuum.queries), _device_id(hass)

    first = (await _ask(client, "wet_dry_history", device_id=device_id))["result"]
    before = first["entries"][-1]["key"]
    older = await _ask(client, "wet_dry_history", device_id=device_id, before=before)
    figures = await _ask(client, "wet_dry_statistics", device_id=device_id)
    refused = await _ask(client, "wet_dry_history", device_id="none")

    assert (len(first["entries"]), first["older"]) == (50, True)
    assert (len(older["result"]["entries"]), older["result"]["older"]) == (11, False)
    keys = [
        entry["key"] for page in (first, older["result"]) for entry in page["entries"]
    ]
    assert len(set(keys)) == 61
    # Of the whole history, not of the page.
    assert first["since"] == older["result"]["since"] < 1_800_000_000
    assert figures["result"]["total"]["cleans"] == 61
    assert refused["error"]["code"] == "not_found"
    await pass_time(hass, freezer, 700)
    assert len(vacuum.queries) == asked
    assert vacuum.commands == []


async def test_the_history_after_an_entry_that_is_gone(
    hass: HomeAssistant, set_up: SetUpWetDry, hass_ws_client: Any
) -> None:
    await set_up([SimulatedWetDry()])
    _manager(hass).store.upsert([_row(SessionKind.CLEAN, 1_000_000)])
    client = await hass_ws_client(hass)

    async def ask(before: str) -> Payload:
        return await _ask(
            client, "wet_dry_history", device_id=_device_id(hass), before=before
        )

    gone = (await ask("999-clean"))["result"]
    assert (gone["entries"], gone["older"]) == ([], False)
    assert (await ask("x" * 41))["error"]["code"] == "invalid_format"


async def test_the_history_of_a_model_without_known_modes(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
) -> None:
    vacuum = SimulatedWetDry("roborock.wetdryvac.a999")
    await _awake(hass, set_up, vacuum)
    client = await hass_ws_client(hass)
    _use(WetDryScript(vacuum, freezer))
    await hass.async_block_till_done()

    answer = await _ask(client, "wet_dry_history", device_id=_device_id(hass))

    (entry,) = answer["result"]["entries"]
    assert (entry["clean"]["mode"], entry["clean"]["seconds"]) == (None, 60)
    assert [step["kind"] for step in entry["steps"]] == ["self_clean", "drying"]


async def test_sessions_that_cannot_be_read_have_no_history(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
    hass_storage: dict[str, Any],
) -> None:
    """Told as not readable, never as a vacuum that did not clean."""
    key = f"roborock_dashboard.wet_dry_sessions.{vacuum_hash(DUID)}"
    hass_storage[key] = {"version": 1, "key": key, "data": {"rows": "no rows"}}
    vacuum = SimulatedWetDry()
    await _awake(hass, set_up, vacuum)
    client = await hass_ws_client(hass)
    _use(WetDryScript(vacuum, freezer))
    await hass.async_block_till_done()

    answers = [
        (await _ask(client, command, device_id=_device_id(hass)))["result"]
        for command in READS
    ]

    assert answers[0] == {
        "state": "ready",
        "readable": False,
        "since": None,
        "older": False,
        "entries": [],
    }
    assert answers[1]["readable"] is False
    assert (answers[1]["recent"], answers[1]["total"]) == (None, None)


async def test_the_history_waits_as_long_as_the_state_does(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
) -> None:
    vacuum = SimulatedWetDry()
    await _awake(hass, set_up, vacuum)
    client = await hass_ws_client(hass)
    _no_step(WetDryScript(vacuum, freezer))
    await hass.async_block_till_done()
    state = await (await Card.open(client, _device_id(hass))).next()

    answer = await _ask(client, "wet_dry_history", device_id=_device_id(hass))

    (entry,) = answer["result"]["entries"]
    assert (entry["self_clean"], entry["waits_until"]) == (
        "waiting",
        state["self_clean"]["from"],
    )
    assert state["self_clean"]["kind"] == "none"


async def test_a_history_asked_after_a_lost_connection_says_no_none(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
) -> None:
    """Also when it is the first to notice the loss."""
    vacuum = SimulatedWetDry()
    await _awake(hass, set_up, vacuum)
    client = await hass_ws_client(hass)
    script = WetDryScript(vacuum, freezer)
    _no_step(script)
    script.tick(600)
    await hass.async_block_till_done()
    vacuum.lose_cloud()

    answer = await _ask(client, "wet_dry_history", device_id=_device_id(hass))

    (entry,) = answer["result"]["entries"]
    assert (entry["self_clean"], entry["drying"]) == ("unknown", "unknown")
    vacuum.find_cloud()


@pytest.mark.parametrize("command", READS)
async def test_the_history_waits_for_a_vacuum_that_is_not_set_up(
    hass: HomeAssistant, set_up: SetUpWetDry, hass_ws_client: Any, command: str
) -> None:
    robot = SimulatedVacuum()
    home = await set_up([SimulatedWetDry()], robot=robot)
    client = await hass_ws_client(hass)
    refused = await _ask(client, command, device_id=_device_id(hass, robot.duid))
    assert refused["error"]["code"] == "not_wet_dry"

    await _unload_ours(hass, home)

    answer = await _ask(client, command, device_id=_device_id(hass))
    assert answer["result"] == {"state": "waiting"}


async def _states_of(client: Any, hass: HomeAssistant) -> list[tuple[Any, ...]]:
    await hass.async_block_till_done()
    answer = await _ask(client, "wet_dry_history", device_id=_device_id(hass))
    return [
        (entry["self_clean"], entry["drying"], entry["waits_until"])
        for entry in answer["result"]["entries"]
    ]


async def test_a_lift_does_not_take_back_that_there_was_no_self_clean(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
) -> None:
    vacuum = SimulatedWetDry()
    await _awake(hass, set_up, vacuum)
    client = await hass_ws_client(hass)
    script = WetDryScript(vacuum, freezer)
    _no_step(script)
    script.tick(200)
    script.lift(5)
    assert await _states_of(client, hass) == [("none", "none", None)]


async def test_a_vacuum_asleep_off_its_dock_may_still_clean_itself(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
) -> None:
    vacuum = SimulatedWetDry()
    await _awake(hass, set_up, vacuum)
    client = await hass_ws_client(hass)
    script = WetDryScript(vacuum, freezer)
    _no_step(script)
    script.tick(20)
    script.lift(300)
    vacuum.online(False)
    assert await _states_of(client, hass) == [("waiting", "waiting", None)]


async def test_a_self_clean_seen_only_paused_is_done_and_then_not_known(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    hass_ws_client: Any,
) -> None:
    """The message that it had begun was lost; "none" would be wrong for good."""
    vacuum = SimulatedWetDry()
    await _awake(hass, set_up, vacuum)
    client = await hass_ws_client(hass)
    script = WetDryScript(vacuum, freezer)
    _no_step(script)
    script.tick(20)
    vacuum.push({201: 13})
    script.tick(20)
    # A drying may have been missed with that message.
    assert await _states_of(client, hass) == [("waiting", "unknown", None)]
    vacuum.push({200: 0, 201: 3})
    script.tick(20)
    assert await _states_of(client, hass) == [("done", "unknown", None)]
    script.tick(3600)
    _no_step(script)
    assert (await _states_of(client, hass))[1] == ("unknown", "unknown", None)


async def _docked_at_12_24(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    told: object,
) -> tuple[SimulatedWetDry, WetDryManager]:
    """Docked on a Friday at 12:24 in Warsaw after a clean, with this schedule."""
    await hass.config.async_set_time_zone("Europe/Warsaw")
    vacuum = SimulatedWetDry()
    _, manager = await _awake(hass, set_up, vacuum)
    freezer.move_to("2027-01-15T11:21:50+00:00")
    _no_step(WetDryScript(vacuum, freezer))
    vacuum.push({SCHEDULE_DP: told})
    return vacuum, manager


def _warsaw(time: str, day: int = 15) -> int:
    zone = ZoneInfo("Europe/Warsaw")
    text = f"2027-01-{day} {time}"
    return int(datetime.fromisoformat(text).replace(tzinfo=zone).timestamp())


_OFF = {"on": False, "time": None, "days": None, "date": None}


@pytest.mark.parametrize(
    ("told", "said_from", "planned", "schedule"),
    [
        (
            schedule_text("0 14 * * 0,1,2,3,4,5,6"),
            _warsaw("14:10"),
            _warsaw("14:00"),
            _OFF | {"on": True, "time": "14:00", "days": [0, 1, 2, 3, 4, 5, 6]},
        ),
        (
            schedule_text("25 12 * * 5"),
            _warsaw("12:35"),
            _warsaw("12:25"),
            _OFF | {"on": True, "time": "12:25", "days": [5]},
        ),
        (
            schedule_text("20 12 * * 5,6"),
            _warsaw("12:30", 16),
            _warsaw("12:20", 16),
            _OFF | {"on": True, "time": "12:20", "days": [5, 6]},
        ),
        # Over midnight, by the clock of Home Assistant.
        (
            schedule_text("5 0 * * 6"),
            _warsaw("00:15", 16),
            _warsaw("00:05", 16),
            _OFF | {"on": True, "time": "00:05", "days": [6]},
        ),
        (
            schedule_text("0 9 * * 0,1"),
            _warsaw("12:27"),
            None,
            _OFF | {"on": True, "time": "09:00", "days": [0, 1]},
        ),
        (
            schedule_text("30 7 2 3 *"),
            _warsaw("12:27"),
            None,
            _OFF | {"on": True, "time": "07:30", "date": "03-02"},
        ),
        # A "once" that is over, off, none, and one that is not understood.
        (schedule_text("0 12 15 1 *"), _warsaw("12:27"), None, _OFF),
        (schedule_text(on=False), _warsaw("12:27"), None, _OFF),
        ("", _warsaw("12:27"), None, _OFF),
        ("made up", _warsaw("12:27"), None, None),
    ],
)
async def test_no_self_clean_is_not_said_before_the_schedule_had_its_time(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    told: object,
    said_from: int,
    planned: int | None,
    schedule: Payload | None,
) -> None:
    _, manager = await _docked_at_12_24(hass, freezer, set_up, told)
    assert manager.docked_since == _warsaw("12:24")
    payload = wet_dry_payload(manager, locked=False)
    assert payload["self_clean"] == {
        "kind": "none",
        "from": said_from,
        "planned": planned,
    }
    assert payload["schedule"] == schedule
    # The list waits for the same time.
    [entry] = wet_dry_history_payload(manager)["entries"]
    assert (entry["self_clean"], entry["waits_until"]) == ("waiting", said_from)


async def test_a_once_that_has_just_passed_keeps_its_ten_minutes(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    told = schedule_text("0 14 15 1 *")
    _, manager = await _docked_at_12_24(hass, freezer, set_up, told)
    line = {"kind": "none", "from": _warsaw("14:10"), "planned": _warsaw("14:00")}
    for time, on in (
        ("13:59:59", True),
        ("14:00:00", False),
        ("14:00:01", False),
        ("14:05", False),
        ("14:11", False),
    ):
        freezer.move_to(datetime.fromtimestamp(_warsaw(time), UTC))
        payload = wet_dry_payload(manager, locked=False)
        assert (payload["self_clean"], payload["schedule"]["on"]) == (line, on)


@pytest.mark.parametrize(
    ("steps", "words"),
    [
        # Said, so a short lift does not take it back; after the three minutes on the
        # dock Now has it again too.
        (
            ["14:09:59", "14:10", "lift 14:30", "14:34:01", "20:00", "lift 21:00"],
            ["waits", "none", "waits none", "none", "none", "waits none"],
        ),
        # Before its time the same run is waited for.
        (
            ["lift 12:40", "13:59", "14:09", "14:11"],
            ["14:00", "14:00", "waits", "none"],
        ),
        # Within the ten minutes nothing was said yet: the next run is waited for.
        (
            ["14:05", "lift 14:06", "14:11", "20:00"],
            ["waits", "14:00", "14:00", "14:00"],
        ),
        # A new clean waits anew.
        (["14:11", "clean 15:00", "20:00"], ["none", "14:00", "14:00"]),
        # A change of the schedule moves all of them, but not once it was lifted.
        (["off 13:00", "on 13:10", "14:11"], ["none", "14:00", "none"]),
        (["off 13:00", "lift 13:10", "on 13:20"], ["none", "waits none", "none"]),
    ],
    ids=["after", "before", "within", "a new clean", "changed", "changed later"],
)
async def test_now_the_list_and_the_figures_say_the_same_through_a_lift(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    set_up: SetUpWetDry,
    steps: list[str],
    words: list[str],
) -> None:
    vacuum, manager = await _docked_at_12_24(hass, freezer, set_up, schedule_text())
    script = WetDryScript(vacuum, freezer)

    def of_now() -> str:
        payload = wet_dry_payload(manager, locked=False)
        line, now = payload["self_clean"], payload["now"]
        if now >= line["from"]:
            return "none"
        planned = line["planned"]
        return "14:00" if planned is not None and now < planned else "waits"

    for step, word in zip(steps, words, strict=True):
        what, _, time = step.rpartition(" ")
        freezer.move_to(datetime.fromtimestamp(_warsaw(time), UTC))
        if what == "lift":
            script.lift(60)
        elif what == "clean":
            script.clean(120)
            script.leave_cleaning()
        elif what:
            vacuum.push({SCHEDULE_DP: schedule_text(on=what == "on")})
        if what in {"lift", "clean"}:
            script.dock()
            vacuum.push({200: 0, 201: 3})
        entry = wet_dry_history_payload(manager)["entries"][0]
        # As the card reads it: from its time on "waiting" is "none".
        newest, until = entry["self_clean"], entry["waits_until"]
        if newest == "waiting" and until <= int(datetime.now(UTC).timestamp()):
            newest = "none"
        without = wet_dry_statistics_payload(manager)["recent"]["without"]
        said = word.split()[-1] == "none"
        assert (step, of_now()) == (step, word.split()[0])
        assert (step, newest) == (step, "none" if said else "waiting")
        # That of the clean before a new one is known.
        assert (step, without) == (step, int(said or "clean 15:00" in steps))


async def test_the_figures_wait_for_the_schedule_and_its_self_clean_ends_the_wait(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, set_up: SetUpWetDry
) -> None:
    vacuum, manager = await _docked_at_12_24(hass, freezer, set_up, schedule_text())

    def recent(time: str) -> tuple[int, int]:
        freezer.move_to(datetime.fromtimestamp(_warsaw(time), UTC))
        figures = wet_dry_statistics_payload(manager)["recent"]
        return figures["without"], figures["known"]

    def said_from() -> int | None:
        line = wet_dry_payload(manager, locked=False)["self_clean"]
        return line and line["from"]

    assert recent("13:00") == (0, 0)
    # Changed in the app: at once.
    vacuum.push({SCHEDULE_DP: schedule_text(on=False)})
    assert (said_from(), recent("13:00")) == (_warsaw("12:27"), (1, 1))
    vacuum.push({SCHEDULE_DP: schedule_text("30 14 * * 5")})
    assert (said_from(), recent("14:39")) == (_warsaw("14:40"), (0, 0))
    vacuum.push({SCHEDULE_DP: schedule_text()})
    assert recent("14:11") == (1, 1)
    # It ran after all.
    vacuum.push({200: 1, 201: 4})
    assert said_from() is None
