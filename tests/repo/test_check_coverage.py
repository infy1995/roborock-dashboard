"""The coverage check reads the minimums of pyproject.toml and fails below them."""

from __future__ import annotations

import json
import runpy
import tomllib
from pathlib import Path
from typing import Any

import check_coverage
import pytest

ROOT = Path(__file__).parents[2]
PYPROJECT = """
[tool.roborock_dashboard.coverage]
lines = 85
branches = 80

[tool.roborock_dashboard.coverage.tiers.critical]
lines = 95
branches = 90
modules = ["a.py", "parsing/b.py"]
"""


def _summary(lines: int, covered: int, branches: int, taken: int) -> dict[str, int]:
    return {
        "num_statements": lines,
        "covered_lines": covered,
        "num_branches": branches,
        "covered_branches": taken,
    }


def _report(**files: dict[str, int]) -> dict[str, Any]:
    """A report of these files, keyed `a` for a.py; totals are their sums."""
    named = {
        name.replace("__", "/") + ".py": {"summary": summary}
        for name, summary in files.items()
    }
    totals = {
        key: sum(file["summary"][key] for file in named.values())
        for key in ("num_statements", "covered_lines", "num_branches")
    }
    totals["covered_branches"] = sum(
        file["summary"]["covered_branches"] for file in named.values()
    )
    return {"meta": {"branch_coverage": True}, "files": named, "totals": totals}


def _minimums(text: str = PYPROJECT) -> check_coverage.Minimums:
    return check_coverage.load_minimums(tomllib.loads(text))


def test_a_report_at_the_minimums_passes() -> None:
    report = _report(
        a=_summary(100, 95, 10, 9),
        parsing__b=_summary(20, 20, 0, 0),
        other=_summary(80, 55, 30, 23),
    )
    assert check_coverage.check(report, _minimums()) == []


def test_lines_and_branches_are_checked_apart() -> None:
    """Full branches do not make up for missing lines, nor the other way round."""
    lines_low = _report(a=_summary(100, 95, 10, 10), other=_summary(100, 69, 90, 90))
    lines_low["files"]["parsing/b.py"] = {"summary": _summary(1, 1, 0, 0)}
    assert check_coverage.check(lines_low, _minimums()) == [
        "lines 82.0% of all code, below the minimum of 85%"
    ]
    branches_low = _report(
        a=_summary(10, 10, 10, 9),
        parsing__b=_summary(10, 10, 2, 2),
        other=_summary(80, 80, 88, 60),
    )
    assert check_coverage.check(branches_low, _minimums()) == [
        "branches 71.0% of all code, below the minimum of 80%"
    ]


def test_each_file_of_a_tier_is_checked_on_its_own() -> None:
    """A well-covered rest of the code does not hide a critical file."""
    report = _report(
        a=_summary(100, 94, 10, 8),
        parsing__b=_summary(10, 10, 4, 4),
        other=_summary(10_000, 10_000, 1000, 1000),
    )
    assert check_coverage.check(report, _minimums()) == [
        "a.py (critical): lines 94.0%, below 95%",
        "a.py (critical): branches 80.0%, below 90%",
    ]


def test_a_file_without_statements_counts_as_covered() -> None:
    """An empty `__init__.py` in a tier passes, in lines and in branches."""
    report = _report(a=_summary(0, 0, 0, 0), parsing__b=_summary(1, 1, 0, 0))
    assert check_coverage.check(report, _minimums()) == []


@pytest.mark.parametrize("meta", [{"branch_coverage": False}, {}, None])
def test_a_report_without_branch_coverage_fails(meta: dict[str, bool] | None) -> None:
    """Without branch data every file would pass its branch minimum unseen."""
    report = _report(a=_summary(1, 1, 0, 0), parsing__b=_summary(1, 1, 0, 0))
    if meta is None:
        del report["meta"]
    else:
        report["meta"] = meta
    assert check_coverage.check(report, _minimums()) == [
        "the report was measured without branch coverage"
    ]


def test_a_module_missing_from_the_report_fails() -> None:
    report = _report(a=_summary(1, 1, 0, 0))
    assert check_coverage.check(report, _minimums()) == [
        "parsing/b.py (critical) is not in the report"
    ]


def test_a_percentage_just_below_is_not_rounded_up() -> None:
    """99.99% is shown as 99.9%, never as a passing 100.0%."""
    strict = PYPROJECT.replace("lines = 95", "lines = 100")
    report = _report(a=_summary(10_000, 9_999, 0, 0), parsing__b=_summary(1, 1, 0, 0))
    assert check_coverage.check(report, _minimums(strict)) == [
        "a.py (critical): lines 99.9%, below 100%"
    ]


