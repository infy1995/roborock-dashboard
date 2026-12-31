"""The manager of a wet-dry vacuum: its state, its sessions, its gaps, its query."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Callable, Mapping, Sequence
from datetime import time, timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard.const import (
    DOMAIN,
    ROBOROCK_DOMAIN,
)
from custom_components.roborock_dashboard.parsing.wet_dry import Phase, WetDryDp
from custom_components.roborock_dashboard.parsing.wet_dry_commands import WRITABLE
from custom_components.roborock_dashboard.parsing.wet_dry_models import features_of
from custom_components.roborock_dashboard.parsing.wet_dry_schedule import (
    WetDrySchedule,
)
from custom_components.roborock_dashboard.parsing.wet_dry_sessions import (
    Session,
    SessionKind,
)
from custom_components.roborock_dashboard.parsing.wet_dry_view import (
    Moment,
    SelfCleanLine,
)
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.source import WetDrySource
from custom_components.roborock_dashboard.wet_dry_manager import Known, WetDryManager

DUID = "made-up-device-ABCD"
VACUUM = vacuum_hash(DUID)
KEY = f"{DOMAIN}.wet_dry_sessions.{VACUUM}"
MODEL = "roborock.wetdryvac.a194"
SECRET = "made-up-network"
T0 = 1_800_000_000
MINUTES = 60

# The first of the messages that answer the query; the second holds the rest.
ANSWER = {212: 1, 213: 1, 223: 1, 235: 2, 237: 0}
# The query of the F25 Ultra with its settings, as in version 0.25.0, and the one of
# version 0.24.0. The first try asks for the schedule of the app too.
LONG = [
    *[201, 205, 206, 207, 208, 212, 213, 221, 223, 225, 235, 237, 238, 239],
    *[240, 241, 242, 244, 245, 247, 271, 272],
]
SHORT = [
    *[201, 205, 206, 207, 212, 213, 223, 225, 235, 237, 239, 242, 244, 247],
    *[271, 272],
]


SCHEDULE = 10002
FIRST = [*LONG, SCHEDULE]


class FakeSource:
    """``WetDrySource`` without a vacuum."""

    def __init__(self, model: str = MODEL) -> None:
        self.duid = DUID
        self.model = model
        self.is_connected = True
        # What the product has; empty: not told.
        self.schema: tuple[int, ...] = ()
        self.core: tuple[dict[WetDryDp, int], int | None] = ({}, None)
        self.queries: list[list[int]] = []
        self.sent = True
        # Set to hold a query in its publish.
        self.gate: asyncio.Event | None = None
        self.cancelled = False
        self.listen_error: Exception | None = None
        self.unsubscribe = Mock()
        self.on_values: Callable[[Mapping[int, object]], None] | None = None
        self.on_online: Callable[[bool], None] | None = None

    async def async_listen(
        self,
        on_values: Callable[[Mapping[int, object]], None],
        on_online: Callable[[bool], None],
    ) -> Callable[[], None]:
        await asyncio.sleep(0)
        if self.listen_error is not None:
            raise self.listen_error
        self.on_values, self.on_online = on_values, on_online
        return self.unsubscribe

    def supported(self, dps: Sequence[int]) -> list[int]:
        return [int(dp) for dp in dps if not self.schema or dp in self.schema]

    def lists(self, dp: int) -> bool:
        return dp in self.schema

    async def async_query(self, dps: Sequence[int]) -> bool:
        self.queries.append(list(dps))
        if self.gate is not None:
            try:
                await self.gate.wait()
            except asyncio.CancelledError:
                self.cancelled = True
                raise
        return self.sent

    async def async_send(self, values: Mapping[WetDryDp, int]) -> bool:
        assert WRITABLE.issuperset(values)
        return True

    def snapshot(self) -> tuple[dict[WetDryDp, int], int | None]:
        return self.core

    def says(self, values: Mapping[int, object]) -> None:
        """A message of the vacuum."""
        assert self.on_values is not None
        self.on_values(values)

    def is_online(self, online: bool) -> None:
        """A notice of its connection."""
        assert self.on_online is not None
        self.on_online(online)


@pytest.fixture(autouse=True)
def the_clock(freezer: FrozenDateTimeFactory, caplog: pytest.LogCaptureFixture) -> None:
    freezer.move_to("2027-01-15 08:00:00")  # T0
    caplog.set_level(logging.DEBUG, logger="custom_components.roborock_dashboard")


@pytest.fixture
def source() -> FakeSource:
    return FakeSource()


@pytest.fixture
def entry(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    return entry


def make_manager(
    hass: HomeAssistant, entry: MockConfigEntry, source: FakeSource
) -> WetDryManager:
    return WetDryManager(hass, entry, SimpleNamespace(), source=source)  # type: ignore[arg-type]  # the fake has what the manager uses


@pytest.fixture
async def manager(
    hass: HomeAssistant, entry: MockConfigEntry, source: FakeSource
) -> WetDryManager:
    """A manager that has started and heard nothing yet."""
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    return manager


async def settle(hass: HomeAssistant) -> None:
    """Let the query go out."""
    await hass.async_block_till_done(wait_background_tasks=True)


def rows(manager: WetDryManager) -> list[Session]:
    return sorted(manager.store.rows(), key=lambda row: row.start)


def gap_at(manager: WetDryManager) -> int | None:
    return manager.gap and manager.gap.at


def wet_since(manager: WetDryManager) -> int | None:
    return manager.wet and manager.wet.at


def seed(hass_storage: dict[str, Any], *sessions: Session) -> None:
    names = Session.__dataclass_fields__
    lines = [json.dumps([getattr(row, name) for name in names]) for row in sessions]
    hass_storage[KEY] = {"version": 1, "key": KEY, "data": {"rows": lines}}


def an_entity_of_core(hass: HomeAssistant, name: str = "status") -> str:
    """An entity that core made for the vacuum."""
    core = hass.config_entries.async_entries(ROBOROCK_DOMAIN)
    if core:
        [core_entry] = core
    else:
        core_entry = MockConfigEntry(domain=ROBOROCK_DOMAIN)
        core_entry.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=core_entry.entry_id, identifiers={(ROBOROCK_DOMAIN, DUID)}
    )
    return (
        er.async_get(hass)
        .async_get_or_create(
            "sensor",
            ROBOROCK_DOMAIN,
            f"{name}_{DUID}",
            config_entry=core_entry,  # type: ignore[arg-type]
            device_id=device.id,
        )
        .entity_id
    )


async def test_a_clean_a_self_clean_and_a_drying_are_stored(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    source.says({201: 3, 209: 100, 235: 2})
    for seconds, values in (
        (60, {205: 1, 206: 3, 207: 2}),
        (0, {201: 1}),
        (180, {201: 2, 209: 90}),
        (20, {201: 4, 271: 3}),
        (130, {201: 10, 247: 0, 272: 5}),
        (300, {247: 100}),
        (3, {201: 3}),
    ):
        freezer.tick(seconds)
        source.says(values)
    clean, self_clean, drying = rows(manager)
    assert (clean.start, clean.end, clean.seconds) == (T0 + 60, T0 + 240, 180)
    assert (clean.mode, clean.suction, clean.water) == (1, 3, 2)
    assert (self_clean.kind, self_clean.seconds) == (SessionKind.SELF_CLEAN, 130)
    assert (drying.kind, drying.percent, drying.drying) == (SessionKind.DRYING, 100, 5)
    assert (drying.end, drying.end_unknown) == (T0 + 693, False)
    assert manager.session is None


async def test_what_the_card_asks_of_the_state(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    assert (manager.phase, manager.last_phase, manager.phase_since) == (None,) * 3
    assert (manager.docked_since, wet_since(manager)) == (None, None)
    source.says({201: 3})
    freezer.tick(60)
    source.says({201: 3, 209: 90})
    assert (manager.phase, manager.phase_since) == (Phase.DOCKED, T0)
    assert (manager.docked_since, wet_since(manager)) == (T0, None)
    assert manager.last_seen == T0 + 60
    assert manager.values[WetDryDp.STATUS] == Known(3, T0 + 60)
    for status in (1, 14, 15, 4, 13):
        freezer.tick(60)
        source.says({201: status})
        since = wet_since(manager)
        freezer.tick(1)
        source.says({201: status})
        assert wet_since(manager) == since == manager.phase_since
        assert manager.docked_since is None
    wet = wet_since(manager)
    # The start alone resumes a paused self-clean: wet from then on.
    freezer.tick(15)
    source.says({200: 1})
    assert manager.phase is Phase.SELF_CLEANING
    assert wet_since(manager) is not None
    assert wet is not None
    assert wet_since(manager) == wet + 16
    # Off the dock, scheduled and drying are not.
    wet = wet_since(manager)
    for status in (10, 12, 2, 99):
        freezer.tick(60)
        source.says({201: status})
    assert wet_since(manager) == wet
    source.says({201: 3})
    assert manager.docked_since == T0 + 60 + 5 * 61 + 15 + 4 * 60


async def test_a_moment_has_its_place_among_the_sessions(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    assert manager.gap == Moment(T0, None)
    source.says({201: 3})
    freezer.tick(60)
    source.says({201: 1})
    clean = f"{T0 + 60}-clean"
    assert manager.wet == Moment(T0 + 60, clean)
    assert manager.self_clean is None
    # Paused, as we first see it: no session of its own.
    freezer.tick(300)
    source.says({201: 13})
    assert manager.wet == manager.self_clean == Moment(T0 + 360, clean)
    freezer.tick(60)
    source.says({201: 10, 247: 5})
    drying = f"{T0 + 420}-drying"
    freezer.move_to(freezer.time_to_freeze - timedelta(hours=1))
    source.is_online(False)
    assert manager.gap == Moment(T0 + 420 - 3600, drying)
    source.says({201: 14})
    assert manager.wet == Moment(T0 + 420 - 3600, drying)
    assert manager.self_clean == Moment(T0 + 360, clean)
    await manager.async_stop()
    # After a restart it is that of the row stored last.
    again = make_manager(hass, entry, source)
    await again.async_start()
    assert again.gap == Moment(T0 + 420 - 3600, drying)
    assert (again.wet, again.self_clean) == (None, None)


async def test_a_message_without_values_tells_that_the_vacuum_spoke(
    manager: WetDryManager, source: FakeSource
) -> None:
    assert (manager.online, manager.last_seen) == (None, None)
    source.says({})
    assert (manager.online, manager.last_seen) == (True, T0)
    assert manager.fresh is False
    assert manager.values == {}


async def test_asks_once_at_the_first_message(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    await settle(hass)
    assert source.queries == []
    source.says({209: 90})
    source.says({201: 3})
    # Nothing goes out inside the callback of the library.
    assert source.queries == []
    await settle(hass)
    assert source.queries == [FIRST]
    assert manager.queries_sent == 1
    source.says(ANSWER)
    source.says({239: 1, 242: 3})
    for _ in range(4):
        freezer.tick(11 * MINUTES)
        source.says({209: 90})
        await settle(hass)
    assert len(source.queries) == 1


async def test_a_notice_of_the_connection_does_not_ask(
    hass: HomeAssistant, manager: WetDryManager, source: FakeSource
) -> None:
    source.is_online(False)
    source.is_online(True)
    await settle(hass)
    assert source.queries == []
    assert (manager.online, manager.last_seen, manager.fresh) == (True, None, False)


async def test_nothing_is_asked_after_sleep(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.says({201: 3})
    await settle(hass)
    source.says(ANSWER)
    freezer.tick(60 * MINUTES)
    source.is_online(False)
    assert (manager.online, gap_at(manager)) == (False, T0 + 3600)
    freezer.tick(5)
    source.is_online(False)
    assert gap_at(manager) == T0 + 3600
    freezer.tick(60 * MINUTES)
    source.is_online(True)
    source.says({209: 60})
    source.says({201: 3})
    await settle(hass)
    assert len(source.queries) == 1


async def test_the_state_is_not_fresh_until_a_status_comes(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    assert manager.fresh is False
    source.says({209: 90})
    assert manager.fresh is False
    source.says({201: 2})
    assert manager.fresh is True
    source.is_online(False)
    assert manager.fresh is False
    assert (manager.phase, manager.phase_since, manager.docked_since) == (None,) * 3
    # What it was before, for "was off the dock".
    assert manager.last_phase is Phase.OFF_DOCK
    source.is_online(True)
    source.says({209: 60})
    assert manager.fresh is False
    freezer.tick(60)
    source.says({201: 2, 209: 60})
    assert manager.fresh is True
    assert manager.phase_since == T0 + 60


async def test_silence_is_no_gap(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.says({201: 3})
    await settle(hass)
    source.says(ANSWER)
    source.says({201: 1})
    freezer.tick(10 * MINUTES)
    manager.look()
    assert manager.fresh is True
    source.says({209: 50})
    await settle(hass)
    [row] = rows(manager)
    assert (row.end, row.seconds) == (None, 600)
    assert gap_at(manager) == T0
    assert len(source.queries) == 1


@pytest.mark.parametrize("seen_by", ["core", "look"])
async def test_a_lost_connection_is_a_gap_and_asks_once_more(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
    seen_by: str,
) -> None:
    entity_id = an_entity_of_core(hass)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 3})
    await settle(hass)
    source.says(ANSWER)
    source.says({201: 10, 247: 0})

    async def notice() -> None:
        if seen_by == "look":
            manager.look()
            return
        state = hass.states.get(entity_id)
        new = "drying" if state and state.state == "unavailable" else "unavailable"
        hass.states.async_set(entity_id, new)
        await hass.async_block_till_done()

    freezer.tick(60)
    source.is_connected = False
    await notice()
    assert (gap_at(manager), manager.fresh) == (T0 + 60, False)
    [row] = rows(manager)
    assert (row.end, row.end_unknown) == (T0, True)
    # One gap until the next message, whatever is seen meanwhile.
    freezer.tick(60)
    await notice()
    source.is_connected = True
    await notice()
    source.is_connected = False
    await notice()
    assert gap_at(manager) == T0 + 60
    source.is_connected = True
    source.says({201: 10})
    await settle(hass)
    assert len(source.queries) == 1
    freezer.tick(8 * MINUTES)  # 10 after the first query
    source.says({247: 40})
    await settle(hass)
    assert len(source.queries) == 2
    assert [row.start_unknown for row in rows(manager)] == [False, True]
    # The next loss is another gap.
    source.is_connected = False
    await notice()
    assert gap_at(manager) == T0 + 600


async def test_a_connection_that_flaps_does_not_ask_more_often(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    asked_at = []
    for minute in range(31):
        source.is_connected = False
        manager.look()
        source.is_connected = True
        source.says({201: 3})
        await settle(hass)
        if len(source.queries) > len(asked_at):
            asked_at.append(minute)
        freezer.tick(1 * MINUTES)
    assert asked_at == [0, 10, 20, 30]


async def test_a_loss_first_seen_at_a_message(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.says({201: 3})
    source.says({201: 10})
    await settle(hass)
    source.says(ANSWER)
    freezer.tick(10 * MINUTES)
    source.is_connected = False
    source.says({201: 10})
    old, new = rows(manager)
    assert (old.end, old.end_unknown) == (T0, True)
    assert (new.start, new.start_unknown) == (T0 + 600, True)
    assert gap_at(manager) == T0 + 600
    source.is_connected = True
    source.says({209: 90})
    await settle(hass)
    assert len(source.queries) == 2


async def test_an_entity_of_core_that_comes_later_is_followed(
    hass: HomeAssistant, manager: WetDryManager, source: FakeSource
) -> None:
    entity_id = an_entity_of_core(hass)
    source.says({201: 3})
    er.async_get(hass).async_update_entity(entity_id, new_entity_id="sensor.renamed")
    source.says({201: 3})
    source.is_connected = False
    hass.states.async_set("sensor.renamed", "unavailable")
    await hass.async_block_till_done()
    assert manager.fresh is False


async def test_only_the_entities_there_are_now_are_followed_and_once(
    hass: HomeAssistant, manager: WetDryManager, source: FakeSource
) -> None:
    first = an_entity_of_core(hass)
    source.says({201: 3})
    second = an_entity_of_core(hass, "battery")
    # Of another integration on the same device.
    registry = er.async_get(hass)
    entity = registry.async_get(first)
    assert entity is not None
    other = registry.async_get_or_create(
        "sensor", "made_up", "other", device_id=entity.device_id
    ).entity_id
    source.says({201: 3})
    with patch.object(manager, "look") as look:
        for entity_id, looks in ((first, 1), (second, 2), (other, 2)):
            hass.states.async_set(entity_id, "unavailable")
            await hass.async_block_till_done()
            assert look.call_count == looks
        await manager.async_stop()
        hass.states.async_set(first, "docked")
        await hass.async_block_till_done()
        assert look.call_count == 2


async def test_a_message_while_the_connection_is_told_lost(
    hass: HomeAssistant, manager: WetDryManager, source: FakeSource
) -> None:
    source.is_connected = False
    source.says({201: 1})
    source.says({201: 1})
    assert manager.fresh is True
    assert [row.end for row in rows(manager)] == [None]
    await settle(hass)
    assert source.queries == []


async def test_a_pushed_mode_does_not_answer_the_query(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.says({201: 3})
    await settle(hass)
    # What the vacuum sends by itself: a new mode, and its drying as it is docked.
    source.says({205: 2, 206: 3, 207: 2, 238: 1})
    source.says({225: 5, 243: 2, 201: 3})
    # And of a drying that tells no percent, the time left.
    source.says({201: 10, 237: 29})
    freezer.tick(10 * MINUTES)
    source.says({209: 90})
    await settle(hass)
    assert len(source.queries) == 2


async def test_an_echo_of_a_change_does_not_answer_the_query(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.says({201: 3})
    await settle(hass)
    # All that a request may write.
    for dp in sorted(WRITABLE):
        await manager.start_send({dp: 1})
        source.says({dp: 1})
    for asked in (2, 2):
        freezer.tick(10 * MINUTES)
        source.says({209: 90})
        await settle(hass)
        assert len(source.queries) == asked
        source.says({235: 2})


@pytest.mark.parametrize(
    ("written", "answer"), [(212, 213), (212, 235), (213, 212), (213, 235)]
)
async def test_what_a_command_did_not_write_still_answers_the_query(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
    written: int,
    answer: int,
) -> None:
    answered = "Query of wet-dry vacuum ...ABCD answered"
    source.says({201: 3})
    await settle(hass)
    await manager.start_send({WetDryDp(written): 1})
    source.says({written: 1})
    assert answered not in caplog.messages
    source.says({answer: 1})
    assert caplog.messages.count(answered) == 1
    # Due anew: nothing of ours is on its way any more.
    source.is_connected = False
    manager.look()
    source.is_connected = True
    freezer.tick(10 * MINUTES)
    source.says({201: 3})
    await settle(hass)
    assert len(source.queries) == 2
    source.says({written: 1})
    assert caplog.messages.count(answered) == 2


@pytest.mark.parametrize("written", [212, 213])
async def test_a_late_echo_does_not_answer_the_query_after_its_change(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
    written: int,
) -> None:
    source.says({201: 3})
    await settle(hass)
    source.says(ANSWER)
    freezer.tick(10 * MINUTES)
    await manager.start_send({WetDryDp(written): 0})
    manager.note_unconfirmed_change()
    source.says({201: 3})
    await settle(hass)
    assert len(source.queries) == 2
    source.says({written: 0})
    for _ in range(2):
        freezer.tick(10 * MINUTES)
        source.says({201: 3})
        await settle(hass)
        assert len(source.queries) == 3
        source.says({235: 2})


async def _answered_and_back(
    hass: HomeAssistant, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    """The query was answered ten minutes ago, then it slept and is back."""
    source.says({201: 3})
    await settle(hass)
    source.says(ANSWER)
    freezer.tick(10 * MINUTES)
    source.is_online(False)
    source.is_online(True)
    source.says({201: 3})
    await settle(hass)
    assert len(source.queries) == 1


async def test_what_was_not_told_is_asked_for_at_once_and_once(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    await _answered_and_back(hass, source, freezer)
    source.gate = asyncio.Event()
    manager.note_not_told()
    manager.note_not_told()
    # Not from inside the request.
    assert len(source.queries) == 1
    await asyncio.sleep(0)
    assert source.queries[1:] == [FIRST]
    # While it is on its way, however long that takes.
    freezer.tick(10 * MINUTES)
    manager.note_not_told()
    await asyncio.sleep(0)
    assert len(source.queries) == 2
    source.gate.set()
    await settle(hass)
    # The tries of one reason: the next one is of the query before.
    manager.note_not_told()
    await settle(hass)
    assert source.queries[1:] == [FIRST, LONG]


async def test_what_was_not_told_is_not_asked_for_out_of_reach(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    await _answered_and_back(hass, source, freezer)
    source.is_online(False)
    manager.note_not_told()
    source.is_online(True)
    source.is_connected = False
    manager.note_not_told()
    source.is_connected = True
    source.says({201: 3})
    await settle(hass)
    # Nor was it noted for later.
    assert len(source.queries) == 1


async def test_what_was_not_told_is_asked_for_after_the_last_try_of_another(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    async def tell() -> int:
        source.says({201: 3})
        await settle(hass)
        return len(source.queries)

    for asked in (1, 2, 3):
        assert await tell() == asked
        freezer.tick(9 * MINUTES)
        if asked == 3:
            manager.note_not_told()
        freezer.tick(1 * MINUTES)
    # The three of the tap, whatever is tapped before the last of them, then no more.
    for asked in (4, 5, 6, 6, 6):
        assert await tell() == asked
        if asked < 6:
            manager.note_not_told()
        freezer.tick(10 * MINUTES)
    # A tap after that is a reason of its own, and needs no message.
    manager.note_not_told()
    await settle(hass)
    assert len(source.queries) == 7


async def test_an_answer_to_the_last_try_keeps_the_promise_of_another_query(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The last try asks without the settings, so its answer lacks what a tap needs."""
    due = "Query of wet-dry vacuum ...ABCD due: a change needs what was not told"

    async def tell(values: Mapping[int, object]) -> list[list[int]]:
        source.says(values)
        await settle(hass)
        return source.queries

    for tries in ([FIRST], [FIRST, LONG], [FIRST, LONG, SHORT]):
        assert await tell({201: 3}) == tries
        freezer.tick(10 * MINUTES - 1)
        if len(tries) < 3:
            freezer.tick(1)
    manager.note_not_told()
    assert due not in caplog.messages
    # The answer comes in several messages; the time between two tries still counts.
    for values in ({212: 1, 213: 1}, {235: 2}):
        assert len(await tell(values)) == 3
        assert caplog.messages.count(due) == 1
    freezer.tick(1)
    assert (await tell({201: 3}))[3:] == [FIRST]
    # That one asked for all there is: its answer ends it.
    await tell(ANSWER)
    for _ in range(2):
        freezer.tick(10 * MINUTES)
        assert len(await tell(ANSWER)) == 4
    assert caplog.messages.count(due) == 1


