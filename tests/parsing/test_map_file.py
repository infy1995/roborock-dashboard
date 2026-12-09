import pytest

from custom_components.roborock_dashboard.parsing.map_file import (
    MAX_BLOCKS,
    MAX_MAP_BYTES,
    MapBlock,
    MapFile,
    MapFileParseError,
    split_map_file,
)
from tests.map_helpers import block, le, map_file

SECRET = b"SECRET-PAYLOAD-0123"


def test_splits_the_blocks_in_order_with_the_header_fields() -> None:
    data = map_file(
        block(1, b"abc"),
        block(2, b"", count=0),
        block(9, b"xyz", count=3, header_extra=b"\x07\x08"),
        major=3,
        minor=4,
        index=70000,
        sequence=80000,
    )
    result = split_map_file(data)
    assert (result.major, result.minor) == (3, 4)
    assert (result.index, result.sequence) == (70000, 80000)
    assert not result.truncated
    assert [(b.type, b.payload) for b in result.blocks] == [
        (1, b"abc"),
        (2, b""),
        (9, b"xyz"),
    ]
    assert result.blocks[2].header == le(9, 2) + le(14, 2) + le(3, 4) + le(3, 4) + (
        b"\x07\x08"
    )


def test_a_header_longer_than_twenty_bytes_starts_the_blocks_later() -> None:
    data = map_file(block(1, b"a"))
    longer = data[:2] + le(24, 2) + data[4:20] + b"\xaa" * 4 + data[20:]
    assert [b.type for b in split_map_file(longer).blocks] == [1]


def test_find_gives_the_last_block_of_a_type_or_none() -> None:
    result = split_map_file(map_file(block(1, b"a"), block(2), block(1, b"b")))
    found = result.find(1)
    assert found is not None
    assert found.payload == b"b"
    assert result.find(7) is None


def test_count_is_the_u32_after_the_fixed_part_or_none() -> None:
    result = split_map_file(map_file(block(1), block(2, count=5), block(3, count=0)))
    assert [b.count for b in result.blocks] == [None, 5, 0]


def test_an_empty_block_and_an_unknown_type_are_kept() -> None:
    result = split_map_file(map_file(block(60000, SECRET), block(5, count=0)))
    assert [(b.type, b.payload) for b in result.blocks] == [(60000, SECRET), (5, b"")]


def test_a_file_with_no_blocks_is_empty() -> None:
    result = split_map_file(map_file())
    assert result.blocks == ()
    assert not result.truncated


@pytest.mark.parametrize(
    "data",
    [
        b"",
        b"xx" + bytes(30),
        b"rr" + bytes(10),
        b"rr" + le(19, 2) + bytes(30),
        b"rr" + le(60, 2) + bytes(30),
    ],
    ids=["empty", "magic", "short", "header-length-low", "header-length-beyond"],
)
def test_an_unusable_file_header_raises(data: bytes) -> None:
    with pytest.raises(MapFileParseError):
        split_map_file(data)


def test_a_file_of_exactly_the_limit_is_read_and_one_byte_more_raises() -> None:
    overhead = len(map_file(block(1)))
    exact = map_file(block(1, bytes(MAX_MAP_BYTES - overhead)))
    assert len(exact) == MAX_MAP_BYTES
    assert [b.type for b in split_map_file(exact).blocks] == [1]
    with pytest.raises(MapFileParseError, match="too large"):
        split_map_file(exact + b"\0")


def test_errors_never_hold_the_bytes_of_the_file() -> None:
    for data in (b"zz" + SECRET, b"rr" + SECRET, b"rr" + le(99, 2) + SECRET):
        with pytest.raises(MapFileParseError) as error:
            split_map_file(data)
        assert "SECRET" not in str(error.value)
        assert "SECRET" not in repr(error.value)


def test_the_body_length_of_the_file_header_is_not_checked() -> None:
    data = map_file(block(1, b"a"))
    wrong = data[:4] + le(9999, 4) + data[8:]
    assert [b.type for b in split_map_file(wrong).blocks] == [1]


def test_a_block_header_shorter_than_eight_bytes_stops_the_reading() -> None:
    data = map_file(
        block(1, b"a"), block(2, b"bb", header_length=4), block(3, b"c"), block(4)
    )
    result = split_map_file(data)
    assert [b.type for b in result.blocks] == [1]
    assert result.truncated


def test_a_block_that_runs_past_the_end_stops_the_reading() -> None:
    good = block(1, b"a")
    cut = block(2, b"payload")[:-3]
    result = split_map_file(map_file(good) + cut)
    assert [b.type for b in result.blocks] == [1]
    assert result.truncated


def test_a_header_that_runs_past_the_end_stops_the_reading() -> None:
    data = map_file(block(1, b"a"), block(2, b"", header_length=200))
    result = split_map_file(data)
    assert [b.type for b in result.blocks] == [1]
    assert result.truncated


def test_fewer_than_eight_trailing_bytes_stop_the_reading() -> None:
    result = split_map_file(map_file(block(1, b"a")) + b"1234567")
    assert [b.type for b in result.blocks] == [1]
    assert result.truncated


def test_exactly_eight_trailing_bytes_are_an_empty_block() -> None:
    result = split_map_file(map_file(block(1, b"a")) + block(8))
    assert [b.type for b in result.blocks] == [1, 8]
    assert not result.truncated


def test_more_than_the_limit_of_blocks_stops_the_reading() -> None:
    result = split_map_file(map_file(*(block(1, b"a") for _ in range(MAX_BLOCKS + 1))))
    assert len(result.blocks) == MAX_BLOCKS
    assert result.truncated


def test_exactly_the_limit_of_blocks_is_whole() -> None:
    result = split_map_file(map_file(*(block(1, b"a") for _ in range(MAX_BLOCKS))))
    assert len(result.blocks) == MAX_BLOCKS
    assert not result.truncated


def test_a_repr_shows_no_bytes() -> None:
    result = split_map_file(map_file(block(1, SECRET, count=1, header_extra=SECRET)))
    assert "SECRET" not in repr(result)
    assert "SECRET" not in repr(result.blocks[0])


def test_the_types_are_plain_values() -> None:
    assert MapBlock(1, b"h", b"p") == MapBlock(1, b"h", b"p")
    assert MapFile(1, 0, 1, 1, ()).find(1) is None
