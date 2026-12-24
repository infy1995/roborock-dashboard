import json
from pathlib import Path

import pytest
import voluptuous as vol
from homeassistant.config_entries import SOURCE_USER
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers.selector import (
    BooleanSelector,
    NumberSelector,
    SelectSelector,
)
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard import config_flow
from custom_components.roborock_dashboard.const import (
    CONF_CHANGE_CAMERA_SETTINGS,
    CONF_CHANGE_DEVICE_SETTINGS,
    CONF_KEEP_PAST_MAPS,
    CONF_PHOTO_DAYS,
    CONF_RETENTION,
    CONF_SAVE_PHOTOS,
    DOMAIN,
)
from custom_components.roborock_dashboard.options import (
    change_camera_settings,
    change_device_settings,
    keep_past_maps,
    may_change,
    photo_days,
    save_photos,
)
from custom_components.roborock_dashboard.parsing.device_settings import setting_groups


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
        CONF_CHANGE_DEVICE_SETTINGS: "admins",
        CONF_CHANGE_CAMERA_SETTINGS: "admins",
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
        CONF_CHANGE_DEVICE_SETTINGS: "all",
        CONF_CHANGE_CAMERA_SETTINGS: "admins",
    }


async def test_options_flow_defaults_follow_saved_options(hass: HomeAssistant) -> None:
    saved = {
        CONF_RETENTION: 40,
        CONF_SAVE_PHOTOS: True,
        CONF_PHOTO_DAYS: 30,
        CONF_KEEP_PAST_MAPS: False,
        CONF_CHANGE_DEVICE_SETTINGS: "admins",
        CONF_CHANGE_CAMERA_SETTINGS: "admins",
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
        CONF_CHANGE_DEVICE_SETTINGS: "all",
        CONF_CHANGE_CAMERA_SETTINGS: "admins",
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


@pytest.mark.parametrize(
    ("options", "changers"),
    [
        ({}, "all"),
        ({CONF_CHANGE_DEVICE_SETTINGS: "all"}, "all"),
        ({CONF_CHANGE_DEVICE_SETTINGS: "admins"}, "admins"),
        ({CONF_CHANGE_DEVICE_SETTINGS: None}, "all"),
        ({CONF_CHANGE_DEVICE_SETTINGS: "ADMINS"}, "all"),
        ({CONF_CHANGE_DEVICE_SETTINGS: True}, "all"),
        ({CONF_CHANGE_DEVICE_SETTINGS: ["admins"]}, "all"),
    ],
)
def test_only_the_choice_of_administrators_restricts(
    options: dict, changers: str
) -> None:
    assert change_device_settings(options) == changers
    assert may_change(options, "dock", is_admin=True)
    assert may_change(options, "dock", is_admin=False) is (changers == "all")


@pytest.mark.parametrize(
    ("options", "changers"),
    [
        ({}, "admins"),
        ({CONF_CHANGE_CAMERA_SETTINGS: "admins"}, "admins"),
        ({CONF_CHANGE_CAMERA_SETTINGS: "all"}, "all"),
        ({CONF_CHANGE_CAMERA_SETTINGS: None}, "admins"),
        ({CONF_CHANGE_CAMERA_SETTINGS: "ALL"}, "admins"),
        ({CONF_CHANGE_CAMERA_SETTINGS: True}, "admins"),
        ({CONF_CHANGE_CAMERA_SETTINGS: ["all"]}, "admins"),
    ],
)
def test_only_the_choice_of_all_users_opens_the_camera(
    options: dict, changers: str
) -> None:
    assert change_camera_settings(options) == changers
    assert may_change(options, "camera", is_admin=True)
    assert may_change(options, "camera", is_admin=False) is (changers == "all")


@pytest.mark.parametrize("camera", ["all", "admins"])
@pytest.mark.parametrize("device", ["all", "admins"])
def test_each_option_holds_for_its_own_groups(device: str, camera: str) -> None:
    options = {
        CONF_CHANGE_DEVICE_SETTINGS: device,
        CONF_CHANGE_CAMERA_SETTINGS: camera,
    }
    for group in setting_groups():
        if group != "camera":
            assert may_change(options, group, is_admin=False) is (device == "all")
    assert may_change(options, "camera", is_admin=False) is (camera == "all")


@pytest.mark.parametrize(
    ("option", "default"),
    [
        (CONF_CHANGE_DEVICE_SETTINGS, "all"),
        (CONF_CHANGE_CAMERA_SETTINGS, "admins"),
    ],
)
async def test_who_may_change_settings_is_chosen_in_the_form(
    hass: HomeAssistant, option: str, default: str
) -> None:
    # A damaged value would be no choice, and the form could not be saved.
    entry = await _options_entry(hass, {option: ["junk"]})
    result = await hass.config_entries.options.async_init(entry.entry_id)
    fields = {str(k): (k, v) for k, v in result["data_schema"].schema.items()}
    key, selector = fields[option]
    assert key.default() == default
    assert isinstance(selector, SelectSelector)
    choices = selector.config["options"]
    assert choices == ["all", "admins"]
    with pytest.raises(vol.Invalid):
        await hass.config_entries.options.async_configure(
            result["flow_id"], {option: "nobody"}
        )
    result = await hass.config_entries.options.async_configure(result["flow_id"], {})
    assert result["data"][option] == default

    # Every choice has its words, in each language.
    package = Path(config_flow.__file__).parent
    for name in ("strings.json", "translations/en.json", "translations/pl.json"):
        texts = json.loads((package / name).read_text(encoding="utf-8"))
        words = texts["selector"][selector.config["translation_key"]]["options"]
        assert list(words) == choices
        assert all(words.values())
