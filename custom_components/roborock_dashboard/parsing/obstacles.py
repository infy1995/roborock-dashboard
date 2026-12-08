"""The obstacles of the maps that the robot took a photo of."""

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
            photo_id = obstacle.details.photo_name
            if not isinstance(photo_id, str) or not photo_id:
                continue
            # ``type`` rather than ``isinstance``: a boolean is not a code.
            code = obstacle.details.type
            code = code if type(code) is int else None
            accuracy = _accuracy(code, obstacle.details.confidence_level)
            refs.setdefault(photo_id, ObstaclePhotoRef(photo_id, code, accuracy))
    return list(refs.values())
