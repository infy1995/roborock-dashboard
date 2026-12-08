"""The saved obstacle photos in Home Assistant's Media panel."""

from __future__ import annotations

import json
import logging
from http import HTTPStatus
from pathlib import Path
from typing import Any

import pytest
from homeassistant.components import media_source
from homeassistant.components.media_player import BrowseError, MediaClass
from homeassistant.components.media_source import MediaSourceItem, Unresolvable
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr

from custom_components.roborock_dashboard.media_source import async_get_media_source
from custom_components.roborock_dashboard.parsing.obstacles import OBSTACLE_KEYS
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.photo_view import photo_url
from tests.integration.test_setup import _coordinator
from tests.photo_helpers import (
    DUID,
    JPG,
    UIDS,
    VACUUM,
    day_of,
    photo,
    seed,
    seen_at,
    setup_integration,
)

PACKAGE = "custom_components.roborock_dashboard"
COMPONENT = Path(__file__).parents[2] / "custom_components" / "roborock_dashboard"
ROOT_ID = "media-source://roborock_dashboard"
VACUUM_ID = f"{ROOT_ID}/{VACUUM}"
OTHER_DUID = "fake-duid-media-5678"
NAMES = (
    "wire cords pet_waste shoe pedestal power_strip scale fabric dustpan "
    "crossbar_furniture pet curled_fabric floor_mirror green_plant hanger "
    "plastic_bag carryout_bag card obstacle"
).split()
EN = (
    "Wire, Cords/wires, Pet waste, Footwear, Pedestal, Power strip, Scale, Fabric, "
    "Dustpan, Easily trapped furniture, Pet, Fabric/paper balls, Stand mirror, "
    "Greenery, Hanger, Plastic bag, Carryout bag, Card, Obstacle"
).split(", ")
PL = (
    "Przewód, Przewody/kable, Nieczystości zwierząt, Obuwie, Stopień, "
    "Listwa zasilania, Waga, Materiał, Szufelka, Meble powodujące łatwe "
    "zablokowanie, Zwierzę, Tkanina / papierowe kulki, Stojące lustro, "
    "Roślinność, Wieszak, Plastikowa torba, Torba na zakupy, Karta, Przeszkoda"
).split(", ")


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture(autouse=True)
async def warsaw(hass: HomeAssistant) -> None:
    """A time zone apart from UTC, so that the days are told apart."""
    await hass.config.async_set_time_zone("Europe/Warsaw")


def _ours(caplog: pytest.LogCaptureFixture) -> str:
    return "\n".join(
        record.getMessage()
        for record in caplog.records
        if record.name.startswith(PACKAGE)
    )


async def _browse(hass: HomeAssistant, media_content_id: str):
    return await media_source.async_browse_media(hass, media_content_id)


async def _resolve(hass: HomeAssistant, media_content_id: str):
    return await media_source.async_resolve_media(hass, media_content_id, None)


def _titles(node) -> list[str]:
    return [child.title for child in node.children]


def _core_device(hass: HomeAssistant, core, duid: str, name: str) -> dr.DeviceEntry:
    return dr.async_get(hass).async_get_or_create(
        config_entry_id=core.entry_id,
        identifiers={("roborock", duid)},
        name=name,
    )


