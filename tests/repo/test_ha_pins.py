"""The pins of the test Home Assistant agree with the installed release.

pytest-homeassistant installs the Home Assistant release the tests run on.
Dependabot never bumps python-roborock, and bumps the image of the development
Home Assistant in a pull request of its own, so these tests name what has to
follow by hand in the pull request that bumps the plugin: python-roborock (the
version core's roborock manifest requires), the release in the `--constraint`
URL of requirements_test.txt (Home Assistant's package constraints) and the
image tag in dev/compose.yaml.
"""

import json
import re
from importlib.resources import files
from pathlib import Path

import pytest
import yaml
from homeassistant.const import __version__ as HA_VERSION
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ROOT = Path(__file__).parents[2]
REQUIREMENTS = ROOT / "requirements_test.txt"
COMPOSE = ROOT / "dev" / "compose.yaml"
HA_IMAGE = "ghcr.io/home-assistant/home-assistant"
CONSTRAINTS_URL = (
    "https://raw.githubusercontent.com/home-assistant/core/{release}"
    "/homeassistant/package_constraints.txt"
)
# Only the long form: Dependabot would look for a `-c` URL as a file of the
# repository and fail.
CONSTRAINTS_LINE = re.compile(
    r"--constraint\s+https://raw\.githubusercontent\.com/home-assistant/core/"
    r"(?P<release>[^/\s]+)/homeassistant/package_constraints\.txt"
)


def pinned_version(text: str, name: str) -> str | None:
    """Return the `==` version that a requirements text pins for `name`."""
    for raw_line in text.splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line or line.startswith("-"):
            continue  # an option such as --constraint, not a requirement
        requirement = Requirement(line)
        if canonicalize_name(requirement.name) == canonicalize_name(name):
            (spec,) = requirement.specifier
            assert spec.operator == "==", f"{name} is not pinned with ==: {line}"
            return spec.version
    return None


def core_requirement(component: str, name: str) -> str | None:
    """Return the version that a core component's manifest requires for `name`."""
    manifest = files("homeassistant.components").joinpath(f"{component}/manifest.json")
    requirements = json.loads(manifest.read_text(encoding="utf-8"))["requirements"]
    return pinned_version("\n".join(requirements), name)


def constraints_release(text: str) -> str:
    """Return the Home Assistant release of the `--constraint` line of a text."""
    releases = [
        match["release"]
        for raw_line in text.splitlines()
        if (match := CONSTRAINTS_LINE.fullmatch(raw_line.split("#", 1)[0].strip()))
    ]
    if len(releases) != 1:
        raise ValueError(
            f"requirements_test.txt has {len(releases)} lines of the form "
            f"--constraint {CONSTRAINTS_URL.format(release='<release>')}, not one"
        )
    return releases[0]


def compose_image_tag(text: str) -> str:
    """Return the tag of the Home Assistant image in a compose file."""
    services = (yaml.safe_load(text) or {}).get("services") or {}
    for service in services.values():
        image = str((service or {}).get("image", ""))
        rest = image.removeprefix(HA_IMAGE)
        if rest == image or rest[:1] not in ("", ":", "@"):
            continue
        if "@" in rest:
            raise ValueError(
                f"dev/compose.yaml pins {image} by digest; use a plain tag, "
                f"{HA_IMAGE}:<version>"
            )
        if not rest:
            raise ValueError(f"dev/compose.yaml runs {HA_IMAGE} without a tag")
        return rest[1:]
    raise ValueError(f"dev/compose.yaml has no service with the image {HA_IMAGE}")


def test_python_roborock_matches_core_manifest():
    requirements = REQUIREMENTS.read_text(encoding="utf-8")
    pinned = pinned_version(requirements, "python-roborock")
    required = core_requirement("roborock", "python-roborock")
    assert required is not None, "core's roborock manifest names no python-roborock"
    assert pinned == required, (
        f"requirements_test.txt pins python-roborock=={pinned}, but Home "
        f"Assistant {HA_VERSION} (installed by pytest-homeassistant) requires "
        f"python-roborock=={required} in its roborock manifest. Set "
        f"python-roborock=={required} in requirements_test.txt in the same pull "
        "request."
    )


def test_constraints_release_matches_installed_home_assistant():
    line = "--constraint " + CONSTRAINTS_URL.format(release=HA_VERSION)
    try:
        release = constraints_release(REQUIREMENTS.read_text(encoding="utf-8"))
    except ValueError as error:
        pytest.fail(f"{error}. Set the line `{line}` in requirements_test.txt.")
    assert release == HA_VERSION, (
        f"requirements_test.txt constrains the packages to Home Assistant "
        f"{release}, but pytest-homeassistant installs {HA_VERSION}. Set the "
        f"line `{line}` in requirements_test.txt in the same pull request "
        "(before pip install, which the old constraints can make fail)."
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


def compose(*images: str | None) -> str:
    """Return a compose file with one service per image (None: no body)."""
    lines = ["services:"]
    for number, image in enumerate(images):
        lines.append(f"  s{number}:")
        if image is not None:
            lines.append(f"    image: {image}")
    return "\n".join(lines) + "\n"


def test_compose_image_tag_finds_the_home_assistant_service():
    text = compose(None, "postgres:17", f"{HA_IMAGE}-dev:1", f"{HA_IMAGE}:2026.1.0")
    assert compose_image_tag(text) == "2026.1.0"


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("", "no service with the image"),
        (compose(None, "postgres:17"), "no service with the image"),
        (compose(f"{HA_IMAGE}-dev:2026.1.0"), "no service with the image"),
        (compose(HA_IMAGE), "without a tag"),
        (compose(f"{HA_IMAGE}@sha256:00"), "by digest"),
        (compose(f"{HA_IMAGE}:2026.1.0@sha256:00"), "by digest"),
    ],
)
def test_compose_image_tag_refuses_what_it_cannot_compare(text, message):
    with pytest.raises(ValueError, match=message):
        compose_image_tag(text)


def test_pinned_version_skips_option_lines():
    text = "--constraint https://x/y.txt\n-r other.txt\nruff==0.1.0\n"
    assert pinned_version(text, "ruff") == "0.1.0"


def test_constraints_release_finds_the_long_form():
    line = "--constraint " + CONSTRAINTS_URL.format(release="2026.1.0")
    assert constraints_release(f"# c\n{line}  # note\nruff==1\n") == "2026.1.0"


@pytest.mark.parametrize(
    "text",
    [
        "ruff==1\n",
        "-c " + CONSTRAINTS_URL.format(release="2026.1.0"),
        "--constraint https://example.com/package_constraints.txt",
        "--constraint " + CONSTRAINTS_URL.format(release="1").replace("https", "http"),
        "--constraint " + CONSTRAINTS_URL.format(release="1") + "\n"
        "--constraint " + CONSTRAINTS_URL.format(release="2"),
    ],
)
def test_constraints_release_refuses_other_forms(text):
    with pytest.raises(ValueError, match="not one"):
        constraints_release(text)
