"""The kept maps of past cleans follow their records: retention and removal."""

from __future__ import annotations

import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.components.roborock.coordinator import (
    RoborockDataUpdateCoordinator,
)
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard import _LAYER_STORES, _PAST_MAP_STORES
from custom_components.roborock_dashboard.const import (
    CONF_PHOTO_KEYS,
    CONF_RETENTION,
    DOMAIN,
)
from custom_components.roborock_dashboard.history_file import history_store_key
from custom_components.roborock_dashboard.layer_store import LayerStore
from custom_components.roborock_dashboard.manager import VacuumManager
from custom_components.roborock_dashboard.parsing import cut_layers
from custom_components.roborock_dashboard.past_map_store import PastMapStore
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from tests.live_helpers import IDLE, FakeCoordinator, FakeStatus, make_properties_api
from tests.map_helpers import layered_map_file
from tests.photo_robot import DUID, DUID_2, VACUUM, WALL, Robot, Setup
from tests.timeline_helpers import BASE

PACKAGE = "custom_components.roborock_dashboard"
PNG = b"\x89PNG\r\n\x1a\n not a real map"
HISTORY_KEY = history_store_key(DUID)
INDEX_KEY = f"{DOMAIN}.maps.{VACUUM}"


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_log(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def options() -> dict[str, Any]:
    return {}


def _folder(tmp_path: Path, vacuum: str = VACUUM) -> Path:
    return tmp_path / DOMAIN / "maps" / vacuum


def _files(tmp_path: Path) -> list[str]:
    folder = _folder(tmp_path)
    return sorted(path.name for path in folder.iterdir()) if folder.is_dir() else []


async def _filled(setup: Setup, count: int) -> list[int]:
    """Let the history read ``count`` records; return their ids, newest first."""
    listed = [BASE + number for number in range(1, count + 1)]
    setup.robot.ids = listed
    for _ in range(count * 3 + 5):
        if len(setup.manager.history.entries()) == count:
            break
        await setup.poll()
    assert len(setup.manager.history.entries()) == count
    return sorted(listed, reverse=True)


async def _kept(setup: Setup, record_ids: list[int]) -> None:
    for record_id in record_ids:
        assert await setup.manager.past_maps.async_add(record_id, PNG, None, WALL)


async def test_map_goes_with_its_record_when_retention_drops_it(
    hass: HomeAssistant, setup: Setup, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    newest_first = await _filled(setup, 12)
    await _kept(setup, newest_first)
    assert len(_files(tmp_path)) == 12
    hass.config_entries.async_update_entry(setup.entry, options={CONF_RETENTION: 10})

    await setup.reload()

    held = [entry.record_id for entry in setup.manager.history.entries()]
    assert held == newest_first[:10]
    assert _files(tmp_path) == sorted(f"{record_id}.png" for record_id in held)
    assert setup.manager.past_maps.get(newest_first[11]) is None
    assert setup.manager.past_maps.get(newest_first[0]) is not None
    assert f"Past map index {VACUUM[:6]}: 2 maps of records no longer kept" in (
        caplog.text
    )


async def test_add_after_prune_is_not_kept_for_a_record_not_in_the_history(
    hass: HomeAssistant, setup: Setup, tmp_path: Path
) -> None:
    """The prune at the start is what keeps the maps to the history's records."""
    held = await _filled(setup, 3)
    await _kept(setup, held)
    stranger = BASE + 999

    # The store does not know the history: it keeps what it is given ...
    assert await setup.manager.past_maps.async_add(stranger, PNG, None, WALL)
    assert setup.manager.past_maps.get(stranger) is not None

    # ... and the next prune, with the history's ids, takes it again.
    await setup.reload()

    assert setup.manager.past_maps.get(stranger) is None
    assert _files(tmp_path) == sorted(f"{record_id}.png" for record_id in held)


async def test_a_history_without_records_prunes_nothing(
    setup: Setup, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """Home Assistant may have moved the history aside: that is not "no cleans"."""
    await _kept(setup, [BASE + 1, BASE + 2])
    assert setup.manager.history.entries() == []

    await setup.reload()

    assert setup.manager.past_maps.get(BASE + 1) is not None
    assert _files(tmp_path) == [f"{BASE + 1}.png", f"{BASE + 2}.png"]
    assert (
        "Past maps of ...1234 left as they are: the history holds no records "
        "(2 maps)" in caplog.messages
    )


async def test_a_history_with_records_prunes_to_their_ids(
    setup: Setup, tmp_path: Path
) -> None:
    held = await _filled(setup, 2)
    await _kept(setup, [*held, BASE + 999])

    await setup.reload()

    assert _files(tmp_path) == sorted(f"{record_id}.png" for record_id in held)


@pytest.mark.parametrize(
    "stored",
    [
        {"version": 99, "data": {"records": [], "known": []}},
        {"version": 1, "data": {"records": "no list", "known": []}},
        {
            "version": 1,
            "data": {"records": [{"id": BASE + 1, "record": 5}], "known": []},
        },
    ],
)
async def test_unreadable_history_prunes_nothing(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    tmp_path: Path,
    options: dict[str, Any],
    clock: SimpleNamespace,
    caplog: pytest.LogCaptureFixture,
    stored: dict[str, Any],
) -> None:
    maps = PastMapStore(hass, VACUUM)
    await maps.async_load()
    await maps.async_add(BASE + 1, PNG, None, WALL)
    await maps.async_add(BASE + 2, PNG, None, WALL)
    hass_storage[HISTORY_KEY] = {
        "key": HISTORY_KEY,
        "minor_version": 1,
        **stored,
    }
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)

    setup = Setup(
        hass,
        clock,
        entry,
        FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID),
        Robot(),
    )

    await setup.start()

    assert not setup.manager.history.readable
    assert setup.manager.past_maps.get(BASE + 1) is not None
    assert _files(tmp_path) == [f"{BASE + 1}.png", f"{BASE + 2}.png"]
    assert "Past maps of ...1234 left as they are: the history is not readable" in (
        caplog.text
    )
    await setup.manager.async_stop()


async def test_a_readable_history_says_so(setup: Setup) -> None:
    assert setup.manager.history.readable


async def test_unreadable_map_index_is_left_alone(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    tmp_path: Path,
    clock: SimpleNamespace,
    options: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    maps = PastMapStore(hass, VACUUM)
    await maps.async_load()
    await maps.async_add(BASE + 1, PNG, None, WALL)
    hass_storage[INDEX_KEY]["version"] = 99
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)

    setup = Setup(
        hass,
        clock,
        entry,
        FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID),
        Robot(),
    )

    await setup.start()

    assert not setup.manager.past_maps.readable
    assert _files(tmp_path) == [f"{BASE + 1}.png"]
    assert "Past maps of ...1234 left as they are: the map index is not readable" in (
        caplog.text
    )
    await setup.manager.async_stop()


