from __future__ import annotations

import json
import re
import runpy
import sys
import zipfile
from pathlib import Path

import check_release_zip
import pytest

ROOT = Path(__file__).parents[2]
SCRIPT = ROOT / "scripts" / "check_release_zip.py"
WORKFLOWS = ROOT / ".github" / "workflows"
BUNDLE = check_release_zip.BUNDLE
LICENCES = check_release_zip.LICENCES
FILES = {
    "__init__.py": "",
    "manifest.json": json.dumps({"version": "1.2.3"}),
    "translations/en.json": "{}",
    BUNDLE: 'console.info("card","1.2.3")',
    LICENCES: "MIT",
}


@pytest.fixture
def integration(tmp_path: Path) -> Path:
    """A small integration folder with its built card and a stray cache."""
    folder = tmp_path / "integration"
    for name, text in {**FILES, "__pycache__/a.pyc": "x"}.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return folder


def make_zip(folder: Path, files: dict[str, str]) -> Path:
    archive = folder / "release.zip"
    with zipfile.ZipFile(archive, "w") as opened:
        opened.mkdir("translations")  # `zip -r` writes the folders too
        for name, text in files.items():
            opened.writestr(name, text)
    return archive


def test_a_whole_zip_passes(tmp_path, integration, capsys):
    archive = make_zip(tmp_path, FILES)
    assert check_release_zip.main([str(archive)], integration) == 0
    assert "whole integration" in capsys.readouterr().out


@pytest.mark.parametrize(
    "name", ["translations/en.json", "manifest.json", BUNDLE, LICENCES]
)
def test_a_missing_file_fails(tmp_path, integration, capsys, name):
    files = {key: text for key, text in FILES.items() if key != name}
    archive = make_zip(tmp_path, files)
    assert check_release_zip.main([str(archive)], integration) == 1
    assert f"- {name} is missing" in capsys.readouterr().err


def test_a_card_that_was_never_built_fails(tmp_path, integration):
    """The folder lacks it as well, so comparing the two would not show it."""
    (integration / BUNDLE).unlink()
    files = {key: text for key, text in FILES.items() if key != BUNDLE}
    archive = make_zip(tmp_path, files)
    assert check_release_zip.check(archive, integration) == [f"{BUNDLE} is missing"]


@pytest.mark.parametrize(
    ("name", "text", "problem"),
    [
        ("__pycache__/a.pyc", "x", "__pycache__/a.pyc does not belong there"),
        (
            "manifest.json",
            json.dumps({"version": "1.2.2"}),
            "manifest.json has version 1.2.2, not 1.2.3",
        ),
        (BUNDLE, 'console.info("card","1.2.2")', f"{BUNDLE} does not carry version"),
        (LICENCES, "\n", f"{LICENCES} is empty"),
    ],
)
def test_a_wrong_file_fails(tmp_path, integration, name, text, problem):
    archive = make_zip(tmp_path, {**FILES, name: text})
    (found,) = check_release_zip.check(archive, integration)
    assert found.startswith(problem)


def test_a_file_that_is_no_zip_fails(tmp_path, integration):
    archive = tmp_path / "release.zip"
    archive.write_text("no zip", encoding="utf-8")
    (found,) = check_release_zip.check(archive, integration)
    assert found.startswith("release.zip cannot be read")


def test_a_damaged_file_fails(tmp_path, integration):
    archive = make_zip(tmp_path, FILES)
    data = archive.read_bytes()
    archive.write_bytes(data.replace(b"console.info", b"console.oops"))
    assert check_release_zip.check(archive, integration) == [f"{BUNDLE} is damaged"]


def test_script_entry_point(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), str(tmp_path / "none.zip")])
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(SCRIPT), run_name="__main__")
    assert exit_info.value.code == 1
    assert "none.zip cannot be read" in capsys.readouterr().err


def test_ci_zips_as_the_release_does():
    """CI checks the zip that a release would ship, so both make it alike."""
    made = []
    for workflow in ("ci.yml", "release.yml"):
        text = (WORKFLOWS / workflow).read_text(encoding="utf-8")
        step = text.split("- name: Zip the integration\n", 1)[1]
        zipping, after = step.split("- name: Check the zip\n", 1)
        assert "working-directory: custom_components/roborock_dashboard\n" in zipping
        command = re.search(r'run: zip -r "\S+/(roborock_dashboard\.zip" .+)', zipping)
        assert command, workflow
        made.append(command.group(1))
        assert "scripts/check_release_zip.py" in after.split("- name:", 1)[0]
    assert made[0] == made[1]


def test_the_release_checks_the_zip_before_it_is_uploaded():
    text = (WORKFLOWS / "release.yml").read_text(encoding="utf-8")
    assert text.index("check_release_zip.py") < text.index("Upload the release files")
