"""Install requirements_test.txt in a workflow, without raw.githubusercontent.com.

Usage: GH_TOKEN=... python scripts/install_requirements.py [REQUIREMENTS]

The `--constraint` line of the requirements names Home Assistant's package
constraints on raw.githubusercontent.com, which limits unauthenticated runners
by address (HTTP 429, which pip does not retry). This script fetches the same
file through GitHub's API with `gh` and the job's token, then runs `pip install`
on a temporary copy of the requirements whose line names the fetched file.

Exit code 1 (with an error annotation) when the line is not there exactly once
or the file cannot be fetched, else the exit code of pip.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# The form that tests/repo/test_ha_pins.py expects, here only at the start of
# the line.
LINE = re.compile(
    r"^--constraint[ \t]+https://raw\.githubusercontent\.com/home-assistant/core/"
    r"(?P<release>[^/\s]+)/homeassistant/package_constraints\.txt(?=\s|$)",
    re.MULTILINE,
)
CONSTRAINTS = "homeassistant/package_constraints.txt"
API_PATH = "repos/home-assistant/core/contents/{path}?ref={release}"
# Seconds before the second and each later try.
WAITS = (5, 10, 20, 40)


class ConstraintsError(Exception):
    """The constraints cannot be had."""


def localize(requirements: str, constraints: Path) -> tuple[str, str]:
    """Return the release and the requirements with the constraints file local."""
    releases = LINE.findall(requirements)
    if len(releases) != 1:
        raise ConstraintsError(
            f"The requirements file has {len(releases)} --constraint lines for "
            "Home Assistant's package_constraints.txt, not one."
        )
    return releases[0], LINE.sub(lambda _: f"--constraint {constraints}", requirements)


def fetch(release: str, path: str = CONSTRAINTS) -> bytes:
    """Return a file of a Home Assistant release, else its package constraints."""
    name = path.rsplit("/", 1)[-1]
    command = [
        "gh",
        "api",
        API_PATH.format(path=path, release=release),
        "-H",
        "Accept: application/vnd.github.raw+json",
    ]
    reason = ""
    for wait in (0, *WAITS):
        if wait:
            print(f"{reason}; trying again in {wait} s", file=sys.stderr)
            time.sleep(wait)
        try:
            result = subprocess.run(
                command, check=False, capture_output=True, timeout=60
            )
        except subprocess.TimeoutExpired:
            reason = "gh api did not answer in 60 s"
            continue
        except FileNotFoundError:
            raise ConstraintsError(
                f"Cannot fetch Home Assistant {release}'s {name}: "
                "the GitHub CLI (gh) is not on PATH."
            ) from None
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout
        reason = (
            " ".join(result.stderr.decode(errors="replace").split())
            if result.returncode
            else "GitHub returned an empty file"
        )
    raise ConstraintsError(
        f"Could not fetch Home Assistant {release}'s {name} in "
        f"{len(WAITS) + 1} tries: {reason}"
    )


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    source = Path(args[0] if args else "requirements_test.txt")
    with tempfile.TemporaryDirectory() as folder:
        constraints = Path(folder, "package_constraints.txt")
        requirements = Path(folder, source.name)
        try:
            release, text = localize(source.read_text(encoding="utf-8"), constraints)
            constraints.write_bytes(fetch(release))
        except ConstraintsError as error:
            print(f"::error title=Constraints::{error}", file=sys.stderr)
            return 1
        requirements.write_text(text, encoding="utf-8")
        # pip's own environment does not carry the token, which is read-only; the
        # build code of a package could still read it from the parent's.
        env = {k: v for k, v in os.environ.items() if k != "GH_TOKEN"}
        return subprocess.run(
            ["pip", "install", "-r", str(requirements)], check=False, env=env
        ).returncode


if __name__ == "__main__":
    sys.exit(main())
