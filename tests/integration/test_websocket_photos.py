"""The websocket commands of the saved obstacle photos."""

from __future__ import annotations

import json
import logging
import re
from http import HTTPStatus
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_READ_ONLY
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import storage

from custom_components.roborock_dashboard import links, websocket_photos
from custom_components.roborock_dashboard.const import (
    CONF_CHANGE_CAMERA_SETTINGS,
    CONF_PHOTO_DAYS,
    PHOTO_URL_HOURS,
)
from custom_components.roborock_dashboard.manager import PhotoAnswer, VacuumManager
from custom_components.roborock_dashboard.patrol_photos import PatrolPhotoAnswer
from custom_components.roborock_dashboard.photos import PHOTO_RUN
from tests.entity_helpers import coordinator, manager_of, register_core_device
from tests.json_helpers import as_json
from tests.live_helpers import make_properties_api
from tests.photo_helpers import (
    DUID,
    JPG,
    PNG,
    UIDS,
    folder,
    photo,
    seed,
    seen_at,
    setup_integration,
)

PACKAGE = "custom_components.roborock_dashboard"
FIXTURE = Path(__file__).parents[1] / "fixtures" / "websocket" / "photos.json"
TAP_FIXTURE = FIXTURE.with_name("obstacle_photo.json")
PATROL_FIXTURE = FIXTURE.with_name("patrol_photos.json")
RECORD = 1_700_090_000
UNKNOWN_UID = "0" * 20
PREFIX = "roborock_dashboard/"


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


def _ours(caplog: pytest.LogCaptureFixture) -> str:
    return "\n".join(
        record.getMessage()
        for record in caplog.records
        if record.name.startswith(PACKAGE)
    )


def _register(hass: HomeAssistant, core: Any) -> str:
    """Register core's vacuum entity on the vacuum's device; return its id."""
    device = register_core_device(hass, core, DUID, "Vac")
    return (
        er.async_get(hass)
        .async_get_or_create(
            "vacuum",
            "roborock",
            DUID,
            suggested_object_id="vac",
            config_entry=core,
            device_id=device.id,
        )
        .entity_id
    )


async def _setup(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    photos: list,
    **seeding: Any,
):
    core = make_roborock_entry(
        [coordinator(DUID, properties_api=make_properties_api(None))]
    )
    entity = _register(hass, core)
    seed(hass, hass_storage, photos, **seeding)
    entry = await setup_integration(hass)
    return entry, entity


async def _ask(client, command: str, entity: str, **values: Any) -> dict[str, Any]:
    await client.send_json_auto_id(
        {"type": PREFIX + command, "entity_id": entity, **values}
    )
    return await client.receive_json()


def _three() -> list:
    return [
        photo(UIDS[0], seen_at(1, 12, 0), 49, accuracy=86),
        photo(UIDS[1], seen_at(1, 11, 0), 69, accuracy=79, starred=True),
        photo(UIDS[2], seen_at(2, 11, 0), 18),
    ]


async def test_the_list_is_that_of_the_card(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    hass_client_no_auth,
    caplog: pytest.LogCaptureFixture,
) -> None:
    seeded = _three()
    _, entity = await _setup(hass, make_roborock_entry, hass_storage, seeded)
    client = await hass_ws_client(hass)

    result = (await _ask(client, "photos", entity))["result"]

    http = await hass_client_no_auth()
    response = await http.get(result["photos"][0]["url"])
    assert response.status == HTTPStatus.OK
    assert await response.read() == JPG
    expected = json.loads(FIXTURE.read_text())
    assert [item["uid"] for item in result["photos"]] == list(UIDS[:3])
    assert [item["seen"] for item in result["photos"]] == [one.seen for one in seeded]
    for item, wanted in zip(result["photos"], expected["photos"], strict=True):
        item.update({key: wanted[key] for key in ("uid", "seen", "url")})
    # The fake vacuum has no photo trait, and saving is off by default.
    assert as_json(result) == as_json(expected | {"supported": False, "saving": False})
    assert "authSig" not in _ours(caplog)
    assert all(uid not in _ours(caplog) for uid in UIDS)
    other = await _ask(client, "photos", "vacuum.nothing")
    assert other["error"]["code"] == "not_found"


