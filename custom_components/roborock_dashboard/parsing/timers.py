"""The schedules a V1 vacuum keeps, as it answers them.

``get_timer_summary`` lists their ids, ``get_timer_detail`` gives one of them,
``get_timezone`` the zone their times are in, and ``app_get_init_status`` tells where
the robot keeps them. What a schedule means is not read here. Compared with the app
plugin. Pure Python, no Home Assistant; nothing here logs anything, and no error holds
what the robot answered.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal

__all__ = [
    "MAX_ID_LENGTH",
    "MAX_TIMERS",
    "CleanTimer",
    "RobotInit",
    "TimerStatus",
    "TooManyTimers",
    "UnreadTimer",
    "parse_robot_init",
    "parse_timer_detail",
    "parse_timer_summary",
    "parse_timezone",
]

# How many schedules are read at most, one request each.
MAX_TIMERS: Final = 20
MAX_ID_LENGTH: Final = 64

type TimerStatus = Literal["on", "off", "disable"]


@dataclass(frozen=True)
class CleanTimer:
    """One schedule."""

    id: str
    status: TimerStatus
    cron: str
    method: str
    # As the robot gave them, also JSON as a text; ``None`` without any.
    params: object


@dataclass(frozen=True)
class UnreadTimer:
    """A schedule the robot has, in a shape we do not know."""

    id: str


@dataclass(frozen=True)
class RobotInit:
    """What we use of an ``app_get_init_status`` answer; ``None``: not told."""

    # In lower case.
    location: str | None
    # 0: the robot itself keeps its schedules.
    featureset: int | None


class TooManyTimers(ValueError):
    """The robot has more schedules than we read."""


def parse_timer_summary(response: object) -> tuple[str, ...]:
    """The ids of a ``get_timer_summary`` answer, empty when the robot has none.

    ``TooManyTimers`` for more than ``MAX_TIMERS``, ``ValueError`` for an answer that
    is no list of ids.
    """
    if not isinstance(response, list):
        raise ValueError("no list of schedules")
    ids = tuple(
        item
        for item in response
        if isinstance(item, str) and 1 <= len(item) <= MAX_ID_LENGTH
    )
    if len(set(ids)) != len(response):
        raise ValueError("no list of schedules")
    if len(ids) > MAX_TIMERS:
        raise TooManyTimers("too many schedules")
    return ids


def parse_timer_detail(
    timer_id: str, response: object
) -> CleanTimer | UnreadTimer | None:
    """The schedule of a ``get_timer_detail`` answer; ``None``: the robot has none.

    An answer of any other shape is an ``UnreadTimer``, so that a schedule we cannot
    read is never taken for one that is gone.
    """
    match response:
        case []:
            return None
        case [
            [
                str(found),
                "on" | "off" | "disable" as status,
                [str(cron), [str(method), *rest]],
            ]
        ] if found == timer_id and len(rest) <= 1:
            params = rest[0] if rest else None
            return CleanTimer(timer_id, status, cron, method, params)
    return UnreadTimer(timer_id)


def parse_timezone(response: object) -> str:
    """The zone of a ``get_timezone`` answer, else ``ValueError``.

    Whether it is a zone we know is not checked.
    """
    match response:
        case [str(zone)] if zone:
            return zone
    raise ValueError("no time zone")


def parse_robot_init(response: object) -> RobotInit:
    """The two facts of an ``app_get_init_status`` answer, each on its own.

    ``ValueError`` for an answer that is no such status.
    """
    match response:
        case {"local_info": dict(info)} | [{"local_info": dict(info)}]:
            location, featureset = info.get("location"), info.get("featureset")
            return RobotInit(
                location.lower() if isinstance(location, str) and location else None,
                # ``type``: a boolean is no number here.
                featureset if type(featureset) is int else None,
            )
    raise ValueError("no init status")