async def test_stored_map_fires_history_change_listeners(setup: Setup) -> None:
    calls: list[None] = []
    setup.manager.history.add_change_listener(lambda: calls.append(None))

    assert await setup.manager.past_maps.async_add(BASE + 1, PNG, None, WALL)

    assert calls == [None]
    store = setup.manager.past_maps
    await setup.manager.async_stop()
    # A stopped manager hears no more: its store outlives it.
    assert store._listeners == []


async def test_stop_flushes_the_maps(setup: Setup) -> None:
    with patch.object(setup.manager.past_maps, "async_flush", AsyncMock()) as flush:
        await setup.manager.async_stop()

    flush.assert_awaited_once()


async def test_a_store_of_the_setup_is_used_and_not_loaded_again(
    hass: HomeAssistant, clock: SimpleNamespace, options: dict[str, Any]
) -> None:
    store = PastMapStore(hass, VACUUM)
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    manager = VacuumManager(hass, entry, core, None, store)

    with patch.object(store, "async_load", AsyncMock()) as load:
        await manager.async_start()

    assert manager.past_maps is store
    load.assert_not_awaited()
    await manager.async_stop()


async def test_a_manager_without_a_store_makes_and_loads_its_own(
    setup: Setup,
) -> None:
    assert setup.manager.past_maps.readable


