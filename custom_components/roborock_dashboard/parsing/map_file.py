"""The map file of a robot: its header and its blocks, not yet decoded.

Only the container is read here, with every length checked against the data
(the robot is the input). What a block holds is up to ``map_blocks``.
"""

from dataclasses import dataclass, field

# The largest file read, and the most blocks taken from one.
MAX_MAP_BYTES = 16_000_000
MAX_BLOCKS = 512

_MAGIC = b"rr"
# The fixed part of the file header: magic, header length, body length, major,
# minor, index and sequence.
_FILE_HEADER_SIZE = 20
# The fixed part of a block header: type, header length and payload length.
_BLOCK_HEADER_SIZE = 8
_COUNT_START = 8
_COUNT_END = 12


class MapFileParseError(Exception):
    """The file is not a usable map file (the container only).

    Raised for an unusable header (wrong magic, too short, a header length that
    is too small or beyond the data) and, apart from that, for a file over
    ``MAX_MAP_BYTES``, which raises even with a valid header.
    The message is a fixed word and never holds any of the file's bytes.
    """


def _u16(data: bytes, start: int) -> int:
    return int.from_bytes(data[start : start + 2], "little")


def _u32(data: bytes, start: int) -> int:
    return int.from_bytes(data[start : start + 4], "little")


@dataclass(frozen=True)
class MapBlock:
    """One block: its type, the whole header and the payload."""

    type: int
    # The header with its fixed first 8 bytes; never shown in a repr.
    header: bytes = field(repr=False)
    payload: bytes = field(repr=False)

    @property
    def count(self) -> int | None:
        """The number of records a header names, ``None`` without one."""
        if len(self.header) < _COUNT_END:
            return None
        return _u32(self.header, _COUNT_START)


@dataclass(frozen=True)
class MapFile:
    """A map file split into its blocks, in file order."""

    major: int
    minor: int
    index: int
    sequence: int
    blocks: tuple[MapBlock, ...]
    # Whether the file's end was damaged and reading stopped, keeping the blocks
    # before the damage.
    truncated: bool = False

    def find(self, block_type: int) -> MapBlock | None:
        """Return the last block of a type, ``None`` without one."""
        for block in reversed(self.blocks):
            if block.type == block_type:
                return block
        return None


def split_map_file(data: bytes) -> MapFile:
    """Split a map file into its blocks.

    Raises ``MapFileParseError`` only when the file header is unusable. Damage
    after it (a block that runs past the end, a stray tail, too many blocks)
    stops the reading: the blocks before it are kept and ``truncated`` is set.
    """
    if len(data) > MAX_MAP_BYTES:
        raise MapFileParseError("too large")
    if data[: len(_MAGIC)] != _MAGIC:
        raise MapFileParseError("not a map file")
    if len(data) < _FILE_HEADER_SIZE:
        raise MapFileParseError("header too short")
    start = _u16(data, 2)
    if start < _FILE_HEADER_SIZE or start > len(data):
        raise MapFileParseError("bad header length")
    blocks: list[MapBlock] = []
    truncated = False
    while start < len(data):
        block, start = _read_block(data, start)
        if block is None or len(blocks) >= MAX_BLOCKS:
            truncated = True
            break
        blocks.append(block)
    return MapFile(
        _u16(data, 8),
        _u16(data, 10),
        _u32(data, 12),
        _u32(data, 16),
        tuple(blocks),
        truncated,
    )


def _read_block(data: bytes, start: int) -> tuple[MapBlock | None, int]:
    """Return the block at ``start`` and where the next one begins.

    ``None`` for the block when what is there cannot be one.
    """
    if len(data) - start < _BLOCK_HEADER_SIZE:
        return None, start
    header_length = _u16(data, start + 2)
    payload_start = start + header_length
    end = payload_start + _u32(data, start + 4)
    if header_length < _BLOCK_HEADER_SIZE or end > len(data):
        return None, start
    return MapBlock(
        _u16(data, start), data[start:payload_start], data[payload_start:end]
    ), end
