"""The workflows install the pins with the constraints fetched through GitHub's API."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import install_requirements
import pytest

ROOT = Path(__file__).parents[2]
LINE = (
    "--constraint https://raw.githubusercontent.com/home-assistant/core/2026.1.0"
    "/homeassistant/package_constraints.txt"
)
REQUIREMENTS = f"# pins\n{LINE}\nruff==0.1.0\n"
# Fails with a 429 as long as $FAILS says, then prints $CONTENT.
FAKE_GH = """#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$HOME/gh-calls"
if [ "$(wc -l < "$HOME/gh-calls")" -le "$FAILS" ]; then
  echo "gh: Too Many Requests (HTTP 429)" >&2
  exit 1
fi
printf '%s' "$CONTENT"
"""
# Keeps a copy of what it was given: the temporary folder is gone afterwards.
FAKE_PIP = """#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$HOME/pip-calls"
printf '%s' "${GH_TOKEN-unset}" > "$HOME/pip-token"
cp "$3" "$HOME/requirements"
file=$(sed -n 's/^--constraint //p' "$3")
cp "$file" "$HOME/constraints"
exit "${PIP_EXIT:-0}"
"""


@pytest.fixture
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Fake `gh` and `pip` on PATH, and no waiting between the tries."""
    for name, text in (("gh", FAKE_GH), ("pip", FAKE_PIP)):
        tool = tmp_path / "bin" / name
        tool.parent.mkdir(exist_ok=True)
        tool.write_text(text, encoding="utf-8")
        tool.chmod(0o755)
    monkeypatch.setenv("PATH", f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}")
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("GH_TOKEN", "test-token")
    monkeypatch.setenv("FAILS", "0")
    monkeypatch.setenv("CONTENT", "aiohttp==1.0\n")
    monkeypatch.chdir(tmp_path)
    (tmp_path / "requirements_test.txt").write_text(REQUIREMENTS, encoding="utf-8")
    return tmp_path


