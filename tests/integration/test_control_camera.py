"""The options of the camera: one stored word, written whole, on the simulated vacuum.

The same word holds live video and the consents of the app, so these tests pin what
goes to the robot, in order, and above all when nothing does: only a word that both
reads of the very request gave is ever built on, and it goes once. Then what is shown
until core has the new word.

The words are written out as numbers, as in ``tests/parsing/test_camera_status.py``.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from dataclasses import replace
from datetime import timedelta
from pathlib import Path
from types import MappingProxyType
from typing import Any, cast

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import async_fire_time_changed
from roborock import RoborockInCleaning
from roborock.data.code_mappings import SHORT_MODEL_TO_ENUM, RoborockProductNickname

from custom_components.roborock_dashboard import control
from custom_components.roborock_dashboard.const import (
    CONF_CHANGE_CAMERA_SETTINGS,
    CONF_SAVE_PHOTOS,
)
from custom_components.roborock_dashboard.control import ControlResult, async_control
from custom_components.roborock_dashboard.diagnostics import (
    async_get_config_entry_diagnostics,
)
from custom_components.roborock_dashboard.manager import (
    VacuumManager,
    async_get_managers,
)
from custom_components.roborock_dashboard.parsing.device_settings import RobotStatus
from custom_components.roborock_dashboard.util import short_id
from custom_components.roborock_dashboard.websocket import device_settings_payload
from tests.json_helpers import as_json
from tests.sim.commands import WRITES
from tests.sim.core import Simulated
from tests.sim.vacuum import PARAM_ERROR, RobotError, SimulatedVacuum
from tests.sim.websocket import Subscription, within

PACKAGE = "custom_components.roborock_dashboard"
FIXTURES = Path(__file__).parents[1] / "fixtures" / "websocket"
KEYS = [
    "obstacle_recognition",
    "pet_care",
    "fill_light",
    "obstacle_photos",
    "pet_photos",
]
PHOTO_KEYS = {"obstacle_photos", "pet_photos"}
# Every option on, with the consent to photos and live video.
ALL_ON = 28071
LIVE_VIDEO = 4
CONSENT = 2048
# The start of live video waits for a press on the robot; its two bits hold 1.
WAITS_FOR_PRESS = ALL_ON & ~(3 << 12) | 1 << 12
STATUS = ("get_prop", ["get_status"])
READ = ("get_camera_status", [])
WRITE = "set_camera_status"
CAMERA_COMMANDS = {"get_prop", "get_camera_status", WRITE}

OK = ControlResult("ok")
UNAVAILABLE = ControlResult("unavailable")
TIMEOUT = ControlResult("timeout")


def refused(reason: Any) -> ControlResult:
    return ControlResult("refused", reason)


@pytest.fixture(autouse=True)
def debug_logs(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG, logger=PACKAGE)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum(request: pytest.FixtureRequest) -> SimulatedVacuum:
    """A robot with every option of the camera; an indirect parameter changes it."""
    vacuum = SimulatedVacuum().with_camera()
    if hasattr(request, "param"):
        request.param(vacuum)
    return vacuum


def with_word(word: int) -> Callable[[SimulatedVacuum], None]:
    def change(vacuum: SimulatedVacuum) -> None:
        vacuum.status.camera_status = vacuum.camera_word = word

    return change


def shared(share: object) -> Callable[[SimulatedVacuum], None]:
    def change(vacuum: SimulatedVacuum) -> None:
        vacuum.device_info.share = share

    return change


def of_model(model: str) -> Callable[[SimulatedVacuum], None]:
    def change(vacuum: SimulatedVacuum) -> None:
        vacuum.product.model = f"roborock.vacuum.{model}"

    return change


class Camera:
    """The vacuum, the manager on it, and what the package logged."""

    def __init__(
        self,
        hass: HomeAssistant,
        simulated: Simulated,
        freezer: FrozenDateTimeFactory,
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        self.hass = hass
        self.simulated = simulated
        self.vacuum = simulated.vacuum
        self.freezer = freezer
        self.caplog = caplog

    @property
    def manager(self) -> VacuumManager:
        [manager] = async_get_managers(self.hass)
        return manager

    async def tick(self, seconds: float = 1) -> None:
        self.freezer.tick(timedelta(seconds=seconds))
        async_fire_time_changed(self.hass)
        for _ in range(10):
            await asyncio.sleep(0)

    def start(self, key: str, option: str) -> asyncio.Future[ControlResult]:
        data = {"group": "camera", "setting": key, "option": option}
        return asyncio.ensure_future(
            async_control(self.manager, "set_device_setting", data)
        )

    async def ends(self, answer: asyncio.Future[ControlResult]) -> ControlResult:
        for _ in range(100):
            if answer.done():
                break
            await self.tick()
        result = await answer
        # Core's one refresh after it.
        await self.tick()
        await self.hass.async_block_till_done()
        return result

    async def change(self, key: str, option: str) -> tuple[ControlResult, list[Any]]:
        """The answer, and what the robot was asked and sent for it."""
        before = len(self.vacuum.sent)
        answer = await self.ends(self.start(key, option))
        sent = self.vacuum.sent[before:]
        return answer, [item for item in sent if item[0] in CAMERA_COMMANDS]

    async def poll(self) -> None:
        await self.simulated.coordinator.async_refresh()
        await self.hass.async_block_till_done()

    async def push(self) -> None:
        """A core update without a poll: a push, which tells no camera status."""
        # One that changes nothing is no update of core's.
        self.vacuum.status.battery -= 1
        self.vacuum.push()
        await self.hass.async_block_till_done()

    def robot_has(self, word: int) -> None:
        """The robot has another word, which core does not know yet."""
        with_word(word)(self.vacuum)

    def rows(self) -> dict[str, tuple[str | None, str | None]]:
        found = self.manager.live.device_settings
        return {r.key: (r.value, r.blocked) for r in found if r.group == "camera"}

    def values(self) -> str:
        """The values of the rows in their order, as one text."""
        return "".join(value or "-" for value, _ in self.rows().values())

    def lines(self) -> list[str]:
        return [
            r.getMessage() for r in self.caplog.records if r.name.startswith(PACKAGE)
        ]

    def told(self, text: str) -> int:
        return sum(text in line for line in self.lines())

    def writes(self) -> list[Any]:
        return [item for item in self.vacuum.sent if item[0] in WRITES]


@pytest.fixture
def camera(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> Camera:
    return Camera(hass, simulated, freezer, caplog)


def no_word_in(lines: list[str], *words: int) -> bool:
    return not any(
        text in line
        for line in lines
        for word in words
        for text in (str(word), f"{word:x}", f"{word:b}")
    )


# A change that goes through


@pytest.mark.parametrize(
    ("simulated_vacuum", "key", "option", "before", "after", "values"),
    [
        (with_word(before), key, option, before, after, values)
        for key, option, before, after, values in (
            ("obstacle_recognition", "0", 28071, 10662, "01100"),
            ("obstacle_recognition", "1", 10662, 10663, "11100"),
            ("pet_care", "0", 28071, 11685, "10110"),
            ("pet_care", "1", 11685, 11687, "11110"),
            ("fill_light", "0", 28071, 28087, "11011"),
            ("fill_light", "1", 28087, 28071, "11111"),
            ("obstacle_photos", "0", 28071, 10663, "11100"),
            ("obstacle_photos", "1", 10663, 11687, "11110"),
            ("pet_photos", "0", 28071, 11687, "11110"),
            ("pet_photos", "1", 11687, 28071, "11111"),
        )
    ],
    indirect=["simulated_vacuum"],
    ids=lambda value: value if isinstance(value, str) else "",
)
async def test_every_change_reads_twice_writes_once_and_reads_back(  # noqa: PLR0913, PLR0917 - a row of the table
    camera: Camera, key: str, option: str, before: int, after: int, values: str
) -> None:
    vacuum = camera.vacuum
    start = len(vacuum.sent)

    answer, sent = await camera.change(key, option)

    assert answer == OK
    assert sent == [STATUS, READ, (WRITE, [after]), READ]
    # Nothing between them, and core's refresh once after them.
    all_sent = vacuum.sent[start:]
    assert all_sent[:4] == sent
    assert [name for name, _ in all_sent].count("get_status") == 1
    assert (vacuum.camera_word, vacuum.status.camera_status) == (after, after)
    assert camera.values() == values
    assert no_word_in(camera.lines(), before, after)
    assert camera.told("ok (read back as asked)") == 1
    # This robot has no carpets and floors to tell of.
    status = "Settings (camera) of {}: the robot's status read before a change"
    assert camera.told(status.format(short_id(camera.manager.duid))) == 1


async def test_an_option_that_is_as_asked_writes_nothing(camera: Camera) -> None:
    # Turned off in the app meanwhile, which core does not know.
    camera.robot_has(11685)

    answer, sent = await camera.change("pet_care", "0")

    assert answer == OK
    assert sent == [STATUS, READ]
    assert camera.values() == "10110"


@pytest.mark.parametrize(
    ("word", "key", "option", "cleans"),
    [
        (10663, "obstacle_photos", "0", True),
        (10663, "pet_photos", "0", True),
        (11685, "pet_care", "0", True),
        (ALL_ON, "obstacle_recognition", "1", True),
        (WAITS_FOR_PRESS, "fill_light", "1", False),
    ],
)
async def test_nothing_holds_back_an_option_that_is_as_asked(
    camera: Camera, word: int, key: str, option: str, cleans: bool
) -> None:
    """The robot's answers tell of a clean, or that live video waits for a press."""
    if cleans:
        camera.vacuum.clean_task = RoborockInCleaning.segment_clean_not_complete
    camera.robot_has(word)

    assert await camera.change(key, option) == (OK, [STATUS, READ])


