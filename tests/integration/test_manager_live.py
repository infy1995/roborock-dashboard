import asyncio
import dataclasses
import logging
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from pytest_homeassistant.common import MockConfigEntry
from roborock import (
    RoborockDockErrorCode,
    RoborockErrorCode,
    RoborockInCleaning,
    RoborockStateCode,
)
from roborock.data.v1.v1_code_mappings import RoborockDockTypeCode
from roborock.device_features import RoborockDockFeatures
from roborock.exceptions import RoborockException

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard.activity import (
    is_clean_open,
    is_dock_busy,
)
from custom_components.roborock_dashboard.const import (
    DOMAIN,
    LIVE_STATE_SPACING_SECONDS,
)
from custom_components.roborock_dashboard.const import (
    LIVE_INTERVAL_SECONDS as INTERVAL,
)
from custom_components.roborock_dashboard.live import (
    DeviceRow,
    LiveClean,
    status_fields,
)
from custom_components.roborock_dashboard.live import current_room as _room_id
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import (
    CleanTimeline,
    CleanTimelineEventType,
    CleanTimelineParseError,
)
from custom_components.roborock_dashboard.source import LiveTimelineUnsupported
from tests.live_helpers import (
    ACTIVE,
    IDLE,
    FakeCoordinator,
    FakeStatus,
    core_device_info,
    make_properties_api,
    make_timeline,
    room_event,
)
from tests.timeline_helpers import BASE

PACKAGE = "custom_components.roborock_dashboard"
DUID = "duid-live-1234"
_LOGGER = logging.getLogger(__name__)
OPEN = RoborockInCleaning.global_clean_not_complete
DONE = RoborockInCleaning.complete


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


def make_manager(
    hass: HomeAssistant,
    status: FakeStatus | None = None,
    *,
    options: dict[str, Any] | None = None,
    live: bool = True,
) -> tuple[VacuumManager, FakeCoordinator, SimpleNamespace]:
    api = make_properties_api(status, live=live)
    core = FakeCoordinator(api, DUID)
    entry = MockConfigEntry(domain=DOMAIN, options=options or {})
    entry.add_to_hass(hass)
    return VacuumManager(hass, entry, core), core, api


@pytest.mark.parametrize("supported", [True, False])
async def test_dust_count_support_is_logged_once_per_vacuum(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture, supported: bool
) -> None:
    api = make_properties_api(FakeStatus(**IDLE))
    api.device_features.is_collect_dust_count_show_supported = supported
    core = FakeCoordinator(api, DUID)
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    manager = VacuumManager(hass, entry, core)
    await manager.async_start()
    core.poll()
    core.poll()
    await settle(hass)
    line = f"Vacuum ...1234 reports a count of dust emptyings: {supported}"
    assert caplog.messages.count(line) == 1
    assert DUID not in caplog.text
    await manager.async_stop()


def _docked(state: RoborockStateCode, in_cleaning: Any) -> SimpleNamespace:
    return SimpleNamespace(in_cleaning=in_cleaning, state=state)


DOCK_STATES = (
    RoborockStateCode.emptying_the_bin,
    RoborockStateCode.washing_the_mop,
    RoborockStateCode.washing_the_mop_2,
    RoborockStateCode.going_to_wash_the_mop,
    RoborockStateCode.docking,
    RoborockStateCode.returning_home,
)


@pytest.mark.parametrize(
    ("status", "expected"),
    [
        (SimpleNamespace(in_cleaning=DONE), False),
        (SimpleNamespace(in_cleaning=None), False),
        (SimpleNamespace(in_cleaning=OPEN), True),
        (
            SimpleNamespace(in_cleaning=RoborockInCleaning.zone_clean_not_complete),
            True,
        ),
        (
            SimpleNamespace(in_cleaning=RoborockInCleaning.segment_clean_not_complete),
            True,
        ),
        # Dock activities belong to a clean only while it is open.
        *((_docked(state, OPEN), True) for state in DOCK_STATES),
        *((_docked(state, DONE), False) for state in DOCK_STATES),
        # Idle, and a state the library does not know.
        (_docked(RoborockStateCode.charging, None), False),
        (_docked(RoborockStateCode.unknown, DONE), False),
        (_docked(RoborockStateCode.unknown, OPEN), True),
        (SimpleNamespace(in_cleaning=DONE, state=None), False),
        (SimpleNamespace(), False),
        (None, False),
    ],
)
def test_active_detection(status: Any, expected: bool) -> None:
    assert is_clean_open(status) is expected


def test_room_id_tracking() -> None:
    enter = CleanTimelineEventType.segment_enter
    start = CleanTimelineEventType.segment_clean_start
    end = CleanTimelineEventType.segment_clean_end
    timeline = CleanTimeline(None, [])
    assert _room_id(timeline) is None
    timeline.events.append(room_event(enter, 6))
    assert _room_id(timeline) == 6
    timeline.events.append(room_event(end, 7))  # another room's end changes nothing
    assert _room_id(timeline) == 6
    timeline.events.append(room_event(end, 6))
    assert _room_id(timeline) is None
    timeline.events.append(room_event(start, 9))
    assert _room_id(timeline) == 9
    timeline.events.append(room_event(enter, 4))  # the latest room wins
    assert _room_id(timeline) == 4
    timeline.events.append(room_event(end, 4))
    assert _room_id(timeline) is None


async def test_state_fields_come_from_status(hass: HomeAssistant) -> None:
    status = FakeStatus(**ACTIVE, battery=57, clean_area=23_456_000, clean_time=1234)
    manager, _, _ = make_manager(hass, status)
    assert not manager.live.active  # no update has handled the status yet
    await manager.async_start()
    await settle(hass)
    assert manager.live == LiveClean(
        active=True,
        supports_live=True,
        state="cleaning",
        battery=57,
        area_m2=23.5,
        duration_s=1234,
        clean_open=True,
        # The one setting every robot has that core does not tell in full.
        device_settings=(DeviceRow("robot", "dnd", "unasked", None, (), None),),
    )
    await manager.async_stop()


@pytest.mark.parametrize(
    "state",
    [
        RoborockStateCode.charging,
        RoborockStateCode.error,
        RoborockStateCode.cleaning,
    ],
)
@pytest.mark.parametrize("in_cleaning", [*RoborockInCleaning, None])
def test_clean_open_is_what_core_reports(state: Any, in_cleaning: Any) -> None:
    status = FakeStatus(state=state, in_cleaning=in_cleaning)
    fields = status_fields(status, False, False)
    # ``unknown`` too: what the library makes of a raw 4, a map being built.
    assert fields["clean_open"] is (in_cleaning not in (DONE, None))


@pytest.mark.parametrize(("value", "expected"), [(1, True), (0, False), (None, False)])
def test_returning_is_the_flag_core_s_start_goes_by(value: Any, expected: bool) -> None:
    status = FakeStatus(**IDLE, in_returning=value)
    assert status_fields(status, False, False)["returning"] is expected


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        ({"back_type": 4}, 4),
        ({"back_type": 0}, 0),
        ({"back_type": None}, None),
        ({}, None),
    ],
)
def test_back_type_says_why_the_robot_goes_to_the_dock(
    values: dict[str, Any], expected: int | None
) -> None:
    status = FakeStatus(**IDLE, **values)
    assert status_fields(status, False, False)["back_type"] == expected


VACUUM_UNKNOWN = RoborockErrorCode.unknown
DOCK_UNKNOWN = RoborockDockErrorCode.unknown


@pytest.mark.parametrize(
    ("error", "dock_error", "dock_type", "expected"),
    [
        (VACUUM_UNKNOWN, None, None, ("vacuum",)),
        (None, DOCK_UNKNOWN, None, ("dock",)),
        (RoborockErrorCode.none, DOCK_UNKNOWN, None, ("dock",)),
        (VACUUM_UNKNOWN, DOCK_UNKNOWN, None, ("vacuum", "dock")),
        (None, DOCK_UNKNOWN, RoborockDockTypeCode.unknown, ("dock",)),
        (None, DOCK_UNKNOWN, RoborockDockTypeCode.shell_3s_dock, ("dock",)),
        # As core's sensor, which has no value on a dock without errors.
        (None, DOCK_UNKNOWN, RoborockDockTypeCode.o0_dock, ()),
        # Not reported yet, no error and a known one.
        (None, None, None, ()),
        (RoborockErrorCode.none, RoborockDockErrorCode.ok, None, ()),
        (
            RoborockErrorCode.main_brush_jammed,
            RoborockDockErrorCode.water_empty,
            None,
            (),
        ),
    ],
)
def test_unknown_errors_are_named_by_whose_they_are(
    error: Any, dock_error: Any, dock_type: Any, expected: tuple[str, ...]
) -> None:
    status = FakeStatus(
        error_code=error, dock_error_status=dock_error, dock_type=dock_type
    )
    assert status_fields(status, False, False)["unknown_errors"] == expected


