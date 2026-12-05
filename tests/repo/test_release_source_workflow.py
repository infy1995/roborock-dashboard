"""Checks of the workflow that lets only develop into main (no YAML parser needed)."""

from __future__ import annotations

import os
import re
import subprocess
import textwrap
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
PATH = ROOT / ".github" / "workflows" / "release-source.yml"
REPO = "owner/project"


def _workflow() -> str:
    return PATH.read_text(encoding="utf-8")


def _job() -> str:
    """Return the text of the only job."""
    return _workflow().split("\njobs:\n", 1)[1]


def _script() -> str:
    """Return the shell script of the only step (the last block of the file)."""
    return textwrap.dedent(_job().split("        run: |\n", 1)[1])


def _run(head_ref: str, head_repo: str) -> subprocess.CompletedProcess[str]:
    """Run the step's script as GitHub runs `shell: bash`."""
    env = {
        "PATH": os.environ["PATH"],
        "HEAD_REF": head_ref,
        "HEAD_REPO": head_repo,
        "REPO": REPO,
    }
    return subprocess.run(
        ["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", _script()],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def test_runs_for_every_pull_request_into_main() -> None:
    """`edited` covers a changed base; a path filter would leave it waiting."""
    trigger = _workflow().split("\non:\n", 1)[1].split("\n\n", 1)[0]
    assert trigger == (
        "  pull_request:\n"
        "    branches: [main]\n"
        "    types: [opened, synchronize, reopened, edited]"
    )


def test_has_no_permissions_and_no_third_party_code() -> None:
    assert "\npermissions: {}\n" in _workflow()
    assert "uses:" not in _job()
    assert "secrets." not in _workflow()


def test_one_job_that_always_reports() -> None:
    """A stable name and no condition, so it can be a required status check."""
    assert re.findall(r"^  (\S+):$", _job(), re.M) == ["release-source"]
    assert re.match(r"  release-source:\n    name: release-source\n", _job())
    assert not re.search(r"^\s*(?:- )?if:", _job(), re.M)
    assert "continue-on-error" not in _job()


def test_names_reach_the_shell_only_through_env() -> None:
    env, run = _job().split("        env:\n", 1)[1].split("        run: |\n", 1)
    for line in (
        "HEAD_REF: ${{ github.event.pull_request.head.ref }}",
        "HEAD_REPO: ${{ github.event.pull_request.head.repo.full_name }}",
        "REPO: ${{ github.repository }}",
    ):
        assert line in env
    assert "${{" not in run
    assert "shell: bash" in _job()


def test_accepts_develop_of_this_repository() -> None:
    result = _run("develop", REPO)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "::error" not in result.stdout


@pytest.mark.parametrize(
    ("head_ref", "head_repo"),
    [
        ("develop", "someone/project"),
        # The fork of the pull request was deleted.
        ("develop", ""),
        ("feature", REPO),
        ("main", REPO),
        ("develop-2", REPO),
        ("feature/develop", REPO),
        ("Develop", REPO),
        ("*", REPO),
        ("", REPO),
        ("develop", "*"),
        ('$(echo injected)"; exit 0; "', REPO),
    ],
)
def test_rejects_every_other_source(head_ref: str, head_repo: str) -> None:
    result = _run(head_ref, head_repo)
    assert result.returncode == 1, result.stdout + result.stderr
    assert result.stdout.startswith("::error title=Release source::")
    assert "Change the base of this pull request to `develop`" in result.stdout
    assert "injected" not in result.stdout + result.stderr