async def test_an_answer_to_the_last_try_alone_asks_nothing_more(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    for _ in range(3):
        source.says({201: 3})
        await settle(hass)
        freezer.tick(10 * MINUTES)
    for _ in range(2):
        source.says(ANSWER)
        await settle(hass)
        freezer.tick(10 * MINUTES)
    assert len(source.queries) == 3


async def test_a_last_try_that_nothing_can_answer_keeps_the_promise_too(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.schema = (201, 205, 238)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.sent = False
    for _ in range(2):
        source.says({201: 3})
        await settle(hass)
        freezer.tick(10 * MINUTES)
    source.sent = True
    source.gate = asyncio.Event()
    source.says({201: 3})
    await asyncio.sleep(0)
    # On its way: once it is confirmed as sent, it is over.
    manager.note_not_told()
    source.gate.set()
    await settle(hass)
    assert source.queries[2:] == [[201, 205]]
    for _ in range(2):
        freezer.tick(10 * MINUTES)
        source.says({201: 3})
        await settle(hass)
        assert source.queries[3:] == [[201, 205, 238]]


async def test_an_echo_of_the_only_data_point_that_tells_the_answer(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    """The query goes on: it is not taken for one that nothing can answer."""
    source.schema = (201, 205, 212)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 3})
    await settle(hass)
    await manager.start_send({WetDryDp.AUTO_SELF_CLEAN_SET: 1})
    source.says({212: 1})
    for asked in (2, 3, 3):
        freezer.tick(10 * MINUTES)
        source.says({201: 3})
        await settle(hass)
        assert len(source.queries) == asked


@pytest.mark.parametrize(
    ("schema", "schedule", "settings", "rest"),
    [
        ((), [SCHEDULE], LONG, SHORT),
        # A product that does not have the schedule is not asked for it.
        ((201, 205, 235, 238), [], [201, 205, 235, 238], [201, 205, 235]),
        (
            (201, 205, 235, 238, 276, SCHEDULE),
            [SCHEDULE],
            [201, 205, 235, 238, 276],
            [201, 205, 235, 276],
        ),
    ],
)
async def test_each_try_asks_for_less(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
    schema: tuple[int, ...],
    schedule: list[int],
    settings: list[int],
    rest: list[int],
) -> None:
    """A vacuum that does not answer a longer query may answer that of before."""
    first = [*settings, *schedule]
    source.schema = schema
    manager = make_manager(hass, entry, source)
    await manager.async_start()

    async def tell() -> None:
        source.says({201: 3})
        await settle(hass)
        freezer.tick(10 * MINUTES)

    for _ in range(3):
        await tell()
    assert source.queries == [first, settings, rest]
    source.says({235: 2})
    await tell()
    assert len(source.queries) == 3
    source.is_connected = False
    manager.look()
    source.is_connected = True
    await tell()
    await tell()
    assert source.queries[3:] == [first, settings]
    lines = [line for line in caplog.messages if " of at most 3" in line]
    query = "Query of wet-dry vacuum ...ABCD:"
    assert lines[:3] == [
        f"{query} 1 of at most 3, with the settings and the schedule",
        f"{query} 2 of at most 3, with the settings",
        f"{query} 3 of at most 3, without the settings",
    ]


@pytest.mark.parametrize(
    ("model", "schema", "extra"),
    [
        # Only where the product lists it.
        ("roborock.wdv.a194", (), []),
        ("roborock.wdv.a194", (201, 205), []),
        ("roborock.wdv.a194", (201, 205, 276), [276]),
        # The type of the dock is asked unless the product is known not to have it.
        ("roborock.wdv.a109", (), [243]),
        ("roborock.wdv.a109", (201, 205), []),
        ("roborock.wdv.a109", (201, 205, 243, 276), [243, 276]),
        ("roborock.wdv.a999", (201, 205, 243, 276), None),
    ],
)
async def test_what_is_asked_only_of_some(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    model: str,
    schema: tuple[int, ...],
    extra: list[int] | None,
) -> None:
    source = FakeSource(model)
    source.schema = schema
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 3})
    await settle(hass)
    if extra is None:
        assert source.queries == []
        return
    [query] = source.queries
    assert [dp for dp in query if dp in {243, 276}] == extra


