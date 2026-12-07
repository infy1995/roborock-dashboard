"""Fail a pull request that changes the card without changing its browser tests.

Usage: python scripts/check_e2e.py LABELS_FILE FILES_FILE AUTHOR_FILE

LABELS_FILE holds the label names of the pull request and FILES_FILE the paths
of the files it changes, one per line; AUTHOR_FILE holds the login of the
author.

The card is what is under `card/src/`, apart from its unit tests (`*.test.ts`,
`*.test.tsx`) and their helpers in `card/src/testing/`. A pull request that
changes it passes when it also changes a file under `card/e2e/`. Exempt are: a
pull request with the `no-e2e` label (matched case-insensitively), for changes
with nothing to see, and a pull request opened by `dependabot[bot]`.

Exit code 1 (with a message on stderr) when a browser test is required and
missing, 2 on wrong arguments.
"""

from __future__ import annotations

import sys
from pathlib import Path

SOURCES = "card/src/"
HELPERS = "card/src/testing/"
UNIT_TESTS = (".test.ts", ".test.tsx")
SPECS = "card/e2e/"
EXEMPT_LABEL = "no-e2e"
EXEMPT_AUTHOR = "dependabot[bot]"
ANNOTATION = (
    "Add or update a spec in card/e2e/ for what the card shows or does; add the "
    "no-e2e label only when there is nothing to see."
)


def check(labels: list[str], files: list[str], author: str = "") -> str | None:
    """Return the error message when a browser test is missing, else None."""
    card = any(
        path.startswith(SOURCES)
        and not path.startswith(HELPERS)
        and not path.endswith(UNIT_TESTS)
        for path in files
    )
    if (
        not card
        or any(path.startswith(SPECS) for path in files)
        or EXEMPT_LABEL in {label.strip().lower() for label in labels}
        or author == EXEMPT_AUTHOR
    ):
        return None
    return (
        f"The pull request changes the card ({SOURCES}) but no browser test. Add "
        f"or update a spec in `{SPECS}` for what the card shows or does; add the "
        f"label `{EXEMPT_LABEL}` only when there is nothing to see."
    )


_ARGUMENTS = 3


def _lines(path: str) -> list[str]:
    """Return the non-empty stripped lines of a file."""
    text = Path(path).read_text(encoding="utf-8")
    return [line.strip() for line in text.splitlines() if line.strip()]


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != _ARGUMENTS:
        print(
            "Usage: check_e2e.py LABELS_FILE FILES_FILE AUTHOR_FILE",
            file=sys.stderr,
        )
        return 2
    author = "".join(_lines(args[2])[:1])
    error = check(_lines(args[0]), _lines(args[1]), author)
    if error is not None:
        print(error, file=sys.stderr)
        print(f"::error title=Browser tests::{ANNOTATION}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
