"""Enforce the policy of the scenario snapshots (card/demo/scenarios/README.md)."""

from __future__ import annotations

import io
import json
from pathlib import Path

import pytest
from PIL import Image, PngImagePlugin

from tests.scenario_policy import (
    MAX_JSON_BYTES,
    MAX_PICTURE_BYTES,
    find_violations,
    made_up_ids,
)
from tests.sim.house import HOUSE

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
        # One without a digit.
        "AbCdEfGhIjKlMnOpQrStUv",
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


def test_other_files_and_large_files_are_caught(tmp_path: Path) -> None:
    (tmp_path / "map.bin").write_bytes(b"")
    (tmp_path / "frames.json").write_text(json.dumps("x " * MAX_JSON_BYTES))
    (tmp_path / "map.jpg").write_bytes(b"0" * MAX_PICTURE_BYTES)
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
