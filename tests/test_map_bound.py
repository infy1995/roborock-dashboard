"""A value of the robot kept for one map and one version of its rooms."""

from __future__ import annotations

import logging
from collections.abc import Callable
from types import SimpleNamespace

import pytest

from custom_components.roborock_dashboard import map_bound
from custom_components.roborock_dashboard.const import MAP_READ_FRESH_SECONDS
from custom_components.roborock_dashboard.map_bound import (
    Kept,
    MapBound,
    MapChangedError,
)
from custom_components.roborock_dashboard.parsing import MapRooms
from custom_components.roborock_dashboard.parsing.map_rooms import MapFrame

FRAME = MapFrame(a=850.0, b=0.0, c=0.0, d=0.0, e=-50.0, f=0.0)


def rooms_of(flag: int, version: str) -> MapRooms:
    return MapRooms(flag, version, 1, 1, "a1", (), FRAME)


HERE = rooms_of(0, "one")
OTHERS = [rooms_of(1, "one"), rooms_of(0, "two"), None]


class Value:
    """A bound value of a robot that answers with what the test sets."""

    def __init__(self) -> None:
        self.rooms: MapRooms | None = HERE
        self.answer: object = "secret"
        self.during: Callable[[], None] = lambda: None
        self.asked = 0
        self.bound: MapBound[str] = MapBound("Thing of ...1234", lambda: self.rooms)

    async def read(self) -> object:
        self.asked += 1
        self.during()
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer

    @staticmethod
    def fit(answer: str, rooms: MapRooms) -> str:
        if answer == "elsewhere":
            raise MapChangedError("none of its 2 room(s) on the map")
        return f"{answer} on {rooms.map}"

    async def ask(self) -> Kept[str]:
        return await self.bound.ask(self.read, self.fit)