async def test_the_battery_rose_since_the_vacuum_said_no(
    manager: WetDryManager, source: FakeSource
) -> None:
    def rose() -> bool:
        return manager.dock_state().battery_rose

    source.says({201: 3, 209: 10})
    source.says({209: 20})
    assert not rose()  # nothing was said yet
    source.says({276: 0})
    source.says({209: 20})
    source.says({209: 19})
    assert not rose()
    source.says({209: 21})
    assert rose()
    source.says({209: 5})
    assert rose()
    # Said anew, with the level in the same message.
    source.says({209: 30, 276: 0})
    source.says({209: 30})
    assert not rose()
    source.says({209: 31})
    assert rose()
    # The level from before a gap says nothing of now: the first one after counts.
    source.is_online(False)
    source.says({201: 3, 276: 0})
    source.says({209: 50})
    assert not rose()
    source.says({209: 51})
    assert rose()


async def test_the_state_for_a_request_is_of_now(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    assert (manager.dock_state().phase, manager.status_age()) == (None, None)
    source.says({201: 3, 209: 90})
    assert manager.dock_state().phase is Phase.DOCKED
    assert manager.dock_state().values == {WetDryDp.STATUS: 3, WetDryDp.POWER: 90}
    freezer.tick(20)
    source.says({209: 90})
    assert manager.status_age() == 20
    source.is_online(False)
    assert manager.dock_state().phase is None
    source.is_online(True)
    assert manager.dock_state().phase is None
    source.says({201: 3})
    assert (manager.dock_state().phase, manager.reachable) == (Phase.DOCKED, True)
    source.is_connected = False
    assert (manager.dock_state().phase, manager.reachable) == (None, False)
    # Asking noted the loss: that the connection is back does not make the state sure.
    source.is_connected = True
    assert (manager.dock_state().phase, manager.reachable) == (None, True)
    source.says({201: 3})
    # A message that comes while the library says that it is not connected.
    source.is_connected = False
    source.says({201: 3})
    assert manager.phase is Phase.DOCKED
    assert manager.dock_state().phase is None
    source.is_connected = True
    await manager.async_stop()
    assert (manager.dock_state().phase, manager.reachable) == (None, False)


async def test_a_value_is_told_only_since_the_last_gap(
    manager: WetDryManager, source: FakeSource
) -> None:
    source.says({201: 3, 242: 3})
    assert manager.is_told({WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET: 3})
    assert not manager.is_told({WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET: 4})
    # All in the same second.
    source.is_online(False)
    source.says({201: 2})
    assert not manager.is_told({WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET: 3})
    source.says({242: 3})
    assert manager.is_told({WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET: 3})
    # Asleep off its dock, which is no gap, or out of reach: nobody can tell.
    source.is_online(False)
    assert not manager.is_told({WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET: 3})


async def test_the_state_for_a_request_says_what_was_told(
    manager: WetDryManager, source: FakeSource
) -> None:
    def told() -> frozenset[WetDryDp]:
        return manager.dock_state().told

    assert told() == frozenset()
    source.says({201: 3, 226: 0, 227: 1320})
    before = told()
    assert before == {WetDryDp(201), WetDryDp(226), WetDryDp(227)}
    # What a command writes is in doubt until it is told again.
    await manager.start_send({WetDryDp.SILENT_MODE: 1})
    assert told() == {WetDryDp(201), WetDryDp(227)}
    source.says({226: 1})
    assert told() == before
    source.is_online(False)
    assert told() == frozenset()
    source.is_online(True)
    source.says({201: 3})
    assert told() == {WetDryDp(201)}
    source.is_connected = False
    assert told() == frozenset()
    # What was handed out does not change behind the back of the one who judges by it.
    assert len(before) == 3


async def test_messages_are_handed_on_once_the_state_took_them(
    manager: WetDryManager, source: FakeSource, caplog: pytest.LogCaptureFixture
) -> None:
    heard: list[tuple[object, Phase | None]] = []

    def fail(_values: object) -> None:
        raise RuntimeError(SECRET)

    manager.add_message_listener(fail)
    remove = manager.add_message_listener(
        lambda values: heard.append((values, manager.phase))
    )
    source.says({201: 4, 209: 90})
    source.is_online(False)
    assert heard[0] == ({201: 4, 209: 90}, Phase.SELF_CLEANING)
    assert set(heard[1:]) == {(None, None)}
    heard.clear()
    # Also a notice that makes no gap.
    source.says({201: 2})
    source.is_online(False)
    assert [values for values, _ in heard] == [{201: 2}, None]
    heard.clear()
    source.says({201: 3})
    source.is_connected = False
    manager.look()
    assert [values for values, _ in heard] == [{201: 3}, None]
    heard.clear()
    await manager.async_stop()
    assert [values for values, _ in heard] == [None]
    await manager.async_stop()
    remove()
    remove()
    assert len(heard) == 1
    line = "A request to wet-dry vacuum ...ABCD did not take a message: RuntimeError"
    assert caplog.messages.count(line) == 1
    assert SECRET not in caplog.text


async def test_values_from_before_the_query_do_not_answer_it(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.says(ANSWER)  # the app asked
    await settle(hass)
    freezer.tick(10 * MINUTES)
    source.says({209: 90})
    await settle(hass)
    assert len(source.queries) == 2


async def test_three_tries_ten_minutes_apart(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    counts = []
    source.says({209: 90})
    await settle(hass)
    for seconds in (599, 1, 599, 1, 599, 1, 600, 600):
        freezer.tick(seconds)
        source.says({209: 90})
        await settle(hass)
        counts.append(len(source.queries))
    assert counts == [1, 2, 2, 3, 3, 3, 3, 3]
    line = "Query of wet-dry vacuum ...ABCD given up: no answer to 3"
    assert caplog.messages.count(line) == 1


async def test_a_query_not_confirmed_as_sent_is_a_try(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.sent = False
    source.says({209: 90})
    await settle(hass)
    source.says({209: 90})
    await settle(hass)
    assert len(source.queries) == 1
    assert manager.queries_sent == 0
    freezer.tick(10 * MINUTES)
    source.says({209: 90})
    await settle(hass)
    assert len(source.queries) == 2
    # The packet may have gone out all the same, so its answer is one.
    source.says({213: 1})
    freezer.tick(10 * MINUTES)
    source.says({209: 90})
    await settle(hass)
    assert len(source.queries) == 2


async def test_without_a_data_point_that_tells_the_answer_one_query_goes(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.schema = (201, 205, 209)
    source.sent = False
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    for sent in (True, False):
        source.says({201: 3})
        await settle(hass)
        source.sent = sent
        freezer.tick(10 * MINUTES)
    source.says({201: 3})
    await settle(hass)
    # The first was not confirmed; the second was, and that is all we can know.
    assert source.queries == [[201, 205]] * 2


async def test_a_loss_during_a_query_asks_again_after_it(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.schema = (201,)
    source.gate = asyncio.Event()
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 3})
    await asyncio.sleep(0)
    assert len(source.queries) == 1
    source.is_connected = False
    manager.look()
    source.is_connected = True
    freezer.tick(10 * MINUTES)
    source.says({201: 3})
    await asyncio.sleep(0)
    assert len(source.queries) == 1  # one at a time
    source.gate.set()
    await settle(hass)
    # That it went out says nothing of the one that the loss made due.
    source.says({201: 3})
    await settle(hass)
    assert len(source.queries) == 2


@pytest.mark.parametrize("model", ["roborock.wetdryvac.a999", "roborock.wdv.a112"])
async def test_a_basic_model_is_never_asked(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    caplog: pytest.LogCaptureFixture,
    model: str,
) -> None:
    source = FakeSource(model)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 1})
    await settle(hass)
    source.is_connected = False
    manager.look()
    source.is_connected = True
    source.says({201: 1})
    await settle(hass)
    assert source.queries == []
    assert len(rows(manager)) == 2
    told = [r for r in caplog.records if model in r.getMessage()]
    assert [record.levelno for record in told] == [logging.INFO]


async def test_a_stop_cancels_the_query(
    hass: HomeAssistant, manager: WetDryManager, source: FakeSource
) -> None:
    source.gate = asyncio.Event()
    source.says({201: 3})
    await asyncio.sleep(0)
    assert len(source.queries) == 1
    await manager.async_stop()
    assert source.cancelled is True


async def test_a_cancelled_stop_cancels_the_query(
    hass: HomeAssistant, manager: WetDryManager, source: FakeSource
) -> None:
    source.gate = asyncio.Event()
    source.says({201: 3})
    await asyncio.sleep(0)
    assert len(source.queries) == 1
    stops: list[asyncio.Task[None]] = []

    def stop() -> None:
        if not stops:
            stops.append(hass.async_create_task(manager.async_stop()))

    manager.add_listener(stop)
    # Cancelled where it waits for the callback of the library to end.
    source.says({209: 90})
    stops[0].cancel()
    with pytest.raises(asyncio.CancelledError):
        await stops[0]
    await asyncio.sleep(0)
    assert source.cancelled is True


async def test_settings_stay_after_a_gap(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    source.says({201: 3, 205: 5, 242: 4, 216: 7})
    freezer.tick(60)
    source.is_online(False)
    source.says({209: 60})
    for dp, value in ((205, 5), (242, 4), (216, 7), (201, 3)):
        assert manager.values[WetDryDp(dp)] == Known(value, T0)


async def test_run_values_are_cleared_with_a_new_run(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    percent, countdown = WetDryDp.DRYING_RATE, WetDryDp.DRY_COUNTDOWN
    # At rest the vacuum still tells the percent of the last drying.
    source.says({201: 3, 247: 100, 237: 5})
    assert manager.run_values == {}
    # The mode of a run may come before its status, so it is no value of a run.
    source.says({272: 22})
    source.says({201: 10, 247: 0})
    assert manager.run_values == {percent: Known(0, T0)}
    assert manager.session is not None
    assert manager.session.drying == 22
    freezer.tick(18)
    source.says({247: 1, 272: 22})
    source.says({237: 29})
    assert manager.run_values == {
        percent: Known(1, T0 + 18),
        countdown: Known(29, T0 + 18),
    }
    source.says({201: 4})
    assert manager.run_values == {}
    source.says({251: 40})
    assert manager.run_values == {WetDryDp.SELF_CLEAN_PROGRESS: Known(40, T0 + 18)}
    source.is_online(False)
    assert manager.run_values == {}
    assert manager.values[percent] == Known(1, T0 + 18)
    assert manager.values[WetDryDp.DRY_CUR_MODE] == Known(22, T0 + 18)


async def test_core_s_values_have_no_time(
    hass: HomeAssistant, entry: MockConfigEntry, source: FakeSource
) -> None:
    source.core = ({WetDryDp.POWER: 75, WetDryDp.MESH_LEFT: 143}, T0 - 30)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    assert manager.values == {
        WetDryDp.POWER: Known(75, None),
        WetDryDp.MESH_LEFT: Known(143, None),
    }
    assert (manager.last_seen, manager.online) == (T0 - 30, None)
    source.says({209: 74})
    assert manager.values[WetDryDp.POWER] == Known(74, T0)
    assert manager.values[WetDryDp.MESH_LEFT] == Known(143, None)
    assert rows(manager) == []


async def test_the_open_row_is_stored_at_most_once_a_minute(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    source.says({201: 3})
    source.says({201: 1})
    stored = []
    for _ in range(6):
        freezer.tick(25)
        source.says({209: 90})
        [row] = rows(manager)
        stored.append(row.seconds)
        assert manager.session is not None
    assert stored == [0, 0, 75, 75, 75, 150]


async def test_a_pause_and_its_end_are_stored_at_once(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    source.says({201: 3})
    source.says({201: 1})
    freezer.tick(10)
    source.says({201: 2})
    [row] = rows(manager)
    assert (row.paused, row.seconds) == (True, 10)
    assert row.pauses == ((T0 + 10, None),)
    freezer.tick(5)
    source.says({201: 1})
    [row] = rows(manager)
    assert (row.paused, row.last) == (False, T0 + 15)
    assert row.pauses == ((T0 + 10, T0 + 15),)


async def test_a_look_does_not_end_a_pause(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    """Only the vacuum tells what becomes of it, or a lost connection."""
    source.says({201: 3})
    source.says({201: 1})
    source.says({201: 2})
    told = Mock()
    manager.add_listener(told)
    freezer.tick(60 * MINUTES)
    manager.look()
    assert manager.session is not None
    told.assert_not_called()
    source.is_connected = False
    manager.look()
    assert manager.session is None
    [row] = rows(manager)
    assert (row.end, row.end_unknown, row.pauses) == (T0, False, ())
    told.assert_called_once_with()


async def test_a_restart_in_a_pause_ends_the_clean_at_its_last_exit(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    before = make_manager(hass, entry, source)
    await before.async_start()
    source.says({201: 3})
    for status in (2, 1, 2, 1, 2):
        freezer.tick(10)
        source.says({201: status})
    await before.async_stop()
    again = make_manager(hass, entry, source)
    await again.async_start()
    [row] = rows(again)
    assert (row.lifted, row.start, row.end) == (T0 + 10, T0 + 20, T0 + 50)
    assert row.pauses == ((T0 + 30, T0 + 40),)
    assert (row.paused, row.end_unknown) == (False, False)


async def _pause(source: FakeSource, freezer: FrozenDateTimeFactory) -> None:
    """Docked at T0, a clean from T0 + 10 to T0 + 70, then off the dock."""
    source.says({201: 3, 209: 90})
    freezer.tick(10)
    source.says({201: 1})
    freezer.tick(60)
    source.says({201: 2})


async def test_a_sleep_in_a_pause_keeps_the_clean(
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await _pause(source, freezer)
    before = manager.session
    freezer.tick(300)
    source.is_online(False)
    assert manager.session == before is not None
    assert (manager.fresh, manager.phase, manager.phase_since) == (False, None, None)
    assert (manager.online, manager.last_phase) == (False, Phase.OFF_DOCK)
    # The gap is still that of the start.
    assert gap_at(manager) == T0
    line = "Wet-dry vacuum ...ABCD asleep off its dock: no gap, its clean goes on"
    assert caplog.messages.count(line) == 1
    assert "Gap of wet-dry vacuum ...ABCD: it went offline" not in caplog.messages


async def test_more_notices_in_a_sleep_change_nothing(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    await _pause(source, freezer)
    await settle(hass)
    source.says(ANSWER)
    session = manager.session
    for online in (False, False, True, False, True, True):
        freezer.tick(300)
        source.is_online(online)
        manager.look()
        assert manager.session == session is not None
    assert (gap_at(manager), manager.fresh) == (T0, False)
    await settle(hass)
    assert len(source.queries) == 1


async def test_a_day_asleep_is_one_clean(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    await _pause(source, freezer)
    source.is_online(False)
    with patch.object(manager.store, "upsert", wraps=manager.store.upsert) as upsert:
        for _ in range(24):
            freezer.tick(3600)
            manager.look()
        # Asleep nothing is stored, and awake at most once a minute.
        upsert.assert_not_called()
        source.is_online(True)
        for _ in range(5):
            freezer.tick(10)
            source.says({209: 60})
        assert upsert.call_count == 1
    source.says({201: 3})
    [row] = rows(manager)
    assert (row.end, row.end_unknown, row.pauses) == (T0 + 70, False, ())
    assert row.over == T0 + 70 + 24 * 3600 + 50


@pytest.mark.parametrize("status", [1, 4, 10])
async def test_offline_at_work_is_a_gap(
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
    status: int,
) -> None:
    source.says({201: 3})
    source.says({201: status})
    freezer.tick(60)
    source.is_online(False)
    assert (manager.session, gap_at(manager)) == (None, T0 + 60)
    [row] = rows(manager)
    assert row.end_unknown


async def test_a_lost_cloud_in_a_sleep_ends_the_clean(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    await _pause(source, freezer)
    source.is_online(False)
    freezer.tick(60)
    source.is_connected = False
    manager.look()
    assert (manager.session, gap_at(manager)) == (None, T0 + 130)
    [row] = rows(manager)
    assert (row.end, row.end_unknown, row.over) == (T0 + 70, False, None)


async def test_a_reload_in_a_sleep_ends_the_clean(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    before = make_manager(hass, entry, source)
    await before.async_start()
    await _pause(source, freezer)
    source.is_online(False)
    await before.async_stop()
    again = make_manager(hass, entry, source)
    await again.async_start()
    assert (again.session, gap_at(again)) == (None, T0 + 70)
    [row] = rows(again)
    assert (row.end, row.end_unknown, row.pauses) == (T0 + 70, False, ())


async def test_a_sleep_of_a_lifted_vacuum_is_no_gap(
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    source.says({201: 3})
    source.says({201: 2})
    freezer.tick(300)
    source.is_online(False)
    assert gap_at(manager) == T0
    assert "Wet-dry vacuum ...ABCD asleep off its dock: no gap" in caplog.messages
    freezer.tick(300)
    source.says({201: 1})
    assert manager.session is not None
    assert manager.session.lifted == T0


async def test_the_rows_are_written_after_the_delay(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.says({201: 1})
    freezer.tick(timedelta(seconds=9))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert KEY not in hass_storage
    freezer.tick(timedelta(seconds=2))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert len(hass_storage[KEY]["data"]["rows"]) == 1
    assert DUID not in json.dumps(hass_storage[KEY])


OPEN = Session(SessionKind.DRYING, start=T0 - 600, end=None, seconds=500, last=T0 - 100)


async def test_a_restart_ends_the_open_row_unknown(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    entry: MockConfigEntry,
    source: FakeSource,
) -> None:
    seed(hass_storage, OPEN)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    [row] = rows(manager)
    assert (row.end, row.end_unknown) == (T0 - 100, True)
    assert (manager.last_seen, gap_at(manager)) == (T0 - 100, T0)
    source.says({201: 10})
    assert [row.start_unknown for row in rows(manager)] == [False, True]


async def test_last_seen_is_that_of_the_row_that_ended_last(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    entry: MockConfigEntry,
    source: FakeSource,
) -> None:
    # The clock was set back between the two.
    late = Session(SessionKind.CLEAN, T0 - 900, T0 - 100, 800, last=T0 - 100)
    early = Session(SessionKind.CLEAN, T0 - 800, T0 - 700, 100, last=T0 - 700)
    seed(hass_storage, late, early)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    assert manager.last_seen == T0 - 100


async def test_no_start_repeats_after_a_restart_with_the_clock_set_back(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    entry: MockConfigEntry,
    source: FakeSource,
) -> None:
    old = [
        Session(kind, start=T0 + more, end=T0 + 50, seconds=40, last=T0 + 50)
        for kind in SessionKind
        for more in (0, 1)
    ]
    seed(hass_storage, *old)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    for status in (1, 4, 10, 3):
        source.says({201: status})
    assert manager.store.count == 9
    assert all(row in rows(manager) for row in old)


async def test_the_file_is_read_once(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
) -> None:
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 1})
    # A second start would empty the file of the rows that wait for their save.
    await manager.async_start()
    assert len(rows(manager)) == 1
    assert manager.fresh is True


async def test_a_failing_store_or_listener_does_not_raise(
    manager: WetDryManager,
    source: FakeSource,
    caplog: pytest.LogCaptureFixture,
) -> None:
    told = Mock()
    manager.add_listener(Mock(side_effect=ValueError(SECRET)))
    manager.add_listener(told)
    with patch.object(manager.store, "upsert", side_effect=KeyError(SECRET)):
        source.says({201: 1})
        source.says({201: 3})
        source.says({201: 1})
        source.is_online(False)
        source.is_connected = False
        manager.look()
    assert told.call_count == 5
    for line in (
        "Sessions of wet-dry vacuum ...ABCD not stored: KeyError",
        "A listener of wet-dry vacuum ...ABCD failed: ValueError",
    ):
        assert caplog.messages.count(line) == 1
    assert SECRET not in caplog.text


async def test_a_listener_can_be_removed(
    manager: WetDryManager, source: FakeSource
) -> None:
    told = Mock()
    remove = manager.add_listener(told)
    source.says({201: 3})
    remove()
    remove()
    source.says({201: 3})
    told.assert_called_once_with()


async def test_a_listener_can_remove_itself_as_it_is_told(
    manager: WetDryManager, source: FakeSource
) -> None:
    removes: list[Callable[[], None]] = []

    def remove_itself() -> None:
        removes[0]()

    once = Mock(side_effect=remove_itself)
    removes.append(manager.add_listener(once))
    told = Mock()
    manager.add_listener(told)
    source.says({201: 3})
    source.says({201: 3})
    assert (once.call_count, told.call_count) == (1, 2)


async def test_a_listener_can_stop_the_manager(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    manager: WetDryManager,
    source: FakeSource,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The task starts at once, inside the callback of the library."""
    tasks: list[asyncio.Task[None]] = []

    def stop() -> None:
        if not manager.stopped:
            tasks.append(hass.async_create_task(manager.async_stop()))

    manager.add_listener(stop)
    source.says({201: 1})
    # The library would skip its next listener of this message.
    source.unsubscribe.assert_not_called()
    # Nothing is taken in until it is unsubscribed.
    source.says({201: 3})
    source.is_online(False)
    assert manager.phase is Phase.CLEANING
    await tasks[0]
    await settle(hass)
    source.unsubscribe.assert_called_once_with()
    assert source.queries == []
    assert "Query of wet-dry vacuum ...ABCD: 1 of at most 3" not in caplog.text
    assert len(hass_storage[KEY]["data"]["rows"]) == 1


async def test_a_listener_can_stop_the_manager_at_a_notice(
    hass: HomeAssistant, manager: WetDryManager, source: FakeSource
) -> None:
    def stop() -> None:
        if not manager.stopped:
            hass.async_create_task(manager.async_stop())

    manager.add_listener(stop)
    source.is_online(False)
    source.unsubscribe.assert_not_called()
    await settle(hass)
    source.unsubscribe.assert_called_once_with()


async def test_a_stop_after_a_nested_notice_waits_for_the_callback(
    hass: HomeAssistant, manager: WetDryManager, source: FakeSource
) -> None:
    """A listener looks, which tells the listeners again, from inside the callback."""
    looked: list[bool] = []

    def look() -> None:
        if not looked:
            looked.append(True)
            source.is_connected = False
            manager.look()

    def stop() -> None:
        if looked and not manager.stopped:
            hass.async_create_task(manager.async_stop())

    manager.add_listener(look)
    manager.add_listener(stop)
    source.says({201: 1})
    assert manager.stopped
    source.unsubscribe.assert_not_called()
    await settle(hass)
    source.unsubscribe.assert_called_once_with()


async def test_a_cancelled_stop_loses_nothing(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    entity_id = an_entity_of_core(hass)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 1})
    freezer.tick(30)
    stops: list[asyncio.Task[None]] = []
    stopped: list[bool] = []

    def stop() -> None:
        stopped.append(manager.stopped)
        if not stops:
            stops.append(hass.async_create_task(manager.async_stop()))

    manager.add_listener(stop)
    # Cancelled where it waits for the callback of the library to end.
    source.says({209: 90})
    source.unsubscribe.assert_not_called()
    stops[0].cancel()
    with pytest.raises(asyncio.CancelledError):
        await stops[0]
    source.unsubscribe.assert_called_once_with()
    assert stopped == [False, True]
    [row] = rows(manager)
    assert row.seconds == 30
    with patch.object(manager, "look") as look:
        hass.states.async_set(entity_id, "unavailable")
        await hass.async_block_till_done()
        look.assert_not_called()
    await manager.async_stop()
    [line] = hass_storage[KEY]["data"]["rows"]
    assert json.loads(line)[3] == 30


async def test_two_stops_at_once_lose_nothing(
    hass_storage: dict[str, Any],
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.gate = asyncio.Event()  # a query to wait for
    source.says({201: 1})
    freezer.tick(30)
    source.says({209: 90})
    await asyncio.sleep(0)
    first = asyncio.create_task(manager.async_stop())
    await asyncio.sleep(0)
    # In the store before the first of them waits.
    [row] = rows(manager)
    assert row.seconds == 30
    await manager.async_stop()
    [line] = hass_storage[KEY]["data"]["rows"]
    assert json.loads(line)[3] == 30
    await first
    source.unsubscribe.assert_called_once_with()


async def test_stop_unsubscribes_and_flushes(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    entity_id = an_entity_of_core(hass)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 3})
    source.says({201: 1})
    freezer.tick(30)
    source.says({209: 90})
    seen: list[tuple[bool, bool]] = []
    manager.add_listener(lambda: seen.append((manager.stopped, KEY in hass_storage)))
    assert manager.stopped is False
    await manager.async_stop()
    source.unsubscribe.assert_called_once_with()
    assert seen == [(True, True)]
    # As it is: still open, with what the last message told.
    [line] = hass_storage[KEY]["data"]["rows"]
    assert json.loads(line)[:5] == ["clean", T0, None, 30, T0 + 30]
    await manager.async_stop()
    source.unsubscribe.assert_called_once_with()
    assert len(seen) == 1
    # Nothing is taken in any more, also not a loss that core sees.
    source.says({201: 3})
    source.is_online(False)
    source.is_connected = False
    manager.look()
    hass.states.async_set(entity_id, "unavailable")
    await hass.async_block_till_done()
    assert (gap_at(manager), manager.online) == (T0, True)
    assert manager.store.open() is not None


async def test_a_stop_during_the_start(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    entry: MockConfigEntry,
    source: FakeSource,
) -> None:
    # In the subscription: what it gives back is called at once.
    manager = make_manager(hass, entry, source)
    with patch.object(manager.store, "async_load", return_value=None):
        start = asyncio.create_task(manager.async_start())
        await asyncio.sleep(0)
        await manager.async_stop()
        await start
    source.unsubscribe.assert_called_once_with()
    # In the load of the file: the vacuum is not listened to at all.
    seed(hass_storage, OPEN)
    other = FakeSource()
    manager = make_manager(hass, entry, other)
    load = manager.store.async_load

    async def load_while_stopping() -> None:
        await load()
        await manager.async_stop()

    with patch.object(manager.store, "async_load", load_while_stopping):
        await manager.async_start()
    assert other.on_values is None
    assert rows(manager) == [OPEN]


@pytest.mark.parametrize("error", [RoborockException, RuntimeError])
async def test_a_vacuum_that_cannot_be_heard_leaves_a_manager(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    entry: MockConfigEntry,
    caplog: pytest.LogCaptureFixture,
    error: type[Exception],
) -> None:
    seed(hass_storage, OPEN)
    source = FakeSource()
    source.listen_error = error(SECRET)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    manager.look()
    [row] = rows(manager)
    assert row.end_unknown is True
    assert (manager.fresh, manager.stopped, manager.listening) == (False,) * 3
    told = [r for r in caplog.records if "cannot be heard" in r.getMessage()]
    assert [(r.levelno, r.getMessage()) for r in told] == [
        (
            logging.WARNING,
            f"Wet-dry vacuum ...ABCD cannot be heard: {error.__name__}. Its sessions "
            "are not recorded until the integration is reloaded",
        )
    ]
    assert SECRET not in caplog.text
    await manager.async_stop()


async def test_an_unreadable_file_stays_and_the_state_is_followed(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    entry: MockConfigEntry,
    source: FakeSource,
) -> None:
    file = {"version": 1, "key": KEY, "data": {"rows": ["made up"]}}
    hass_storage[KEY] = dict(file)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 1})
    assert manager.phase is Phase.CLEANING
    await manager.async_stop()
    assert hass_storage[KEY]["data"] == file["data"]


async def test_the_manager_makes_its_own_source(
    hass: HomeAssistant, entry: MockConfigEntry
) -> None:
    coordinator = SimpleNamespace(
        duid=DUID,
        api=SimpleNamespace(),
        device=SimpleNamespace(product=SimpleNamespace(model=MODEL)),
    )
    manager = WetDryManager(hass, entry, coordinator)
    assert isinstance(manager._source, WetDrySource)
    assert (manager.duid, manager.model, manager.entry) == (DUID, MODEL, entry)
    assert manager.features == features_of(MODEL)


async def test_the_log_tells_the_changes_and_no_values(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 3, 209: 87654})
    await settle(hass)
    source.says(ANSWER)
    source.says({239: 1})
    for _ in range(2):
        source.says({201: 99})
        source.says({201: 98})
        source.says({201: 3, 205: SECRET})
    source.says({201: 1})
    source.says({201: 1})
    for _ in range(2):
        source.says({201: 2})
        source.says({201: 2})
        source.says({201: 1})
    source.is_online(False)
    source.is_online(False)
    source.is_connected = False
    manager.look()
    manager.look()
    for line, count in {
        "Gap of wet-dry vacuum ...ABCD: a start": 1,
        "Gap of wet-dry vacuum ...ABCD: it went offline": 1,
        "Gap of wet-dry vacuum ...ABCD: no connection to the cloud": 1,
        "Query of wet-dry vacuum ...ABCD due: a start": 1,
        "Query of wet-dry vacuum ...ABCD due: no connection to the cloud": 1,
        "Query of wet-dry vacuum ...ABCD: 1 of at most 3, with the settings "
        "and the schedule": 1,
        "Query of wet-dry vacuum ...ABCD answered": 1,
        "Unknown state of wet-dry vacuum ...ABCD: code 99": 1,
        "Unknown state of wet-dry vacuum ...ABCD: code 98": 1,
        "Wet-dry vacuum ...ABCD: docked": 3,
        "Wet-dry vacuum ...ABCD: unknown": 2,
        "Wet-dry vacuum ...ABCD: cleaning": 3,
        "Session of wet-dry vacuum ...ABCD: clean began": 1,
        "Session of wet-dry vacuum ...ABCD: clean paused": 2,
        "Session of wet-dry vacuum ...ABCD: clean went on": 2,
        "Session of wet-dry vacuum ...ABCD: clean ended, end unknown": 1,
    }.items():
        assert caplog.messages.count(line) == count, line
    for hidden in (DUID, SECRET, "87654"):
        assert hidden not in caplog.text


async def test_a_gap_is_kept_on_the_session_after_it(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    manager = make_manager(hass, entry, source)
    await manager.async_start()

    def cleans(status: int = 3) -> None:
        for told in (3, 1, status):
            freezer.tick(60)
            source.says({201: told})

    cleans()
    cleans(2)
    # Asleep off its dock, which is no gap.
    source.is_online(False)
    cleans()
    assert [row.gap_before for row in rows(manager)] == [True, False, False]
    # Offline on its dock.
    source.is_online(False)
    cleans()
    cleans()
    assert [row.gap_before for row in rows(manager)][3:] == [True, False]
    await manager.async_stop()
    again = make_manager(hass, entry, source)
    await again.async_start()
    cleans()
    assert [row.gap_before for row in rows(again)][4:] == [False, True]


@pytest.mark.parametrize(
    ("model", "stopped"),
    [
        ("roborock.wetdryvac.a194", True),
        # Without the setting, though it answers when asked for it.
        ("roborock.wetdryvac.a150", False),
        ("roborock.wetdryvac.a999", False),
    ],
)
async def test_a_self_clean_is_told_as_stopped_only_where_a_drying_was_to_follow(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    freezer: FrozenDateTimeFactory,
    model: str,
    stopped: bool,
) -> None:
    source = FakeSource(model)
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    for values in ({201: 3, 213: 1}, {201: 4}, {201: 3}):
        freezer.tick(60)
        source.says(values)
    (row,) = rows(manager)
    assert (row.kind, row.stopped) == (SessionKind.SELF_CLEAN, stopped)


async def test_the_wait_for_a_self_clean_ends_as_the_vacuum_leaves_its_dock(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    """Only once "no self-clean" was said, and by its place after that clean."""

    def says(seconds: int, status: int) -> None:
        freezer.tick(seconds)
        source.says({201: status})

    for seconds, status in ((0, 3), (60, 1), (60, 3)):
        says(seconds, status)
    clean = f"{T0 + 60}-clean"
    assert manager.missing_self_clean() == SelfCleanLine("none", T0 + 120 + 180)
    # Lifted a second too early.
    says(179, 2)
    assert manager.waited is None
    assert manager.missing_self_clean() is None
    says(1, 3)
    says(180, 3)
    assert manager.waited is None
    # Straight into the next clean: it is no moment of that one.
    says(0, 1)
    assert manager.waited == Moment(T0 + 480, clean)
    assert manager.session is not None
    assert manager.session.key == f"{T0 + 480}-clean"


async def test_the_wait_for_a_self_clean_ends_also_with_the_clock_of_the_dock(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    for seconds, status in ((0, 3), (60, 1), (60, 3), (180, 12)):
        freezer.tick(seconds)
        source.says({201: status})
    # Scheduled is no longer docked at rest.
    assert manager.waited == Moment(T0 + 300, f"{T0 + 60}-clean")


async def test_the_state_asleep_off_the_dock_is_known(
    manager: WetDryManager, source: FakeSource
) -> None:
    assert manager.held_phase is None
    source.says({201: 3})
    source.says({201: 2})
    source.is_online(False)
    assert (manager.phase, manager.held_phase) == (None, Phase.OFF_DOCK)
    source.is_connected = False
    manager.look()
    assert manager.held_phase is None
    source.is_connected = True
    source.says({201: 3})
    assert manager.held_phase is Phase.DOCKED
    source.is_online(False)
    assert manager.held_phase is None


async def test_the_sessions_are_told_with_the_open_one_as_it_is_now(
    manager: WetDryManager, source: FakeSource, freezer: FrozenDateTimeFactory
) -> None:
    for seconds, status in ((0, 3), (60, 1), (60, 3), (60, 1)):
        freezer.tick(seconds)
        source.says({201: status})
    freezer.tick(30)
    source.says({209: 50})
    [clean, open_] = manager.sessions()
    assert clean == rows(manager)[0]
    assert open_ == manager.session
    assert (open_.seconds, open_.battery_end) == (30, 50)
    # Not stored yet.
    assert rows(manager)[1].seconds == 0


async def test_the_log_tells_a_stopped_self_clean(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    source: FakeSource,
    caplog: pytest.LogCaptureFixture,
) -> None:
    manager = make_manager(hass, entry, source)
    await manager.async_start()
    source.says({201: 3, 213: 1})
    source.says({201: 4})
    source.says({201: 3})
    line = "Session of wet-dry vacuum ...ABCD: self_clean ended, stopped"
    assert caplog.messages.count(line) == 1


DAILY = [{"id": 1, "on": True, "cron": "7 14 * * 0,1,2,3,4,5,6", "dpAction": {}}]
AT_TWO = WetDrySchedule(on=True, time=time(14, 7), days=(0, 1, 2, 3, 4, 5, 6))


async def test_the_schedule_is_kept_until_it_may_have_changed_unheard(
    manager: WetDryManager,
    source: FakeSource,
    caplog: pytest.LogCaptureFixture,
) -> None:
    seen: list[WetDrySchedule | None] = []
    manager.add_listener(lambda: seen.append(manager.schedule))
    assert manager.schedule is None
    source.says({201: 3})
    source.says({SCHEDULE: DAILY})
    assert seen == [None, AT_TWO]
    # It is no value of the state, nor one that was told for a request.
    assert set(manager.values) == {WetDryDp.STATUS}
    assert manager.known_dock_state().told == {WetDryDp.STATUS}
    # A vacuum that is offline cannot be changed in the app.
    source.is_online(False)
    source.is_online(True)
    source.says({201: 3})
    assert manager.schedule == AT_TWO
    # One that we do not understand is not the one before.
    source.says({SCHEDULE: [*DAILY, *DAILY]})
    assert manager.schedule is None
    source.says({SCHEDULE: DAILY})
    source.is_connected = False
    seen.clear()
    manager.look()
    assert (manager.schedule, seen) == (None, [None])
    source.is_connected = True
    source.says({SCHEDULE: ""})
    source.says({SCHEDULE: []})
    assert manager.schedule == WetDrySchedule(on=False)
    line = "Schedule of wet-dry vacuum ...ABCD: "
    told = [text.removeprefix(line) for text in caplog.messages if line in text]
    assert told == ["on", "not understood", "on", "not known", "off"]
    for hidden in ("14:07", "7 14", "14, 7", "dpAction", "0, 1, 2", "0,1,2"):
        assert hidden not in caplog.text


async def test_the_schedule_alone_does_not_answer_the_query(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.says({201: 3})
    await settle(hass)
    source.says({SCHEDULE: ""})
    freezer.tick(10 * MINUTES)
    source.says({201: 3})
    await settle(hass)
    assert source.queries == [FIRST, LONG]


async def test_a_schedule_that_is_not_known_asks_nothing(
    hass: HomeAssistant,
    manager: WetDryManager,
    source: FakeSource,
    freezer: FrozenDateTimeFactory,
) -> None:
    source.says({201: 3})
    await settle(hass)
    source.says(ANSWER)
    freezer.tick(10 * MINUTES)
    source.says({SCHEDULE: "made up"})
    source.is_online(False)
    source.is_online(True)
    source.says({201: 3})
    manager.look()
    await settle(hass)
    assert manager.schedule is None
    assert len(source.queries) == 1
