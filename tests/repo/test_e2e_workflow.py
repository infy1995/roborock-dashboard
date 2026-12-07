"""Static checks of the e2e-updated workflow (no YAML parser needed)."""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).parents[2]
WORKFLOW = (ROOT / ".github" / "workflows" / "e2e-updated.yml").read_text(
    encoding="utf-8"
)


def _job() -> str:
    """Return the text of the `e2e-updated:` job."""
    return WORKFLOW.split("\njobs:\n", 1)[1]


def test_triggers_on_pull_requests_into_develop_only() -> None:
    """A release only carries what passed there. A path filter would leave a
    required check waiting for ever."""
    trigger = WORKFLOW.split("\non:\n", 1)[1].split("\nconcurrency:", 1)[0]
    assert trigger.startswith("  pull_request:\n    branches: [develop]\n")
    for event in (
        "opened",
        "synchronize",
        "reopened",
        "edited",
        "labeled",
        "unlabeled",
    ):
        assert event in trigger.split("types:", 1)[1]
    assert "paths" not in trigger
    assert "push" not in trigger
    assert "pull_request_target" not in WORKFLOW
    assert "secrets." not in WORKFLOW


def test_permissions_are_read_only() -> None:
    assert re.search(
        r"^permissions:\n  contents: read\n  pull-requests: read\n\njobs:",
        WORKFLOW,
        re.M,
    )
    assert "write" not in WORKFLOW


def test_job_is_named_e2e_updated() -> None:
    """A stable name lets it become a required status check."""
    assert re.match(r"  e2e-updated:\n    name: e2e-updated\n", _job())


def test_script_is_checked_out_from_the_base_sha_only() -> None:
    checkout = _job().split("- uses: actions/checkout@", 1)[1].split("- name:", 1)[0]
    for option in (
        "ref: ${{ github.event.pull_request.base.sha }}",
        "sparse-checkout: scripts/check_e2e.py",
        "sparse-checkout-cone-mode: false",
        "persist-credentials: false",
    ):
        assert option in checkout
    assert "head" not in checkout
    assert "github.event.pull_request.head" not in WORKFLOW


def test_a_base_without_the_script_passes_before_anything_else() -> None:
    run = _job().split("run: |", 1)[1]
    guard = run.split("if [ ! -f scripts/check_e2e.py ]; then", 1)[1]
    assert "exit 0" in guard.split("fi\n", 1)[0]
    assert run.index("scripts/check_e2e.py ]") < run.index("gh api")


def test_inputs_come_from_the_api_not_from_the_pr_code() -> None:
    run = _job().split("run: |", 1)[1]
    assert "${{" not in run
    for part in ("/labels", "/files", "--jq '.user.login'"):
        assert part in run
    assert "python3 scripts/check_e2e.py" in run


def test_a_moved_file_counts_under_its_old_path_too() -> None:
    """A file moved out of card/src is a change of the card."""
    assert "--jq '.[] | .filename, (.previous_filename // empty)'" in _job()
