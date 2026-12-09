"""Roborock Dashboard: a dashboard on top of the core Roborock integration."""

from __future__ import annotations

import logging
from typing import Any

from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntry,
    ConfigEntryChange,
    ConfigEntryState,
)
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import (
    async_dispatcher_connect,
    async_dispatcher_send,
)
from homeassistant.helpers.typing import ConfigType
from homeassistant.util.hass_dict import HassKey

from .card import async_register_card
from .const import (
    CONF_HISTORY_KEYS,
    CONF_LIVE_INTERVAL,
    CONF_PHOTO_KEYS,
    CONF_RETENTION,
    DEFAULT_LIVE_INTERVAL,
    DEFAULT_RETENTION,
    DOMAIN,
    ROBOROCK_DOMAIN,
    SIGNAL_COORDINATOR_ADDED,
    SIGNAL_MANAGER_ADDED,
)
from .history_file import async_delete_history, history_store_key
from .manager import VacuumManager
from .options import photo_days, save_photos
from .past_map_store import PastMapStore, async_delete_past_maps
from .past_map_view import PastMapView
from .photo_store import PhotoStore, async_delete_photos, is_vacuum_hash, vacuum_hash
from .photo_view import PhotoView
from .photos import async_expire_photos, unix_now
from .util import short_id
from .websocket import async_register_commands
from .websocket_photos import async_register_photo_commands

_LOGGER = logging.getLogger(__name__)

type DashboardConfigEntry = ConfigEntry[list[VacuumManager]]

PLATFORMS = [Platform.EVENT, Platform.SENSOR]

# The photo store of each vacuum hash; see ``_async_load_photos``.
_PHOTO_STORES: HassKey[dict[str, PhotoStore]] = HassKey(f"{DOMAIN}_photo_stores")

