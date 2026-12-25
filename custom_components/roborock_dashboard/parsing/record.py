"""Model and parser for `get_clean_record` responses.

The core fields follow python-roborock's `CleanRecordConverter` (as of 7.26.1),
and a multi-phase merge also sums `cleaned_area` and `wash_time` and keeps the
first `task_id`. They are mirrored here, not reused: the library's record has
neither the extra fields nor the raw codes, and it logs unknown codes. Unlike the
library, a record without a positive `begin` timestamp is rejected. Never logs or
echoes payloads.

The core fields follow Apache-2.0 licensed work of the python-roborock project.
"""

from dataclasses import asdict, dataclass, fields, replace
from datetime import UTC, datetime
from enum import IntEnum
from typing import Any, Final

from roborock import RoborockCleanType, RoborockFinishReason, RoborockStartType

# The robot lists its patrols among its cleans: video, pet and object patrol. The
# library has no name for the last.
PATROL_TYPES: Final = frozenset({5, 6, 10})


def is_patrol(raw_clean_type: int | None) -> bool:
    """Whether a record of this clean type is a patrol, which cleans nothing."""
    return raw_clean_type in PATROL_TYPES


class CleanRecordParseError(Exception):
    """The data is not a clean record.

    The message describes the shape, never the payload itself.
    """


@dataclass(frozen=True)
class CleanRecordDetail:
    """One finished clean: the library's `CleanRecord` plus the fields it drops.

    The parser and `from_dict` only return records with a positive `begin`.

    A field is None when the robot did not report it or sent an unusable value.
    The `raw_*` fields keep the codes as received, so a code the library does not
    list yet is not lost; the enum fields are derived from them.
    """

    begin: int | None = None
    end: int | None = None
    duration: int | None = None
    area: int | None = None
    error: int | None = None
    complete: int | None = None
    start_type: RoborockStartType | None = None
    clean_type: RoborockCleanType | None = None
    finish_reason: RoborockFinishReason | None = None
    dust_collection_status: int | None = None
    avoid_count: int | None = None
    wash_count: int | None = None
    map_flag: int | None = None
    cleaned_area: int | None = None
    clean_times: int | None = None
    manual_replenish: int | None = None
    dirty_replenish: int | None = None
    task_id: int | None = None
    extra_time: int | None = None
    sub_source: int | None = None
    wash_time: int | None = None
    clean_mop: int | None = None
    has_omission: int | None = None
    is_replenish: int | None = None
    area_ids: tuple[int, ...] | None = None
    raw_start_type: int | None = None
    raw_clean_type: int | None = None
    raw_finish_reason: int | None = None

    @property
    def area_m2(self) -> float | None:
        return _square_meters(self.area)

    @property
    def cleaned_area_m2(self) -> float | None:
        return _square_meters(self.cleaned_area)

    @property
    def begin_datetime(self) -> datetime | None:
        return _utc(self.begin)

    @property
    def end_datetime(self) -> datetime | None:
        return _utc(self.end)

    def to_dict(self) -> dict[str, object]:
        """Return a JSON-serializable dict, for the Store."""
        data = asdict(self)
        for name in _ENUM_FIELDS:
            if data[name] is not None:
                data[name] = data[name].value
        if self.area_ids is not None:
            data["area_ids"] = list(self.area_ids)
        return data

    @classmethod
    def from_dict(cls, data: object) -> "CleanRecordDetail":
        """Build a record from a dict made by `to_dict`.

        Unknown keys are ignored and unusable values become None, but data
        without a positive `begin` is rejected.
        """
        if not isinstance(data, dict):
            raise CleanRecordParseError("record is not an object")
        return _require_begin(cls._read(data))

    @classmethod
    def _read(cls, data: dict[str, object]) -> "CleanRecordDetail":
        # One type per field of the dataclass, which a dict cannot express.
        values: dict[str, Any] = {}
        for field in fields(cls):
            if field.name == "begin":
                values[field.name] = _timestamp(data.get(field.name))
            elif field.name == "area_ids":
                values[field.name] = _int_tuple(data.get(field.name))
            elif field.name not in _ENUM_FIELDS:
                values[field.name] = _int(data.get(field.name))
        for name, enum in _ENUM_FIELDS.items():
            values[name] = _enum(enum, values[f"raw_{name}"])
        return cls(**values)


