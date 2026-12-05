"""Pure parsing of clean timelines and clean records, shaped like a future
python-roborock module.

Must not import anything from Home Assistant.
"""

from .converter import (
    CleanTimelineParseError,
    event_to_raw,
    parse_event,
    parse_timeline_page,
)
from .enums import (
    CleanTimelineChangeSource,
    CleanTimelineEventType,
    CleanTimelineField,
)
from .models import CleanTimeline, CleanTimelineEvent, TimelinePage
from .record import CleanRecordDetail, CleanRecordParseError, parse_record_response

__all__ = [
    "CleanRecordDetail",
    "CleanRecordParseError",
    "CleanTimeline",
    "CleanTimelineChangeSource",
    "CleanTimelineEvent",
    "CleanTimelineEventType",
    "CleanTimelineField",
    "CleanTimelineParseError",
    "TimelinePage",
    "event_to_raw",
    "parse_event",
    "parse_record_response",
    "parse_timeline_page",
]