async def test_only_photos_with_a_file_are_listed_and_codes_named(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    _, entity = await _setup(
        hass,
        make_roborock_entry,
        hass_storage,
        [
            photo(UIDS[0], seen_at(1, 12, 0), 123),
            photo(UIDS[1], seen_at(1, 11, 0), None),
            photo(UIDS[2], seen_at(1, 10, 0), starred=True),
        ],
        without=(f"{UIDS[2]}.jpg",),
    )
    client = await hass_ws_client(hass)

    result = (await _ask(client, "photos", entity))["result"]

    assert [(item["type"], item["code"]) for item in result["photos"]] == [
        ("unknown", 123),
        ("obstacle", None),
    ]


async def test_star_and_delete_reach_every_subscriber(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _, entity = await _setup(hass, make_roborock_entry, hass_storage, _three())
    watcher = await hass_ws_client(hass)
    assert (await _ask(watcher, "subscribe_photos", entity))["success"]
    await watcher.receive_json()
    client = await hass_ws_client(hass)

    starred = await _ask(client, "photo_update", entity, uid=UIDS[0], starred=True)
    pushed = (await watcher.receive_json())["event"]["photos"]
    deleted = await _ask(client, "photo_delete", entity, uid=UIDS[2])
    after = (await watcher.receive_json())["event"]["photos"]

    assert starred["success"]
    assert starred["result"] is None
    assert pushed[0]["starred"] is True
    assert deleted["success"]
    assert [item["uid"] for item in after] == list(UIDS[:2])
    assert all(uid not in _ours(caplog) for uid in UIDS)


async def test_a_link_is_signed_anew_after_half_its_life(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    hass_access_token: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = [1_000.0]
    monkeypatch.setattr(links, "unix_now", lambda: now[0])
    signed = []
    signers = []

    def sign(_hass, path, _expiration, **options):
        signed.append(path)
        signers.append(options.get("refresh_token_id"))
        return f"{path}?authSig={len(signed)}"

    monkeypatch.setattr(links, "async_sign_path", sign)
    entry, entity = await _setup(
        hass, make_roborock_entry, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))]
    )
    store = manager_of(entry, DUID).photos.store
    client = await hass_ws_client(hass)
    await _ask(client, "subscribe_photos", entity)
    urls = [(await client.receive_json())["event"]["photos"][0]["url"]]

    for hours, starred in ((PHOTO_URL_HOURS / 2, True), (1, False)):
        now[0] += hours * 3600
        await store.async_set_starred(UIDS[0], starred)
        urls.append((await client.receive_json())["event"]["photos"][0]["url"])

    assert [url.rsplit("=", 1)[1] for url in urls] == ["1", "1", "2"]
    subscriber = hass.auth.async_validate_access_token(hass_access_token)
    assert subscriber is not None
    assert signers == [subscriber.id, subscriber.id]


@pytest.mark.parametrize(
    ("command", "values"),
    [("photo_update", {"starred": True}), ("photo_delete", {})],
)
async def test_a_change_is_refused_with_a_reason(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
    command: str,
    values: dict[str, Any],
) -> None:
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, _three())
    client = await hass_ws_client(hass)

    unknown = await _ask(client, command, entity, uid=UNKNOWN_UID, **values)
    assert unknown["error"]["code"] == "not_found"
    assert f"{command} of {entity} refused: no such photo" in _ours(caplog)

    for uid in ("../x", "0" * 21, UIDS[0] + "\n"):
        invalid = await _ask(client, command, entity, uid=uid, **values)
        assert invalid["error"]["code"] == "invalid_format"

    # A vacuum that is not loaded is not a photo that is gone: nothing was checked.
    other = await _ask(client, command, "vacuum.nothing", uid=UIDS[0], **values)
    assert other["error"]["code"] == "unavailable"

    async def refuse(*_: Any, **__: Any) -> None:
        raise OSError

    store = manager_of(entry, DUID).photos.store
    with monkeypatch.context() as patched:
        patched.setattr(storage.Store, "async_save", refuse)
        unwritten = await _ask(client, command, entity, uid=UIDS[0], **values)
    assert unwritten["error"]["code"] == "unavailable"
    assert f"{command} of {entity} refused: the index was not written" in _ours(caplog)

    monkeypatch.setattr(type(store), "readable", property(lambda _: False))
    unreadable = await _ask(client, command, entity, uid=UIDS[0], **values)
    assert unreadable["error"]["code"] == "unavailable"
    assert f"{command} of {entity} refused: the index is unreadable" in _ours(caplog)
    assert (await _ask(client, "photos", entity))["result"]["readable"] is False
    assert UIDS[0] not in _ours(caplog)


