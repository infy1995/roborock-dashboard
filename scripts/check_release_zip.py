"""Check the release zip: what HACS unpacks into the integration's folder.

Usage: python scripts/check_release_zip.py roborock_dashboard.zip

The zip must be readable and hold every file of the integration's folder and
nothing else, without __pycache__. The version in its manifest must be the
repository's, and the card bundle must be there, carry that version and come with
the licence notices of its packages: without the bundle the integration only logs
a warning, so users would get it without its card.

Exit code 0 when all holds, 1 (with every problem on stderr) otherwise.
"""

from __future__ import annotations

import argparse
import json
import sys
import zipfile
from pathlib import Path

INTEGRATION = (
    Path(__file__).resolve().parents[1] / "custom_components" / "roborock_dashboard"
)
MANIFEST = "manifest.json"
BUNDLE = "frontend/roborock-dashboard-card.js"
LICENCES = "frontend/roborock-dashboard-card.licenses.md"


def expected_files(integration: Path) -> set[str]:
    """Return the files a release ships, relative to the integration's folder."""
    found = {
        path.relative_to(integration).as_posix()
        for path in integration.rglob("*")
        if path.is_file() and "__pycache__" not in path.parts
    }
    # Named here too: they are built, so the folder may lack them.
    return found | {MANIFEST, BUNDLE, LICENCES}


def check(archive: Path, integration: Path = INTEGRATION) -> list[str]:
    """Return what is wrong with the zip, nothing when it can be released."""
    version: str = json.loads((integration / MANIFEST).read_text(encoding="utf-8"))[
        "version"
    ]
    try:
        with zipfile.ZipFile(archive) as opened:
            damaged = opened.testzip()
            if damaged is not None:
                return [f"{damaged} is damaged"]
            files = {
                info.filename: opened.read(info)
                for info in opened.infolist()
                if not info.is_dir()
            }
    except (OSError, zipfile.BadZipFile) as error:
        return [f"{archive.name} cannot be read: {error}"]

    expected = expected_files(integration)
    problems = [f"{name} is missing" for name in sorted(expected - files.keys())]
    problems += [
        f"{name} does not belong there" for name in sorted(files.keys() - expected)
    ]
    if MANIFEST in files:
        shipped = json.loads(files[MANIFEST])["version"]
        if shipped != version:
            problems.append(f"{MANIFEST} has version {shipped}, not {version}")
    if BUNDLE in files and version.encode() not in files[BUNDLE]:
        problems.append(f"{BUNDLE} does not carry version {version}")
    if LICENCES in files and not files[LICENCES].strip():
        problems.append(f"{LICENCES} is empty")
    return problems


def main(argv: list[str] | None = None, integration: Path = INTEGRATION) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("archive", type=Path, help="the zip to check")
    args = parser.parse_args(argv)

    problems = check(args.archive, integration)
    if problems:
        print("The release zip is not complete:", file=sys.stderr)
        for problem in problems:
            print(f"- {problem}", file=sys.stderr)
        return 1
    print(f"{args.archive.name} holds the whole integration and its card")
    return 0


if __name__ == "__main__":
    sys.exit(main())
