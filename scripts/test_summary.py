"""Print a markdown test summary of JUnit XML files for the CI job summary.

Usage: python scripts/test_summary.py TITLE JUNIT_XML [JUNIT_XML ...]

Reads the JUnit XML of pytest and of Playwright (its `junit` reporter) and
prints a heading, the counts (test files, tests, passed, failed, skipped, the
duration) and, in a collapsible block, the names of the failed tests. CI appends
the output to `$GITHUB_STEP_SUMMARY`.

A test is failed when its `<testcase>` has a `<failure>` or `<error>` child and
skipped when it has a `<skipped>` child. Files are counted from the `file`
attribute of a test case (pytest with `junit_family=xunit1`) or else from the
name of its `<testsuite>` (Playwright: one suite per spec file); a report with
neither has no files line.

A missing or unreadable file never fails CI: it is named in a one-line note and
the exit code stays 0, so that the summary cannot hide the real result of the
tests.
"""

from __future__ import annotations

import sys
from dataclasses import dataclass, field
from pathlib import Path

# Our own CI output, never input from outside, so the standard parser is enough
# (no entity or size attacks to guard against).
from xml.etree import ElementTree as ET

MAX_FAILED = 20
# The suite name pytest gives to everything it ran: not a file.
_PYTEST_SUITE = "pytest"
_MIN_ARGUMENTS = 2


@dataclass
class Totals:
    """Counts summed over the reports given."""

    tests: int = 0
    failed: int = 0
    skipped: int = 0
    seconds: float = 0.0
    # Each file seen, with whether one of its cases failed.
    files: dict[str, bool] = field(default_factory=dict)
    failed_names: list[str] = field(default_factory=list)

    @property
    def passed(self) -> int:
        return self.tests - self.failed - self.skipped


def _seconds(value: str | None) -> float:
    try:
        return float(value) if value is not None else 0.0
    except ValueError:
        return 0.0


def _name(case: ET.Element) -> str:
    classname = case.get("classname") or ""
    name = case.get("name") or "(unnamed)"
    return f"{classname} {name}".strip() if classname else name


def _add_report(totals: Totals, root: ET.Element) -> None:
    """Add the test cases of one parsed report to the totals."""
    suites = [root] if root.tag == "testsuite" else list(root.iter("testsuite"))
    # Playwright puts the wall time on `<testsuites>`; its suites run in
    # parallel, so their times must not be summed. Without that attribute the
    # suite times are summed; neither pytest nor Playwright nests suites, so
    # that cannot count a time twice.
    if root.tag == "testsuites" and root.get("time") is not None:
        totals.seconds += _seconds(root.get("time"))
    else:
        totals.seconds += sum(_seconds(suite.get("time")) for suite in suites)
    seen: set[int] = set()
    for suite in suites:
        suite_name = suite.get("name") or ""
        for case in suite.iter("testcase"):
            if id(case) in seen:
                continue
            seen.add(id(case))
            totals.tests += 1
            file = case.get("file") or (
                suite_name if suite_name != _PYTEST_SUITE else ""
            )
            if file:
                totals.files.setdefault(file, False)
            if case.find("failure") is not None or case.find("error") is not None:
                if file:
                    totals.files[file] = True
                totals.failed += 1
                totals.failed_names.append(_name(case))
            elif case.find("skipped") is not None:
                totals.skipped += 1


def _counts(failed: int, skipped: int, passed: int, total: int) -> str:
    """Return the parts of a Vitest summary line; parts that are 0 are left out."""
    parts = []
    if failed:
        parts.append(f"❌ {failed} failed")
    if skipped:
        parts.append(f"⏭️ {skipped} skipped")
    if passed or not (failed or skipped):
        parts.append(f"✅ {passed} passes")
    parts.append(f"{total} total")
    return " · ".join(parts)


def summarize(title: str, paths: list[str]) -> str:
    """Return the markdown for the reports at `paths`."""
    totals = Totals()
    notes: list[str] = []
    for path in paths:
        try:
            root = ET.parse(path).getroot()
        except (OSError, ET.ParseError):
            notes.append(f"No readable test report at `{Path(path).name}`.")
            continue
        _add_report(totals, root)
    lines = [f"## {title}", ""]
    lines += [f"_{note}_" for note in notes]
    if len(notes) == len(paths):
        return "\n".join(lines) + "\n"
    if notes:
        lines.append("")
    if totals.files:
        failed_files = sum(totals.files.values())
        lines.append(
            "- **Test Files:** "
            + _counts(
                failed_files, 0, len(totals.files) - failed_files, len(totals.files)
            )
        )
    lines.append(
        "- **Test Results:** "
        + _counts(totals.failed, totals.skipped, totals.passed, totals.tests)
    )
    lines.append(f"- **Duration:** {totals.seconds:.1f} s")
    if totals.failed_names:
        shown = totals.failed_names[:MAX_FAILED]
        lines += [
            "",
            "<details>",
            f"<summary>❌ Failed tests ({totals.failed})</summary>",
            "",
        ]
        lines += [f"- `{name}`" for name in shown]
        if len(totals.failed_names) > MAX_FAILED:
            lines.append(f"- and {len(totals.failed_names) - MAX_FAILED} more")
        lines += ["", "</details>"]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) < _MIN_ARGUMENTS:
        print(
            "Usage: test_summary.py TITLE JUNIT_XML [JUNIT_XML ...]",
            file=sys.stderr,
        )
        return 2
    sys.stdout.write(summarize(args[0], args[1:]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
