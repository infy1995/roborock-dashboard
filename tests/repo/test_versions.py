import json
import runpy
import sys
from pathlib import Path

import check_versions
import pytest

ROOT = Path(__file__).parents[2]
SCRIPT = ROOT / "scripts" / "check_versions.py"

CHANGELOG_RELEASED = """# Changelog

## [Unreleased]

## [0.2.0] - 2026-12-10

## [0.1.0] - 2026-12-02
"""
CHANGELOG_UNRELEASED_ONLY = "# Changelog\n\n## [Unreleased]\n\n### Added\n\n- Thing.\n"


def make_tree(
    root: Path, manifest: str, changelog: str = CHANGELOG_UNRELEASED_ONLY
) -> Path:
    manifest_dir = root / "custom_components" / "roborock_dashboard"
    manifest_dir.mkdir(parents=True)
    (manifest_dir / "manifest.json").write_text(json.dumps({"version": manifest}))
    (root / "CHANGELOG.md").write_text(changelog)
    return root


def test_versions_match_in_repo():
    assert check_versions.main([], root=ROOT) == 0
    versions = check_versions.collect_versions(ROOT)
    if "changelog" in versions:
        assert versions["manifest"] == versions["changelog"]


def test_collect_reads_newest_released_heading(tmp_path):
    make_tree(tmp_path, "0.2.0", CHANGELOG_RELEASED)
    assert check_versions.collect_versions(tmp_path) == {
        "manifest": "0.2.0",
        "changelog": "0.2.0",
    }


def test_collect_omits_changelog_without_released_section(tmp_path):
    make_tree(tmp_path, "0.1.0")
    assert check_versions.collect_versions(tmp_path) == {
        "manifest": "0.1.0",
    }


def test_matching_tree_passes(tmp_path, capsys):
    make_tree(tmp_path, "0.2.0", CHANGELOG_RELEASED)
    assert check_versions.main([], root=tmp_path) == 0
    assert "0.2.0" in capsys.readouterr().out


def test_mismatch_is_reported(tmp_path, capsys):
    make_tree(tmp_path, "0.3.0", CHANGELOG_RELEASED)
    assert check_versions.main([], root=tmp_path) == 1
    err = capsys.readouterr().err
    assert "manifest=0.3.0" in err
    assert "changelog=0.2.0" in err


def test_manifest_alone_passes_without_release_section(tmp_path, capsys):
    make_tree(tmp_path, "0.1.0")
    assert check_versions.main([], root=tmp_path) == 0
    assert "0.1.0" in capsys.readouterr().out


def test_tag_must_match():
    assert check_versions.main(["--tag", "v9.9.9"], root=ROOT) == 1


def test_tag_requires_a_released_changelog_section(tmp_path, capsys):
    make_tree(tmp_path, "0.1.0")
    assert check_versions.main(["--tag", "v0.1.0"], root=tmp_path) == 1
    assert "no released section" in capsys.readouterr().err


def test_tag_matching_all_versions_passes(tmp_path, capsys):
    make_tree(tmp_path, "0.2.0", CHANGELOG_RELEASED)
    assert check_versions.main(["--tag", "v0.2.0"], root=tmp_path) == 0
    assert "0.2.0" in capsys.readouterr().out


def test_tag_without_v_prefix_is_rejected(tmp_path):
    make_tree(tmp_path, "0.2.0", CHANGELOG_RELEASED)
    assert check_versions.main(["--tag", "0.2.0"], root=tmp_path) == 1


def test_unknown_argument_exits():
    with pytest.raises(SystemExit):
        check_versions.main(["--bogus"], root=ROOT)


def test_script_entry_point(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", [str(SCRIPT)])
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(SCRIPT), run_name="__main__")
    assert exit_info.value.code == 0
    assert "Versions consistent" in capsys.readouterr().out


def test_card_package_version_is_a_fixed_placeholder():
    # The card version comes from the manifest, so package.json must not carry
    # a real version that could drift.
    package = json.loads((ROOT / "card" / "package.json").read_text("utf-8"))
    lock = json.loads((ROOT / "card" / "package-lock.json").read_text("utf-8"))
    assert package["version"] == "0.0.0"
    assert lock["version"] == "0.0.0"
    assert lock["packages"][""]["version"] == "0.0.0"
