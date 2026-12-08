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
from .obstacles import (
    OBSTACLE_KEYS,
    MapObstacle,
    MapObstacles,
    ObstaclePhotoRef,
    SkippedObstacles,
    is_rotated_map,
    map_obstacles,
    obstacle_photo_refs,
    obstacle_type,
    photo_uid,
)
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
    "MapObstacle",
    "MapObstacles",
    "ObstaclePhotoRef",
    "SkippedObstacles",
    "TimelinePage",
    "create_blob_response_decoder",
    "event_to_raw",
    "is_rotated_map",
    "map_obstacles",
    "obstacle_photo_refs",
    "obstacle_type",
    "parse_event",
    "parse_record_response",
    "parse_timeline_page",
    "photo_uid",
]
