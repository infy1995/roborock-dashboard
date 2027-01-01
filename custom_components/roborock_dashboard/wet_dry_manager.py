"""One wet-dry vacuum: its state as it tells it, and the record of its sessions.

It hands a user's request (``wet_dry_control.py``) to the source and the messages that
come to who waits for them, and writes nothing by itself. It listens, and asks once
after a start, after a lost connection to the cloud and after a change that was not
confirmed, as then something may have been missed that the vacuum does not tell again by
itself, and when a change of a user needs what was not told since the last gap. There is
no timer: a lost connection is seen at a message, a changed state of core's entities of
the vacuum and when a card asks (``look``). A vacuum that goes offline off its dock is
asleep, which is no gap (``SessionTracker.sleep``).
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from functools import partial
from types import MappingProxyType
from typing import Any, Final, Literal

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import (
    Event,
    EventStateChangedData,
    HomeAssistant,
    callback,
)
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util import dt as dt_util

from .const import (
    DOMAIN,
    ROBOROCK_DOMAIN,
    WET_DRY_MANAGERS,
    WET_DRY_NO_SELF_CLEAN_SECONDS,
    WET_DRY_OPEN_SAVE_SECONDS,
    WET_DRY_QUERY_SECONDS,
    WET_DRY_QUERY_TRIES,
    WET_DRY_SCHEDULE_GRACE_SECONDS,
    WET_DRY_SHORT_SECONDS,
)
from .entity import async_get_core_device
from .parsing.wet_dry import Phase, WetDryDp, clean_values
from .parsing.wet_dry_commands import DockState
from .parsing.wet_dry_models import WetDryFeatures, features_of
from .parsing.wet_dry_schedule import WetDrySchedule, is_over, schedule_of
from .parsing.wet_dry_sessions import Session, SessionTracker
from .parsing.wet_dry_view import (
    Moment,
    SelfCleanLine,
    schedule_wait,
    self_clean_line,
)
from .photo_store import vacuum_hash
from .photos import unix_now
from .source import WET_DRY_SCHEDULE_DP, WetDrySource
from .util import short_id
from .wet_dry_store import WetDrySessionStore

_LOGGER = logging.getLogger(__name__)

# What tells that the query was answered: the vacuum does not send these by itself.
# Not the drying mode (225), which it sends as it is put on its dock, nor the time left
# of a drying (237), which a model that tells no percent may send while it dries. A
# request of a user may write the first two: one that was written since the query is
# due, or by the change that made it due, tells nothing, as it comes back as an echo
# (``_written``).
_ANSWERS: Final = frozenset(
    {
        WetDryDp.AUTO_SELF_CLEAN_SET,
        WetDryDp.AUTO_DRY,
        WetDryDp.FEATURE_INFO,
    }
)
# Why the query is due when a user's change was refused as ``not_known``.
_NOT_TOLD: Final = "a change needs what was not told"
# What the tries of a query ask for, as the log says it: one word for each of the
# ``WET_DRY_QUERY_TRIES``.
_ASKS: Final = (
    "with the settings and the schedule",
    "with the settings",
    "without the settings",
)
# How long each part was used, in minutes.
PART_USE: Final[Mapping[Literal["filter", "brush"], WetDryDp]] = MappingProxyType(
    {"filter": WetDryDp.MESH_LEFT, "brush": WetDryDp.BRUSH_LEFT}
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

# What a message told; ``None``: from here on messages may be missed.
type MessageListener = Callable[[Mapping[WetDryDp, int] | None], None]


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
    # A user needs what was not told, and it has no try left: another one follows it,
    # also when its last try is answered, as that one does not ask for the settings.
    again: bool = False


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
        # The schedule that the app keeps on the vacuum; ``None``: not known. Kept
        # through an offline notice of the vacuum, not through a lost connection of
        # ours, as only then a change of it may have been missed for good.
        self.schedule: WetDrySchedule | None = None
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
        # When it last left its dock after "no self-clean" could be said there: that
        # word stays, wherever the vacuum is since.
        self.waited: Moment | None = None
        self.stopped = False
        # The queries that were confirmed as sent, since the start.
        self.queries_sent = 0
        # Held by the one request of a user that goes on; nobody waits for it.
        self.control_lock = asyncio.Lock()

        self._started = False
        self._tracker = SessionTracker()
        # The key of the session recorded last, also of one from before this run.
        self._recorded: str | None = None
        # The open session as it was last stored, and when (``time.monotonic()``).
        self._stored: Session | None = None
        self._stored_tick = 0.0
        # The data points told since the last gap or sleep and the last write of them.
        self._current: set[WetDryDp] = set()
        # When the last status came (``time.monotonic()``).
        self._status_tick: float | None = None
        # The battery level as ``BATTERY_THRESHOLD`` came, or the first one after it,
        # and whether it was higher since.
        self._allowed_level: int | None = None
        self._battery_rose = False
        # Not connected since the last message that came while connected.
        self._lost = False
        # What the vacuum is asked for by each try, as it may leave a longer one
        # unanswered: with its settings and its schedule, with its settings, and the
        # rest. None: it is never asked. And what of it tells that it answered.
        self._queries: tuple[list[int], ...] = ()
        self._answers: frozenset[WetDryDp] = frozenset()
        # Those of ``_ANSWERS`` that a command wrote since the query became due, or
        # before it when that is why.
        self._written: set[WetDryDp] = set()
        self._ask: _Ask | None = None
        self._ask_task: asyncio.Task[None] | None = None
        # The last command that was sent.
        self._send_task: asyncio.Task[bool] | None = None
        # When the last try of any query began (``time.monotonic()``): a new loss of the
        # connection makes another one due, but none goes sooner for it.
        self._asked: float | None = None
        self._unlisten: Callable[[], None] | None = None
        self._entity_ids: frozenset[str] = frozenset()
        self._untrack: Callable[[], None] | None = None
        self._listeners: list[Callable[[], None]] = []
        self._message_listeners: list[MessageListener] = []
        self._session_listeners: list[Callable[[Session], None]] = []
        # Whether the listeners are told from inside a callback of the library.
        self._in_callback = False
        # What the log says of the schedule.
        self._schedule_told = "not known"
        # The lines that are logged once.
        self._told: set[tuple[str, tuple[object, ...]]] = set()

    @property
    def phase(self) -> Phase | None:
        """What the vacuum does; ``None`` until it tells, also after a gap."""
        return self._tracker.phase

    @property
    def held_phase(self) -> Phase | None:
        """``phase``, but asleep off its dock the vacuum is still off the dock."""
        return Phase.OFF_DOCK if self._tracker.asleep else self.phase

    @property
    def missed(self) -> bool:
        """Whether messages may have been missed since the session recorded last.

        Also without a ``gap``, as by a self-clean first seen paused.
        """
        return self._tracker.missed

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

    def sessions(self) -> list[Session]:
        """All sessions in the order they were recorded, the open one last.

        That one is as it is now, not as it was stored.
        """
        sessions = [row for row in self.store.rows() if row.end is not None]
        if self.session is not None:
            sessions.append(self.session)
        return sessions

    def missing_self_clean(
        self, sessions: Sequence[Session] | None = None
    ) -> SelfCleanLine | None:
        """That no self-clean followed the last clean, and from when to say it.

        ``sessions``: those of ``sessions()``, where the caller has them already.
        """
        return self_clean_line(
            self.sessions() if sessions is None else sessions,
            gap=self.gap,
            self_clean=self.self_clean,
            waited=self.waited,
            phase=self.phase,
            phase_since=self.phase_since,
            after=WET_DRY_NO_SELF_CLEAN_SECONDS,
            short=WET_DRY_SHORT_SECONDS,
            planned=self._planned(),
            grace=WET_DRY_SCHEDULE_GRACE_SECONDS,
        )

    def _planned(self) -> int | None:
        """When the schedule may start the dock, if that is to be waited for."""
        if self.phase_since is None:
            return None
        # The vacuum does not tell us its zone.
        zone = dt_util.get_default_time_zone()
        run = schedule_wait(
            self.schedule, datetime.fromtimestamp(self.phase_since, zone)
        )
        return None if run is None else int(run.timestamp())

    @property
    def schedule_on(self) -> bool | None:
        """Whether the schedule may still start the dock; ``None``: not known.

        One that runs once is off after its time, as on the card.
        """
        if self.schedule is None:
            return None
        return self.schedule.on and not is_over(self.schedule, dt_util.now())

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

    def add_message_listener(self, listener: MessageListener) -> Callable[[], None]:
        """Hand each message to ``listener`` once the state took it.

        It gets the values that came, and ``None`` at a gap, at a notice that the vacuum
        is offline and at the stop. It runs inside a callback of the library.
        """
        self._message_listeners.append(listener)

        def remove() -> None:
            if listener in self._message_listeners:
                self._message_listeners.remove(listener)

        return remove

    def add_session_listener(
        self, listener: Callable[[Session], None]
    ) -> Callable[[], None]:
        """Hand each session that ended to ``listener``, once it was stored.

        Also one that a gap ended, with an unknown end. It runs inside a callback of the
        library, before the listeners of ``add_listener``.
        """
        self._session_listeners.append(listener)

        def remove() -> None:
            if listener in self._session_listeners:
                self._session_listeners.remove(listener)

        return remove

    @property
    def reachable(self) -> bool:
        """Whether a command could go out and its answer be heard."""
        return self.listening and not self.stopped and self._source.is_connected

    @property
    def numbers(self) -> dict[WetDryDp, int]:
        """The last value of each data point, without its time."""
        return {dp: known.value for dp, known in self.values.items()}

    @callback
    def dock_state(self) -> DockState:
        """What the rules of a request need, once the connection was looked at."""
        self.look()
        return self.known_dock_state()

    def known_dock_state(self) -> DockState:
        """What the rules need, as it is known; the phase only when it is of now.

        It notes nothing, so it may be asked while the listeners are told.
        """
        sure = self.reachable and self.online is not False
        return DockState(
            features=self.features,
            phase=self.phase if sure else None,
            values=self.numbers,
            battery_rose=self._battery_rose,
            told=frozenset(self._current),
        )

    def is_told(self, values: Mapping[WetDryDp, int | None]) -> bool:
        """Whether the vacuum told just these values, since the last gap and command."""
        numbers = self.numbers
        return all(
            dp in self._current and numbers.get(dp) == value
            for dp, value in values.items()
        )

    def status_age(self) -> float | None:
        """The seconds since the last message with a status; ``None`` without one."""
        if self._status_tick is None:
            return None
        return time.monotonic() - self._status_tick

    def start_send(self, values: Mapping[WetDryDp, int]) -> asyncio.Task[bool]:
        """Send one command, once; the task may be cancelled.

        Only ``wet_dry_control.py`` calls it, for a user's request that it judged. It
        begins before this returns, so no message comes between that and the send.
        What was told of these data points before is in doubt until they are told again.
        """
        self._current.difference_update(values)
        self._written.update(_ANSWERS.intersection(values))
        self._send_task = self.entry.async_create_background_task(
            self.hass,
            self._source.async_send(values),
            f"{DOMAIN} command {self._short}",
        )
        return self._send_task

    @callback
    def note_told(self, dps: Iterable[WetDryDp]) -> None:
        """The held values are those of now: the vacuum confirmed a change to them."""
        self._current.update(dps)

    @callback
    def note_reset(self, part: Literal["filter", "brush"]) -> None:
        """A part starts anew: unused, until the vacuum tells a value."""
        self.values = {**self.values, PART_USE[part]: Known(0, int(unix_now()))}
        self._notify()

    @callback
    def note_unconfirmed_change(self) -> None:
        """Nobody knows what the vacuum kept of a change: it is asked for it."""
        if not self.stopped:
            # The echo of that change may still come.
            self._make_due("a change that was not confirmed", keep_written=True)

    @callback
    def note_not_told(self) -> None:
        """A user's change was refused for want of a value: the vacuum is asked for it.

        At once when it may be, not at the next message, as one that rests may tell
        nothing for long. No more often for it: a query that is due stays the one.
        """
        if not self.reachable or not self.online:
            return
        if self._ask is None:
            self._make_due(_NOT_TOLD)
        elif self._ask.tries >= WET_DRY_QUERY_TRIES:
            self._ask.again = True
        self._ask_when_time(time.monotonic())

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
            auto_dry="auto_dry" in self.features.settings,
        )
        self._recorded = rows[-1].key if rows else None
        held, spoke = self._source.snapshot()
        self.values = {dp: Known(value, None) for dp, value in held.items()}
        self.last_seen = (
            spoke
            if spoke is not None
            else max((row.last for row in rows), default=None)
        )
        # Never tried on a vacuum without it, so only where it is known to be.
        extra: tuple[int, ...] = ()
        if not self.features.basic and self._source.lists(WetDryDp.BATTERY_THRESHOLD):
            extra = (WetDryDp.BATTERY_THRESHOLD,)
        first_query = self._source.supported((*self.features.first_query, *extra))
        # The schedule alone is no reason to ask, as of a model without known modes.
        if first_query:
            self._queries = (
                [*first_query, *self._source.supported((WET_DRY_SCHEDULE_DP,))],
                first_query,
                self._source.supported((*self.features.query, *extra)),
            )
        self._answers = _ANSWERS.intersection(first_query)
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
        if first:
            # A request that waits ends by itself; it is not waited for.
            self._hand_on(None)
        try:
            try:
                # The library would skip its next listener if ours went during its
                # callback. Otherwise at once, before core closes its own.
                if self._in_callback:
                    await asyncio.sleep(0)
            finally:
                self._let_go()
            tasks = [t for t in (self._ask_task, self._send_task) if t is not None]
            await asyncio.gather(*tasks, return_exceptions=True)
            await self.store.async_flush()
        finally:
            if first:
                self._notify()

    def _let_go(self) -> None:
        """Hear neither the vacuum nor core's entities any more, and ask nothing."""
        for task in (self._ask_task, self._send_task):
            if task is not None:
                task.cancel()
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
        self._current.update(values)
        if WetDryDp.STATUS in values:
            self._status_tick = tick
        self._note_battery(values)
        if WET_DRY_SCHEDULE_DP in raw:
            schedule = schedule_of(raw[WET_DRY_SCHEDULE_DP])
            self._note_schedule(schedule, "not understood")
        waited = self._waited(values, now)
        before = self._tracker.open
        rows = self._tracker.message(values, now, tick)
        if self._tracker.open is not None:
            self._recorded = self._tracker.open.key
        if waited is not None and self.phase is not Phase.DOCKED:
            self.waited = waited
        self._note_phase(values, now)
        self._note_run(before, came)
        self._store(rows, tick)
        self._hand_on(values)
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
        if not online:
            self._current.clear()
            self._hand_on(None)
        if changed:
            self._notify(in_callback=True)

    def _see_connection(self, now: int, tick: float) -> bool:
        """Note a lost connection to the cloud, once until the next message."""
        if self._lost or self._source.is_connected:
            return False
        self._lost = True
        why = "no connection to the cloud"
        self._note_schedule(None, "not known")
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
        self._current.clear()
        self._store(self._tracker.gap(), tick)
        self._hand_on(None)

    def _note_schedule(self, schedule: WetDrySchedule | None, unknown: str) -> None:
        """Keep what is known of the schedule now; ``unknown``: why it is not known.

        Only whether it is on is logged.
        """
        self.schedule = schedule
        told = unknown if schedule is None else ("on" if schedule.on else "off")
        if told != self._schedule_told:
            self._schedule_told = told
            _LOGGER.debug("Schedule of wet-dry vacuum %s: %s", self._short, told)

    def _note_battery(self, values: Mapping[WetDryDp, int]) -> None:
        """See whether the battery rose since the vacuum told what may start."""
        if WetDryDp.BATTERY_THRESHOLD in values:
            self._battery_rose = False
            power = WetDryDp.POWER
            # One from before a gap says nothing of now.
            known = self.values.get(power) if power in self._current else None
            self._allowed_level = None if known is None else known.value
            return
        level = values.get(WetDryDp.POWER)
        if level is None or WetDryDp.BATTERY_THRESHOLD not in self.values:
            return
        if self._allowed_level is None:
            self._allowed_level = level
        elif level > self._allowed_level:
            self._battery_rose = True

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

    def _waited(self, values: Mapping[WetDryDp, int], now: int) -> Moment | None:
        """This moment, when "no self-clean" may be said by now on the dock.

        Asked before a message is taken in: a clean that it begins is a later one.
        """
        if self.phase is not Phase.DOCKED or WetDryDp.STATUS not in values:
            return None
        missing = self.missing_self_clean()
        if missing is None or missing.kind != "none" or now < missing.at:
            return None
        return self._moment(now)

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
        ended = [row for row in rows if row.end is not None]
        for row in rows:
            what = "began" if row.end is None else "ended"
            _LOGGER.debug(
                "Session of wet-dry vacuum %s: %s %s%s%s",
                self._short,
                row.kind,
                what,
                ", end unknown" if row.end_unknown else "",
                ", stopped" if row.stopped else "",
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
        for row in ended:
            self._tell_ended(row)

    def _upsert(self, rows: list[Session]) -> None:
        try:
            self.store.upsert(rows)
        except Exception as err:  # the state is still followed
            self._log_once(
                "Sessions of wet-dry vacuum %s not stored: %s",
                self._short,
                type(err).__name__,
            )

    def _hand_on(self, values: Mapping[WetDryDp, int] | None) -> None:
        for listener in tuple(self._message_listeners):
            try:
                listener(values)
            except Exception as err:  # never raise into the library
                self._log_once(
                    "A request to wet-dry vacuum %s did not take a message: %s",
                    self._short,
                    type(err).__name__,
                )

    def _notify(self, *, in_callback: bool = False) -> None:
        self._call(tuple(self._listeners), in_callback=in_callback)

    def _tell_ended(self, session: Session) -> None:
        listeners = tuple(self._session_listeners)
        # A session may end by a message, so maybe inside the callback of one.
        self._call([partial(told, session) for told in listeners], in_callback=True)

    def _call(
        self, listeners: Iterable[Callable[[], None]], *, in_callback: bool
    ) -> None:
        # A listener may make this tell the listeners again, still inside the callback.
        outer = self._in_callback
        self._in_callback = outer or in_callback
        for listener in listeners:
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

    def _make_due(self, why: str, *, keep_written: bool = False) -> None:
        # A basic model, or a product without the data points.
        if not self._queries:
            return
        self._ask = _Ask()
        if not keep_written:
            self._written.clear()
        _LOGGER.debug("Query of wet-dry vacuum %s due: %s", self._short, why)

    def _end_ask(self, ask: _Ask) -> None:
        """The query is over; another one is due when a user was promised it."""
        self._ask = None
        if ask.again:
            self._make_due(_NOT_TOLD)

    def _ask_if_due(self, values: Mapping[WetDryDp, int], tick: float) -> None:
        """Note an answer, or send the query that is due; called at each message."""
        # Also after a try that was not confirmed: it may have gone out.
        if (
            self._ask is not None
            and self._ask.tries
            and (self._answers - self._written).intersection(values)
        ):
            _LOGGER.debug("Query of wet-dry vacuum %s answered", self._short)
            self._end_ask(self._ask)
        self._ask_when_time(tick)

    def _ask_when_time(self, tick: float) -> None:
        """Send the next try of the query that is due, or give it up."""
        ask = self._ask
        if ask is None:
            return
        if self._asked is not None and tick - self._asked < WET_DRY_QUERY_SECONDS:
            return
        if ask.tries >= WET_DRY_QUERY_TRIES:
            _LOGGER.debug(
                "Query of wet-dry vacuum %s given up: no answer to %d",
                self._short,
                ask.tries,
            )
            self._end_ask(ask)
            self._ask_when_time(tick)
            return
        if not self._source.is_connected or (
            self._ask_task is not None and not self._ask_task.done()
        ):
            return
        query = self._queries[ask.tries]
        ask.tries += 1
        self._asked = tick
        _LOGGER.debug(
            "Query of wet-dry vacuum %s: %d of at most %d, %s",
            self._short,
            ask.tries,
            WET_DRY_QUERY_TRIES,
            _ASKS[ask.tries - 1],
        )
        # Not eager: nothing goes out from inside the callback of the library.
        self._ask_task = self.entry.async_create_background_task(
            self.hass,
            self._async_ask(ask, query),
            f"{DOMAIN} query {self._short}",
            eager_start=False,
        )

    async def _async_ask(self, ask: _Ask, query: list[int]) -> None:
        sent = await self._source.async_query(query)
        if sent:
            self.queries_sent += 1
        # A product without a data point that tells the answer: that it went out is all
        # there is to know. What a command wrote (``_written``) does not make it one.
        if sent and not self._answers and self._ask is ask:
            self._end_ask(ask)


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