# Older than the seven days a photo is kept: only its star holds it.
OLD = photo(UIDS[3], seen_at(9, 11, 0), 18, starred=True)


@pytest.fixture
async def user_client(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str
) -> Any:
    """The connection of a user who is no administrator."""
    return await hass_ws_client(hass, access_token=hass_read_only_access_token)


@pytest.mark.parametrize(
    ("command", "uid", "values"),
    [
        ("photo_delete", UIDS[0], {}),
        # Without the photo too: the user is asked first of all.
        ("photo_delete", UNKNOWN_UID, {}),
        ("photo_update", OLD.uid, {"starred": False}),
    ],
    ids=["delete", "delete unknown", "take the star that keeps it"],
)
async def test_only_an_administrator_deletes(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    user_client,
    hass_read_only_user,
    caplog: pytest.LogCaptureFixture,
    command: str,
    uid: str,
    values: dict[str, Any],
) -> None:
    entry, entity = await _setup(
        hass, make_roborock_entry, hass_storage, [*_three(), OLD]
    )
    store = manager_of(entry, DUID).photos.store
    before = store.photos()
    files = set(folder(hass).iterdir())
    pushes = []
    store.add_listener(lambda: pushes.append(1))
    caplog.clear()

    answer = await _ask(user_client, command, entity, uid=uid, **values)

    assert answer["success"] is False
    assert answer["error"]["code"] == "admins_only"
    assert store.photos() == before
    assert set(folder(hass).iterdir()) == files
    assert pushes == []
    ours = _ours(caplog)
    assert (
        f"{command} of {entity} refused: only an administrator may delete photos"
        in ours
    )
    for told in (uid, hass_read_only_user.id, hass_read_only_user.name):
        assert told not in ours


async def test_an_administrator_deletes_and_takes_every_star(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    entry, entity = await _setup(
        hass, make_roborock_entry, hass_storage, [*_three(), OLD]
    )
    client = await hass_ws_client(hass)

    deleted = await _ask(client, "photo_delete", entity, uid=UIDS[0])
    unstarred = await _ask(client, "photo_update", entity, uid=OLD.uid, starred=False)

    assert deleted["success"]
    assert unstarred["success"]
    store = manager_of(entry, DUID).photos.store
    assert store.get(UIDS[0]) is None
    assert not (folder(hass) / f"{UIDS[0]}.jpg").exists()


async def test_with_the_option_every_user_deletes(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    user_client,
) -> None:
    entry, entity = await _setup(
        hass, make_roborock_entry, hass_storage, [*_three(), OLD]
    )
    hass.config_entries.async_update_entry(
        entry, options={CONF_CHANGE_CAMERA_SETTINGS: "all"}
    )
    await hass.async_block_till_done()
    live = await _ask(user_client, "live", entity)
    assert live["result"]["can_delete_photos"] is True

    deleted = await _ask(user_client, "photo_delete", entity, uid=UIDS[0])
    unstarred = await _ask(
        user_client, "photo_update", entity, uid=OLD.uid, starred=False
    )

    assert deleted["success"]
    assert unstarred["success"]


async def test_every_user_sees_and_stars(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    user_client,
) -> None:
    entry, entity = await _setup(
        hass, make_roborock_entry, hass_storage, [*_three(), OLD]
    )
    store = manager_of(entry, DUID).photos.store

    listed = await _ask(user_client, "photos", entity)
    assert len(listed["result"]["photos"]) == 4
    for uid, starred in ((UIDS[0], True), (UIDS[0], False), (OLD.uid, True)):
        answer = await _ask(
            user_client, "photo_update", entity, uid=uid, starred=starred
        )
        assert answer["success"]
        assert store.get(uid).starred is starred


@pytest.mark.parametrize(
    ("days", "age", "allowed"),
    [(1, 3, False), (30, 9, True)],
    ids=["fewer days", "more days"],
)
async def test_a_star_is_judged_by_the_days_set(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    user_client,
    days: int,
    age: int,
    allowed: bool,
) -> None:
    starred = photo(UIDS[3], seen_at(age, 11, 0), 18, starred=True)
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, [starred])
    hass.config_entries.async_update_entry(entry, options={CONF_PHOTO_DAYS: days})
    await hass.async_block_till_done()

    answer = await _ask(
        user_client, "photo_update", entity, uid=starred.uid, starred=False
    )

    assert answer["success"] is allowed
    assert allowed or answer["error"]["code"] == "admins_only"
    assert manager_of(entry, DUID).photos.store.get(starred.uid).starred is not allowed


