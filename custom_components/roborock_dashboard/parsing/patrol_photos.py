"""The photos of a patrol: where it took them, and the answer to asking for them.

The map file of a patrol names its places with photos in two blocks, one of a video
patrol and one of a search for a pet. The robot is asked for the photos of one place
at a time, by the patrol's task and the place, and answers with all of them in one
body. Layouts were compared with the app plugin; a search for a pet with one photo was
also seen on a robot.

Nothing here logs or echoes what the robot sent. A block or an answer that does not
fit gives no places or no photos, never an error.
"""

import struct
from dataclasses import dataclass, field
from typing import Final

from .map_file import MapBlock, MapFileParseError, split_map_file

# The most places taken from one map, and the most photos of one place.
MAX_PATROL_POINTS: Final = 50
MAX_POINT_PHOTOS: Final = 8

# The blocks of the places of a video patrol and of a search for a pet.
_VIDEO_POINTS = 37
_PET_POINTS = 38
# Both headers go on with the id of the patrol's task after the fixed 8 bytes, where
# other blocks count their records; only that of a video patrol counts them after it.
_TASK_ID = slice(8, 12)
_VIDEO_COUNT = slice(12, 16)
# A record: x, y, how it ended, how many photos, then the robot's names of the photos
# (eight of 34 bytes or one of 32), which are not read.
_POINT = struct.Struct("<HHBB")
_VIDEO_POINT_SIZE = _POINT.size + 8 * 34
_PET_POINT_SIZE = _POINT.size + 32

# The body of an answer: 12 bytes, then the photos one after the other.
_BODY_HEADER_SIZE = 12
# A photo: the size of its header, five numbers (the place, the size in pixels and the
# angle, which may all be 0), the length of the picture, and the picture.
_PHOTO = struct.Struct("<H10xI")
_JPEG_START = b"\xff\xd8\xff"
_JPEG_END = b"\xff\xd9"


@dataclass(frozen=True)
class PatrolPoint:
    """A place of a patrol with photos: what the robot is asked for them by.

    Never shown in a repr: it tells when the patrol was and where in the home.
    """

    task_id: int = field(repr=False)
    # In millimetres, as the robot sends them.
    x: int = field(repr=False)
    y: int = field(repr=False)
    # How many photos the robot said it took there, 1 to ``MAX_POINT_PHOTOS``.
    photos: int


def read_patrol_points(data: bytes) -> tuple[PatrolPoint, ...]:
    """Return the places with photos of a patrol's map file, in file order.

    At most ``MAX_PATROL_POINTS``. A file or a block that does not fit gives none, so
    that it never costs the map.
    """
    try:
        source = split_map_file(data)
    except MapFileParseError:
        return ()
    points = [
        *_points_of(source.find(_VIDEO_POINTS), _VIDEO_POINT_SIZE),
        *_points_of(source.find(_PET_POINTS), _PET_POINT_SIZE),
    ]
    return tuple(points[:MAX_PATROL_POINTS])


def _points_of(block: MapBlock | None, size: int) -> list[PatrolPoint]:
    """Return the places with photos of one block whose records have this size."""
    if block is None or len(block.header) < _TASK_ID.stop or len(block.payload) % size:
        return []
    count = len(block.payload) // size
    if block.type == _VIDEO_POINTS and (
        int.from_bytes(block.header[_VIDEO_COUNT], "little") != count
    ):
        return []
    task_id = int.from_bytes(block.header[_TASK_ID], "little")
    points = []
    for index in range(count):
        x, y, _, photos = _POINT.unpack_from(block.payload, index * size)
        if photos:
            points.append(PatrolPoint(task_id, x, y, min(photos, MAX_POINT_PHOTOS)))
    return points


def split_patrol_photos(body: bytes) -> tuple[bytes, ...]:
    """Return the pictures of an answer (already unpacked), at most the first few.

    A picture that is no whole JPEG is left out, and at a length that does not fit the
    reading stops: what came before it stays.
    """
    pictures: list[bytes] = []
    start = _BODY_HEADER_SIZE
    while len(pictures) < MAX_POINT_PHOTOS and start + _PHOTO.size <= len(body):
        header_size, length = _PHOTO.unpack_from(body, start)
        begin = start + header_size
        end = begin + length
        if header_size < _PHOTO.size or end > len(body):
            break
        picture = body[begin:end]
        if picture.startswith(_JPEG_START) and picture.endswith(_JPEG_END):
            pictures.append(picture)
        start = end
    return tuple(pictures)
