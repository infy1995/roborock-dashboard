"""Roborock Dashboard: a dashboard on top of the core Roborock integration."""

from __future__ import annotations

import logging
from collections.abc import Coroutine, Iterable
from functools import partial
from typing import Any, Final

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
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.dispatcher import (
    async_dispatcher_connect,
    async_dispatcher_send,
)
from homeassistant.helpers.typing import ConfigType
from homeassistant.util.hass_dict import HassKey

from .activity import read_attr
from .card import async_register_card
from .clean_rows import async_delete_clean_rows
from .const import (
    CONF_HISTORY_KEYS,
    CONF_PHOTO_KEYS,
    CONF_RETENTION,
    CONF_WET_DRY_KEYS,
    DEFAULT_RETENTION,
    DOMAIN,
    ROBOROCK_DOMAIN,
    SIGNAL_COORDINATOR_ADDED,
    SIGNAL_MANAGER_ADDED,
    SIGNAL_WET_DRY_ADDED,
    WET_DRY_MANAGERS,
)
from .history_file import async_delete_history, history_store_key
from .layer_store import LayerStore, async_delete_layers
from .manager import VacuumManager
from .options import (
    change_camera_settings,
    change_device_settings,
    photo_days,
    save_photos,
)
from .past_map_store import PastMapStore, async_delete_past_maps
from .past_map_view import PastMapView
from .photo_store import PhotoStore, async_delete_photos, is_vacuum_hash, vacuum_hash
from .photo_view import PhotoView
from .photos import async_expire_photos, unix_now
from .util import short_id
from .websocket import async_register_commands
from .websocket_photos import async_register_photo_commands
from .websocket_wet_dry import async_register_wet_dry_commands
from .wet_dry_manager import WetDryManager, is_wet_dry
from .wet_dry_store import async_delete_wet_dry_sessions

_LOGGER = logging.getLogger(__name__)
# The states of a core entry whose connection closes or is closed.
_UNLOADING: Final = (
    ConfigEntryState.UNLOAD_IN_PROGRESS,
    ConfigEntryState.NOT_LOADED,
)

type DashboardConfigEntry = ConfigEntry[list[VacuumManager]]

PLATFORMS = [
    Platform.BINARY_SENSOR,
    Platform.EVENT,
    Platform.SELECT,
    Platform.SENSOR,
]

# The photo store of each vacuum hash; see ``_async_load_photos``.
_PHOTO_STORES: HassKey[dict[str, PhotoStore]] = HassKey(f"{DOMAIN}_photo_stores")

# The past map store of each vacuum hash; see ``_async_load_past_maps``.
_PAST_MAP_STORES: HassKey[dict[str, PastMapStore]] = HassKey(
    f"{DOMAIN}_past_map_stores"
)

# The layer store of each vacuum hash; see ``_async_load_layers``.
_LAYER_STORES: HassKey[dict[str, LayerStore]] = HassKey(f"{DOMAIN}_layer_stores")

# The repair issue for a missing core Roborock integration (also its translation key).
ISSUE_CORE_MISSING = "core_roborock_missing"
CORE_MISSING_LEARN_MORE_URL = (
    "https://github.com/infy1995/roborock-dashboard#requirements"
)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


def _async_report_core_missing(
    hass: HomeAssistant, entry: DashboardConfigEntry
) -> None:
    """Show the repair that asks for the core Roborock integration.

    Setup retries repeat this, so it logs only when it creates the issue. The issue
    belongs to our entry, so Home Assistant removes it with the entry and hides it
    while the entry is disabled.
    """
    issue = ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORE_MISSING)
    # A non-persistent issue comes back from storage after a restart as inactive.
    if issue is None or not issue.active:
        _LOGGER.debug("Core Roborock integration missing; creating the repair issue")
    ir.async_create_issue(
        hass,
        DOMAIN,
        ISSUE_CORE_MISSING,
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key=ISSUE_CORE_MISSING,
        learn_more_url=CORE_MISSING_LEARN_MORE_URL,
        config_entry_id=entry.entry_id,
    )


def _async_clear_core_missing(hass: HomeAssistant) -> None:
    """Remove the repair once a core Roborock entry is loaded."""
    issue = ir.async_get(hass).async_get_issue(DOMAIN, ISSUE_CORE_MISSING)
    if issue is not None:
        if issue.active:
            _LOGGER.debug("Core Roborock entry loaded; deleting the repair issue")
        ir.async_delete_issue(hass, DOMAIN, ISSUE_CORE_MISSING)


