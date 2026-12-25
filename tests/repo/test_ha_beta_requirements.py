"""The tests on a Home Assistant beta get the pins that belong to that beta."""

from __future__ import annotations

import io
import json
import runpy
import sys
from pathlib import Path
from typing import Any

import ha_beta_requirements
import install_requirements
import pytest

ROOT = Path(__file__).parents[2]
SCRIPT = ROOT / "scripts" / "ha_beta_requirements.py"
WORKFLOW = (ROOT / ".github" / "workflows" / "ha-beta.yml").read_text(encoding="utf-8")
CONSTRAINT = (
    "--constraint https://raw.githubusercontent.com/home-assistant/core/{}"
    "/homeassistant/package_constraints.txt\n"
)
PINS = (
    "# pytest-homeassistant==1 in a comment\n"
    + CONSTRAINT
    + "pytest-homeassistant=={}\nruff==0.1.0\npython-roborock=={}\n"
)


def index(*releases: str, yanked: tuple[str, ...] = ()) -> dict[str, Any]:
    return {"releases": {r: [{"yanked": r in yanked}] for r in releases}}


class Setup:
    """The pins at 2026.12.3, a PyPI and a core that require library 9.9.9."""

    def __init__(self, folder: Path) -> None:
        self.output = folder / "beta.txt"
        self.told = folder / "github-output"
        self.index = index("2026.12.3")
        self.asked: list[tuple[str, str]] = []

    def run(self, *args: str) -> int:
        return ha_beta_requirements.main([str(self.output), *args])


