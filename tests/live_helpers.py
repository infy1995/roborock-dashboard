"""Fake core coordinator, status trait and properties API for the live tests."""

from collections.abc import Callable
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

from homeassistant.components.roborock.models import get_device_info
from homeassistant.helpers.device_registry import DeviceInfo
from roborock import RoborockInCleaning, RoborockStateCode

from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEvent,
    CleanTimelineEventType,
    CleanTimelineField,
)
from tests.timeline_helpers import BASE


class FakeStatus:
    """Stands in for core's status trait (state, areas and update listeners).

    Like the library, a poll changes the values without calling the listeners
    of the trait (only device pushes do), so nothing here ever calls them; they
    are recorded to check that nobody relies on them.
    """

    def __init__(self, **values: Any) -> None:
        self.state: Any = None
        self.in_cleaning: Any = None
        self.clean_area: Any = None
        self.clean_time: Any = None
        self.battery: Any = None
        for name, value in values.items():
            setattr(self, name, value)
        self.callbacks: list[Callable[[], None]] = []

    def add_update_listener(self, callback: Callable[[], None]) -> Callable[[], None]:
        self.callbacks.append(callback)
        return lambda: self.callbacks.remove(callback)


def core_device_info(duid: str, name: str | None = None) -> DeviceInfo:
    """Build the device info of a vacuum with core's own function.

    It is the real ``DeviceInfo`` a core coordinator carries, so deprecated uses
    of it are reported in tests as they are in a running Home Assistant.
    """
    return get_device_info(
        SimpleNamespace(
            duid=duid,
            name=name or f"Vacuum {duid}",
            product=SimpleNamespace(model="roborock.vacuum.test"),
            device_info=SimpleNamespace(fv=None, sn=None),
        )
    )


class FakeCoordinator:
    """Stands in for core's coordinator: it notifies its listeners on updates."""

    def __init__(
        self,
        properties_api: SimpleNamespace,
        duid: str = "a",
        name: str | None = None,
    ) -> None:
        self.duid = duid
        self.device_info = core_device_info(duid, name)
        self.properties_api = properties_api
        self.last_update_success = True
        self.listeners: list[Callable[[], None]] = []
        self.unsubscribed = 0

    def async_add_listener(
        self, update_callback: Callable[[], None], context: Any = None
    ) -> Callable[[], None]:
        self.listeners.append(update_callback)

        def unsubscribe() -> None:
            self.unsubscribed += 1
            self.listeners.remove(update_callback)

        return unsubscribe

    def poll(self, **values: Any) -> None:
        """Read new status values and notify the listeners, as a core poll does."""
        for name, value in values.items():
            setattr(self.properties_api.status, name, value)
        for update_callback in list(self.listeners):
            update_callback()


def make_properties_api(
    status: FakeStatus | None = None, *, live: bool = True
) -> SimpleNamespace:
    """Return a fake ``properties_api`` whose command channel is an AsyncMock.

    ``live`` sets the "clean timeline" feature, which also allows reading the
    timelines of past cleans (``supports_history``).
    """
    return SimpleNamespace(
        status=status if status is not None else FakeStatus(),
        command=SimpleNamespace(send=AsyncMock(return_value={})),
        clean_summary=SimpleNamespace(records=None),
        device_features=SimpleNamespace(
            is_clean_time_line_supported=live,
            is_clean_history_time_line_supported=False,
        ),
    )


ACTIVE = {
    "in_cleaning": RoborockInCleaning.global_clean_not_complete,
    "state": RoborockStateCode.cleaning,
}
IDLE = {"in_cleaning": RoborockInCleaning.complete, "state": RoborockStateCode.charging}


def timeline_event(
    event_type: CleanTimelineEventType,
    time: int,
    values: dict[int, int] | None = None,
) -> CleanTimelineEvent:
    return CleanTimelineEvent(
        time=time, event_type=event_type, raw_type=int(event_type), values=values or {}
    )


def room_event(
    event_type: CleanTimelineEventType, room: int, time: int = BASE
) -> CleanTimelineEvent:
    return timeline_event(event_type, time, {CleanTimelineField.segment_id: room})


def make_timeline(count: int, begin: int = BASE, start: int = 0) -> CleanTimeline:
    """A timeline of ``count`` state-change events, times ``begin + start + i``."""
    return CleanTimeline(
        begin=begin,
        events=[
            timeline_event(CleanTimelineEventType.state_change, begin + start + i)
            for i in range(count)
        ],
    )
