import pytest
import voluptuous as vol
from homeassistant.config_entries import SOURCE_USER
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers.selector import BooleanSelector, NumberSelector
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard.const import (
    CONF_KEEP_PAST_MAPS,
    CONF_PHOTO_DAYS,
    CONF_RETENTION,
    CONF_SAVE_PHOTOS,
    DOMAIN,
)
from custom_components.roborock_dashboard.options import (
    keep_past_maps,
    photo_days,
    save_photos,
)


async def _start_user_flow(hass: HomeAssistant):
    return await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )


async def test_user_flow_creates_entry(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([])
    result = await _start_user_flow(hass)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "user"

    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "Roborock Dashboard"
    assert result["data"] == {}


async def test_flow_aborts_without_roborock(hass: HomeAssistant) -> None:
    result = await _start_user_flow(hass)
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "no_roborock"


async def test_flow_aborts_when_already_configured_single_instance(
    hass: HomeAssistant, make_roborock_entry
) -> None:
    make_roborock_entry([])
    MockConfigEntry(domain=DOMAIN).add_to_hass(hass)
    result = await _start_user_flow(hass)
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "single_instance_allowed"


async def _options_entry(hass: HomeAssistant, options: dict | None = None):
    entry = MockConfigEntry(domain=DOMAIN, options=options or {})
    entry.add_to_hass(hass)
    return entry


async def test_options_flow_saves_values(hass: HomeAssistant) -> None:
    entry = await _options_entry(hass)
    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "init"

    values = {
        CONF_RETENTION: 50,
        CONF_SAVE_PHOTOS: True,
        CONF_PHOTO_DAYS: 14,
        CONF_KEEP_PAST_MAPS: False,
    }
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], values
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"] == values
    assert entry.options == values


async def test_options_flow_defaults(hass: HomeAssistant) -> None:
    entry = await _options_entry(hass)
    result = await hass.config_entries.options.async_init(entry.entry_id)
    defaults = {str(key): key.default() for key in result["data_schema"].schema}
    assert defaults == {
        CONF_RETENTION: 30,
        CONF_SAVE_PHOTOS: False,
        CONF_PHOTO_DAYS: 7,
        CONF_KEEP_PAST_MAPS: True,
    }


async def test_options_flow_defaults_follow_saved_options(hass: HomeAssistant) -> None:
    saved = {
        CONF_RETENTION: 40,
        CONF_SAVE_PHOTOS: True,
        CONF_PHOTO_DAYS: 30,
        CONF_KEEP_PAST_MAPS: False,
    }
    entry = await _options_entry(hass, saved)
    result = await hass.config_entries.options.async_init(entry.entry_id)
    defaults = {str(key): key.default() for key in result["data_schema"].schema}
    assert defaults == saved


async def test_options_form_has_no_live_interval_field(hass: HomeAssistant) -> None:
    # An old entry may still hold the removed option; the form does not offer it.
    entry = await _options_entry(hass, {"live_refresh_seconds": 60})
    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert "live_refresh_seconds" not in {str(k) for k in result["data_schema"].schema}
    result = await hass.config_entries.options.async_configure(result["flow_id"], {})
    assert "live_refresh_seconds" not in result["data"]


async def test_options_form_has_the_photo_fields(hass: HomeAssistant) -> None:
    entry = await _options_entry(hass)
    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    selectors = {str(key): value for key, value in schema.items()}
    assert isinstance(selectors[CONF_SAVE_PHOTOS], BooleanSelector)
    assert isinstance(selectors[CONF_KEEP_PAST_MAPS], BooleanSelector)
    days = selectors[CONF_PHOTO_DAYS]
    assert isinstance(days, NumberSelector)
    assert (days.config["min"], days.config["max"]) == (1, 90)
    for refused in (0, 91):
        with pytest.raises(vol.Invalid):
            await hass.config_entries.options.async_configure(
                result["flow_id"], {CONF_PHOTO_DAYS: refused}
            )
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_PHOTO_DAYS: 90}
    )
    assert result["data"] == {
        CONF_RETENTION: 30,
        CONF_SAVE_PHOTOS: False,
        CONF_PHOTO_DAYS: 90,
        CONF_KEEP_PAST_MAPS: True,
    }


@pytest.mark.parametrize(
    ("options", "save", "days"),
    [
        ({}, False, 7),
        ({CONF_SAVE_PHOTOS: True, CONF_PHOTO_DAYS: 30.0}, True, 30),
        ({CONF_SAVE_PHOTOS: "yes", CONF_PHOTO_DAYS: "junk"}, False, 7),
        ({CONF_SAVE_PHOTOS: 1, CONF_PHOTO_DAYS: 500}, False, 90),
        ({CONF_PHOTO_DAYS: 0}, False, 1),
    ],
)
def test_photo_options_are_read_with_defaults_and_limits(
    options: dict, save: bool, days: int
) -> None:
    assert save_photos(options) is save
    assert photo_days(options) == days


@pytest.mark.parametrize(
    "values",
    [
        {CONF_RETENTION: 5},
        {CONF_RETENTION: 1001},
    ],
)
async def test_options_flow_rejects_out_of_range(
    hass: HomeAssistant, values: dict
) -> None:
    entry = await _options_entry(hass)
    result = await hass.config_entries.options.async_init(entry.entry_id)
    with pytest.raises(vol.Invalid):
        await hass.config_entries.options.async_configure(result["flow_id"], values)


@pytest.mark.parametrize(
    ("options", "keep"),
    [
        ({}, True),
        ({CONF_KEEP_PAST_MAPS: True}, True),
        ({CONF_KEEP_PAST_MAPS: False}, False),
        ({CONF_KEEP_PAST_MAPS: None}, True),
    ],
)
def test_keep_past_maps_is_on_unless_switched_off(options: dict, keep: bool) -> None:
    assert keep_past_maps(options) is keep
