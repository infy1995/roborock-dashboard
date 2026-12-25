"""Selects of three settings of the dock that core polls and has no entity for.

A change goes the way of the card's: ``async_control`` with ``set_device_setting``, so
the same allowlist, checks, slot and read-back. Nothing is sent but on a call of the
select's actions, by a person, an automation or another caller of Home Assistant; the
state is not restored.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Final

from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers.device_registry import DeviceEntry
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import DashboardConfigEntry
from .const import DOMAIN
from .control import ControlResult, async_control
from .entity import LiveDashboardEntity, async_add_manager_entities
from .live import DeviceRow, LiveClean
from .manager import VacuumManager
from .options import async_user_may_change
from .parsing import CleanTimelineEvent
from .util import short_id

_LOGGER = logging.getLogger(__name__)

# The control slot of the vacuum decides which change goes when.
PARALLEL_UPDATES = 0

GROUP: Final = "dock"
# The settings, and of each the option (a translation key) for the robot's code.
SETTINGS: Final[Mapping[str, Mapping[str, str]]] = {
    "dust_collection_switch": {
        "0": "never",
        "1": "after_clean",
        "2": "during_clean",
    },
    "smart_wash": {
        "room": "after_room",
        "600": "every_10_min",
        "900": "every_15_min",
        "1200": "every_20_min",
        "1500": "every_25_min",
    },
    "wash_towel_mode": {
        "10": "automatic",
        "0": "low",
        "1": "medium",
        "2": "high",
    },
}
# The message for each way a change of these settings can end but ``ok``.
ERRORS: Final[Mapping[str, str]] = {
    "admins_only": "setting_admins_only",
    "not_offered": "setting_not_offered",
    "robot_busy": "setting_robot_busy",
    "busy": "setting_busy",
    "unavailable": "setting_unavailable",
    "timeout": "setting_timeout",
    "failed": "setting_failed",
}


async def async_setup_entry(
    hass: HomeAssistant,
    entry: DashboardConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Add the selects of the settings that each vacuum has.

    Also later, once: when core's first reads failed (the vacuum was offline as Home
    Assistant started), a row comes with a later update of core.
    """

    def selects(manager: VacuumManager, device: DeviceEntry) -> list[Entity]:
        added: set[str] = set()

        def missing(live: LiveClean) -> list[Entity]:
            keys = [k for k in SETTINGS if k not in added and _row(live, k) is not None]
            _LOGGER.debug(
                "Selects of %s: %s", short_id(manager.duid), ", ".join(keys) or "none"
            )
            added.update(keys)
            return [DockSettingSelect(manager, key, device) for key in keys]

        @callback
        def follow(live: LiveClean, _events: tuple[CleanTimelineEvent, ...]) -> None:
            # The manager logs what a listener raises; nothing gets to core.
            if entry.state is not ConfigEntryState.UNLOAD_IN_PROGRESS and any(
                key not in added and _row(live, key) is not None for key in SETTINGS
            ):
                async_add_entities(missing(live))

        entry.async_on_unload(manager.add_live_listener(follow))
        return missing(manager.live)

    async_add_manager_entities(hass, entry, async_add_entities, selects)


def _row(live: LiveClean, key: str) -> DeviceRow | None:
    """The row of the setting as the card shows it; ``None``: its value is not known."""
    return next(
        (row for row in live.device_settings if (row.group, row.key) == (GROUP, key)),
        None,
    )


def _error(result: ControlResult) -> HomeAssistantError:
    """What the caller is told: why nothing was changed, or that it is not sure."""
    kind = ServiceValidationError if result.code == "refused" else HomeAssistantError
    return kind(
        translation_domain=DOMAIN,
        translation_key=ERRORS.get(result.reason or result.code, "setting_failed"),
    )


class DockSettingSelect(LiveDashboardEntity, SelectEntity):
    """One setting of the dock, with the value and the options of the card's row."""

    _attr_entity_category = EntityCategory.CONFIG
    _attr_entity_registry_enabled_default = False

    def __init__(self, manager: VacuumManager, key: str, device: DeviceEntry) -> None:
        super().__init__(manager, key, device)
        self._key = key
        self._codes = {option: code for code, option in SETTINGS[key].items()}
        self._attr_options = []
        self._take(manager.live)

    def _take(self, live: LiveClean) -> bool:
        """Take the value and the options of the row; whether any of them changed.

        A value that the robot offers no choice for is its own only option, else Home
        Assistant would not show it; choosing it is refused. One that has no name here
        is not known.
        """
        names = SETTINGS[self._key]
        row = _row(live, self._key)
        value = None if row is None or row.value is None else row.value
        codes = () if row is None or value is None else row.options or (value,)
        current = None if value is None else names.get(value)
        options = [names[code] for code in codes if code in names]
        if (current, options) == (self._attr_current_option, self._attr_options):
            return False
        self._attr_current_option, self._attr_options = current, options
        return True

    async def async_added_to_hass(self) -> None:
        # The live state may have moved on since the entity was built.
        self._take(self._manager.live)
        await super().async_added_to_hass()

    @callback
    def _handle_live(
        self, live: LiveClean, events: tuple[CleanTimelineEvent, ...]
    ) -> None:
        if self._take(live):
            self.async_write_ha_state()

    async def async_select_option(self, option: str) -> None:
        """Change the setting as the card does; raise unless it went through."""
        # First of all: another call sets its own context as soon as this one waits.
        user_id = None if self._context is None else self._context.user_id
        manager = self._manager
        if not await async_user_may_change(
            self.hass, manager.entry.options, GROUP, user_id
        ):
            _LOGGER.debug(
                "Control set_device_setting of %s: refused (admins_only)",
                short_id(manager.duid),
            )
            raise _error(ControlResult("refused", "admins_only"))
        result = await async_control(
            manager,
            "set_device_setting",
            {"group": GROUP, "setting": self._key, "option": self._codes[option]},
        )
        if result.code != "ok":
            raise _error(result)
