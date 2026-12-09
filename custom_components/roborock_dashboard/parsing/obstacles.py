"""The obstacles of the maps: where they are and which have a photo."""

import hashlib
import math
from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any


@dataclass(frozen=True)
class ObstaclePhotoRef:
    """One obstacle of a map that has a photo."""

    # The robot's id of the photo: never stored, never logged (nor in the repr).
    photo_id: str = field(repr=False)
    # The obstacle type of the map.
    code: int | None
    # How sure the robot was of that type, in whole percent.
    accuracy: int | None = None


@dataclass(frozen=True)
class MapObstacle:
    """One obstacle of a map, placed on its picture."""

    # The robot's id of the photo: never stored, never logged (nor in the repr).
    photo_id: str | None = field(repr=False)
    # ``photo_uid(photo_id)``.
    uid: str | None
    # What names the obstacle, also without a photo: ``uid``, else a hash of the
    # robot's own place and type, which stays while the picture grows.
    key: str
    code: int | None
    accuracy: int | None
    # Fractions of the picture's width and height, from its top left corner.
    x: float
    y: float


@dataclass(frozen=True)
class SkippedObstacles:
    """How many obstacles of a map's list got no icon, by the reason."""

    ignored: int = 0
    near_dock: int = 0
    outside: int = 0
    duplicate: int = 0
    # How close to the dock "near" was, in the robot's units.
    dock_radius: int = 300


@dataclass(frozen=True)
class MapObstacles:
    """The obstacles of one map and the size of its picture in pixels."""

    width: int
    height: int
    obstacles: tuple[MapObstacle, ...]
    # For the log: a change of these alone is no change of what is shown.
    skipped: SkippedObstacles = field(default=SkippedObstacles(), compare=False)


def photo_uid(photo_id: str) -> str:
    """Return our id of a photo; the robot's own id is never kept."""
    return hashlib.sha256(photo_id.encode()).hexdigest()[:20]


# As the app: no icon this close to the dock, in the robot's units, and farther
# out where the dock is more than the plain charging one.
_NEAR_DOCK = 300
_NEAR_OTHER_DOCK = 600


# The unnamed obstacles, for which the app shows no accuracy.
_NO_ACCURACY = (18, 42)
# The highest accuracy, in percent.
MAX_ACCURACY = 100


# The obstacle type of a map as a translation key; other types have none.
OBSTACLE_KEYS: Mapping[int, str] = MappingProxyType(
    {
        0: "wire",
        1: "pet_waste",
        2: "shoe",
        3: "pedestal",
        4: "pedestal",
        5: "power_strip",
        9: "scale",
        10: "fabric",
        18: "obstacle",
        25: "dustpan",
        26: "crossbar_furniture",
        27: "crossbar_furniture",
        34: "fabric",
        42: "obstacle",
        48: "cords",
        # The app names both "Pet": the robot does not tell a cat from a dog reliably.
        49: "pet",
        50: "pet",
        51: "curled_fabric",
        54: "floor_mirror",
        65: "green_plant",
        66: "curled_fabric",
        67: "hanger",
        69: "plastic_bag",
        70: "carryout_bag",
        81: "card",
    }
)


def obstacle_type(code: int | None) -> str:
    """Return the translation key of an obstacle type, known or not."""
    return "obstacle" if code is None else OBSTACLE_KEYS.get(code, "unknown")


def _code(value: Any) -> int | None:
    # ``type`` rather than ``isinstance``: a boolean is not a code.
    return value if type(value) is int else None


def _photo_id(value: Any) -> str | None:
    return value if isinstance(value, str) and value else None


def _accuracy(code: int | None, confidence: Any) -> int | None:
    """Return the map's confidence cut to whole percent, if it is one."""
    if code in _NO_ACCURACY or type(confidence) not in (int, float):
        return None
    # The library gives 0 when the robot sent none; NaN fails both comparisons.
    return int(confidence) if 1 <= confidence <= MAX_ACCURACY else None


