"""The stored cleans, self-cleans and dryings of a wet-dry vacuum."""

from __future__ import annotations

import copy
import json
import logging
from dataclasses import fields, replace
from typing import Any, cast

import pytest
from homeassistant.core import HomeAssistant

from custom_components.roborock_dashboard.const import (
    DOMAIN,
    WET_DRY_ROWS_MAX,
)
from custom_components.roborock_dashboard.parsing.wet_dry import WetDryDp
from custom_components.roborock_dashboard.parsing.wet_dry_sessions import (
    Session,
    SessionKind,
    SessionTracker,
)
from custom_components.roborock_dashboard.photo_store import vacuum_hash
from custom_components.roborock_dashboard.wet_dry_store import (
    WetDrySessionStore,
    async_delete_wet_dry_sessions,
)

DUID = "fake-duid-0001"
VACUUM = vacuum_hash(DUID)
KEY = f"{DOMAIN}.wet_dry_sessions.{VACUUM}"
START = 1_800_000_000

# No field has its default: a field that is not stored would not come back.
OPEN = Session(
    SessionKind.CLEAN,
    start=START,
    end=None,
    seconds=120,
    last=START + 150,
    start_unknown=True,
    end_unknown=True,
    battery_start=90,
    battery_end=80,
    error=3,
    mode=1,
    suction=2,
    water=4,
    temperature=5,
    intensity=6,
    drying=7,
    from_setting=True,
    percent=8,
    changed=True,
    paused=True,
    lifted=START - 10,
    pauses=((START + 60, START + 90), (START + 150, None)),
    over=START + 160,
    gap_before=False,
    stopped=True,
)
CLEAN = Session(
    SessionKind.CLEAN,
    start=START,
    end=START + 600,
    seconds=540,
    last=START + 600,
    battery_start=90,
    battery_end=70,
    mode=1,
    suction=2,
    water=3,
    lifted=START - 8,
    pauses=((START + 100, START + 160),),
    over=START + 610,
    gap_before=True,
)
SELF_CLEAN = Session(
    SessionKind.SELF_CLEAN,
    start=START + 700,
    end=START + 900,
    seconds=200,
    last=START + 900,
    temperature=2,
    intensity=3,
    from_setting=True,
    gap_before=False,
    stopped=True,
)
DRYING = Session(
    SessionKind.DRYING,
    start=START + 1000,
    end=START + 8200,
    seconds=7200,
    last=START + 8200,
    end_unknown=True,
    drying=1,
    percent=55,
)


def seed(hass_storage: dict[str, Any], data: Any, version: int = 1) -> None:
    hass_storage[KEY] = {"version": version, "key": KEY, "data": data}


def stored(hass_storage: dict[str, Any]) -> list[str]:
    rows: list[str] = hass_storage[KEY]["data"]["rows"]
    return rows


async def loaded(hass: HomeAssistant) -> WetDrySessionStore:
    store = WetDrySessionStore(hass, VACUUM)
    await store.async_load()
    return store


# The format of the file, written out: a change of it needs a new version.
CLEAN_JSON = (
    '["clean",1800000000,1800000600,540,1800000600,false,false,90,70,null,'
    "1,2,3,null,null,null,false,null,false,false,"
    "1799999992,[[1800000100,1800000160]],1800000610,true,false]"
)
SELF_CLEAN_JSON = (
    '["self_clean",1800000700,1800000900,200,1800000900,false,false,null,null,'
    "null,null,null,null,2,3,null,true,null,false,false,null,[],null,false,true]"
)
DRYING_JSON = (
    '["drying",1800001000,1800008200,7200,1800008200,false,true,null,null,null,'
    "null,null,null,null,null,1,false,55,false,false,null,[],null,null,false]"
)


