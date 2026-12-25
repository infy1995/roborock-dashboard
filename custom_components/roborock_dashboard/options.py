"""The options of the options flow, as the integration reads them."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Final, Literal

from homeassistant.core import HomeAssistant

from .const import (
    CONF_CHANGE_CAMERA_SETTINGS,
    CONF_CHANGE_DEVICE_SETTINGS,
    CONF_KEEP_PAST_MAPS,
    CONF_PHOTO_DAYS,
    CONF_RETENTION,
    CONF_SAVE_PHOTOS,
    DEFAULT_PHOTO_DAYS,
    DEFAULT_RETENTION,
    MAX_PHOTO_DAYS,
    MAX_RETENTION,
    MIN_PHOTO_DAYS,
    MIN_RETENTION,
)

# Who may change settings: every user, or administrators only.
type Changers = Literal["all", "admins"]
# The group of the camera's settings and of deleting saved photos, with its own option.
CAMERA_GROUP: Final = "camera"
# The group of the vacuum's own settings; who may change them may change its schedules.
ROBOT_GROUP: Final = "robot"


def retention(options: Mapping[str, Any]) -> int:
    """Number of past cleans the history keeps."""
    return _int_option(
        options, CONF_RETENTION, DEFAULT_RETENTION, MIN_RETENTION, MAX_RETENTION
    )


def save_photos(options: Mapping[str, Any]) -> bool:
    """Whether obstacle photos are saved; only a true option turns it on."""
    return options.get(CONF_SAVE_PHOTOS) is True


def keep_past_maps(options: Mapping[str, Any]) -> bool:
    """Whether the maps of past cleans are kept; on unless switched off."""
    return options.get(CONF_KEEP_PAST_MAPS) is not False


def change_device_settings(options: Mapping[str, Any]) -> Changers:
    """Who may change the settings of the vacuum; all unless set to administrators."""
    return "admins" if options.get(CONF_CHANGE_DEVICE_SETTINGS) == "admins" else "all"


def change_camera_settings(options: Mapping[str, Any]) -> Changers:
    """Who may change the camera and delete photos; administrators unless set to all."""
    return "all" if options.get(CONF_CHANGE_CAMERA_SETTINGS) == "all" else "admins"


def may_change(options: Mapping[str, Any], group: str, *, is_admin: bool) -> bool:
    """Whether a user may change the settings of a group: the camera's has its option.

    That of the camera also decides who may delete a saved photo.
    """
    changers = (
        change_camera_settings if group == CAMERA_GROUP else change_device_settings
    )
    return is_admin or changers(options) == "all"


async def async_user_may_change(
    hass: HomeAssistant, options: Mapping[str, Any], group: str, user_id: str | None
) -> bool:
    """Whether a call of an action may change the settings of a group.

    ``user_id``: of the call's context. A call without one may: that of an automation,
    HomeKit or a voice satellite, which an administrator set up. A user that is not
    found may not.
    """
    if user_id is None:
        return True
    user = await hass.auth.async_get_user(user_id)
    return user is not None and may_change(options, group, is_admin=user.is_admin)


def photo_days(options: Mapping[str, Any]) -> int:
    """Days until a saved obstacle photo is deleted."""
    return _int_option(
        options, CONF_PHOTO_DAYS, DEFAULT_PHOTO_DAYS, MIN_PHOTO_DAYS, MAX_PHOTO_DAYS
    )


def _int_option(
    options: Mapping[str, Any], key: str, default: int, minimum: int, maximum: int
) -> int:
    """Read a number option.

    The number selector stores floats, so the option is cast to ``int``; a
    missing or unusable value falls back to the default, and the result is kept
    within the range the options form offers.
    """
    try:
        value = int(options.get(key, default))
    except (TypeError, ValueError, OverflowError):
        value = default
    return max(minimum, min(maximum, value))
