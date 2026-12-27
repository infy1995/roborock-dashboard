"""What the answer of ``map_drawing`` is made of, all of one core update."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from functools import cached_property
from typing import Literal

from .live import DrawnMap
from .parsing import MapDrawing, MapObstacle, MapObstacles, MapRooms

# Why there is no drawing of the map: a rotated one, no current map or none of its
# bytes, a file without a grid, or one that cannot be read.
type MapDrawingReason = Literal["rotated", "no_map", "no_grid", "unreadable"]

_VERSION_BYTES = 8


@dataclass(frozen=True)
class MapDrawingNone:
    """That there is no drawing of the map, and why."""

    reason: MapDrawingReason
    # The type of an error of ours, for the log.
    error: str | None = None


@dataclass(frozen=True)
class MapView:
    """The whole map as one core update left it: the drawing and what goes on it.

    The manager replaces it in one go, so an answer never mixes two updates (two
    floors), also when something else in an update fails.
    """

    drawing: MapDrawing | MapDrawingNone = MapDrawingNone("no_map")
    # Only the plan of the last map told, for a patrol: with nothing on it.
    held: bool = False
    rooms: MapRooms | None = field(default=None, repr=False)
    pins: tuple[MapObstacle, ...] = field(default=(), repr=False)
    task_rooms: tuple[int, ...] | None = field(default=None, repr=False)

    @classmethod
    def of(
        cls,
        drawing: MapDrawing | MapDrawingNone,
        rooms: MapRooms | None,
        obstacles: MapObstacles | None,
        task_rooms: tuple[int, ...] | None,
    ) -> MapView:
        """Return the view of a map that the robot tells."""
        pins = () if obstacles is None else obstacles.obstacles
        return cls(drawing, False, rooms, pins, task_rooms)

    @cached_property
    def version(self) -> str | None:
        """What names the whole answer; ``None`` without a drawing.

        Another one whenever anything of the answer is: the version of the drawing
        follows the map's bytes, and that of the rooms their names' places.
        """
        if isinstance(self.drawing, MapDrawingNone):
            return None
        parts = [
            self.drawing.version,
            self.held,
            None if self.rooms is None else self.rooms.version,
            [[pin.key, pin.x, pin.y] for pin in self.pins],
            self.task_rooms,
        ]
        return hashlib.blake2b(
            json.dumps(parts).encode(), digest_size=_VERSION_BYTES
        ).hexdigest()

    @property
    def drawn(self) -> DrawnMap | None:
        """What the live push says of it."""
        if isinstance(self.drawing, MapDrawingNone) or self.version is None:
            return None
        return DrawnMap(self.version, self.drawing.map)
