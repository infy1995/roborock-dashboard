"""The options of the options flow, as the integration reads them."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Literal

from .const import (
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


def may_change(options: Mapping[str, Any], group: str, *, is_admin: bool) -> bool:
    """Whether a user may change the settings of a group; one option holds for all."""
    return is_admin or change_device_settings(options) == "all"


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
