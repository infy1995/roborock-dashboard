"""Blob responses that arrive in several frames, such as a large obstacle photo.

The library's blob decoder takes one frame. A large photo comes as more: all
but the last use protocol ``MAP_RESPONSE_PART`` (300), the last one
``MAP_RESPONSE`` (301). They share ``random`` and ``timestamp`` and are numbered
by ``seq``. Only the first one starts with the blob header.
"""

import zlib
from collections.abc import Callable

from roborock.exceptions import RoborockException
from roborock.protocols.v1_protocol import BlobResponse
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol

# The most a blob may take on the wire (header and gzip) and unpacked.
MAX_BLOB_BYTES = 2_000_000
MAX_IMAGE_BYTES = 4_000_000
# Incomplete responses kept while waiting for their other frames. Maps use the
# same protocols, so some of them are never completed.
MAX_PENDING = 8


class BlobRefused(RoborockException):
    """A blob that cannot be read; ``request_id``: the request it answers."""

    def __init__(self, message: str, request_id: int) -> None:
        super().__init__(message)
        self.request_id = request_id


_PROTOCOLS = (
    RoborockMessageProtocol.MAP_RESPONSE_PART,
    RoborockMessageProtocol.MAP_RESPONSE,
)
_MIN_HEADER_SIZE = 24


def _is_header_part(payload: bytes) -> bool:
    return len(payload) >= _MIN_HEADER_SIZE and payload.startswith(b"ROBOROCK")


def _has_header_part(parts: dict[int, bytes]) -> bool:
    return any(map(_is_header_part, parts.values()))


def _decompress(compressed: bytes) -> bytes:
    """Gunzip, never unpacking more than a photo can take."""
    decompressor = zlib.decompressobj(16 + zlib.MAX_WBITS)
    try:
        data = decompressor.decompress(compressed, MAX_IMAGE_BYTES + 1)
    except zlib.error as err:
        raise RoborockException("Failed to decode blob message payload") from err
    if len(data) > MAX_IMAGE_BYTES:
        raise RoborockException("V1 blob response too large unpacked")
    if not decompressor.eof:
        raise RoborockException("Incomplete V1 blob message payload")
    if decompressor.unused_data:  # a second gzip member, or junk
        raise RoborockException("Unexpected data after the V1 blob message payload")
    return data


def create_blob_response_decoder(
    unpack: Callable[[bytes], bytes] = _decompress,
) -> Callable[[RoborockMessage], BlobResponse | None]:
    """Create a decoder that joins the frames of a V1 blob response.

    The decoder keeps the frames it has seen: use one per request. ``unpack`` returns
    what the joined body holds: most answers are gzip, and one that is not gives
    ``bytes``, which leaves it as it came.
    """
    # (random, timestamp) -> seq -> payload, in the order of the first frames.
    pending: dict[tuple[int, int], dict[int, bytes]] = {}
    done: set[tuple[int, int]] = set()

    def _join(key: tuple[int, int], parts: dict[int, bytes]) -> BlobResponse | None:
        """Return the response of these parts, or None while some are missing."""
        seqs = sorted(parts)
        first = next((seq for seq in seqs if _is_header_part(parts[seq])), None)
        if first is None:
            if sum(map(len, parts.values())) > MAX_BLOB_BYTES:
                del pending[key]
            return None
        # Never part of the blob, and not counted against its limit.
        for seq in seqs:
            if seq < first:
                del parts[seq]
        header = parts[first]
        request_id = int.from_bytes(header[8:12], "little")
        header_size = int.from_bytes(header[16:18], "little")
        needed = header_size + int.from_bytes(header[20:24], "little")
        if header_size < _MIN_HEADER_SIZE:
            del pending[key]
            raise BlobRefused("Invalid V1 blob response header size", request_id)
        if needed > MAX_BLOB_BYTES:
            del pending[key]
            raise BlobRefused("V1 blob response too large", request_id)
        payloads = [parts[seq] for seq in sorted(parts)]
        if sum(map(len, payloads)) < needed:
            return None
        del pending[key]
        try:
            data = unpack(b"".join(payloads)[header_size:needed])
        except RoborockException as err:
            raise BlobRefused(str(err), request_id) from err
        done.add(key)
        return BlobResponse(request_id=request_id, data=data)

    def _drop_surplus() -> None:
        while len(pending) > MAX_PENDING:
            without_header = (
                key for key, parts in pending.items() if not _has_header_part(parts)
            )
            del pending[next(without_header, next(iter(pending)))]

    def _decode_blob_response(message: RoborockMessage) -> BlobResponse | None:
        """Decode a frame of a V1 blob response."""
        if message.protocol not in _PROTOCOLS or not message.payload:
            return None
        key = (message.random, message.timestamp)
        if key in done:
            return None
        parts = pending.setdefault(key, {})
        parts[message.seq] = message.payload
        response = _join(key, parts)
        _drop_surplus()
        return response

    return _decode_blob_response
