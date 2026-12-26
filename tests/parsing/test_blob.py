import gzip
import tracemalloc

import pytest
from roborock.exceptions import RoborockException
from roborock.protocols.v1_protocol import BlobResponse
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol

from custom_components.roborock_dashboard.parsing import create_blob_response_decoder

PART = RoborockMessageProtocol.MAP_RESPONSE_PART
LAST = RoborockMessageProtocol.MAP_RESPONSE
REQUEST_ID = 12345
# Made-up bytes in place of a picture.
IMAGE = bytes(range(256)) * 20


def blob(
    data: bytes = IMAGE,
    *,
    header_size: int = 56,
    gzip_size: int | None = None,
    body: bytes | None = None,
) -> bytes:
    """The joined payload of a blob response: a header and the gzipped data."""
    body = gzip.compress(data) if body is None else body
    header = bytearray(56)
    header[0:8] = b"ROBOROCK"
    header[8:12] = REQUEST_ID.to_bytes(4, "little")
    header[16:18] = header_size.to_bytes(2, "little")
    size = len(body) if gzip_size is None else gzip_size
    header[20:24] = size.to_bytes(4, "little")
    return bytes(header) + body


def cut(payload: bytes, count: int) -> list[bytes]:
    size = len(payload) // count
    parts = [payload[i * size : (i + 1) * size] for i in range(count - 1)]
    return [*parts, payload[(count - 1) * size :]]


def frame(
    payload: bytes | None,
    seq: int = 1,
    *,
    protocol: RoborockMessageProtocol = LAST,
    random: int = 11111,
) -> RoborockMessage:
    return RoborockMessage(
        protocol=protocol, payload=payload, seq=seq, random=random, timestamp=1000
    )


EXPECTED = BlobResponse(request_id=REQUEST_ID, data=IMAGE)


def test_one_frame() -> None:
    decode = create_blob_response_decoder()
    assert decode(frame(blob())) == EXPECTED


def test_two_frames() -> None:
    decode = create_blob_response_decoder()
    first, last = cut(blob(), 2)
    assert decode(frame(first, 1, protocol=PART)) is None
    assert decode(frame(last, 2)) == EXPECTED


def test_three_frames() -> None:
    decode = create_blob_response_decoder()
    first, middle, last = cut(blob(), 3)
    assert decode(frame(first, 1, protocol=PART)) is None
    assert decode(frame(middle, 2, protocol=PART)) is None
    assert decode(frame(last, 3)) == EXPECTED


def test_continuation_first() -> None:
    decode = create_blob_response_decoder()
    first, last = cut(blob(), 2)
    assert decode(frame(last, 2)) is None
    assert decode(frame(first, 1, protocol=PART)) == EXPECTED


def test_gap_waits() -> None:
    decode = create_blob_response_decoder()
    first, middle, last = cut(blob(), 3)
    assert decode(frame(first, 1, protocol=PART)) is None
    assert decode(frame(last, 3)) is None
    assert decode(frame(middle, 2, protocol=PART)) == EXPECTED


def test_seq_need_not_be_consecutive() -> None:
    decode = create_blob_response_decoder()
    first, last = cut(blob(), 2)
    assert decode(frame(first, 3, protocol=PART)) is None
    assert decode(frame(last, 7)) == EXPECTED


def test_frame_before_the_header_part_is_left_out() -> None:
    decode = create_blob_response_decoder()
    first, last = cut(blob(), 2)
    assert decode(frame(b"x" * len(last), 1, protocol=PART)) is None
    assert decode(frame(first, 2, protocol=PART)) is None
    assert decode(frame(last, 3)) == EXPECTED


def test_frames_before_the_header_part_are_not_kept() -> None:
    decode = create_blob_response_decoder()
    first, _ = cut(blob(), 2)
    tracemalloc.start()
    try:
        # One that came before the header part, and some that come after it.
        assert decode(frame(bytes(1_500_000), 1, protocol=PART)) is None
        assert decode(frame(first, 100, protocol=PART)) is None
        for seq in range(2, 7):
            assert decode(frame(bytes(1_500_000), seq, protocol=PART)) is None
        held, _ = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert held < 1_000_000


def test_header_of_the_smallest_size() -> None:
    decode = create_blob_response_decoder()
    header = blob(header_size=24)[:24]
    assert decode(frame(header, 1, protocol=PART)) is None
    assert decode(frame(gzip.compress(IMAGE), 2)) == EXPECTED


def test_duplicate_replaces_its_twin() -> None:
    decode = create_blob_response_decoder()
    first, middle, last = cut(blob(), 3)
    assert decode(frame(first, 1, protocol=PART)) is None
    assert decode(frame(b"x" * len(middle), 2, protocol=PART)) is None
    assert decode(frame(middle, 2, protocol=PART)) is None
    assert decode(frame(last, 3)) == EXPECTED


def test_keys_are_kept_apart() -> None:
    decode = create_blob_response_decoder()
    first, last = cut(blob(), 2)
    assert decode(frame(first, 1, protocol=PART, random=1)) is None
    assert decode(frame(last, 2, random=2)) is None
    assert decode(frame(last, 2, random=1)) == EXPECTED


def test_map_frames_in_between() -> None:
    decode = create_blob_response_decoder()
    first, last = cut(blob(), 2)
    assert decode(frame(first, 1, protocol=PART)) is None
    for random in range(10):
        protocol = PART if random % 2 else LAST
        other = frame(b"map data" * 100, 1, protocol=protocol, random=random)
        assert decode(other) is None
    assert decode(frame(last, 2)) == EXPECTED


