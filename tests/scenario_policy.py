"""Check that the scenario snapshots hold nothing but small, made-up data.

The policy of `card/demo/scenarios/` (its README.md): only `frames.json`,
pictures and the README; small files; every id or token one of the simulator's
made-up values; pictures without metadata.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from custom_components.roborock_dashboard.parsing import (
    read_map_drawing,
    read_map_rooms,
)
from custom_components.roborock_dashboard.parsing.obstacles import photo_uid
from custom_components.roborock_dashboard.patrol_photos import patrol_photo_uid
from tests.map_drawings import unpacked
from tests.sim.history import PATROLS
from tests.sim.house import HOUSE, MapState
from tests.sim.scenarios import photo_ids, schedule_versions
from tests.sim.vacuum import DUID

MAX_JSON_BYTES = 256 * 1024
MAX_PICTURE_BYTES = 128 * 1024
# The bytes a picture of each suffix starts with.
_SIGNATURES = {".png": b"\x89PNG\r\n\x1a\n", ".jpg": b"\xff\xd8\xff"}

# The chunks of a PNG that carry no text, time or EXIF data.
_PNG_CHUNKS = {b"IHDR", b"PLTE", b"tRNS", b"IDAT", b"IEND"}
# A whole run of letters and digits; `_is_id` says which of them are ids.
_RUN = re.compile(r"[A-Za-z0-9]+")
_HEX = re.compile(r"[0-9A-Fa-f]+")
# What must not be there whatever its value: a signed link, an access token, a
# web token or a MAC address.
_FORBIDDEN = re.compile(
    r"authSig|token=|eyJ|\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b"
)
# Every value of the simulator that names a device.
_DEVICE_ID = re.compile(r"sim_[a-z]+_\d+|SIM\d{6,}")
_DEVICE_IDS = {DUID}


def made_up_ids() -> set[str]:
    """Return the ids a snapshot may hold: those of the simulator's photos.

    Our ids of the made-up photos, the keys of the obstacles without one (a
    hash of their place and type) and the version of the rooms of the simulated
    house's map (a hash of its layout; the simulator's map is the flag 0), with
    its grid (runs of letters and counts that the policy would take for an id), and
    the versions of the made-up schedules. Also our ids of the photos of the
    made-up patrols.
    """
    ids = {photo_uid(photo_id) for photo_id in photo_ids()}
    ids.update(
        patrol_photo_uid(patrol.begin, place, number)
        for patrol in PATROLS
        for place, photos in enumerate(patrol.photos)
        for number in range(photos)
    )
    rooms = read_map_rooms(HOUSE.map_bytes(MapState()), 0)
    ids.update((rooms.version, rooms.cells), schedule_versions())
    for obstacles in (HOUSE.obstacles, HOUSE.moved()):
        ids.update(
            hashlib.sha256(f"{o.x},{o.y},{o.kind}".encode()).hexdigest()[:16]
            for o in obstacles
            if o.photo_id is None
        )
    return ids


def _strings(value: Any) -> Iterator[str]:
    if isinstance(value, dict):
        for key, item in value.items():
            yield key
            yield from _strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from _strings(item)
    elif isinstance(value, str):
        yield value


def _drawing_ids(value: Any) -> Iterator[str]:
    """Return what the drawings of the simulated house hold that looks like an id.

    Their versions and packed texts. Only of a drawing with the very cells and the
    dock of that house: one of any other home, or a version of no drawing here, stays
    an id that is not made up.
    """
    if isinstance(value, list):
        for item in value:
            yield from _drawing_ids(item)
    elif isinstance(value, dict):
        if value.get("code") == "ok" and "route" in value and "cells" in value:
            house = read_map_drawing(HOUSE.map_bytes(MapState()), 0)
            dock = value["dock"]
            if (
                unpacked(value["cells"]) == house.cells
                and dock is not None
                and (dock["x"], dock["y"]) == HOUSE.dock.position
            ):
                texts = (value["version"], value["cells"])
                route = value["route"] or {}
                for text in (*texts, *filter(None, route.values())):
                    yield from _RUN.findall(text)
        else:
            for item in value.values():
                yield from _drawing_ids(item)


def _is_id(run: str) -> bool:
    """Whether a run of letters and digits is an id or a token.

    From 16 characters on: letters mixed with digits, a hex value (also one
    without a digit), or 22 letters (a Roborock device id without a digit). A
    plain number or word is not one.
    """
    if len(run) < 16 or run.isdigit():
        return False
    return not run.isalpha() or len(run) == 22 or _HEX.fullmatch(run) is not None


def _id_violations(text: str) -> Iterator[str]:
    data = json.loads(text)
    allowed = made_up_ids() | set(_drawing_ids(data))
    for string in _strings(data):
        if found := _FORBIDDEN.search(string):
            yield f"a link, token or address: {found[0]}"
        for device in _DEVICE_ID.findall(string):
            if device not in _DEVICE_IDS:
                yield f"an unknown device id: {device}"
        for value in _RUN.findall(string):
            if _is_id(value) and value not in allowed:
                yield f"an id that is not made up by the simulator: {value}"


def _png_violations(data: bytes) -> Iterator[str]:
    offset = 8
    while offset + 8 <= len(data):
        length = int.from_bytes(data[offset : offset + 4])
        kind = data[offset + 4 : offset + 8]
        if kind not in _PNG_CHUNKS:
            yield f"a chunk {kind!r}"
        offset += 12 + length


def _jpeg_violations(data: bytes) -> Iterator[str]:
    offset = 2
    # The segments before the picture data (SOS, 0xDA).
    while offset + 4 <= len(data) and data[offset + 1] != 0xDA:
        marker = data[offset + 1]
        # APP1 to APP15 (EXIF and the like) and comments.
        if 0xE1 <= marker <= 0xEF or marker == 0xFE:
            yield f"a segment 0x{marker:02X}"
        offset += 2 + int.from_bytes(data[offset + 2 : offset + 4])


def find_violations(root: Path) -> list[str]:
    """Return one message per policy violation below ``root``."""
    violations: list[str] = []
    if not root.is_dir():
        return violations
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(root).as_posix()
        if relative == "README.md":
            continue
        suffix = path.suffix
        data = path.read_bytes()
        if path.name == "frames.json":
            if len(data) >= MAX_JSON_BYTES:
                violations.append(f"{relative}: too large (limit {MAX_JSON_BYTES})")
            found = _id_violations(data.decode("utf-8"))
        elif suffix in _SIGNATURES:
            if len(data) >= MAX_PICTURE_BYTES:
                violations.append(f"{relative}: too large (limit {MAX_PICTURE_BYTES})")
            check = _png_violations if suffix == ".png" else _jpeg_violations
            # The check of one format says nothing about a file of another.
            if data.startswith(_SIGNATURES[suffix]):
                found = check(data)
            else:
                found = iter([f"not a {suffix} picture"])
        else:
            violations.append(f"{relative}: file not allowed")
            continue
        violations.extend(f"{relative}: {v}" for v in dict.fromkeys(found))
    return violations