@pytest.fixture
def setup(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Setup:
    result = Setup(tmp_path)
    pins = tmp_path / "requirements_test.txt"
    pins.write_text(PINS.format("2026.12.3", "2026.12.3", "7.26.1"), encoding="utf-8")

    def fetch(release: str, path: str) -> bytes:
        result.asked.append((release, path))
        return b'{"requirements": ["other==1", "python-roborock==9.9.9"]}'

    monkeypatch.setattr(ha_beta_requirements, "REQUIREMENTS", pins)
    monkeypatch.setattr(ha_beta_requirements, "read_index", lambda: result.index)
    monkeypatch.setattr(install_requirements, "fetch", fetch)
    monkeypatch.setenv("GITHUB_OUTPUT", str(result.told))
    return result


@pytest.mark.parametrize(
    ("releases", "chosen"),
    [
        (("2026.12.3", "2027.1.0b0"), "2027.1.0b0"),
        (("2027.1.0b10", "2027.1.0b9", "2026.12.3"), "2027.1.0b10"),
        (("2027.1.0b3", "2027.1.0"), "2027.1.0"),
        (("2026.12.10", "2026.12.4"), "2026.12.10"),
    ],
)
def test_the_newest_release_sets_all_three_pins(
    setup: Setup, releases: tuple[str, ...], chosen: str
) -> None:
    setup.index = index(*releases)
    assert setup.run() == 0
    assert setup.output.read_text() == PINS.format(chosen, chosen, "9.9.9")
    assert setup.told.read_text() == f"release={chosen}\n"
    assert setup.asked == [(chosen, ha_beta_requirements.MANIFEST)]


@pytest.mark.parametrize(
    "releases", [("2026.12.3",), ("2026.12.3", "2026.12.0b7"), ("2026.12.2",)]
)
def test_nothing_newer_than_the_pin_is_nothing_to_test(
    setup: Setup, capsys: pytest.CaptureFixture[str], releases: tuple[str, ...]
) -> None:
    setup.index = index(*releases)
    assert setup.run() == 0
    assert not setup.output.exists()
    assert setup.told.read_text() == "release=\n"
    assert "Nothing newer" in capsys.readouterr().out


def test_a_yanked_or_unreadable_release_is_left_out(setup: Setup) -> None:
    setup.index = index(
        "2027.1.0b0", "2027.1.0b1", "2028.1.dev0", yanked=("2027.1.0b1",)
    )
    setup.index["releases"]["2027.1.0b2"] = []  # deleted files
    assert setup.run() == 0
    assert setup.told.read_text() == "release=2027.1.0b0\n"


def test_the_last_beta_is_taken_also_when_the_pin_is_newer(setup: Setup) -> None:
    setup.index = index("2026.12.3", "2026.12.0b6", "2026.12.0b7")
    assert setup.run("--last-beta") == 0
    assert "pytest-homeassistant==2026.12.0b7\n" in setup.output.read_text()


def test_a_named_release_is_taken_without_asking_pypi(
    setup: Setup, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(ha_beta_requirements, "read_index", None)
    monkeypatch.delenv("GITHUB_OUTPUT")
    assert setup.run("--release", "2026.12.0") == 0
    assert "pytest-homeassistant==2026.12.0\n" in setup.output.read_text()


@pytest.mark.parametrize(
    "case",
    [
        (("--release", "dev; x"), None, (), "dev; x is no Home Assistant release"),
        (("--last-beta",), None, ("2026.12.3",), "PyPI lists no release"),
        ((), "ruff==1\n", (), "does not pin pytest-homeassistant"),
        (
            ("--release", "2027.1.0b0"),
            "pytest-homeassistant==2026.12.3\n",
            (),
            "has 0 of",
        ),
        (
            ("--release", "2027.1.0b0"),
            PINS.format("2026.12.3", "2026.12.3", "7.26.1") + "python-roborock==1\n",
            (),
            "has 2 of",
        ),
    ],
)
def test_what_cannot_be_written_is_an_error(
    setup: Setup,
    capsys: pytest.CaptureFixture[str],
    case: tuple[tuple[str, ...], str | None, tuple[str, ...], str],
) -> None:
    args, pins, listed, reason = case
    setup.index = index(*listed)
    if pins is not None:
        ha_beta_requirements.REQUIREMENTS.write_text(pins, encoding="utf-8")
    assert setup.run(*args) == 1
    error = capsys.readouterr().err
    assert "::error title=Home Assistant beta::" in error
    assert reason in error
    assert not setup.output.exists()


def test_a_manifest_without_the_library_is_an_error() -> None:
    with pytest.raises(ha_beta_requirements.BetaError, match="names no"):
        ha_beta_requirements.library_version(b'{"requirements": ["other==1"]}')


def test_pypi_is_asked_again(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    answers: list[Any] = [
        OSError("reset"),
        io.BytesIO(json.dumps(index("1.1.1")).encode()),
    ]
    waits: list[float] = []

    def urlopen(url: str, timeout: float) -> Any:
        answer = answers.pop(0) if answers else OSError("down")
        if isinstance(answer, OSError):
            raise answer
        return answer

    monkeypatch.setattr(ha_beta_requirements.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(ha_beta_requirements.time, "sleep", waits.append)
    assert ha_beta_requirements.read_index() == index("1.1.1")
    assert len(waits) == 1
    assert "reset" in capsys.readouterr().err

    with pytest.raises(ha_beta_requirements.BetaError, match="down"):
        ha_beta_requirements.read_index()
    assert len(waits) == 1 + len(install_requirements.WAITS)


def test_the_real_requirements_have_the_three_pins() -> None:
    text = (ROOT / "requirements_test.txt").read_text(encoding="utf-8")
    for pattern in (
        ha_beta_requirements.PLUGIN,
        ha_beta_requirements.CONSTRAINTS,
        ha_beta_requirements.LIBRARY,
    ):
        assert "9.9.9" in ha_beta_requirements.pin(text, pattern, "9.9.9")


def test_script_entry_point(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "x.txt", "--release", "none"])
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(SCRIPT), run_name="__main__")
    assert exit_info.value.code == 1
    assert "none is no Home Assistant release" in capsys.readouterr().err


def test_the_workflow_tests_develop_and_keeps_out_of_the_pip_cache() -> None:
    """The release restores the pip cache of main, where the schedule runs."""
    assert "github.event_name != 'pull_request' && 'develop'" in WORKFLOW
    assert "  cache" not in WORKFLOW
    assert "persist-credentials: false" in WORKFLOW
    assert "\npermissions:\n  contents: read\n\n" in WORKFLOW


def test_the_workflow_tests_the_release_it_found() -> None:
    """Without the file it would test the pinned release and always pass."""
    assert (
        "python scripts/ha_beta_requirements.py requirements_beta.txt \\\n"
        '            ${LAST_BETA:---release "$RELEASE"} |'
    ) in WORKFLOW
    assert (
        "run: python scripts/install_requirements.py requirements_beta.txt\n"
    ) in WORKFLOW
    assert "github.event_name == 'pull_request' && '--last-beta'" in WORKFLOW


def test_the_workflow_runs_on_a_schedule_and_on_its_own_changes() -> None:
    assert '    - cron: "17 5 * * 2,4"\n' in WORKFLOW
    for path in ("ha_beta_requirements", "install_requirements"):
        assert f"      - scripts/{path}.py\n" in WORKFLOW


def test_the_workflow_does_nothing_without_a_release() -> None:
    after = WORKFLOW.split("        id: find\n", 1)[1].split("\n      - name: ")[1:]
    assert len(after) == 3
    for step in after:
        assert "steps.find.outputs.release != ''" in step
