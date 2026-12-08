"""Pure parsing of clean timelines, clean records, the obstacles of the maps and
blob responses, shaped like a future python-roborock module.

Must not import anything from Home Assistant.
"""

from .blob import create_blob_response_decoder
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
    "create_blob_response_decoder",
    "event_to_raw",
    "obstacle_photo_refs",
    "parse_event",
    "parse_record_response",
    "parse_timeline_page",
]
