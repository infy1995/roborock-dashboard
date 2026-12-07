import runpy
import sys
from pathlib import Path

import check_e2e
import pytest

SCRIPT = Path(__file__).parents[2] / "scripts" / "check_e2e.py"
CARD = ["README.md", "card/src/ui/timeline.tsx"]


@pytest.mark.parametrize(
    "path",
    [
        "card/src/ui/timeline.tsx",
        "card/src/main.tsx",
        "card/src/styles/card.ts",
        "card/src/i18n/pl.json",
        "card/src/testing.ts",
        "card/src/data/test.ts",
    ],
)
def test_a_changed_card_needs_a_browser_test(path):
    message = check_e2e.check([], ["README.md", path])
    assert message is not None
    for text in (message, check_e2e.ANNOTATION):
        assert "spec in `card/e2e/`" in text or "spec in card/e2e/" in text
        assert "no-e2e" in text
        assert "nothing to see" in text


def test_a_changed_browser_test_passes():
    assert check_e2e.check([], [*CARD, "card/e2e/states.spec.ts"]) is None


@pytest.mark.parametrize(
    "path",
    ["e2e/states.spec.ts", "card/e2e-screenshots/a.png", "card/playwright.config.ts"],
)
def test_only_files_of_the_browser_tests_count(path):
    assert check_e2e.check([], [*CARD, path]) is not None


@pytest.mark.parametrize(
    "files",
    [
        ["card/src/ui/timeline.test.tsx", "card/src/main.test.ts"],
        ["card/src/testing/fake-hass.ts"],
        ["card/demo/main.ts", "card/package-lock.json", "card/vite.config.ts"],
        ["custom_components/roborock_dashboard/card.py", "docs/card.md"],
        [],
    ],
)
def test_nothing_to_see_passes(files):
    assert check_e2e.check([], files) is None


@pytest.mark.parametrize("label", ["no-e2e", "No-E2E", "  no-e2e  ", "\tNO-e2e\n"])
def test_the_no_e2e_label_exempts(label):
    assert check_e2e.check(["bug", label], CARD) is None


@pytest.mark.parametrize("label", ["no e2e", "no-e2e-tests", "no-changelog"])
def test_other_labels_do_not_exempt(label):
    assert check_e2e.check([label], CARD) is not None


def test_dependabot_is_exempt():
    assert check_e2e.check([], CARD, "dependabot[bot]") is None


@pytest.mark.parametrize("author", ["infy1995", "dependabot", "renovate[bot]", ""])
def test_other_authors_are_not_exempt(author):
    assert check_e2e.check([], CARD, author) is not None


def _inputs(tmp_path, labels, files, author="someone"):
    paths = []
    for name, lines in (("labels", labels), ("files", files), ("author", [author])):
        path = tmp_path / f"{name}.txt"
        path.write_text("\n".join(lines) + "\n\n", encoding="utf-8")
        paths.append(str(path))
    return paths


def test_main_passes_with_a_browser_test(tmp_path):
    files = [*CARD, "card/e2e/states.spec.ts"]
    assert check_e2e.main(_inputs(tmp_path, [], files)) == 0


def test_main_fails_without_one_and_annotates(tmp_path, capsys):
    assert check_e2e.main(_inputs(tmp_path, ["bug"], CARD)) == 1
    err = capsys.readouterr().err
    assert "`no-e2e`" in err
    annotation = [line for line in err.splitlines() if line.startswith("::")]
    assert annotation == [f"::error title=Browser tests::{check_e2e.ANNOTATION}"]


def test_main_passes_with_the_label(tmp_path):
    assert check_e2e.main(_inputs(tmp_path, [" no-e2e "], CARD)) == 0


def test_main_passes_for_dependabot(tmp_path):
    assert check_e2e.main(_inputs(tmp_path, [], CARD, "dependabot[bot]")) == 0


def test_main_with_an_empty_author_file(tmp_path):
    args = _inputs(tmp_path, [], CARD)
    Path(args[2]).write_text("", encoding="utf-8")
    assert check_e2e.main(args) == 1


def test_main_rejects_wrong_arguments(capsys):
    assert check_e2e.main(["only-one"]) == 2
    assert "Usage" in capsys.readouterr().err


def test_main_reads_sys_argv_by_default(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "argv", ["check_e2e.py", *_inputs(tmp_path, [], [])])
    assert check_e2e.main() == 0


def test_script_entry_point(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), *_inputs(tmp_path, [], CARD)])
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(SCRIPT), run_name="__main__")
    assert exit_info.value.code == 1
    assert "card/e2e/" in capsys.readouterr().err