async def test_opening_the_group_asks_the_robot_nothing(camera: Camera) -> None:
    before = len(camera.vacuum.sent)
    assert camera.manager.async_read_device_settings("camera") == "ok"
    await camera.hass.async_block_till_done()
    assert camera.vacuum.sent[before:] == []


async def test_the_example_of_the_camera_is_what_the_integration_sends(
    camera: Camera,
) -> None:
    example = json.loads((FIXTURES / "live_camera_settings.json").read_text())
    camera.robot_has(11685)
    await camera.poll()

    rows = [r for r in camera.manager.live.device_settings if r.group == "camera"]
    sent = device_settings_payload(rows, locked=())

    assert as_json(sent) == as_json(example["device_settings"])


# Without a word that both reads gave nothing goes


def answers(answer: object) -> Callable[[SimulatedVacuum], None]:
    return lambda vacuum: vacuum.handle("get_camera_status", lambda _params: answer)


def refuses(command: str) -> Callable[[SimulatedVacuum], None]:
    def refuse(_params: Any) -> Any:
        raise RobotError(PARAM_ERROR)

    return lambda vacuum: vacuum.handle(command, refuse)


def silent(command: str) -> Callable[[SimulatedVacuum], None]:
    return lambda vacuum: vacuum.unanswered.add(command)