async def test_browse_root_days_and_photos(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    core = make_roborock_entry([_coordinator(DUID), _coordinator(OTHER_DUID)])
    _core_device(hass, core, DUID, "Downstairs")
    # Just after local midnight: the day before in UTC.
    night = seen_at(1, 0, 30)
    evening = seen_at(2, 21, 17)
    older = seen_at(2, 8, 5)
    seed(
        hass,
        hass_storage,
        [
            photo(UIDS[0], older, 50),
            photo(UIDS[1], night, 48),
            photo(UIDS[2], evening, 49, extension="png"),
        ],
    )
    await setup_integration(hass)

    root = await _browse(hass, ROOT_ID)
    assert root.title == "Roborock Dashboard"
    assert not root.can_play
    # The other vacuum has no photo and no folder.
    assert _titles(root) == ["Downstairs"]
    assert root.children[0].media_content_id == VACUUM_ID
    assert root.children[0].can_expand
    assert not root.children[0].can_play

    vacuum = await _browse(hass, VACUUM_ID)
    assert vacuum.title == "Downstairs"
    assert _titles(vacuum) == [day_of(night), day_of(evening)]
    assert day_of(night) > day_of(evening)
    assert vacuum.children[1].media_content_id == (f"{VACUUM_ID}/day/{day_of(evening)}")

    day = await _browse(hass, f"{VACUUM_ID}/day/{day_of(evening)}")
    assert day.title == day_of(evening)
    assert _titles(day) == ["Pet, 21:17", "Pet, 08:05"]
    item = day.children[0]
    assert item.media_content_id == f"{VACUUM_ID}/photo/{UIDS[2]}"
    assert item.media_class == MediaClass.IMAGE
    assert item.media_content_type == "image/png"
    assert item.can_play
    assert not item.can_expand
    assert item.thumbnail == photo_url(VACUUM, UIDS[2])

    day = await _browse(hass, f"{VACUUM_ID}/day/{day_of(night)}")
    assert _titles(day) == ["Cords/wires, 00:30"]
    assert day.children[0].thumbnail == photo_url(VACUUM, UIDS[1])


async def test_root_comes_without_an_identifier_or_with_an_empty_one(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry([_coordinator(DUID, "Vacuum A")])
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    await setup_integration(hass)
    source = await async_get_media_source(hass)
    assert source.name == "Roborock Dashboard"

    for identifier in (None, ""):
        root = await source.async_browse_media(
            MediaSourceItem(hass, "roborock_dashboard", identifier, None)
        )
        # Without a device in the registry, core's own name of the vacuum.
        assert _titles(root) == ["Vacuum A"]


async def test_the_name_the_user_gave_the_vacuum_is_shown(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    core = make_roborock_entry([_coordinator(DUID)])
    device = _core_device(hass, core, DUID, "Downstairs")
    dr.async_get(hass).async_update_device(device.id, name_by_user="Robbie")
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    await setup_integration(hass)

    assert _titles(await _browse(hass, ROOT_ID)) == ["Robbie"]


async def test_two_vacuums_have_their_own_folders(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry(
        [_coordinator(DUID, "Upstairs"), _coordinator(OTHER_DUID, "Downstairs")]
    )
    other = vacuum_hash(OTHER_DUID)
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    seed(hass, hass_storage, [photo(UIDS[1], seen_at(1, 13, 0))], vacuum=other)
    await setup_integration(hass)

    assert _titles(await _browse(hass, ROOT_ID)) == ["Downstairs", "Upstairs"]
    # A photo is found only in the folder of its own vacuum.
    with pytest.raises(Unresolvable):
        await _resolve(hass, f"{VACUUM_ID}/photo/{UIDS[1]}")


async def test_starred_folder_only_when_there_is_one(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry([_coordinator(DUID), _coordinator(OTHER_DUID)])
    first, second = seen_at(1, 12, 0), seen_at(40, 9, 30)
    seed(
        hass,
        hass_storage,
        [photo(UIDS[0], first), photo(UIDS[1], second, 50, starred=True)],
    )
    other = vacuum_hash(OTHER_DUID)
    seed(hass, hass_storage, [photo(UIDS[2], first)], vacuum=other)
    await setup_integration(hass)

    vacuum = await _browse(hass, VACUUM_ID)
    assert _titles(vacuum) == ["Starred", day_of(first), day_of(second)]
    assert vacuum.children[0].media_content_id == f"{VACUUM_ID}/starred"
    starred = await _browse(hass, f"{VACUUM_ID}/starred")
    assert starred.title == "Starred"
    assert _titles(starred) == ["Pet, 09:30"]
    # A starred photo is also listed with its day.
    day = await _browse(hass, f"{VACUUM_ID}/day/{day_of(second)}")
    assert _titles(day) == ["Pet, 09:30"]

    assert _titles(await _browse(hass, f"{ROOT_ID}/{other}")) == [day_of(first)]
    with pytest.raises(BrowseError):
        await _browse(hass, f"{ROOT_ID}/{other}/starred")


async def test_titles_follow_the_language(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    pet, unknown, none = seen_at(1, 21, 17), seen_at(1, 21, 16), seen_at(1, 21, 15)
    seed(
        hass,
        hass_storage,
        [
            photo(UIDS[0], pet, 49, starred=True),
            photo(UIDS[1], unknown, 99),
            photo(UIDS[2], none, None),
        ],
    )
    await setup_integration(hass)
    day_id = f"{VACUUM_ID}/day/{day_of(pet)}"

    assert _titles(await _browse(hass, day_id)) == [
        "Pet, 21:17",
        "Obstacle (code 99), 21:16",
        "Obstacle, 21:15",
    ]
    await hass.config.async_update(language="pl")
    await hass.async_block_till_done()
    assert _titles(await _browse(hass, day_id)) == [
        "Zwierzę, 21:17",
        "Przeszkoda (kod 99), 21:16",
        "Przeszkoda, 21:15",
    ]
    assert _titles(await _browse(hass, VACUUM_ID))[0] == "Zatrzymane"
    assert (await _browse(hass, f"{VACUUM_ID}/starred")).title == "Zatrzymane"


async def test_one_picture_is_thumbnail_and_full_view(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seen = seen_at(1, 12, 0)
    seed(
        hass,
        hass_storage,
        [photo(UIDS[0], seen), photo(UIDS[1], seen - 60, extension="png")],
    )
    await setup_integration(hass)

    day = await _browse(hass, f"{VACUUM_ID}/day/{day_of(seen)}")
    for item, uid, mime_type in zip(
        day.children, UIDS[:2], ("image/jpeg", "image/png"), strict=True
    ):
        media = await _resolve(hass, f"{VACUUM_ID}/photo/{uid}")
        assert media.url == item.thumbnail == photo_url(VACUUM, uid)
        assert media.mime_type == item.media_content_type == mime_type


async def test_a_photo_without_its_file_is_left_out(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seen = seen_at(1, 12, 0)
    seed(
        hass,
        hass_storage,
        [
            photo(UIDS[0], seen, starred=True),
            photo(UIDS[1], seen - 60, starred=True),
        ],
        without=(f"{UIDS[1]}.jpg",),
    )
    await setup_integration(hass)

    starred = await _browse(hass, f"{VACUUM_ID}/starred")
    assert [child.thumbnail for child in starred.children] == [
        photo_url(VACUUM, UIDS[0])
    ]
    with pytest.raises(Unresolvable):
        await _resolve(hass, f"{VACUUM_ID}/photo/{UIDS[1]}")


async def test_a_vacuum_with_no_file_to_show_has_no_folder(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seed(
        hass,
        hass_storage,
        [photo(UIDS[0], seen_at(1, 12, 0), starred=True)],
        without=(f"{UIDS[0]}.jpg",),
    )
    await setup_integration(hass)

    assert (await _browse(hass, ROOT_ID)).children == []
    assert (await _browse(hass, VACUUM_ID)).children == []


async def test_an_unreadable_store_lists_nothing(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    # The index is gone while the files stay: nothing may be listed or served.
    hass_storage.clear()
    entry = await setup_integration(hass)
    assert not entry.runtime_data[0].photos.store.readable

    assert (await _browse(hass, ROOT_ID)).children == []
    with pytest.raises(Unresolvable):
        await _resolve(hass, f"{VACUUM_ID}/photo/{UIDS[0]}")


async def test_nothing_is_listed_without_the_integration_loaded(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    entry = await setup_integration(hass)

    assert await hass.config_entries.async_unload(entry.entry_id)

    assert (await _browse(hass, ROOT_ID)).children == []
    with pytest.raises(BrowseError):
        await _browse(hass, VACUUM_ID)


async def test_the_signed_link_works_without_a_header(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    hass_client_no_auth,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seen = seen_at(1, 12, 0)
    seed(hass, hass_storage, [photo(UIDS[0], seen), photo(UIDS[1], seen)])
    await setup_integration(hass)
    ws_client = await hass_ws_client(hass)

    await ws_client.send_json_auto_id(
        {
            "type": "media_source/resolve_media",
            "media_content_id": f"{VACUUM_ID}/photo/{UIDS[0]}",
        }
    )
    result = (await ws_client.receive_json())["result"]
    assert result["mime_type"] == "image/jpeg"
    url = result["url"]
    path = photo_url(VACUUM, UIDS[0])
    assert url.startswith(f"{path}?authSig=")

    client = await hass_client_no_auth()
    response = await client.get(url)
    assert response.status == HTTPStatus.OK
    assert await response.read() == JPG
    assert (await client.get(path)).status == HTTPStatus.UNAUTHORIZED
    # The signature is for that one picture.
    other = url.replace(UIDS[0], UIDS[1])
    assert (await client.get(other)).status == HTTPStatus.UNAUTHORIZED


@pytest.mark.parametrize(
    "identifier",
    [
        "0000000000000000",
        "nonsense",
        f"{VACUUM}/nonsense",
        f"{VACUUM}/day",
        f"{VACUUM}/day/2000-01-01",
        f"{VACUUM}/day/not-a-date",
        f"{VACUUM}/starred",
        f"{VACUUM}/starred/more",
        f"{VACUUM}/photo",
        f"{VACUUM}/photo/{'0' * 20}",
        f"{VACUUM}/photo/{UIDS[0]}/more",
        f"{VACUUM}/nonsense/{UIDS[0]}",
        "0000000000000000/photo/" + UIDS[0],
    ],
)
async def test_unknown_identifier_is_refused(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    identifier: str,
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seed(hass, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))])
    await setup_integration(hass)

    with pytest.raises(BrowseError):
        await _browse(hass, f"{ROOT_ID}/{identifier}")
    with pytest.raises(Unresolvable):
        await _resolve(hass, f"{ROOT_ID}/{identifier}")
    assert "Obstacle photos not browsed: unknown identifier" in _ours(caplog)
    assert "Obstacle photo not resolved: unknown identifier" in _ours(caplog)
    assert UIDS[0] not in _ours(caplog)


async def test_a_folder_is_not_played_and_a_photo_is_not_browsed(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    seen = seen_at(1, 12, 0)
    seed(hass, hass_storage, [photo(UIDS[0], seen, starred=True)])
    await setup_integration(hass)

    for media_content_id in (
        ROOT_ID,
        VACUUM_ID,
        f"{VACUUM_ID}/starred",
        f"{VACUUM_ID}/day/{day_of(seen)}",
    ):
        with pytest.raises(Unresolvable):
            await _resolve(hass, media_content_id)
    with pytest.raises(BrowseError):
        await _browse(hass, f"{VACUUM_ID}/photo/{UIDS[0]}")


@pytest.mark.parametrize(
    ("name", "names", "unknown", "starred"),
    [
        ("strings.json", EN, "Obstacle (code {code})", "Starred"),
        ("translations/en.json", EN, "Obstacle (code {code})", "Starred"),
        ("translations/pl.json", PL, "Przeszkoda (kod {code})", "Zatrzymane"),
    ],
)
def test_every_obstacle_key_has_a_translation(
    name: str, names: list[str], unknown: str, starred: str
) -> None:
    assert set(NAMES) == set(OBSTACLE_KEYS.values())
    common = json.loads((COMPONENT / name).read_text(encoding="utf-8"))["common"]
    assert common == {
        f"obstacle_{key}": text for key, text in zip(NAMES, names, strict=True)
    } | {"obstacle_unknown": unknown, "photos_starred": starred}


async def test_the_title_says_how_sure_the_robot_was(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    make_roborock_entry([_coordinator(DUID)])
    first, second, third = seen_at(1, 21, 17), seen_at(1, 21, 16), seen_at(1, 21, 15)
    seed(
        hass,
        hass_storage,
        [
            photo(UIDS[0], first, 69, accuracy=86),
            photo(UIDS[1], second, 99, accuracy=50),
            photo(UIDS[2], third, None, accuracy=1),
        ],
    )
    await setup_integration(hass)
    day_id = f"{VACUUM_ID}/day/{day_of(first)}"

    assert _titles(await _browse(hass, day_id)) == [
        "Plastic bag · 86%, 21:17",
        "Obstacle (code 99) · 50%, 21:16",
        "Obstacle · 1%, 21:15",
    ]
    await hass.config.async_update(language="pl")
    await hass.async_block_till_done()
    assert _titles(await _browse(hass, day_id))[0] == "Plastikowa torba · 86%, 21:17"