def obstacle_photo_refs(
    map_contents: Mapping[int, Any] | None,
) -> list[ObstaclePhotoRef]:
    """Return the photos of all maps, ignored obstacles too, each id once.

    ``map_contents`` holds the library's ``MapContent`` per map flag.
    """
    refs: dict[str, ObstaclePhotoRef] = {}
    for content in (map_contents or {}).values():
        map_data = content.map_data
        if map_data is None:
            continue
        for obstacle in (
            *(map_data.obstacles_with_photo or ()),
            *(map_data.ignored_obstacles_with_photo or ()),
        ):
            photo_id = _photo_id(obstacle.details.photo_name)
            if photo_id is None:
                continue
            code = _code(obstacle.details.type)
            accuracy = _accuracy(code, obstacle.details.confidence_level)
            refs.setdefault(photo_id, ObstaclePhotoRef(photo_id, code, accuracy))
    return list(refs.values())


def is_rotated_map(content: Any) -> bool:
    """Whether the picture of a ``MapContent`` is turned, so nothing is placed."""
    image = getattr(content.map_data, "image", None)
    return image is not None and image.dimensions.rotation != 0


def _first_list(preferred: Any, other: Any) -> Any:
    """The list with photos if the map has it, else the other one, as the app."""
    return (other if preferred is None else preferred) or ()


def _one_byte(code: Any) -> Any:
    # The app reads the type of an ignored obstacle as one byte, the library as
    # two.
    return code & 0xFF if type(code) is int else code


def _is_ignored(item: Any, ignored: set[tuple[Any, Any, Any]]) -> bool:
    """Whether an obstacle is one the user ignored, by its place and type."""
    # As the ignored ones are kept.
    code = _one_byte(item.details.type)
    # An ignored entry of the old form has no type: the place decides.
    return (item.x, item.y, code) in ignored or (item.x, item.y, None) in ignored


def _near_dock(item: Any, charger: Any, radius: int) -> bool:
    # A charger without a place (also at 0) says nothing about what is near.
    if charger is None or not (charger.x and charger.y):
        return False
    return math.hypot(item.x - charger.x, item.y - charger.y) <= radius


def map_obstacles(content: Any, *, other_dock: bool = False) -> MapObstacles | None:
    """Return the obstacles to show on the picture of one ``MapContent``.

    Without those the user ignored, those near the dock and those outside the
    picture, each ``key`` once. ``other_dock``: the robot's dock is more than the
    plain charging one, which hides more around it. ``None`` without a picture
    to place them on, also a rotated one.
    """
    map_data = content.map_data
    image = getattr(map_data, "image", None)
    if image is None or image.is_empty or is_rotated_map(content):
        return None
    dimensions = image.dimensions
    width = int(dimensions.width * dimensions.scale)
    height = int(dimensions.height * dimensions.scale)
    if width <= 0 or height <= 0:
        return None
    ignored = {
        (item.x, item.y, _one_byte(item.details.type))
        for item in _first_list(
            map_data.ignored_obstacles_with_photo, map_data.ignored_obstacles
        )
    }
    radius = _NEAR_OTHER_DOCK if other_dock else _NEAR_DOCK
    skipped: Counter[str] = Counter()
    found: dict[str, MapObstacle] = {}
    for item in _first_list(map_data.obstacles_with_photo, map_data.obstacles):
        if _is_ignored(item, ignored):
            skipped["ignored"] += 1
            continue
        if _near_dock(item, map_data.charger, radius):
            skipped["near_dock"] += 1
            continue
        point = dimensions.to_img(item)
        x, y = point.x / width, point.y / height
        if not (0 <= x <= 1 and 0 <= y <= 1):
            skipped["outside"] += 1
            continue
        code = _code(item.details.type)
        photo_id = _photo_id(item.details.photo_name)
        uid = None if photo_id is None else photo_uid(photo_id)
        place = f"{item.x},{item.y},{code}".encode()
        key = uid or hashlib.sha256(place).hexdigest()[:16]
        if key in found:
            skipped["duplicate"] += 1
            continue
        accuracy = _accuracy(code, item.details.confidence_level)
        found[key] = MapObstacle(
            photo_id, uid, key, code, accuracy, round(x, 4), round(y, 4)
        )
    return MapObstacles(
        width,
        height,
        tuple(found.values()),
        SkippedObstacles(**skipped, dock_radius=radius),
    )
