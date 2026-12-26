"""The photos of a recorded patrol, asked over the library's real channels.

Core's Roborock integration and ours on the simulated vacuum: from the map file that
names the places to the pictures a card gets, and what is logged meanwhile.
"""

import asyncio
import logging
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.roborock_dashboard.const import QUIET_REPLY_SECONDS
from custom_components.roborock_dashboard.diagnostics import (
    async_get_config_entry_diagnostics,
)
from custom_components.roborock_dashboard.manager import async_get_managers
from custom_components.roborock_dashboard.quiet_replies import (
    DEVICE_LOGGER,
    QuietReplies,
)
from tests.map_helpers import le
from tests.sim.core import Simulated
from tests.sim.history import add_patrols, build_history
from tests.sim.house import HOUSE
from tests.sim.photos import drawn_jpeg
from tests.sim.script import Script
from tests.sim.vacuum import (
    PARAM_ERROR,
    UNKNOWN_METHOD,
    RobotError,
    SimulatedVacuum,
    _rpc_response,
)
from tests.sim.websocket import within

pytestmark = pytest.mark.timeout(30)

LOGGER = "custom_components.roborock_dashboard"


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    vacuum = SimulatedVacuum()
    build_history(vacuum, 7)
    add_patrols(vacuum)
    # With photos, to see that they still come.
    vacuum.map_state.obstacles = HOUSE.obstacles
    return vacuum


# Longer than the library waits for an answer.
SILENCE = 11
# How many the simulated vacuum lists (`add_patrols`).
PATROLS = 4


@dataclass
class Card:
    """A card that opened the recorded patrols of the simulated vacuum."""

    simulated: Simulated
    client: Any
    http: Any
    freezer: FrozenDateTimeFactory
    # The record ids of the patrols, newest first.
    patrols: list[int]

    async def ask(
        self, command: str, *, silent: bool = False, **fields: Any
    ) -> dict[str, Any]:
        message = {
            "type": f"roborock_dashboard/{command}",
            "entity_id": self.simulated.vacuum_entity_id,
            **fields,
        }
        before = self.asked()
        await self.client.send_json_auto_id(message)
        if silent:
            await self._pass_the_silence(before)
        answer: dict[str, Any] = await within(
            self.client.receive_json(), lambda: f"the answer to {command}"
        )
        return answer

    async def counts(self, patrol: int) -> list[int] | None:
        """How many photos each place of a patrol has, as the card is told."""
        answer = await self.ask("record", record_id=self.patrols[patrol], fetch=False)
        past = answer["result"]["past_map"]
        assert past["status"] == "ready"
        counts: list[int] | None = past.get("photos")
        return counts

    async def photos(
        self, patrol: int, place: int, *, silent: bool = False
    ) -> list[bytes] | str:
        """A tap for one place: the pictures as they are served, or the refusal.

        ``silent``: the photos do not come, and the clock moves past the wait for them.
        """
        answer = await self.ask(
            "patrol_photos", record=self.patrols[patrol], point=place, silent=silent
        )
        if not answer["success"]:
            return str(answer["error"]["code"])
        pictures = []
        for url in answer["result"]["urls"]:
            response = await self.http.get(url)
            assert response.content_type == "image/jpeg"
            pictures.append(await response.read())
        return pictures

    async def _pass_the_silence(self, before: int) -> None:
        for _ in range(100_000):
            await asyncio.sleep(0)
            if self.asked() > before:
                break
        for _ in range(20):
            await asyncio.sleep(0)
        self.freezer.tick(SILENCE)

    async def obstacle(self) -> str:
        """Our id of a photo of an obstacle on the current map."""
        pins = (await self.ask("live"))["result"]["obstacles"]["items"]
        return next(str(pin["id"]) for pin in pins if pin["id"] is not None)

    def asked(self) -> int:
        return sum(m == "get_patrol_photo" for m, _ in self.simulated.vacuum.sent)


