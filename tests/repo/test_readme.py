"""README checks."""

from __future__ import annotations

import json
import re
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).parents[2]
RAW = "https://raw.githubusercontent.com/infy1995/roborock-dashboard/main/"


def test_readme_pictures_exist_and_do_not_depend_on_the_theme() -> None:
    """The icon and the screenshots are files of the repository, one for all themes.

    Home Assistant shows the README too, and a `<picture>` follows the browser there,
    not the theme of Home Assistant: light pictures on a dark page.
    """
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    assert "<picture" not in readme
    paths = [
        unquote(url.removeprefix(RAW))
        for url in re.findall(r'<img [^>]*?src="([^"]+)"', readme)
    ]
    assert paths[0].startswith("custom_components/roborock_dashboard/brand/icon")
    assert len(paths) > 1
    for path in paths:
        assert (ROOT / path).is_file(), path


def test_readme_my_home_assistant_links() -> None:
    """The only install button opens this repository in the Marketplace."""
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    query = "?owner=infy1995&repository=roborock-dashboard&category=integration"
    redirect = "https://my.home-assistant.io/redirect/"
    assert f"{redirect}marketplace_repository/{query})" in readme
    assert readme.count(redirect) == 1


def test_readme_states_the_minimum_home_assistant() -> None:
    """The requirement in the README is the one in hacs.json."""
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    hacs = json.loads((ROOT / "hacs.json").read_text(encoding="utf-8"))
    minimum = hacs["homeassistant"]
    assert minimum == "2026.12.0"
    assert f"- Home Assistant {minimum.removesuffix('.0')} or newer." in readme
