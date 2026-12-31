"""Fake core coordinator, status trait and properties API for the live tests."""

import asyncio
import time
from collections.abc import Awaitable, Callable
from types import SimpleNamespace
from typing import Any, Self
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


async def until(what: Callable[[], object]) -> None:
    """Wait for something that takes a thread or a timer, not only turns of the loop.

    In real time, by a thread of its own: a frozen clock stops the timers of the loop.
    """
    for _ in range(5000):
        if what():
            return
        await asyncio.to_thread(time.sleep, 0.001)
    raise AssertionError("waited in vain")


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
        duid_slug: Any = None,
    ) -> None:
        self.duid = duid
        # Core's slug of the device id, the first part of its unique ids.
        self.duid_slug = duid if duid_slug is None else duid_slug
        self.device_info = core_device_info(duid, name)
        self.properties_api = properties_api
        self.last_update_success = True
        self.listeners: list[Callable[[], None]] = []
        self.unsubscribed = 0
        # How often a refresh was asked for (core's read-back after a control).
        self.refreshes = 0
        # How often core's own refresh was run (a client's state refresh), and
        # what it does as it runs (a held read, a new state, a failure).
        self.full_refreshes = 0
        self.on_refresh: Callable[[], Awaitable[None]] | None = None

    async def async_request_refresh(self) -> None:
        self.refreshes += 1

    async def async_refresh(self) -> None:
        """Core's ``async_refresh``: counted; ``on_refresh`` may hold or change it."""
        self.full_refreshes += 1
        if self.on_refresh is not None:
            await self.on_refresh()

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


def set_update_success(coordinator: Any, ok: bool) -> None:
    """End a core update as succeeded or failed, as core's coordinator does.

    Its listeners are called after every success and on the flip to a failure,
    never on a failure that follows a failure. Takes a ``FakeCoordinator`` or
    the ``Mock`` of the entity tests (both keep the listeners in ``listeners``).
    """
    was_ok = coordinator.last_update_success
    coordinator.last_update_success = ok
    if ok or was_ok:
        for update_callback in list(coordinator.listeners):
            update_callback()


def make_properties_api(
    status: FakeStatus | None = None,
    *,
    live: bool = True,
    maps: SimpleNamespace | None = None,
    home: SimpleNamespace | None = None,
) -> SimpleNamespace:
    """Return a fake ``properties_api`` whose command channel is an AsyncMock.

    ``live`` sets the "clean timeline" feature, which also allows reading the
    timelines of past cleans (``supports_history``). ``maps`` and ``home`` are
    core's map traits, left out when not given.
    """
    api = SimpleNamespace(
        status=status if status is not None else FakeStatus(),
        command=SimpleNamespace(send=AsyncMock(return_value={})),
        clean_summary=SimpleNamespace(records=None, clean_count=None, clean_time=None),
        device_features=SimpleNamespace(
            is_clean_time_line_supported=live,
            is_clean_history_time_line_supported=False,
        ),
    )
    if maps is not None:
        api.maps = maps
    if home is not None:
        api.home = home
    return api


def map_traits(
    current: object, names: dict[int, object] | None = None
) -> dict[str, SimpleNamespace]:
    """Return core's map traits as ``make_properties_api`` takes them.

    ``current`` is the current map flag, ``names`` the name of each known map.
    """
    return {
        "maps": SimpleNamespace(current_map=current),
        "home": SimpleNamespace(
            home_map_info={
                flag: SimpleNamespace(name=name) for flag, name in (names or {}).items()
            }
        ),
    }


ACTIVE = {
    "in_cleaning": RoborockInCleaning.global_clean_not_complete,
    "state": RoborockStateCode.cleaning,
}
IDLE = {"in_cleaning": RoborockInCleaning.complete, "state": RoborockStateCode.charging}


class NewerState(int):
    """A state as a newer library gives it: a code with a name, unknown to ours."""

    name: str

    def __new__(cls, code: int, name: str) -> Self:
        state = super().__new__(cls, code)
        state.name = name
        return state

    def __repr__(self) -> str:
        return self.name


# The states that python-roborock names in Home Assistant 2027.1.
NEWER_STATES = (
    NewerState(37, "dancing_mode"),
    NewerState(38, "sorting_items"),
    NewerState(39, "remote_control_to_pick_up"),
    NewerState(41, "retracting_the_arm"),
)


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
