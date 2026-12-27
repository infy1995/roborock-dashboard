"""What the answers of ``map_drawing`` and ``record_drawing`` are made of.

That of the current map is all of one core update, that of a record all of its file.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from functools import cached_property
from typing import Literal

from .live import DrawnMap
from .parsing import (
    BlockType,
    MapDrawing,
    MapFile,
    MapObstacle,
    MapObstacles,
    MapPoint,
    MapRooms,
    build_map_rooms,
    grid_of,
    read_layers_drawing,
    split_map_file,
)

# Why there is no drawing of the map: a rotated one, no current map or none of its
# bytes, a file without a grid, or one that cannot be read.
type MapDrawingReason = Literal["rotated", "no_map", "no_grid", "unreadable"]
# And none of the map of a record: nothing kept that could be drawn, a rotated map, or a
# file that cannot be read.
type RecordDrawingReason = Literal["no_data", "rotated", "unreadable"]

# A clean of zones, and the way to a place that the robot was sent to.
type MapJob = Literal["zones", "target"]

_VERSION_BYTES = 8


@dataclass(frozen=True)
class MapDrawingNone:
    """That there is no drawing of the map, and why."""

    reason: MapDrawingReason | RecordDrawingReason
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
        drawing: MapDrawing,
        rooms: MapRooms | None,
        obstacles: MapObstacles | None,
        task_rooms: tuple[int, ...] | None,
        job: MapJob | None = None,
    ) -> MapView:
        """Return the view of a map that the robot tells.

        ``job``: the one that runs, if its zones or its target are to be shown.
        """
        pins = () if obstacles is None else obstacles.obstacles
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


@dataclass(frozen=True)
class RecordOf:
    """What the history and the kept picture say of a record, for its drawing."""

    # The flag of its map; the answer does not tell it.
    flag: int
    is_patrol: bool
    # Whether its clean was of zones or of rooms: else the map may still have those of
    # an earlier one.
    of_zones: bool
    of_rooms: bool
    pins: tuple[MapObstacle, ...] = field(repr=False)


def record_view(data: bytes, record: RecordOf) -> MapView:
    """Return the view of a record's map out of its layer file.

    Without the robot's place the file of a clean is from before 0.22.0, which kept no
    plan; a patrol had no file then. Works out all of the answer, so it belongs in a
    thread; it never raises.
    """
    if not data:
        return MapView(MapDrawingNone("no_data"))
    try:
        layers = split_map_file(data)
        if not record.is_patrol and layers.find(BlockType.ROBOT) is None:
            return MapView(MapDrawingNone("no_data"))
        return _view_of_layers(layers, record)
    except Exception as err:
        # Only the type: a message could hold what is in the file.
        return MapView(MapDrawingNone("unreadable", type(err).__name__))


def _view_of_layers(layers: MapFile, record: RecordOf) -> MapView:
    drawing = read_layers_drawing(layers, record.flag)
    # Packed here: it takes the longest.
    _ = drawing.packed
    grid, removed = grid_of(layers)
    rooms = build_map_rooms(grid, record.flag, removed)
    there = {label.id for label in rooms.labels}
    task_rooms = tuple(sorted((drawing.task_rooms or frozenset()) & there))
    return MapView(
        drawing,
        rooms=rooms,
        pins=record.pins,
        task_rooms=(task_rooms or None) if record.of_rooms else None,
        task_zones=drawing.task_zones if record.of_zones else None,
    )