@pytest.fixture
def now(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    clock = SimpleNamespace(now=100.0)
    clock.monotonic = lambda: clock.now
    monkeypatch.setattr(map_bound, "time", clock)
    return clock


@pytest.fixture
def value(now: SimpleNamespace, caplog: pytest.LogCaptureFixture) -> Value:
    caplog.set_level(logging.DEBUG, logger=map_bound.__name__)
    return Value()


READ = Kept(0, "one", "secret on 0")


async def test_what_was_read_answers_for_ten_seconds_and_stays_known(
    value: Value, now: SimpleNamespace
) -> None:
    assert value.bound.known() is None
    assert value.bound.recent() is None

    assert await value.ask() == READ

    now.now += MAP_READ_FRESH_SECONDS - 1
    assert value.bound.recent() == READ
    now.now += 1
    assert value.bound.recent() is None
    # Whatever its age.
    assert value.bound.known() == READ


async def test_during_a_read_a_client_waits_for_it(value: Value) -> None:
    await value.ask()
    told: list[object] = []
    value.during = lambda: told.extend([value.bound.recent(), value.bound.known()])

    await value.ask()

    # Neither the value before nor ``busy``: it goes on to wait for the slot.
    assert told == [None, None]


async def test_a_failed_read_is_busy_from_its_end_and_forgets_the_value(
    value: Value, now: SimpleNamespace, caplog: pytest.LogCaptureFixture
) -> None:
    await value.ask()

    def wait() -> None:
        now.now += 20

    value.answer, value.during = ValueError("secret"), wait
    with pytest.raises(ValueError, match="secret"):
        await value.ask()

    assert value.bound.known() is None
    now.now += MAP_READ_FRESH_SECONDS - 1
    assert value.bound.recent() == "busy"
    now.now += 1
    assert value.bound.recent() is None
    # By its type only.
    assert caplog.messages == ["Thing of ...1234 not read: ValueError"]


@pytest.mark.parametrize("later", OTHERS)
async def test_rooms_that_changed_during_the_read_keep_nothing(
    value: Value, caplog: pytest.LogCaptureFixture, later: MapRooms | None
) -> None:
    def change() -> None:
        value.rooms = later

    value.during = change
    with pytest.raises(MapChangedError):
        await value.ask()
    # Not even for the map it was asked on, once that is back.
    value.rooms = HERE

    assert value.bound.known() is None
    assert value.bound.recent() == "busy"
    assert caplog.messages == [
        "Thing of ...1234 not kept: the map or its rooms changed"
    ]


async def test_an_answer_that_does_not_fit_the_map_keeps_nothing(
    value: Value, caplog: pytest.LogCaptureFixture
) -> None:
    value.answer = "elsewhere"

    with pytest.raises(MapChangedError):
        await value.ask()

    assert value.bound.recent() == "busy"
    assert caplog.messages == [
        "Thing of ...1234 not kept: none of its 2 room(s) on the map"
    ]


async def test_without_rooms_the_robot_is_not_asked(
    value: Value, caplog: pytest.LogCaptureFixture
) -> None:
    value.rooms = None

    with pytest.raises(MapChangedError):
        await value.ask()

    assert value.asked == 0
    assert value.bound.recent() is None
    assert caplog.messages == [
        "Thing of ...1234 not asked: no rooms of the current map"
    ]


@pytest.mark.parametrize("later", OTHERS)
async def test_a_value_is_never_given_for_other_rooms(
    value: Value, later: MapRooms | None
) -> None:
    await value.ask()

    value.rooms = later

    assert value.bound.known() is None
    assert value.bound.recent() == "busy"


def test_a_noted_value_answers_as_a_read_one(
    value: Value, now: SimpleNamespace
) -> None:
    value.bound.note(0, "one", "stored")

    assert value.bound.recent() == Kept(0, "one", "stored")
    now.now += MAP_READ_FRESH_SECONDS
    assert value.bound.recent() is None


@pytest.mark.parametrize(
    ("flag", "version", "stored"),
    [(1, "one", "stored"), (0, "two", "stored"), (0, "one", None)],
    ids=["another map", "another version", "not known"],
)
async def test_a_note_for_other_rooms_or_of_nothing_forgets_what_was_known(
    value: Value,
    caplog: pytest.LogCaptureFixture,
    flag: int,
    version: str,
    stored: str | None,
) -> None:
    await value.ask()

    value.bound.note(flag, version, stored)

    assert value.bound.known() is None
    # The next read asks the robot at once.
    assert value.bound.recent() is None
    told = "Thing of ...1234 not kept: the map or its rooms changed"
    assert caplog.messages == ([] if stored is None else [told])


async def test_a_forgotten_value_is_asked_again_at_once(value: Value) -> None:
    await value.ask()

    value.bound.forget()

    assert value.bound.known() is None
    assert value.bound.recent() is None


async def test_a_withheld_value_is_neither_told_nor_asked_for(
    value: Value, caplog: pytest.LogCaptureFixture
) -> None:
    await value.ask()
    why: str | None = "another mode"
    value.bound.withheld = lambda: why

    assert value.bound.known() is None
    assert value.bound.recent() == "busy"
    # It is only out of sight, until it is forgotten.
    why = None
    assert value.bound.known() == READ
    value.bound.forget_withheld()
    assert value.bound.known() == READ
    why = "another mode"
    value.bound.forget_withheld()
    value.bound.forget_withheld()
    assert caplog.messages == ["Thing of ...1234 forgotten: another mode"]
    with pytest.raises(MapChangedError, match="another mode"):
        await value.ask()
    assert value.asked == 1
    assert caplog.messages[1:] == ["Thing of ...1234 not asked: another mode"]
    why = None
    assert value.bound.recent() is None


async def test_a_value_withheld_during_the_read_is_not_kept(
    value: Value, caplog: pytest.LogCaptureFixture
) -> None:
    why: str | None = None
    value.bound.withheld = lambda: why

    def change() -> None:
        nonlocal why
        why = "another mode"

    value.during = change
    with pytest.raises(MapChangedError, match="another mode"):
        await value.ask()
    why = None

    assert value.bound.known() is None
    # Unlike a failed read, the next one asks at once.
    assert value.bound.recent() is None
    assert caplog.messages == ["Thing of ...1234 not kept: another mode"]
