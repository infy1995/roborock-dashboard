"""The map of a past clean in the record payload, and the ``record_map`` command."""

from __future__ import annotations

import json
import logging
import re
from http import HTTPStatus
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, PropertyMock, patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.roborock_dashboard import links as links_module
from custom_components.roborock_dashboard.const import (
    CONF_KEEP_PAST_MAPS,
    DOMAIN,
    PHOTO_URL_HOURS,
)
from custom_components.roborock_dashboard.links import SignedLinks
from custom_components.roborock_dashboard.manager import PastMapAnswer, VacuumManager
from custom_components.roborock_dashboard.parsing import (
    CleanRecordDetail,
    MapObstacle,
    MapObstacles,
    PastMap,
    PatrolPoint,
)
from custom_components.roborock_dashboard.source import RawCommandSource
from custom_components.roborock_dashboard.websocket import past_map_payload
from tests.entity_helpers import coordinator, manager_of, register_core_device
from tests.json_helpers import as_json
from tests.live_helpers import make_properties_api
from tests.photo_helpers import (
    DUID,
    JPG,
    UIDS,
    photo,
    seed,
    seen_at,
)

PACKAGE = "custom_components.roborock_dashboard"
FIXTURES = Path(__file__).parents[1] / "fixtures" / "websocket"
RECORD_FIXTURE = json.loads((FIXTURES / "record.json").read_text())
EXAMPLES = json.loads((FIXTURES / "past_map.json").read_text())
RECORD = 1_700_090_000
OTHER = 1_700_000_000
MAP = b"\x89PNG\r\n\x1a\n a kept map"
ROBOT_ID = "FAKE-ROBOT-PHOTO-ID-9"
PREFIX = "roborock_dashboard/"
LINK = re.compile(r"/api/roborock_dashboard/past_map/[0-9a-f]{16}/\d+\?authSig=")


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


def _obstacles() -> MapObstacles:
    """Three pins: a saved photo, a photo that is not saved, and none."""
    return MapObstacles(
        800,
        600,
        (
            MapObstacle(ROBOT_ID, UIDS[0], UIDS[0], 49, 86, 0.25, 0.5),
            MapObstacle(ROBOT_ID + "2", UIDS[1], UIDS[1], 69, 79, 0.5, 0.5),
            MapObstacle(None, None, "0123456789abcdef", None, None, 0.75, 0.25),
        ),
    )


class Env(SimpleNamespace):
    """A set up integration: its manager, the entity and the robot's channels."""

    manager: VacuumManager
    entity: str
    api: Any
    channel: AsyncMock


