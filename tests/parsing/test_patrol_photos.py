"""The places with photos of a patrol's map, and the answer with the photos."""

from __future__ import annotations

import pytest

from custom_components.roborock_dashboard.parsing import (
    MAX_POINT_PHOTOS,
    PatrolPoint,
    read_patrol_points,
    split_patrol_photos,
)
from custom_components.roborock_dashboard.parsing.patrol_photos import (
    MAX_PATROL_POINTS,
)
from tests.map_helpers import (
    PET_POINTS,
    VIDEO_POINTS,
    block,
    le,
    map_file,
    patrol_photo_body,
    patrol_point,
    patrol_points_block,
)

TASK = 1_700_000_123
ONE = b"\xff\xd8\xff one \xff\xd9"
TWO = b"\xff\xd8\xff the second \xff\xd9"


def points(*blocks: bytes) -> tuple[PatrolPoint, ...]:
    return read_patrol_points(map_file(*blocks))


@pytest.mark.parametrize("video", [False, True])
def test_the_places_with_photos_are_read(video: bool) -> None:
    """A place without a photo is left out: the robot has nothing to give for it."""
    found = points(
        patrol_points_block(
            TASK, (100, 200, 1), (300, 400, 0), (500, 60000, 3), video=video
        )
    )
    assert found == (PatrolPoint(TASK, 100, 200, 1), PatrolPoint(TASK, 500, 60000, 3))


def test_the_places_of_both_blocks_are_read() -> None:
    found = points(
        patrol_points_block(TASK, (1, 2, 1)),
        patrol_points_block(TASK, (3, 4, 2), video=True),
    )
    assert [(p.x, p.photos) for p in found] == [(3, 2), (1, 1)]


def test_a_place_does_not_show_when_or_where() -> None:
    assert repr(PatrolPoint(TASK, 4321, 8765, 2)) == "PatrolPoint(photos=2)"


def test_the_places_and_their_photos_are_capped() -> None:
    many = [(number, 1, 200) for number in range(MAX_PATROL_POINTS + 1)]
    found = points(patrol_points_block(TASK, *many))
    assert len(found) == MAX_PATROL_POINTS
    assert {point.photos for point in found} == {MAX_POINT_PHOTOS}


@pytest.mark.parametrize(
    "damaged",
    [
        pytest.param(block(PET_POINTS, bytes(38)), id="no task id"),
        pytest.param(
            block(
                PET_POINTS,
                patrol_point(1, 2, 1, video=False) + b"x",
                header_extra=le(TASK, 4),
            ),
            id="half a record",
        ),
        pytest.param(
            block(
                VIDEO_POINTS,
                patrol_point(1, 2, 1, video=True),
                header_extra=le(TASK, 4) + le(2, 4),
            ),
            id="another count",
        ),
        pytest.param(
            block(
                VIDEO_POINTS,
                patrol_point(1, 2, 1, video=True),
                header_extra=le(TASK, 4),
            ),
            id="no count",
        ),
        pytest.param(b"", id="no block"),
    ],
)
def test_a_block_that_does_not_fit_gives_no_places(damaged: bytes) -> None:
    assert points(damaged) == ()


def test_a_file_that_is_no_map_gives_no_places() -> None:
    assert read_patrol_points(b"no map") == ()


def test_the_photos_of_an_answer_are_split() -> None:
    assert split_patrol_photos(patrol_photo_body(ONE, TWO)) == (ONE, TWO)


def test_a_photo_may_have_a_longer_header() -> None:
    body = bytes(12) + le(20, 2) + bytes(10) + le(len(ONE), 4) + bytes(4) + ONE
    assert split_patrol_photos(body) == (ONE,)


@pytest.mark.parametrize("body", [b"", bytes(12), bytes(20), bytes(40)])
def test_an_answer_without_photos_gives_none(body: bytes) -> None:
    assert split_patrol_photos(body) == ()


def test_what_is_no_whole_jpeg_is_left_out() -> None:
    body = patrol_photo_body(b"<html>", ONE[:-1], TWO)
    assert split_patrol_photos(body) == (TWO,)


def test_a_length_past_the_end_stops_the_reading() -> None:
    assert split_patrol_photos(patrol_photo_body(ONE, TWO)[:-1]) == (ONE,)


def test_a_length_past_the_end_takes_nothing_of_the_rest() -> None:
    body = bytes(12) + le(16, 2) + bytes(10) + le(len(ONE) + 1, 4) + ONE
    assert split_patrol_photos(body) == ()


def test_the_photos_of_an_answer_are_capped() -> None:
    body = patrol_photo_body(*[ONE] * (MAX_POINT_PHOTOS + 1))
    assert len(split_patrol_photos(body)) == MAX_POINT_PHOTOS
