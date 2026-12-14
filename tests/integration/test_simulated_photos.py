"""Obstacles, their photos and the maps of past cleans on the simulated vacuum.

The house's map (`tests.sim.house.HOUSE`) holds obstacles, most with a photo
that the simulated robot draws (`tests.sim.photos`). Core's real Roborock
integration parses the map; ours places the obstacles on core's picture, asks
the robot for a photo on a tap or, with saving on, for each in turn, and keeps
the map of a finished clean. These tests read what a card reads, through the
websocket API and the HTTP views, and pin the cases of the pins that the
card's browser tests draw (card/e2e/obstacles.spec.ts) on the live fractions,
before any browser sees them.
"""

from __future__ import annotations

import io
import itertools
import math
import re
from collections.abc import Awaitable
from http import HTTPStatus
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from PIL import Image

from custom_components.roborock_dashboard.const import (
    CONF_KEEP_PAST_MAPS,
    CONF_SAVE_PHOTOS,
)
from custom_components.roborock_dashboard.parsing.obstacles import (
    obstacle_type,
    photo_uid,
)
from tests.sim.core import Simulated
from tests.sim.house import (
    CELL_MM,
    FABRIC,
    HOUSE,
    KITCHEN,
    LIVING_ROOM,
    OFFICE,
    PET,
    PET_WASTE,
    PLANT,
    SHOE,
    WIRE,
    MapState,
    Obstacle,
)
from tests.sim.photos import drawn_jpeg
from tests.sim.script import RoomSettings, Script
from tests.sim.vacuum import SimulatedVacuum
from tests.sim.websocket import within

pytestmark = pytest.mark.timeout(30)


@pytest.fixture
def hass_config_dir(tmp_path: Path) -> str:
    # The files of saved photos and kept maps go here, their index into the
    # test's own storage: a folder shared by the tests would hold files of an
    # earlier test without their index (the `simulated` fixture checks it).
    return str(tmp_path)


@pytest.fixture
def simulated_vacuum(request: pytest.FixtureRequest) -> SimulatedVacuum:
    """The robot; its status says the camera and obstacle photos are on (3457).

    A test sets the status's ``camera_status`` with an indirect parameter.
    """
    vacuum = SimulatedVacuum()
    if hasattr(request, "param"):
        vacuum.status.camera_status = request.param
    return vacuum


SETTINGS = RoomSettings(fan_power=3, water_level=2, route=1)
SAVING = pytest.mark.parametrize("simulated_options", [{CONF_SAVE_PHOTOS: True}])

# Core draws a cell of the map as 4 x 4 pixels (MAP_SCALE of its roborock
# integration) and crops nothing.
MAP_SCALE = 4

CARD = Path(__file__).resolve().parents[2] / "card" / "src" / "ui"


def card_constants(file: str, *names: str) -> dict[str, float]:
    """Read numeric constants of the card's source, as `A = 1;` or `A = 1 / B;`.

    A later constant may divide by an earlier one. Fails naming one not found.
    """
    source = (CARD / file).read_text(encoding="utf-8")
    found: dict[str, float] = {}

    def value(term: str) -> float:
        return found[term] if term in found else float(term)

    for name in names:
        match = re.search(
            rf"^(?:export )?const {name} = ([\w.]+)(?: / ([\w.]+))?;$",
            source,
            re.MULTILINE,
        )
        assert match, f"card/src/ui/{file} has no constant {name} of this form"
        number = value(match[1])
        found[name] = number / value(match[2]) if match[2] else number
    return found


# The pins of the card: a pin is OF_MAP of the box the whole map is fitted in,
# which is the map as drawn divided by INSET, from NARROWEST to WIDEST px; its
# head is HEAD of its width above its tip; two markers nearer than a pin's
# width are one marker (cluster.ts); the map zooms in up to MAX_SCALE.
_PIN = card_constants("obstacles.tsx", "NARROWEST", "WIDEST", "OF_MAP", "HEAD")
_ZOOM = card_constants("zoom.ts", "INSET", "MAX_SCALE")
NARROWEST, WIDEST, OF_MAP, HEAD = (
    _PIN[k] for k in ("NARROWEST", "WIDEST", "OF_MAP", "HEAD")
)
INSET, MAX_SCALE = _ZOOM["INSET"], _ZOOM["MAX_SCALE"]
# Widths of the map as drawn, in pixels: a phone, the card's narrow layouts and
# the panel view of the e2e widths (card/e2e/widths.ts, 1184 px). The pet and
# its waste become one marker whose middle is about 6 cells from the shoe, so
# the three are one pin up to about 1700 px, where the pin (56 px at most) gets
# too small for them.
SHOWN_WIDTHS = (320, 480, 640, 896, 1184)