async def test_a_star_is_judged_by_the_time_of_its_turn(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    user_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The photo comes due while the change waits for another one of the store."""
    starred = photo(UIDS[3], seen_at(1, 11, 0), 18, starred=True)
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, [starred])
    store = manager_of(entry, DUID).photos.store
    now = [starred.seen + 1]
    monkeypatch.setattr(websocket_photos, "unix_now", lambda: now[0])

    async with store._lock:
        await user_client.send_json_auto_id(
            {
                "type": f"{PREFIX}photo_update",
                "entity_id": entity,
                "uid": starred.uid,
                "starred": False,
            }
        )
        # Answered at once, so the change before it waits for its turn by then.
        assert (await _ask(user_client, "photos", entity))["success"]
        now[0] += 400 * 86400

    answer = await user_client.receive_json()
    assert answer["error"]["code"] == "admins_only"
    assert store.get(starred.uid).starred


async def test_who_may_delete_is_told_and_judged_by_the_rights_of_the_moment(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    hass_read_only_access_token: str,
    hass_read_only_user,
    user_client,
) -> None:
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, _three())
    store = manager_of(entry, DUID).photos.store
    # Opened once; an administrator beside it is told otherwise.
    live = await hass_ws_client(hass, access_token=hass_read_only_access_token)
    await _ask(live, "subscribe_live", entity)
    assert (await _event(live))["can_delete_photos"] is False
    admin = await hass_ws_client(hass)
    assert (await _ask(admin, "live", entity))["result"]["can_delete_photos"] is True

    await hass.auth.async_update_user(hass_read_only_user, group_ids=[GROUP_ID_ADMIN])
    await store.async_set_starred(UIDS[0], True)  # something to push
    assert (await _event(live))["can_delete_photos"] is True
    assert (await _ask(user_client, "photo_delete", entity, uid=UIDS[2]))["success"]
    assert (await _event(live))["can_delete_photos"] is True

    await hass.auth.async_update_user(
        hass_read_only_user, group_ids=[GROUP_ID_READ_ONLY]
    )
    refused = await _ask(user_client, "photo_delete", entity, uid=UIDS[0])
    assert refused["error"]["code"] == "admins_only"
    await store.async_set_starred(UIDS[0], False)
    assert (await _event(live))["can_delete_photos"] is False


async def test_the_list_follows_a_reload(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, _three())
    client = await hass_ws_client(hass)
    await _ask(client, "subscribe_photos", entity)
    await client.receive_json()

    hass.config_entries.async_update_entry(
        entry, options={"save_obstacle_photos": True, "photo_retention_days": 30}
    )
    await hass.async_block_till_done()

    pushed = (await client.receive_json())["event"]
    while not pushed["saving"]:
        pushed = (await client.receive_json())["event"]
    assert pushed["keep_days"] == 30


async def test_the_live_payload_says_when_there_is_a_tab(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    store = manager_of(entry, DUID).photos.store
    client = await hass_ws_client(hass)
    await _ask(client, "subscribe_live", entity)
    assert (await client.receive_json())["event"]["has_photos_tab"] is False

    await store.async_add(UIDS[0], 49, JPG, seen_at(1, 12, 0))

    assert (await client.receive_json())["event"]["has_photos_tab"] is True
    assert (await _ask(client, "live", entity))["result"]["has_photos_tab"] is True


async def _event(client) -> dict[str, Any]:
    return (await client.receive_json())["event"]


async def test_without_photos_the_tab_follows_saving_and_the_app(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    manager_of(entry, DUID).source._api.obstacle_photos = object()
    live = await hass_ws_client(hass)
    listed = await hass_ws_client(hass)
    # Saving is off by default: nothing would come.
    assert (await _ask(live, "live", entity))["result"]["has_photos_tab"] is False
    assert (await _ask(listed, "photos", entity))["result"]["supported"] is True
    await _ask(live, "subscribe_live", entity)
    assert (await _event(live))["has_photos_tab"] is False

    hass.config_entries.async_update_entry(
        entry, options={"save_obstacle_photos": True, "photo_retention_days": 7}
    )
    await hass.async_block_till_done()
    # The app's setting is not known yet.
    while not (await _event(live))["has_photos_tab"]:
        pass
    await _ask(listed, "subscribe_photos", entity)
    assert (await _event(listed))["capture_off"] is False

    collector = manager_of(entry, DUID).photos
    monkeypatch.setattr(
        collector.source, "photos_enabled", AsyncMock(return_value=False)
    )
    await collector.async_run(("enabled", None))
    assert (await _event(live))["has_photos_tab"] is False
    assert (await _event(listed))["capture_off"] is True
    # The same answer again tells nobody.
    await collector.async_run(("enabled", None))

    # A saved photo keeps the tab, whatever the settings.
    await collector.store.async_add(UIDS[0], 49, JPG, seen_at(1, 12, 0))
    assert (await _event(live))["has_photos_tab"] is True


async def test_an_unreadable_index_keeps_the_tab_of_a_vacuum_with_photos(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Whether photos are saved is not known, so the card can say why."""
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    manager = manager_of(entry, DUID)
    monkeypatch.setattr(
        type(manager.photos.store), "readable", property(lambda _: False)
    )
    client = await hass_ws_client(hass)
    # Without photo support there is nothing to say.
    assert (await _ask(client, "live", entity))["result"]["has_photos_tab"] is False
    manager.source._api.obstacle_photos = object()
    # Also with saving off.
    assert (await _ask(client, "live", entity))["result"]["has_photos_tab"] is True


async def test_a_library_without_the_photo_channel_counts_as_unsupported(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    hass.config_entries.async_update_entry(
        entry, options={"save_obstacle_photos": True, "photo_retention_days": 7}
    )
    await hass.async_block_till_done()
    manager = manager_of(entry, DUID)
    manager.source._api.obstacle_photos = object()
    client = await hass_ws_client(hass)
    assert (await _ask(client, "live", entity))["result"]["has_photos_tab"] is True
    hass.data[PHOTO_RUN].unsupported = True
    assert (await _ask(client, "live", entity))["result"]["has_photos_tab"] is False
    assert (await _ask(client, "photos", entity))["result"]["supported"] is False


async def test_a_new_manager_takes_the_subscription_over(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    """Unsubscribing leaves no listener behind, also after a move."""
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    manager = manager_of(entry, DUID)
    store = manager.photos.store
    before = len(store._listeners)
    client = await hass_ws_client(hass)
    subscribed = await _ask(client, "subscribe_photos", entity)
    await client.receive_json()
    live = await _ask(client, "subscribe_live", entity)
    await client.receive_json()
    assert len(store._listeners) == before + 2

    assert len(manager.photos._listeners) == 2

    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert len(store._listeners) == before + 2
    # The old collector keeps nobody.
    assert manager.photos._listeners == []
    collector = manager_of(entry, DUID).photos
    assert len(collector._listeners) == 2
    for number in (subscribed["id"], live["id"]):
        await client.send_json_auto_id(
            {"type": "unsubscribe_events", "subscription": number}
        )
        answer = await client.receive_json()
        while answer["type"] != "result":
            answer = await client.receive_json()
        assert answer["success"]

    assert len(store._listeners) == before
    assert collector._listeners == []


# The photo of an obstacle on the map, for a tap.


async def test_obstacle_photo_gives_a_signed_link(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    hass_client_no_auth,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A saved photo, and one that a tap left in memory."""
    entry, entity = await _setup(
        hass, make_roborock_entry, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))]
    )
    manager_of(entry, DUID).photos._hold(UIDS[1], PNG, "saving off")
    client = await hass_ws_client(hass)
    http = await hass_client_no_auth()

    for uid, content in ((UIDS[0], JPG), (UIDS[1], PNG)):
        answer = await _ask(client, "obstacle_photo", entity, uid=uid)
        assert answer["success"], answer
        assert list(answer["result"]) == ["url"]
        response = await http.get(answer["result"]["url"])
        assert response.status == HTTPStatus.OK
        assert await response.read() == content
    assert "authSig" not in _ours(caplog)
    assert all(uid not in _ours(caplog) for uid in UIDS)


async def test_obstacle_photo_answers_as_its_fixture(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    """The example the card is tested with: a link, and a refusal."""
    expected = json.loads(TAP_FIXTURE.read_text())
    _, entity = await _setup(
        hass, make_roborock_entry, hass_storage, [photo(UIDS[0], seen_at(1, 12, 0))]
    )
    client = await hass_ws_client(hass)

    result = (await _ask(client, "obstacle_photo", entity, uid=UIDS[0]))["result"]
    link = re.compile(
        r"/api/roborock_dashboard/photo/[0-9a-f]{16}/[0-9a-f]{20}\?authSig="
    )
    assert list(result) == list(expected["result"]) == ["url"]
    assert link.match(result["url"])
    assert link.match(expected["result"]["url"])

    refused = PhotoAnswer(error="busy", reason="timeline request in flight")
    with patch.object(
        VacuumManager, "async_obstacle_photo", AsyncMock(return_value=refused)
    ):
        answer = await _ask(client, "obstacle_photo", entity, uid=UIDS[0])
    assert answer["error"] == expected["error"]


async def test_obstacle_photo_not_on_the_map(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    _, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    client = await hass_ws_client(hass)
    answer = await _ask(client, "obstacle_photo", entity, uid=UNKNOWN_UID)
    assert answer["error"]["code"] == "not_found"


@pytest.mark.parametrize("code", ["not_found", "busy", "no_photo", "unavailable"])
async def test_obstacle_photo_errors(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    code: Any,
) -> None:
    _, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    client = await hass_ws_client(hass)
    refused = PhotoAnswer(error=code, reason="the reason")
    with patch.object(
        VacuumManager, "async_obstacle_photo", AsyncMock(return_value=refused)
    ) as asked:
        answer = await _ask(client, "obstacle_photo", entity, uid=UIDS[0])
    asked.assert_awaited_once_with(UIDS[0])
    assert answer["error"] == {
        "code": code,
        "message": "No photo of this obstacle now: the reason",
    }


async def test_obstacle_photo_of_a_vacuum_not_loaded_is_unavailable(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    assert await hass.config_entries.async_unload(entry.entry_id)
    client = await hass_ws_client(hass)
    answer = await _ask(client, "obstacle_photo", entity, uid=UIDS[0])
    assert answer["error"]["code"] == "unavailable"


async def test_obstacle_photo_takes_only_our_ids(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    _, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    client = await hass_ws_client(hass)
    for uid in ("FAKEPHOTO-AAA1", UIDS[0].upper(), f"{UIDS[0]}0", None):
        answer = await _ask(client, "obstacle_photo", entity, uid=uid)
        assert answer["error"]["code"] == "invalid_format"


# The photos of a patrol at one place, for a tap.


async def test_patrol_photos_answer_as_their_fixture(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    hass_client_no_auth,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Signed links to what is in memory, or a refusal; no link in the log."""
    expected = json.loads(PATROL_FIXTURE.read_text())
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    manager = manager_of(entry, DUID)
    pictures = (JPG, PNG)
    # A record of the history, as the photos go with theirs.
    with (
        patch.object(manager.history, "get", return_value=object()),
        patch.object(VacuumManager, "async_patrol_photos", autospec=True) as asked,
    ):
        manager.patrol_photos.record_id = RECORD
        manager.patrol_photos._hold(0, pictures)
        uids = manager.patrol_photos.uids(RECORD, 0)
        asked.return_value = PatrolPhotoAnswer(uids=uids)
        client = await hass_ws_client(hass)
        answer = await _ask(client, "patrol_photos", entity, record=RECORD, point=0)
        asked.assert_awaited_once_with(manager, RECORD, 0)
        links = answer["result"]["urls"]
        shape = re.compile(
            r"/api/roborock_dashboard/photo/[0-9a-f]{16}/[0-9a-f]{20}\?authSig="
        )
        assert list(answer["result"]) == list(expected["result"]) == ["urls"]
        assert all(map(shape.match, [*links, *expected["result"]["urls"]]))
        http = await hass_client_no_auth()
        served = [await (await http.get(link)).read() for link in links]
        assert served == list(pictures)

        refused = PatrolPhotoAnswer(error="no_photo", reason="the robot gave none")
        asked.return_value = refused
        answer = await _ask(client, "patrol_photos", entity, record=RECORD, point=0)
        assert answer["error"] == expected["error"]
    log = _ours(caplog)
    assert "authSig" not in log
    assert str(RECORD) not in log
    assert all(uid not in log for uid in uids)


async def test_patrol_photos_of_a_vacuum_not_loaded_are_unavailable(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    entry, entity = await _setup(hass, make_roborock_entry, hass_storage, [])
    assert await hass.config_entries.async_unload(entry.entry_id)
    client = await hass_ws_client(hass)
    answer = await _ask(client, "patrol_photos", entity, record=RECORD, point=0)
    assert answer["error"]["code"] == "unavailable"