def other_word(vacuum: SimulatedVacuum) -> None:
    vacuum.camera_word = 10663


def no_word(vacuum: SimulatedVacuum) -> None:
    vacuum.status.camera_status = None


@pytest.mark.parametrize(
    ("robot", "why", "reads"),
    [
        (other_word, "CameraWordsDiffer", [STATUS, READ]),
        (no_word, "CameraWordsDiffer", [STATUS, READ]),
        (silent("get_prop"), "RobotTimeout", [STATUS]),
        (silent("get_camera_status"), "RobotTimeout", [STATUS, READ]),
        # An error answer over the local connection is asked again over the cloud.
        (refuses("get_prop"), "RoborockException", [STATUS, STATUS]),
        (refuses("get_camera_status"), "RoborockException", [STATUS, READ, READ]),
        (answers([28071, 28071]), "ValueError", [STATUS, READ]),
        (answers([]), "ValueError", [STATUS, READ]),
        (answers([32768]), "ValueError", [STATUS, READ]),
        (answers(["28071"]), "ValueError", [STATUS, READ]),
    ],
    ids=[
        "two words",
        "none in the status",
        "no status",
        "no answer",
        "status refused",
        "refused",
        "two numbers",
        "nothing",
        "too large",
        "a text",
    ],
)
async def test_without_the_same_word_twice_nothing_is_written(
    camera: Camera,
    robot: Callable[[SimulatedVacuum], None],
    why: str,
    reads: list[Any],
) -> None:
    robot(camera.vacuum)

    answer, sent = await camera.change("pet_care", "0")

    assert answer == UNAVAILABLE
    assert sent == reads
    assert camera.writes() == []
    assert camera.told(f"unavailable (the read before it failed: {why}") == 1
    assert no_word_in(camera.lines(), 28071, 10663, 32768)
    # What the card shows stays core's.
    assert camera.values() == "11111"


@pytest.mark.parametrize(
    "found",
    [object(), None, RobotStatus(8, 0, 1, 0, camera_status=10663)],
    ids=["another kind", "none", "a status"],
)
async def test_nothing_goes_without_this_requests_word(
    camera: Camera, monkeypatch: pytest.MonkeyPatch, found: object
) -> None:
    """Though core's word is known, and one that the robot told is held."""

    async def before(_manager: VacuumManager) -> object:
        return found

    camera.manager.note_camera_status(10663)
    rules = {
        name: replace(rule, before=before) if name[0] == "camera" else rule
        for name, rule in control.DEVICE_RULES.items()
    }
    monkeypatch.setattr(control, "DEVICE_RULES", MappingProxyType(rules))

    for key, option in (("pet_care", "0"), ("obstacle_photos", "1")):
        answer, sent = await camera.change(key, option)
        assert answer == refused("not_offered")
        assert sent == []
    assert camera.writes() == []
    assert camera.told("refused (not_offered: camera not read)") == 2


# What the robot has afterwards decides


async def test_the_robot_decides(camera: Camera) -> None:
    vacuum = camera.vacuum

    # Silence, but the change is there: ok, and asked once in all.
    vacuum.unanswered.add(WRITE)
    answer, sent = await camera.change("pet_care", "0")
    assert answer == OK
    assert sent == [STATUS, READ, (WRITE, [11685]), READ]
    assert camera.told("given up before a second send") == 1
    assert camera.values() == "10110"

    # The robot said ok and did nothing.
    vacuum.unanswered.clear()
    vacuum.camera_write = "none"
    answer, sent = await camera.change("pet_care", "1")
    assert answer == TIMEOUT
    assert sent == [STATUS, READ, (WRITE, [11687]), READ]
    assert camera.told("timeout (read back without the change)") == 1
    assert camera.values() == "10110"