# The obstacles with a photo, by its id.
PHOTOS = {o.photo_id: o for o in HOUSE.obstacles if o.photo_id is not None}


def fractions(obstacle: Obstacle) -> tuple[float, float]:
    """Where core's picture shows `obstacle`, as fractions from its top left.

    Rows of the map count from the south, those of the picture from the top.
    """
    column = obstacle.x / CELL_MM - HOUSE.left
    row = obstacle.y / CELL_MM - HOUSE.top
    return (
        round(column / HOUSE.width, 4),
        round((HOUSE.height - row - 1) / HOUSE.height, 4),
    )


def expected_item(obstacle: Obstacle) -> dict[str, Any]:
    """The item of the live payload for `obstacle`, without its `key`."""
    x, y = fractions(obstacle)
    uid = None if obstacle.photo_id is None else photo_uid(obstacle.photo_id)
    return {
        "id": uid,
        "type": obstacle_type(obstacle.kind),
        "code": obstacle.kind,
        "accuracy": obstacle.accuracy,
        "x": x,
        "y": y,
    }


def without_key(item: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in item.items() if k != "key"}


def pin_width(shown_width: float) -> float:
    return min(WIDEST, max(NARROWEST, shown_width / INSET * OF_MAP))


def markers(
    items: list[dict[str, Any]], shown_width: float, scale: float
) -> list[set[str]]:
    """The keys of each marker the card draws.

    A copy of the merge loop of card/src/ui/cluster.ts: the two closest markers
    nearer than a pin's width merge at their weighted mean, until none are.
    """
    width = shown_width * scale
    height = width * HOUSE.height / HOUSE.width
    reach = pin_width(shown_width)
    groups = [([item["key"]], item["x"], item["y"]) for item in items]
    while True:
        close = [
            (math.hypot((a[1] - b[1]) * width, (a[2] - b[2]) * height), i, j)
            for (i, a), (j, b) in itertools.combinations(enumerate(groups), 2)
        ]
        close = [c for c in close if c[0] < reach]
        if not close:
            return [set(keys) for keys, _, _ in groups]
        _, i, j = min(close)
        (keys, x, y), (other, ox, oy) = groups[i], groups[j]
        count = len(keys) + len(other)
        groups[i] = (
            keys + other,
            (x * len(keys) + ox * len(other)) / count,
            (y * len(keys) + oy * len(other)) / count,
        )
        del groups[j]


def by_id(items: list[dict[str, Any]], photo_id: str) -> dict[str, Any]:
    (item,) = [i for i in items if i["id"] == photo_uid(photo_id)]
    return item


def pixels(data: bytes) -> tuple[tuple[int, int], bytes]:
    with Image.open(io.BytesIO(data)) as image:
        return image.size, image.convert("RGB").tobytes()


async def ws_call(client: Any, message: dict[str, Any]) -> dict[str, Any]:
    """Send one websocket command and return its answer."""
    await client.send_json_auto_id(message)
    return await within(client.receive_json(), lambda: f"the answer to {message}")


async def live_obstacles(subscribe: Any) -> dict[str, Any]:
    live = await subscribe("subscribe_live")
    payload = await live.until(lambda p: p["obstacles"], "the obstacles on the map")
    obstacles: dict[str, Any] = payload["obstacles"]
    return obstacles


async def test_pins_on_the_live_map(
    hass: HomeAssistant, simulated: Simulated, subscribe: Any, hass_client: Any
) -> None:
    obstacles = await live_obstacles(subscribe)
    # Core's picture as it serves it, the size the pins are placed on.
    assert (obstacles["width"], obstacles["height"]) == (
        HOUSE.width * MAP_SCALE,
        HOUSE.height * MAP_SCALE,
    )
    response = await (await hass_client()).get(
        f"/api/image_proxy/{simulated.map_entity_id}"
    )
    assert response.status == HTTPStatus.OK
    size, _ = pixels(await response.read())
    assert size == (obstacles["width"], obstacles["height"])
    # Every obstacle of the house, in its order: none near the dock, outside
    # the picture or repeated.
    items = obstacles["items"]
    assert [without_key(i) for i in items] == [
        expected_item(o) for o in HOUSE.obstacles
    ]
    # A photo names its pin; an obstacle without one gets a hash of its place.
    assert [i["key"] for i in items[:-1]] == [i["id"] for i in items[:-1]]
    assert items[-1]["id"] is None
    assert len(items[-1]["key"]) == 16


