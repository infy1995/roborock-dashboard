"""The layers of a past clean's map: some blocks of its map file, kept as they came.

A layer file is a map file of its own: a new 20-byte header and only the blocks
of ``LAYER_BLOCKS``, byte for byte, in file order. It holds the route of a clean,
where it mopped and its dirt rectangles beside the picture kept of it, never an
obstacle or a photo.

Nothing here logs or echoes the bytes of a map.
"""

from typing import Final

from .map_blocks import BlockType
from .map_file import MapFile, MapFileParseError, split_map_file

# The charger, the grid, the path, the clean zones, the selected rooms, the
# carpet and mopped flags, the mop path flags and the dirt rectangles.
LAYER_BLOCKS: Final = frozenset({1, 2, 3, 6, 11, 17, 18, 42})
# What the robot sends in the map of a patrol too, but of the cleans before it: the
# clean zones, the four kinds of obstacles and the mop path flags.
CLEAN_MARKS: Final = frozenset({6, 13, 14, 15, 16, 18})
# The version of what a layer file holds; it is part of the file's name.
LAYERS_VERSION: Final = 1

_MAGIC = b"rr"
# The fixed file header: magic, header length, body length, major, minor,
# index and sequence.
_HEADER_SIZE = 20
# The bit of a carpet flag (block 17) that marks the mopped cells of the robot's map,
# not dirt. And the flag values without it (deleted to see whether any other is left).
_MOPPED_BIT = 0x04
_WITHOUT_MOPPED = bytes(value for value in range(256) if not value & _MOPPED_BIT)


def cut_layers(data: bytes) -> bytes:
    """Return the layer file of a map file's bytes.

    ``b""`` when none of the blocks is there (checked, no data). Raises
    ``MapFileParseError`` for an unreadable file, and ``MapFileParseError
    ("truncated")`` for a damaged tail: a cut-off answer would otherwise look
    whole. Of the source header only its major, minor, index and sequence are
    taken.
    """
    source = split_map_file(data)
    if source.truncated:
        raise MapFileParseError("truncated")
    body = b"".join(
        block.header + block.payload
        for block in source.blocks
        if block.type in LAYER_BLOCKS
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
