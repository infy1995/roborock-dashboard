"""The snapshot script runs the scenario tests in a copy and copies them back."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).parents[2] / "scripts"
# Stands in for the venv's python: records the arguments and the update flag, and
# as the scenario tests would, writes the snapshots into the copy it runs in.
FAKE_PYTHON = """#!/usr/bin/env bash
printf '%s\n' "$@" > "$HOME/args"
printf '%s' "${ROBOROCK_UPDATE_SNAPSHOTS:-}" > "$HOME/flag"
cd card/demo/scenarios
rm -rf gone
mkdir -p kept new
rm -f kept/map-9.png
echo recorded > kept/frames.json
echo recorded > new/frames.json
exit "${FAKE_STATUS:-0}"
"""


def _write(path: Path, text: str = "x\n") -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


@pytest.fixture
def checkout(tmp_path: Path) -> tuple[Path, Path]:
    """A fake repository with two snapshots and a home with a fake venv."""
    repo = tmp_path / "repo"
    home = tmp_path / "home"
    scenarios = repo / "card" / "demo" / "scenarios"
    _write(scenarios / "README.md", "by hand\n")
    _write(scenarios / "kept" / "frames.json", "old\n")
    _write(scenarios / "kept" / "map-9.png")
    _write(scenarios / "gone" / "frames.json", "old\n")
    (repo / "scripts").mkdir()
    for name in ("wsl_test.sh", "wsl_snapshots.sh"):
        shutil.copy(SCRIPTS / name, repo / "scripts" / name)
    python = home / ".venvs" / "roborock-dashboard" / "bin" / "python"
    _write(python, FAKE_PYTHON)
    python.chmod(0o755)
    return repo, home


def _run(repo: Path, home: Path, **extra: str) -> subprocess.CompletedProcess[bytes]:
    names = ("REFRESH", "ROBOROCK_UPDATE_SNAPSHOTS", "ROBOROCK_BUILD_LOCKED")
    env = {k: v for k, v in os.environ.items() if k not in names}
    env |= {"HOME": str(home), **extra}
    return subprocess.run(
        ["bash", str(repo / "scripts" / "wsl_snapshots.sh")],
        env=env,
        capture_output=True,
        check=False,
    )


def _scenarios(repo: Path) -> dict[str, str]:
    root = repo / "card" / "demo" / "scenarios"
    return {
        p.relative_to(root).as_posix(): p.read_text()
        for p in root.rglob("*")
        if p.is_file()
    }


def test_copies_the_recorded_folders_back(checkout: tuple[Path, Path]) -> None:
    """The folders are replaced as a whole; the README stays."""
    repo, home = checkout

    result = _run(repo, home)

    assert result.returncode == 0, result.stderr
    assert (home / "flag").read_text() == "1"
    args = (home / "args").read_text().splitlines()
    assert args[:2] == ["-m", "pytest"]
    assert args[-3:] == ["-k", "scenario_snapshots", "--no-cov"]
    assert _scenarios(repo) == {
        "README.md": "by hand\n",
        "kept/frames.json": "recorded\n",
        "new/frames.json": "recorded\n",
    }
    # The staged copy is gone.
    assert [p.name for p in (repo / "card" / "demo").iterdir()] == ["scenarios"]


def test_a_failed_copy_keeps_the_old_folders(
    checkout: tuple[Path, Path], tmp_path: Path
) -> None:
    """The second folder does not copy: nothing is replaced, nothing is left."""
    repo, home = checkout
    before = _scenarios(repo)
    cp = tmp_path / "bin" / "cp"
    _write(
        cp,
        '#!/bin/sh\ncase "$*" in *scenarios/new/*) exit 9;; esac\nexec /bin/cp "$@"\n',
    )
    cp.chmod(0o755)

    result = _run(repo, home, PATH=f"{cp.parent}{os.pathsep}{os.environ['PATH']}")

    assert result.returncode == 9, result.stderr
    assert _scenarios(repo) == before
    assert [p.name for p in (repo / "card" / "demo").iterdir()] == ["scenarios"]


def test_a_failed_run_copies_nothing(checkout: tuple[Path, Path]) -> None:
    repo, home = checkout
    before = _scenarios(repo)

    result = _run(repo, home, FAKE_STATUS="3")

    assert result.returncode == 3, result.stderr
    assert _scenarios(repo) == before