def test_windows_paths_in_the_report_are_found() -> None:
    report = _report(a=_summary(1, 1, 0, 0), parsing__b=_summary(1, 1, 0, 0))
    report["files"] = {
        path.replace("/", "\\"): data for path, data in report["files"].items()
    }
    assert check_coverage.check(report, _minimums()) == []


def _write(tmp_path: Path, report: dict[str, Any]) -> tuple[str, str]:
    (tmp_path / "coverage.json").write_text(json.dumps(report), encoding="utf-8")
    (tmp_path / "pyproject.toml").write_text(PYPROJECT, encoding="utf-8")
    return str(tmp_path / "coverage.json"), str(tmp_path / "pyproject.toml")


def test_main_prints_the_numbers_and_passes(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    files = _write(
        tmp_path, _report(a=_summary(1, 1, 0, 0), parsing__b=_summary(1, 1, 2, 2))
    )
    assert check_coverage.main(list(files)) == 0
    out, err = capsys.readouterr()
    assert out == (
        "Coverage: lines 100.0% (minimum 85%), branches 100.0% (minimum 80%); "
        "2 critical modules at 95/90%\n"
    )
    assert err == ""


def test_main_fails_with_a_line_per_miss(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    files = _write(tmp_path, _report(a=_summary(10, 1, 0, 0)))
    assert check_coverage.main(list(files)) == 1
    assert capsys.readouterr().err.splitlines() == [
        "Coverage too low: lines 10.0% of all code, below the minimum of 85%",
        "Coverage too low: a.py (critical): lines 10.0%, below 95%",
        "Coverage too low: parsing/b.py (critical) is not in the report",
    ]


def test_main_reads_the_files_of_the_current_directory(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _write(tmp_path, _report(a=_summary(1, 1, 0, 0), parsing__b=_summary(1, 1, 0, 0)))
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr("sys.argv", ["check_coverage.py"])
    assert check_coverage.main() == 0


def test_script_entry_point(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """As CI runs it: the exit code of a miss reaches the shell."""
    files = _write(tmp_path, _report(a=_summary(10, 1, 0, 0)))
    script = ROOT / "scripts" / "check_coverage.py"
    monkeypatch.setattr("sys.argv", [str(script), *files])
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(script), run_name="__main__")
    assert exit_info.value.code == 1
    assert "Coverage too low" in capsys.readouterr().err


@pytest.mark.parametrize(
    ("args", "message"),
    [
        (["a", "b", "c"], "Usage: check_coverage.py [REPORT] [PYPROJECT]"),
        (["missing.json"], "Cannot read the coverage minimums or report"),
    ],
)
def test_main_refuses_wrong_arguments(
    args: list[str], message: str, capsys: pytest.CaptureFixture[str]
) -> None:
    assert check_coverage.main(args) == 2
    assert message in capsys.readouterr().err


def test_a_report_without_totals_cannot_be_read(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    files = _write(tmp_path, {"files": {}})
    assert check_coverage.main(list(files)) == 2
    assert "KeyError" in capsys.readouterr().err


def test_a_minimum_that_is_not_a_number_cannot_be_read(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """Exit 2, not the 1 of a miss, and no traceback."""
    report, pyproject = _write(
        tmp_path, _report(a=_summary(1, 1, 0, 0), parsing__b=_summary(1, 1, 0, 0))
    )
    Path(pyproject).write_text(
        PYPROJECT.replace("lines = 85", "lines = [85]"), encoding="utf-8"
    )
    assert check_coverage.main([report, pyproject]) == 2
    assert "TypeError" in capsys.readouterr().err


def test_the_minimums_of_the_project() -> None:
    """The repository's own table: the agreed floors, and modules that exist.

    The floors are written here again on purpose: lowering one then changes this
    test too, so that it is never done in passing.
    """
    minimums = _minimums((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    assert (minimums.lines, minimums.branches) == (85, 80)
    tiers = {tier.name: tier for tier in minimums.tiers}
    assert (tiers["critical"].lines, tiers["critical"].branches) == (95, 95)
    assert (tiers["strict"].lines, tiers["strict"].branches) == (100, 100)
    listed = [module for tier in minimums.tiers for module in tier.modules]
    assert len(listed) == len(set(listed))
    for module in listed:
        assert (ROOT / module).is_file(), module


def test_the_coverage_report_has_no_combined_minimum() -> None:
    """A `fail_under` would check a number that mixes lines and branches."""
    config = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    assert "fail_under" not in config["tool"]["coverage"]["report"]
    assert config["tool"]["coverage"]["run"]["branch"] is True
