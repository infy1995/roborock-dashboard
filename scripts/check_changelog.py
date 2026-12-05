"""Fail a pull request that does not change CHANGELOG.md.

Usage: PR_TITLE=... python scripts/check_changelog.py LABELS FILES AUTHOR

LABELS_FILE holds the label names of the pull request and FILES_FILE the paths
of the files it changes, one per line; AUTHOR_FILE holds the login of the
author. The title comes only from the `PR_TITLE` environment variable, so it is
never interpolated into a shell command.

The changelog is for users. A pull request passes when it changes
`CHANGELOG.md` at the repository root. Exempt are: a pull request with the
`no-changelog` label (matched case-insensitively), for changes users neither
notice nor need to know about, and a pull request opened by a bot account (a
login ending in `[bot]`, such as dependabot[bot]). There is no title-based
exemption: the release bump changes the changelog anyway.

Exit code 1 (with a message on stderr) when the changelog is required and
missing, 2 on wrong arguments.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

CHANGELOG = "CHANGELOG.md"
EXEMPT_LABEL = "no-changelog"
# Static on purpose: the title never goes into a workflow command.
ANNOTATION = (
    "Add an entry under `## [Unreleased]` in CHANGELOG.md for what users notice "
    "or need to know; otherwise add the no-changelog label."
)


def check(
    title: str, labels: list[str], files: list[str], author: str = ""
) -> str | None:
    """Return the error message when the changelog is missing, else None."""
    if (
        EXEMPT_LABEL in {label.strip().lower() for label in labels}
        or author.endswith("[bot]")
        or CHANGELOG in files
    ):
        return None
    return (
        f"The pull request {title.strip()!r} does not change {CHANGELOG}. If "
        "it holds something users notice or need to know, add an entry under "
        "`## [Unreleased]` (`### Added`, `### Changed` or `### Fixed`); "
        f"otherwise add the label `{EXEMPT_LABEL}`."
    )


_ARGUMENTS = 3


def _lines(path: str) -> list[str]:
    """Return the non-empty stripped lines of a file."""
    text = Path(path).read_text(encoding="utf-8")
    return [line.strip() for line in text.splitlines() if line.strip()]


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != _ARGUMENTS:
        print(__doc__.splitlines()[0], file=sys.stderr)
        print(
            "Usage: check_changelog.py LABELS_FILE FILES_FILE AUTHOR_FILE",
            file=sys.stderr,
        )
        return 2
    author = "".join(_lines(args[2])[:1])
    error = check(
        os.environ.get("PR_TITLE", ""), _lines(args[0]), _lines(args[1]), author
    )
    if error is not None:
        print(error, file=sys.stderr)
        print(f"::error title=Changelog::{ANNOTATION}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
