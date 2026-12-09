"""Keep the agent, architecture and card documents in step with the repository."""

from __future__ import annotations

import re
from pathlib import Path

from tests.repo.test_docs import LINK, _check_target

ROOT = Path(__file__).parents[2]
INTEGRATION = ROOT / "custom_components" / "roborock_dashboard"
# A name in backticks that ends like a file, such as `parsing/record.py`.
FILE_NAME = re.compile(r"`([\w./-]+\.(?:py|md|json|ya?ml|toml|txt|sh|tsx?|js))`")


def _read(name: str) -> str:
    return (ROOT / name).read_text(encoding="utf-8")


def _named_files() -> set[str]:
    return set(FILE_NAME.findall(_read("ARCHITECTURE.md")))


def test_architecture_names_every_module_of_the_integration() -> None:
    """Modules are named by their path inside the integration folder."""
    modules = {
        path.relative_to(INTEGRATION).as_posix() for path in INTEGRATION.rglob("*.py")
    }
    assert modules
    assert sorted(modules - _named_files()) == []


def test_every_file_architecture_names_exists() -> None:
    """A path is relative to the repository root or to the integration folder."""
    missing = [
        name
        for name in sorted(_named_files())
        if not (ROOT / name).is_file() and not (INTEGRATION / name).is_file()
    ]
    assert missing == []


def test_claude_file_only_points_to_the_agent_rules() -> None:
    lines = [line for line in _read("CLAUDE.md").splitlines() if line.strip()]
    assert "@AGENTS.md" in lines
    assert len(lines) <= 2


def test_contributing_links_the_agent_rules_and_the_architecture() -> None:
    links = set(LINK.findall(_read("CONTRIBUTING.md")))
    assert {"AGENTS.md", "ARCHITECTURE.md"} <= links


def test_relative_links_of_the_project_files_exist() -> None:
    for name in ("AGENTS.md", "ARCHITECTURE.md", "CONTRIBUTING.md", "FRONTEND.md"):
        source = ROOT / name
        for link in LINK.findall(_read(name)):
            if "://" in link:
                continue
            path, _, anchor = link.partition("#")
            _check_target(source, ROOT / path if path else source, anchor)
