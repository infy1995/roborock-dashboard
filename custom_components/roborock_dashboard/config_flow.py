"""Config flow for Roborock Dashboard."""

from __future__ import annotations

import logging
from typing import Any

import probatio
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.core import callback
from homeassistant.helpers.selector import (
    BooleanSelector,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    SelectSelector,
    SelectSelectorConfig,
)

from .const import (
    CONF_CHANGE_CAMERA_SETTINGS,
    CONF_CHANGE_DEVICE_SETTINGS,
    CONF_KEEP_PAST_MAPS,
    CONF_PHOTO_DAYS,
    CONF_RETENTION,
    CONF_SAVE_PHOTOS,
    DEFAULT_PHOTO_DAYS,
    DEFAULT_RETENTION,
    DOMAIN,
    MAX_PHOTO_DAYS,
    MAX_RETENTION,
    MIN_PHOTO_DAYS,
    MIN_RETENTION,
    ROBOROCK_DOMAIN,
)
from .options import change_camera_settings, change_device_settings

_LOGGER = logging.getLogger(__name__)


def _number(minimum: int, maximum: int, unit: str) -> NumberSelector:
    return NumberSelector(
        NumberSelectorConfig(
            min=minimum,
            max=maximum,
            step=1,
            mode=NumberSelectorMode.BOX,
            unit_of_measurement=unit,
        )
    )


def _changers() -> SelectSelector:
    """The choice of who may change something: every user or administrators only."""
    return SelectSelector(
        SelectSelectorConfig(options=["all", "admins"], translation_key="changers")
    )


class DashboardConfigFlow(ConfigFlow, domain=DOMAIN):
    """Confirm-only flow; settings live in the options.

    ``single_config_entry`` in the manifest makes core reject a second entry
    with ``single_instance_allowed`` before this step runs.
    """

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if not self.hass.config_entries.async_entries(ROBOROCK_DOMAIN):
            return self.async_abort(reason="no_roborock")
        if user_input is not None:
            _LOGGER.debug("Creating the Roborock Dashboard entry")
            return self.async_create_entry(title="Roborock Dashboard", data={})
        return self.async_show_form(step_id="user")

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return DashboardOptionsFlow()


class DashboardOptionsFlow(OptionsFlow):
    """Retention, obstacle photos, past-clean maps and who may change settings."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(data=user_input)
        options = self.config_entry.options
        schema = probatio.Schema(
            {
                probatio.Required(
                    CONF_RETENTION,
                    default=options.get(CONF_RETENTION, DEFAULT_RETENTION),
                ): _number(MIN_RETENTION, MAX_RETENTION, "cleans"),
                probatio.Required(
                    CONF_SAVE_PHOTOS,
                    default=options.get(CONF_SAVE_PHOTOS, False),
                ): BooleanSelector(),
                probatio.Required(
                    CONF_PHOTO_DAYS,
                    default=options.get(CONF_PHOTO_DAYS, DEFAULT_PHOTO_DAYS),
                ): _number(MIN_PHOTO_DAYS, MAX_PHOTO_DAYS, "d"),
                probatio.Required(
                    CONF_KEEP_PAST_MAPS,
                    default=options.get(CONF_KEEP_PAST_MAPS, True),
                ): BooleanSelector(),
                # Through their readers: a damaged value would be no choice of the form.
                probatio.Required(
                    CONF_CHANGE_DEVICE_SETTINGS,
                    default=change_device_settings(options),
                ): _changers(),
                probatio.Required(
                    CONF_CHANGE_CAMERA_SETTINGS,
                    default=change_camera_settings(options),
                ): _changers(),
            }
        )
        return self.async_show_form(step_id="init", data_schema=schema)
