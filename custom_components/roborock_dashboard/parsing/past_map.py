"""The map of a past clean: its picture and where its obstacles are on it."""

from dataclasses import dataclass, field
from typing import Any

from .obstacles import MapObstacles, is_rotated_map, map_obstacles
from .patrol_photos import PatrolPoint


class PastMapUnavailable(Exception):
    """The robot's answer holds no map to keep.

    ``reason`` is ``empty`` (no picture) or ``unparseable`` (the answer could not
    be read as a map). The message is the reason and never what the robot sent.
    """

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class PastMap:
    """The picture of a past clean's map and the obstacles placed on it."""

    # The rendered picture, in PNG format.
    png: bytes
    # ``None`` when none can be placed, as on a rotated map.
    obstacles: MapObstacles | None
    # The layer file cut from the same answer (``cut_layers``): ``b""`` when it
    # held none of the layers, ``None`` when it was not cut or the cut failed.
    # Never shown in a repr: it is the route of a clean.
    layers: bytes | None = field(default=None, repr=False)
    # Why the cut failed (an error type), for the log; ``None`` otherwise.
    layers_error: str | None = field(default=None, compare=False)
    # The places with photos of a patrol's map (``read_patrol_points``).
    patrol_points: tuple[PatrolPoint, ...] = field(default=(), repr=False)


def past_map_from_content(content: Any, *, other_dock: bool = False) -> PastMap:
    """Return the ``PastMap`` of the library's parsed ``MapContent``.

    Raises ``PastMapUnavailable("empty")`` without a picture. ``other_dock``: as
    for ``map_obstacles``.
    """
    png = content.image_content
    if not png:
        raise PastMapUnavailable("empty")
    if is_rotated_map(content):
        return PastMap(png, None)
    return PastMap(png, map_obstacles(content, other_dock=other_dock))
