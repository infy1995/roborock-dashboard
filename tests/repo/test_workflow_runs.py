"""Static checks of when the workflows run and for how long (no YAML parser)."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

WORKFLOWS = Path(__file__).parents[2] / ".github" / "workflows"

# GitHub's default is 6 hours.
TIMEOUTS = {
    "changelog.yml": {"changelog": 5},
    "ci.yml": {"python": 20, "card": 20, "e2e": 20, "webkit": 20},
    "codeql.yml": {"analyze": 30},
    "e2e-updated.yml": {"e2e-updated": 5},
    "ha-beta.yml": {"ha-beta": 20},
    "hacs.yml": {"hacs": 10},
    "hassfest.yml": {"hassfest": 10},
    "pr-title.yml": {"pr-title": 5},
    "release-source.yml": {"release-source": 5},
    "release.yml": {"build": 30, "release": 10},
}


def _read(workflow: str) -> str:
    return (WORKFLOWS / workflow).read_text(encoding="utf-8")


def _jobs(workflow: str) -> dict[str, str]:
    """Return the text of every job, by its id."""
    parts = re.split(
        r"^  ([\w-]+):\n", _read(workflow).split("\njobs:\n", 1)[1], flags=re.M
    )
    return dict(zip(parts[1::2], parts[2::2], strict=True))


def test_every_workflow_is_listed() -> None:
    assert sorted(path.name for path in WORKFLOWS.glob("*.yml")) == sorted(TIMEOUTS)


@pytest.mark.parametrize("workflow", TIMEOUTS)
def test_every_job_has_a_timeout(workflow: str) -> None:
    found = {}
    for job, text in _jobs(workflow).items():
        value = re.search(r"^    timeout-minutes: (\d+)$", text, re.M)
        assert value, f"{workflow}: {job} has no timeout"
        found[job] = int(value.group(1))
    assert found == TIMEOUTS[workflow]


@pytest.mark.parametrize(
    ("workflow", "prefix"),
    [
        ("ci.yml", "ci"),
        ("codeql.yml", "codeql"),
        ("ha-beta.yml", "ha-beta"),
        ("hacs.yml", "hacs"),
        ("hassfest.yml", "hassfest"),
    ],
)
def test_only_a_newer_push_to_a_pull_request_cancels(
    workflow: str, prefix: str
) -> None:
    """A push to develop or main has a group of its own, so it keeps its result."""
    block = _read(workflow).split("\nconcurrency:\n", 1)[1].split("\n\n", 1)[0]
    run = "${{ github.event.pull_request.number || github.run_id }}"
    assert block.splitlines() == [
        f"  group: {prefix}-{run}",
        "  cancel-in-progress: true",
    ]


def test_releases_wait_for_each_other() -> None:
    """A release that is cancelled halfway could publish only a part."""
    block = _read("release.yml").split("\nconcurrency:\n", 1)[1].split("\n\n", 1)[0]
    assert block.splitlines() == ["  group: release", "  cancel-in-progress: false"]


@pytest.mark.parametrize("workflow", ["changelog.yml", "e2e-updated.yml"])
def test_the_required_label_checks_are_never_skipped(workflow: str) -> None:
    """A skipped required check counts as passed and would hide a failed one."""
    for text in _jobs(workflow).values():
        assert not re.search(r"^    if:", text, re.M)
