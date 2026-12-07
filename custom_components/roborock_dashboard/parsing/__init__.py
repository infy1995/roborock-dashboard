"""Pure parsing of clean timelines, clean records and the obstacles of the maps,
shaped like a future python-roborock module.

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
from .obstacles import OBSTACLE_KEYS, ObstaclePhotoRef, obstacle_photo_refs
from .record import CleanRecordDetail, CleanRecordParseError, parse_record_response

__all__ = [
    "OBSTACLE_KEYS",
    "CleanRecordDetail",
    "CleanRecordParseError",
    "CleanTimeline",
    "CleanTimelineChangeSource",
    "CleanTimelineEvent",
    "CleanTimelineEventType",
    "CleanTimelineField",
    "CleanTimelineParseError",
    "ObstaclePhotoRef",
    "TimelinePage",
    "event_to_raw",
    "obstacle_photo_refs",
    "parse_event",
    "parse_record_response",
    "parse_timeline_page",
]
