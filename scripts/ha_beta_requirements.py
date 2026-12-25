"""Write the test requirements for a Home Assistant release newer than our pin.

Usage: GH_TOKEN=... python scripts/ha_beta_requirements.py OUTPUT
           [--release 2027.1.0b0 | --last-beta]

The tests of .github/workflows/ha-beta.yml run on the newest release of
pytest-homeassistant on PyPI, betas included: the plugin's version is the Home
Assistant release it installs. When it is not newer than the pin of
requirements_test.txt there is nothing to test, and OUTPUT is not written.
Otherwise OUTPUT is requirements_test.txt with the three pins that follow a
release set to it: the plugin, the release in the `--constraint` line and
python-roborock, which is the version that release's core manifest requires.

`--release` names the release instead, and `--last-beta` takes the newest beta
even when the pin is newer, to try the workflow out while there is no new one.

Prints what it does and, for the workflow, adds `release=` (empty when there is
nothing to test) to $GITHUB_OUTPUT. Exit code 1, with an error annotation, when
PyPI or GitHub cannot be asked or a pin is not there exactly once.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

import install_requirements

REQUIREMENTS = Path(__file__).resolve().parents[1] / "requirements_test.txt"
PYPI = "https://pypi.org/pypi/pytest-homeassistant/json"
MANIFEST = "homeassistant/components/roborock/manifest.json"
RELEASE = re.compile(r"(\d+)\.(\d+)\.(\d+)(?:b(\d+))?")
PLUGIN = re.compile(r"^(pytest-homeassistant==)(\S+)", re.MULTILINE)
LIBRARY = re.compile(r"^(python-roborock==)(\S+)", re.MULTILINE)
CONSTRAINTS = re.compile(
    r"^(--constraint\s+https://raw\.githubusercontent\.com/home-assistant/core/)"
    r"([^/\s]+)",
    re.MULTILINE,
)


class BetaError(Exception):
    """The requirements cannot be written."""


def order(release: str) -> tuple[float, ...]:
    """Return what releases are sorted by; a beta comes before its release."""
    found = RELEASE.fullmatch(release)
    if found is None:
        raise BetaError(f"{release} is no Home Assistant release")
    *numbers, beta = found.groups()
    return (*map(int, numbers), math.inf if beta is None else int(beta))


def newest(index: dict[str, Any], *, only_betas: bool = False) -> str:
    """Return the newest release of PyPI's index that can be installed."""
    releases: list[str] = [
        release
        for release, files in index["releases"].items()
        if RELEASE.fullmatch(release)
        and any(not file["yanked"] for file in files)
        and ("b" in release or not only_betas)
    ]
    if not releases:
        raise BetaError("PyPI lists no release of pytest-homeassistant")
    return max(releases, key=order)


def read_index() -> dict[str, Any]:
    """Return PyPI's index of the plugin."""
    reason = ""
    for wait in (0, *install_requirements.WAITS):
        if wait:
            print(f"PyPI: {reason}; trying again in {wait} s", file=sys.stderr)
            time.sleep(wait)
        try:
            with urllib.request.urlopen(PYPI, timeout=60) as answer:
                index: dict[str, Any] = json.load(answer)
                return index
        except (OSError, ValueError) as error:
            reason = str(error) or type(error).__name__
    raise BetaError(f"PyPI cannot be asked for pytest-homeassistant: {reason}")


def library_version(manifest: bytes) -> str:
    """Return the python-roborock that a core roborock manifest requires."""
    for requirement in json.loads(manifest)["requirements"]:
        if found := LIBRARY.fullmatch(requirement):
            return found[2]
    raise BetaError("Core's roborock manifest names no python-roborock version")


def pin(text: str, pattern: re.Pattern[str], version: str) -> str:
    """Return the requirements with the one version of a pattern replaced."""
    changed, count = pattern.subn(lambda found: found[1] + version, text)
    if count != 1:
        raise BetaError(f"requirements_test.txt has {count} of {pattern.pattern}")
    return changed


def tell_workflow(release: str) -> None:
    if path := os.environ.get("GITHUB_OUTPUT"):
        with Path(path).open("a", encoding="utf-8") as output:
            output.write(f"release={release}\n")


def write(output: Path, release: str, *, last_beta: bool) -> None:
    """Write the requirements, unless there is nothing newer to test."""
    text = REQUIREMENTS.read_text(encoding="utf-8")
    pinned = PLUGIN.search(text)
    if pinned is None:
        raise BetaError("requirements_test.txt does not pin pytest-homeassistant")
    if release:
        order(release)  # refuses what is no release
    else:
        release = newest(read_index(), only_betas=last_beta)
        if not last_beta and order(release) <= order(pinned[2]):
            print(f"Nothing newer than the pinned Home Assistant {pinned[2]}.")
            tell_workflow("")
            return
    library = library_version(install_requirements.fetch(release, MANIFEST))
    text = pin(text, PLUGIN, release)
    text = pin(text, CONSTRAINTS, release)
    text = pin(text, LIBRARY, library)
    output.write_text(text, encoding="utf-8")
    print(f"Testing on Home Assistant {release} with python-roborock {library}.")
    tell_workflow(release)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("output", type=Path, help="the requirements file to write")
    which = parser.add_mutually_exclusive_group()
    which.add_argument("--release", default="", help="this release, not the newest")
    which.add_argument(
        "--last-beta", action="store_true", help="the newest beta, also an old one"
    )
    args = parser.parse_args(argv)
    try:
        write(args.output, args.release, last_beta=args.last_beta)
    except (BetaError, install_requirements.ConstraintsError) as error:
        print(f"::error title=Home Assistant beta::{error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