def test_other_protocol_ignored() -> None:
    decode = create_blob_response_decoder()
    other = RoborockMessageProtocol.RPC_RESPONSE
    assert decode(frame(blob(), protocol=other)) is None


@pytest.mark.parametrize("payload", [None, b""])
def test_empty_payload_ignored(payload: bytes | None) -> None:
    decode = create_blob_response_decoder()
    assert decode(frame(payload)) is None


def test_short_start_is_no_header() -> None:
    decode = create_blob_response_decoder()
    assert decode(frame(b"ROBOROCK" + bytes(15))) is None


@pytest.mark.parametrize(
    ("payload", "problem"),
    [
        (blob(header_size=23), "header size"),
        (blob(gzip_size=2_000_000), "too large"),
    ],
)
def test_bad_header_forgets_the_key(payload: bytes, problem: str) -> None:
    decode = create_blob_response_decoder()
    with pytest.raises(RoborockException, match=problem):
        decode(frame(payload, 1, protocol=PART))
    # The bad part is gone with its key: another frame does not raise again.
    assert decode(frame(b"rest", 2)) is None
    # The key is not remembered as done: the right frames still come through.
    assert decode(frame(blob(), 1)) == EXPECTED


def test_bad_header_size() -> None:
    decode = create_blob_response_decoder()
    with pytest.raises(RoborockException):
        decode(frame(blob(header_size=0)))


def test_too_large() -> None:
    decode = create_blob_response_decoder()
    # Raised by the first frame, without waiting for the rest.
    with pytest.raises(RoborockException):
        decode(frame(blob(gzip_size=2_000_000 - 55), protocol=PART))
    assert decode(frame(blob(gzip_size=2_000_000 - 56), protocol=PART)) is None


@pytest.mark.parametrize(
    "payload",
    [
        # Not gzip at all.
        blob(body=b"not gzip" * 10),
        # The stream does not end within the length the header gives.
        blob(gzip_size=len(gzip.compress(IMAGE)) - 8),
        # More within that length than one gzip member.
        blob(body=gzip.compress(IMAGE) * 2),
        blob(body=gzip.compress(IMAGE) + b"junk"),
    ],
    ids=["corrupt", "unended", "two members", "junk after"],
)
def test_bad_gzip(payload: bytes) -> None:
    decode = create_blob_response_decoder()
    with pytest.raises(RoborockException):
        decode(frame(payload))
    assert decode(frame(b"rest", 2)) is None
    assert decode(frame(blob())) == EXPECTED


def test_unpacked_too_large() -> None:
    decode = create_blob_response_decoder()
    largest = decode(frame(blob(bytes(4_000_000)), random=1))
    assert largest is not None
    assert len(largest.data) == 4_000_000
    with pytest.raises(RoborockException):
        decode(frame(blob(bytes(4_000_001)), random=2))


def test_late_duplicate_ignored() -> None:
    decode = create_blob_response_decoder()
    first, last = cut(blob(), 2)
    assert decode(frame(first, 1, protocol=PART)) is None
    assert decode(frame(last, 2)) == EXPECTED
    assert decode(frame(first, 1, protocol=PART)) is None
    assert decode(frame(last, 2)) is None
    assert decode(frame(blob())) is None


def test_all_pending_with_header_drops_oldest() -> None:
    decode = create_blob_response_decoder()
    first, last = cut(blob(), 2)
    for random in range(9):
        assert decode(frame(first, 1, protocol=PART, random=random)) is None
    assert decode(frame(last, 2, random=0)) is None
    for random in range(1, 9):
        assert decode(frame(last, 2, random=random)) == EXPECTED


def test_oldest_is_by_its_first_frame() -> None:
    decode = create_blob_response_decoder()
    first, middle, last = cut(blob(), 3)
    for random in range(8):
        assert decode(frame(first, 1, protocol=PART, random=random)) is None
    # A later frame of the first key does not make it younger.
    assert decode(frame(middle, 2, protocol=PART, random=0)) is None
    assert decode(frame(first, 1, protocol=PART, random=8)) is None
    assert decode(frame(middle, 2, protocol=PART, random=1)) is None
    assert decode(frame(last, 3, random=1)) == EXPECTED
    assert decode(frame(last, 3, random=0)) is None


def test_key_without_header_at_the_limit_is_kept() -> None:
    decode = create_blob_response_decoder()
    first, last = cut(blob(), 2)
    assert decode(frame(last, 2)) is None
    assert decode(frame(bytes(2_000_000 - len(last)), 3, protocol=PART)) is None
    assert decode(frame(first, 1, protocol=PART)) == EXPECTED


def test_large_key_without_header_is_dropped() -> None:
    decode = create_blob_response_decoder()
    first, last = cut(blob(), 2)
    assert decode(frame(last, 2)) is None
    assert decode(frame(bytes(2_000_000), 3, protocol=PART)) is None
    # The continuation went with its key.
    assert decode(frame(first, 1, protocol=PART)) is None


def test_an_answer_that_is_not_packed_comes_as_it_is() -> None:
    """The photos of a patrol are not gzip: ``unpack`` leaves the body alone."""
    packed = blob(b"made up")
    decode = create_blob_response_decoder(bytes)
    response = decode(frame(packed, 1))
    assert response is not None
    assert response.data == packed[56:]
    assert gzip.decompress(response.data) == b"made up"
