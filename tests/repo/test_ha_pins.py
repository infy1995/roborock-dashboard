"""The pins of the test Home Assistant agree with the installed release.

pytest-homeassistant installs the Home Assistant release the tests run on.
Dependabot bumps only that plugin, so these tests name what has to follow by
hand in the same pull request: python-roborock (the version core's roborock
manifest requires) and the image tag of the development Home Assistant.
"""

import json
from importlib.resources import files
from pathlib import Path

import yaml
from homeassistant.const import __version__ as HA_VERSION
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ROOT = Path(__file__).parents[2]
REQUIREMENTS = ROOT / "requirements_test.txt"
COMPOSE = ROOT / "dev" / "compose.yaml"
HA_IMAGE = "ghcr.io/home-assistant/home-assistant"


def pinned_version(text: str, name: str) -> str | None:
    """Return the `==` version that a requirements text pins for `name`."""
    for line in text.splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        requirement = Requirement(line)
        if canonicalize_name(requirement.name) == canonicalize_name(name):
            (spec,) = requirement.specifier
            assert spec.operator == "==", f"{name} is not pinned with ==: {line}"
            return spec.version
    return None


def core_roborock_version() -> str | None:
    """Return the python-roborock version that core's roborock manifest needs."""
    manifest = files("homeassistant.components").joinpath("roborock/manifest.json")
    requirements = json.loads(manifest.read_text(encoding="utf-8"))["requirements"]
    return pinned_version("\n".join(requirements), "python-roborock")


def compose_image_tag(text: str) -> str | None:
    """Return the tag of the Home Assistant image in a compose file."""
    for service in (yaml.safe_load(text).get("services") or {}).values():
        image, _, tag = str(service.get("image", "")).rpartition(":")
        if image == HA_IMAGE:
            return tag
    return None


def test_python_roborock_matches_core_manifest():
    pinned = pinned_version(REQUIREMENTS.read_text(encoding="utf-8"), "python-roborock")
    required = core_roborock_version()
    assert required is not None, "core's roborock manifest names no python-roborock"
    assert pinned == required, (
        f"requirements_test.txt pins python-roborock=={pinned}, but Home "
        f"Assistant {HA_VERSION} (installed by pytest-homeassistant) requires "
        f"python-roborock=={required} in its roborock manifest. Set "
        f"python-roborock=={required} in requirements_test.txt in the same pull "
        "request."
    )


def test_compose_image_matches_installed_home_assistant():
    tag = compose_image_tag(COMPOSE.read_text(encoding="utf-8"))
    assert tag == HA_VERSION, (
        f"dev/compose.yaml runs {HA_IMAGE}:{tag}, but pytest-homeassistant "
        f"installs Home Assistant {HA_VERSION}. Set the image to "
        f"{HA_IMAGE}:{HA_VERSION} in dev/compose.yaml in the same pull request."
    )


def test_pinned_version_reads_the_named_pin():
    text = "# comment\npytest-homeassistant==2026.12.2\nPython_Roborock==7.26.1  # x\n"
    assert pinned_version(text, "python-roborock") == "7.26.1"
    assert pinned_version(text, "ruff") is None


def test_compose_image_tag_finds_the_home_assistant_service():
    text = f"services:\n  db:\n    image: postgres:17\n  ha:\n    image: {HA_IMAGE}:2026.1.0\n"
    assert compose_image_tag(text) == "2026.1.0"
    assert compose_image_tag("services:\n  db:\n    image: postgres:17\n") is None
