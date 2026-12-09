"""Check the Python coverage against the minimums in pyproject.toml.

Usage: python scripts/check_coverage.py [REPORT] [PYPROJECT]

REPORT is the JSON report of coverage.py (`pytest --cov --cov-report=json`
writes `coverage.json`), PYPROJECT the file whose
`[tool.roborock_dashboard.coverage]` table holds the minimums; both default to
the files in the current directory.

coverage.py can only fail on one number that mixes lines and branches, so this
script checks them apart: the line and branch minimums of all measured code,
and for each tier of modules, the minimums every one of its files must reach on
its own. Modules are named by their path from the repository root, as the
report has them. A module of a tier that the report does not list fails the
check, so that a renamed file cannot drop out of it unnoticed. A file without
branches counts as fully covered in branches, but a report measured without
branch coverage fails.

Exit code 1 (with one line per miss on stderr) when a minimum is not reached,
2 on wrong arguments or an unreadable file.
"""

from __future__ import annotations

import json
import sys
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class Counts:
    """Covered and total lines and branches."""

    lines: int
    covered_lines: int
    branches: int
    covered_branches: int

    @property
    def line_percent(self) -> float:
        return 100.0 if not self.lines else 100.0 * self.covered_lines / self.lines

    @property
    def branch_percent(self) -> float:
        if not self.branches:
            return 100.0
        return 100.0 * self.covered_branches / self.branches


@dataclass(frozen=True)
class Tier:
    """Modules that each have to reach these minimums."""

    name: str
    lines: float
    branches: float
    modules: tuple[str, ...]


@dataclass(frozen=True)
class Minimums:
    lines: float
    branches: float
    tiers: tuple[Tier, ...]


def _counts(summary: dict[str, Any]) -> Counts:
    return Counts(
        lines=int(summary["num_statements"]),
        covered_lines=int(summary["covered_lines"]),
        branches=int(summary.get("num_branches", 0)),
        covered_branches=int(summary.get("covered_branches", 0)),
    )


def load_minimums(pyproject: dict[str, Any]) -> Minimums:
    """Read the minimums from the parsed pyproject.toml."""
    table = pyproject["tool"]["roborock_dashboard"]["coverage"]
    tiers = tuple(
        Tier(
            name=name,
            lines=float(tier["lines"]),
            branches=float(tier["branches"]),
            modules=tuple(tier["modules"]),
        )
        for name, tier in table.get("tiers", {}).items()
    )
    return Minimums(float(table["lines"]), float(table["branches"]), tiers)


def _short(percent: float) -> str:
    # Floored, so that 99.99 is never shown as a passing 100.0.
    return f"{int(percent * 10) / 10:.1f}%"


def check(report: dict[str, Any], minimums: Minimums) -> list[str]:
    """Return one message per minimum that the report misses."""
    misses: list[str] = []
    total = _counts(report["totals"])
    if not report.get("meta", {}).get("branch_coverage", False):
        misses.append("the report was measured without branch coverage")
    if total.line_percent < minimums.lines:
        misses.append(
            f"lines {_short(total.line_percent)} of all code, below the "
            f"minimum of {minimums.lines:g}%"
        )
    if total.branch_percent < minimums.branches:
        misses.append(
            f"branches {_short(total.branch_percent)} of all code, below the "
            f"minimum of {minimums.branches:g}%"
        )
    files = {
        path.replace("\\", "/"): _counts(data["summary"])
        for path, data in report["files"].items()
    }
    for tier in minimums.tiers:
        for module in tier.modules:
            counts = files.get(module)
            if counts is None:
                misses.append(f"{module} ({tier.name}) is not in the report")
                continue
            if counts.line_percent < tier.lines:
                misses.append(
                    f"{module} ({tier.name}): lines {_short(counts.line_percent)}, "
                    f"below {tier.lines:g}%"
                )
            if counts.branch_percent < tier.branches:
                misses.append(
                    f"{module} ({tier.name}): branches "
                    f"{_short(counts.branch_percent)}, below {tier.branches:g}%"
                )
    return misses


_MAX_ARGUMENTS = 2


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) > _MAX_ARGUMENTS:
        print("Usage: check_coverage.py [REPORT] [PYPROJECT]", file=sys.stderr)
        return 2
    report_path = Path(args[0] if args else "coverage.json")
    pyproject_path = Path(args[1] if len(args) > 1 else "pyproject.toml")
    try:
        report = json.loads(report_path.read_text(encoding="utf-8"))
        minimums = load_minimums(tomllib.loads(pyproject_path.read_text("utf-8")))
        misses = check(report, minimums)
        total = _counts(report["totals"])
    except (OSError, ValueError, KeyError, TypeError) as err:
        print(f"Cannot read the coverage minimums or report: {err!r}", file=sys.stderr)
        return 2
    print(
        f"Coverage: lines {_short(total.line_percent)} (minimum "
        f"{minimums.lines:g}%), branches {_short(total.branch_percent)} (minimum "
        f"{minimums.branches:g}%); "
        + ", ".join(
            f"{len(tier.modules)} {tier.name} modules at {tier.lines:g}/"
            f"{tier.branches:g}%"
            for tier in minimums.tiers
        )
    )
    for miss in misses:
        print(f"Coverage too low: {miss}", file=sys.stderr)
    return 1 if misses else 0


if __name__ == "__main__":
    sys.exit(main())
