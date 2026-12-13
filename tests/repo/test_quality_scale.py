"""The record of the integration against Home Assistant's quality scale.

hassfest checks `quality_scale.yaml` only for core integrations, so this test
does it here: the rules are those of the scale of the installed Home Assistant
(core's roborock integration lists all of them), and each has a valid status.
A Home Assistant pin bump that changes the scale fails here until the record
names the new rules.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import homeassistant.components.roborock as core_roborock
import pytest
import yaml

ROOT = Path(__file__).parents[2]
RECORD = ROOT / "custom_components" / "roborock_dashboard" / "quality_scale.yaml"
MANIFEST = RECORD.with_name("manifest.json")
CORE_RECORD = Path(core_roborock.__file__).parent / "quality_scale.yaml"
STATUSES = {"done", "todo", "exempt"}
# A pull request number, such as "#123", "PR 123" or "pull request 123".
PULL_REQUEST = re.compile(r"#\d|\bPR ?\d|pull request \d", re.IGNORECASE)


class _UniqueKeyLoader(yaml.SafeLoader):
    """A safe loader that refuses a key repeated in one mapping."""

    def construct_mapping(
        self, node: yaml.MappingNode, deep: bool = False
    ) -> dict[Any, Any]:
        seen: set[Any] = set()
        for key_node, _ in node.value:
            key = self.construct_object(key_node, deep=True)
            if key in seen:
                raise ValueError(f"repeated key {key!r}")
            seen.add(key)
        return super().construct_mapping(node, deep)


def _load(text: str) -> Any:
    return yaml.load(text, Loader=_UniqueKeyLoader)


def _rules(path: Path) -> dict[str, Any]:
    data = _load(path.read_text(encoding="utf-8"))
    assert isinstance(data, dict), path
    assert set(data) == {"rules"}, path
    rules = data["rules"]
    assert isinstance(rules, dict), path
    return rules


def _status_and_comment(value: Any) -> tuple[Any, Any]:
    if isinstance(value, str):
        return value, None
    assert isinstance(value, dict), value
    assert "status" in value, value
    assert set(value) <= {"status", "comment"}, value
    return value["status"], value.get("comment")


def test_record_names_every_rule_of_the_scale() -> None:
    ours = set(_rules(RECORD))
    scale = set(_rules(CORE_RECORD))
    assert ours == scale, (
        f"missing: {sorted(scale - ours)}, not in the scale: {sorted(ours - scale)}"
    )


def test_every_rule_has_a_valid_status() -> None:
    for rule, value in _rules(RECORD).items():
        status, comment = _status_and_comment(value)
        assert status in STATUSES, rule
        assert comment is None or isinstance(comment, str), rule


def test_exempt_and_todo_rules_say_why() -> None:
    for rule, value in _rules(RECORD).items():
        status, comment = _status_and_comment(value)
        if status in {"exempt", "todo"}:
            assert isinstance(comment, str), rule
            assert comment.strip(), rule


def test_comments_name_no_pull_request() -> None:
    for rule, value in _rules(RECORD).items():
        _, comment = _status_and_comment(value)
        assert not PULL_REQUEST.search(comment or ""), rule


def test_a_repeated_rule_key_is_refused() -> None:
    with pytest.raises(ValueError, match="repeated key"):
        _load("rules:\n  brands: done\n  brands: done\n")


def test_the_manifest_claims_no_tier() -> None:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    assert "quality_scale" not in manifest
