"""Tests for scripts/release_notes.py."""

from __future__ import annotations

import io
import runpy
import sys
from pathlib import Path

import pytest
import release_notes

CURATED = "### Added\n\n- Something *new*.\n"
LIST = "* feat: one by @a in https://x/pull/1\n* fix: two by @b in https://x/pull/2"
FULL = "**Full Changelog**: https://x/compare/v1...v2"
NEW = "## New Contributors\n* @b made their first contribution in https://x/pull/2"


def test_normal_generated_body_is_collapsed() -> None:
    generated = f"## What's Changed\n{LIST}\n\n\n{FULL}\n"
    assert release_notes.compose(CURATED, generated) == (
        f"{CURATED.rstrip()}\n\n<details>\n<summary>What's Changed</summary>\n\n"
        f"{LIST}\n\n</details>\n\n{FULL}\n"
    )


def test_new_contributors_stay_inside_the_details() -> None:
    generated = f"## What's Changed\n{LIST}\n\n{NEW}\n\n{FULL}\n"
    body = release_notes.compose(CURATED, generated)
    inside = body.split("<summary>What's Changed</summary>")[1].split("</details>")[0]
    assert LIST in inside
    assert NEW in inside
    assert body.endswith(f"</details>\n\n{FULL}\n")


def test_body_without_full_changelog_line() -> None:
    body = release_notes.compose(CURATED, f"## What's Changed\n{LIST}\n")
    assert body.endswith(f"{LIST}\n\n</details>\n")
    assert "Full Changelog" not in body


def test_empty_list_has_no_details_block() -> None:
    body = release_notes.compose(CURATED, f"## What's Changed\n\n\n{FULL}\n")
    assert body == f"{CURATED.rstrip()}\n\n{FULL}\n"
    assert "<details>" not in body


def test_completely_empty_generated_body() -> None:
    assert release_notes.compose(CURATED, "") == CURATED


def test_windows_line_endings() -> None:
    generated = f"## What's Changed\n{LIST}\n\n{FULL}\n".replace("\n", "\r\n")
    body = release_notes.compose(CURATED, generated)
    assert "\r" not in body
    assert body == release_notes.compose(
        CURATED, f"## What's Changed\n{LIST}\n\n{FULL}\n"
    )


def test_curated_text_is_kept_verbatim() -> None:
    curated = "### Changed\n\n- `code`, <b>html</b> & ## What's Changed in text\n"
    body = release_notes.compose(curated, f"## What's Changed\n{LIST}\n")
    assert body.startswith(curated.rstrip("\n"))


def test_main_prints_the_body(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    curated = tmp_path / "curated.md"
    generated = tmp_path / "generated.md"
    curated.write_text(CURATED, encoding="utf-8")
    generated.write_text(f"## What's Changed\n{LIST}\n\n{FULL}\n", encoding="utf-8")
    assert release_notes.main(["compose", str(curated), str(generated)]) == 0
    assert capsys.readouterr().out == release_notes.compose(
        CURATED, f"## What's Changed\n{LIST}\n\n{FULL}\n"
    )


TAGS = '[{"tagName": "v0.2.0"}, {"tagName": "v0.1.1"}]'


def test_previous_tag_is_the_newest_release() -> None:
    assert release_notes.previous_tag(TAGS, "v0.3.0") == "v0.2.0"


def test_previous_tag_skips_the_release_being_retried() -> None:
    assert release_notes.previous_tag(TAGS, "v0.2.0") == "v0.1.1"


def test_previous_tag_is_empty_for_the_first_release() -> None:
    assert release_notes.previous_tag("[]", "v0.1.0") == ""
    assert release_notes.previous_tag('[{"tagName": "v0.1.0"}]', "v0.1.0") == ""


def test_main_previous_reads_stdin(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr("sys.stdin", io.StringIO(TAGS))
    assert release_notes.main(["previous", "v0.2.0"]) == 0
    assert capsys.readouterr().out == "v0.1.1\n"


def test_main_rejects_other_arguments(capsys: pytest.CaptureFixture[str]) -> None:
    assert release_notes.main(["only-one"]) == 2
    assert "Usage" in capsys.readouterr().err


def test_script_entry_point(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    script = Path(release_notes.__file__)
    monkeypatch.setattr(sys, "argv", [str(script)])
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(script), run_name="__main__")
    assert exit_info.value.code == 2
