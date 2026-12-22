"""Static checks of the changelog workflow (no YAML parser needed)."""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).parents[2]
WORKFLOW = (ROOT / ".github" / "workflows" / "changelog.yml").read_text(
    encoding="utf-8"
)


def _job() -> str:
    """Return the text of the `changelog:` job."""
    return WORKFLOW.split("\njobs:\n", 1)[1]


def test_triggers_on_pull_request_never_pull_request_target() -> None:
    """The workflow runs with the PR's own read-only token, without secrets."""
    assert re.search(r"^on:\n  pull_request:\n", WORKFLOW, re.M)
    assert "pull_request_target" not in WORKFLOW
    # `edited` also covers a changed base, which starts no other run.
    assert (
        "\n    types: [opened, synchronize, reopened, edited, labeled, unlabeled]\n"
        in WORKFLOW
    )
    assert "secrets." not in WORKFLOW


def test_permissions_are_read_only() -> None:
    assert re.search(
        r"^permissions:\n  contents: read\n  pull-requests: read\n\njobs:",
        WORKFLOW,
        re.M,
    )
    assert "write" not in WORKFLOW


def test_job_is_named_changelog() -> None:
    """A stable name lets it become a required status check."""
    assert re.match(r"  changelog:\n    name: changelog\n", _job())


def test_script_is_checked_out_from_the_base_sha_only() -> None:
    checkout = _job().split("- uses: actions/checkout@", 1)[1].split("- name:", 1)[0]
    for option in (
        "ref: ${{ github.event.pull_request.base.sha }}",
        "sparse-checkout: scripts/check_changelog.py",
        "sparse-checkout-cone-mode: false",
        "persist-credentials: false",
    ):
        assert option in checkout
    assert "head" not in checkout
    assert "pip install" not in _job()
    assert "setup-python" not in _job()


def test_title_reaches_the_script_only_through_env() -> None:
    job = _job()
    env, run = job.split("env:", 1)[1].split("run:", 1)
    assert "PR_TITLE: ${{ github.event.pull_request.title }}" in env
    assert "${{" not in run
    assert job.count("github.event.pull_request.title") == 1
    assert "python3 scripts/check_changelog.py" in run


def test_author_and_files_come_from_the_api_not_from_the_pr_code() -> None:
    run = _job().split("run:", 1)[1]
    for endpoint in ("/labels", "/files", "--jq '.user.login'"):
        assert endpoint in run
    assert "github.event.pull_request.head" not in WORKFLOW
