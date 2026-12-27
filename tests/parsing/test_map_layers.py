"""The layers of a map file: the blocks kept beside the picture of a past clean."""

import gzip

import pytest

from custom_components.roborock_dashboard.parsing import (
    LAYER_BLOCKS,
    LAYERS_VERSION,
    MapFileParseError,
    cut_layers,
    has_mopped,
    read_layers,
    split_map_file,
    without_clean_marks,
)
from tests.map_helpers import block, layered_map_file, le, map_file

KEPT = {1, 2, 3, 6, 8, 9, 10, 11, 12, 17, 18, 19, 22, 24, 25, 28, 32, 36, 39, 42, 45}


def test_the_layer_blocks_and_version_are_the_agreed_ones() -> None:
    assert frozenset(KEPT) == LAYER_BLOCKS
    assert LAYERS_VERSION == 1


def test_the_cut_has_its_own_header_and_only_the_layer_blocks_unchanged() -> None:
    source = layered_map_file(
        header_extra=b"SOURCE-HEADER-EXTRA",
        major=3,
        minor=4,
        index=70000,
        sequence=80000,
    )

    cut = cut_layers(source)

    original = split_map_file(source)
    result = split_map_file(cut)
    assert cut[:2] == b"rr"
    assert int.from_bytes(cut[2:4], "little") == 20
    assert int.from_bytes(cut[4:8], "little") == len(cut) - 20
    assert (result.major, result.minor, result.index, result.sequence) == (
        3,
        4,
        70000,
        80000,
    )
    assert b"SOURCE-HEADER-EXTRA" not in cut
    assert not result.truncated
    assert [b.type for b in result.blocks] == [1, 2, 3, 6, 11, 17, 18, 42]
    wanted = [b for b in original.blocks if b.type in KEPT]
    assert [(b.header, b.payload) for b in result.blocks] == [
        (b.header, b.payload) for b in wanted
    ]
    assert b"P" * 16 not in cut


@pytest.mark.parametrize("obstacles", [True, False])
def test_no_obstacle_or_photo_block_is_ever_kept(obstacles: bool) -> None:
    result = split_map_file(cut_layers(layered_map_file(obstacles=obstacles)))

    assert not {13, 14, 15, 16} & {b.type for b in result.blocks}


def test_without_the_flags_the_other_blocks_stay_and_nothing_is_mopped() -> None:
    result = read_layers(cut_layers(layered_map_file(flags=None)))

    assert result is not None
    assert [b.type for b in result.blocks] == [1, 2, 3, 6, 11, 18, 42]
    assert not has_mopped(result)


@pytest.mark.parametrize(
    ("flags", "mopped"),
    [
        (bytes([0, 1, 8, 16, 1 | 8, 0, 0, 0, 0, 0, 0, 0]), False),
        (bytes([0] * 11 + [4]), True),
        # What the bit 2 says is not known: never seen set.
        (bytes([2] + [0] * 11), False),
        (bytes([1 | 2 | 4] * 12), True),
    ],
)
def test_mopped_is_bit_four_of_the_carpet_flags(flags: bytes, mopped: bool) -> None:
    result = read_layers(cut_layers(layered_map_file(flags=flags)))

    assert result is not None
    assert has_mopped(result) is mopped


def test_a_file_without_any_layer_block_cuts_to_nothing() -> None:
    assert cut_layers(map_file(block(7, b"x"), block(13, b"y"))) == b""
    assert cut_layers(map_file()) == b""


@pytest.mark.parametrize("data", [b"", b"xx" + bytes(30), b"rr" + bytes(10)])
def test_an_unreadable_file_raises(data: bytes) -> None:
    with pytest.raises(MapFileParseError):
        cut_layers(data)


def test_a_damaged_tail_is_a_failed_cut() -> None:
    # A cut-off answer: its blocks before the damage would look like a whole file.
    data = map_file(block(1, b"dock"), block(2, b"cells")) + le(3, 2) + le(8, 2)
    assert split_map_file(data).truncated

    with pytest.raises(MapFileParseError, match=r"^truncated$"):
        cut_layers(data)


@pytest.mark.parametrize("data", [b"", b"not a map", gzip.compress(b"x")])
def test_read_layers_is_none_for_no_data_or_an_unreadable_file(data: bytes) -> None:
    assert read_layers(data) is None


def test_read_layers_gives_the_cut_back() -> None:
    cut = cut_layers(layered_map_file())

    result = read_layers(cut)

    assert result == split_map_file(cut)


def test_without_the_marks_of_cleans_the_file_is_as_if_none_were_sent() -> None:
    fields = {"major": 3, "minor": 4, "index": 70000, "sequence": 80000}
    others = [block(3, le(1, 4) * 4, count=2), block(9, b"zones"), block(17, b"\x04")]
    extra = b"SOURCE-HEADER-EXTRA"
    source = map_file(
        *others[:2],
        block(18, bytes([0, 1, 1, 0]), count=4),
        others[2],
        *(block(kind, b"mark", count=1) for kind in (6, 13, 14, 15, 16)),
        block(18, b""),
        header_extra=extra,
        **fields,
    )

    without = map_file(*others, header_extra=extra, **fields)
    assert without_clean_marks(source) == without
    assert without_clean_marks(without) == without


def test_a_header_with_too_small_a_length_is_no_reason_to_fail() -> None:
    """The library does not go by the length either."""
    source = map_file(block(3, le(1, 4) * 4, count=2), block(18, bytes(4), count=4))
    wrong = source[:4] + bytes(4) + source[8:]
    without = without_clean_marks(wrong)
    assert without[4:8] == bytes(4)
    assert [b.type for b in split_map_file(without).blocks] == [3]


@pytest.mark.parametrize("data", [b"", b"no map file", b"rr" + bytes(40)])
def test_no_mop_path_is_taken_out_of_an_unreadable_file(data: bytes) -> None:
    with pytest.raises(MapFileParseError):
        without_clean_marks(data)


@pytest.mark.parametrize("mop_path", [b"", block(18, b"\x01")])
def test_nor_out_of_a_file_that_was_cut_off(mop_path: bytes) -> None:
    source = map_file(block(3, le(1, 4) * 4, count=2), mop_path)
    with pytest.raises(MapFileParseError, match="truncated"):
        without_clean_marks(source + b"\x03\x00\x08\x00")
