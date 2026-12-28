"""The shared row store: what it does beyond the clean rows (``test_clean_rows.py``)."""

from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import asdict, dataclass
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from custom_components.roborock_dashboard.row_store import RowStore

KEY = "roborock_dashboard.test_rows"


@dataclass(frozen=True)
class Note:
    name: str
    count: int


def note_store(
    hass: HomeAssistant, limit: int = 10, *, by_key: bool = True
) -> RowStore[str, Note]:
    return RowStore(
        hass,
        Store(hass, 1, KEY),
        logger=logging.getLogger(__name__),
        label="Notes",
        name="test",
        limit=limit,
        save_delay=1,
        key=lambda note: note.name,
        dump=asdict,
        load=lambda data: Note(**data),
        merge=lambda old, new: Note(old.name, old.count + new.count),
        refuse=lambda note: None,
        by_key=by_key,
    )


def stored(hass_storage: dict[str, Any]) -> list[dict[str, Any]]:
    return [json.loads(item) for item in hass_storage[KEY]["data"]["rows"]]


async def test_rows_with_string_keys_are_written_in_order_and_read_back(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = note_store(hass)
    await store.async_load()

    assert store.upsert([Note("b", 2), Note("a", 1)]) == (2, 0)
    await store.async_flush()

    assert stored(hass_storage) == [
        {"name": "a", "count": 1},
        {"name": "b", "count": 2},
    ]
    again = note_store(hass)
    await again.async_load()
    assert again.get("b") == Note("b", 2)


async def test_the_limit_cuts_the_smallest_keys(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = note_store(hass, limit=2)
    await store.async_load()

    # "a" is cut at once, so it does not count as added.
    assert store.upsert([Note("c", 1), Note("a", 1), Note("b", 1)]) == (2, 0)
    await store.async_flush()

    assert [note["name"] for note in stored(hass_storage)] == ["b", "c"]


async def test_without_the_order_of_the_keys_rows_keep_that_of_adding(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    def names(store: RowStore[str, Note]) -> list[str]:
        return [note.name for note in store.rows()]

    store = note_store(hass, limit=3, by_key=False)
    await store.async_load()
    store.upsert([Note("b", 1), Note("c", 1)])
    # A known one keeps its place.
    assert store.upsert([Note("a", 1), Note("b", 1)]) == (1, 1)
    assert names(store) == ["b", "c", "a"]
    await store.async_flush()
    assert [note["name"] for note in stored(hass_storage)] == ["b", "c", "a"]

    again = note_store(hass, limit=3, by_key=False)
    await again.async_load()
    assert names(again) == ["b", "c", "a"]
    # The one added first goes, not the smallest key.
    assert again.upsert([Note("0", 1)]) == (1, 0)
    assert names(again) == ["c", "a", "0"]


async def test_a_known_key_is_merged(hass: HomeAssistant) -> None:
    store = note_store(hass)
    await store.async_load()
    store.upsert([Note("a", 1)])

    assert store.upsert([Note("a", 2)]) == (0, 1)
    assert store.get("a") == Note("a", 3)


async def test_a_change_during_a_flush_is_still_to_be_written(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = note_store(hass)
    await store.async_load()
    store.upsert([Note("a", 1)])
    load = Store.async_load

    async def load_and_change(self: Store[Any]) -> Any:
        data = await load(self)
        store.upsert([Note("b", 1)])
        return data

    with monkeypatch.context() as patch:
        patch.setattr(Store, "async_load", load_and_change)
        await store.async_flush()
    assert [note["name"] for note in stored(hass_storage)] == ["a"]

    await store.async_flush()

    assert [note["name"] for note in stored(hass_storage)] == ["a", "b"]


async def test_rows_of_a_cancelled_flush_are_still_to_be_written(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = note_store(hass)
    await store.async_load()
    store.upsert([Note("a", 1)])

    async def cancelled(self: Store[Any], data: Any) -> None:
        raise asyncio.CancelledError

    with monkeypatch.context() as patch:
        patch.setattr(Store, "async_save", cancelled)
        with pytest.raises(asyncio.CancelledError):
            await store.async_flush()

    await store.async_flush()

    assert [note["name"] for note in stored(hass_storage)] == ["a"]
