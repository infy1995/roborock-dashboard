"""Log lines about how far the clean history is, written only on change."""

from __future__ import annotations

import logging

from .util import short_id

# These lines belong to the history in the log, whichever module writes them.
_LOGGER = logging.getLogger(f"{__package__}.history")


class HistoryProgress:
    """Remembers what was last logged, so that idle updates do not repeat a line."""

    def __init__(self, duid: str) -> None:
        self.duid = duid
        self._logged_missing: int | None = None
        self._logged_wait: str | None = None
        self._logged_older = 0
        self._logged_timelines: int | None = None
        # Whether records of the silent backlog are still to be fetched.
        self._filling = False

    def waiting(self, reason: str, pending: int, again: int, timelines: int) -> None:
        """Log why nothing is requested now, when the reason changes.

        ``pending`` records are missing, ``again`` wait for their second read,
        ``timelines`` are still to be read. The first of these that is not zero
        is named.
        """
        kind, waiting = "", None
        if pending:
            kind, waiting = "records", f"{pending} records pending, fetch waits"
        elif again:
            kind, waiting = "again", f"{again} records to read again, wait"
        elif timelines:
            kind, waiting = "timelines", f"{timelines} timelines pending, fetch waits"
        # The reason and the kind of line make it news, not the number.
        key = None if waiting is None else f"{kind} {reason}"
        if key == self._logged_wait:
            return
        self._logged_wait = key
        if waiting is not None:
            _LOGGER.debug("History of %s: %s: %s", short_id(self.duid), waiting, reason)

    def request_sent(self) -> None:
        """A request went out: the next wait is news again."""
        self._logged_wait = None

    def older(self, count: int, retention: int) -> None:
        """Log how many listed records are too old to be kept."""
        if count != self._logged_older:
            self._logged_older = count
            _LOGGER.debug(
                "History of %s: %d listed records are older than the newest %d kept "
                "and not fetched",
                short_id(self.duid),
                count,
                retention,
            )

    def missing_timelines(self, count: int) -> None:
        """Log how many cached records lack their timeline."""
        if count != self._logged_timelines:
            self._logged_timelines = count
            _LOGGER.debug(
                "History of %s: %d timelines missing", short_id(self.duid), count
            )

    def missing(self, count: int, filling: bool, cached: int) -> None:
        """Log the number of missing records and the end of the first fill."""
        if count != self._logged_missing:
            self._logged_missing = count
            _LOGGER.debug(
                "History of %s: %d records missing", short_id(self.duid), count
            )
        if self._filling and not filling:
            _LOGGER.debug(
                "History of %s: first fill finished, %d cached",
                short_id(self.duid),
                cached,
            )
        self._filling = filling