# The past map store of each vacuum hash; see ``_async_load_past_maps``.
_PAST_MAP_STORES: HassKey[dict[str, PastMapStore]] = HassKey(
    f"{DOMAIN}_past_map_stores"
)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Serve the card, the commands and the photos once per Home Assistant start."""
    _LOGGER.debug("Setting up Roborock Dashboard (card registration)")
    await async_register_card(hass)
    async_register_commands(hass)
    async_register_photo_commands(hass)
    hass.http.register_view(PhotoView())
    hass.http.register_view(PastMapView())
    return True


async def async_setup_entry(hass: HomeAssistant, entry: DashboardConfigEntry) -> bool:  # noqa: PLR0915 - the callbacks of one setup share its local state
    """Attach a manager to every V1 coordinator of the core Roborock entries.

    Core creates its coordinators in background tasks after an entry is loaded
    and announces each one on a dispatcher signal. So this listens to every core
    entry (loaded or not, present now or added later) and attaches a manager
    to each V1 coordinator, both the ones that exist now and the ones that follow.
    """
    # Photos of every vacuum the entry noted, also of one that is gone, expire.
    # Before anything can end the setup: without core's entry it is never ready.
    photo_stores = await _async_load_photos(hass, entry)
    past_map_stores = await _async_load_past_maps(hass, entry)
    core_entries = hass.config_entries.async_entries(ROBOROCK_DOMAIN)
    _LOGGER.debug(
        "Setting up entry %s; core Roborock entries: %d (loaded: %d)",
        entry.entry_id,
        len(core_entries),
        sum(1 for e in core_entries if e.state is ConfigEntryState.LOADED),
    )
    if not any(e.state is ConfigEntryState.LOADED for e in core_entries):
        _LOGGER.debug(
            "No loaded core Roborock entry (%d found); setup will be retried",
            len(core_entries),
        )
        raise ConfigEntryNotReady("No loaded Roborock entry yet")

    managers: list[VacuumManager] = []
    reload_on_unload: set[str] = set()
    active = True

    @callback
    def deactivate() -> None:
        nonlocal active
        active = False

    @callback
    def reload_this_entry() -> None:
        # Core offers no way to remove an on-unload callback (the dispatcher
        # connections above are removed by our own unload), so a stale one must be
        # inert: it only acts for the setup that registered it and while we exist.
        if active and hass.config_entries.async_get_entry(entry.entry_id):
            _LOGGER.debug("Core Roborock entry unloaded; reloading %s", entry.entry_id)
            hass.config_entries.async_schedule_reload(entry.entry_id)
        else:
            _LOGGER.debug("Core Roborock entry unloaded; ignored (we are inactive)")

    async def attach(core_entry: ConfigEntry, coordinator: Any) -> None:
        if entry.state is ConfigEntryState.UNLOAD_IN_PROGRESS:
            # A manager created now could outlive the unload and never be stopped.
            _LOGGER.debug(
                "Coordinator %s announced while unloading; skipping",
                short_id(coordinator.duid),
            )
            return
        if any(m.duid == coordinator.duid for m in managers):
            _LOGGER.debug(
                "Coordinator %s already attached; skipping", short_id(coordinator.duid)
            )
            return
        if core_entry.entry_id not in reload_on_unload:
            # The managers of an unloaded core entry hold dead coordinators.
            reload_on_unload.add(core_entry.entry_id)
            core_entry.async_on_unload(reload_this_entry)
        # The store the setup loaded, if any: never two at work on one vacuum.
        vacuum = vacuum_hash(coordinator.duid)
        manager = VacuumManager(
            hass,
            entry,
            coordinator,
            photo_stores.get(vacuum),
            past_map_stores.get(vacuum),
        )
        # A later setup takes the ones a new vacuum's manager made.
        hass.data.setdefault(_PHOTO_STORES, {})[vacuum] = manager.photos.store
        hass.data.setdefault(_PAST_MAP_STORES, {})[vacuum] = manager.past_maps
        managers.append(manager)
        _LOGGER.debug(
            "Attached V1 coordinator %s of core entry %s",
            short_id(coordinator.duid),
            core_entry.entry_id,
        )
        _remember_history(hass, entry, coordinator.duid)
        await manager.async_start()
        async_dispatcher_send(
            hass, SIGNAL_MANAGER_ADDED.format(entry.entry_id), manager
        )

    def watch(core_entry: ConfigEntry) -> None:
        async def coordinator_added(coordinator: Any) -> None:
            if coordinator in core_entry.runtime_data.v1:
                _LOGGER.debug(
                    "Core entry %s announced a new V1 coordinator", core_entry.entry_id
                )
                await attach(core_entry, coordinator)
            else:
                _LOGGER.debug(
                    "Core entry %s announced a %s coordinator; not V1, ignored",
                    core_entry.entry_id,
                    type(coordinator).__name__,
                )

        entry.async_on_unload(
            async_dispatcher_connect(
                hass,
                SIGNAL_COORDINATOR_ADDED.format(core_entry.entry_id),
                coordinator_added,
            )
        )

    @callback
    def config_entry_changed(change: ConfigEntryChange, changed: ConfigEntry) -> None:
        if change is ConfigEntryChange.ADDED and changed.domain == ROBOROCK_DOMAIN:
            _LOGGER.debug("Core Roborock entry %s added; watching it", changed.entry_id)
            watch(changed)

    options = dict(entry.options)

    async def entry_updated(hass: HomeAssistant, updated: DashboardConfigEntry) -> None:
        # The entry data changes when a vacuum is attached; only options reload.
        if dict(updated.options) != options:
            await _async_options_updated(hass, updated)

    entry.runtime_data = managers
    entry.async_on_unload(deactivate)
    entry.async_on_unload(entry.add_update_listener(entry_updated))
    entry.async_on_unload(
        async_dispatcher_connect(
            hass, SIGNAL_CONFIG_ENTRY_CHANGED, config_entry_changed
        )
    )

    existing = list(hass.config_entries.async_entries(ROBOROCK_DOMAIN))
    for core_entry in existing:
        watch(core_entry)
    for core_entry in existing:
        if core_entry.state is ConfigEntryState.LOADED:
            for coordinator in core_entry.runtime_data.v1:
                await attach(core_entry, coordinator)
        else:
            _LOGGER.debug(
                "Core entry %s is not loaded (%s); waiting for its coordinators",
                core_entry.entry_id,
                core_entry.state,
            )
    # Entities come last: they pick up the managers that exist now and listen
    # for the ones attached later.
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    _LOGGER.debug("Entry %s set up with %d manager(s)", entry.entry_id, len(managers))
    return True


async def _async_load_photos(
    hass: HomeAssistant, entry: DashboardConfigEntry
) -> dict[str, PhotoStore]:
    """Load and prune the photos of every vacuum the entry noted; never raises.

    Return the stores by vacuum hash: a manager attached later takes its own
    from here. A vacuum has one store for the whole Home Assistant run, also over
    retried setups and reloads, so that no second one is at work on its files.
    """
    known = hass.data.setdefault(_PHOTO_STORES, {})
    stores: dict[str, PhotoStore] = {}
    if not isinstance(entry.data.get(CONF_PHOTO_KEYS, []), list):
        _LOGGER.debug("Not loading obstacle photos: the noted vacuums are no list")
    for vacuum in _noted_photos(entry):
        if not is_vacuum_hash(vacuum):
            _LOGGER.debug("Not loading obstacle photos: not a vacuum hash")
            continue
        if (store := known.get(vacuum)) is None:
            store = known[vacuum] = PhotoStore(hass, vacuum)
        stores[vacuum] = store
        try:
            await store.async_load()
        except Exception as err:
            _LOGGER.debug(
                "Obstacle photos %s not loaded: %s", vacuum[:6], type(err).__name__
            )
            continue
        await async_expire_photos(
            store, unix_now(), photo_days(entry.options), vacuum[:6]
        )
    return stores


async def _async_load_past_maps(
    hass: HomeAssistant, entry: DashboardConfigEntry
) -> dict[str, PastMapStore]:
    """Load the past map stores of every vacuum the entry noted; never raises.

    As the photos: a vacuum has one store for the whole Home Assistant run, and a
    manager attached later takes its own from the result. Nothing is pruned here:
    that needs the history, and the manager does it once it has loaded it.
    """
    known = hass.data.setdefault(_PAST_MAP_STORES, {})
    stores: dict[str, PastMapStore] = {}
    # The photos' load has logged the ones that are no hash.
    for vacuum in filter(is_vacuum_hash, _noted_photos(entry)):
        if (store := known.get(vacuum)) is None:
            store = known[vacuum] = PastMapStore(hass, vacuum)
        stores[vacuum] = store
        try:
            await store.async_load()
        except Exception as err:
            _LOGGER.debug("Past maps %s not loaded: %s", vacuum[:6], type(err).__name__)
    return stores


def _noted_photos(entry: DashboardConfigEntry) -> list[Any]:
    """Return the vacuum hashes the entry noted; anything but a list is none."""
    noted = entry.data.get(CONF_PHOTO_KEYS, [])
    return list(noted) if isinstance(noted, list) else []


@callback
def _remember_history(
    hass: HomeAssistant, entry: DashboardConfigEntry, duid: str
) -> None:
    """Note in the entry a vacuum's history and photos, to delete them on removal.

    Only hashes of the device id are noted.
    """
    changes: dict[str, list[str]] = {}
    key = history_store_key(duid)
    if key not in (known := entry.data.get(CONF_HISTORY_KEYS, [])):
        changes[CONF_HISTORY_KEYS] = [*known, key]
    vacuum = vacuum_hash(duid)
    if vacuum not in (noted := _noted_photos(entry)):
        changes[CONF_PHOTO_KEYS] = [*noted, vacuum]
    if changes:
        hass.config_entries.async_update_entry(entry, data={**entry.data, **changes})


async def async_remove_entry(hass: HomeAssistant, entry: DashboardConfigEntry) -> None:
    """Delete the clean histories and the photos of all vacuums the entry had.

    Home Assistant removes an entry also when its unload failed, so the managers
    are stopped here too: a stop waits for the photo writes under way, and no
    write may bring a deleted folder back. Stopping again does nothing.
    """
    for manager in getattr(entry, "runtime_data", None) or []:
        await manager.async_stop()
    keys = entry.data.get(CONF_HISTORY_KEYS, [])
    vacuums = _noted_photos(entry)
    _LOGGER.debug("Removing entry %s; deleting %d histories", entry.entry_id, len(keys))
    # One failure keeps nothing else: the photos are pictures of a home.
    for key in keys:
        try:
            await async_delete_history(hass, key)
        except Exception as err:
            _LOGGER.debug("History not deleted: %s", type(err).__name__)
    _LOGGER.debug("Deleting the obstacle photos of %d vacuums", len(vacuums))
    for vacuum in vacuums:
        try:
            await async_delete_photos(hass, vacuum)
        except Exception as err:
            _LOGGER.debug(
                "Obstacle photos %s not deleted: %s", vacuum[:6], type(err).__name__
            )
    _LOGGER.debug("Deleting the past maps of %d vacuums", len(vacuums))
    for vacuum in vacuums:
        try:
            await async_delete_past_maps(hass, vacuum)
        except Exception as err:
            _LOGGER.debug(
                "Past maps %s not deleted: %s", vacuum[:6], type(err).__name__
            )


async def _async_options_updated(
    hass: HomeAssistant, entry: DashboardConfigEntry
) -> None:
    """Reload so new options take effect."""
    _LOGGER.debug(
        "Options of %s changed (retention_cleans=%s, live_refresh_seconds=%s, "
        "save_obstacle_photos=%s, photo_retention_days=%s); reloading",
        entry.entry_id,
        entry.options.get(CONF_RETENTION, DEFAULT_RETENTION),
        entry.options.get(CONF_LIVE_INTERVAL, DEFAULT_LIVE_INTERVAL),
        save_photos(entry.options),
        photo_days(entry.options),
    )
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: DashboardConfigEntry) -> bool:
    """Remove the entities, then stop all managers."""
    _LOGGER.debug(
        "Unloading entry %s (%d manager(s))", entry.entry_id, len(entry.runtime_data)
    )
    if not await hass.config_entries.async_unload_platforms(entry, PLATFORMS):
        _LOGGER.debug("Entities of entry %s did not unload", entry.entry_id)
        return False
    for manager in entry.runtime_data:
        await manager.async_stop()
    _LOGGER.debug("Entry %s unloaded", entry.entry_id)
    return True