async def test_a_stop_during_the_load_ends_the_start(
    hass: HomeAssistant, clock: SimpleNamespace, options: dict[str, Any]
) -> None:
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    manager = VacuumManager(hass, entry, core)

    async def stopping() -> None:
        await manager.async_stop()

    with patch.object(manager.past_maps, "async_load", stopping):
        await manager.async_start()

    assert not manager.live.active


# The entry: setup, removal and the vacuum hashes in its data.


def v1(core: FakeCoordinator) -> Mock:
    """A stand-in that core takes for a V1 coordinator, as in ``test_setup``."""
    return Mock(
        spec=RoborockDataUpdateCoordinator,
        duid=core.duid,
        duid_slug=core.duid_slug,
        device_info=core.device_info,
        properties_api=core.properties_api,
        last_update_success=True,
        async_add_listener=core.async_add_listener,
    )


def vacuum_core() -> Mock:
    return v1(FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID))


async def set_up(hass: HomeAssistant, data: dict[str, Any] | None = None):
    entry = MockConfigEntry(domain=DOMAIN, data=data or {})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_setup_gives_the_manager_the_store_of_its_vacuum(
    hass: HomeAssistant, clock: SimpleNamespace, make_roborock_entry
) -> None:
    make_roborock_entry([vacuum_core()])
    entry = await set_up(hass)

    manager = entry.runtime_data[0]
    assert hass.data[_PAST_MAP_STORES][VACUUM] is manager.past_maps
    assert manager.past_maps.readable
    # Noted by the first setup, loaded by the next before any manager exists.
    assert entry.data[CONF_PHOTO_KEYS] == [VACUUM]
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data[0].past_maps is manager.past_maps


async def test_setup_loads_the_maps_of_a_noted_vacuum(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    tmp_path: Path,
    make_roborock_entry,
) -> None:
    gone = vacuum_hash("fake-duid-gone-0001")
    store = PastMapStore(hass, gone)
    await store.async_load()
    await store.async_add(BASE + 1, PNG, None, WALL)
    make_roborock_entry([])

    await set_up(hass, {CONF_PHOTO_KEYS: [gone, "not a hash", 5]})

    assert hass.data[_PAST_MAP_STORES][gone].readable
    assert hass.data[_PAST_MAP_STORES][gone].get(BASE + 1) is not None
    assert _files(tmp_path) == []  # the folder of the other vacuum is not this


