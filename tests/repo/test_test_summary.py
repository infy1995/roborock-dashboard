import runpy
import sys
from pathlib import Path

import pytest
import test_summary

SCRIPT = Path(__file__).parents[2] / "scripts" / "test_summary.py"

PYTEST_XML = """<?xml version="1.0" encoding="utf-8"?>
<testsuites name="pytest tests">
  <testsuite name="pytest" errors="0" failures="1" skipped="1" tests="4" time="2.5">
    <testcase classname="tests.a" name="test_ok" file="tests/a.py" time="0.1"/>
    <testcase classname="tests.a" name="test_bad" file="tests/a.py" time="0.1">
      <failure message="boom">trace</failure>
    </testcase>
    <testcase classname="tests.b" name="test_skip" file="tests/b.py" time="0.0">
      <skipped message="why"/>
    </testcase>
    <testcase classname="tests.b" name="test_err" file="tests/b.py" time="0.0">
      <error message="setup">trace</error>
    </testcase>
  </testsuite>
</testsuites>
"""

PLAYWRIGHT_XML = """<?xml version="1.0" encoding="UTF-8"?>
<testsuites id="" name="" tests="3" failures="1" skipped="1" errors="0" time="7.5">
  <testsuite name="one.spec.ts" tests="2" failures="1" skipped="0" time="3">
    <testcase name="[desktop] shows it" classname="one.spec.ts" time="1"/>
    <testcase name="[phone] shows it" classname="one.spec.ts" time="2">
      <failure message="x">trace</failure>
    </testcase>
  </testsuite>
  <testsuite name="two.spec.ts" tests="1" failures="0" skipped="1" time="4">
    <testcase name="[desktop] later" classname="two.spec.ts" time="0">
      <skipped/>
    </testcase>
  </testsuite>
</testsuites>
"""


def _write(tmp_path, name, text):
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")
    return str(path)


def test_a_pytest_report_is_counted(tmp_path):
    out = test_summary.summarize(
        "Python summary", [_write(tmp_path, "p.xml", PYTEST_XML)]
    )
    assert out.startswith("## Python summary\n")
    assert "- **Test Files:** ❌ 2 failed · 2 total\n" in out
    assert (
        "- **Test Results:** ❌ 2 failed · ⏭️ 1 skipped · ✅ 1 passes · 4 total\n" in out
    )
    assert "- **Duration:** 2.5 s\n" in out


def test_the_failed_tests_are_listed_in_a_collapsible_block(tmp_path):
    out = test_summary.summarize(
        "Python summary", [_write(tmp_path, "p.xml", PYTEST_XML)]
    )
    assert "<details>" in out
    assert "❌ Failed tests (2)" in out
    assert "- `tests.a test_bad`" in out
    assert "- `tests.b test_err`" in out
    assert "test_ok" not in out


def test_a_playwright_report_uses_the_wall_time_and_the_suite_names(tmp_path):
    out = test_summary.summarize(
        "E2E summary", [_write(tmp_path, "e.xml", PLAYWRIGHT_XML)]
    )
    assert "- **Test Files:** ❌ 1 failed · ✅ 1 passes · 2 total\n" in out
    assert (
        "- **Test Results:** ❌ 1 failed · ⏭️ 1 skipped · ✅ 1 passes · 3 total\n" in out
    )
    assert "- **Duration:** 7.5 s\n" in out


def test_reports_are_summed(tmp_path):
    paths = [
        _write(tmp_path, "p.xml", PYTEST_XML),
        _write(tmp_path, "e.xml", PLAYWRIGHT_XML),
    ]
    out = test_summary.summarize("All", paths)
    assert "❌ 3 failed · ⏭️ 2 skipped · ✅ 2 passes · 7 total\n" in out


def test_no_files_line_without_file_information(tmp_path):
    xml = (
        '<testsuites><testsuite name="pytest" tests="1">'
        '<testcase classname="a" name="t"/></testsuite></testsuites>'
    )
    out = test_summary.summarize("Python summary", [_write(tmp_path, "p.xml", xml)])
    assert "Test Files" not in out
    assert "- **Test Results:** ✅ 1 passes · 1 total\n" in out
    assert "<details>" not in out


def test_a_lone_testsuite_root_is_read(tmp_path):
    xml = (
        '<testsuite name="pytest" time="1"><testcase name="t" file="f.py"/></testsuite>'
    )
    out = test_summary.summarize("T", [_write(tmp_path, "p.xml", xml)])
    assert "- **Test Files:** ✅ 1 passes · 1 total\n" in out
    assert "- **Test Results:** ✅ 1 passes · 1 total\n" in out


def test_only_the_first_failed_tests_are_listed(tmp_path):
    cases = "".join(
        f'<testcase name="t{i}"><failure/></testcase>'
        for i in range(test_summary.MAX_FAILED + 5)
    )
    xml = f'<testsuites><testsuite name="s">{cases}</testsuite></testsuites>'
    out = test_summary.summarize("T", [_write(tmp_path, "p.xml", xml)])
    assert f"- `t{test_summary.MAX_FAILED - 1}`" in out
    assert f"- `t{test_summary.MAX_FAILED}`" not in out
    assert "- and 5 more" in out


def test_a_missing_file_is_a_note(tmp_path):
    out = test_summary.summarize("Python summary", [str(tmp_path / "none.xml")])
    assert "No readable test report at `none.xml`." in out
    assert "Test Results" not in out


def test_a_malformed_file_is_a_note_and_the_others_are_still_counted(tmp_path):
    bad = _write(tmp_path, "bad.xml", "<testsuites><testsuite")
    good = _write(tmp_path, "p.xml", PYTEST_XML)
    out = test_summary.summarize("Python summary", [bad, good])
    assert "No readable test report at `bad.xml`." in out
    assert "· 4 total\n" in out


def test_the_script_prints_and_exits_zero_on_a_missing_file(
    tmp_path, monkeypatch, capsys
):
    monkeypatch.setattr(
        sys, "argv", ["test_summary.py", "T", str(tmp_path / "none.xml")]
    )
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(SCRIPT), run_name="__main__")
    assert exit_info.value.code == 0
    assert "No readable test report" in capsys.readouterr().out


def test_wrong_arguments_exit_two(capsys):
    assert test_summary.main(["only a title"]) == 2
    assert "Usage" in capsys.readouterr().err