@pytest.fixture
async def card(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    hass_ws_client: Any,
    hass_client_no_auth: Any,
) -> Card:
    """The patrols are in the history and their maps kept before the first tap."""
    script = Script(hass, simulated, freezer)
    await script.settle()
    history = script.manager().history
    for _ in range(100):
        listed = sorted(simulated.vacuum.records, reverse=True)
        patrols = [record_id for record_id in listed if history.is_patrol(record_id)]
        if len(patrols) == PATROLS:
            break
        # One record at a time, at core's updates.
        await script.wait(30)
    else:
        raise AssertionError("the patrols were not read")
    client = await hass_ws_client(hass)
    found = Card(simulated, client, await hass_client_no_auth(), freezer, patrols)
    for record_id in patrols:
        answer = await found.ask("record_map", record_id=record_id)
        assert answer["result"]["status"] == "ready"
    return found


async def test_the_photos_of_a_patrol_come_place_by_place(card: Card) -> None:
    """A video patrol with two places, one with three photos, and one without any."""
    assert [await card.counts(n) for n in range(4)] == [[1, 1], [1], [3], None]
    assert card.asked() == 0
    assert await card.photos(0, 0) == [drawn_jpeg("patrol 0 0 0")]
    assert card.asked() == 1
    assert await card.photos(0, 1) == [drawn_jpeg("patrol 0 1 0")]
    # Several in one answer.
    assert await card.photos(2, 0) == [drawn_jpeg(f"patrol 8 0 {n}") for n in range(3)]
    assert card.asked() == 3
    assert not card.simulated.vacuum.unknown_commands()


async def test_an_answer_in_several_frames_is_joined(card: Card) -> None:
    vacuum = card.simulated.vacuum
    vacuum.answer_blob(
        "get_patrol_photo", vacuum._patrol_photos, packed=False, frames=3
    )
    assert await card.photos(2, 0) == [drawn_jpeg(f"patrol 8 0 {n}") for n in range(3)]


async def test_photos_that_are_gone_are_told_and_asked_once(card: Card) -> None:
    """The robot refuses them with an error, which is no silence."""
    assert await card.photos(1, 0) == "no_photo"
    assert card.asked() == 1


async def test_a_reply_without_the_photos_is_an_answer(card: Card) -> None:
    card.simulated.vacuum.answer_blob("get_patrol_photo", lambda _: None)
    assert await card.photos(0, 0, silent=True) == "not_sent"
    assert card.asked() == 1


async def test_a_robot_that_does_not_know_the_command_loses_nothing(
    card: Card, hass: HomeAssistant
) -> None:
    """It may refuse or stay silent: the photos of its obstacles still come."""
    vacuum = card.simulated.vacuum
    vacuum.answer_blob("get_patrol_photo", _refuse)
    assert await card.photos(0, 0) == "no_photo"
    vacuum.unanswered.add("get_patrol_photo")
    assert await card.photos(0, 0, silent=True) == "busy"
    assert card.asked() == 2
    manager = async_get_managers(hass)[0]
    assert manager.photos.supported
    assert not manager.photos.maps_stopped
    answer = await card.ask("obstacle_photo", uid=await card.obstacle())
    assert answer["success"], answer


def _refuse(_params: Any) -> bytes:
    raise RobotError(UNKNOWN_METHOD)


