"""The selects of the dock's settings, on the simulated vacuum.

What they show and offer, exactly what the robot gets for each option, that nothing
goes without a call of the action, who may change a setting, and what a caller is told
when it did not go through.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import replace
from pathlib import Path
from typing import Any, cast

import pytest
from homeassistant.auth.const import GROUP_ID_READ_ONLY, GROUP_ID_USER
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import (
    ATTR_ENTITY_ID,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    EntityCategory,
)
from homeassistant.core import Context, HomeAssistant, State
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util.async_ import create_eager_task
from pytest_homeassistant.common import MockConfigEntry, mock_restore_cache
from roborock import RoborockInCleaning
from roborock.data.v1.v1_code_mappings import (
    RoborockDockTypeCode,
    RoborockStateCode,
)

from custom_components.roborock_dashboard import manager as manager_module
from custom_components.roborock_dashboard import select
from custom_components.roborock_dashboard.const import (
    CONF_CHANGE_CAMERA_SETTINGS,
    CONF_CHANGE_DEVICE_SETTINGS,
    DOMAIN,
)
from custom_components.roborock_dashboard.control import ControlResult
from custom_components.roborock_dashboard.manager import (
    VacuumManager,
    async_get_managers,
)
from custom_components.roborock_dashboard.parsing.device_settings import (
    DEVICE_SETTINGS,
    DeviceValues,
)
from custom_components.roborock_dashboard.util import short_id
from tests.entity_helpers import entity_id
from tests.parsing.test_device_settings import SAROS_10R
from tests.sim.commands import WRITES
from tests.sim.core import Simulated
from tests.sim.vacuum import SimulatedVacuum

BIN, WHEN, HOW = "dust_collection_switch", "smart_wash", "wash_towel_mode"
KEYS = (BIN, WHEN, HOW)
OPTIONS = {
    BIN: ["never", "after_clean", "during_clean"],
    WHEN: ["after_room", *(f"every_{n}_min" for n in (10, 15, 20, 25))],
    HOW: ["automatic", "low", "medium", "high"],
}
# What the simulated robot has at the start.
AT_START = {BIN: "during_clean", WHEN: "after_room", HOW: "automatic"}
# Every option and exactly what the robot gets for it; its interval is 1200 s.
CHANGES: list[tuple[str, str, str, dict[str, int]]] = [
    *(
        (BIN, option, "set_dust_collection_switch_status", {"status": code})
        for option, code in (("never", 0), ("after_clean", 1), ("during_clean", 2))
    ),
    (
        WHEN,
        "after_room",
        "set_smart_wash_params",
        {"smart_wash": 1, "wash_interval": 1200},
    ),
    *(
        (
            WHEN,
            f"every_{minutes}_min",
            "set_smart_wash_params",
            {"smart_wash": 0, "wash_interval": minutes * 60},
        )
        for minutes in (10, 15, 20, 25)
    ),
    *(
        (HOW, option, "set_wash_towel_mode", {"wash_mode": code})
        for option, code in (("automatic", 10), ("low", 0), ("medium", 1), ("high", 2))
    ),
]
ADMINS = {CONF_CHANGE_DEVICE_SETTINGS: "admins"}
only_admins = pytest.mark.parametrize("simulated_options", [ADMINS])
enabled = pytest.mark.usefixtures("entity_registry_enabled_by_default")


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum() -> SimulatedVacuum:
    return SimulatedVacuum().with_dock()


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, "custom_components.roborock_dashboard")


@pytest.fixture(autouse=True)
def no_spacing(monkeypatch: pytest.MonkeyPatch) -> None:
    """The clock is frozen: the time between two controls would never pass."""
    monkeypatch.setattr(manager_module, "CONTROL_SPACING_SECONDS", 0)


def manager_of(hass: HomeAssistant) -> VacuumManager:
    [manager] = async_get_managers(hass)
    return manager


def id_of(hass: HomeAssistant, key: str) -> str:
    found = entity_id(hass, "select", manager_of(hass).duid, key)
    assert found is not None
    return found


def state_of(hass: HomeAssistant, key: str) -> State:
    state = hass.states.get(id_of(hass, key))
    assert state is not None
    return state


def writes(simulated: Simulated) -> list[tuple[str, Any]]:
    return [item for item in simulated.vacuum.sent if item[0] in WRITES]


async def choose(
    hass: HomeAssistant, key: str, option: str, user_id: str | None = None
) -> None:
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: id_of(hass, key), "option": option},
        blocking=True,
        context=Context(user_id=user_id),
    )


async def let_run() -> None:
    for _ in range(20):
        await asyncio.sleep(0)


async def test_registered_disabled_on_the_device_of_core(
    hass: HomeAssistant, simulated: Simulated, caplog: pytest.LogCaptureFixture
) -> None:
    registry = er.async_get(hass)
    duid = manager_of(hass).duid
    [device] = dr.async_get(hass).async_get_devices(identifiers={("roborock", duid)})
    for key in KEYS:
        found = registry.async_get(id_of(hass, key))
        assert found is not None
        assert found.unique_id == f"{DOMAIN}_{duid}_{key}"
        assert found.device_id == device.id
        assert found.entity_category is EntityCategory.CONFIG
        assert found.disabled_by is er.RegistryEntryDisabler.INTEGRATION
        assert hass.states.get(found.entity_id) is None
    line = f"Selects of {short_id(duid)}: {', '.join(KEYS)}"
    assert line in [r.getMessage() for r in caplog.get_records("setup")]


def vacuum_with_dock(dock_type: int) -> SimulatedVacuum:
    vacuum = SimulatedVacuum()
    vacuum.status.dock_type = RoborockDockTypeCode(dock_type)
    return vacuum


@pytest.mark.parametrize(
    ("simulated_vacuum", "keys"),
    [(vacuum_with_dock(0), []), (vacuum_with_dock(1), [BIN])],
    ids=["charges only", "empties only"],
)
async def test_only_the_settings_the_dock_has(
    hass: HomeAssistant,
    simulated: Simulated,
    keys: list[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    duid = manager_of(hass).duid
    assert [key for key in KEYS if entity_id(hass, "select", duid, key)] == keys
    line = f"Selects of {short_id(duid)}: {', '.join(keys) or 'none'}"
    assert line in [r.getMessage() for r in caplog.get_records("setup")]


def forget_values(simulated: Simulated, keys: tuple[str, ...]) -> None:
    """Core without these values, as after a first refresh that failed."""
    api = simulated.coordinator.properties_api
    if BIN in keys:
        api.status.auto_dust_collection = None
    if WHEN in keys:
        api.smart_wash_params.smart_wash = None
    if HOW in keys:
        api.wash_towel_mode.wash_mode = None


@enabled
@pytest.mark.parametrize("first", [(), (BIN,)], ids=["none at first", "one at first"])
async def test_a_value_that_comes_later_brings_its_select(
    hass: HomeAssistant,
    simulated: Simulated,
    first: tuple[str, ...],
    caplog: pytest.LogCaptureFixture,
) -> None:
    ids = {key: id_of(hass, key) for key in KEYS}
    later = tuple(key for key in KEYS if key not in first)

    def states() -> dict[str, str]:
        return {key: hass.states.get(ids[key]).state for key in KEYS}

    assert await hass.config_entries.async_unload(simulated.entry.entry_id)
    forget_values(simulated, later)
    caplog.clear()
    assert await hass.config_entries.async_setup(simulated.entry.entry_id)
    await hass.async_block_till_done()
    manager = manager_of(hass)
    line = f"Selects of {short_id(manager.duid)}: "
    assert states() == {
        key: AT_START[key] if key in first else STATE_UNAVAILABLE for key in KEYS
    }
    assert line + (", ".join(first) or "none") in caplog.messages

    # One comes with an update, the others with the next, and none twice.
    before = len(simulated.vacuum.sent)
    simulated.coordinator.properties_api.smart_wash_params.smart_wash = 1
    simulated.coordinator.async_update_listeners()
    await hass.async_block_till_done()
    assert line + WHEN in caplog.messages
    assert simulated.vacuum.sent[before:] == []
    assert states() == {
        key: AT_START[key] if key in {*first, WHEN} else STATE_UNAVAILABLE
        for key in KEYS
    }
    for _ in range(2):
        await simulated.coordinator.async_refresh()
        await hass.async_block_till_done()
    assert states() == AT_START
    assert sum(m.startswith(line) for m in caplog.messages) == 3

    # The listener goes with the entry, and a reload has them all at once.
    assert await hass.config_entries.async_reload(simulated.entry.entry_id)
    await hass.async_block_till_done()
    assert manager._listeners == []
    assert states() == AT_START
    assert line + ", ".join(KEYS) in caplog.messages
    assert "does not generate unique IDs" not in caplog.text
    assert "A live clean listener failed" not in caplog.text
    assert writes(simulated) == []


@enabled
async def test_no_select_is_added_while_the_entry_unloads(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    entry = cast(MockConfigEntry, simulated.entry)
    assert await hass.config_entries.async_unload(entry.entry_id)
    forget_values(simulated, KEYS)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    entry.mock_state(hass, ConfigEntryState.UNLOAD_IN_PROGRESS)
    await simulated.coordinator.async_refresh()
    await hass.async_block_till_done()
    entry.mock_state(hass, ConfigEntryState.LOADED)
    assert {state_of(hass, key).state for key in KEYS} == {STATE_UNAVAILABLE}


async def test_a_select_takes_the_value_of_the_moment_it_is_added(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    manager = manager_of(hass)
    [device] = dr.async_get(hass).async_get_devices(
        identifiers={("roborock", manager.duid)}
    )
    entity = select.DockSettingSelect(manager, HOW, device)
    assert entity.current_option == "automatic"
    rows = tuple(
        replace(row, value="1") if row.key == HOW else row
        for row in manager.live.device_settings
    )
    manager.live = replace(manager.live, device_settings=rows)

    await entity.async_added_to_hass()
    entity._call_on_remove_callbacks()

    assert entity.current_option == "medium"


def test_every_option_of_the_table_has_a_name() -> None:
    values = DeviceValues(smart_wash=1, wash_interval=1200, wash_mode=10, dust_switch=2)
    assert {
        setting.key: set(setting.options(SAROS_10R, values))
        for setting in DEVICE_SETTINGS
        if setting.key in KEYS
    } == {key: set(names) for key, names in select.SETTINGS.items()}


@enabled
async def test_values_and_options(hass: HomeAssistant, simulated: Simulated) -> None:
    for key in KEYS:
        state = state_of(hass, key)
        assert state.state == AT_START[key]
        assert state.attributes["options"] == OPTIONS[key]


@enabled
@pytest.mark.parametrize(("key", "option", "command", "params"), CHANGES)
async def test_what_the_robot_gets(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    hass: HomeAssistant,
    simulated: Simulated,
    key: str,
    option: str,
    command: str,
    params: dict[str, int],
) -> None:
    await choose(hass, key, option)

    assert writes(simulated) == [(command, params)]
    # Shown at once, before core reads it back.
    assert state_of(hass, key).state == option
    await hass.async_block_till_done()
    assert state_of(hass, key).state == option
    assert writes(simulated) == [(command, params)]


@enabled
async def test_a_change_made_elsewhere_shows(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    simulated.vacuum.smart_wash = {"smart_wash": 0, "wash_interval": 900}
    simulated.vacuum.status.auto_dust_collection = 0
    await simulated.coordinator.async_refresh()
    await hass.async_block_till_done()

    assert state_of(hass, WHEN).state == "every_15_min"
    assert state_of(hass, BIN).state == "never"
    assert writes(simulated) == []


@enabled
async def test_nothing_is_sent_without_a_call(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    # As after a restart: Home Assistant kept other states than the robot has.
    ids = {key: id_of(hass, key) for key in KEYS}
    assert await hass.config_entries.async_unload(simulated.entry.entry_id)
    mock_restore_cache(hass, [State(ids[key], OPTIONS[key][1]) for key in KEYS])
    assert await hass.config_entries.async_setup(simulated.entry.entry_id)
    await hass.async_block_till_done()
    await simulated.coordinator.async_refresh()
    assert await hass.config_entries.async_reload(simulated.entry.entry_id)
    await hass.async_block_till_done()
    await simulated.coordinator.async_refresh()
    await hass.async_block_till_done()

    assert {key: state_of(hass, key).state for key in KEYS} == AT_START
    assert writes(simulated) == []


@enabled
async def test_unavailable_with_the_vacuum(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    simulated.coordinator.last_update_success = False
    simulated.coordinator.async_update_listeners()
    await hass.async_block_till_done()
    assert {state_of(hass, key).state for key in KEYS} == {STATE_UNAVAILABLE}

    simulated.coordinator.last_update_success = True
    simulated.coordinator.async_update_listeners()
    await hass.async_block_till_done()
    assert {key: state_of(hass, key).state for key in KEYS} == AT_START


@enabled
@pytest.mark.parametrize(
    ("value", "options", "state", "shown"),
    [
        # Core has no value: the card has no such row.
        (None, (), STATE_UNKNOWN, []),
        # A value that has no name here is never shown as another one.
        ("8", (), STATE_UNKNOWN, []),
        ("8", ("0", "1"), STATE_UNKNOWN, ["low", "medium"]),
        # The robot offers no choice for it, as a dock with one way to wash.
        ("1", (), "medium", ["medium"]),
        # An option that is gone, and one that has no name.
        ("1", ("0", "1", "7"), "medium", ["low", "medium"]),
    ],
)
async def test_what_the_row_does_not_offer(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    hass: HomeAssistant,
    simulated: Simulated,
    value: str | None,
    options: tuple[str, ...],
    state: str,
    shown: list[str],
) -> None:
    manager = manager_of(hass)
    rows = [
        row if row.key != HOW else replace(row, value=value, options=options)
        for row in manager.live.device_settings
        if row.key != HOW or value is not None
    ]
    manager.live = replace(manager.live, device_settings=tuple(rows))
    manager._notify(())

    assert state_of(hass, HOW).state == state
    assert state_of(hass, HOW).attributes["options"] == shown
    with pytest.raises(ServiceValidationError) as raised:
        await choose(hass, HOW, "high")
    assert raised.value.translation_key == "not_valid_option"
    assert writes(simulated) == []


@enabled
async def test_an_option_the_robot_dropped_since(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    # Known to core, but not announced by an update yet.
    wash = simulated.coordinator.properties_api.smart_wash_params
    wash.smart_wash, wash.wash_interval = 0, 1800
    assert "every_10_min" in state_of(hass, WHEN).attributes["options"]

    with pytest.raises(ServiceValidationError) as raised:
        await choose(hass, WHEN, "every_10_min")

    assert raised.value.translation_key == "setting_not_offered"
    assert writes(simulated) == []


@enabled
async def test_a_clean_does_not_hold_it_back(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    simulated.vacuum.status.state = RoborockStateCode.segment_cleaning
    simulated.vacuum.clean_task = RoborockInCleaning.segment_clean_not_complete
    await simulated.coordinator.async_refresh()

    await choose(hass, HOW, "low")

    assert writes(simulated) == [("set_wash_towel_mode", {"wash_mode": 0})]


@enabled
async def test_refused_during_an_update(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    simulated.vacuum.status.state = RoborockStateCode.updating
    await simulated.coordinator.async_refresh()

    with pytest.raises(ServiceValidationError) as raised:
        await choose(hass, HOW, "low")

    assert raised.value.translation_key == "setting_robot_busy"
    assert writes(simulated) == []
    assert state_of(hass, HOW).state == "automatic"


@enabled
async def test_the_state_is_written_only_when_the_row_changes(
    hass: HomeAssistant, simulated: Simulated, monkeypatch: pytest.MonkeyPatch
) -> None:
    written: list[str] = []
    write = select.DockSettingSelect.async_write_ha_state

    def count(entity: select.DockSettingSelect) -> None:
        written.append(entity.entity_id)
        write(entity)

    monkeypatch.setattr(select.DockSettingSelect, "async_write_ha_state", count)
    manager = manager_of(hass)

    manager._notify(())
    assert written == []

    rows = tuple(
        replace(row, value="1") if row.key == HOW else row
        for row in manager.live.device_settings
    )
    manager.live = replace(manager.live, device_settings=rows)
    for _ in range(2):
        manager._notify(())
    assert written == [id_of(hass, HOW)]


@enabled
async def test_one_change_waits_and_the_next_is_busy(
    hass: HomeAssistant, simulated: Simulated
) -> None:
    ends = asyncio.Event()

    async def control() -> str:
        await ends.wait()
        return "done"

    running = asyncio.ensure_future(manager_of(hass).async_control(control))
    await let_run()
    waiting = asyncio.ensure_future(choose(hass, HOW, "low"))
    await let_run()
    assert not waiting.done()

    with pytest.raises(HomeAssistantError) as raised:
        await choose(hass, BIN, "never")
    assert raised.value.translation_key == "setting_busy"
    assert writes(simulated) == []

    ends.set()
    assert await running == "done"
    await waiting
    assert writes(simulated) == [("set_wash_towel_mode", {"wash_mode": 0})]


@enabled
@pytest.mark.parametrize(
    ("result", "key", "kind"),
    [
        (
            ControlResult("refused", "robot_busy"),
            "setting_robot_busy",
            ServiceValidationError,
        ),
        (
            ControlResult("refused", "not_offered"),
            "setting_not_offered",
            ServiceValidationError,
        ),
        (ControlResult("busy"), "setting_busy", HomeAssistantError),
        (ControlResult("unavailable"), "setting_unavailable", HomeAssistantError),
        (ControlResult("timeout"), "setting_timeout", HomeAssistantError),
        (ControlResult("failed"), "setting_failed", HomeAssistantError),
        # None of these settings answers so; still an error and never a success.
        (ControlResult("not_allowed"), "setting_failed", HomeAssistantError),
    ],
    ids=lambda value: value if isinstance(value, str) else "",
)
async def test_what_the_caller_is_told(  # noqa: PLR0913, PLR0917 - fixtures and parameters
    hass: HomeAssistant,
    simulated: Simulated,
    monkeypatch: pytest.MonkeyPatch,
    result: ControlResult,
    key: str,
    kind: type[HomeAssistantError],
) -> None:
    asked = []

    async def control(*args: object) -> ControlResult:
        asked.append(args[1:])
        return result

    monkeypatch.setattr(select, "async_control", control)

    with pytest.raises(HomeAssistantError) as raised:
        await choose(hass, HOW, "low")

    assert type(raised.value) is kind
    assert raised.value.translation_domain == DOMAIN
    assert raised.value.translation_key == key
    # Never tried again.
    setting = {"group": "dock", "setting": HOW, "option": "0"}
    assert asked == [("set_device_setting", setting)]
    # Home Assistant found the text of the key.
    assert str(raised.value) not in {"", key}
    assert state_of(hass, HOW).state == "automatic"


@enabled
@only_admins
@pytest.mark.parametrize("caller", ["administrator", "nobody"])
async def test_an_administrator_and_an_automation_may(
    hass: HomeAssistant, simulated: Simulated, hass_admin_user: Any, caller: str
) -> None:
    await choose(
        hass, HOW, "high", hass_admin_user.id if caller == "administrator" else None
    )

    assert writes(simulated) == [("set_wash_towel_mode", {"wash_mode": 2})]


@pytest.fixture
async def plain_user(hass: HomeAssistant, hass_admin_user: Any) -> Any:
    """A user who may control everything, but is no administrator.

    After another one: the first user of a Home Assistant is its owner.
    """
    user = await hass.auth.async_create_user("Plain", group_ids=[GROUP_ID_USER])
    assert not user.is_admin
    return user


def was_refused(raised: pytest.ExceptionInfo[ServiceValidationError]) -> bool:
    return raised.value.translation_key == "setting_admins_only"


@enabled
@only_admins
async def test_another_user_is_refused_before_anything(
    hass: HomeAssistant,
    simulated: Simulated,
    plain_user: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    ends = asyncio.Event()

    async def control() -> str:
        await ends.wait()
        return "done"

    running = asyncio.ensure_future(manager_of(hass).async_control(control))
    await let_run()
    before = len(simulated.vacuum.sent)
    caplog.clear()

    # With the right to it, it would wait for the control that runs.
    call = asyncio.ensure_future(choose(hass, HOW, "high", plain_user.id))
    await let_run()
    answered = call.done()
    call.cancel()  # no change once it is done
    ends.set()
    await running
    assert answered

    with pytest.raises(ServiceValidationError) as raised:
        await call
    assert was_refused(raised)
    assert simulated.vacuum.sent[before:] == []
    ours = [
        r.getMessage() for r in caplog.records if r.name.startswith("custom_components")
    ]
    short = short_id(manager_of(hass).duid)
    assert f"Control set_device_setting of {short}: refused (admins_only)" in ours
    assert all(plain_user.id not in line and "Plain" not in line for line in ours)


@enabled
@pytest.mark.parametrize(
    "simulated_options",
    # The option of the camera is not the dock's.
    [{}, {CONF_CHANGE_CAMERA_SETTINGS: "admins"}],
)
async def test_everybody_may_by_default_but_an_unknown_user(
    hass: HomeAssistant, simulated: Simulated, plain_user: Any
) -> None:
    await choose(hass, HOW, "high", plain_user.id)
    assert writes(simulated) == [("set_wash_towel_mode", {"wash_mode": 2})]

    entity = hass.data["select"].get_entity(id_of(hass, HOW))
    entity.async_set_context(Context(user_id="gone"))
    with pytest.raises(ServiceValidationError) as raised:
        await entity.async_select_option("low")
    assert was_refused(raised)
    assert len(writes(simulated)) == 1


@enabled
@only_admins
async def test_two_calls_at_once_are_judged_each_by_its_own_user(
    hass: HomeAssistant,
    simulated: Simulated,
    plain_user: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    get_user, goes_on = hass.auth.async_get_user, asyncio.Event()
    entity = hass.data["select"].get_entity(id_of(hass, HOW))

    async def slow(user_id: str) -> Any:
        await goes_on.wait()
        return await get_user(user_id)

    monkeypatch.setattr(hass.auth, "async_get_user", slow)
    entity.async_set_context(Context(user_id=plain_user.id))
    # Runs until it waits, as the call of the action does.
    theirs = create_eager_task(entity.async_select_option("low"))
    # An automation calls at that very moment.
    entity.async_set_context(Context())
    await entity.async_select_option("high")
    goes_on.set()

    with pytest.raises(ServiceValidationError) as raised:
        await theirs
    assert was_refused(raised)
    assert writes(simulated) == [("set_wash_towel_mode", {"wash_mode": 2})]


@enabled
async def test_a_user_who_may_only_read_is_refused_by_home_assistant(
    hass: HomeAssistant, simulated: Simulated, hass_read_only_user: Any
) -> None:
    assert [g.id for g in hass_read_only_user.groups] == [GROUP_ID_READ_ONLY]
    with pytest.raises(HomeAssistantError):
        await choose(hass, HOW, "high", hass_read_only_user.id)
    assert writes(simulated) == []
