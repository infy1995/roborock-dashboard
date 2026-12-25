"""A cached clean record as the history hands it out."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from enum import Enum

from .parsing import CleanRecordDetail, is_patrol

# The two outcomes of a finished clean.
COMPLETED = "completed"
INTERRUPTED = "interrupted"


@dataclass(frozen=True)
class HistoryEntry:
    """A cached record under the id it was requested with.

    The record's ``begin`` may differ from that id.
    """

    record_id: int
    record: CleanRecordDetail

    @property
    def begin_order(self) -> tuple[int, int]:
        """Sort key: when the clean began; the id only settles equal begins."""
        # A cached record always has a begin.
        return (self.record.begin or 0, self.record_id)

    @property
    def is_patrol(self) -> bool:
        """Whether the record is of a patrol, not of a clean."""
        return is_patrol(self.record.raw_clean_type)

    @property
    def result(self) -> str:
        """How the clean ended: ``COMPLETED``, else ``INTERRUPTED``.

        A record that does not say it is complete counts as interrupted.
        """
        return COMPLETED if self.record.complete == 1 else INTERRUPTED

    def summary(self) -> dict[str, object]:
        """Return the record in short, as plain JSON.

        The attributes of the "Clean finished" event and the items of the
        websocket history.
        """
        record = self.record
        return {
            "record_id": self.record_id,
            "begin": _iso(record.begin_datetime),
            "end": _iso(record.end_datetime),
            "duration_s": record.duration,
            "area_m2": record.area_m2,
            "cleaned_area_m2": record.cleaned_area_m2,
            "clean_times": record.clean_times,
            "start_type": _name(record.start_type),
            "clean_type": _name(record.clean_type),
            "finish_reason": _name(record.finish_reason),
            "error": record.error,
            "raw_start_type": record.raw_start_type,
            "raw_clean_type": record.raw_clean_type,
            "raw_finish_reason": record.raw_finish_reason,
        }


def _iso(value: datetime | None) -> str | None:
    return None if value is None else value.isoformat()


def _name(value: Enum | None) -> str | None:
    return None if value is None else value.name