@pytest.mark.parametrize("answered", [True, False])
async def test_without_a_read_back_the_answer_to_the_write_counts(
    camera: Camera, answered: bool
) -> None:
    vacuum = camera.vacuum

    def write(params: Any) -> list[str]:
        # The question before it was answered, the one after it is not.
        vacuum.unanswered.add("get_camera_status")
        vacuum.camera_word = params[0]
        return ["ok"]

    vacuum.handle(WRITE, write)
    if not answered:
        vacuum.unanswered.add(WRITE)

    answer, sent = await camera.change("pet_care", "0")

    assert answer == (OK if answered else TIMEOUT)
    assert sent == [STATUS, READ, (WRITE, [11685]), READ]
    assert camera.told("(not read back)") == 1
    # The status lags behind: only what was confirmed shows.
    assert camera.values() == ("10110" if answered else "11111")


@pytest.mark.parametrize(
    ("key", "option", "elsewhere"),
    [
        ("pet_care", "0", LIVE_VIDEO),
        ("fill_light", "0", LIVE_VIDEO),
    ],
)
async def test_live_video_changed_elsewhere_is_never_put_back(
    camera: Camera, key: str, option: str, elsewhere: int
) -> None:
    vacuum = camera.vacuum

    def write(params: Any) -> list[str]:
        vacuum.camera_word = vacuum.status.camera_status = params[0] ^ elsewhere
        return ["ok"]

    vacuum.handle(WRITE, write)

    answer, sent = await camera.change(key, option)

    assert answer == OK
    assert [name for name, _ in sent].count(WRITE) == 1
    assert camera.told("other options read back not as sent") == 1
    assert vacuum.camera_word & LIVE_VIDEO == 0
    assert no_word_in(camera.lines(), 28071, 11685, vacuum.camera_word)


@pytest.mark.parametrize(
    ("simulated_vacuum", "key", "elsewhere", "values"),
    [
        (with_word(10662), "obstacle_recognition", 1 << 10, "11110"),
        (with_word(11685), "pet_care", 1 << 14, "11111"),
    ],
    indirect=["simulated_vacuum"],
    ids=["recognition", "pet care"],
)
async def test_photos_changed_elsewhere_are_no_part_of_turning_on(
    camera: Camera, key: str, elsewhere: int, values: str
) -> None:
    """What would go off with the row stays as it is when the row goes on."""
    vacuum = camera.vacuum

    def write(params: Any) -> list[str]:
        vacuum.camera_word = vacuum.status.camera_status = params[0] ^ elsewhere
        return ["ok"]

    vacuum.handle(WRITE, write)

    answer, sent = await camera.change(key, "1")

    assert answer == OK
    assert [name for name, _ in sent].count(WRITE) == 1
    assert camera.told("other options read back not as sent") == 1
    assert camera.values() == values


async def test_what_goes_off_with_a_row_belongs_to_the_change(camera: Camera) -> None:
    """Pet care is off, but the photos of pets that go off with it are still on."""
    vacuum = camera.vacuum

    def write(params: Any) -> list[str]:
        vacuum.camera_word = vacuum.status.camera_status = params[0] | 1 << 14
        return ["ok"]

    vacuum.handle(WRITE, write)

    answer, _ = await camera.change("pet_care", "0")

    assert answer == TIMEOUT
    assert camera.told("other options read back not as sent") == 0


async def test_a_local_error_goes_once_more_over_the_cloud(camera: Camera) -> None:
    """The library's second path: the same word once more, a known limit."""
    camera.vacuum.local_errors.add(WRITE)

    answer, sent = await camera.change("pet_care", "0")

    assert answer == OK
    assert sent == [STATUS, READ, (WRITE, [11685]), (WRITE, [11685]), READ]
    assert camera.vacuum.camera_word == 11685


async def test_a_stop_before_the_read_back_sends_nothing_more(camera: Camera) -> None:
    before = len(camera.vacuum.sent)
    answer = camera.start("pet_care", "0")
    while (WRITE, [11685]) not in camera.vacuum.sent:
        await camera.tick(0.1)

    entry = camera.simulated.entry
    assert await camera.hass.config_entries.async_unload(entry.entry_id)

    assert await answer == TIMEOUT
    await camera.tick(5)
    sent = camera.vacuum.sent[before:]
    assert sent == [STATUS, READ, (WRITE, [11685])]


# Refusals, with nothing written