_ENUM_FIELDS: dict[str, type[IntEnum]] = {
    "start_type": RoborockStartType,
    "clean_type": RoborockCleanType,
    "finish_reason": RoborockFinishReason,
}
# Reported per phase of a multi-phase clean, so they add up.
_SUMMED_FIELDS = (
    "duration",
    "area",
    "avoid_count",
    "wash_count",
    "cleaned_area",
    "wash_time",
)
# The first phase identifies the whole clean.
_FIRST_PHASE_FIELDS = ("begin", "start_type", "raw_start_type", "task_id")
_LEGACY_FIELDS = ("begin", "end", "duration", "area")


def _int(value: object) -> int | None:
    # Flags may arrive as booleans; they are stored as 0 or 1. Anything beyond
    # 64 bits is junk that Home Assistant could not save to the Store.
    if isinstance(value, int) and -(2**63) <= value < 2**63:
        return int(value)
    return None


def _timestamp(value: object) -> int | None:
    # A flag is not a point in time.
    return None if isinstance(value, bool) else _int(value)


def _require_begin(record: CleanRecordDetail) -> CleanRecordDetail:
    # The begin timestamp identifies a clean; without it, an answer such as `{}`
    # would pass for a record.
    if record.begin is None or record.begin <= 0:
        raise CleanRecordParseError("record has no valid begin timestamp")
    return record


def _int_tuple(value: object) -> tuple[int, ...] | None:
    if not isinstance(value, list):
        return None
    return tuple(item for item in map(_int, value) if item is not None)


def _enum(enum: type[IntEnum], code: int | None) -> IntEnum | None:
    if code is None:
        return None
    if any(member.value == code for member in enum):
        return enum(code)
    # Calling the enum with an unlisted code would log a warning.
    return enum["unknown"]


def _square_meters(area: int | None) -> float | None:
    return None if area is None else round(area / 1_000_000, 1)


def _utc(timestamp: int | None) -> datetime | None:
    # Like the library, 0 means "no time".
    if not timestamp:
        return None
    try:
        return datetime.fromtimestamp(timestamp, tz=UTC)
    except (OverflowError, OSError, ValueError):
        return None


def _from_wire(record: dict[str, object]) -> CleanRecordDetail:
    """Build a record from one record object sent by the robot."""
    raw_codes = {f"raw_{name}": record.get(name) for name in _ENUM_FIELDS}
    return CleanRecordDetail._read(record | raw_codes)


def _merge_phases(phases: list[dict[str, object]]) -> CleanRecordDetail:
    """Merge the phases of one clean; everything else comes from the last one."""
    records = [_from_wire(phase) for phase in phases]
    changes = {name: getattr(records[0], name) for name in _FIRST_PHASE_FIELDS}
    for name in _SUMMED_FIELDS:
        reported = [
            value for record in records if (value := getattr(record, name)) is not None
        ]
        changes[name] = _int(sum(reported)) if reported else None
    return replace(records[-1], **changes)


def _parse_legacy(values: list[object]) -> CleanRecordDetail:
    """Parse the old positional format: begin, end, duration, area, ..."""
    return _from_wire(dict(zip(_LEGACY_FIELDS, values, strict=False)))


def parse_record_response(response: object) -> CleanRecordDetail:
    """Parse a `get_clean_record` response.

    Accepts a record object, a one-item list holding it, a list with one object
    per phase of the clean, or the legacy list of numbers.
    """
    if isinstance(response, list) and len(response) == 1:
        response = response[0]
    if isinstance(response, dict):
        return _require_begin(_from_wire(response))
    if not isinstance(response, list):
        raise CleanRecordParseError("response is neither an object nor a list")
    if not response:
        raise CleanRecordParseError("response is an empty list")
    if any(isinstance(item, dict) for item in response):
        if not all(isinstance(item, dict) for item in response):
            raise CleanRecordParseError("response mixes record formats")
        return _require_begin(_merge_phases(response))
    return _require_begin(_parse_legacy(response))
