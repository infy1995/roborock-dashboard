"""The layers of a past clean's map: some blocks of its map file, kept as they came.

A layer file is a map file of its own: a new 20-byte header and only the blocks
of ``LAYER_BLOCKS``, in file order and byte for byte, but for the names of photos
(``_without_names``). It holds the route of a clean or patrol, the plan as it was then,
where a clean mopped and its dirt rectangles beside the picture kept of it, never an
obstacle or a photo. A file from before 0.22.0 has only the blocks 1, 2, 3, 6, 11, 17,
18 and 42, so it cannot be drawn; what a reader does not know it leaves alone.

Nothing here logs or echoes the bytes of a map.
"""

from typing import Final

from .map_blocks import DIRTY_NAMED_SIZE, DIRTY_SIZE, BlockType
from .map_file import MapBlock, MapFile, MapFileParseError, split_map_file

# The charger, the grid, the path, the clean zones, the selected rooms, the
# carpet and mopped flags, the mop path flags and the dirt rectangles. And of the plan:
# the robot, the no-go zones, the walls, the no-mop zones, the zones without a carpet,
# the drawn carpets, the floors, the furniture, the thresholds, the planks, the turned
# clean zones, the areas of the carpets, and the dirty places with a photo.
LAYER_BLOCKS: Final = frozenset(
    {1, 2, 3, 6, 11, 17, 18, 42} | {8, 9, 10, 12, 19, 22, 24, 25, 28, 32, 36, 39, 45}
)
# What the robot sends in the map of a patrol too, but of the cleans before it: the
# clean zones of both kinds, the four kinds of obstacles, the mop path flags and the
# dirty places of both kinds.
CLEAN_MARKS: Final = frozenset({6, 13, 14, 15, 16, 18, 36, 42, 45})
# And the selected rooms, which core's picture does not show.
_NOT_OF_A_PATROL = CLEAN_MARKS | {BlockType.SELECTED_ROOMS}
# The version of what a layer file holds; it is part of the file's name.
LAYERS_VERSION: Final = 1

_MAGIC = b"rr"
# The fixed file header: magic, header length, body length, major, minor,
# index and sequence.
_HEADER_SIZE = 20
# The header of a block that is a list: its fixed 8 bytes and the count.
_COUNTED_HEADER_SIZE = 12
# The bit of a carpet flag (block 17) that marks the mopped cells of the robot's map,
# not dirt. And the flag values without it (deleted to see whether any other is left).
_MOPPED_BIT = 0x04
_WITHOUT_MOPPED = bytes(value for value in range(256) if not value & _MOPPED_BIT)


def _without_names(block: MapBlock) -> bytes:
    """Return the bytes of a block, without the names of photos.

    Only the dirty places with a photo (block 45) have such names among what is kept:
    the last 16 bytes of each record, here zeros. ``b""``, so no block at all, when its
    records are not of the size that we know, its header counts others or has more than
    that count: a name could then stand anywhere.
    """
    if block.type != BlockType.DIRTY_PHOTOS:
        return block.header + block.payload
    count, odd = divmod(len(block.payload), DIRTY_NAMED_SIZE)
    # The type and the lengths, as in every block, and the count of a list.
    known = len(block.header) <= _COUNTED_HEADER_SIZE
    if odd or not known or block.count not in (None, count):
        return b""
    unnamed = bytes(DIRTY_NAMED_SIZE - DIRTY_SIZE)
    return block.header + b"".join(
        block.payload[start : start + DIRTY_SIZE] + unnamed
        for start in range(0, len(block.payload), DIRTY_NAMED_SIZE)
    )


def cut_layers(data: bytes, *, patrol: bool = False) -> bytes:
    """Return the layer file of a map file's bytes.

    That of a ``patrol`` has nothing of the cleans before it: no ``CLEAN_MARKS`` and no
    selected rooms. (The mopped flags stay in block 17, beside the cells that are
    removed from the map; see ``has_mopped``.)

    ``b""`` when none of the blocks is there (checked, no data). Raises
    ``MapFileParseError`` for an unreadable file, and ``MapFileParseError
    ("truncated")`` for a damaged tail: a cut-off answer would otherwise look
    whole. Of the source header only its major, minor, index and sequence are
    taken.
    """
    source = split_map_file(data)
    if source.truncated:
        raise MapFileParseError("truncated")
    wanted = LAYER_BLOCKS - _NOT_OF_A_PATROL if patrol else LAYER_BLOCKS
    body = b"".join(
        _without_names(block) for block in source.blocks if block.type in wanted
    )
    if not body:
        return b""
    return b"".join(
        (
            _MAGIC,
            _HEADER_SIZE.to_bytes(2, "little"),
            len(body).to_bytes(4, "little"),
            source.major.to_bytes(2, "little"),
            source.minor.to_bytes(2, "little"),
            source.index.to_bytes(4, "little"),
            source.sequence.to_bytes(4, "little"),
            body,
        )
    )


def without_clean_marks(data: bytes) -> bytes:
    """Return the map file of a patrol without the blocks of ``CLEAN_MARKS``.

    A map drawn with options for them would show the patrol as mopping, and what
    earlier cleans met or were asked to clean. Everything else stays byte for
    byte, also the digest that ends a robot's file, which the library does not check.
    Raises ``MapFileParseError`` as ``cut_layers`` does.
    """
    source = split_map_file(data)
    if source.truncated:
        raise MapFileParseError("truncated")
    header = data[: int.from_bytes(data[2:4], "little")]
    body = b"".join(
        block.header + block.payload
        for block in source.blocks
        if block.type not in CLEAN_MARKS
    )
    removed = len(data) - len(header) - len(body)
    length = int.from_bytes(header[4:8], "little") - removed
    return header[:4] + max(length, 0).to_bytes(4, "little") + header[8:] + body


def read_layers(data: bytes) -> MapFile | None:
    """Return the blocks of a (decompressed) layer file.

    ``None`` for no data (``b""``) or a file that cannot be read.
    """
    if not data:
        return None
    try:
        return split_map_file(data)
    except MapFileParseError:
        return None


def has_mopped(layers: MapFile) -> bool:
    """Whether the robot marked some cell as mopped (bit 4 of block 17).

    The marks stay in the robot's map: in the map of a record that mopped nothing, as
    of a patrol, they are of an earlier clean. So they say something only of a clean
    that mopped, which the caller has to know. The log of the layers just names what
    the file holds. Without block 17 there is no data, which is not the same as
    nothing mopped.
    """
    block = layers.find(BlockType.CARPET_FLAGS)
    return block is not None and bool(block.payload.translate(None, _WITHOUT_MOPPED))
