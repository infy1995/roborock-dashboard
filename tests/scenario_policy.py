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

from custom_components.roborock_dashboard.parsing.obstacles import photo_uid
from tests.sim.house import HOUSE
from tests.sim.scenarios import photo_ids
from tests.sim.vacuum import DUID

MAX_JSON_BYTES = 256 * 1024
MAX_PICTURE_BYTES = 128 * 1024
PICTURE_SUFFIXES = {".png", ".jpg"}

# The chunks of a PNG that carry no text, time or EXIF data.
_PNG_CHUNKS = {b"IHDR", b"PLTE", b"tRNS", b"IDAT", b"IEND"}
# A run of letters and digits this long is an id or a token (a Roborock device
# id has 22); a plain word or number is not one.
_ID_LIKE = re.compile(r"(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{16,}")
# A device id that happens to have no digit: 22 letters.
_LETTERS_ID = re.compile(r"(?<![A-Za-z0-9])[A-Za-z]{22}(?![A-Za-z0-9])")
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

    Our ids of the made-up photos, and the keys of the obstacles without one (a
    hash of their place and type).
    """
    ids = {photo_uid(photo_id) for photo_id in photo_ids()}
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


def _id_violations(text: str) -> Iterator[str]:
    allowed = made_up_ids()
    for string in _strings(json.loads(text)):
        if found := _FORBIDDEN.search(string):
            yield f"a link, token or address: {found[0]}"
        for device in _DEVICE_ID.findall(string):
            if device not in _DEVICE_IDS:
                yield f"an unknown device id: {device}"
        for value in _ID_LIKE.findall(string) + _LETTERS_ID.findall(string):
            if value not in allowed:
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
        elif suffix in PICTURE_SUFFIXES:
            if len(data) >= MAX_PICTURE_BYTES:
                violations.append(f"{relative}: too large (limit {MAX_PICTURE_BYTES})")
            check = _png_violations if suffix == ".png" else _jpeg_violations
            found = check(data)
        else:
            violations.append(f"{relative}: file not allowed")
            continue
        violations.extend(f"{relative}: {v}" for v in dict.fromkeys(found))
    return violations
