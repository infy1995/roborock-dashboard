"""Keep the card's texts complete and in step with the names the integration sends."""

import json
import re
from collections.abc import Iterable
from enum import Enum
from pathlib import Path

import pytest
from roborock import RoborockCleanType, RoborockFinishReason, RoborockStartType
from roborock.data import RoborockDockErrorCode, RoborockErrorCode

from custom_components.roborock_dashboard.parsing import CleanTimelineEventType
from custom_components.roborock_dashboard.parsing.obstacles import OBSTACLE_KEYS

ROOT = Path(__file__).parents[2]
SOURCES = ROOT / "card" / "src"
TRANSLATIONS = ROOT / "custom_components" / "roborock_dashboard" / "translations"
LANGUAGES = ("en", "pl")
_NO_DOCK_ERROR = ("ok", "unknown")


def _load(path: str) -> dict[str, str]:
    return json.loads((SOURCES / path).read_text(encoding="utf-8"))


def _texts(language: str) -> dict[str, str]:
    return _load(f"i18n/{language}.json")


def test_both_languages_have_the_same_keys_and_placeholders() -> None:
    en, pl = (_texts(language) for language in LANGUAGES)
    assert set(en) == set(pl)
    assert all(text.strip() for text in (*en.values(), *pl.values()))
    for key, text in en.items():
        assert sorted(re.findall(r"\{\w+\}", text)) == sorted(
            re.findall(r"\{\w+\}", pl[key])
        ), key


@pytest.mark.parametrize("language", LANGUAGES)
@pytest.mark.parametrize(
    ("prefix", "names"),
    [
        ("event", CleanTimelineEventType),
        ("start_type", RoborockStartType),
        ("clean_type", RoborockCleanType),
        ("finish_reason", RoborockFinishReason),
        ("error", RoborockErrorCode),
        # ``ok`` warns of nothing, ``unknown`` has a warning of its own.
        (
            "dock_error",
            [code for code in RoborockDockErrorCode if code.name not in _NO_DOCK_ERROR],
        ),
    ],
)
def test_every_name_has_a_text(
    language: str, prefix: str, names: Iterable[Enum]
) -> None:
    texts = _texts(language)
    assert [name.name for name in names if f"{prefix}.{name.name}" not in texts] == []


@pytest.mark.parametrize("language", LANGUAGES)
def test_the_card_names_obstacles_as_the_integration_does(language: str) -> None:
    """The Media panel and the card call a photo's obstacle the same."""
    common = json.loads(
        (TRANSLATIONS / f"{language}.json").read_text(encoding="utf-8")
    )["common"]
    names = {*OBSTACLE_KEYS.values(), "obstacle", "unknown"}
    assert {
        key: text
        for key, text in _texts(language).items()
        if key.startswith("obstacle.")
    } == {f"obstacle.{name}": common[f"obstacle_{name}"] for name in names}


@pytest.mark.parametrize("language", LANGUAGES)
def test_the_card_names_favorites_as_the_media_panel_does(language: str) -> None:
    common = json.loads(
        (TRANSLATIONS / f"{language}.json").read_text(encoding="utf-8")
    )["common"]
    assert _texts(language)["photos.filter_starred"] == common["photos_starred"]


@pytest.mark.parametrize("language", LANGUAGES)
def test_the_card_quotes_the_photo_option_as_the_options_name_it(
    language: str,
) -> None:
    """The text of a gallery with saving off names the option to turn on."""
    options = json.loads(
        (TRANSLATIONS / f"{language}.json").read_text(encoding="utf-8")
    )["options"]["step"]["init"]["data"]
    quoted = re.findall(r"[“„](.+?)”", _texts(language)["photos.saving_off"])
    assert quoted == [options["save_obstacle_photos"]]


def test_the_card_advises_on_errors_the_library_has() -> None:
    """An error the library renames or drops would lose its advice silently."""
    source = (SOURCES / "format" / "advice.ts").read_text(encoding="utf-8")
    pairs = re.findall(r"'(error|dock_error|warning)\.(\w+)': '(\w+)'", source)
    known = {
        "error": {code.name for code in RoborockErrorCode},
        "dock_error": {code.name for code in RoborockDockErrorCode},
        "warning": {"water_shortage", "clean_water_empty", "dirty_water_full"},
    }
    assert pairs
    assert [
        f"{whose}.{name}" for whose, name, _ in pairs if name not in known[whose]
    ] == []
    ids = {advice for _, _, advice in pairs}
    for language in LANGUAGES:
        texts = _texts(language)
        assert {
            key.removeprefix("advice.") for key in texts if key.startswith("advice.")
        } == ids


def test_the_card_knows_the_error_codes() -> None:
    """The card gets errors as numbers; its table names them like the library."""
    assert _load("format/error_codes.json") == {
        str(code.value): code.name for code in RoborockErrorCode
    }


@pytest.mark.parametrize("language", LANGUAGES)
@pytest.mark.parametrize(
    ("prefix", "names"),
    [
        ("error_code", RoborockErrorCode),
        ("start_type_code", RoborockStartType),
        ("finish_reason_code", RoborockFinishReason),
    ],
)
def test_the_card_names_by_code_only_what_the_library_lacks(
    language: str, prefix: str, names: type[Enum]
) -> None:
    """A library update that learns a code removes the card's own text for it."""
    known = {member.value for member in names}
    ours = {
        int(key.rsplit(".", 1)[1])
        for key in _texts(language)
        if re.fullmatch(rf"{prefix}\.\d+", key)
    }
    assert ours
    assert sorted(ours & known) == []


def test_the_internal_errors_of_the_card_are_codes_the_library_lacks() -> None:
    """The card words codes 100 to 110 as one text (``error_code.internal``)."""
    known = {member.value for member in RoborockErrorCode}
    assert sorted(known & set(range(100, 111))) == []
