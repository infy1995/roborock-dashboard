"""What the answer of ``map_drawing`` is made of, all of one core update."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from functools import cached_property
from typing import Literal

from .live import DrawnMap
from .parsing import MapDrawing, MapObstacle, MapObstacles, MapPoint, MapRooms

# Why there is no drawing of the map: a rotated one, no current map or none of its
# bytes, a file without a grid, or one that cannot be read.
type MapDrawingReason = Literal["rotated", "no_map", "no_grid", "unreadable"]

# A clean of zones, and the way to a place that the robot was sent to.
type MapJob = Literal["zones", "target"]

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
    # Of the job that runs now: the drawing has those of the last one, too.
    task_zones: tuple[tuple[MapPoint, ...], ...] | None = field(
        default=None, repr=False
    )
    target: MapPoint | None = field(default=None, repr=False)

    @classmethod
    def of(
        cls,
        drawing: MapDrawing | MapDrawingNone,
        rooms: MapRooms | None,
        obstacles: MapObstacles | None,
        task_rooms: tuple[int, ...] | None,
        job: MapJob | None = None,
    ) -> MapView:
        """Return the view of a map that the robot tells.

        ``job``: the one that runs, if its zones or its target are to be shown.
        """
        pins = () if obstacles is None else obstacles.obstacles
        zones = target = None
        if isinstance(drawing, MapDrawing):
            zones = drawing.task_zones if job == "zones" else None
            target = drawing.target if job == "target" else None
        return cls(drawing, False, rooms, pins, task_rooms, zones, target)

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
            self.task_zones
            and [[(one.x, one.y) for one in zone] for zone in self.task_zones],
            self.target and (self.target.x, self.target.y),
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