@pytest.mark.parametrize(
    ("simulated_vacuum", "key", "option", "reason"),
    [
        (with_word(WAITS_FOR_PRESS), "fill_light", "0", "camera_busy"),
        (with_word(ALL_ON | 3 << 12), "fill_light", "1", "camera_busy"),
        (with_word(28071 & ~1), "pet_care", "1", "recognition_off"),
        (with_word(11685), "pet_photos", "1", "pet_care_off"),
        (with_word(10663), "pet_photos", "1", "photos_off"),
        (with_word(10663 & ~CONSENT), "obstacle_photos", "1", "app_only"),
        # Exploring needs recognition, which only the app can end.
        (with_word(ALL_ON | 64), "obstacle_recognition", "0", "app_only"),
        # A photo bit that was left on would begin photos nobody agreed to.
        (with_word(11686 & ~CONSENT), "obstacle_recognition", "1", "app_only"),
        (with_word(ALL_ON), "pet_care", "2", "not_offered"),
        (with_word(ALL_ON), "fill_light", "2", "not_offered"),
    ],
    indirect=["simulated_vacuum"],
    ids=lambda value: value if isinstance(value, str) else "",
)
async def test_what_core_tells_already_refuses_without_a_read(
    camera: Camera, key: str, option: str, reason: str
) -> None:
    answer, sent = await camera.change(key, option)
    assert answer == refused(reason)
    assert sent == []


@pytest.mark.parametrize(
    ("simulated_vacuum", "word", "key", "option", "reason"),
    [
        (with_word(10663), 10663 & ~CONSENT, "obstacle_photos", "1", "app_only"),
        (with_word(ALL_ON), WAITS_FOR_PRESS, "obstacle_photos", "0", "camera_busy"),
        (with_word(ALL_ON), WAITS_FOR_PRESS, "fill_light", "0", "camera_busy"),
        (with_word(10663), 10662, "obstacle_photos", "1", "recognition_off"),
    ],
    indirect=["simulated_vacuum"],
    ids=lambda value: value if isinstance(value, str) else "",
)
async def test_what_only_the_robot_tells_refuses_after_the_reads(
    camera: Camera, word: int, key: str, option: str, reason: str
) -> None:
    camera.robot_has(word)
    answer, sent = await camera.change(key, option)
    assert answer == refused(reason)
    assert sent == [STATUS, READ]


async def test_a_clean_core_does_not_know_holds_all_back_but_the_light(
    camera: Camera,
) -> None:
    camera.vacuum.clean_task = RoborockInCleaning.segment_clean_not_complete
    for key in KEYS:
        answer, sent = await camera.change(key, "0")
        light = key == "fill_light"
        assert answer == (OK if light else refused("task_running"))
        assert [name for name, _ in sent].count(WRITE) == light
        # Core learns of the clean by a refresh; take that back for the next row.
        camera.vacuum.clean_task = None
        camera.robot_has(ALL_ON)
        await camera.poll()
        camera.vacuum.clean_task = RoborockInCleaning.segment_clean_not_complete


@pytest.mark.parametrize(
    ("simulated_vacuum", "may"),
    [
        (lambda v: (with_word(10663)(v), shared(True)(v)), False),
        (lambda v: (with_word(10663)(v), shared(1)(v)), False),
        (lambda v: (with_word(10663)(v), shared("x")(v)), False),
        (lambda v: (with_word(10663)(v), shared(False)(v)), True),
        (lambda v: (with_word(10663)(v), shared(None)(v)), True),
    ],
    indirect=["simulated_vacuum"],
    ids=["shared", "1", "a text", "not shared", "not told"],
)
async def test_a_shared_vacuum_turns_photos_on_only_in_the_app(
    camera: Camera, may: bool
) -> None:
    answer, sent = await camera.change("obstacle_photos", "1")
    assert answer == (OK if may else refused("app_only"))
    assert bool(sent) is may


OTHER_CONSENT = ("a279", "a294", "a296", "a307", "a328")


@pytest.fixture
def known_models(monkeypatch: pytest.MonkeyPatch) -> None:
    """The library knows the models whose photos need another consent."""
    for model in OTHER_CONSENT:
        monkeypatch.setitem(
            SHORT_MODEL_TO_ENUM, model, RoborockProductNickname.CORALPRO
        )


@pytest.mark.usefixtures("known_models")
@pytest.mark.parametrize(
    ("simulated_vacuum", "key"),
    [
        (lambda v, m=model: (of_model(m)(v), shared(True)(v)), "obstacle_photos")
        for model in OTHER_CONSENT
    ],
    indirect=["simulated_vacuum"],
    ids=OTHER_CONSENT,
)
async def test_photos_go_off_everywhere_and_on_only_with_a_consent_that_counts(
    camera: Camera, key: str
) -> None:
    camera.robot_has(ALL_ON & ~CONSENT)
    await camera.poll()

    answer, sent = await camera.change(key, "0")
    assert answer == OK
    assert sent[2] == (WRITE, [10663 & ~CONSENT])

    camera.robot_has(10663)
    await camera.poll()
    answer, sent = await camera.change(key, "1")
    assert (answer, sent) == (refused("app_only"), [])


