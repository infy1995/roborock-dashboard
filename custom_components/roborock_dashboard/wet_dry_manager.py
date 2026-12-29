"""One wet-dry vacuum: its state as it tells it, and the record of its sessions.

It listens, and asks once after a start and once after a lost connection to the
cloud, as only then may something have been missed that the vacuum does not tell again
by itself. There is no timer: a lost connection is seen at a message, at a changed state
of core's entities of the vacuum and when a card asks (``look``). A vacuum that goes
offline off its dock is asleep, which is no gap (``SessionTracker.sleep``).
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Any, Final

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import (
    Event,
    EventStateChangedData,
    HomeAssistant,
    callback,
)
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util.hass_dict import HassKey

from .const import (
    DOMAIN,
    ROBOROCK_DOMAIN,
    WET_DRY_OPEN_SAVE_SECONDS,
    WET_DRY_QUERY_SECONDS,
    WET_DRY_QUERY_TRIES,
)
from .entity import async_get_core_device
from .parsing.wet_dry import Phase, WetDryDp, clean_values
from .parsing.wet_dry_models import WetDryFeatures, features_of
from .parsing.wet_dry_sessions import Session, SessionTracker
from .parsing.wet_dry_view import Moment
from .photo_store import vacuum_hash
from .photos import unix_now
from .source import WetDrySource
from .util import short_id
from .wet_dry_store import WetDrySessionStore

_LOGGER = logging.getLogger(__name__)

# The managers of each entry of this integration, by its id. Its ``runtime_data`` is the
# list of the robots only.
WET_DRY_MANAGERS: HassKey[dict[str, list[WetDryManager]]] = HassKey(
    f"{DOMAIN}_wet_dry_managers"
)

# What tells that the query was answered: the vacuum does not send these by itself.
# Not the drying mode (225), which it sends as it is put on its dock, nor the time left
# of a drying (237), which a model that tells no percent may send while it dries.
_ANSWERS: Final = frozenset(
    {
        WetDryDp.AUTO_SELF_CLEAN_SET,
        WetDryDp.AUTO_DRY,
        WetDryDp.AUTO_SELF_CLEAN_SET_MODE,
        WetDryDp.FEATURE_INFO,
        WetDryDp.AUTO_SMART_SELF_CLEAN_SET,
        WetDryDp.SELF_CLEAN_WATER_TEMP_LEVEL_SET,
    }
)
# What counts only in the run it came in. The temperature (271) and the drying mode
# (272) of a run are those of ``session``: they also come just before its status.
_OF_A_RUN: Final = frozenset(
    {WetDryDp.DRY_COUNTDOWN, WetDryDp.DRYING_RATE, WetDryDp.SELF_CLEAN_PROGRESS}
)
# The phases after which the brush is wet again.
_WET: Final = frozenset(
    {
        Phase.CLEANING,
        Phase.SELF_CLEANING,
        Phase.SELF_CLEAN_PAUSED,
        Phase.HANDHELD,
        Phase.COMBO,
    }
)
# Those of a self-clean.
_SELF_CLEAN: Final = frozenset({Phase.SELF_CLEANING, Phase.SELF_CLEAN_PAUSED})


@dataclass(frozen=True)
class Known:
    """A value of the vacuum and when it was received."""

    value: int
    # UTC seconds; ``None`` when only core had it, as nobody knows how old it is.
    at: int | None


@dataclass
class _Ask:
    """The query that is due, until it is answered or given up."""

    tries: int = 0


class WetDryManager:
    """Follows one wet-dry vacuum of core and stores its sessions.

    Nothing here raises into core or the library.
    """

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        coordinator: Any,
        *,
        source: WetDrySource | None = None,
    ) -> None:
        """``coordinator``: core's one of the vacuum."""
        self.hass = hass
        self.entry = entry
        self._source = source or WetDrySource(coordinator)
        self.duid = self._source.duid
        self.model = self._source.model
        self._short = short_id(self.duid)
        self.features: WetDryFeatures = features_of(self.model)
        self.store = WetDrySessionStore(hass, vacuum_hash(self.duid))
        # Whether the vacuum is connected; ``None`` until a message of this run.
        self.online: bool | None = None
        # When the vacuum last spoke, also before this run.
        self.last_seen: int | None = None
        # The last gap.
        self.gap: Moment | None = None
        # The last value of each data point, kept through a gap.
        self.values: Mapping[WetDryDp, Known] = {}
        # Those of ``_OF_A_RUN`` that came in the open session.
        self.run_values: Mapping[WetDryDp, Known] = {}
        # The last phase that was told, kept through a gap, and since when; the time
        # is that of this side of a gap.
        self.last_phase: Phase | None = None
        self.phase_since: int | None = None
        # When the last phase began that made the brush wet, and the last one of a
        # self-clean, also of one seen only as it was paused, which makes no session.
        self.wet: Moment | None = None
        self.self_clean: Moment | None = None
        self.stopped = False
        # The queries that were confirmed as sent, since the start.
        self.queries_sent = 0

        self._started = False
        self._tracker = SessionTracker()
        # The key of the session recorded last, also of one from before this run.
        self._recorded: str | None = None
        # The open session as it was last stored, and when (``time.monotonic()``).
        self._stored: Session | None = None
        self._stored_tick = 0.0
        # Not connected since the last message that came while connected.
        self._lost = False
        # What the vacuum is asked for, and what of it tells that it answered.
        self._query: list[int] = []
        self._answers: frozenset[int] = frozenset()
        self._ask: _Ask | None = None
        self._ask_task: asyncio.Task[None] | None = None
        # When the last try of any query began (``time.monotonic()``): a new loss of the
        # connection makes another one due, but none goes sooner for it.
        self._asked: float | None = None
        self._unlisten: Callable[[], None] | None = None
        self._entity_ids: frozenset[str] = frozenset()
        self._untrack: Callable[[], None] | None = None
        self._listeners: list[Callable[[], None]] = []
        # Whether the listeners are told from inside a callback of the library.
        self._in_callback = False
        # The lines that are logged once.
        self._told: set[tuple[str, tuple[object, ...]]] = set()

    @property
    def phase(self) -> Phase | None:
        """What the vacuum does; ``None`` until it tells, also after a gap."""
        return self._tracker.phase

    @property
    def fresh(self) -> bool:
        """Whether a status came since the last gap."""
        return self.phase is not None

    @property
    def docked_since(self) -> int | None:
        """Since when the vacuum is on its dock and at rest, without a gap."""
        return self.phase_since if self.phase is Phase.DOCKED else None

    @property
    def session(self) -> Session | None:
        """The session that goes on, with what the last message told."""
        return self._tracker.open

    @property
    def listening(self) -> bool:
        """Whether it gets the messages of the vacuum."""
        return self._unlisten is not None

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Call ``listener`` at each change; returns how to remove it again."""
        self._listeners.append(listener)

        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    async def async_start(self) -> None:
        """Read the sessions, end the open one, and listen to the vacuum.

        When it cannot listen, the manager stays: what is stored can still be shown.
        """
        if self._started or self.stopped:
            return
        self._started = True
        # Only here: a load would drop the rows that wait for their save.
        await self.store.async_load()
        if self.stopped:
            return
        if self.features.basic:
            _LOGGER.info(
                "Wet-dry vacuum %s is of a model without known modes: %s",
                self._short,
                self.model,
            )
        rows = self.store.rows()
        self._tracker = SessionTracker(
            open_=self.store.open(),
            starts=[(row.kind, row.start) for row in rows],
        )
        self._recorded = rows[-1].key if rows else None
        held, spoke = self._source.snapshot()
        self.values = {dp: Known(value, None) for dp, value in held.items()}
        self.last_seen = (
            spoke
            if spoke is not None
            else max((row.last for row in rows), default=None)
        )
        self._query = self._source.supported(self.features.query)
        self._answers = _ANSWERS.intersection(self._query)
        self._gap("a start", int(unix_now()), time.monotonic())
        self._make_due("a start")
        self._follow_core()
        # A card may have come while the file was read.
        self._notify()
        try:
            unlisten = await self._source.async_listen(self._on_values, self._on_online)
        except Exception as err:  # the setup goes on; the text may hold what came
            if self.stopped:
                # As when core unloads: it closed the connection under us.
                _LOGGER.debug(
                    "Wet-dry vacuum %s not heard: %s, as it was stopped meanwhile",
                    self._short,
                    type(err).__name__,
                )
                return
            _LOGGER.warning(
                "Wet-dry vacuum %s cannot be heard: %s. Its sessions are not recorded "
                "until the integration is reloaded",
                self._short,
                type(err).__name__,
            )
            return
        if self.stopped:
            unlisten()
            return
        self._unlisten = unlisten

    async def async_stop(self) -> None:
        """Stop, and write the open session as it is.

        May be called more than once, also at the same time, and by a listener.
        """
        # From here on no message is taken in, also before the library lets go of us.
        first, self.stopped = not self.stopped, True
        # Before anything that waits: another stop, or the save that waits for its
        # delay, writes it when this one is cancelled.
        if first and self.session is not None:
            self._upsert([self.session])
        try:
            try:
                # The library would skip its next listener if ours went during its
                # callback. Otherwise at once, before core closes its own.
                if self._in_callback:
                    await asyncio.sleep(0)
            finally:
                self._let_go()
            if self._ask_task is not None:
                await asyncio.gather(self._ask_task, return_exceptions=True)
            await self.store.async_flush()
        finally:
            if first:
                self._notify()

    def _let_go(self) -> None:
        """Hear neither the vacuum nor core's entities any more, and ask nothing."""
        if self._ask_task is not None:
            self._ask_task.cancel()
        unlisten, self._unlisten = self._unlisten, None
        if unlisten is not None:
            unlisten()
        untrack, self._untrack = self._untrack, None
        if untrack is not None:
            untrack()

    @callback
    def look(self) -> None:
        """See whether the connection was lost; asks nothing."""
        if self.stopped or not self._started:
            return
        if self._see_connection(int(unix_now()), time.monotonic()):
            self._notify()

    @callback
    def _on_core_state(self, _event: Event[EventStateChangedData]) -> None:
        self.look()

    @callback
    def _on_values(self, raw: Mapping[int, object]) -> None:
        """Take a message; one without values still tells that the vacuum spoke."""
        if self.stopped:
            return
        now, tick = int(unix_now()), time.monotonic()
        self._see_connection(now, tick)
        # The library hands out messages only while it is connected, so one that comes
        # tells that it is again. Should it still say that it is not, the loss stays
        # noted: else each message would be a gap of its own.
        if self._source.is_connected:
            self._lost = False
        self.online = True
        self.last_seen = now

        values = clean_values(raw)
        came = {dp: Known(value, now) for dp, value in values.items()}
        self.values = {**self.values, **came}
        before = self._tracker.open
        rows = self._tracker.message(values, now, tick)
        if self._tracker.open is not None:
            self._recorded = self._tracker.open.key
        self._note_phase(values, now)
        self._note_run(before, came)
        self._store(rows, tick)
        self._notify(in_callback=True)
        if self.stopped:  # by a listener
            return

        self._follow_core()
        self._ask_if_due(values, tick)

    @callback
    def _on_online(self, online: bool) -> None:
        """Take a notice of the vacuum's own connection."""
        if self.stopped:
            return
        now, tick = int(unix_now()), time.monotonic()
        changed = self._see_connection(now, tick) or online is not self.online
        if not online and self.online is not False:
            # No reason for a query: core's next poll brings the status.
            self._go_offline(now, tick)
        self.online = online
        if changed:
            self._notify(in_callback=True)

    def _see_connection(self, now: int, tick: float) -> bool:
        """Note a lost connection to the cloud, once until the next message."""
        if self._lost or self._source.is_connected:
            return False
        self._lost = True
        why = "no connection to the cloud"
        self._gap(why, now, tick)
        self._make_due(why)
        return True

    def _go_offline(self, now: int, tick: float) -> None:
        """Off its dock the vacuum only fell asleep; anywhere else that is a gap."""
        if not self._tracker.sleep():
            self._gap("it went offline", now, tick)
            return
        self.phase_since = None
        _LOGGER.debug(
            "Wet-dry vacuum %s asleep off its dock: no gap%s",
            self._short,
            "" if self.session is None else ", its clean goes on",
        )

    def _gap(self, why: str, now: int, tick: float) -> None:
        """Messages may have been missed from here on."""
        _LOGGER.debug("Gap of wet-dry vacuum %s: %s", self._short, why)
        self.gap = self._moment(now)
        self.phase_since = None
        self.run_values = {}
        self._store(self._tracker.gap(), tick)

    def _note_phase(self, values: Mapping[WetDryDp, int], now: int) -> None:
        phase = self.phase
        code = values.get(WetDryDp.STATUS)
        if phase is Phase.UNKNOWN and code is not None:
            self._log_once(
                "Unknown state of wet-dry vacuum %s: code %s", self._short, code
            )
        if phase is None or (self.phase_since is not None and phase is self.last_phase):
            return
        _LOGGER.debug("Wet-dry vacuum %s: %s", self._short, phase)
        self.last_phase, self.phase_since = phase, now
        if phase in _WET:
            self.wet = self._moment(now)
        if phase in _SELF_CLEAN:
            self.self_clean = self._moment(now)

    def _moment(self, now: int) -> Moment:
        """This moment, by its place after the session recorded last."""
        return Moment(now, self._recorded)

    def _note_run(self, before: Session | None, came: Mapping[WetDryDp, Known]) -> None:
        """Keep what the open session told of itself; nothing without one."""
        session = self.session
        if session is None:
            self.run_values = {}
            return
        same = before is not None and before.key == session.key
        self.run_values = {
            **(self.run_values if same else {}),
            **{dp: known for dp, known in came.items() if dp in _OF_A_RUN},
        }

    def _store(self, rows: Iterable[Session], tick: float) -> None:
        """Store the rows that began or ended, and the open one when it is time.

        At once when it pauses or goes on, as a start after a crash ends it by that;
        its other changes at most every ``WET_DRY_OPEN_SAVE_SECONDS``.
        """
        rows = list(rows)
        for row in rows:
            what = "began" if row.end is None else "ended"
            _LOGGER.debug(
                "Session of wet-dry vacuum %s: %s %s%s",
                self._short,
                row.kind,
                what,
                ", end unknown" if row.end_unknown else "",
            )
        session, stored = self.session, self._stored
        if session is None:
            self._stored = None
        else:
            if stored is not None and stored.key != session.key:
                stored = None
            turned = stored is not None and stored.paused is not session.paused
            if turned:
                _LOGGER.debug(
                    "Session of wet-dry vacuum %s: %s %s",
                    self._short,
                    session.kind,
                    "paused" if session.paused else "went on",
                )
            waited = tick - self._stored_tick >= WET_DRY_OPEN_SAVE_SECONDS
            if stored is None or turned or waited:
                if session not in rows:
                    rows.append(session)
                self._stored, self._stored_tick = session, tick
        if rows:
            self._upsert(rows)

    def _upsert(self, rows: list[Session]) -> None:
        try:
            self.store.upsert(rows)
        except Exception as err:  # the state is still followed
            self._log_once(
                "Sessions of wet-dry vacuum %s not stored: %s",
                self._short,
                type(err).__name__,
            )

    def _notify(self, *, in_callback: bool = False) -> None:
        # A listener may make this tell the listeners again, still inside the callback.
        outer = self._in_callback
        self._in_callback = outer or in_callback
        for listener in tuple(self._listeners):
            try:
                listener()
            except Exception as err:  # the others are told
                self._log_once(
                    "A listener of wet-dry vacuum %s failed: %s",
                    self._short,
                    type(err).__name__,
                )
        self._in_callback = outer

    def _log_once(self, message: str, *args: object) -> None:
        """Log a debug line once for each of its arguments."""
        if (message, args) not in self._told:
            self._told.add((message, args))
            _LOGGER.debug(message, *args)

    def _follow_core(self) -> None:
        """Follow the states of core's entities of the vacuum, those there are now.

        The library does not tell a lost connection. Core makes its entities unavailable
        after about 2 minutes of failed polls, and following their states adds no poll.
        """
        device = async_get_core_device(self.hass, self.duid)
        if device is None:
            return
        entity_ids = frozenset(
            entity.entity_id
            for entity in er.async_entries_for_device(
                er.async_get(self.hass), device.id
            )
            if entity.platform == ROBOROCK_DOMAIN
        )
        if entity_ids == self._entity_ids:
            return
        if self._untrack is not None:
            self._untrack()
        self._entity_ids = entity_ids
        self._untrack = async_track_state_change_event(
            self.hass, entity_ids, self._on_core_state
        )

    def _make_due(self, why: str) -> None:
        if not self._query:  # a basic model, or a product without the data points
            return
        self._ask = _Ask()
        _LOGGER.debug("Query of wet-dry vacuum %s due: %s", self._short, why)

    def _ask_if_due(self, values: Mapping[WetDryDp, int], tick: float) -> None:
        """Note an answer, or send the query that is due; called at a message."""
        ask = self._ask
        if ask is None:
            return
        # Also after a try that was not confirmed: it may have gone out.
        if ask.tries and self._answers.intersection(values):
            self._ask = None
            _LOGGER.debug("Query of wet-dry vacuum %s answered", self._short)
            return
        if self._asked is not None and tick - self._asked < WET_DRY_QUERY_SECONDS:
            return
        if ask.tries >= WET_DRY_QUERY_TRIES:
            self._ask = None
            _LOGGER.debug(
                "Query of wet-dry vacuum %s given up: no answer to %d",
                self._short,
                ask.tries,
            )
            return
        if not self._source.is_connected or (
            self._ask_task is not None and not self._ask_task.done()
        ):
            return
        ask.tries += 1
        self._asked = tick
        _LOGGER.debug(
            "Query of wet-dry vacuum %s: %d of at most %d",
            self._short,
            ask.tries,
            WET_DRY_QUERY_TRIES,
        )
        # Not eager: nothing goes out from inside the callback of the library.
        self._ask_task = self.entry.async_create_background_task(
            self.hass,
            self._async_ask(ask),
            f"{DOMAIN} query {self._short}",
            eager_start=False,
        )

    async def _async_ask(self, ask: _Ask) -> None:
        sent = await self._source.async_query(self._query)
        if sent:
            self.queries_sent += 1
        # A product without a data point that tells the answer: that it went out is all
        # there is to know.
        if sent and not self._answers and self._ask is ask:
            self._ask = None


def is_wet_dry(core_data: Any, coordinator: Any) -> bool:
    """Whether a coordinator is of a wet-dry vacuum; ``core_data`` is core's own.

    Core keeps the washing machines in the same list.
    """
    return coordinator in core_data.a01 and coordinator.device.dyad is not None


def async_get_wet_dry_managers(hass: HomeAssistant) -> list[WetDryManager]:
    """Return the managers of all loaded entries of this integration."""
    managers = hass.data.get(WET_DRY_MANAGERS, {})
    return [
        manager
        for entry in hass.config_entries.async_loaded_entries(DOMAIN)
        for manager in managers.get(entry.entry_id, [])
    ]
