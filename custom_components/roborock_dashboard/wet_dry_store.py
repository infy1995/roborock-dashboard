"""The cleans, self-cleans and dryings of a wet-dry vacuum, kept for good.

The vacuum keeps no history of its own, so a session that is not stored here is
lost. A row holds the session's times, raw codes and flags, and no device id.
"""

from __future__ import annotations

import logging
from dataclasses import fields
from operator import attrgetter
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import (
    DOMAIN,
    WET_DRY_ROWS_MAX,
    WET_DRY_ROWS_SAVE_DELAY,
    WET_DRY_STORAGE_VERSION,
)
from .parsing.wet_dry_sessions import Session, SessionKind
from .photo_store import is_vacuum_hash
from .row_store import RowStore, is_int, why_unloadable

_LOGGER = logging.getLogger(__name__)

# The order in which a row is stored.
_FIELDS = tuple(field.name for field in fields(Session))
# How many of them a row may have: one stored before the last ones were kept has less.
_LENGTHS = frozenset(
    {
        _FIELDS.index("lifted"),
        _FIELDS.index("over"),
        _FIELDS.index("gap_before"),
        len(_FIELDS),
    }
)
_NUMBERS = frozenset({"start", "seconds", "last"})
_FLAGS = frozenset(
    {"start_unknown", "end_unknown", "from_setting", "changed", "paused", "stopped"}
)
# Those that may also be unknown.
_MAYBE_FLAGS = frozenset({"gap_before"})


def _to_json(row: Session) -> list[Any]:
    """Return the row as a JSON array of the fields of ``Session`` in their order."""
    named = {name: getattr(row, name) for name in _FIELDS}
    named["pauses"] = [list(pause) for pause in row.pauses]
    return list(named.values())


def _pauses(
    data: object, start: int, end: int | None
) -> tuple[tuple[int, int | None], ...]:
    """Return the pauses of a stored row; raise ``ValueError`` for another shape.

    They are in order and not after the ``end`` of the row, and only the last one of an
    open row may have no end.
    """
    if not isinstance(data, list):
        raise ValueError("not pauses")
    pauses: list[tuple[int, int | None]] = []
    before: int | None = start
    for pause in data:
        # ``before`` is None after one without an end: nothing may follow it.
        if not isinstance(pause, list) or len(pause) != 2 or before is None:  # noqa: PLR2004 - a start and an end
            raise ValueError("not a pause")
        begin, over = pause
        if not is_int(begin) or begin < before:
            raise ValueError("not a pause")
        if over is None:
            if end is not None:
                raise ValueError("a pause without an end")
        elif not is_int(over) or over < begin:
            raise ValueError("not a pause")
        elif end is not None and over > end:
            raise ValueError("a pause after its end")
        pauses.append((begin, over))
        before = over
    return tuple(pauses)


def _from_json(data: object) -> Session:
    """Return the row of a stored array; raise ``ValueError`` for another shape.

    The reasons are our own fixed words, as they are logged.
    """
    if not isinstance(data, list) or len(data) not in _LENGTHS:
        raise ValueError("not a row")
    # A row without the last ones has their defaults.
    named = dict(zip(_FIELDS, data, strict=False))
    kind = named.pop("kind")
    pauses = named.pop("pauses", [])
    if kind not in tuple(SessionKind):
        raise ValueError("not a kind")
    for name, value in named.items():
        if name in _FLAGS:
            if type(value) is not bool:
                raise ValueError("not a flag")
        elif name in _MAYBE_FLAGS:
            if value is not None and type(value) is not bool:
                raise ValueError("not a flag")
        # All other fields may be unknown.
        elif not (is_int(value) or (value is None and name not in _NUMBERS)):
            raise ValueError("not a number")
    if named["end"] is not None and named["end"] < named["start"]:
        raise ValueError("ends before it starts")
    if named.get("lifted") is not None and named["lifted"] > named["start"]:
        raise ValueError("lifted after it starts")
    over = named.get("over")
    if over is not None and named["end"] is not None and over < named["end"]:
        raise ValueError("over before its end")
    named["pauses"] = _pauses(pauses, named["start"], named["end"])
    return Session(SessionKind(kind), **named)


def _newer(old: Session, new: Session) -> Session:
    # A newer row is the whole session: what it no longer tells is not known. But a
    # session that ended stays as it is when an open row of it comes late.
    return old if new.end is None and old.end is not None else new


def _storable(row: Session) -> str | None:
    return why_unloadable(row, _to_json, _from_json)


def _store(hass: HomeAssistant, vacuum: str) -> Store[dict[str, Any]]:
    return Store(
        hass,
        WET_DRY_STORAGE_VERSION,
        f"{DOMAIN}.wet_dry_sessions.{vacuum}",
        atomic_writes=True,
    )


class WetDrySessionStore(RowStore[str, Session]):
    """The sessions of one wet-dry vacuum, by ``Session.key`` (see ``RowStore``).

    ``rows`` gives them in the order in which they were recorded, which the wall
    clock may not tell, and ``WET_DRY_ROWS_MAX`` cuts the ones recorded first.
    """

    def __init__(self, hass: HomeAssistant, vacuum: str) -> None:
        """``vacuum`` is the ``vacuum_hash`` of the vacuum."""
        super().__init__(
            hass,
            _store(hass, vacuum),
            logger=_LOGGER,
            label="Wet-dry sessions",
            # Enough to tell the vacuums apart in the log.
            name=vacuum[:6],
            limit=WET_DRY_ROWS_MAX,
            save_delay=WET_DRY_ROWS_SAVE_DELAY,
            key=attrgetter("key"),
            dump=_to_json,
            load=_from_json,
            merge=_newer,
            refuse=_storable,
            by_key=False,
        )

    def open(self) -> Session | None:
        """Return the session without an end recorded last, if there is one."""
        return next((row for row in reversed(self.rows()) if row.end is None), None)


async def async_delete_wet_dry_sessions(hass: HomeAssistant, vacuum: str) -> None:
    """Delete the sessions file of a vacuum."""
    if not is_vacuum_hash(vacuum):
        _LOGGER.debug("Not deleting wet-dry sessions: not a vacuum hash")
        return
    await _store(hass, vacuum).async_remove()
    _LOGGER.debug("Wet-dry sessions %s: deleted", vacuum[:6])