async def test_unknown_errors_are_pushed_and_logged_on_change(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, _ = make_manager(hass, FakeStatus(**IDLE))
    await manager.async_start()
    pushed: list[tuple[str, ...]] = []
    manager.add_live_listener(lambda live, _events: pushed.append(live.unknown_errors))
    line = "Errors of ...1234 the library does not know: "
    core.poll()
    assert line not in caplog.text

    core.poll(error_code=VACUUM_UNKNOWN)
    core.poll()
    core.poll(dock_error_status=DOCK_UNKNOWN)
    core.poll(error_code=None, dock_error_status=None)
    core.poll()

    assert pushed == [("vacuum",), ("vacuum", "dock"), ()]
    assert [m.removeprefix(line) for m in caplog.messages if m.startswith(line)] == [
        "vacuum",
        "vacuum, dock",
        "none",
    ]
    assert DUID not in caplog.text
    await manager.async_stop()


@pytest.mark.parametrize(("dock", "tray"), [(16, True), (42, True), (10, False)])
async def test_the_tray_of_the_dock_follows_the_library_s_dock_features(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture, dock: int, tray: bool
) -> None:
    manager, core, _ = make_manager(hass, FakeStatus(**IDLE))
    assert manager.live.dock_tray is False
    features = core.properties_api.device_features
    features.dock_features = RoborockDockFeatures.from_dock_type(
        RoborockDockTypeCode(dock)
    )
    await manager.async_start()
    assert manager.live.dock_tray is tray
    pushed: list[bool] = []
    manager.add_live_listener(lambda live, _events: pushed.append(live.dock_tray))
    # A poll that changes nothing does not notify.
    core.poll()
    assert pushed == []
    # The dock is known only after core's first update of the vacuum.
    features.dock_features = RoborockDockFeatures.from_dock_type(
        RoborockDockTypeCode(10 if tray else 16)
    )
    core.poll()
    assert manager.live.dock_tray is (not tray)
    # Only the tray changed, and it notified once; the next poll does not.
    assert pushed == [not tray]
    core.poll()
    assert pushed == [not tray]
    # Logged on change, never the id.
    line = "Dock of ...1234 has a cleaning tray: "
    assert [m.removeprefix(line) for m in caplog.messages if m.startswith(line)] == [
        str(tray),
        str(not tray),
    ]
    assert DUID not in caplog.text
    await manager.async_stop()


async def test_idle_robot_with_empty_status_has_empty_fields(
    hass: HomeAssistant,
) -> None:
    manager, _, _ = make_manager(hass, live=False)
    assert manager.live == LiveClean()
    assert manager.live.timeline.events == []


async def test_status_updates_change_the_live_fields(hass: HomeAssistant) -> None:
    manager, core, _ = make_manager(hass)
    await manager.async_start()
    core.poll(**ACTIVE, battery=80, clean_area=1_000_000, clean_time=60)
    assert manager.live.active is True
    assert (manager.live.battery, manager.live.area_m2) == (80, 1.0)
    assert (manager.live.duration_s, manager.live.state) == (60, "cleaning")
    await manager.async_stop()


async def test_start_subscribes_and_stop_unsubscribes(hass: HomeAssistant) -> None:
    manager, core, _ = make_manager(hass)
    await manager.async_start()
    assert len(core.listeners) == 1
    await manager.async_stop()
    assert core.listeners == []
    assert core.unsubscribed == 1


async def test_manager_subscribes_to_the_coordinator_not_the_status_trait(
    hass: HomeAssistant,
) -> None:
    manager, core, api = make_manager(hass)
    await manager.async_start()
    assert len(core.listeners) == 1
    assert api.status.callbacks == []
    await manager.async_stop()


async def test_stop_is_idempotent_and_safe_before_start(hass: HomeAssistant) -> None:
    manager, core, _ = make_manager(hass)
    await manager.async_stop()
    await manager.async_stop()
    await manager.async_start()  # a stopped manager never subscribes again
    assert core.listeners == []
    assert core.unsubscribed == 0

    other, other_core, _ = make_manager(hass)
    await other.async_start()
    await other.async_stop()
    await other.async_stop()
    assert other_core.unsubscribed == 1


async def test_update_after_stop_is_ignored(hass: HomeAssistant) -> None:
    manager, core, api = make_manager(hass)
    await manager.async_start()
    callback = core.listeners[0]
    await manager.async_stop()
    api.status.state = RoborockStateCode.cleaning
    callback()
    assert manager.live.state is None


async def test_status_errors_never_reach_core(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    manager, core, _ = make_manager(hass)
    await manager.async_start()

    def boom() -> None:
        raise RuntimeError("boom")

    monkeypatch.setattr(manager, "_schedule", boom)
    core.poll(**ACTIVE)  # does not raise
    assert "Status update of ...1234 ignored: RuntimeError" in caplog.text
    assert [r for r in caplog.records if r.levelno >= logging.WARNING] == []
    await manager.async_stop()


async def test_listener_removed_on_unsubscribe(hass: HomeAssistant) -> None:
    manager, _, _ = make_live_manager(
        hass, [make_timeline(1), make_timeline(2), make_timeline(3)]
    )
    first: list[Any] = []
    second: list[Any] = []
    remove = manager.add_live_listener(lambda *args: first.append(args))
    other = manager.add_live_listener(lambda *args: second.append(args))
    await manager.async_refresh_live(force=True)
    assert (len(first), len(second)) == (1, 1)

    remove()
    remove()  # removing twice is harmless
    await manager.async_refresh_live(force=True)
    assert (len(first), len(second)) == (1, 2)

    other()
    await manager.async_refresh_live(force=True)
    assert (len(first), len(second)) == (1, 2)


# --- live refresh -----------------------------------------------------------


class FakeSource:
    """A ``CleanDataSource`` serving queued timelines (or raising queued errors)."""

    supports_history = False
    supports_past_maps = False
    dock_has_tray = False

    def __init__(self, results: list[Any], *, supports_live: bool = True) -> None:
        self.supports_live = supports_live
        self.results = list(results)
        self.calls: list[CleanTimeline | None] = []
        self.gate: asyncio.Event | None = None
        self.cancelled = False

    def record_ids(self) -> list[int]:
        return []

    def watch_map_saves(self, callback: object) -> None:
        return None

    def lists_no_cleans(self) -> bool:
        return False

    async def live_timeline(self, current: CleanTimeline | None) -> CleanTimeline:
        self.calls.append(current)
        if self.gate is not None:
            try:
                await self.gate.wait()
            except asyncio.CancelledError:
                self.cancelled = True
                raise
        result = self.results.pop(0)
        if isinstance(result, BaseException):
            raise result
        return result


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """A controllable ``time`` for the throttle of the manager."""
    fake = SimpleNamespace(now=1000.0)
    fake.monotonic = lambda: fake.now
    monkeypatch.setattr(manager_module, "time", fake)
    return fake


def make_live_manager(
    hass: HomeAssistant,
    results: list[Any],
    status: FakeStatus | None = None,
    *,
    supports_live: bool = True,
    options: dict[str, Any] | None = None,
) -> tuple[VacuumManager, FakeCoordinator, FakeSource]:
    manager, core, _ = make_manager(hass, status, options=options)
    source = FakeSource(results, supports_live=supports_live)
    manager.source = source
    return manager, core, source


async def settle(hass: HomeAssistant) -> None:
    await hass.async_block_till_done(wait_background_tasks=True)


def record_all(manager: VacuumManager) -> list[tuple[LiveClean, tuple[Any, ...]]]:
    """Every notification, including the ones caused by status changes only."""
    calls: list[tuple[LiveClean, tuple[Any, ...]]] = []
    manager.add_live_listener(lambda live, events: calls.append((live, events)))
    return calls


def record(manager: VacuumManager) -> list[tuple[LiveClean, tuple[Any, ...]]]:
    """Only the notifications of a refresh: those that bring a new timeline."""
    calls: list[tuple[LiveClean, tuple[Any, ...]]] = []
    seen = [manager.live.timeline]

    def listener(live: LiveClean, events: tuple[Any, ...]) -> None:
        if live.timeline is not seen[0] and live.timeline.begin is not None:
            calls.append((live, events))
        seen[0] = live.timeline

    manager.add_live_listener(listener)
    return calls


async def test_polled_change_without_push_starts_refresh(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, [make_timeline(1)])
    await manager.async_start()
    core.poll(**ACTIVE)  # the status trait's own listeners are never called
    await settle(hass)
    assert source.calls == [None]
    assert manager.live.active is True
    await manager.async_stop()


class PolledCoordinator(DataUpdateCoordinator[None]):
    """Home Assistant's real coordinator with the attributes of core's one."""

    def __init__(self, hass: HomeAssistant, entry: MockConfigEntry) -> None:
        super().__init__(hass, _LOGGER, config_entry=entry, name="test")
        self.duid = DUID
        self.device_info = core_device_info(DUID)
        self.properties_api = make_properties_api()
        self.polled: dict[str, Any] = {}

    async def _async_update_data(self) -> None:
        """Poll like core: new status values, no status-trait notification."""
        for name, value in self.polled.items():
            setattr(self.properties_api.status, name, value)


async def test_real_data_update_coordinator_drives_the_manager(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    core = PolledCoordinator(hass, entry)
    manager = VacuumManager(hass, entry, core)
    source = FakeSource([make_timeline(2)])
    manager.source = source
    calls = record(manager)
    await manager.async_start()

    for name, value in ACTIVE.items():
        setattr(core.properties_api.status, name, value)
    core.async_set_updated_data(None)
    await settle(hass)
    assert len(calls) == 1
    assert len(manager.live.timeline.events) == 2

    await manager.async_stop()
    clock.now += 60
    core.async_set_updated_data(None)
    await settle(hass)
    assert len(source.calls) == 1


async def test_real_data_update_coordinator_poll_starts_the_refresh(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    core = PolledCoordinator(hass, entry)
    manager = VacuumManager(hass, entry, core)
    source = FakeSource([make_timeline(2)])
    manager.source = source
    await manager.async_start()

    core.polled = ACTIVE
    await core.async_refresh()
    await settle(hass)
    assert core.last_update_success
    assert source.calls == [None]
    assert len(manager.live.timeline.events) == 2
    await manager.async_stop()


async def test_status_update_triggers_refresh_when_active_and_supported(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    timeline = make_timeline(3)
    manager, core, source = make_live_manager(hass, [timeline])
    calls = record(manager)
    await manager.async_start()
    assert source.calls == []

    core.poll(**ACTIVE, battery=90, clean_area=2_000_000, clean_time=30)
    await settle(hass)

    assert source.calls == [None]
    assert manager.live.timeline is timeline
    assert manager.live.last_event is timeline.events[-1]
    assert (manager.live.battery, manager.live.area_m2) == (90, 2.0)
    assert len(calls) == 1
    live, fired = calls[0]
    assert live is manager.live
    assert fired == tuple(timeline.events)
    await manager.async_stop()


async def test_refresh_is_throttled(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(
        hass, [make_timeline(1), make_timeline(2)]
    )
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    clock.now += INTERVAL - 1.5
    core.poll(**ACTIVE)
    core.poll(**ACTIVE)
    await settle(hass)
    assert len(source.calls) == 1

    clock.now += 0.5  # one second of slack
    core.poll(**ACTIVE)
    await settle(hass)
    assert len(source.calls) == 2
    assert len(manager.live.timeline.events) == 2
    await manager.async_stop()


async def test_throttle_allows_poll_at_the_interval(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(
        hass,
        [make_timeline(1), make_timeline(2)],
    )
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    clock.now += INTERVAL - 0.01  # a core update a hair early still counts
    core.poll(**ACTIVE)
    await settle(hass)
    assert len(source.calls) == 2
    await manager.async_stop()


@pytest.mark.parametrize("old_option", [5, 120, 45.0])
async def test_old_interval_option_is_ignored(
    hass: HomeAssistant, clock: SimpleNamespace, old_option: float
) -> None:
    # The option was removed; an entry that still holds it reads every 15 s.
    manager, core, source = make_live_manager(
        hass,
        [make_timeline(1), make_timeline(2)],
        options={"live_refresh_seconds": old_option},
    )
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    clock.now += 10
    core.poll(**ACTIVE)
    await settle(hass)
    assert len(source.calls) == 1
    clock.now += 4.99
    core.poll(**ACTIVE)
    await settle(hass)
    assert len(source.calls) == 2
    await manager.async_stop()


async def test_no_request_when_not_supported(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, [], supports_live=False)
    await manager.async_start()
    core.poll(**ACTIVE)
    core.poll(**IDLE)
    await manager.async_refresh_live(force=True)
    await settle(hass)
    assert source.calls == []
    assert manager.live.supports_live is False
    await manager.async_stop()


async def test_no_request_when_idle(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, [])
    await manager.async_start()
    core.poll(**IDLE)
    core.poll(in_cleaning=None, state=None)
    await settle(hass)
    assert source.calls == []
    await manager.async_stop()


async def test_final_refresh_after_activity_ends(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(
        hass, [make_timeline(3), make_timeline(5)]
    )
    calls = record(manager)
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    core.poll(**IDLE)  # no time has passed: the final refresh is not throttled
    await settle(hass)
    assert len(source.calls) == 2
    assert [len(events) for _, events in calls] == [3, 2]
    assert manager.live.active is False
    await manager.async_stop()


async def test_final_refresh_follows_the_request_in_flight(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(
        hass, [make_timeline(3), make_timeline(5)]
    )
    source.gate = asyncio.Event()
    await manager.async_start()
    core.poll(**ACTIVE)
    await asyncio.sleep(0)
    core.poll(**ACTIVE)  # still in flight: nothing else is requested
    core.poll(**IDLE)
    assert len(source.calls) == 1

    source.gate.set()
    await settle(hass)
    assert len(source.calls) == 2  # no further status update was needed
    assert len(manager.live.timeline.events) == 5
    await manager.async_stop()


async def test_baseline_events_are_not_fired(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(
        hass, [make_timeline(10), make_timeline(12)], FakeStatus(**ACTIVE)
    )
    calls = record(manager)
    await manager.async_start()
    await settle(hass)
    assert source.calls == [None]
    assert len(calls) == 1
    assert calls[0][1] == ()
    assert len(manager.live.timeline.events) == 10
    assert manager.live.last_event is manager.live.timeline.events[-1]

    clock.now += INTERVAL
    core.poll(**ACTIVE)
    await settle(hass)
    assert source.calls[1] is calls[0][0].timeline
    assert [e.time for e in calls[1][1]] == [BASE + 10, BASE + 11]
    await manager.async_stop()


async def test_new_clean_fires_all_events_and_resets_baseline(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    other = BASE + 900
    manager, core, _ = make_live_manager(
        hass,
        [make_timeline(4), make_timeline(2, other), make_timeline(3, other)],
        FakeStatus(**ACTIVE),
    )
    calls = record(manager)
    await manager.async_start()
    assert calls[0][1] == ()

    clock.now += INTERVAL
    core.poll(**ACTIVE)
    await settle(hass)
    assert len(calls[1][1]) == 2  # a different begin: everything is new
    assert manager.live.timeline.begin == other

    clock.now += INTERVAL
    core.poll(**ACTIVE)
    await settle(hass)
    assert [e.time for e in calls[2][1]] == [other + 2]
    await manager.async_stop()


async def test_new_clean_starts_from_an_empty_timeline(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(
        hass, [make_timeline(5), make_timeline(5), make_timeline(2, BASE + 900)]
    )
    calls = record(manager)
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    core.poll(**IDLE)
    await settle(hass)
    assert source.calls[1] is not None  # the closing refresh is incremental

    clock.now += INTERVAL
    source.gate = asyncio.Event()
    core.poll(**ACTIVE)
    await asyncio.sleep(0)
    assert source.calls[2] is None
    assert manager.live.timeline.events == []
    assert manager.live.last_event is None
    source.gate.set()
    await settle(hass)
    assert len(manager.live.timeline.events) == 2
    assert len(calls[-1][1]) == 2
    await manager.async_stop()


async def test_room_id_follows_the_refreshed_timeline(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    enter = CleanTimelineEventType.segment_enter
    end = CleanTimelineEventType.segment_clean_end
    timeline = CleanTimeline(BASE, [room_event(enter, 6, BASE)])
    longer = CleanTimeline(BASE, [*timeline.events, room_event(end, 6, BASE + 5)])
    manager, core, _ = make_live_manager(hass, [timeline, longer])
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    assert manager.live.room_id == 6
    clock.now += INTERVAL
    core.poll(**ACTIVE)
    await settle(hass)
    assert manager.live.room_id is None
    await manager.async_stop()


async def test_forced_refresh_runs_while_idle_without_the_throttle(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, _, source = make_live_manager(hass, [make_timeline(1), make_timeline(2)])
    await manager.async_refresh_live()
    assert source.calls == []
    await manager.async_refresh_live(force=True)
    await manager.async_refresh_live(force=True)
    assert len(source.calls) == 2
    assert len(manager.live.timeline.events) == 2


async def test_stop_cancels_inflight_refresh_and_unsubscribes(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, [make_timeline(3)])
    calls = record(manager)
    source.gate = asyncio.Event()
    await manager.async_start()
    core.poll(**ACTIVE)
    await asyncio.sleep(0)
    assert len(source.calls) == 1

    await manager.async_stop()
    assert source.cancelled
    assert core.listeners == []
    assert calls == []

    # Stopped: no further request and no listener, even when asked.
    await manager.async_refresh_live(force=True)
    await settle(hass)
    assert len(source.calls) == 1
    assert calls == []


async def test_stop_before_start_finished_is_safe(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(
        hass, [make_timeline(3)], FakeStatus(**ACTIVE)
    )
    source.gate = asyncio.Event()
    await manager.async_start()  # does not wait for the baseline request
    await asyncio.sleep(0)
    await asyncio.sleep(0)
    assert len(source.calls) == 1  # the baseline request is in flight

    await manager.async_stop()
    assert source.cancelled
    assert core.listeners == []
    assert manager.live.timeline.events == []


async def test_cancelled_waiter_cancels_its_request(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, _, source = make_live_manager(hass, [make_timeline(3)])
    source.gate = asyncio.Event()
    waiter = hass.async_create_task(manager.async_refresh_live(force=True))
    await asyncio.sleep(0)
    await asyncio.sleep(0)
    waiter.cancel()
    with pytest.raises(asyncio.CancelledError):
        await waiter
    await asyncio.sleep(0)
    assert source.cancelled

    # The request slot is free again.
    source.gate = None
    await manager.async_refresh_live(force=True)
    assert len(source.calls) == 2
    assert len(manager.live.timeline.events) == 3


# --- failures ---------------------------------------------------------------


FAILURES = [
    RoborockException("SECRET-TOKEN-1f9d"),
    CleanTimelineParseError("field 'e' is not valid JSON"),
    TimeoutError("SECRET-TOKEN-1f9d"),
    LiveTimelineUnsupported("robot has no live clean timeline"),
]


@pytest.mark.parametrize("error", FAILURES, ids=lambda e: type(e).__name__)
async def test_failure_keeps_state_and_logs_once_at_debug(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    error: Exception,
) -> None:
    manager, core, source = make_live_manager(
        hass, [make_timeline(3), error, make_timeline(4)]
    )
    calls = record(manager)
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    before = manager.live
    caplog.clear()

    clock.now += INTERVAL
    core.poll(**ACTIVE, battery=44)
    await settle(hass)
    assert len(source.calls) == 2
    assert manager.live.timeline is before.timeline
    assert manager.live.last_event is before.last_event
    assert manager.live.battery == 44  # status fields still follow core
    assert len(calls) == 1  # no notification for a failed refresh
    failed = [r for r in caplog.records if "refresh of ...1234 failed" in r.message]
    assert [(r.levelno, r.getMessage()) for r in failed] == [
        (
            logging.DEBUG,
            f"Live timeline refresh of ...1234 failed: {type(error).__name__}",
        )
    ]
    assert [r for r in caplog.records if r.levelno >= logging.WARNING] == []
    assert "SECRET" not in caplog.text

    clock.now += 2 * INTERVAL  # a failed read is asked again later
    core.poll(**ACTIVE)
    await settle(hass)
    assert len(manager.live.timeline.events) == 4
    assert len(calls[1][1]) == 1  # only the event after the baseline
    await manager.async_stop()


async def test_failed_attempts_are_throttled(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(
        hass, [TimeoutError(), TimeoutError(), TimeoutError()]
    )
    await manager.async_start()
    for _ in range(3):
        clock.now += 4
        core.poll(**ACTIVE)
        await settle(hass)
    assert len(source.calls) == 1
    clock.now += 2 * INTERVAL
    core.poll(**ACTIVE)
    await settle(hass)
    assert len(source.calls) == 2
    await manager.async_stop()


async def test_failed_final_refresh_is_retried_only_after_the_throttle(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(
        hass, [make_timeline(2), TimeoutError(), make_timeline(4)]
    )
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    core.poll(**IDLE)
    await settle(hass)
    core.poll(**IDLE)
    await settle(hass)
    assert len(source.calls) == 2

    clock.now += 2 * INTERVAL  # the tail asks again, later after a failure
    core.poll(**IDLE)
    await settle(hass)
    assert len(manager.live.timeline.events) == 4
    await manager.async_stop()


async def test_failing_listener_does_not_break_the_refresh(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, _ = make_live_manager(hass, [make_timeline(2)])

    def broken(live: LiveClean, events: tuple[Any, ...]) -> None:
        raise RuntimeError("listener bug")

    manager.add_live_listener(broken)
    calls = record(manager)
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    assert len(calls) == 1
    assert "A live clean listener failed" in caplog.text
    await manager.async_stop()


async def test_request_in_flight_across_a_new_clean_is_dropped(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    other = BASE + 900
    manager, core, source = make_live_manager(
        hass, [make_timeline(5), make_timeline(2, other)]
    )
    calls = record(manager)
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    source.gate = asyncio.Event()
    core.poll(**IDLE)  # the final request of the first clean is held open
    await asyncio.sleep(0)
    assert len(source.calls) == 2

    clock.now += INTERVAL
    core.poll(**ACTIVE)  # a new clean starts meanwhile
    await asyncio.sleep(0)
    assert source.cancelled  # the old request is abandoned...
    assert source.calls[2] is None  # ...and the new clean asks from scratch
    assert manager.live.timeline.events == []

    before = len(calls)
    source.gate.set()
    await settle(hass)
    assert manager.live.timeline.begin == other
    assert len(manager.live.timeline.events) == 2
    assert [len(events) for _, events in calls[before:]] == [2]
    await manager.async_stop()


async def test_status_only_change_notifies_with_no_events(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, [])
    calls = record_all(manager)
    await manager.async_start()
    assert calls == []

    core.poll(**IDLE, battery=80)
    assert len(calls) == 1
    live, events = calls[0]
    assert (live.battery, live.state, events) == (80, "charging", ())

    core.poll(**IDLE, battery=80)  # nothing changed
    assert len(calls) == 1
    core.poll(battery=79)
    assert len(calls) == 2
    assert source.calls == []
    await manager.async_stop()


async def test_robot_without_live_support_still_gets_status_notifications(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, [], supports_live=False)
    calls = record_all(manager)
    await manager.async_start()
    core.poll(**ACTIVE, battery=50, clean_area=3_000_000, clean_time=12)
    core.poll(clean_time=13)
    await settle(hass)
    assert [(c[0].duration_s, c[1]) for c in calls] == [(12, ()), (13, ())]
    assert calls[-1][0].area_m2 == 3.0
    assert source.calls == []
    await manager.async_stop()


async def test_shrinking_timeline_with_the_same_begin_fires_everything(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, _ = make_live_manager(hass, [make_timeline(5), make_timeline(3)])
    calls = record(manager)
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    clock.now += INTERVAL
    core.poll(**ACTIVE, clean_time=5)
    await settle(hass)
    assert [len(events) for _, events in calls] == [5, 3]


class OddStatus:
    """A status whose attributes raise or have unexpected types."""

    state = object()  # no ``name``
    clean_time = "soon"

    @property
    def battery(self) -> int:
        raise RuntimeError("no battery")

    @property
    def in_cleaning(self) -> int:
        raise RuntimeError("no clean flag")

    @property
    def clean_area(self) -> int:
        raise RuntimeError("no area")


async def test_odd_status_objects_never_break_the_manager(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, _, _ = make_live_manager(hass, [make_timeline(2)], OddStatus())
    assert manager.live.active is False
    assert manager.live.state is None
    await manager.async_start()
    calls = record(manager)
    await manager.async_refresh_live(force=True)
    assert len(calls) == 1
    assert (manager.live.battery, manager.live.area_m2) == (None, None)
    assert manager.live.duration_s is None
    await manager.async_stop()


# --- the tail after a clean -------------------------------------------------

END = {"in_cleaning": DONE, "state": RoborockStateCode.returning_home}


def dock(state: Any) -> dict[str, Any]:
    """The status of a robot with no open clean in the given state."""
    return {"in_cleaning": DONE, "state": state}


async def end_of_clean(
    hass: HomeAssistant, results: list[Any]
) -> tuple[VacuumManager, FakeCoordinator, FakeSource]:
    """A manager that saw a clean start and end: two requests were made."""
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    core.poll(**ACTIVE)
    await settle(hass)
    core.poll(**END)
    await settle(hass)
    assert len(source.calls) == 2
    return manager, core, source


async def poll_after(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    core: FakeCoordinator,
    seconds: float,
    values: dict[str, Any],
) -> None:
    clock.now += seconds
    core.poll(**values)
    await settle(hass)


def timelines(count: int) -> list[CleanTimeline]:
    """Timelines of one clean that grow by an event with every request."""
    return [make_timeline(i + 1) for i in range(count)]


@pytest.mark.parametrize(
    ("status", "expected"),
    [
        *((SimpleNamespace(state=state), True) for state in DOCK_STATES),
        (SimpleNamespace(state=RoborockStateCode.attaching_the_mop), True),
        (SimpleNamespace(state=RoborockStateCode.detaching_the_mop), True),
        (SimpleNamespace(state=RoborockStateCode.back_to_dock_washing_duster), True),
        (SimpleNamespace(state=RoborockStateCode.charging), False),
        (SimpleNamespace(state=RoborockStateCode.cleaning), False),
        (SimpleNamespace(state=RoborockStateCode.unknown), False),
        (SimpleNamespace(state=None), False),
        (SimpleNamespace(state=[]), False),
        (SimpleNamespace(), False),
    ],
)
def test_dock_activity_detection(status: Any, expected: bool) -> None:
    assert is_dock_busy(status) is expected


async def test_tail_catches_events_after_cleaning_ends(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = await end_of_clean(
        hass, [make_timeline(3), make_timeline(4), make_timeline(5), make_timeline(6)]
    )
    calls = record(manager)
    emptying = dock(RoborockStateCode.emptying_the_bin)
    await poll_after(hass, clock, core, 5, emptying)
    assert len(source.calls) == 3  # a new state: read at once
    assert [e.time for e in calls[-1][1]] == [BASE + 4]
    await poll_after(hass, clock, core, 8, emptying)
    assert len(source.calls) == 3  # the same state: the throttle holds in the tail too
    # The interval from the closing read: the state read did not move it.
    await poll_after(hass, clock, core, INTERVAL - 13, emptying)
    assert len(source.calls) == 4
    assert [e.time for e in calls[-1][1]] == [BASE + 5]
    assert manager.live.active is False
    await manager.async_stop()


# --- a read on a new state of the robot ---------------------------------------

WASHING = {"in_cleaning": OPEN, "state": RoborockStateCode.washing_the_mop}
DUE_LINE = "Live timeline of ...1234 due: state {} -> {}"
STATE_WAITS = "Live timeline of ...1234: the state read waits ({})"


async def test_a_new_state_is_read_at_once_and_the_same_one_at_the_interval(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, source = make_live_manager(hass, timelines(3))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, 1, WASHING)
    assert len(source.calls) == 2
    assert DUE_LINE.format("cleaning", "washing_the_mop") in caplog.messages
    # The same state again: the interval holds.
    await poll_after(hass, clock, core, 10, WASHING)
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, INTERVAL - 11, WASHING)
    assert len(source.calls) == 3
    assert caplog.text.count("due: state") == 1
    assert DUID not in caplog.text
    await manager.async_stop()


@pytest.mark.parametrize(
    "values",
    [
        {"battery": 50},
        {"state": None},
        {"state": RoborockStateCode.unknown},
    ],
    ids=["battery", "no state", "unknown"],
)
async def test_no_state_change_reads_nothing(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    values: dict[str, Any],
) -> None:
    manager, core, source = make_live_manager(hass, timelines(2))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, 1, {**ACTIVE, **values})
    await poll_after(hass, clock, core, 1, ACTIVE)  # and back
    assert len(source.calls) == 1
    assert "due: state" not in caplog.text
    await manager.async_stop()


async def test_a_new_state_outside_a_clean_makes_nothing_due(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, source = make_live_manager(hass, [], FakeStatus(**IDLE))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, IDLE)
    await poll_after(hass, clock, core, 1, dock(RoborockStateCode.emptying_the_bin))
    assert source.calls == []
    assert "due: state" not in caplog.text
    assert manager._state_read_pending is False
    await manager.async_stop()


async def test_the_start_update_leaves_no_state_read_due(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, source = make_live_manager(hass, timelines(2), FakeStatus(**IDLE))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    assert DUE_LINE.format("charging", "cleaning") in caplog.messages
    assert len(source.calls) == 1
    # The start's read took it: the next update of the same state waits.
    await poll_after(hass, clock, core, LIVE_STATE_SPACING_SECONDS, ACTIVE)
    assert len(source.calls) == 1
    await manager.async_stop()


async def test_a_state_after_a_read_in_flight_is_read_as_it_ends(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, source = make_live_manager(hass, timelines(3))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    source.gate = asyncio.Event()
    clock.now += 1
    core.poll(**WASHING)
    await asyncio.sleep(0)
    clock.now += 1
    core.poll(**ACTIVE)  # another state while the washing read is in flight
    assert len(source.calls) == 2
    assert STATE_WAITS.format("the read in flight") in caplog.messages
    source.gate.set()
    await settle(hass)
    # Not the state of the read that ended: read at once, with no update.
    assert len(source.calls) == 3
    assert manager._state_read_pending is False
    await manager.async_stop()


async def test_the_same_state_again_waits_for_the_spacing(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, source = make_live_manager(hass, timelines(3))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    source.gate = asyncio.Event()
    clock.now += INTERVAL
    core.poll(**ACTIVE)  # the periodic read, in flight
    await asyncio.sleep(0)
    clock.now += 1
    core.poll(**WASHING)
    clock.now += 1
    core.poll(**ACTIVE)  # back to the state of the read in flight
    source.gate.set()
    await settle(hass)
    assert len(source.calls) == 2
    assert (
        STATE_WAITS.format("the spacing after a read of this state") in caplog.messages
    )
    await poll_after(hass, clock, core, 2.5, ACTIVE)
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 0.5, ACTIVE)  # 5 s after that read
    assert len(source.calls) == 3
    await manager.async_stop()


@pytest.mark.parametrize(
    ("blocker", "reason"),
    [
        ("_control_pending", "a control"),
        ("_dock_map_task", "the current map refresh"),
        ("_history_task", "the history request"),
        ("_photo_task", "the obstacle photo request"),
    ],
)
async def test_a_state_read_waits_and_abandons_nothing(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    blocker: str,
    reason: str,
) -> None:
    manager, core, source = make_live_manager(hass, timelines(2))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    request = hass.loop.create_future()
    setattr(manager, blocker, True if blocker == "_control_pending" else request)
    manager._history_started = clock.now + 1
    await poll_after(hass, clock, core, 1, WASHING)
    await poll_after(hass, clock, core, 1, WASHING)
    assert len(source.calls) == 1
    assert not request.cancelled()
    assert caplog.messages.count(STATE_WAITS.format(reason)) == 1
    setattr(manager, blocker, False if blocker == "_control_pending" else None)
    await poll_after(hass, clock, core, 1, WASHING)  # still due
    assert len(source.calls) == 2
    request.cancel()
    await manager.async_stop()


async def test_charging_gaps_between_dock_actions_do_not_end_the_tail(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    # The sequence seen on a Saros 10R after ``in_cleaning`` dropped.
    manager, core, source = await end_of_clean(hass, timelines(12))
    sequence = (
        (20, RoborockStateCode.charging),
        (20, RoborockStateCode.emptying_the_bin),
        (20, RoborockStateCode.charging),
        (50, RoborockStateCode.charging),
        (20, RoborockStateCode.attaching_the_mop),
        (20, RoborockStateCode.docking),
        (100, RoborockStateCode.charging),
    )
    for number, (seconds, state) in enumerate(sequence, start=3):
        await poll_after(hass, clock, core, seconds, dock(state))
        assert len(source.calls) == number
    await manager.async_stop()


async def test_long_dock_washing_keeps_the_tail_open(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = await end_of_clean(hass, timelines(13))
    for _ in range(8):
        await poll_after(hass, clock, core, 60, dock(RoborockStateCode.washing_the_mop))
    assert len(source.calls) == 10
    # A late poll that still finds the dock busy does not end the tail either.
    await poll_after(hass, clock, core, 200, dock(RoborockStateCode.washing_the_mop))
    await poll_after(hass, clock, core, 119, dock(RoborockStateCode.charging))
    await poll_after(hass, clock, core, INTERVAL, dock(RoborockStateCode.charging))
    await poll_after(hass, clock, core, INTERVAL, dock(RoborockStateCode.charging))
    assert len(source.calls) == 13  # still busy, still quiet, closing; then none
    await manager.async_stop()


async def test_tail_expires_with_one_closing_refresh_and_then_stops(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = await end_of_clean(hass, timelines(5))
    charging = dock(RoborockStateCode.charging)
    await poll_after(hass, clock, core, 60, charging)
    await poll_after(hass, clock, core, 59, charging)
    assert len(source.calls) == 4
    # 120 s of quiet: the closing request does not wait for the throttle.
    await poll_after(hass, clock, core, 1, charging)
    assert len(source.calls) == 5
    for _ in range(3):
        await poll_after(hass, clock, core, 60, charging)
    # A manual bin emptying later is not part of the clean.
    await poll_after(hass, clock, core, 60, dock(RoborockStateCode.emptying_the_bin))
    assert len(source.calls) == 5
    await manager.async_stop()


async def test_tail_quiet_period_counts_from_the_last_dock_activity(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = await end_of_clean(hass, timelines(6))
    charging = dock(RoborockStateCode.charging)
    await poll_after(hass, clock, core, 100, dock(RoborockStateCode.docking))
    await poll_after(hass, clock, core, 100, charging)
    await poll_after(hass, clock, core, 20, charging)  # 120 s after docking
    await poll_after(hass, clock, core, 60, charging)
    assert len(source.calls) == 5
    await manager.async_stop()


async def test_tail_has_a_hard_cap(hass: HomeAssistant, clock: SimpleNamespace) -> None:
    manager, core, source = await end_of_clean(hass, timelines(18))
    washing = dock(RoborockStateCode.washing_the_mop)
    for _ in range(14):
        await poll_after(hass, clock, core, 60, washing)
    await poll_after(hass, clock, core, 59, washing)
    assert len(source.calls) == 17
    await poll_after(hass, clock, core, 1, washing)  # 900 s: the closing request
    assert len(source.calls) == 18
    await poll_after(hass, clock, core, 60, washing)
    assert len(source.calls) == 18
    await manager.async_stop()


@pytest.mark.parametrize("state", [None, RoborockStateCode.unknown])
async def test_unknown_state_does_not_keep_the_tail_open(
    hass: HomeAssistant, clock: SimpleNamespace, state: Any
) -> None:
    manager, core, source = await end_of_clean(hass, timelines(4))
    await poll_after(hass, clock, core, 100, dock(state))
    await poll_after(hass, clock, core, 20, dock(state))
    await poll_after(hass, clock, core, 60, dock(state))
    assert len(source.calls) == 4
    await manager.async_stop()


async def test_dock_activity_without_a_clean_sends_nothing(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(
        hass, [], FakeStatus(**dock(RoborockStateCode.emptying_the_bin))
    )
    await manager.async_start()
    for state in (*DOCK_STATES, RoborockStateCode.charging):
        await poll_after(hass, clock, core, 60, dock(state))
    assert source.calls == []
    assert manager.live.active is False
    await manager.async_stop()


async def test_closing_refresh_follows_the_request_in_flight(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = await end_of_clean(hass, timelines(4))
    source.gate = asyncio.Event()
    clock.now += 60
    core.poll(**dock(RoborockStateCode.charging))
    await asyncio.sleep(0)
    clock.now += 60
    core.poll(**dock(RoborockStateCode.charging))  # the tail ends meanwhile
    assert len(source.calls) == 3
    source.gate.set()
    await settle(hass)
    assert len(source.calls) == 4
    await manager.async_stop()


async def test_failed_closing_refresh_is_not_retried(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = await end_of_clean(
        hass, [make_timeline(1), make_timeline(2), TimeoutError()]
    )
    await poll_after(hass, clock, core, 120, dock(RoborockStateCode.charging))
    await poll_after(hass, clock, core, 60, dock(RoborockStateCode.charging))
    assert len(source.calls) == 3
    await manager.async_stop()


async def test_new_clean_during_tail_starts_a_new_session(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    other = BASE + 900
    manager, core, source = await end_of_clean(
        hass,
        [
            make_timeline(3),
            make_timeline(4),
            *(make_timeline(i, other) for i in range(1, 5)),
        ],
    )
    calls = record(manager)
    await poll_after(hass, clock, core, 30, ACTIVE)
    assert source.calls[2] is None
    assert len(calls[-1][1]) == 1
    # The old tail is gone: past its end the new clean is still followed.
    await poll_after(hass, clock, core, 1000, ACTIVE)
    assert len(source.calls) == 4
    # Its own end opens a new tail.
    await poll_after(hass, clock, core, 1, END)
    await poll_after(hass, clock, core, 30, dock(RoborockStateCode.charging))
    assert len(source.calls) == 6
    await manager.async_stop()


async def test_stop_during_tail_is_clean(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = await end_of_clean(hass, timelines(3))
    update = core.listeners[0]
    source.gate = asyncio.Event()
    clock.now += 30
    core.poll(**dock(RoborockStateCode.emptying_the_bin))
    await asyncio.sleep(0)

    await manager.async_stop()
    assert source.cancelled
    assert core.listeners == []
    clock.now += 1000
    update()  # a late call from core
    await manager.async_refresh_live()
    await settle(hass)
    assert len(source.calls) == 3


# --- events already handled -------------------------------------------------


@pytest.mark.parametrize("started_mid_clean", [False, True])
async def test_same_begin_after_flap_does_not_refire(
    hass: HomeAssistant, clock: SimpleNamespace, started_mid_clean: bool
) -> None:
    status = FakeStatus(**(ACTIVE if started_mid_clean else IDLE))
    manager, core, source = make_live_manager(
        hass, [make_timeline(3), make_timeline(3), make_timeline(5)], status
    )
    calls = record(manager)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, INTERVAL, END)
    await poll_after(hass, clock, core, INTERVAL, ACTIVE)  # the same clean goes on
    assert source.calls[2] is None
    assert len(manager.live.timeline.events) == 5
    first = 0 if started_mid_clean else 3  # the baseline is silent
    assert [len(events) for _, events in calls] == [first, 0, 2]
    assert [e.time for e in calls[-1][1]] == [BASE + 3, BASE + 4]
    await manager.async_stop()


async def test_previous_clean_timeline_at_next_start_is_not_refired(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    other = BASE + 900
    manager, core, _ = await end_of_clean(
        hass,
        [
            make_timeline(3),
            make_timeline(4),
            make_timeline(4),  # the tail ends
            make_timeline(4),  # next clean: the robot still answers with the last
            CleanTimeline(None, []),  # then with nothing
            make_timeline(4),
            make_timeline(2, other),
        ],
    )
    calls = record(manager)
    await poll_after(hass, clock, core, 120, dock(RoborockStateCode.charging))
    for _ in range(4):
        await poll_after(hass, clock, core, 1000, ACTIVE)
    assert [len(events) for _, events in calls] == [0, 0, 0, 2]
    assert manager.live.timeline.begin == other
    await manager.async_stop()


async def test_shorter_timeline_after_a_flap_fires_everything(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, _ = await end_of_clean(
        hass, [make_timeline(5), make_timeline(5), make_timeline(3)]
    )
    calls = record(manager)
    await poll_after(hass, clock, core, INTERVAL, ACTIVE)
    assert len(calls[-1][1]) == 3
    await manager.async_stop()


async def test_manager_fills_room_names_and_notifies_on_room_change_only(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, api = make_manager(hass, FakeStatus(**IDLE))
    api.home = SimpleNamespace(
        current_map_data=SimpleNamespace(
            rooms=[SimpleNamespace(segment_id=16, raw_name="SecretKitchen")]
        )
    )
    await manager.async_start()
    assert manager.live.rooms == {16: "SecretKitchen"}

    calls: list[tuple[LiveClean, tuple[Any, ...]]] = []
    manager.add_live_listener(lambda live, events: calls.append((live, events)))
    caplog.clear()

    # Core update with unchanged rooms: no notification, no room log.
    core.poll(**IDLE)
    assert calls == []
    assert not any("Room names of" in r.getMessage() for r in caplog.records)

    # Core update with only rooms changed: one notification and one debug log.
    api.home.current_map_data.rooms = [
        SimpleNamespace(segment_id=16, raw_name="SecretKitchen"),
        SimpleNamespace(segment_id=17, raw_name="SecretHall"),
    ]
    core.poll(**IDLE)
    assert len(calls) == 1
    assert calls[0][0].rooms == {16: "SecretKitchen", 17: "SecretHall"}
    assert calls[0][1] == ()
    messages = [r.getMessage() for r in caplog.records if r.name.startswith(PACKAGE)]
    assert any("Room names of ...1234: 2" in m for m in messages)
    assert all("SecretKitchen" not in m and "SecretHall" not in m for m in messages)
    await manager.async_stop()


async def test_manager_logs_room_names_unavailable_on_error(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, _ = make_manager(hass, FakeStatus(**IDLE))

    def broken_rooms() -> dict[int, str]:
        raise RuntimeError("boom")

    manager.source.room_names = broken_rooms  # type: ignore[method-assign]
    await manager.async_start()
    assert manager.live.rooms == {}
    assert any(
        "Room names of ...1234 unavailable: RuntimeError" in r.getMessage()
        for r in caplog.records
    )

    caplog.clear()
    core.poll(**IDLE)
    assert not any(
        "Room names of ...1234 unavailable" in r.getMessage() for r in caplog.records
    )
    await manager.async_stop()


async def test_manager_keeps_room_names_when_the_map_cannot_be_read(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    manager, core, api = make_manager(hass, FakeStatus(**IDLE))
    rooms = [SimpleNamespace(segment_id=16, raw_name="SecretKitchen")]
    api.home = SimpleNamespace(current_map_data=SimpleNamespace(rooms=rooms))
    await manager.async_start()
    caplog.clear()

    api.home.current_map_data.rooms = 123
    core.poll(**IDLE)
    core.poll(**IDLE)
    assert manager.live.rooms == {16: "SecretKitchen"}
    messages = [r.getMessage() for r in caplog.records if r.name.startswith(PACKAGE)]
    assert [m for m in messages if "Room names of" in m] == [
        "Room names of ...1234 unavailable: TypeError"
    ]
    await manager.async_stop()


# --- the rhythm of the interval reads -----------------------------------------


async def test_reads_of_one_state_are_15_s_apart(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, timelines(4))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, 12, ACTIVE)
    assert len(source.calls) == 1
    await poll_after(hass, clock, core, 3, ACTIVE)  # 15 s after the first
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 15, ACTIVE)
    assert len(source.calls) == 3
    await manager.async_stop()


async def test_a_state_read_does_not_push_the_next_interval_read_away(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, timelines(5))
    await manager.async_start()
    read_at = []
    start = clock.now
    for seconds, values in ((0, ACTIVE), (8, WASHING), (7, WASHING), (15, WASHING)):
        before = len(source.calls)
        await poll_after(hass, clock, core, seconds, values)
        if len(source.calls) > before:
            read_at.append(clock.now - start)
    assert read_at == [0, 8, 15, 30]
    await manager.async_stop()


async def test_a_state_read_when_the_interval_read_is_due_sets_the_rhythm(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, timelines(5))
    await manager.async_start()
    read_at = []
    start = clock.now
    for seconds, values in ((0, ACTIVE), (16, WASHING), (6, WASHING), (9, WASHING)):
        before = len(source.calls)
        await poll_after(hass, clock, core, seconds, values)
        if len(source.calls) > before:
            read_at.append(clock.now - start)
    assert read_at == [0, 16, 31]
    await manager.async_stop()


async def test_an_interval_read_waits_5_s_after_any_read(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, timelines(4))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, 13, WASHING)  # a state read
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 2, WASHING)  # the interval is over
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 3, WASHING)  # 5 s after the state read
    assert len(source.calls) == 3
    await manager.async_stop()


async def test_the_first_state_read_of_a_clean_starts_the_rhythm(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, timelines(3), FakeStatus(**IDLE))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)  # a new state: a state read
    await poll_after(hass, clock, core, 6, ACTIVE)
    assert len(source.calls) == 1
    await poll_after(hass, clock, core, 9, ACTIVE)
    assert len(source.calls) == 2
    await manager.async_stop()


async def test_a_new_clean_does_not_wait_for_the_interval_of_the_previous_one(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    resting = dock(RoborockStateCode.charging)
    manager, core, source = make_live_manager(hass, timelines(4))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, 6, resting)  # the closing read
    assert len(source.calls) == 2
    # The next clean shows without a new state: no state read, and yet no wait.
    await poll_after(hass, clock, core, 6, {**resting, "in_cleaning": OPEN})
    assert len(source.calls) == 3
    await manager.async_stop()


async def test_an_abandoned_interval_read_does_not_hold_back_the_next(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, timelines(3))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    source.gate = asyncio.Event()
    clock.now += 15
    core.poll(**ACTIVE)  # the interval read, in flight
    await asyncio.sleep(0)
    clock.now += 1
    core.last_update_success = False
    core.poll(**ACTIVE)
    await settle(hass)
    assert source.cancelled
    source.gate = None
    core.last_update_success = True
    await poll_after(hass, clock, core, 1, ACTIVE)
    assert len(source.calls) == 3
    await manager.async_stop()


# --- after a read that failed -------------------------------------------------

AFTER_FAILED = (
    "Live timeline of ...1234: after a failed read the next one of the interval "
    "waits 30 s"
)


async def test_after_a_failed_read_the_next_interval_read_waits_twice_as_long(
    hass: HomeAssistant, clock: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    results: list[Any] = [TimeoutError(), TimeoutError(), *timelines(3)]
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    calls = []
    for seconds in (0, 15, 15, 15, 15, 15, 15):
        await poll_after(hass, clock, core, seconds, ACTIVE)
        calls.append(len(source.calls))
    # Every other update while reads fail, every update once one delivered.
    assert calls == [1, 1, 2, 2, 3, 4, 5]
    assert caplog.messages.count(AFTER_FAILED) == 1
    await manager.async_stop()


async def test_a_state_read_is_not_held_back_by_a_failed_read(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, [TimeoutError(), *timelines(1)])
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, 6, WASHING)
    assert len(source.calls) == 2
    await manager.async_stop()


async def test_an_outage_ends_the_wait_after_a_failed_read(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, [TimeoutError(), *timelines(1)])
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    core.last_update_success = False
    await poll_after(hass, clock, core, 1, ACTIVE)
    core.last_update_success = True
    await poll_after(hass, clock, core, 14, ACTIVE)
    assert len(source.calls) == 2
    await manager.async_stop()


async def test_a_new_clean_ends_the_wait_after_a_failed_read(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    resting = dock(RoborockStateCode.charging)
    results: list[Any] = [TimeoutError(), TimeoutError(), *timelines(1)]
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, 6, resting)  # the closing read fails
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 15, {**resting, "in_cleaning": OPEN})
    assert len(source.calls) == 3
    await manager.async_stop()


async def test_an_abandoned_interval_read_gives_the_rhythm_back(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, timelines(4))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    source.gate = asyncio.Event()
    clock.now += 15
    core.poll(**ACTIVE)  # the interval read, in flight
    await asyncio.sleep(0)
    clock.now += 1
    core.last_update_success = False
    core.poll(**ACTIVE)
    await settle(hass)
    assert source.cancelled
    source.gate = None
    core.last_update_success = True
    # Due from the read at 0, so this state read at 20 sets the rhythm.
    await poll_after(hass, clock, core, 4, WASHING)
    assert len(source.calls) == 3
    await poll_after(hass, clock, core, 10, WASHING)
    assert len(source.calls) == 3
    await manager.async_stop()


# --- reads around an action of the user ---------------------------------------

ACTION_LINE = "Live timeline of ...1234: the read after an action {}"
AGAIN_LINE = (
    "Live timeline of ...1234 due once more after an action: the place is not known"
)


def in_room(count: int, room: int | None) -> CleanTimeline:
    """The timeline of ``timelines`` with ``count`` events, the last in a room."""
    timeline = make_timeline(count)
    if room is not None:
        timeline.events[-1] = room_event(CleanTimelineEventType.segment_enter, room)
    return timeline


def quick_action_reads(monkeypatch: pytest.MonkeyPatch, seconds: float = 0) -> None:
    """The wait before the read after an action, on the event loop's real clock."""
    monkeypatch.setattr(manager_module, "ACTION_READ_DELAY_SECONDS", seconds)


async def read_in_the_slot(manager: VacuumManager) -> Any:
    """The read a control asks for, in the control slot as a control asks it."""
    async with asyncio.timeout(5):
        return await manager.async_control(manager.async_read_live_for_control)


async def flush() -> None:
    for _ in range(10):
        await asyncio.sleep(0)


async def test_a_control_s_read_delivers_and_leaves_the_rhythm(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    results = [in_room(1, 16), in_room(2, 17), *timelines(5)[2:]]
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    assert manager.live.room_id == 16
    clock.now += 11  # neither the interval nor a new state

    assert await read_in_the_slot(manager) is True

    assert manager.live.room_id == 17
    assert len(source.calls) == 2
    await settle(hass)
    assert len(source.calls) == 2
    # The interval still counts from the read at 0, 5 s after any read.
    await poll_after(hass, clock, core, 4, ACTIVE)
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 1, ACTIVE)
    assert len(source.calls) == 3
    await manager.async_stop()


async def test_a_control_s_read_takes_the_state_read_that_was_due(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, timelines(3))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)

    async def job() -> bool:
        core.poll(**WASHING)  # due while the control holds the slot
        return await manager.async_read_live_for_control()

    assert await manager.async_control(job) is True
    await settle(hass)

    assert len(source.calls) == 2
    await manager.async_stop()


@pytest.mark.parametrize("why", ["no live timeline", "no vacuum", "stopped"])
async def test_a_control_s_read_that_cannot_go_is_false(
    hass: HomeAssistant, clock: SimpleNamespace, why: str
) -> None:
    manager, core, source = make_live_manager(
        hass, timelines(2), supports_live=why != "no live timeline"
    )
    await manager.async_start()
    before = len(source.calls)
    if why == "no vacuum":
        core.last_update_success = False
    if why == "stopped":
        await manager.async_stop()

    assert await manager.async_read_live_for_control() is False

    assert len(source.calls) == before
    await manager.async_stop()


@pytest.mark.parametrize("why", ["a new clean", "an outage", "a stop"])
async def test_a_control_s_read_abandoned_publishes_nothing_old(
    hass: HomeAssistant, clock: SimpleNamespace, why: str
) -> None:
    results = [in_room(1, 16), in_room(2, 17), *timelines(3)]
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    got: list[bool] = []

    async def job() -> None:
        got.append(await manager.async_read_live_for_control())

    source.gate = asyncio.Event()
    waiting = asyncio.ensure_future(manager.async_control(job))
    await flush()
    assert len(source.calls) == 2
    calls = record(manager)
    if why == "a new clean":
        core.poll(**dock(RoborockStateCode.charging))
        core.poll(**ACTIVE)
    elif why == "an outage":
        core.last_update_success = False
        core.poll(**ACTIVE)
    else:
        await manager.async_stop()
    source.gate.set()
    source.gate = None
    async with asyncio.timeout(5):
        await waiting

    assert source.cancelled
    # The stop cancels the control itself, so its job says nothing more.
    assert got == ([] if why == "a stop" else [False])
    assert manager.live.room_id != 17
    assert all(live.room_id != 17 for live, _ in calls)
    await manager.async_stop()


async def test_a_control_s_read_cut_short_is_shown_but_false(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    cut = dataclasses.replace(in_room(2, 17), complete=False)
    results = [in_room(1, 16), cut, in_room(3, 18), in_room(4, 18)]
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    clock.now += 5

    assert await read_in_the_slot(manager) is False

    assert manager.live.room_id == 17
    # For the ordinary reads it delivered: the interval, not the 30 s of a failure.
    await poll_after(hass, clock, core, 10, ACTIVE)
    assert len(source.calls) == 3
    assert await read_in_the_slot(manager) is True
    await manager.async_stop()


async def test_a_control_s_read_of_the_clean_before_is_false(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    """An ignored answer names no place of this clean."""
    old = in_room(2, 16)
    manager, core, _ = make_live_manager(hass, [old] * 5)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, 1, END)
    seen = {"in_cleaning": DONE, "state": RoborockStateCode.segment_cleaning}
    await poll_after(hass, clock, core, 1, seen)
    await poll_after(hass, clock, core, 1, ACTIVE)

    assert await read_in_the_slot(manager) is False

    assert manager.live.room_id is None
    await manager.async_stop()


async def test_a_control_s_read_that_fails_is_false_after_one_that_delivered(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, _ = make_live_manager(hass, [in_room(1, 16), TimeoutError()])
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)

    assert await read_in_the_slot(manager) is False

    # The place of the read before stays shown; it is not confirmed.
    assert manager.live.room_id == 16
    await manager.async_stop()


async def test_a_read_follows_an_action_past_the_interval_and_the_spacing(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    quick_action_reads(monkeypatch, 0.05)
    results = [in_room(1, 16), in_room(2, 17), *timelines(4)[2:]]
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    clock.now += 3

    manager.note_action()
    await flush()
    assert len(source.calls) == 1  # not at once: the robot needs a moment
    await settle(hass)

    assert len(source.calls) == 2
    assert manager.live.room_id == 17
    assert "Live timeline of ...1234 due: after an action" in caplog.messages
    # The place is known: no second one, and the interval keeps its time.
    await poll_after(hass, clock, core, 5, ACTIVE)
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 7, ACTIVE)  # 15 s after the first
    assert len(source.calls) == 3
    assert AGAIN_LINE not in caplog.messages
    await manager.async_stop()


async def test_a_read_after_an_action_takes_the_place_of_the_interval_read_due(
    hass: HomeAssistant, clock: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    """One request for both; the next of the rhythm goes 15 s after it."""
    quick_action_reads(monkeypatch)
    results = [in_room(count, 16) for count in range(1, 5)]
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    clock.now += INTERVAL
    manager.note_action()
    await settle(hass)
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 5, ACTIVE)
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 10, ACTIVE)
    assert len(source.calls) == 3
    await manager.async_stop()


def test_the_read_after_an_action_waits_two_seconds() -> None:
    assert manager_module.ACTION_READ_DELAY_SECONDS == 2


async def test_without_a_place_exactly_one_more_read_goes_5_s_later(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    quick_action_reads(monkeypatch)
    manager, core, source = make_live_manager(hass, timelines(5))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    clock.now += 1
    manager.note_action()
    await settle(hass)
    assert len(source.calls) == 2
    # Core's read-back comes at once: it does not use the second read up.
    await poll_after(hass, clock, core, 1, ACTIVE)
    await poll_after(hass, clock, core, 3, ACTIVE)
    assert len(source.calls) == 2
    await poll_after(hass, clock, core, 1, ACTIVE)  # 5 s after that read
    assert len(source.calls) == 3
    assert caplog.messages.count(AGAIN_LINE) == 1
    # Still no place: the interval goes on from the read at 0 as before.
    await poll_after(hass, clock, core, 5, ACTIVE)
    assert len(source.calls) == 3
    await poll_after(hass, clock, core, 4, ACTIVE)
    assert len(source.calls) == 4
    assert caplog.messages.count(AGAIN_LINE) == 1
    await manager.async_stop()


async def test_a_place_that_came_meanwhile_leaves_no_second_read(
    hass: HomeAssistant, clock: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    quick_action_reads(monkeypatch)
    results = [*timelines(2), in_room(3, 17)]
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    clock.now += 1
    manager.note_action()
    await settle(hass)
    await poll_after(hass, clock, core, 2, WASHING)  # a state read
    assert len(source.calls) == 3
    await poll_after(hass, clock, core, 5, WASHING)
    assert len(source.calls) == 3
    await manager.async_stop()


async def test_a_second_action_replaces_the_waiting_read(
    hass: HomeAssistant, clock: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    quick_action_reads(monkeypatch, 0.1)
    results = [in_room(1, 16), in_room(2, 17), in_room(3, 18)]
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    clock.now += 1
    manager.note_action()
    await asyncio.sleep(0.05)
    manager.note_action()
    await settle(hass)

    assert len(source.calls) == 2
    assert manager._action_task is None
    await manager.async_stop()


async def test_the_read_after_an_action_waits_for_what_holds_the_slot(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    quick_action_reads(monkeypatch)
    results = [in_room(count, 16) for count in range(1, 5)]
    manager, core, source = make_live_manager(hass, results)
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    # A read in flight: the read after the action goes as it ends.
    source.gate = asyncio.Event()
    clock.now += INTERVAL
    core.poll(**ACTIVE)
    await flush()
    manager.note_action()
    await flush()
    assert len(source.calls) == 2
    assert ACTION_LINE.format("waits (the read in flight)") in caplog.messages
    source.gate.set()
    source.gate = None
    await settle(hass)
    assert len(source.calls) == 3
    # Another control: it goes as that one ends.
    gate = asyncio.Event()
    other = asyncio.ensure_future(manager.async_control(gate.wait, kind="another"))
    await flush()
    manager.note_action()
    await flush()
    assert len(source.calls) == 3
    assert ACTION_LINE.format("waits (a control)") in caplog.messages
    gate.set()
    await other
    await settle(hass)
    assert len(source.calls) == 4
    await manager.async_stop()


async def test_the_end_of_the_clean_drops_the_read_after_an_action(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    quick_action_reads(monkeypatch, 0.05)
    manager, core, source = make_live_manager(hass, timelines(4))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    clock.now += 1
    manager.note_action()
    core.poll(**END)  # its closing read goes
    await asyncio.sleep(0.1)
    await settle(hass)

    assert len(source.calls) == 2
    assert ACTION_LINE.format("dropped: the clean ended") in caplog.messages
    await manager.async_stop()


async def test_a_new_clean_drops_the_read_after_an_action(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An action in the dock's work after a clean, then the next clean begins."""
    quick_action_reads(monkeypatch, 0.05)
    manager, core, source = make_live_manager(hass, timelines(6))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    await poll_after(hass, clock, core, 1, END)
    clock.now += 1
    manager.note_action()  # its wait runs in the tail
    core.poll(**ACTIVE)
    assert ACTION_LINE.format("dropped: a new clean began") in caplog.messages
    await settle(hass)
    reads = len(source.calls)
    await asyncio.sleep(0.1)
    await settle(hass)

    assert len(source.calls) == reads
    assert "Live timeline of ...1234 due: after an action" not in caplog.messages
    await manager.async_stop()


async def test_an_action_without_a_clean_reads_nothing(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    quick_action_reads(monkeypatch)
    manager, _, source = make_live_manager(hass, timelines(1), FakeStatus(**IDLE))
    await manager.async_start()
    manager.note_action()
    await settle(hass)

    assert source.calls == []
    assert ACTION_LINE.format("dropped: no clean") in caplog.messages
    await manager.async_stop()


async def test_an_unload_leaves_no_read_after_an_action(
    hass: HomeAssistant, clock: SimpleNamespace
) -> None:
    manager, core, source = make_live_manager(hass, timelines(2))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    manager.note_action()
    task = manager._action_task
    assert task is not None
    await manager.async_stop()

    assert task.cancelled()
    assert manager._action_task is None
    manager.note_action()  # a stopped manager starts none
    assert manager._action_task is None
    assert len(source.calls) == 1


async def test_an_outage_keeps_the_read_after_an_action_due(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    quick_action_reads(monkeypatch)
    manager, core, source = make_live_manager(hass, timelines(5))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    source.gate = asyncio.Event()
    clock.now += 1
    manager.note_action()
    await flush()
    assert len(source.calls) == 2
    core.last_update_success = False
    core.poll(**ACTIVE)
    await settle(hass)
    assert source.cancelled
    assert (
        "Live timeline read of ...1234 abandoned: vacuum unavailable "
        "(the read after an action stays due)"
    ) in caplog.messages
    source.gate = None
    core.last_update_success = True
    await poll_after(hass, clock, core, 1, ACTIVE)
    assert len(source.calls) == 3
    # It is still the one after the action: without a place one more follows it.
    await poll_after(hass, clock, core, 4, ACTIVE)
    assert len(source.calls) == 3
    await poll_after(hass, clock, core, 1, ACTIVE)
    assert len(source.calls) == 4
    assert caplog.messages.count(AGAIN_LINE) == 1
    await manager.async_stop()


async def test_a_control_s_read_is_the_one_more_after_an_action(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A second skip asks the place itself, before core's next update."""
    quick_action_reads(monkeypatch)
    manager, core, source = make_live_manager(hass, timelines(5))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    clock.now += 1
    manager.note_action()
    await settle(hass)
    assert len(source.calls) == 2
    clock.now += 6

    assert await read_in_the_slot(manager) is True

    await settle(hass)
    assert len(source.calls) == 3
    await poll_after(hass, clock, core, 1, ACTIVE)
    await poll_after(hass, clock, core, 5, ACTIVE)
    assert len(source.calls) == 3
    assert AGAIN_LINE not in caplog.messages
    await manager.async_stop()


async def test_a_read_after_an_action_that_cannot_start_is_logged(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    quick_action_reads(monkeypatch)
    manager, core, _ = make_live_manager(hass, timelines(1))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)
    monkeypatch.setattr(manager, "_schedule", lambda: 1 / 0)
    manager.note_action()
    await settle(hass)

    assert ACTION_LINE.format("skipped: ZeroDivisionError") in caplog.messages
    monkeypatch.undo()
    await manager.async_stop()


async def test_an_action_whose_wait_cannot_start_raises_nothing(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The control that went through keeps its answer; the next read goes as usual."""
    manager, core, source = make_live_manager(hass, timelines(2))
    await manager.async_start()
    await poll_after(hass, clock, core, 0, ACTIVE)

    def broken(*_args: Any, **_kwargs: Any) -> None:
        raise ZeroDivisionError

    with monkeypatch.context() as patched:
        patched.setattr(manager.entry, "async_create_background_task", broken)
        manager.note_action()

    assert manager._action_task is None
    assert ACTION_LINE.format("not started: ZeroDivisionError") in caplog.messages
    await poll_after(hass, clock, core, INTERVAL, ACTIVE)
    assert len(source.calls) == 2
    await manager.async_stop()