@pytest.mark.parametrize("key", sorted(PHOTO_KEYS))
@pytest.mark.parametrize("busy", ["a clean", "a press"])
async def test_photos_off_goes_by_the_fresh_answers(
    camera: Camera, key: str, busy: str
) -> None:
    vacuum = camera.vacuum

    def is_busy() -> None:
        if busy == "a clean":
            vacuum.clean_task = RoborockInCleaning.global_clean_not_complete
        else:
            camera.robot_has(WAITS_FOR_PRESS)

    def is_free() -> None:
        vacuum.clean_task = None
        camera.robot_has(ALL_ON)

    reason = refused("task_running" if busy == "a clean" else "camera_busy")

    # Core still tells it, the robot no longer does: the others wait for core.
    is_busy()
    await camera.poll()
    is_free()
    assert await camera.change("pet_care", "0") == (reason, [])
    answer, sent = await camera.change(key, "0")
    assert answer == OK
    assert [name for name, _ in sent].count(WRITE) == 1

    # And the other way round.
    is_free()
    await camera.poll()
    is_busy()
    answer, sent = await camera.change(key, "0")
    assert (answer, sent) == (reason, [STATUS, READ])


@pytest.mark.parametrize(
    ("simulated_vacuum", "values"),
    [
        (with_word(32768), "00100"),
        (with_word(-1), "11011"),
        (of_model("a74"), "1"),
        # Whose features the library does not know.
        (of_model("a999"), "1"),
    ],
    indirect=["simulated_vacuum"],
    ids=["too large", "negative", "an app that does not ask", "an unknown model"],
)
async def test_a_word_that_is_only_shown_is_never_written(
    camera: Camera, values: str
) -> None:
    found = camera.manager.live.device_settings
    rows = [r for r in found if r.group == "camera"]
    assert camera.values() == values
    assert {(r.options, r.blocked) for r in rows} == {((), None)}
    for key in KEYS:
        for option in ("0", "1"):
            answer, sent = await camera.change(key, option)
            assert (answer, sent) == (refused("not_offered"), [])


@pytest.mark.parametrize(
    ("simulated_options", "code"),
    [({}, "refused"), ({CONF_CHANGE_CAMERA_SETTINGS: "all"}, "ok")],
)
async def test_by_default_only_administrators_change_the_camera(
    camera: Camera,
    hass_ws_client: Any,
    hass_read_only_access_token: str,
    code: str,
) -> None:
    client = await hass_ws_client(camera.hass, access_token=hass_read_only_access_token)
    before = len(camera.vacuum.sent)
    await client.send_json_auto_id(
        {
            "type": "roborock_dashboard/control",
            "entity_id": camera.simulated.vacuum_entity_id,
            "action": "set_device_setting",
            "group": "camera",
            "setting": "obstacle_photos",
            "option": "0",
        }
    )
    reply = asyncio.ensure_future(
        within(client.receive_json(), lambda: "the answer of the control")
    )
    while not reply.done():
        await camera.tick(0.1)
    result = (await reply)["result"]
    assert result["code"] == code
    if code == "refused":
        assert result["reason"] == "admins_only"
        assert camera.vacuum.sent[before:] == []
    await camera.hass.async_block_till_done()


# What shows until core has the new word


@pytest.mark.parametrize(
    ("simulated_vacuum", "is_shared"),
    [(shared(True), True), (shared(False), False), (shared(None), False)],
    indirect=["simulated_vacuum"],
)
async def test_the_diagnostics_tell_a_shared_vacuum(
    camera: Camera, is_shared: bool
) -> None:
    told = await async_get_config_entry_diagnostics(camera.hass, camera.simulated.entry)
    [vacuum] = cast(dict[str, dict[str, Any]], told["vacuums"]).values()
    assert vacuum["shared"] is is_shared


SAVING = pytest.mark.parametrize("simulated_options", [{CONF_SAVE_PHOTOS: True}])


@SAVING
async def test_photos_off_stops_the_photos_at_once(
    camera: Camera, subscribe: Callable[[str], Awaitable[Subscription]]
) -> None:
    vacuum = camera.vacuum
    # The robot's status, and so core's, lags behind its camera word.
    vacuum.camera_write = "word"

    def photos_asked() -> int:
        return [name for name, _ in vacuum.sent].count("get_photo")

    # There are photos to fetch, which the next update of core would begin with.
    assert camera.manager.photos.capture_off is False
    assert photos_asked() == 0

    answer, _ = await camera.change("obstacle_photos", "0")
    assert answer == OK
    assert vacuum.status.camera_status == ALL_ON
    for _ in range(3):
        await camera.poll()
        await camera.tick(20)
    assert photos_asked() == 0
    assert camera.manager.photos.capture_off is True
    tab = await subscribe("subscribe_photos")
    payload = await tab.until(lambda _: True, "the photos")
    assert payload["capture_off"] is True
    assert camera.values() == "11100"
    assert camera.told("held until core shows them") == 1

    # Turned on in the app, with pet care off: a word nobody held, taken at once.
    camera.robot_has(11685)
    await camera.poll()
    assert camera.values() == "10110"
    assert camera.manager.photos.capture_off is False
    assert photos_asked() > 0
    assert camera.told("no longer held: core shows newer ones") == 1