async def _setup(  # noqa: PLR0913 - the knobs of one setup
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    *,
    options: dict[str, Any] | None = None,
    supports: bool = True,
    listed: bool = True,
    saved_photo: bool = True,
) -> Env:
    """The history holds ``RECORD`` and ``OTHER``; ``RECORD`` has a saved photo."""
    api = make_properties_api(None)
    channel = AsyncMock(return_value=b"")
    if supports:
        api.map_content = SimpleNamespace(
            rpc_channel=SimpleNamespace(send_command=channel)
        )
    core = make_roborock_entry([coordinator(DUID, properties_api=api)])
    device = register_core_device(hass, core, DUID, "Vac")
    entity = (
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
    seed(
        hass,
        hass_storage,
        [photo(UIDS[0], seen_at(1, 12, 0))] if saved_photo else [],
    )
    entry = MockConfigEntry(domain=DOMAIN, options=options or {})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    manager = manager_of(entry, DUID)
    # The robot lists its cleans only now: nothing in the setup asked for them.
    api.clean_summary.records = [RECORD, OTHER]
    manager.history.async_observe()
    for record_id in (RECORD, OTHER):
        manager.history._add(record_id, CleanRecordDetail(begin=record_id), False)
    if not listed:
        api.clean_summary.records = []
    return Env(manager=manager, entity=entity, api=api, channel=channel)


async def _ask(client, command: str, entity: str, **values: Any) -> dict[str, Any]:
    await client.send_json_auto_id(
        {"type": PREFIX + command, "entity_id": entity, **values}
    )
    return await client.receive_json()


async def _past_map(client, env: Env, record_id: int = RECORD) -> dict[str, Any]:
    """The ``past_map`` of a record, read without asking the robot."""
    answer = await _ask(client, "record", env.entity, record_id=record_id, fetch=False)
    assert answer["success"], answer
    result: dict[str, Any] = answer["result"]["past_map"]
    return result


async def test_payload_ready_has_stable_signed_url_across_calls(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    hass_client_no_auth,
    caplog: pytest.LogCaptureFixture,
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    assert await env.manager.past_maps.async_add(RECORD, MAP, _obstacles(), 1.0)
    client = await hass_ws_client(hass)

    first = await _past_map(client, env)
    second = await _past_map(client, env)

    assert first["status"] == "ready"
    assert LINK.match(first["url"])
    # The card's <img> keeps its address across a re-read.
    assert first["url"] == second["url"]
    response = await (await hass_client_no_auth()).get(first["url"])
    assert response.status == HTTPStatus.OK
    assert await response.read() == MAP
    assert "authSig" not in _ours(caplog)


async def test_the_link_is_signed_anew_after_half_its_life(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    hass_access_token: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = [1_000.0]
    monkeypatch.setattr(links_module, "unix_now", lambda: now[0])
    signed: list[str] = []
    signers: list[str | None] = []

    def sign(_hass, path, _expiration, **options):
        signed.append(path)
        signers.append(options.get("refresh_token_id"))
        return f"{path}?authSig={len(signed)}"

    monkeypatch.setattr(links_module, "async_sign_path", sign)
    env = await _setup(hass, make_roborock_entry, hass_storage)
    assert await env.manager.past_maps.async_add(RECORD, MAP, None, 1.0)
    client = await hass_ws_client(hass)

    urls = [(await _past_map(client, env))["url"]]
    now[0] += PHOTO_URL_HOURS * 3600 / 2
    urls.append((await _past_map(client, env))["url"])
    now[0] += 1
    urls.append((await _past_map(client, env))["url"])

    assert [url.rsplit("=", 1)[1] for url in urls] == ["1", "1", "2"]
    subscriber = hass.auth.async_validate_access_token(hass_access_token)
    assert subscriber is not None
    assert signers == [subscriber.id, subscriber.id]
    assert len(set(signed)) == 1


async def test_obstacles_have_a_link_only_for_saved_photos_and_no_robot_ids(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    hass_client_no_auth,
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    assert await env.manager.past_maps.async_add(RECORD, MAP, _obstacles(), 1.0)
    client = await hass_ws_client(hass)

    answer = await _ask(client, "record", env.entity, record_id=RECORD, fetch=False)
    past = answer["result"]["past_map"]

    assert list(past) == ["status", "url", "obstacles"]
    assert (past["obstacles"]["width"], past["obstacles"]["height"]) == (800, 600)
    items = past["obstacles"]["items"]
    assert [item["id"] for item in items] == [None, None, None]
    assert all(
        set(item)
        == {"key", "id", "type", "code", "accuracy", "x", "y", "photo_url", "photo_uid"}
        for item in items
    )
    # A link for the saved photo; none for one that is not saved, or none at all.
    assert [item["photo_url"] is not None for item in items] == [True, False, False]
    # Our own photo uid goes with every pin that has one, saved or not.
    assert [item["photo_uid"] for item in items] == [UIDS[0], UIDS[1], None]
    assert [item["type"] for item in items] == ["pet", "plastic_bag", "obstacle"]
    response = await (await hass_client_no_auth()).get(items[0]["photo_url"])
    assert response.status == HTTPStatus.OK
    assert await response.read() == JPG
    # Nothing of the robot's own ids, and no floor of its own: the record's
    # ``map_entity`` is the fallback.
    text = json.dumps(answer)
    assert ROBOT_ID not in text
    assert "floor_entity" not in text
    assert "photo_id" not in text


async def test_a_pin_with_a_saved_photo_carries_its_uid_and_link(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    caplog: pytest.LogCaptureFixture,
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    assert await env.manager.past_maps.async_add(RECORD, MAP, _obstacles(), 1.0)

    past = await _past_map(await hass_ws_client(hass), env)

    pin = past["obstacles"]["items"][0]
    assert pin["photo_uid"] == UIDS[0]
    assert pin["photo_url"].startswith("/api/roborock_dashboard/photo/")
    assert pin["photo_url"].split("?")[0].endswith(f"/{UIDS[0]}")
    assert pin["id"] is None
    # Home Assistant's own log of the answer holds the payload; ours never has it.
    assert not [
        record
        for record in caplog.records
        if record.name.startswith(PACKAGE) and UIDS[0] in record.getMessage()
    ]


async def test_a_pin_whose_photo_was_deleted_keeps_its_uid_but_has_no_link(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    caplog: pytest.LogCaptureFixture,
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    assert await env.manager.past_maps.async_add(RECORD, MAP, _obstacles(), 1.0)
    client = await hass_ws_client(hass)
    before = (await _past_map(client, env))["obstacles"]["items"][0]
    assert before["photo_uid"] == UIDS[0]

    assert await env.manager.photos.store.async_delete(UIDS[0])
    pin = (await _past_map(client, env))["obstacles"]["items"][0]

    # The pin keeps its place and its uid, but the photo is gone: no link.
    assert (pin["photo_url"], pin["photo_uid"], pin["id"]) == (None, UIDS[0], None)
    assert not [
        record
        for record in caplog.records
        if record.name.startswith(PACKAGE) and UIDS[0] in record.getMessage()
    ]


async def test_a_map_without_pins_is_ready_with_no_obstacles(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    assert await env.manager.past_maps.async_add(RECORD, MAP, None, 1.0)
    past = await _past_map(await hass_ws_client(hass), env)
    assert past["status"] == "ready"
    assert past["obstacles"] is None


@pytest.mark.parametrize(
    ("options", "supports", "listed", "given_up", "expected"),
    [
        ({}, True, True, False, EXAMPLES["pending"]),
        (
            {CONF_KEEP_PAST_MAPS: False},
            True,
            True,
            False,
            EXAMPLES["unavailable_saving_off"],
        ),
        ({}, False, True, False, EXAMPLES["unavailable"]),
        ({}, True, False, False, EXAMPLES["unavailable"]),
        ({}, True, True, True, EXAMPLES["unavailable"]),
    ],
    ids=["pending", "saving off", "unsupported", "not listed", "given up"],
)
async def test_pending_and_unavailable_statuses(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    options: dict[str, Any],
    supports: bool,
    listed: bool,
    given_up: bool,
    expected: dict[str, Any],
) -> None:
    env = await _setup(
        hass,
        make_roborock_entry,
        hass_storage,
        options=options,
        supports=supports,
        listed=listed,
    )
    if given_up:
        env.manager._maps_given_up[RECORD] = "no map: SECRET-REASON"
    client = await hass_ws_client(hass)

    past = await _past_map(client, env)

    # Only the fixed vocabulary reaches the card: no reason of the manager's own.
    assert as_json(past) == as_json(expected)


async def test_a_kept_map_is_ready_with_saving_off(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    env = await _setup(
        hass, make_roborock_entry, hass_storage, options={CONF_KEEP_PAST_MAPS: False}
    )
    assert await env.manager.past_maps.async_add(RECORD, MAP, None, 1.0)

    assert (await _past_map(await hass_ws_client(hass), env))["status"] == "ready"


async def test_the_payload_checks_the_history_for_the_record(
    hass: HomeAssistant, make_roborock_entry, hass_storage: dict[str, Any]
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    assert await env.manager.past_maps.async_add(RECORD, MAP, None, 1.0)
    links = SignedLinks(hass, None)
    assert past_map_payload(env.manager, RECORD, links)["status"] == "ready"

    env.manager.history._cache.records.pop(RECORD)

    assert past_map_payload(env.manager, RECORD, links) == {"status": "unavailable"}


async def test_a_payload_build_sends_nothing_to_the_robot(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    assert await env.manager.past_maps.async_add(OTHER, MAP, None, 1.0)
    sent = env.api.command.send.await_count
    client = await hass_ws_client(hass)

    # A record without a map (pending) and one with it (ready), read again.
    for _ in range(2):
        assert (await _past_map(client, env, RECORD))["status"] == "pending"
        assert (await _past_map(client, env, OTHER))["status"] == "ready"
    links = SignedLinks(hass, None)
    for record_id in (RECORD, OTHER):
        past_map_payload(env.manager, record_id, links)

    env.channel.assert_not_awaited()
    assert env.api.command.send.await_count == sent
    assert env.manager._map_task is None


async def test_the_record_payload_of_the_fixture(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    """The example the card is tested with: a link, pins, a link to one photo."""
    env = await _setup(hass, make_roborock_entry, hass_storage)
    stored = MapObstacles(
        800,
        600,
        (
            MapObstacle(ROBOT_ID, UIDS[0], UIDS[0], 49, 86, 0.25, 0.5),
            MapObstacle(None, None, "0123456789abcdef", None, None, 0.75, 0.25),
            MapObstacle(ROBOT_ID + "2", UIDS[1], "fedcba9876543210", 69, 79, 0.5, 0.5),
        ),
    )
    assert await env.manager.past_maps.async_add(RECORD, MAP, stored, 1.0)
    expected = RECORD_FIXTURE["past_map"]

    past = await _past_map(await hass_ws_client(hass), env)

    assert LINK.match(past["url"])
    assert LINK.match(expected["url"])
    # The keys are the stored ones, each its own (the example holds a placeholder
    # for the first, which is swapped in below, after this check).
    assert [item["key"] for item in past["obstacles"]["items"]] == [
        pin.key for pin in stored.obstacles
    ]
    for item, wanted in zip(
        past["obstacles"]["items"], expected["obstacles"]["items"], strict=True
    ):
        assert (item["photo_url"] is None) == (wanted["photo_url"] is None)
        assert (item["photo_uid"] is None) == (wanted["photo_uid"] is None)
        item.update({key: wanted[key] for key in ("key", "photo_url", "photo_uid")})
    past["url"] = expected["url"]
    assert as_json(past) == as_json(expected)


# The command.


async def test_record_map_command_follows_fetch_rules_and_errors(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    caplog: pytest.LogCaptureFixture,
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    client = await hass_ws_client(hass)

    # ``fetch`` is passed on as the card sends it: true unless it says false.
    pending = PastMapAnswer("pending")
    with patch.object(
        VacuumManager, "async_past_map", AsyncMock(return_value=pending)
    ) as asked:
        for values, fetch in (
            ({}, True),
            ({"fetch": True}, True),
            ({"fetch": False}, False),
        ):
            answer = await _ask(
                client, "record_map", env.entity, record_id=RECORD, **values
            )
            assert answer["result"] == EXAMPLES["pending"]
            assert asked.await_args.args == (RECORD, fetch)
        assert asked.await_count == 3

    # A busy robot is an error with the reason; the card shows the fallback.
    busy = PastMapAnswer("busy", "another photo or map request runs")
    caplog.clear()
    with patch.object(VacuumManager, "async_past_map", AsyncMock(return_value=busy)):
        answer = await _ask(client, "record_map", env.entity, record_id=RECORD)
    assert answer["error"] == EXAMPLES["busy"]
    assert (
        "record_map of vacuum.vac refused: another photo or map request runs"
        in _ours(caplog)
    )

    # A record the history does not hold, and the robot is not asked.
    caplog.clear()
    with patch.object(
        VacuumManager, "async_past_map", AsyncMock(return_value=pending)
    ) as asked:
        answer = await _ask(client, "record_map", env.entity, record_id=OTHER + 1)
    asked.assert_not_awaited()
    assert answer["error"]["code"] == "not_found"
    assert "record_map of vacuum.vac refused: record not in the history" in _ours(
        caplog
    )
    assert DUID not in _ours(caplog)
    assert "authSig" not in _ours(caplog)


async def test_record_map_of_a_vacuum_not_loaded_is_unavailable(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    entry = env.manager.entry
    assert await hass.config_entries.async_unload(entry.entry_id)

    answer = await _ask(
        await hass_ws_client(hass), "record_map", env.entity, record_id=RECORD
    )

    assert answer["error"]["code"] == "unavailable"


@pytest.mark.parametrize(
    ("options", "supports", "expected"),
    [
        ({CONF_KEEP_PAST_MAPS: False}, True, EXAMPLES["unavailable_saving_off"]),
        ({}, False, EXAMPLES["unavailable"]),
    ],
    ids=["saving off", "unsupported"],
)
async def test_record_map_answers_unavailable_as_a_status(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    options: dict[str, Any],
    supports: bool,
    expected: dict[str, Any],
) -> None:
    env = await _setup(
        hass, make_roborock_entry, hass_storage, options=options, supports=supports
    )

    answer = await _ask(
        await hass_ws_client(hass), "record_map", env.entity, record_id=RECORD
    )

    assert answer["success"], answer
    assert as_json(answer["result"]) == as_json(expected)
    env.channel.assert_not_awaited()


async def test_record_map_asks_the_robot_once_and_answers_ready(  # noqa: PLR0913, PLR0917 - fixtures
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
    hass_client_no_auth,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    read = AsyncMock(return_value=PastMap(MAP, _obstacles()))
    monkeypatch.setattr(env.manager.source, "record_map", read)
    client = await hass_ws_client(hass)

    # With ``fetch`` false nothing is asked.
    answer = await _ask(client, "record_map", env.entity, record_id=RECORD, fetch=False)
    assert answer["result"] == EXAMPLES["pending"]
    read.assert_not_awaited()

    answer = await _ask(client, "record_map", env.entity, record_id=RECORD)

    assert answer["success"], answer
    result = answer["result"]
    assert result["status"] == "ready"
    assert len(result["obstacles"]["items"]) == 3
    read.assert_awaited_once_with(RECORD, patrol=False)
    response = await (await hass_client_no_auth()).get(result["url"])
    assert await response.read() == MAP

    # Kept now: asked for again, it answers at once with the same link.
    again = await _ask(client, "record_map", env.entity, record_id=RECORD)
    assert again["result"]["url"] == result["url"]
    read.assert_awaited_once_with(RECORD, patrol=False)
    # The record says the same.
    assert (await _past_map(client, env))["url"] == result["url"]


async def test_links_are_forgotten_when_the_connection_closes(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    signed: list[str] = []

    def sign(_hass, path, _expiration, **_options):
        signed.append(path)
        return f"{path}?authSig={len(signed)}"

    monkeypatch.setattr(links_module, "async_sign_path", sign)
    links = SignedLinks(hass, None)
    assert links.url("/a") == links.url("/a") == "/a?authSig=1"

    # Home Assistant calls what a connection holds among its subscriptions.
    links()

    assert links.url("/a") == "/a?authSig=2"


async def test_the_payload_is_unavailable_once_the_maps_of_the_vacuum_stopped(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    env = await _setup(hass, make_roborock_entry, hass_storage)
    client = await hass_ws_client(hass)
    assert (await _past_map(client, env, OTHER)) == {"status": "pending"}
    env.manager.photos.stop_maps()
    # No reason is shown to the card, only "saving off" is one.
    assert (await _past_map(client, env, OTHER)) == {"status": "unavailable"}


async def test_the_map_of_a_patrol_tells_how_many_photos_each_place_has(
    hass: HomeAssistant,
    make_roborock_entry,
    hass_storage: dict[str, Any],
    hass_ws_client,
) -> None:
    """Only that: neither where the places are nor what the robot is asked by."""
    env = await _setup(hass, make_roborock_entry, hass_storage)
    points = (PatrolPoint(1_711_222_333, 23457, 34568, 2), PatrolPoint(1, 2, 3, 1))
    assert await env.manager.past_maps.async_add(RECORD, MAP, None, 1.0, points)
    client = await hass_ws_client(hass)
    supported = patch.object(
        RawCommandSource, "supports_patrol_photos", new_callable=PropertyMock
    )
    with supported as supports:
        supports.return_value = True
        detail = CleanRecordDetail(begin=RECORD, raw_clean_type=5)
        env.manager.history._add(RECORD, detail, False)
        past = await _past_map(client, env)
        assert past == {**EXAMPLES["patrol"], "url": past["url"]}
        supports.return_value = False
        assert "photos" not in await _past_map(client, env)