async def test_pin_cases_survive_the_crop(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    subscribe: Any,
) -> None:
    """Guard the pin cases of the card's e2e specs on the live fractions.

    Three close pins, the top edge, the right edge and the moving pin
    (card/e2e/obstacles.spec.ts), as core crops and scales the picture.
    """
    live = await subscribe("subscribe_live")
    payload = await live.until(lambda p: p["obstacles"], "the obstacles on the map")
    items = payload["obstacles"]["items"]
    close = {by_id(items, i)["key"] for i in (PET, PET_WASTE, SHOE)}
    for shown in SHOWN_WIDTHS:
        # One pin holds the three close ones on the whole map; each other
        # obstacle has a pin of its own.
        whole = markers(items, shown, 1)
        assert close in whole, (shown, whole)
        assert len(whole) == len(items) - 2, (shown, whole)
        # Zoomed in as far as it goes, each has its own.
        assert len(markers(items, shown, MAX_SCALE)) == len(items), shown
        pin = pin_width(shown)
        height = shown * HOUSE.height / HOUSE.width
        # The plant's head stands out of the top of the map, and the fabric's
        # right half out of its right edge; no other pin does.
        top = [i["id"] for i in items if i["y"] * height < HEAD * pin]
        assert top == [photo_uid(PLANT)], shown
        right = [i["id"] for i in items if (1 - i["x"]) * shown < pin / 2]
        assert right == [photo_uid(FABRIC)], shown

    # The wire is seen again elsewhere during the next clean: the same pin, at
    # another place, far up the picture.
    wire = by_id(items, WIRE)
    script = Script(hass, simulated, freezer)
    await script.start([LIVING_ROOM], SETTINGS)
    simulated.vacuum.map_state.obstacles = HOUSE.moved()
    await script.enter(LIVING_ROOM)
    payload = await live.until(
        lambda p: p["obstacles"] and by_id(p["obstacles"]["items"], WIRE) != wire,
        "the wire at its other place",
    )
    moved = by_id(payload["obstacles"]["items"], WIRE)
    assert moved["key"] == wire["key"]
    assert (moved["x"], moved["y"]) == fractions(
        next(o for o in HOUSE.moved() if o.photo_id == WIRE)
    )
    assert wire["y"] - moved["y"] > 0.5
    # The others stay where they were.
    assert [i for i in payload["obstacles"]["items"] if i["id"] != wire["id"]] == [
        i for i in items if i["id"] != wire["id"]
    ]
    # With saving off, nothing asked the robot for a photo on its own.
    assert not {"get_photo", "get_camera_status"} & {
        m for m, _ in simulated.vacuum.sent
    }


async def test_tap_fetches_a_photo(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    hass_ws_client: Any,
    hass_client: Any,
) -> None:
    await Script(hass, simulated, freezer).settle()
    client = await hass_ws_client(hass)
    entity_id = simulated.vacuum_entity_id
    answer = await ws_call(
        client,
        {
            "type": "roborock_dashboard/obstacle_photo",
            "entity_id": entity_id,
            "uid": photo_uid(PET),
        },
    )
    assert answer["success"], answer
    url = answer["result"]["url"]
    # A signed link.
    assert "authSig=" in url.partition("?")[2], url
    # Served by our photo view, from memory: the robot's drawing.
    response = await (await hass_client()).get(url)
    assert response.status == HTTPStatus.OK
    assert pixels(await response.read()) == pixels(drawn_jpeg(PET))
    # Two requests: the key, then the large photo; no question whether the
    # robot takes photos.
    vacuum = simulated.vacuum
    asked = [(m, p) for m, p in vacuum.sent if m in ("get_random_pkey", "get_photo")]
    assert [m for m, _ in asked] == ["get_random_pkey", "get_photo"]
    assert asked[1][1]["data_filter"] == {"img_id": PET, "type": 0}
    assert "get_camera_status" not in [m for m, _ in vacuum.sent]
    # Saving is off: nothing is saved.
    photos = await ws_call(
        client, {"type": "roborock_dashboard/photos", "entity_id": entity_id}
    )
    assert photos["result"]["saving"] is False
    assert photos["result"]["photos"] == []