@SAVING
async def test_a_held_word_reaches_the_photos_without_a_core_update(
    camera: Camera,
) -> None:
    assert camera.manager.photos.capture_off is False
    camera.manager.note_camera_status(10663)
    assert camera.manager.photos.capture_off is True
    assert camera.values() == "11100"

    camera.manager.release_camera_status()
    assert camera.manager.photos.capture_off is False
    assert camera.values() == "11111"
    # And nothing is held any more.
    camera.caplog.clear()
    camera.manager.release_camera_status()
    assert camera.lines() == []


def photos_on_in_the_app(camera: Camera) -> None:
    """Photos were just turned on in the app, and core still has the word before."""
    assert camera.values() == "11100"
    camera.robot_has(11687)


def photos_stay_off(camera: Camera) -> bool:
    asked = [name for name, _ in camera.vacuum.sent].count("get_photo")
    off = camera.manager.photos.capture_off
    return camera.values() == "11100" and off and asked == 0


@SAVING
@pytest.mark.parametrize("simulated_vacuum", [with_word(10663)], indirect=True)
async def test_a_change_nobody_confirms_leaves_it_to_core(camera: Camera) -> None:
    """Core's word is right then, though it is the one from before the change."""
    vacuum = camera.vacuum
    photos_on_in_the_app(camera)

    def write(params: Any) -> list[str]:
        vacuum.unanswered.add("get_camera_status")
        vacuum.camera_word = vacuum.status.camera_status = params[0]
        return ["ok"]

    vacuum.handle(WRITE, write)
    vacuum.unanswered.add(WRITE)

    answer, sent = await camera.change("obstacle_photos", "0")

    assert answer == TIMEOUT
    assert sent == [STATUS, READ, (WRITE, [10663]), READ]
    for _ in range(3):
        assert photos_stay_off(camera)
        await camera.poll()
        await camera.tick(20)
    assert photos_stay_off(camera)
    assert camera.told("no longer held: a change was not confirmed") == 1


@SAVING
@pytest.mark.parametrize("simulated_vacuum", [with_word(10663)], indirect=True)
@pytest.mark.parametrize("during", ["the write", "the wait"])
async def test_a_reload_during_a_change_leaves_it_to_core(
    camera: Camera, during: str
) -> None:
    vacuum = camera.vacuum
    photos_on_in_the_app(camera)
    if during == "the write":
        vacuum.unanswered.add(WRITE)
    answer = camera.start("obstacle_photos", "0")
    while (WRITE, [10663]) not in vacuum.sent:
        await camera.tick(0.1)

    entry = camera.simulated.entry
    assert await camera.hass.config_entries.async_reload(entry.entry_id)
    await camera.hass.async_block_till_done()

    assert await answer == TIMEOUT
    for _ in range(3):
        assert photos_stay_off(camera)
        await camera.poll()
        await camera.tick(20)
    assert photos_stay_off(camera)
    # In the wait the robot has confirmed the word, which core has already.
    released = camera.told("no longer held: a change was not confirmed")
    assert released == (during == "the write")


@SAVING
@pytest.mark.parametrize("simulated_vacuum", [with_word(11687)], indirect=True)
async def test_a_confirmed_word_is_held_through_a_reload_before_its_read(
    camera: Camera,
) -> None:
    """Core still has the word before it, with the photos on."""
    vacuum = camera.vacuum
    vacuum.camera_write = "word"
    answer = camera.start("obstacle_photos", "0")
    while (WRITE, [10663]) not in vacuum.sent:
        await camera.tick(0.1)

    entry = camera.simulated.entry
    assert await camera.hass.config_entries.async_reload(entry.entry_id)
    await camera.hass.async_block_till_done()

    assert await answer == TIMEOUT
    # The robot was not asked again, and core shows the old word at each poll.
    assert vacuum.sent.count(READ) == 1
    for _ in range(3):
        assert photos_stay_off(camera)
        await camera.poll()
        await camera.tick(20)
    assert photos_stay_off(camera)


async def held(camera: Camera) -> None:
    """Pet care is off; core's word is the old one."""
    camera.vacuum.camera_write = "word"
    answer, _ = await camera.change("pet_care", "0")
    assert answer == OK
    assert camera.values() == "10110"


