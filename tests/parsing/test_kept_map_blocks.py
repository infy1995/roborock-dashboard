"""What the file of a kept map holds of the plan, for the card to draw the map."""

from __future__ import annotations

import pytest

from custom_components.roborock_dashboard.parsing import (
    MapBlock,
    MapFile,
    cut_layers,
    read_layers,
    split_map_file,
    without_clean_marks,
)
from tests.map_drawings import DRY, PARTS, WET, dirty_place, drawn_file
from tests.map_helpers import block, le, map_file

# Of the drawing: the robot, the no-go and no-mop zones, the walls, the thresholds, the
# zones without a carpet, the carpets, the floors, the furniture and the zones.
PLAN = {8, 9, 10, 12, 19, 22, 24, 25, 28, 32, 36, 39}
OF_CLEANS = {6, 11, 13, 14, 15, 16, 18, 36, 42, 45}
NAME = b"PHOTO-NAME-16-BY"
SQUARE = ((1, 1), (2, 1), (2, 2), (1, 2))


def named(*names: bytes) -> bytes:
    """Return the records of block 45, each with the name of a photo."""
    kinds = (DRY, WET)
    return b"".join(
        dirty_place(kinds[number % 2], *SQUARE, name=name)
        for number, name in enumerate(names)
    )


def kept(data: bytes, *, patrol: bool = False) -> MapFile:
    """Return what the cut of a map file reads as."""
    found = read_layers(cut_layers(data, patrol=patrol))
    assert found is not None
    return found


def test_the_plan_is_kept_byte_for_byte() -> None:
    source = drawn_file()
    found = {one.type: one for one in kept(source).blocks}

    assert set(found) >= PLAN
    # The target is the only part of the drawing that is of no clean.
    assert set(found) == {2, *PARTS} - {7}
    for one in split_map_file(source).blocks:
        if one.type != 7:
            assert (found[one.type].header, found[one.type].payload) == (
                one.header,
                one.payload,
            )


def test_the_names_of_the_photos_of_dirty_places_are_taken_out() -> None:
    source = drawn_file(changes={45: block(45, named(NAME, NAME), count=2)})
    cut = cut_layers(source)
    found = kept(source).find(45)

    assert NAME not in cut
    assert found is not None
    assert found.payload == named(bytes(16), bytes(16))


@pytest.mark.parametrize(
    "odd",
    [
        # A byte too many or too few, a header that counts others, has more or no count.
        block(45, named(NAME) + b"\x00", count=1),
        block(45, named(NAME)[:-1], count=1),
        block(45, named(NAME, NAME), count=1),
        block(45, named(NAME), count=1, header_extra=NAME),
        block(45, named(NAME, NAME)),
        # 17 records of 36 bytes are as long as 18 of 34.
        block(45, (named(NAME) + bytes(2)) * 17),
        block(45, (named(NAME) + bytes(2)) * 17, count=17),
        block(45, dirty_place(DRY, *SQUARE), count=1),
    ],
    ids=[
        "a byte more",
        "a byte less",
        "another count",
        "a longer header",
        "no count",
        "longer records",
        "longer records with their count",
        "no names",
    ],
)
def test_dirty_places_of_another_size_are_not_kept(odd: bytes) -> None:
    source = drawn_file(changes={45: odd})

    assert kept(source).find(45) is None
    assert NAME[:10] not in cut_layers(source)
    assert kept(source).find(42) is not None


def test_a_patrol_keeps_nothing_of_the_cleans_before_it() -> None:
    source = drawn_file(
        changes={
            45: block(45, named(NAME), count=1),
            17: block(17, bytes(60)),
            **{kind: block(kind, b"mark", count=1) for kind in (13, 14, 15, 16)},
        }
    )
    of_clean = {one.type for one in kept(source).blocks}
    of_patrol = {one.type for one in kept(source, patrol=True).blocks}

    assert of_clean - of_patrol == OF_CLEANS - {13, 14, 15, 16}
    assert of_patrol == {1, 2, 3, 17, *PLAN} - {36}


def test_the_picture_of_a_patrol_has_no_marks_of_the_cleans_either() -> None:
    source = drawn_file(changes={45: block(45, named(NAME), count=1)})
    left = {one.type for one in split_map_file(without_clean_marks(source)).blocks}

    # The selected rooms are no part of core's picture.
    assert not left & (OF_CLEANS - {11})


def test_a_block_that_a_reader_does_not_know_stands_in_no_ones_way() -> None:
    """So a file of a later version can be read here, and one of ours by an older."""
    found = read_layers(map_file(block(900, le(7, 4)), block(1, b"dock")))

    assert found is not None
    assert found.find(1) == MapBlock(1, block(1, b"dock")[:8], b"dock")
