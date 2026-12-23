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


@pytest.mark.parametrize(
    "workflow", ["ci.yml", "codeql.yml", "hacs.yml", "hassfest.yml"]
)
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


def test_a_release_started_elsewhere_fails_before_the_checkout() -> None:
    """A manual run can be started on any branch, so the build job guards itself."""
    workflow = _read("workflows/release.yml")
    build = workflow.split("\n  build:\n", 1)[1].split("\n  release:\n", 1)[0]
    steps = re.split(r"^      - ", build.split("\n    steps:\n", 1)[1], flags=re.M)
    guard, checkout = steps[1], steps[2]
    assert guard.startswith(
        "name: Only release from main\n"
        "        if: github.ref != 'refs/heads/main'\n"
        "        run: |\n"
    )
    assert guard.endswith("\n          exit 1\n")
    assert "continue-on-error" not in build
    assert checkout.startswith("uses: actions/checkout@")


def test_every_dependabot_update_targets_develop() -> None:
    blocks = _read("dependabot.yml").split("\n  - package-ecosystem: ")[1:]
    assert [block.split("\n", 1)[0] for block in blocks] == [
        "github-actions",
        "pip",
        "docker-compose",
        "npm",
    ]
    for block in blocks:
        assert "\n    target-branch: develop\n" in block, block.splitlines()[0]
