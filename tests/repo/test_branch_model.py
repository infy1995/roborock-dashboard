"""Static checks of the branch model: work on develop, releases on main."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

GITHUB = Path(__file__).parents[2] / ".github"
BOTH = "    branches: [main, develop]\n"


def _read(name: str) -> str:
    return (GITHUB / name).read_text(encoding="utf-8")


def _trigger(workflow: str, event: str) -> str:
    """Return the settings of one event under `on:`."""
    found = re.search(
        rf"^on:\n(?:.*\n)*?  {event}:\n((?:    .*\n)+)",
        _read(f"workflows/{workflow}"),
        re.M,
    )
    assert found, f"{workflow}: no {event} trigger"
    return found.group(1)


@pytest.mark.parametrize("workflow", ["ci.yml", "hacs.yml", "hassfest.yml"])
@pytest.mark.parametrize("event", ["push", "pull_request"])
def test_checks_run_on_both_branches(workflow: str, event: str) -> None:
    assert _trigger(workflow, event) == BOTH


def test_the_required_changelog_check_reports_on_both_branches() -> None:
    """A path filter would leave a required check waiting for ever."""
    trigger = _trigger("changelog.yml", "pull_request")
    assert BOTH in trigger
    assert "paths" not in trigger


def test_only_main_releases() -> None:
    assert _trigger("release.yml", "push").startswith("    branches: [main]\n")
    assert "if: github.ref != 'refs/heads/main'" in _read("workflows/release.yml")


def test_every_dependabot_update_targets_develop() -> None:
    blocks = _read("dependabot.yml").split("\n  - package-ecosystem: ")[1:]
    assert len(blocks) == 3
    for block in blocks:
        assert "\n    target-branch: develop\n" in block, block.splitlines()[0]