async def test_a_map_store_that_cannot_be_loaded_does_not_stop_the_setup(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    make_roborock_entry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    make_roborock_entry([vacuum_core()])
    with patch.object(
        PastMapStore, "async_load", AsyncMock(side_effect=RuntimeError("secret"))
    ):
        entry = await set_up(hass, {CONF_PHOTO_KEYS: [VACUUM]})

    assert entry.state is ConfigEntryState.LOADED
    assert f"Past maps {VACUUM[:6]} not loaded: RuntimeError" in caplog.messages
    assert "secret" not in caplog.text


async def test_a_noted_value_that_is_no_list_loads_no_map_store(
    hass: HomeAssistant, clock: SimpleNamespace, make_roborock_entry
) -> None:
    make_roborock_entry([vacuum_core()])

    entry = await set_up(hass, {CONF_PHOTO_KEYS: "nonsense"})

    assert entry.state is ConfigEntryState.LOADED
    assert entry.data[CONF_PHOTO_KEYS] == [VACUUM]


async def test_remove_entry_deletes_folder_and_index(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    tmp_path: Path,
    hass_storage: dict[str, Any],
    make_roborock_entry,
) -> None:
    make_roborock_entry([vacuum_core()])
    entry = await set_up(hass)
    await entry.runtime_data[0].past_maps.async_add(BASE + 1, PNG, None, WALL)
    assert _folder(tmp_path).is_dir()
    assert INDEX_KEY in hass_storage

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()

    assert not _folder(tmp_path).exists()
    assert INDEX_KEY not in hass_storage


async def test_maps_that_cannot_be_deleted_keep_no_other_vacuums(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    other = vacuum_hash(DUID_2)
    entry = MockConfigEntry(domain=DOMAIN, data={CONF_PHOTO_KEYS: [VACUUM, other]})
    entry.add_to_hass(hass)
    with patch(
        f"{PACKAGE}.async_delete_past_maps",
        AsyncMock(side_effect=[RuntimeError("secret"), None]),
    ) as delete:
        await hass.config_entries.async_remove(entry.entry_id)
        await hass.async_block_till_done()

    assert [call.args[1] for call in delete.await_args_list] == [VACUUM, other]
    assert f"Past maps {VACUUM[:6]} not deleted: RuntimeError" in caplog.messages
    assert "secret" not in caplog.text


async def test_a_stop_during_the_prune_ends_the_start(
    hass: HomeAssistant, clock: SimpleNamespace, options: dict[str, Any]
) -> None:
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    manager = VacuumManager(hass, entry, core)

    async def stopping(keep: set[int]) -> int:
        await manager.async_stop()
        return 0

    with (
        patch.object(manager.past_maps, "async_prune", stopping),
        # Only a history with records prunes.
        patch.object(
            manager.history, "entries", return_value=[SimpleNamespace(record_id=BASE)]
        ),
    ):
        await manager.async_start()

    assert not manager.live.active
    assert manager._unsubscribe_updates is None


# The layers of the past cleans go as their maps do.

LAYERS = cut_layers(layered_map_file())


def _layer_folder(tmp_path: Path, vacuum: str = VACUUM) -> Path:
    return tmp_path / DOMAIN / "layers" / vacuum


def _layer_files(tmp_path: Path) -> list[str]:
    folder = _layer_folder(tmp_path)
    return sorted(path.name for path in folder.iterdir()) if folder.is_dir() else []


def _layer_names(record_ids: list[int]) -> list[str]:
    return sorted(f"{record_id}.v1.map.gz" for record_id in record_ids)


async def _layered(hass: HomeAssistant, record_ids: list[int]) -> None:
    store = LayerStore(hass, VACUUM)
    await store.async_load()
    for record_id in record_ids:
        assert await store.async_write(record_id, LAYERS)


async def test_layers_go_with_their_records(
    hass: HomeAssistant, setup: Setup, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    newest_first = await _filled(setup, 12)
    await _kept(setup, newest_first)
    await _layered(hass, [*newest_first, BASE + 999])
    hass.config_entries.async_update_entry(setup.entry, options={CONF_RETENTION: 10})

    await setup.reload()

    assert _layer_files(tmp_path) == _layer_names(newest_first[:10])
    assert setup.manager.layers.count == 10
    assert f"Layers {VACUUM[:6]}: 3 of other records pruned, 10 left" in caplog.text


async def test_a_history_without_records_deletes_no_layers(
    hass: HomeAssistant, setup: Setup, tmp_path: Path
) -> None:
    await _kept(setup, [BASE + 1])
    await _layered(hass, [BASE + 1, BASE + 2])

    await setup.reload()

    assert _layer_files(tmp_path) == _layer_names([BASE + 1, BASE + 2])


@pytest.mark.parametrize("broken", ["history", "map index"])
async def test_a_doubt_about_the_history_or_the_maps_deletes_no_layers(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    tmp_path: Path,
    clock: SimpleNamespace,
    options: dict[str, Any],
    broken: str,
) -> None:
    maps = PastMapStore(hass, VACUUM)
    await maps.async_load()
    await maps.async_add(BASE + 1, PNG, None, WALL)
    await _layered(hass, [BASE + 1, BASE + 2])
    if broken == "history":
        hass_storage[HISTORY_KEY] = {
            "key": HISTORY_KEY,
            "minor_version": 1,
            "version": 99,
            "data": {"records": [], "known": []},
        }
    else:
        hass_storage[INDEX_KEY]["version"] = 99
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    setup = Setup(
        hass,
        clock,
        entry,
        FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID),
        Robot(),
    )

    await setup.start()

    assert _layer_files(tmp_path) == _layer_names([BASE + 1, BASE + 2])
    await setup.manager.async_stop()


async def test_the_map_index_leaves_a_layers_folder_alone(
    hass: HomeAssistant, tmp_path: Path
) -> None:
    """An older version, which knows no layers, neither keeps nor deletes them."""
    maps = PastMapStore(hass, VACUUM)
    await maps.async_load()
    await maps.async_add(BASE + 1, PNG, None, WALL)
    await _layered(hass, [BASE + 1, BASE + 2])
    (_layer_folder(tmp_path) / "left.tmp").write_bytes(b"x")

    again = PastMapStore(hass, VACUUM)
    await again.async_load()
    await again.async_prune({BASE + 1})

    assert again.get(BASE + 1) is not None
    assert _files(tmp_path) == [f"{BASE + 1}.png"]
    assert _layer_files(tmp_path) == sorted(
        [*_layer_names([BASE + 1, BASE + 2]), "left.tmp"]
    )


async def test_stop_flushes_the_layers(setup: Setup) -> None:
    with patch.object(setup.manager.layers, "async_flush", AsyncMock()) as flush:
        await setup.manager.async_stop()

    flush.assert_awaited_once()


async def test_a_layer_store_of_the_setup_is_used_and_not_loaded_again(
    hass: HomeAssistant, clock: SimpleNamespace, options: dict[str, Any]
) -> None:
    store = LayerStore(hass, VACUUM)
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    manager = VacuumManager(hass, entry, core, layer_store=store)

    with patch.object(store, "async_load", AsyncMock()) as load:
        await manager.async_start()

    assert manager.layers is store
    load.assert_not_awaited()
    await manager.async_stop()


async def test_a_stop_during_the_layer_load_ends_the_start(
    hass: HomeAssistant, clock: SimpleNamespace, options: dict[str, Any]
) -> None:
    entry = MockConfigEntry(domain=DOMAIN, options=options)
    entry.add_to_hass(hass)
    core = FakeCoordinator(make_properties_api(FakeStatus(**IDLE)), DUID)
    manager = VacuumManager(hass, entry, core)

    async def stopping() -> None:
        await manager.async_stop()

    with patch.object(manager.layers, "async_load", stopping):
        await manager.async_start()

    assert not manager.live.active
    assert manager._unsubscribe_updates is None


async def test_setup_gives_the_manager_the_layer_store_of_its_vacuum(
    hass: HomeAssistant, clock: SimpleNamespace, make_roborock_entry
) -> None:
    make_roborock_entry([vacuum_core()])
    entry = await set_up(hass)

    manager = entry.runtime_data[0]
    assert hass.data[_LAYER_STORES][VACUUM] is manager.layers
    assert manager.layers.readable
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.runtime_data[0].layers is manager.layers


async def test_a_layer_store_that_cannot_be_loaded_does_not_stop_the_setup(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    make_roborock_entry,
    caplog: pytest.LogCaptureFixture,
) -> None:
    make_roborock_entry([vacuum_core()])
    with patch.object(
        LayerStore, "async_load", AsyncMock(side_effect=RuntimeError("secret"))
    ):
        entry = await set_up(hass, {CONF_PHOTO_KEYS: [VACUUM]})

    assert entry.state is ConfigEntryState.LOADED
    assert f"Layers {VACUUM[:6]}: not loaded: RuntimeError" in caplog.messages
    assert "secret" not in caplog.text


async def test_remove_entry_deletes_the_layers(
    hass: HomeAssistant,
    clock: SimpleNamespace,
    tmp_path: Path,
    make_roborock_entry,
) -> None:
    make_roborock_entry([vacuum_core()])
    entry = await set_up(hass)
    assert await entry.runtime_data[0].layers.async_write(BASE + 1, LAYERS)
    assert _layer_folder(tmp_path).is_dir()

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()

    assert not _layer_folder(tmp_path).exists()


async def test_layers_that_cannot_be_deleted_keep_no_other_vacuums(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    other = vacuum_hash(DUID_2)
    entry = MockConfigEntry(domain=DOMAIN, data={CONF_PHOTO_KEYS: [VACUUM, other]})
    entry.add_to_hass(hass)
    with patch(
        f"{PACKAGE}.async_delete_layers",
        AsyncMock(side_effect=[RuntimeError("secret"), None]),
    ) as delete:
        await hass.config_entries.async_remove(entry.entry_id)
        await hass.async_block_till_done()

    assert [call.args[1] for call in delete.await_args_list] == [VACUUM, other]
    assert f"Layers {VACUUM[:6]}: not deleted: RuntimeError" in caplog.messages
    assert "secret" not in caplog.text
