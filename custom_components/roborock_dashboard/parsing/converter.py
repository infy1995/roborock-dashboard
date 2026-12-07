"""Convert raw timeline responses into models, and events back into their raw form.

Never logs or echoes payloads.
"""

import json
from typing import TypeGuard

from .enums import CleanTimelineEventType
from .models import CleanTimelineEvent, TimelinePage


class CleanTimelineParseError(Exception):
    """The response does not have the expected shape.

    The message names the offending field, never the payload itself.
    """


def _is_int(value: object) -> TypeGuard[int]:
    return isinstance(value, int) and not isinstance(value, bool)


def _fits_64_bits(value: int) -> bool:
    """Whether Home Assistant can save the value and send it over a websocket."""
    return -(2**63) <= value < 2**63


def _stored_int(raw: dict[str, object], key: str) -> int:
    """Return a required integer of an event, which has to fit the Store."""
    value = raw.get(key)
    if not _is_int(value):
        raise CleanTimelineParseError(f"field '{key}' is not an integer")
    # Anything beyond 64 bits is junk that Home Assistant could not save.
    if not _fits_64_bits(value):
        raise CleanTimelineParseError(f"field '{key}' is out of range")
    return value


def _int_field(raw: dict[str, object], key: str, default: int) -> int:
    value = raw.get(key, default)
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    raise CleanTimelineParseError(f"field '{key}' is not an integer")


def _optional_int_field(raw: dict[str, object], key: str) -> int | None:
    if raw.get(key) is None:
        return None
    return _int_field(raw, key, 0)


def _flag_field(raw: dict[str, object], key: str) -> bool:
    value = raw.get(key, False)
    if isinstance(value, bool):
        return value
    if _is_int(value):
        return bool(value)
    raise CleanTimelineParseError(f"field '{key}' is not a flag")


def _parse_values(payload: object) -> dict[int, int]:
    if payload is None:
        return {}
    if not isinstance(payload, str):
        raise CleanTimelineParseError("field 'e' is not a string")
    try:
        decoded = json.loads(payload)
    except ValueError:
        raise CleanTimelineParseError("field 'e' is not valid JSON") from None
    if not isinstance(decoded, dict):
        raise CleanTimelineParseError("field 'e' is not a JSON object")
    values: dict[int, int] = {}
    for key, value in decoded.items():
        if not _is_int(value) or not _fits_64_bits(value):
            continue
        try:
            values[int(key)] = value
        except ValueError:
            continue
    return values


def parse_event(raw: object) -> CleanTimelineEvent:
    """Parse one event dict (`t`, `i`, `e`) into a CleanTimelineEvent."""
    if not isinstance(raw, dict):
        raise CleanTimelineParseError("event is not an object")
    time = _stored_int(raw, "t")
    raw_type = _stored_int(raw, "i")
    return CleanTimelineEvent(
        time=time,
        event_type=CleanTimelineEventType(raw_type),
        raw_type=raw_type,
        values=_parse_values(raw.get("e")),
    )


def event_to_raw(event: CleanTimelineEvent) -> dict[str, object]:
    """Return the event in the robot's shape (`t`, `i`, `e`), for `parse_event`."""
    return {"t": event.time, "i": event.raw_type, "e": json.dumps(event.values)}


def parse_timeline_page(response: object) -> TimelinePage:
    """Parse a `get_rt_clean_detail` style response into a TimelinePage."""
    if not isinstance(response, dict):
        raise CleanTimelineParseError("response is not an object")
    raw_events = response.get("events", [])
    if not isinstance(raw_events, list):
        raise CleanTimelineParseError("field 'events' is not a list")
    events: list[CleanTimelineEvent] = []
    for index, raw in enumerate(raw_events):
        try:
            events.append(parse_event(raw))
        except CleanTimelineParseError as err:
            raise CleanTimelineParseError(f"events[{index}]: {err}") from err
    return TimelinePage(
        begin=_optional_int_field(response, "begin"),
        offset=_int_field(response, "from", 0),
        num=_int_field(response, "num", len(events)),
        more=_flag_field(response, "more"),
        need_clear=_flag_field(response, "need_clear"),
        events=tuple(events),
    )
