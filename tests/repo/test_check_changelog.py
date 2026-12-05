import runpy
import sys
from pathlib import Path

import check_changelog
import pytest

SCRIPT = Path(__file__).parents[2] / "scripts" / "check_changelog.py"
CHANGELOG = ["README.md", "CHANGELOG.md"]


@pytest.mark.parametrize(
    "title",
    [
        "feat: add x",
        "fix: repair y",
        "feat(card): x",
        "fix!: y",
        "docs: x",
        "test: x",
        "ci: x",
        "chore: x",
        "refactor: x",
        "build: x",
        "style: x",
        "perf: x",
        "not a conventional title",
        "",
        "chore(release-notes): x",
    ],
)
def test_every_title_needs_the_changelog(title):
    message = check_changelog.check(title, [], ["README.md"])
    assert message is not None
    assert "`## [Unreleased]`" in message
    assert "CHANGELOG.md" in message
    assert "`no-changelog`" in message
    for text in (message, check_changelog.ANNOTATION):
        # The changelog is for users: no entry for what they do not notice.
        assert "users notice or need to know" in text
        assert "Every pull request needs an entry" not in text
        assert "refactors" not in text


@pytest.mark.parametrize(
    "title", ["feat: x", "docs: x", "ci: x", "chore: x", "refactor(core): x"]
)
def test_a_changed_changelog_passes_any_title(title):
    assert check_changelog.check(title, [], CHANGELOG) is None


@pytest.mark.parametrize(
    "title",
    [
        "chore(release): 0.3.1",
        "  chore(release): 0.3.1  ",
        "chore(release)!: 0.3.1",
    ],
)
def test_release_titles_get_no_title_based_exemption(title):
    assert check_changelog.check(title, [], ["manifest.json"]) is not None


def test_the_release_bump_passes_because_it_changes_the_changelog():
    files = ["manifest.json", "CHANGELOG.md"]
    assert check_changelog.check("chore(release): 0.3.1", [], files) is None


def test_the_no_changelog_label_exempts():
    assert check_changelog.check("fix: x", ["bug", "no-changelog"], []) is None


def test_other_labels_do_not_exempt():
    assert check_changelog.check("fix: x", ["bug"], []) is not None


@pytest.mark.parametrize("author", ["dependabot[bot]", "renovate[bot]", "x[bot]"])
def test_bot_authors_are_exempt(author):
    assert check_changelog.check("chore: bump", [], ["a.txt"], author) is None


@pytest.mark.parametrize("author", ["infy1995", "bot", "bot[bot]x", "[bot]x", ""])
def test_other_authors_are_not_exempt(author):
    assert check_changelog.check("chore: x", [], ["a.txt"], author) is not None


def test_a_nested_changelog_does_not_count():
    files = ["docs/CHANGELOG.md", "card/CHANGELOG.md", "CHANGELOG.md.bak"]
    assert check_changelog.check("fix: x", [], files) is not None


def test_the_message_names_the_title():
    assert "'docs: x'" in check_changelog.check("  docs: x ", [], [])


def _inputs(tmp_path, labels, files, author="someone"):
    paths = []
    for name, lines in (("labels", labels), ("files", files), ("author", [author])):
        path = tmp_path / f"{name}.txt"
        path.write_text("\n".join(lines) + "\n\n", encoding="utf-8")
        paths.append(str(path))
    return paths


def test_main_passes_with_the_changelog(tmp_path, monkeypatch):
    monkeypatch.setenv("PR_TITLE", "docs: x")
    assert check_changelog.main(_inputs(tmp_path, [], CHANGELOG)) == 0


def test_main_fails_without_the_changelog(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("PR_TITLE", "docs: x")
    assert check_changelog.main(_inputs(tmp_path, ["bug"], ["README.md"])) == 1
    assert "no-changelog" in capsys.readouterr().err


def test_main_passes_with_the_label(tmp_path, monkeypatch):
    monkeypatch.setenv("PR_TITLE", "fix: x")
    assert check_changelog.main(_inputs(tmp_path, [" no-changelog "], ["a"])) == 0


def test_main_passes_for_a_bot(tmp_path, monkeypatch):
    monkeypatch.setenv("PR_TITLE", "chore: bump")
    args = _inputs(tmp_path, [], ["a"], "dependabot[bot]")
    assert check_changelog.main(args) == 0


def test_main_without_a_title_needs_the_changelog(tmp_path, monkeypatch):
    monkeypatch.delenv("PR_TITLE", raising=False)
    assert check_changelog.main(_inputs(tmp_path, [], ["a"])) == 1


def test_main_with_an_empty_author_file(tmp_path, monkeypatch):
    monkeypatch.setenv("PR_TITLE", "docs: x")
    args = _inputs(tmp_path, [], ["a"])
    Path(args[2]).write_text("", encoding="utf-8")
    assert check_changelog.main(args) == 1


def test_main_rejects_wrong_arguments(capsys):
    assert check_changelog.main(["only-one"]) == 2
    assert "Usage" in capsys.readouterr().err


def test_main_reads_sys_argv_by_default(tmp_path, monkeypatch):
    monkeypatch.setenv("PR_TITLE", "docs: x")
    monkeypatch.setattr(
        sys, "argv", ["check_changelog.py", *_inputs(tmp_path, [], CHANGELOG)]
    )
    assert check_changelog.main() == 0


def test_script_entry_point(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("PR_TITLE", "ci: x")
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), *_inputs(tmp_path, [], ["a.py"])])
    with pytest.raises(SystemExit) as exit_info:
        runpy.run_path(str(SCRIPT), run_name="__main__")
    assert exit_info.value.code == 1
    assert "CHANGELOG.md" in capsys.readouterr().err


@pytest.mark.parametrize(
    "label", ["No-Changelog", "NO-CHANGELOG", "  no-changelog  ", "\tNo-changelog\n"]
)
def test_the_label_match_ignores_case_and_surrounding_whitespace(label):
    assert check_changelog.check("fix: x", [label], []) is None


@pytest.mark.parametrize("label", ["no changelog", "no-changelogs", "changelog"])
def test_similar_labels_do_not_exempt(label):
    assert check_changelog.check("fix: x", [label], []) is not None


def test_the_failure_is_also_an_error_annotation_without_the_title(
    tmp_path, monkeypatch, capsys
):
    title = "fix: %0A::error::injected\n::warning::x"
    monkeypatch.setenv("PR_TITLE", title)
    assert check_changelog.main(_inputs(tmp_path, [], ["a"])) == 1
    err = capsys.readouterr().err
    annotation = [line for line in err.splitlines() if line.startswith("::")]
    assert annotation == [f"::error title=Changelog::{check_changelog.ANNOTATION}"]
    assert "injected" not in annotation[0]
    assert "\n::warning" not in err