@SAVING
async def test_saving_photos_during_a_clean(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    subscribe: Any,
) -> None:
    saved = await subscribe("subscribe_photos")
    vacuum = simulated.vacuum
    script = Script(hass, simulated, freezer)
    # What the robot was asked in each step of the clean.
    steps: list[list[str]] = []

    async def step(action: Awaitable[None]) -> None:
        before = len(vacuum.sent)
        await action
        steps.append([m for m, _ in vacuum.sent[before:]])

    await step(script.start([KITCHEN, LIVING_ROOM], SETTINGS))
    await step(script.wash_mop())
    for room in (KITCHEN, LIVING_ROOM):
        await step(script.enter(room))
        await step(script.room_done(room))
    # Every photo came while the clean ran, one in each message.
    counts: list[int] = []
    payload = await saved.until(
        lambda p: counts.append(len(p["photos"])) or counts[-1] == len(PHOTOS),
        "every photo saved",
    )
    assert counts == list(range(len(PHOTOS) + 1)), counts
    assert {(p["uid"], p["code"], p["accuracy"]) for p in payload["photos"]} == {
        (photo_uid(photo_id), o.kind, o.accuracy) for photo_id, o in PHOTOS.items()
    }
    # Asked once each, the robot's key just before each photo; whether the robot
    # takes photos is read from core's status, so it is not asked.
    methods = [m for m, _ in vacuum.sent]
    asked = [p["data_filter"]["img_id"] for m, p in vacuum.sent if m == "get_photo"]
    assert sorted(asked) == sorted(PHOTOS)
    for index, method in enumerate(methods):
        if method == "get_photo":
            assert index > 0
            assert methods[index - 1] == "get_random_pkey"
    assert "get_camera_status" not in methods
    # In each core update the live read comes before the photos: a step may hold
    # more than one update (each starts with core's `get_status`), and the first
    # photo may go before the clean has started. (No history request is due
    # while this clean runs: the robot has no record yet.)
    reads = {"get_rt_clean_detail", "get_clean_detail", "get_clean_record"}
    for sent in steps:
        photo_asked = False
        for method in sent:
            if method == "get_status":
                photo_asked = False
            elif method == "get_random_pkey":
                photo_asked = True
            elif method in reads:
                assert not photo_asked, sent
    assert any(
        "get_rt_clean_detail" in sent and "get_photo" in sent for sent in steps
    ), steps


@SAVING
@pytest.mark.parametrize("simulated_vacuum", [None], indirect=True)
async def test_a_status_without_a_camera_status_asks_the_robot(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    subscribe: Any,
) -> None:
    saved = await subscribe("subscribe_photos")
    vacuum = simulated.vacuum
    script = Script(hass, simulated, freezer)
    await script.start([KITCHEN], SETTINGS)
    await script.enter(KITCHEN)
    await saved.until(lambda p: p["photos"], "a photo saved")
    methods = [m for m, _ in vacuum.sent]
    # Core's status has no camera status: the question is the fallback, once,
    # before the first photo.
    assert methods.count("get_camera_status") == 1
    assert methods.index("get_camera_status") < methods.index("get_photo")


@pytest.mark.parametrize(
    "simulated_options", [{}, {CONF_KEEP_PAST_MAPS: False}], ids=["kept", "off"]
)
async def test_past_map_after_a_clean(
    hass: HomeAssistant,
    simulated: Simulated,
    freezer: FrozenDateTimeFactory,
    hass_ws_client: Any,
    hass_client: Any,
) -> None:
    # Connected now: its access token would expire during the cleans.
    client = await hass_ws_client(hass)
    # A clean before, so that the robot lists one when the next ends.
    await Script(hass, simulated, freezer).clean([OFFICE], SETTINGS)
    record_id = await Script(hass, simulated, freezer).clean(
        [KITCHEN, LIVING_ROOM], SETTINGS
    )
    sent = simulated.vacuum.sent
    answer = await ws_call(
        client,
        {
            "type": "roborock_dashboard/record_map",
            "entity_id": simulated.vacuum_entity_id,
            "record_id": record_id,
            "fetch": False,
        },
    )
    assert answer["success"], answer
    past = answer["result"]
    if CONF_KEEP_PAST_MAPS in simulated.entry.options:
        # "Keep maps of past cleans" off: nothing is asked or kept.
        assert "get_clean_record_map" not in [m for m, _ in sent]
        assert past == {"status": "unavailable", "reason": "saving off"}
        return
    assert ("get_clean_record_map", {"start_time": record_id}) in sent
    assert past["status"] == "ready"
    obstacles = past["obstacles"]
    # The pins of the clean's map. None asks the robot for a photo (`id`), and
    # none is saved (`photo_url`), but each photo has its uid.
    items = obstacles["items"]
    assert all(i["id"] is None and i["photo_url"] is None for i in items)
    assert [
        {
            **{k: i[k] for k in ("type", "code", "accuracy", "x", "y")},
            "id": i["photo_uid"],
        }
        for i in items
    ] == [expected_item(o) for o in HOUSE.obstacles]
    response = await (await hass_client()).get(past["url"])
    assert response.status == HTTPStatus.OK
    data = await response.read()
    assert data.startswith(b"\x89PNG")
    size, _ = pixels(data)
    assert size == (obstacles["width"], obstacles["height"])
    # The map of that clean, with its path, as the library draws it; not the
    # house without one, which the robot answers for a clean it keeps no map of.
    converter = simulated.coordinator.properties_api.map_content.converter

    async def drawn(state: MapState) -> tuple[tuple[int, int], bytes]:
        content = await converter.async_parse_map_content(HOUSE.map_bytes(state))
        return pixels(content.image_content)

    assert pixels(data) == await drawn(simulated.vacuum.past_maps[record_id])
    assert pixels(data) != await drawn(MapState())