@pytest.mark.parametrize("patrol", [0, 1, 2], ids=["came", "refused", "several"])
async def test_no_logger_and_no_diagnostics_tell_when_or_where(
    card: Card, hass: HomeAssistant, caplog: pytest.LogCaptureFixture, patrol: int
) -> None:
    """Also those of the library, which logs the parameters of its requests."""
    vacuum = card.simulated.vacuum
    caplog.clear()
    caplog.set_level(logging.DEBUG)
    await card.photos(patrol, 0)
    [params] = [p for m, p in vacuum.sent if m == "get_patrol_photo"]
    entry = hass.config_entries.async_entries("roborock_dashboard")[0]
    told = str(await async_get_config_entry_diagnostics(hass, entry))
    # The test's own client and Home Assistant's websocket log what they send.
    logged = [r for r in caplog.records if r.name.startswith(("roborock", LOGGER))]
    assert logged
    secrets = [str(params[key]) for key in ("task_id", "x", "y", "nonce", "endpoint")]
    secrets += [str(v) for v in params["security"]["pub_key"].values()]
    secrets.append(str(card.patrols[patrol]))
    # The header of a photo has the place in bytes, which a log line shows as such.
    place = le(params["x"], 2) + le(params["y"], 2)
    secrets += [repr(part)[2:-1] for part in (place, b"\xff\xd8\xff")]
    secrets.append(PARAM_ERROR["message"])
    leaks = {
        (r.name, r.funcName)
        for r in logged
        if any(s in r.getMessage() for s in secrets)
    }
    assert leaks == set()
    assert not any(secret in told for secret in secrets)
    # Nor anything else of the answers. The library logs the rest as before.
    assert not _lines_with(caplog, *map(str, _ids_of(vacuum)))
    vacuum.mqtt_channel.notify_subscribers(_rpc_response(1, result=["another"]))
    assert _lines_with(caplog, "another")


def _ids_of(vacuum: SimulatedVacuum) -> list[int]:
    """The ids of the requests for the key and the photos."""
    return [
        request_id
        for request_id, (method, _) in zip(vacuum.request_ids, vacuum.sent, strict=True)
        if method in {"get_random_pkey", "get_patrol_photo"}
    ]


def _lines_with(caplog: pytest.LogCaptureFixture, *texts: str) -> list[str]:
    """The lines of the library's device that hold one of these texts."""
    lines = [r.getMessage() for r in caplog.records if r.name == DEVICE_LOGGER]
    return [line for line in lines if any(text in line for text in texts)]


@pytest.mark.parametrize("ended", ["abandoned", "timeout", "stop"])
async def test_a_key_that_comes_late_is_not_logged(
    card: Card, hass: HomeAssistant, caplog: pytest.LogCaptureFixture, ended: str
) -> None:
    """For a while after the request; then the filter is gone."""
    vacuum = card.simulated.vacuum
    vacuum.unanswered.add("get_random_pkey")
    manager = async_get_managers(hass)[0]
    caplog.set_level(logging.DEBUG)
    tap = hass.async_create_task(manager.async_patrol_photos(card.patrols[0], 0))
    await _until(lambda: _ids_of(vacuum))
    if ended == "abandoned":
        manager._cancel_photo("a test")
    elif ended == "stop":
        [entry] = hass.config_entries.async_entries("roborock_dashboard")
        assert await hass.config_entries.async_unload(entry.entry_id)
    else:
        # The library asks over both connections.
        for _ in range(2):
            card.freezer.tick(SILENCE)
            await _until(tap.done, tries=200)
    await _until(tap.done)
    assert (await tap).error == ("unavailable" if ended == "stop" else "busy")

    key = _rpc_response(
        _ids_of(vacuum)[-1], result={"pub_key": {"e": "1", "n": "LATEKEY"}}
    )
    card.freezer.tick(QUIET_REPLY_SECONDS - 1)
    async_fire_time_changed(hass)
    vacuum.mqtt_channel.notify_subscribers(key)
    assert not _lines_with(caplog, "LATEKEY")

    card.freezer.tick(2)
    async_fire_time_changed(hass)
    filters = logging.getLogger(DEVICE_LOGGER).filters
    assert not [one for one in filters if isinstance(one, QuietReplies)]
    vacuum.mqtt_channel.notify_subscribers(key)
    assert _lines_with(caplog, "LATEKEY")


async def _until(done: Callable[[], object], *, tries: int = 100_000) -> None:
    for _ in range(tries):
        if done():
            return
        await asyncio.sleep(0)
