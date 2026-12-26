"""A value of the robot that belongs to one map and one version of its rooms.

The cleaning order of the rooms and the settings of each room name rooms by the
numbers of the robot's current map. So what was read (or stored by a control) is
kept with the map and the version of its rooms, in memory only, and never given
for another. A read that failed is told as failed, never as an empty value. A value
the robot gives only in some modes is withheld in the others: neither read nor told.

Pure Python, no Home Assistant; whoever reads holds the control slot. Nothing
here logs a value.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Literal

from .const import MAP_READ_FRESH_SECONDS
from .parsing import MapRooms

_LOGGER = logging.getLogger(__name__)

_CHANGED = "the map or its rooms changed"


class MapChangedError(Exception):
    """What was read is of no use for the rooms of the current map.

    The message says why, never what the robot sent.
    """


@dataclass(frozen=True)
class Kept[T]:
    """A value and the map and version of its rooms it belongs to."""

    map: int
    version: str
    value: T


class MapBound[T]:
    """One value of the robot, as last read or stored for the current map."""

    def __init__(
        self,
        name: str,
        rooms: Callable[[], MapRooms | None],
        withheld: Callable[[], str | None] = lambda: None,
    ) -> None:
        """``name``: what it is and of which vacuum, for the log (a short id).

        ``rooms``: the rooms of core's current map, ``None`` without them.
        ``withheld``: why what the robot answers now may be another value than this
        one, ``None`` when it is this one.
        """
        self.name = name
        self._rooms = rooms
        self.withheld = withheld
        self._kept: Kept[T] | None = None
        # When it was last read or stored (``time.monotonic()``), a read also when
        # it failed; ``None`` while a read is under way.
        self._asked: float | None = None

    def known(self) -> Kept[T] | None:
        """The value for the map and the version of now, whatever its age."""
        kept, rooms = self._kept, self._rooms()
        if kept is None or rooms is None or self.withheld() is not None:
            return None
        if (kept.map, kept.version) != (rooms.map, rooms.version):
            return None
        return kept

    def recent(self) -> Kept[T] | Literal["busy"] | None:
        """What answers a client without a request; ``None``: ask the robot.

        ``busy``: asked less than ``MAP_READ_FRESH_SECONDS`` ago without a value for
        the rooms of now. It failed, or is of other rooms: never told as empty.
        """
        asked = self._asked
        if asked is None or time.monotonic() - asked >= MAP_READ_FRESH_SECONDS:
            return None
        return self.known() or "busy"

    async def ask(
        self,
        read: Callable[[], Awaitable[object]],
        fit: Callable[[Any, MapRooms], T],
    ) -> Kept[T]:
        """Ask the robot and keep the answer; in the control slot only.

        Without the limit of ``recent``, which is the caller's. ``fit`` makes the
        value of the answer for the rooms of the map, and raises ``MapChangedError``
        when nothing of it is on the map. Raises that error too when there are no
        rooms or they changed meanwhile, or the value is withheld, before the read or
        after it (then the next client's read asks at once), and what the read raised.
        The value before is forgotten in any case.
        """
        self._kept = None
        if (why := self.withheld()) is not None:
            self.forget()
            _LOGGER.debug("%s not asked: %s", self.name, why)
            raise MapChangedError(why)
        rooms = self._rooms()
        if rooms is None:
            _LOGGER.debug("%s not asked: no rooms of the current map", self.name)
            raise MapChangedError("no rooms of the current map")
        # Until the answer another client is told neither the old value nor ``busy``: it
        # waits for the slot, and is answered by this read.
        self._asked = None
        try:
            answer = await read()
        except Exception as err:
            _LOGGER.debug("%s not read: %s", self.name, type(err).__name__)
            raise
        finally:
            # An unanswered read lasts longer than the spacing: count from its end.
            self._asked = time.monotonic()
        now = self._rooms()
        try:
            if now is None or (now.map, now.version) != (rooms.map, rooms.version):
                raise MapChangedError(_CHANGED)
            if (why := self.withheld()) is not None:
                self.forget()
                raise MapChangedError(why)
            value = fit(answer, rooms)
        except MapChangedError as err:
            _LOGGER.debug("%s not kept: %s", self.name, err)
            raise
        self._kept = kept = Kept(rooms.map, rooms.version, value)
        return kept

    def note(self, map_flag: int, version: str, value: T | None) -> None:
        """Take the value a control stored; ``None``: it is not known.

        ``map_flag`` and ``version`` are those of the request: the value is kept
        only while they are the current ones, else nothing is. A client's next read
        then asks the robot, also within ``MAP_READ_FRESH_SECONDS``.
        """
        self.forget()
        if value is None:
            return
        rooms = self._rooms()
        if rooms is None or (rooms.map, rooms.version) != (map_flag, version):
            _LOGGER.debug("%s not kept: %s", self.name, _CHANGED)
            return
        self._kept = Kept(map_flag, version, value)
        self._asked = time.monotonic()

    def forget_withheld(self) -> None:
        """Forget the value once it is withheld, so that it is read anew after it."""
        if self._kept is not None and (why := self.withheld()) is not None:
            self.forget()
            _LOGGER.debug("%s forgotten: %s", self.name, why)

    def forget(self) -> None:
        """Know no value any more; a client's next read asks the robot."""
        self._kept = self._asked = None
