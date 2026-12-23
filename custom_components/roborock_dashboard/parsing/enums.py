"""Enums for the Roborock V1 clean timeline (pure Python, no Home Assistant)."""

from enum import IntEnum


class CleanTimelineEventType(IntEnum):
    """Timeline event type (`i`), unknown codes map to `unknown`."""

    state_change = 11
    parameter_set = 21
    parameter_change = 22
    dust_collection_check = 23
    mop_wash_check = 24
    clean_start = 25
    error = 31
    segment_enter = 41
    segment_clean_start = 42
    segment_clean_end = 43
    carpet_first = 44
    carpet_mop_lift = 45
    carpet_chassis_lift = 46
    will_clean = 47
    return_to_self_clean = 51
    mop_wash_start = 52
    mop_wash_end = 53
    dust_collection_start = 54
    mop_attach = 55
    mop_detach = 56
    mop_change_end = 57
    supplement_clean_start = 61
    supplement_clean_end = 62
    segment_skipped = 63
    tidy_up = 64
    object_move = 65
    # Types 12 and 13 are hypotheses from observed data only: 12 closes the
    # clean task (field 121), 13 starts or resumes it (field 131). The names
    # may change if the vendor tables ever confirm other meanings.
    task_end = 12
    clean_resume = 13
    unknown = -1

    @classmethod
    def _missing_(cls, value: object) -> "CleanTimelineEventType":
        return cls.unknown


class CleanTimelineField(IntEnum):
    """Key of a value inside the event payload (`e`)."""

    battery = 1
    segment_id = 2
    fan_power = 3
    water_level = 4
    route_preference = 5
    repeat = 6
    action_status = 7
    old_state = 111
    new_state = 112
    change_source = 113
    parameter_source = 211
    suction_change_reason = 221
    mop_change_reason = 222
    start_type = 251
    clean_type = 252
    error_code = 311
    sub_error_code = 312
    room_type = 422
    dock_reason = 512
    mop_wash_mode = 521
    mop_wash_end_reason = 531
    dust_collection_reason = 542
    unknown = -1

    @classmethod
    def _missing_(cls, value: object) -> "CleanTimelineField":
        return cls.unknown


class CleanTimelineChangeSource(IntEnum):
    """Who caused a state change (field 113)."""

    other = 0
    app = 1
    voice = 2
    button = 3
    navigation = 4
    mcu = 5
    system = 6
    unknown = -1

    @classmethod
    def _missing_(cls, value: object) -> "CleanTimelineChangeSource":
        return cls.unknown
