"""The pause of one vacuum's photo and map requests after the robot stopped answering.

Only silence counts: ``PAUSE_AFTER_TIMEOUTS`` requests in a row that timed out,
with no answer between them, pause the vacuum's photo and map requests for the
first of ``PAUSE_STEPS_SECONDS``. When a step ends, one request goes as the
probe: answered, all is normal again; timed out, the next, longer step starts.
A tap or an opened clean may be the probe of a step before it ends, once. A new
map of core's from the robot shows that the connection works: it ends a step at
once, but only once until a request of ours is answered. Without timeouts
nothing waits.

Pure state with the time passed in (``time.monotonic()``): it sends, schedules
and logs nothing. Kept in ``PhotoRun`` in ``hass.data`` by vacuum hash, so a
reload keeps it and a restart clears it.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .const import PAUSE_AFTER_TIMEOUTS, PAUSE_STEPS_SECONDS


def retry_delay(timeouts: int) -> int:
    """How long after its last timeout a photo is asked again, in seconds.

    The pause's steps: after the first timeout the first step, and so on, then
    the last one each time.
    """
    return PAUSE_STEPS_SECONDS[min(timeouts, len(PAUSE_STEPS_SECONDS)) - 1]


@dataclass
class RequestPause:
    """What the photo and map requests of one vacuum showed in this run."""

    # Requests whose path is MQTT (a photo, a past map; the capture question
    # only when both of its paths failed) that timed out with no answer between.
    row: int = 0
    # While paused: the index of the step in ``PAUSE_STEPS_SECONDS``, and when
    # it ends; ``None`` when nothing waits.
    level: int | None = None
    until: float | None = None
    # Whether the probe of this step went (a request that really started). After
    # a probe that timed out the new step starts spent: a user waits for its end.
    probe_spent: bool = False
    # Whether the probe is in flight now, and whether a new core map came
    # meanwhile: it ends the next step at once if the probe times out.
    probe_in_flight: bool = False
    map_pending: bool = False
    # Whether a new core map ended a step since the last answer.
    early_end_used: bool = False
    # Whether the end of this step was seen (it is logged once).
    over_seen: bool = False
    # A count of the signs that MQTT works for this vacuum: a photo answered (it
    # comes over MQTT only) or a new core map. Compared, never reset.
    proofs: int = 0
    # Past maps: whether one of a clean came in this run; per record, its timeouts and
    # the proofs at the last one; the proofs at the last timeout of the map of a clean.
    maps_received: bool = False
    map_timeouts: dict[int, tuple[int, int]] = field(default_factory=dict)
    map_timeout_proofs: int | None = None
    # Patrols whose map was given up without a sign that MQTT works: one after their
    # last timeout has them asked once more.
    unproven_patrols: set[int] = field(default_factory=set)
    # Records whose map request got no answer (a timeout, or a failure of
    # ours): record id -> how often, and when it is asked again.
    map_retries: dict[int, tuple[int, float]] = field(default_factory=dict)
    # Photos that timed out: uid -> timeouts, and when it is asked again.
    photo_retries: dict[str, tuple[int, float]] = field(default_factory=dict)

    @property
    def paused(self) -> bool:
        return self.until is not None

    def step_over(self, now: float) -> bool:
        """Whether a pause's step ended, so that its probe may go."""
        return self.until is not None and now >= self.until

    def newly_over(self, now: float) -> bool:
        """Whether the step ended and that was not seen before (to log it once)."""
        if not self.step_over(now) or self.over_seen:
            return False
        self.over_seen = True
        return True

    def may_send(self, now: float, user: bool) -> bool:
        """Whether a request may go now: without a pause, or as its probe.

        In the background only when the step ended; for a user also before,
        while the probe of the step has not gone.
        """
        if self.until is None or now >= self.until:
            return True
        return user and not self.probe_spent

    def seconds_left(self, now: float) -> float | None:
        """How long the step still lasts; ``None`` without a pause."""
        return None if self.until is None else max(0.0, self.until - now)

    def start_request(self) -> bool:
        """A request starts; returns whether it is the probe of a pause."""
        if self.until is None:
            return False
        self.probe_spent = self.probe_in_flight = True
        return True

    def give_back(self, probe: bool) -> None:
        """The probe was cancelled before it had an outcome: it may go again."""
        if probe and self.until is not None:
            self.probe_spent = self.probe_in_flight = False

    def note_timeout(self, now: float) -> int | None:
        """A request timed out; returns the seconds of a step that it started.

        A new core map seen while the probe was in flight then ends the new
        step at once (``early_end_due`` before the call says so).
        """
        self.row += 1
        if self.level is not None:
            self.level = min(self.level + 1, len(PAUSE_STEPS_SECONDS) - 1)
            return self._start_step(now)
        if self.row >= PAUSE_AFTER_TIMEOUTS:
            self.level = 0
            seconds = self._start_step(now)
            self.probe_spent = False  # a user may be the first probe
            return seconds
        return None

    @property
    def early_end_due(self) -> bool:
        """Whether a new core map waits for the outcome of the probe in flight."""
        return self.map_pending and not self.early_end_used

    def note_no_outcome(self, now: float, probe: bool) -> int | None:
        """The probe ended without an answer or a timeout (a failure of ours).

        It says nothing of the robot: the step starts again at the same level,
        and a user waits for its end. Returns its seconds; ``None`` when the
        request was no probe.
        """
        if not probe or self.until is None:
            return None
        return self._start_step(now)

    def _start_step(self, now: float) -> int:
        """Start the step of ``level`` after a probe (spent: a user waits)."""
        assert self.level is not None
        seconds = PAUSE_STEPS_SECONDS[self.level]
        self.until = now + seconds
        self.probe_spent = True
        self.probe_in_flight = self.over_seen = False
        if self.map_pending and not self.early_end_used:
            self._end_early(now)
        self.map_pending = False
        return seconds

    def _end_early(self, now: float) -> None:
        self.until = now
        self.probe_spent = False
        self.early_end_used = self.over_seen = True

    def note_answer(self) -> bool:
        """The robot answered; returns whether that ended a pause."""
        ended = self.until is not None
        self.row = 0
        self.level = self.until = None
        self.probe_spent = self.probe_in_flight = self.map_pending = False
        self.early_end_used = self.over_seen = False
        return ended

    def note_new_core_map(self, now: float) -> bool:
        """Core has a new map from the robot; returns whether it ended a step.

        While the probe is in flight it is kept for the probe's outcome: if
        that times out, it ends the next step at once.
        """
        self.proofs += 1
        if self.until is None or self.early_end_used:
            return False
        if self.probe_in_flight:
            self.map_pending = True
            return False
        if now >= self.until:
            return False
        self._end_early(now)
        return True