async def test_the_hold_ends_with_the_first_update_after_two_minutes(
    camera: Camera,
) -> None:
    """Also of a vacuum without clean records or any other change of ours."""
    await held(camera)

    await camera.tick(30)
    await camera.push()
    assert camera.values() == "10110"

    entry = camera.simulated.entry
    assert await camera.hass.config_entries.async_reload(entry.entry_id)
    await camera.hass.async_block_till_done()
    assert camera.values() == "10110"

    await camera.tick(80)
    await camera.push()
    assert camera.values() == "10110"

    # Time alone ends nothing; the next update does, a push too.
    await camera.tick(12)
    assert camera.values() == "10110"
    await camera.push()
    assert camera.values() == "11111"
    assert camera.told("no longer held: core did not show them in 120 s") == 1


async def test_core_with_the_held_word_ends_the_hold(camera: Camera) -> None:
    await held(camera)

    camera.robot_has(11685)
    await camera.poll()
    assert camera.told("no longer held: core shows the same") == 1
    assert camera.values() == "10110"

    # The old word after that is a change made in the app.
    camera.robot_has(ALL_ON)
    await camera.poll()
    assert camera.values() == "11111"


async def test_the_next_change_replaces_the_hold(camera: Camera) -> None:
    await held(camera)
    # The robot's status has the word by now, and core did not ask.
    camera.robot_has(11685)

    camera.vacuum.camera_write = "word"
    answer, sent = await camera.change("fill_light", "0")

    assert answer == OK
    # Built on what the robot told now.
    assert sent[2] == (WRITE, [11685 | 16])
    assert camera.values() == "10010"
    # Core may show the word read before this write too: no news.
    await camera.poll()
    assert camera.values() == "10010"


async def test_a_failed_core_update_ends_no_hold(camera: Camera) -> None:
    await held(camera)
    await camera.tick(130)

    camera.simulated.coordinator.async_set_update_error(RuntimeError("gone"))
    assert camera.told("no longer held") == 0

    await camera.poll()
    assert camera.told("no longer held") == 1


@pytest.mark.parametrize("ends", ["a new word", "the time"])
async def test_a_held_word_does_not_stay_busy(camera: Camera, ends: str) -> None:
    camera.robot_has(WAITS_FOR_PRESS)
    answer, _ = await camera.change("pet_care", "0")
    assert answer == refused("camera_busy")
    assert {why for _, why in camera.rows().values()} == {"camera_busy"}

    # The press came or not: the robot has the word that core still shows.
    camera.robot_has(ALL_ON)
    await camera.poll()
    assert {why for _, why in camera.rows().values()} == {"camera_busy"}

    if ends == "a new word":
        camera.robot_has(ALL_ON & ~LIVE_VIDEO)
        await camera.poll()
    else:
        await camera.tick(120)
        await camera.push()
    assert {why for _, why in camera.rows().values()} == {None}


async def test_a_hold_that_cannot_be_followed_never_raises_into_core(
    camera: Camera, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> None:
        raise RuntimeError("private")

    monkeypatch.setattr(camera.manager.source, "follow_camera_status", broken)
    await camera.push()
    assert camera.told("no longer held: not known: RuntimeError") == 1
    assert camera.values() == "11111"


@pytest.mark.parametrize(
    "simulated_vacuum",
    [lambda vacuum: (vacuum.with_settings(), vacuum.with_camera())],
    indirect=True,
)
async def test_the_collisions_follow(
    camera: Camera, subscribe: Callable[[str], Awaitable[Subscription]]
) -> None:
    live = await subscribe("subscribe_live")

    def row(payload: dict[str, Any], group: str, key: str) -> dict[str, Any]:
        rows = payload["device_settings"][group]["rows"]
        [found] = [row for row in rows if row["key"] == key]
        return found

    first = await live.until(lambda _: True, "the first payload")
    assert row(first, "floor", "collision")["blocked"] is None

    answer, _ = await camera.change("obstacle_recognition", "0")
    assert answer == OK

    # The first push with the recognition off.
    pushed = await live.until(
        lambda p: row(p, "camera", "obstacle_recognition")["value"] == "0", "it is off"
    )
    assert row(pushed, "floor", "collision")["blocked"] == "recognition_off"


# The simulated vacuum itself


@pytest.mark.parametrize("params", [[], [1, 2], 1, {"status": 1}, [True], ["1"]])
def test_the_simulated_robot_takes_only_one_number(params: Any) -> None:
    vacuum = SimulatedVacuum().with_camera()
    with pytest.raises(RobotError):
        vacuum.custom_handlers[WRITE](params)
    assert (vacuum.camera_word, vacuum.status.camera_status) == (ALL_ON, ALL_ON)


@pytest.mark.parametrize(
    ("write", "word", "status"),
    [("both", 1, 1), ("word", 1, ALL_ON), ("none", ALL_ON, ALL_ON)],
)
def test_what_a_write_changes_on_the_simulated_robot(
    write: Any, word: int, status: int
) -> None:
    vacuum = SimulatedVacuum().with_camera()
    vacuum.camera_write = write
    assert vacuum.custom_handlers[WRITE]([1]) == ["ok"]
    assert (vacuum.camera_word, vacuum.status.camera_status) == (word, status)
