"""The saved obstacle photos in Home Assistant's Media panel.

Identifiers: none (the vacuums with photos), ``<vacuum>`` (its folders),
``<vacuum>/starred``, ``<vacuum>/day/<date>`` and ``<vacuum>/photo/<uid>``,
where ``<vacuum>`` is the vacuum's hash. Only what has a file is listed.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

from homeassistant.components.media_player import BrowseError, MediaClass
from homeassistant.components.media_source import (
    BrowseMediaSource,
    MediaSource,
    MediaSourceItem,
    PlayMedia,
    Unresolvable,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.translation import async_get_translations
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .entity import async_get_core_device
from .manager import VacuumManager, async_get_managers
from .parsing.obstacles import OBSTACLE_KEYS
from .photo_store import PhotoSize, SavedPhoto
from .photo_view import async_find_manager, content_type, photo_url

_LOGGER = logging.getLogger(__name__)

_NAME = "Roborock Dashboard"
_SIZES: tuple[PhotoSize, ...] = ("small", "large")


async def async_get_media_source(hass: HomeAssistant) -> MediaSource:
    """Set up the media source of the obstacle photos."""
    return PhotoMediaSource(hass)


@dataclass(frozen=True)
class _Shown:
    """A saved photo with a file: which pictures stand for it."""

    photo: SavedPhoto
    thumbnail: PhotoSize
    full: PhotoSize
    mime_type: str


@callback
def _shown(manager: VacuumManager) -> list[_Shown]:
    """Return the photos of a vacuum that have a file, newest first.

    An unreadable store has none, and a starred photo may have lost its files.
    """
    store = manager.photos.store
    shown = []
    for photo in store.photos():
        paths = {
            size: path
            for size in _SIZES
            if (path := store.path(photo.uid, size)) is not None
        }
        if not paths:
            continue
        full: PhotoSize = "large" if "large" in paths else "small"
        shown.append(
            _Shown(
                photo,
                "small" if "small" in paths else "large",
                full,
                content_type(paths[full]),
            )
        )
    return shown


def _day(shown: _Shown) -> str:
    local = dt_util.as_local(dt_util.utc_from_timestamp(shown.photo.seen))
    return local.date().isoformat()


def _title(shown: _Shown, names: dict[str, str]) -> str:
    code = shown.photo.code
    if code is None:
        name = names["obstacle_obstacle"]
    elif key := OBSTACLE_KEYS.get(code):
        name = names[f"obstacle_{key}"]
    else:
        name = names["obstacle_unknown"].replace("{code}", str(code))
    local = dt_util.as_local(dt_util.utc_from_timestamp(shown.photo.seen))
    return f"{name}, {local:%H:%M}"


def _folder(
    identifier: str | None,
    title: str,
    children: list[BrowseMediaSource],
    children_class: MediaClass = MediaClass.DIRECTORY,
) -> BrowseMediaSource:
    return BrowseMediaSource(
        domain=DOMAIN,
        identifier=identifier,
        media_class=MediaClass.DIRECTORY,
        media_content_type="",
        title=title,
        can_play=False,
        can_expand=True,
        children=children,
        children_media_class=children_class,
    )


class PhotoMediaSource(MediaSource):
    """The obstacle photos of every vacuum, by day."""

    name = _NAME

    def __init__(self, hass: HomeAssistant) -> None:
        super().__init__(DOMAIN)
        self.hass = hass

    async def async_resolve_media(self, item: MediaSourceItem) -> PlayMedia:
        """Return the large picture of a photo, or the small one without it."""
        match (item.identifier or "").split("/"):
            case [vacuum, "photo", uid] if manager := async_find_manager(
                self.hass, vacuum
            ):
                for shown in _shown(manager):
                    if shown.photo.uid == uid:
                        return PlayMedia(
                            photo_url(vacuum, uid, shown.full), shown.mime_type
                        )
        _LOGGER.debug("Obstacle photo not resolved: unknown identifier")
        raise Unresolvable("Unknown obstacle photo")

    async def async_browse_media(self, item: MediaSourceItem) -> BrowseMediaSource:
        """Return a folder with what it holds; a photo is not a folder."""
        # Without an identifier Home Assistant gives ``None``.
        identifier = item.identifier or ""
        translations = await async_get_translations(
            self.hass, self.hass.config.language, "common", [DOMAIN]
        )
        prefix = f"component.{DOMAIN}.common."
        names = {key.removeprefix(prefix): text for key, text in translations.items()}
        if not identifier:
            return self._root()
        vacuum, *rest = identifier.split("/")
        if manager := async_find_manager(self.hass, vacuum):
            photos = _shown(manager)
            match rest:
                case []:
                    return self._vacuum(manager, photos, names)
                case ["starred"] if starred := [p for p in photos if p.photo.starred]:
                    return self._photos(
                        vacuum, identifier, names["photos_starred"], starred, names
                    )
                case ["day", day] if of_day := [p for p in photos if _day(p) == day]:
                    return self._photos(vacuum, identifier, day, of_day, names)
        _LOGGER.debug("Obstacle photos not browsed: unknown identifier")
        raise BrowseError("Unknown obstacle photo folder")

    def _root(self) -> BrowseMediaSource:
        folders = [
            _folder(manager.photos.vacuum, self._vacuum_name(manager), [])
            for manager in async_get_managers(self.hass)
            if _shown(manager)
        ]
        return _folder(None, _NAME, sorted(folders, key=lambda folder: folder.title))

    def _vacuum(
        self, manager: VacuumManager, photos: list[_Shown], names: dict[str, str]
    ) -> BrowseMediaSource:
        vacuum = manager.photos.vacuum
        children = []
        if any(shown.photo.starred for shown in photos):
            children.append(_folder(f"{vacuum}/starred", names["photos_starred"], []))
        # ``photos`` are newest first, so the days are too.
        children += [
            _folder(f"{vacuum}/day/{day}", day, [])
            for day in dict.fromkeys(map(_day, photos))
        ]
        return _folder(vacuum, self._vacuum_name(manager), children)

    def _photos(
        self,
        vacuum: str,
        identifier: str,
        title: str,
        photos: list[_Shown],
        names: dict[str, str],
    ) -> BrowseMediaSource:
        children = [
            BrowseMediaSource(
                domain=DOMAIN,
                identifier=f"{vacuum}/photo/{shown.photo.uid}",
                media_class=MediaClass.IMAGE,
                media_content_type=shown.mime_type,
                title=_title(shown, names),
                can_play=True,
                can_expand=False,
                thumbnail=photo_url(vacuum, shown.photo.uid, shown.thumbnail),
            )
            for shown in photos
        ]
        return _folder(identifier, title, children, MediaClass.IMAGE)

    def _vacuum_name(self, manager: VacuumManager) -> str:
        """Return the name of the vacuum's device, as the user may have set it."""
        device = async_get_core_device(self.hass, manager.duid)
        if device and (name := device.name_by_user or device.name):
            return name
        return str(manager.coordinator.device_info["name"])
