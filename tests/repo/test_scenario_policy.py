"""Enforce the policy of the scenario snapshots (card/demo/scenarios/README.md)."""

from __future__ import annotations

import io
import json
import time
from pathlib import Path
from unittest.mock import Mock

import pytest
from PIL import Image, PngImagePlugin

from custom_components.roborock_dashboard.parsing import read_map_drawing
from tests import scenario_policy
from tests.map_drawings import drawn_file
from tests.scenario_policy import (
    MAX_JSON_BYTES,
    MAX_PICTURE_BYTES,
    find_violations,
    made_up_ids,
)
from tests.sim.house import HOUSE, MapState

SCENARIOS = Path(__file__).parents[2] / "card" / "demo" / "scenarios"


def test_scenarios_hold_only_small_made_up_data() -> None:
    assert (SCENARIOS / "README.md").is_file()
    assert find_violations(SCENARIOS) == []


def _frames(root: Path, value: object) -> list[str]:
    (root / "cleaning").mkdir(exist_ok=True)
    (root / "cleaning" / "frames.json").write_text(json.dumps(value), encoding="utf-8")
    return find_violations(root)


def test_the_made_up_ids_pass(tmp_path: Path) -> None:
    ids = sorted(made_up_ids())
    assert len(ids) > len(HOUSE.obstacles)
    value = {"items": [{"uid": i, "url": f"photo-{i}.jpg"} for i in ids]}
    value["events"] = ["sim_saros_0001", "2026-12-07T19:30:00+00:00", "1796027402"]
    assert _frames(tmp_path, value) == []


@pytest.mark.parametrize(
    "value",
    [
        # A device id, in the shape of Roborock's, also as a key.
        "Ab3dEf6hIj9kLm2nOp5qRs",
        {"Ab3dEf6hIj9kLm2nOp5qRs": 1},
        # One without a digit, and a hex one without.
        "AbCdEfGhIjKlMnOpQrStUv",
        "abcdefabcdefabcdefab",
        "0123456789abcdef0123456789abcdef",
        "sim_other_0002",
        "SIM0000000002",
        "aa:bb:cc:dd:ee:ff",
        "/api/image_proxy/image.x?token=1",
        "/api/x?authSig=1",
    ],
)
def test_other_ids_are_caught(tmp_path: Path, value: object) -> None:
    (violation, *_) = _frames(tmp_path, {"value": value})
    assert violation.startswith("cleaning/frames.json: ")


def _drawing(raw: bytes) -> dict[str, object]:
    found = read_map_drawing(raw, 0)
    packed = found.packed
    dock = found.dock
    assert dock is not None
    return {
        "code": "ok",
        "version": found.version,
        "cells": packed.cells,
        "dock": {"x": dock.x, "y": dock.y, "angle": dock.angle},
        "route": {"points": packed.points, "flags": packed.flags},
    }


def test_only_a_drawing_of_the_simulated_house_passes(tmp_path: Path) -> None:
    raw = HOUSE.map_bytes(MapState(path=HOUSE.sweep(next(iter(HOUSE.rooms)))))
    drawing = _drawing(raw)
    live = {"map_drawing": {"version": drawing["version"], "map": 0}}
    assert _frames(tmp_path, {"live": live, "result": drawing}) == []
    # Another home, another dock, and a version of no drawing here.
    assert _frames(tmp_path, {"result": _drawing(drawn_file())})
    assert _frames(tmp_path, {"result": drawing | {"dock": {"x": 1, "y": 2}}})
    assert _frames(tmp_path, {"live": live})
    # The dock alone does not make a home the simulated one.
    elsewhere = _drawing(drawn_file()) | {"dock": drawing["dock"]}
    assert _frames(tmp_path, {"result": elsewhere})


def test_the_house_is_drawn_only_for_a_drawing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Every dict of a snapshot comes by, and there are thousands."""
    draw = Mock(wraps=read_map_drawing)
    monkeypatch.setattr(scenario_policy, "read_map_drawing", draw)
    assert _frames(tmp_path, {"a": [{"b": {}}, {"code": "ok"}]}) == []
    draw.assert_not_called()


def test_plain_numbers_and_timestamps_pass(tmp_path: Path) -> None:
    value = ["12345678901234567890", "2026-12-07T19:05:47.002+00:00", "1796027402"]
    assert _frames(tmp_path, value) == []


def test_a_long_run_of_digits_is_read_once(tmp_path: Path) -> None:
    """Looked at from each of its digits, this run takes minutes."""
    started = time.perf_counter()
    assert _frames(tmp_path, "1" * 200_000) == []
    assert time.perf_counter() - started < 5


def test_other_files_and_large_files_are_caught(tmp_path: Path) -> None:
    (tmp_path / "map.bin").write_bytes(b"")
    (tmp_path / "frames.json").write_text(json.dumps("x " * MAX_JSON_BYTES))
    (tmp_path / "map.jpg").write_bytes(b"\xff\xd8\xff" + b"0" * MAX_PICTURE_BYTES)
    violations = find_violations(tmp_path)
    assert [v.split(": ")[1].split(" (")[0] for v in violations] == [
        "too large",
        "file not allowed",
        "too large",
    ]


def _picture(format_: str, **save: object) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (4, 4)).save(out, format=format_, **save)
    return out.getvalue()


def test_a_picture_under_the_other_suffix_is_caught(tmp_path: Path) -> None:
    text = PngImagePlugin.PngInfo()
    text.add_text("Author", "someone")
    (tmp_path / "png.jpg").write_bytes(_picture("PNG", pnginfo=text))
    (tmp_path / "jpeg.png").write_bytes(_picture("JPEG", comment=b"hello"))
    assert find_violations(tmp_path) == [
        "jpeg.png: not a .png picture",
        "png.jpg: not a .jpg picture",
    ]


def test_pictures_with_metadata_are_caught(tmp_path: Path) -> None:
    text = PngImagePlugin.PngInfo()
    text.add_text("Author", "someone")
    exif = Image.Exif()
    exif[0x010F] = "a camera"
    (tmp_path / "plain.png").write_bytes(_picture("PNG"))
    (tmp_path / "plain.jpg").write_bytes(_picture("JPEG"))
    assert find_violations(tmp_path) == []
    (tmp_path / "text.png").write_bytes(_picture("PNG", pnginfo=text))
    (tmp_path / "exif.jpg").write_bytes(_picture("JPEG", exif=exif))
    (tmp_path / "comment.jpg").write_bytes(_picture("JPEG", comment=b"hello"))
    assert find_violations(tmp_path) == [
        "comment.jpg: a segment 0xFE",
        "exif.jpg: a segment 0xE1",
        "text.png: a chunk b'tEXt'",
    ]