def _async_core_missing_changed(
    hass: HomeAssistant, entry: DashboardConfigEntry
) -> None:
    """Re-check the repair after a core Roborock entry was removed or changed.

    Covers a core entry without a vacuum we follow, which has no reload hook of ours.
    Never raises: it runs in a dispatcher callback.
    """
    try:
        core_entries = hass.config_entries.async_entries(ROBOROCK_DOMAIN)
        if any(e.state is ConfigEntryState.LOADED for e in core_entries):
            _async_clear_core_missing(hass)
        elif all(e.disabled_by is not None for e in core_entries):
            _async_report_core_missing(hass, entry)
    except Exception as err:  # a callback must not raise into core
        _LOGGER.debug(
            "Repair check after a core entry change failed: %s", type(err).__name__
        )


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Serve the card, the commands and the photos once per Home Assistant start."""
    _LOGGER.debug("Setting up Roborock Dashboard (card registration)")
    await async_register_card(hass)
    async_register_commands(hass)
    async_register_photo_commands(hass)
    async_register_wet_dry_commands(hass)
    hass.http.register_view(PhotoView())
    hass.http.register_view(PastMapView())
    return True


async def async_setup_entry(hass: HomeAssistant, entry: DashboardConfigEntry) -> bool:  # noqa: PLR0915 - the callbacks of one setup share its local state
    """Attach a manager to every robot and wet-dry vacuum of the core Roborock entries.

    Core creates its coordinators in background tasks after an entry is loaded
    and announces each one on a dispatcher signal. So this listens to every core
    entry (loaded or not, present now or added later) and attaches a manager
    to each V1 coordinator and to each one of a wet-dry vacuum, both the ones that
    exist now and the ones that follow. There may be only one kind, or none.
    """
    # Photos of every vacuum the entry noted, also of one that is gone, expire.
    # Before anything can end the setup: without core's entry it is never ready.
    photo_stores = await _async_load_photos(hass, entry)
    past_map_stores = await _async_load_past_maps(hass, entry)
    layer_stores = await _async_load_layers(hass, entry)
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
        if all(e.disabled_by is not None for e in core_entries):
            # No core entry at all, or only disabled ones, which never recover on
            # their own. An enabled one that is not loaded yet may still load.
            _async_report_core_missing(hass, entry)
        raise ConfigEntryNotReady(
            translation_domain=DOMAIN, translation_key="core_roborock_not_loaded"
        )
    _async_clear_core_missing(hass)

    managers: list[VacuumManager] = []
    wet_dry: list[WetDryManager] = []
    added_signal = SIGNAL_MANAGER_ADDED.format(entry.entry_id)
    # The managers to announce once the entry is loaded, with the signal of each.
    unannounced: list[tuple[str, VacuumManager | WetDryManager]] = []
    reload_on_unload: set[str] = set()
    active = True

    @callback
    def deactivate() -> None:
        nonlocal active
        active = False

    @callback
    def reload_this_entry() -> Coroutine[Any, Any, None] | None:
        # Core offers no way to remove an on-unload callback (the dispatcher
        # connections above are removed by our own unload), so a stale one must be
        # inert: it only acts for the setup that registered it and while we exist.
        if active and hass.config_entries.async_get_entry(entry.entry_id):
            _LOGGER.debug("Core Roborock entry unloaded; reloading %s", entry.entry_id)
            hass.config_entries.async_schedule_reload(entry.entry_id)
            # What is returned begins at once, so the wet-dry vacuums are let go before
            # core closes the connection: that only starts once all callbacks of the
            # unload were called, also when another account was loaded before and
            # the one of core comes first. The reload stops them only later.
            return _async_stop_wet_dry(wet_dry)
        _LOGGER.debug("Core Roborock entry unloaded; ignored (we are inactive)")
        return None

    def follow_unload(core_entry: ConfigEntry) -> None:
        if core_entry.entry_id not in reload_on_unload:
            # The managers of an unloaded core entry hold dead coordinators.
            reload_on_unload.add(core_entry.entry_id)
            core_entry.async_on_unload(reload_this_entry)

    def is_refused(
        attached: Iterable[VacuumManager | WetDryManager], coordinator: Any
    ) -> bool:
        if entry.state is ConfigEntryState.UNLOAD_IN_PROGRESS:
            # A manager created now could outlive the unload and never be stopped.
            _LOGGER.debug(
                "Coordinator %s announced while unloading; skipping",
                short_id(coordinator.duid),
            )
            return True
        if any(m.duid == coordinator.duid for m in attached):
            _LOGGER.debug(
                "Coordinator %s already attached; skipping", short_id(coordinator.duid)
            )
            return True
        return False

    async def attach(core_entry: ConfigEntry, coordinator: Any) -> None:
        if is_refused(managers, coordinator):
            return
        follow_unload(core_entry)
        # The store the setup loaded, if any: never two at work on one vacuum.
        vacuum = vacuum_hash(coordinator.duid)
        manager = VacuumManager(
            hass,
            entry,
            coordinator,
            photo_stores.get(vacuum),
            past_map_stores.get(vacuum),
            layer_store=layer_stores.get(vacuum),
        )
        # A later setup takes the ones a new vacuum's manager made.
        hass.data.setdefault(_PHOTO_STORES, {})[vacuum] = manager.photos.store
        hass.data.setdefault(_PAST_MAP_STORES, {})[vacuum] = manager.past_maps
        hass.data.setdefault(_LAYER_STORES, {})[vacuum] = manager.layers
        managers.append(manager)
        # Stopped also when the setup fails or is cancelled later on: Home Assistant
        # runs this then, and after an unload, where the managers have stopped already.
        # Known limit: right after it Home Assistant cancels the entry's background
        # tasks, so core's own refresh of a vacuum that we asked for and that runs
        # just then is cancelled: core shows the vacuum as failed until its next poll.
        entry.async_on_unload(manager.async_stop)
        _LOGGER.debug(
            "Attached V1 coordinator %s of core entry %s",
            short_id(coordinator.duid),
            core_entry.entry_id,
        )
        _remember_history(hass, entry, coordinator.duid)
        await manager.async_start()
        announce_or_wait(added_signal, manager)

    async def attach_wet_dry(core_entry: ConfigEntry, coordinator: Any) -> bool:
        """Follow a wet-dry vacuum; ``False`` when the coordinator is of none.

        Never raises: the robots work whatever happens here.
        """
        manager: WetDryManager | None = None
        # Home Assistant runs the unload callbacks, and may wait for tasks, before it
        # drops runtime_data. A core that still sets up announces its devices too.
        if core_entry.state in _UNLOADING or (
            read_attr(core_entry, "runtime_data") is None
        ):
            # Core unloads or unloaded while another vacuum was attached; its unload
            # reloads us.
            _LOGGER.debug(
                "Core entry %s unloaded meanwhile; wet-dry vacuum %s not attached",
                core_entry.entry_id,
                short_id(str(read_attr(coordinator, "duid"))),
            )
            return True
        try:
            if not is_wet_dry(core_entry.runtime_data, coordinator):
                return False
            if is_refused(wet_dry, coordinator):
                return True
            # First, so that a reload of core tries again one that fails below.
            follow_unload(core_entry)
            _remember_wet_dry(hass, entry, coordinator.duid)
            manager = WetDryManager(hass, entry, coordinator)
            wet_dry.append(manager)
            # As for the robots: also when the setup fails or is cancelled later on.
            entry.async_on_unload(partial(_async_stop_wet_dry, [manager]))
            _LOGGER.debug(
                "Attached wet-dry coordinator %s of core entry %s",
                short_id(coordinator.duid),
                core_entry.entry_id,
            )
            await manager.async_start()
            announce_or_wait(SIGNAL_WET_DRY_ADDED, manager)
        except Exception as err:  # the text may hold what the vacuum sent
            _LOGGER.warning(
                "Wet-dry vacuum %s not attached: %s. Its sessions are not recorded "
                "until the integration is reloaded",
                short_id(str(read_attr(coordinator, "duid"))),
                type(err).__name__,
            )
            if manager is not None:
                wet_dry.remove(manager)
                await _async_stop_wet_dry([manager])
        return True

    @callback
    def announce_or_wait(signal: str, manager: VacuumManager | WetDryManager) -> None:
        if entry.state is ConfigEntryState.SETUP_IN_PROGRESS:
            # The commands find a vacuum only once the entry is loaded, so a client
            # that hears of it sooner, and asks at once, is told there is none.
            unannounced.append((signal, manager))
        elif active and entry.state is ConfigEntryState.LOADED:
            announce(signal, manager)
        else:
            # An unload began meanwhile, or a reload is over, whose setup has a manager
            # of its own: this one is stopped.
            _LOGGER.debug(
                "Coordinator %s ready only after an unload; not announced",
                short_id(manager.duid),
            )

    @callback
    def announce(signal: str, manager: VacuumManager | WetDryManager) -> None:
        async_dispatcher_send(hass, signal, manager)

    @callback
    def announce_when_loaded() -> None:
        if entry.state is ConfigEntryState.LOADED and unannounced:
            _LOGGER.debug(
                "Entry %s loaded; announcing %d manager(s)",
                entry.entry_id,
                len(unannounced),
            )
            now = unannounced.copy()
            unannounced.clear()
            for signal, manager in now:
                announce(signal, manager)

    def watch(core_entry: ConfigEntry) -> None:
        async def coordinator_added(coordinator: Any) -> None:
            if coordinator in core_entry.runtime_data.v1:
                _LOGGER.debug(
                    "Core entry %s announced a new V1 coordinator", core_entry.entry_id
                )
                await attach(core_entry, coordinator)
            elif not await attach_wet_dry(core_entry, coordinator):
                _LOGGER.debug(
                    "Core entry %s announced a %s coordinator; neither a V1 robot nor "
                    "a wet-dry vacuum, ignored",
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
        elif changed.domain == ROBOROCK_DOMAIN and change in (
            ConfigEntryChange.REMOVED,
            ConfigEntryChange.UPDATED,
        ):
            _async_core_missing_changed(hass, entry)

    options = dict(entry.options)

    async def entry_updated(hass: HomeAssistant, updated: DashboardConfigEntry) -> None:
        # The entry data changes when a vacuum is attached; only options reload.
        if dict(updated.options) != options:
            await _async_options_updated(hass, updated)

    entry.runtime_data = managers
    hass.data.setdefault(WET_DRY_MANAGERS, {})[entry.entry_id] = wet_dry
    entry.async_on_unload(deactivate)
    entry.async_on_unload(entry.async_on_state_change(announce_when_loaded))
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
    # After all the robots, so that none of them waits for a wet-dry vacuum.
    for core_entry in existing:
        if core_entry.state is ConfigEntryState.LOADED:
            for coordinator in read_attr(core_entry.runtime_data, "a01") or ():
                await attach_wet_dry(core_entry, coordinator)
    # Entities come last: they pick up the managers that exist now and listen
    # for the ones attached later.
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    _LOGGER.debug(
        "Entry %s set up with %d manager(s) and %d of wet-dry vacuums",
        entry.entry_id,
        len(managers),
        len(wet_dry),
    )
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
    for vacuum in _noted(entry, CONF_PHOTO_KEYS):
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
    for vacuum in filter(is_vacuum_hash, _noted(entry, CONF_PHOTO_KEYS)):
        if (store := known.get(vacuum)) is None:
            store = known[vacuum] = PastMapStore(hass, vacuum)
        stores[vacuum] = store
        try:
            await store.async_load()
        except Exception as err:
            _LOGGER.debug("Past maps %s not loaded: %s", vacuum[:6], type(err).__name__)
    return stores


async def _async_load_layers(
    hass: HomeAssistant, entry: DashboardConfigEntry
) -> dict[str, LayerStore]:
    """Load the layer stores of every vacuum the entry noted; never raises.

    As the past maps: one store per vacuum for the whole Home Assistant run,
    pruned by the manager once it has loaded the history.
    """
    known = hass.data.setdefault(_LAYER_STORES, {})
    stores: dict[str, LayerStore] = {}
    for vacuum in filter(is_vacuum_hash, _noted(entry, CONF_PHOTO_KEYS)):
        if (store := known.get(vacuum)) is None:
            store = known[vacuum] = LayerStore(hass, vacuum)
        stores[vacuum] = store
        try:
            await store.async_load()
        except Exception as err:
            _LOGGER.debug("Layers %s: not loaded: %s", vacuum[:6], type(err).__name__)
    return stores


def _noted(entry: DashboardConfigEntry, name: str) -> list[Any]:
    """Return the vacuum hashes the entry noted; anything but a list is none."""
    noted = entry.data.get(name, [])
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
    if vacuum not in (noted := _noted(entry, CONF_PHOTO_KEYS)):
        changes[CONF_PHOTO_KEYS] = [*noted, vacuum]
    if changes:
        hass.config_entries.async_update_entry(entry, data={**entry.data, **changes})


@callback
def _remember_wet_dry(
    hass: HomeAssistant, entry: DashboardConfigEntry, duid: str
) -> None:
    """Note the hash of a wet-dry vacuum, to delete its sessions on removal."""
    vacuum = vacuum_hash(duid)
    if vacuum not in (noted := _noted(entry, CONF_WET_DRY_KEYS)):
        hass.config_entries.async_update_entry(
            entry, data={**entry.data, CONF_WET_DRY_KEYS: [*noted, vacuum]}
        )


async def _async_stop_wet_dry(managers: Iterable[WetDryManager]) -> None:
    """Stop the managers of wet-dry vacuums; never raises, and may come again."""
    for manager in tuple(managers):
        try:
            await manager.async_stop()
        except Exception as err:
            _LOGGER.debug(
                "Wet-dry vacuum %s not stopped cleanly: %s",
                short_id(manager.duid),
                type(err).__name__,
            )


async def _async_remove_wet_dry(
    hass: HomeAssistant, entry: DashboardConfigEntry
) -> None:
    """Stop the wet-dry managers and delete their sessions; never raises."""
    await _async_stop_wet_dry(
        hass.data.get(WET_DRY_MANAGERS, {}).pop(entry.entry_id, [])
    )
    vacuums = _noted(entry, CONF_WET_DRY_KEYS)
    _LOGGER.debug("Deleting the sessions of %d wet-dry vacuums", len(vacuums))
    for vacuum in vacuums:
        try:
            await async_delete_wet_dry_sessions(hass, vacuum)
        except Exception as err:
            _LOGGER.debug(
                "Wet-dry sessions %s: not deleted: %s", vacuum[:6], type(err).__name__
            )


async def async_remove_entry(hass: HomeAssistant, entry: DashboardConfigEntry) -> None:
    """Delete the histories, photos and sessions of all vacuums the entry had.

    Home Assistant removes an entry also when its unload failed, so the managers
    are stopped here too: a stop waits for the photo writes under way, and no
    write may bring a deleted folder back. Stopping again does nothing.
    """
    await _async_remove_wet_dry(hass, entry)
    for manager in getattr(entry, "runtime_data", None) or []:
        try:
            await manager.async_stop()
        except Exception as err:  # the files are deleted all the same
            _LOGGER.debug(
                "Manager for %s not stopped cleanly: %s",
                short_id(manager.duid),
                type(err).__name__,
            )
    keys = entry.data.get(CONF_HISTORY_KEYS, [])
    vacuums = _noted(entry, CONF_PHOTO_KEYS)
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
    _LOGGER.debug("Deleting the layers of %d vacuums", len(vacuums))
    for vacuum in vacuums:
        try:
            await async_delete_layers(hass, vacuum)
        except Exception as err:
            _LOGGER.debug("Layers %s: not deleted: %s", vacuum[:6], type(err).__name__)
    _LOGGER.debug("Deleting the clean rows of %d vacuums", len(vacuums))
    for vacuum in vacuums:
        try:
            await async_delete_clean_rows(hass, vacuum)
        except Exception as err:
            _LOGGER.debug(
                "Clean rows %s: not deleted: %s", vacuum[:6], type(err).__name__
            )


async def _async_options_updated(
    hass: HomeAssistant, entry: DashboardConfigEntry
) -> None:
    """Reload so new options take effect."""
    _LOGGER.debug(
        "Options of %s changed (retention_cleans=%s, "
        "save_obstacle_photos=%s, photo_retention_days=%s, "
        "change_device_settings=%s, change_camera_settings=%s); reloading",
        entry.entry_id,
        entry.options.get(CONF_RETENTION, DEFAULT_RETENTION),
        save_photos(entry.options),
        photo_days(entry.options),
        change_device_settings(entry.options),
        change_camera_settings(entry.options),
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
    # Kept after an unload that failed, for the removal to stop them.
    managers = hass.data[WET_DRY_MANAGERS]
    await _async_stop_wet_dry(managers.get(entry.entry_id, []))
    for manager in entry.runtime_data:
        await manager.async_stop()
    managers.pop(entry.entry_id, None)
    _LOGGER.debug("Entry %s unloaded", entry.entry_id)
    return True
