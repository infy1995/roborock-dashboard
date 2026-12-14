"""Which failed record and timeline requests may be tried again, and when."""

from __future__ import annotations

import logging

from homeassistant.core import HomeAssistant
from homeassistant.util.hass_dict import HassKey

from .const import (
    DOMAIN,
    RECORD_GIVEN_UP_RETRY_SECONDS,
    RECORD_MAX_RETRIES,
    RECORD_RETRY_SECONDS,
)
from .util import short_id

# These lines belong to the history in the log, whichever module writes them.
_LOGGER = logging.getLogger(f"{__package__}.history")

# Failed requests per key: id -> (attempts, time of the last one). The records of
# a history use its store key, their timelines a key derived from it. Kept for the
# Home Assistant run, so a reload does not reset the retry limit.
FAILURES: HassKey[dict[str, dict[int, tuple[int, float]]]] = HassKey(
    f"{DOMAIN}_record_failures"
)


def timeline_failures_key(key: str) -> str:
    """Return the key of the failed timelines of the history with this store key."""
    return f"{key}.timelines"


def forget_failures(hass: HomeAssistant, key: str) -> None:
    """Forget the failed requests of the history with this store key."""
    failures = hass.data.get(FAILURES, {})
    failures.pop(key, None)
    failures.pop(timeline_failures_key(key), None)


class RecordRetries:
    """The failed requests of one kind of one history.

    ``subject`` names in the log what the ids stand for. The times passed in are
    monotonic seconds.
    """

    def __init__(
        self, hass: HomeAssistant, key: str, duid: str, subject: str = "record"
    ) -> None:
        self.duid = duid
        self.subject = subject
        self._failures = hass.data.setdefault(FAILURES, {}).setdefault(key, {})
        # Records whose early request failed: not asked early again.
        self._early_failed: set[int] = set()

    def given_up(self, record_id: int) -> bool:
        """Whether a failed id failed too often to be read in the usual turn.

        This is what clients are told. In the background such an id is asked
        again only ``RECORD_GIVEN_UP_RETRY_SECONDS`` after its last failure (see
        ``resting``); a client's open may ask it sooner.
        """
        return self._failures.get(record_id, (0, 0.0))[0] > RECORD_MAX_RETRIES

    def resting(self, record_id: int, now: float) -> bool:
        """Whether a given-up id is left out of the background requests now."""
        return (
            self.given_up(record_id)
            and now - self._failures[record_id][1] < RECORD_GIVEN_UP_RETRY_SECONDS
        )

    def waiting(self, record_id: int, now: float) -> bool:
        """Whether a failed id waits for the retry delay after its last failure."""
        if record_id not in self._failures:
            return False
        return now - self._failures[record_id][1] < RECORD_RETRY_SECONDS

    def blocked(self, record_id: int, now: float) -> bool:
        """Whether a failed id may not be requested in the background now."""
        return self.resting(record_id, now) or self.waiting(record_id, now)

    def note_asked_again(self, record_id: int) -> None:
        """Log that a given-up id is requested once more."""
        if self.given_up(record_id):
            _LOGGER.debug(
                "History of %s: %s %s was given up; asking again",
                short_id(self.duid),
                self.subject,
                record_id,
            )

    def failed_early(self, record_id: int) -> bool:
        """Whether the id waits for the end of the dock work after a failure."""
        return record_id in self._early_failed

    def end_early_wait(self, record_id: int) -> None:
        """The id is requested after the dock work."""
        self._early_failed.discard(record_id)

    def succeeded(self, record_id: int) -> None:
        self._failures.pop(record_id, None)

    def note_early_failure(self, record_id: int, error: BaseException) -> None:
        """Leave a record that failed while the dock works until it is done.

        The robot may just not have it ready, so no attempt is counted.
        """
        self._early_failed.add(record_id)
        _LOGGER.debug(
            "History of %s: record %s failed while the dock works (%s); it is asked "
            "again after the dock work and no attempt is counted",
            short_id(self.duid),
            record_id,
            type(error).__name__,
        )

    def note_failure(self, record_id: int, error: BaseException, now: float) -> None:
        """Count a failed attempt."""
        attempts = self._failures.get(record_id, (0, 0.0))[0] + 1
        self._failures[record_id] = (attempts, now)
        _LOGGER.debug(
            "History of %s: %s %s failed (attempt %d): %s",
            short_id(self.duid),
            self.subject,
            record_id,
            attempts,
            type(error).__name__,
        )
        if self.given_up(record_id):
            _LOGGER.debug(
                "History of %s: giving up on %s %s after %d attempts; it is asked "
                "again in %d hours at the earliest, or when a client opens it",
                short_id(self.duid),
                self.subject,
                record_id,
                attempts,
                RECORD_GIVEN_UP_RETRY_SECONDS // 3600,
            )
        else:
            _LOGGER.debug(
                "History of %s: %s %s will be asked again in %d minutes at "
                "the earliest",
                short_id(self.duid),
                self.subject,
                record_id,
                RECORD_RETRY_SECONDS // 60,
            )