async def test_one_row_of_each_kind_is_stored_in_a_fixed_form(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = await loaded(hass)

    assert store.upsert([CLEAN, SELF_CLEAN, DRYING]) == (3, 0)
    await store.async_flush()

    assert hass_storage[KEY]["version"] == 1
    assert stored(hass_storage) == [CLEAN_JSON, SELF_CLEAN_JSON, DRYING_JSON]


async def test_an_open_and_a_closed_row_are_read_back_with_every_field(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    assert all(getattr(OPEN, field.name) != field.default for field in fields(Session))
    store = await loaded(hass)
    store.upsert([OPEN, DRYING])
    await store.async_flush()

    again = await loaded(hass)

    assert (again.readable, again.count) == (True, 2)
    assert again.get(OPEN.key) == OPEN
    assert again.get(DRYING.key) == DRYING
    kept = again.get(OPEN.key)
    assert kept is not None
    assert kept.kind is SessionKind.CLEAN


async def test_a_row_without_the_time_it_was_over_is_read(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    seed(hass_storage, {"rows": [json.dumps(json.loads(CLEAN_JSON)[:22])]})

    store = await loaded(hass)

    assert store.rows() == [replace(CLEAN, over=None, gap_before=None)]


# Rows as the releases before wrote them: 0.23.0 without and with the pauses, then
# 0.24.0 and 0.25.0.
OLD_CLEAN_JSON = {
    "lifted": (
        '["clean",1700000000,1700000600,540,1700000600,false,false,90,70,null,'
        "1,2,3,null,null,null,false,null,true,false]"
    ),
    "over": (
        '["clean",1700000000,1700000600,540,1700000600,false,false,90,70,null,'
        "1,2,3,null,null,null,false,null,true,false,"
        "1699999992,[[1700000100,1700000160]]]"
    ),
    "gap_before": (
        '["clean",1700000000,1700000600,540,1700000600,false,false,90,70,null,'
        "1,2,3,null,null,null,false,null,true,false,"
        "1699999992,[[1700000100,1700000160]],1700000610]"
    ),
}
OLD_CLEAN = Session(
    SessionKind.CLEAN,
    start=1700000000,
    end=1700000600,
    seconds=540,
    last=1700000600,
    battery_start=90,
    battery_end=70,
    mode=1,
    suction=2,
    water=3,
    changed=True,
)
OLD_PAUSES = ((1700000100, 1700000160),)
# What each of them has besides.
OLD_LAST: dict[str, dict[str, Any]] = {
    "lifted": {},
    "over": {"lifted": 1699999992, "pauses": OLD_PAUSES},
    "gap_before": {"lifted": 1699999992, "pauses": OLD_PAUSES, "over": 1700000610},
}
# The same as it is written again, in the length of now.
OLD_SAVED = {
    "lifted": [None, [], None, None, False],
    "over": [1699999992, [[1700000100, 1700000160]], None, None, False],
    "gap_before": [1699999992, [[1700000100, 1700000160]], 1700000610, None, False],
}


@pytest.mark.parametrize("length", ["lifted", "over", "gap_before"])
async def test_a_row_of_an_older_release_is_read(
    hass: HomeAssistant, hass_storage: dict[str, Any], length: str
) -> None:
    """``length``: the first field that the release did not have."""
    names = [field.name for field in fields(Session)]
    assert len(json.loads(OLD_CLEAN_JSON[length])) == names.index(length)
    seed(hass_storage, {"rows": [OLD_CLEAN_JSON[length]]})

    store = await loaded(hass)

    old = replace(OLD_CLEAN, **OLD_LAST[length])
    assert store.rows() == [old]
    assert (old.gap_before, old.stopped) == (None, False)
    # Saved with a new row beside it.
    assert store.upsert([SELF_CLEAN]) == (1, 0)
    await store.async_flush()
    assert hass_storage[KEY]["version"] == 1
    kept, new = stored(hass_storage)
    assert json.loads(kept) == [
        *json.loads(OLD_CLEAN_JSON["lifted"]),
        *OLD_SAVED[length],
    ]
    assert new == SELF_CLEAN_JSON


async def test_a_file_with_old_and_new_rows_is_read(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    old = [
        line.replace('"clean",1700000000', f'"clean",{1699999993 + number}')
        for number, line in enumerate(OLD_CLEAN_JSON.values())
    ]
    seed(hass_storage, {"rows": [*old, CLEAN_JSON, SELF_CLEAN_JSON]})

    store = await loaded(hass)

    assert (store.readable, store.count) == (True, 5)
    assert [row.gap_before for row in store.rows()] == [None, None, None, True, False]
    assert store.rows()[3:] == [CLEAN, SELF_CLEAN]


@pytest.mark.parametrize("mark", [0, "x"])
async def test_a_gap_mark_of_another_kind_is_refused(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    mark: Any,
) -> None:
    seed(hass_storage, {"rows": [changed_json(23, mark)]})
    before = copy.deepcopy(hass_storage[KEY])
    caplog.set_level(logging.DEBUG)

    store = await loaded(hass)
    store.upsert([SELF_CLEAN])
    await store.async_flush()

    assert (store.readable, store.count) == (False, 0)
    assert hass_storage[KEY] == before
    assert "file unreadable, left as it is" in caplog.text


async def test_a_clean_with_the_clock_set_back_in_a_sleep_is_stored(
    hass: HomeAssistant,
) -> None:
    tracker = SessionTracker()
    for wall, tick, status in (
        (0, 0, 3),
        (100, 100, 1),
        (200, 200, 2),
        (-9000, 9000, 1),
        (-8900, 9100, 2),
        (-8000, 10000, 3),
    ):
        rows = tracker.message({WetDryDp.STATUS: status}, START + wall, float(tick))
        if tick == 200:
            assert tracker.sleep()
    store = await loaded(hass)

    assert store.upsert(rows) == (1, 0)

    assert store.rows() == rows


@pytest.mark.parametrize("end", [CLEAN.end, None])
async def test_a_row_without_the_pauses_is_read(
    hass: HomeAssistant, hass_storage: dict[str, Any], end: int | None
) -> None:
    """One that was stored before a row had them, also an open paused one."""
    old = replace(CLEAN, end=end, paused=end is None, lifted=None, pauses=())
    old = replace(old, over=None, gap_before=None)
    row = json.loads(CLEAN_JSON)[:20]
    row[2], row[19] = end, end is None
    seed(hass_storage, {"rows": [json.dumps(row), DRYING_JSON]})

    store = await loaded(hass)

    assert store.rows() == [old, DRYING]


async def test_the_newer_row_of_a_session_wins_whole(hass: HomeAssistant) -> None:
    store = await loaded(hass)
    store.upsert([OPEN])
    newer = replace(
        OPEN,
        end=OPEN.last,
        error=None,
        percent=None,
        paused=False,
        pauses=OPEN.pauses[:1],
    )

    assert store.upsert([newer]) == (0, 1)

    assert store.get(OPEN.key) == newer


async def test_an_open_row_never_replaces_a_closed_one(hass: HomeAssistant) -> None:
    store = await loaded(hass)
    store.upsert([CLEAN])

    assert store.upsert([OPEN]) == (0, 0)

    assert store.get(CLEAN.key) == CLEAN
    assert store.open() is None


async def test_keys_sort_by_the_start_also_of_a_wrong_clock() -> None:
    starts = [300, 999_999_999, START]

    keys = [replace(CLEAN, start=start).key for start in starts]

    assert keys == sorted(keys)


async def test_the_open_row_is_the_one_without_an_end_recorded_last(
    hass: HomeAssistant,
) -> None:
    store = await loaded(hass)
    assert store.open() is None
    store.upsert([CLEAN])
    assert store.open() is None

    # The clock was set back before the later one.
    earlier = replace(SELF_CLEAN, end=None)
    later = replace(DRYING, start=START - 100, end=None)
    store.upsert([earlier, later, DRYING])

    assert store.open() == later


async def test_the_rows_stay_in_the_order_they_were_recorded(
    hass: HomeAssistant,
) -> None:
    store = await loaded(hass)
    later = replace(CLEAN, start=START - 3600, end=None, lifted=None, pauses=())
    store.upsert([DRYING, later])
    ended = replace(later, end=later.start + 60)
    store.upsert([ended])
    store.upsert([replace(DRYING, start=START - 1800)])
    await store.async_flush()

    again = await loaded(hass)

    assert again.rows() == store.rows()
    assert again.rows()[:2] == [DRYING, ended]


async def test_only_the_sessions_recorded_last_are_kept(hass: HomeAssistant) -> None:
    store = await loaded(hass)
    row = replace(OPEN, pauses=())
    rows = [replace(row, start=START + number) for number in range(WET_DRY_ROWS_MAX)]
    store.upsert(rows)

    # Also with a start before all of them.
    store.upsert([replace(row, start=START - 1)])

    assert store.count == WET_DRY_ROWS_MAX
    assert store.get(rows[0].key) is None
    assert store.get(rows[1].key) is not None
    assert store.rows()[-1].start == START - 1


def changed_json(position: int, value: Any) -> str:
    row = json.loads(CLEAN_JSON)
    row[position] = value
    return json.dumps(row)


@pytest.mark.parametrize(
    ("data", "version"),
    [
        ({"rows": [CLEAN_JSON]}, 2),
        ({"rows": "x"}, 1),
        ({"rows": ["[1,"]}, 1),
        ({"rows": [json.dumps({"kind": "clean"})]}, 1),
        ({"rows": [json.dumps(json.loads(CLEAN_JSON)[:19])]}, 1),
        ({"rows": [json.dumps(json.loads(CLEAN_JSON)[:21])]}, 1),
        ({"rows": [json.dumps([*json.loads(CLEAN_JSON), None])]}, 1),
        ({"rows": [changed_json(0, "mopping")]}, 1),
        ({"rows": [changed_json(0, 1)]}, 1),
        ({"rows": [changed_json(1, None)]}, 1),
        ({"rows": [changed_json(1, "1800000000")]}, 1),
        ({"rows": [changed_json(2, 1.5)]}, 1),
        ({"rows": [changed_json(2, 1799999999)]}, 1),
        ({"rows": [changed_json(3, None)]}, 1),
        ({"rows": [changed_json(4, None)]}, 1),
        ({"rows": [changed_json(4, True)]}, 1),
        ({"rows": [changed_json(5, 0)]}, 1),
        ({"rows": [changed_json(9, False)]}, 1),
        ({"rows": [changed_json(19, None)]}, 1),
        ({"rows": [changed_json(20, "1799999992")]}, 1),
        ({"rows": [changed_json(20, START + 1)]}, 1),
        ({"rows": [changed_json(21, None)]}, 1),
        ({"rows": [changed_json(21, [START + 100])]}, 1),
        ({"rows": [changed_json(21, [[START + 100]])]}, 1),
        ({"rows": [changed_json(21, [[None, START + 100]])]}, 1),
        ({"rows": [changed_json(21, [[START + 100, 1.5]])]}, 1),
        ({"rows": [changed_json(21, [[START - 1, START + 100]])]}, 1),
        ({"rows": [changed_json(21, [[START + 100, START + 99]])]}, 1),
        ({"rows": [changed_json(21, [[START, START + 9], [START + 8, START + 9]])]}, 1),
        # The clean is over, so its last pause has an end.
        ({"rows": [changed_json(21, [[START + 100, None]])]}, 1),
        ({"rows": [changed_json(21, [[START + 100, START + 601]])]}, 1),
        ({"rows": [changed_json(22, "1800000610")]}, 1),
        ({"rows": [changed_json(22, START + 599)]}, 1),
        ({"rows": [json.dumps(json.loads(CLEAN_JSON)[:24])]}, 1),
        ({"rows": [changed_json(24, None)]}, 1),
    ],
)
async def test_a_file_that_is_not_ours_is_never_written(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
    data: Any,
    version: int,
) -> None:
    seed(hass_storage, data, version)
    before = copy.deepcopy(hass_storage[KEY])
    caplog.set_level(logging.DEBUG)

    store = await loaded(hass)

    assert (store.readable, store.count) == (False, 0)
    assert store.upsert([SELF_CLEAN]) == (0, 0)
    await store.async_flush()
    await hass.async_block_till_done()
    assert hass_storage[KEY] == before
    assert (
        f"Wet-dry sessions {VACUUM[:6]}: file unreadable, left as it is: "
        in caplog.text
    )


@pytest.mark.parametrize(
    ("bad", "why"),
    [
        (replace(CLEAN, kind=cast(SessionKind, "SECRET")), "not a kind"),
        (replace(CLEAN, end=CLEAN.start - 1), "ends before it starts"),
        (replace(CLEAN, seconds=2**63), "not a number"),
        (replace(CLEAN, percent=-(2**64)), "not a number"),
        (replace(CLEAN, changed=cast(bool, 1)), "not a flag"),
        (replace(CLEAN, gap_before=cast(bool, 0)), "not a flag"),
        (replace(CLEAN, gap_before=cast(bool, "x")), "not a flag"),
        (replace(CLEAN, stopped=cast(bool, None)), "not a flag"),
        (replace(CLEAN, lifted=START + 1), "lifted after it starts"),
        (replace(CLEAN, pauses=((START, 2**63),)), "not a pause"),
        (replace(CLEAN, pauses=OPEN.pauses), "a pause without an end"),
        (replace(CLEAN, pauses=((START, START + 601),)), "a pause after its end"),
        (replace(CLEAN, over=START + 599), "over before its end"),
        # Only the last one has none.
        (replace(OPEN, pauses=((START, None), (START, START))), "not a pause"),
    ],
)
async def test_a_row_that_could_not_be_stored_is_skipped_and_logged(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
    bad: Session,
    why: str,
) -> None:
    caplog.set_level(logging.DEBUG)
    store = await loaded(hass)

    assert store.upsert([bad, DRYING]) == (1, 0)

    assert store.rows() == [DRYING]
    assert f"Wet-dry sessions {VACUUM[:6]}: a row skipped: {why}" in caplog.messages
    assert "SECRET" not in caplog.text


async def test_a_session_that_ends_in_its_first_second_is_stored(
    hass: HomeAssistant,
) -> None:
    store = await loaded(hass)

    assert store.upsert([replace(CLEAN, end=CLEAN.start, pauses=())]) == (1, 0)


async def test_the_file_holds_no_device_id(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    store = await loaded(hass)
    store.upsert([OPEN])
    await store.async_flush()

    assert DUID not in KEY
    assert DUID not in json.dumps(hass_storage[KEY])


async def test_the_file_is_deleted_for_a_vacuum_hash_only(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    seed(hass_storage, {"rows": []})

    await async_delete_wet_dry_sessions(hass, "../x")
    assert KEY in hass_storage
    assert "Not deleting wet-dry sessions: not a vacuum hash" in caplog.messages

    await async_delete_wet_dry_sessions(hass, VACUUM)

    assert KEY not in hass_storage
    assert f"Wet-dry sessions {VACUUM[:6]}: deleted" in caplog.messages