@pytest.fixture
def waits(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """Record the waits instead of waiting."""
    seconds: list[float] = []
    # Only the module: subprocess sleeps too, in wait(timeout), and would be counted.
    stand_in = SimpleNamespace(sleep=seconds.append)
    monkeypatch.setattr(install_requirements, "time", stand_in)
    return seconds


def test_installs_with_the_fetched_constraints_after_two_429s(
    home: Path, waits: list[float], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("FAILS", "2")
    assert install_requirements.main([]) == 0

    calls = (home / "gh-calls").read_text().splitlines()
    assert len(calls) == 3
    assert calls[0] == (
        "api repos/home-assistant/core/contents/homeassistant/"
        "package_constraints.txt?ref=2026.1.0 "
        "-H Accept: application/vnd.github.raw+json"
    )
    assert len(waits) == 2
    assert 0 < waits[0] < waits[1]
    (pip,) = (home / "pip-calls").read_text().splitlines()
    assert pip.startswith("install -r ")
    assert (home / "constraints").read_text() == "aiohttp==1.0\n"
    lines = (home / "requirements").read_text().splitlines()
    assert lines[0] == "# pins"
    assert lines[1].startswith("--constraint /")
    assert lines[2] == "ruff==0.1.0"
    assert (home / "requirements_test.txt").read_text() == REQUIREMENTS
    # pip runs third-party build code: the token is for gh only.
    assert (home / "pip-token").read_text() == "unset"


def test_tries_again_when_gh_does_not_answer(
    home: Path, waits: list[float], monkeypatch: pytest.MonkeyPatch
) -> None:
    run = subprocess.run
    timeouts: list[float] = []

    def hang_once(command: list[str], **kwargs: Any) -> Any:
        if command[0] == "gh" and not timeouts:
            timeouts.append(kwargs["timeout"])
            raise subprocess.TimeoutExpired(command, kwargs["timeout"])
        return run(command, **kwargs)

    monkeypatch.setattr(install_requirements.subprocess, "run", hang_once)
    assert install_requirements.main([]) == 0
    assert timeouts == [60]
    assert len(waits) == 1
    assert (home / "constraints").read_text() == "aiohttp==1.0\n"


def test_a_missing_gh_fails_at_once(
    home: Path,
    waits: list[float],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    (home / "bin" / "gh").unlink()
    monkeypatch.setenv("PATH", str(home / "bin"))
    assert shutil.which("gh") is None
    assert install_requirements.main([]) == 1

    error = capsys.readouterr().err
    assert "::error title=Constraints::" in error
    assert "2026.1.0" in error
    assert "gh) is not on PATH" in error
    assert waits == []
    assert not (home / "pip-calls").exists()


def test_returns_the_exit_code_of_pip(
    home: Path, waits: list[float], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PIP_EXIT", "3")
    assert install_requirements.main([]) == 3


@pytest.mark.parametrize(
    "case",
    [("FAILS", "99", "HTTP 429"), ("CONTENT", "", "empty file")],
)
def test_gives_up_naming_the_release(
    home: Path,
    waits: list[float],
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    case: tuple[str, str, str],
) -> None:
    variable, value, reason = case
    monkeypatch.setenv(variable, value)
    assert install_requirements.main([]) == 1

    error = capsys.readouterr().err
    assert "::error title=Constraints::" in error
    assert "2026.1.0" in error
    assert reason in error
    assert len((home / "gh-calls").read_text().splitlines()) == 5
    assert len(waits) == 4
    assert not (home / "pip-calls").exists()


@pytest.mark.parametrize(
    ("text", "found"),
    [("ruff==0.1.0\n", 0), (f"{LINE}\n{LINE}\n", 2), (f"# {LINE}\n", 0)],
)
def test_refuses_a_missing_or_repeated_constraint_line(
    home: Path,
    waits: list[float],
    capsys: pytest.CaptureFixture[str],
    text: str,
    found: int,
) -> None:
    (home / "requirements_test.txt").write_text(text, encoding="utf-8")
    assert install_requirements.main([]) == 1
    assert f"has {found} " in capsys.readouterr().err
    assert not (home / "gh-calls").exists()
    assert not (home / "pip-calls").exists()


def test_fetches_another_file_of_a_release(home: Path) -> None:
    install_requirements.fetch("2026.1.0", "homeassistant/x/manifest.json")
    call = (home / "gh-calls").read_text()
    assert "/contents/homeassistant/x/manifest.json?ref=2026.1.0 " in call


def test_reads_the_line_of_the_real_requirements() -> None:
    text = (ROOT / "requirements_test.txt").read_text(encoding="utf-8")
    release, _ = install_requirements.localize(text, Path("/x/constraints.txt"))
    assert f"/core/{release}/homeassistant/package_constraints.txt" in text


@pytest.mark.parametrize("workflow", ["ci.yml", "release.yml"])
def test_the_workflows_install_through_the_script(workflow: str) -> None:
    text = (ROOT / ".github" / "workflows" / workflow).read_text(encoding="utf-8")
    assert "pip install -r requirements_test.txt" not in text
    step = text.split("- name: Install dev dependencies\n", 1)[1].split("- name:", 1)[0]
    assert "GH_TOKEN: ${{ github.token }}\n" in step
    assert "run: python scripts/install_requirements.py\n" in step


@pytest.mark.parametrize(
    "workflow", ["changelog.yml", "e2e-updated.yml", "pr-title.yml"]
)
def test_the_pull_request_text_checks_cancel_no_run(workflow: str) -> None:
    """One change can start two runs; a cancelled one shows as a failure."""
    text = (ROOT / ".github" / "workflows" / workflow).read_text(encoding="utf-8")
    block = text.split("\nconcurrency:\n", 1)[1].split("\n\n", 1)[0]
    # One at a time, so an older run cannot report after a newer one, and every
    # waiting run is kept (by default GitHub cancels the older waiting run).
    assert "  queue: max" in block.splitlines()
    assert "cancel-in-progress" not in block
