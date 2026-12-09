from collections.abc import Callable
from typing import Any

import pytest

from custom_components.roborock_dashboard.parsing.map_blocks import (
    MapBlockError,
    MapObstacleRecord,
    MapPath,
    MapPoint,
    MapPose,
    MapQuad,
    MapWall,
    MapZone,
    decode_auto_zones,
    decode_carpet_mode_zones,
    decode_furniture,
    decode_ignored_photo_obstacles,
    decode_path,
    decode_photo_obstacles,
    decode_plain_obstacles,
    decode_point,
    decode_pose,
    decode_quads,
    decode_selected_rooms,
    decode_walls,
    decode_zones,
)
from custom_components.roborock_dashboard.parsing.map_file import (
    MapBlock,
    split_map_file,
)
from tests.map_helpers import block, le, map_file


def parsed(raw: bytes) -> MapBlock:
    return split_map_file(map_file(raw)).blocks[0]


def u16s(*values: int) -> bytes:
    return b"".join(le(value, 2) for value in values)


def reason_of(decoder: Callable[[MapBlock], Any], raw: bytes) -> str:
    with pytest.raises(MapBlockError) as error:
        decoder(parsed(raw))
    return error.value.reason


def pose(x: int, y: int, *angle: int) -> bytes:
    return le(x, 4) + le(y, 4) + b"".join(le(a, 4) for a in angle)


# Poses.


def test_a_pose_of_twelve_bytes_has_a_signed_angle() -> None:
    result = decode_pose(parsed(block(8, pose(4_000_000_000, 7, 0xFFFFFFFF))))
    assert result == MapPose(4_000_000_000, 7, -1)


def test_a_pose_of_eight_bytes_has_no_angle() -> None:
    assert decode_pose(parsed(block(1, pose(0, 65535)))) == MapPose(0, 65535, None)


def test_an_angle_above_255_stays_as_it_is() -> None:
    assert decode_pose(parsed(block(1, pose(1, 2, 300)))).angle == 300


@pytest.mark.parametrize("size", [0, 4, 9, 11, 13, 16])
def test_a_pose_of_another_length_is_refused(size: int) -> None:
    assert reason_of(decode_pose, block(8, bytes(size))) == "length"


# Paths.


def path_block(size: int, points: bytes, *, header: int = 20, num: int = 0) -> bytes:
    extra = le(size, 4) + le(0x1234, 4)
    return block(3, points, count=num, header_extra=extra[: header - 12])


def test_a_path_of_four_byte_points() -> None:
    raw = path_block(4, u16s(0, 1, 65535, 3, 5, 6))
    assert decode_path(parsed(raw)) == MapPath(
        4, 0x1234, (MapPoint(0, 1), MapPoint(65535, 3), MapPoint(5, 6))
    )


def test_a_path_of_eight_byte_points_reads_the_start_of_each() -> None:
    raw = path_block(8, u16s(1, 2, 9, 9) + u16s(3, 4, 9, 9))
    assert decode_path(parsed(raw)).points == (MapPoint(1, 2), MapPoint(3, 4))


def test_the_point_count_is_the_payload_over_the_size_not_num() -> None:
    raw = path_block(4, u16s(1, 2, 3, 4), num=99)
    assert decode_path(parsed(raw)).points == (MapPoint(1, 2), MapPoint(3, 4))


def test_an_empty_path_has_no_points_whatever_its_size() -> None:
    assert decode_path(parsed(path_block(0, b""))) == MapPath(0, 0x1234, ())


@pytest.mark.parametrize("size", [0, 2, 3])
def test_a_path_with_a_size_too_small_for_a_point_is_refused(size: int) -> None:
    assert reason_of(decode_path, path_block(size, bytes(12))) == "size"


def test_a_path_that_is_not_a_whole_number_of_points_is_refused() -> None:
    assert reason_of(decode_path, path_block(8, bytes(20))) == "size"


def test_a_path_header_shorter_than_twenty_bytes_is_refused() -> None:
    assert reason_of(decode_path, path_block(4, bytes(8), header=16)) == "header"
    assert reason_of(decode_path, block(3, bytes(8))) == "header"


# Zones, walls, quads.


def test_zones() -> None:
    raw = block(6, u16s(0, 1, 65535, 2) + u16s(5, 6, 7, 8), count=2)
    assert decode_zones(parsed(raw)) == (
        MapZone(0, 1, 65535, 2),
        MapZone(5, 6, 7, 8),
    )


def test_walls() -> None:
    raw = block(10, u16s(1, 2, 3, 4), count=1)
    assert decode_walls(parsed(raw)) == (MapWall(1, 2, 3, 4),)


def test_quads_have_four_points_in_file_order() -> None:
    raw = block(
        9,
        u16s(1, 2, 3, 4, 5, 6, 7, 8) + u16s(0, 0, 65535, 0, 65535, 65535, 0, 1),
        count=2,
    )
    first, second = decode_quads(parsed(raw))
    assert first == MapQuad(
        (MapPoint(1, 2), MapPoint(3, 4), MapPoint(5, 6), MapPoint(7, 8))
    )
    assert second.points[2] == MapPoint(65535, 65535)


@pytest.mark.parametrize(
    ("decoder", "stride"),
    [
        (decode_zones, 8),
        (decode_walls, 8),
        (decode_quads, 16),
        (decode_selected_rooms, 1),
    ],
)
def test_records_by_num_and_stride(
    decoder: Callable[[MapBlock], tuple[Any, ...]], stride: int
) -> None:
    for num in (0, 1, 2):
        assert len(decoder(parsed(block(6, bytes(num * stride), count=num)))) == num
    # Cut off by one byte, padded by one byte, or with a num that is not true.
    assert reason_of(decoder, block(6, bytes(2 * stride - 1), count=2)) == "length"
    assert reason_of(decoder, block(6, bytes(2 * stride + 1), count=2)) == "length"
    assert reason_of(decoder, block(6, bytes(2 * stride), count=3)) == "length"
    assert reason_of(decoder, block(6, bytes(stride), count=0)) == "length"


# A count in the header is optional: the real robot leaves it out on several
# blocks, and the payload then says how many records there are.
COUNTED = {
    6: decode_zones,
    9: decode_quads,
    10: decode_walls,
    11: decode_selected_rooms,
    12: decode_quads,
    13: decode_plain_obstacles,
    14: decode_plain_obstacles,
    15: decode_photo_obstacles,
    16: decode_ignored_photo_obstacles,
    19: decode_quads,
    21: decode_auto_zones,
    22: decode_quads,
    25: decode_furniture,
    36: decode_quads,
    39: decode_carpet_mode_zones,
}


@pytest.mark.parametrize("block_id", sorted(COUNTED))
def test_an_empty_block_with_an_eight_byte_header_is_no_problem(
    block_id: int,
) -> None:
    assert COUNTED[block_id](parsed(block(block_id))) == ()


@pytest.mark.parametrize(
    ("block_id", "stride", "records"),
    [(25, 23, 2), (36, 16, 3), (13, 5, 2), (16, 6, 2), (6, 8, 2), (21, 18, 1)],
)
def test_records_are_counted_by_the_payload_without_a_count(
    block_id: int, stride: int, records: int
) -> None:
    decoder = COUNTED[block_id]
    assert len(decoder(parsed(block(block_id, bytes(stride * records))))) == records
    assert reason_of(decoder, block(block_id, bytes(stride * records + 1))) == "length"
    # A count that agrees is as good, one that does not is a problem.
    payload = bytes(stride * records)
    assert len(decoder(parsed(block(block_id, payload, count=records)))) == records
    assert reason_of(decoder, block(block_id, payload, count=records + 1)) == "length"
    assert reason_of(decoder, block(block_id, payload, count=0)) == "length"


def test_photo_obstacles_need_a_count_to_know_their_size() -> None:
    assert reason_of(decode_photo_obstacles, block(15, bytes(16))) == "header"
    assert reason_of(decode_photo_obstacles, block(15, b"", count=1)) == "length"


def test_carpet_mode_zones_are_counted_by_the_payload_without_a_count() -> None:
    assert len(decode_carpet_mode_zones(parsed(block(39, bytes(40))))) == 2
    assert reason_of(decode_carpet_mode_zones, block(39, bytes(41))) == "length"
    assert reason_of(decode_carpet_mode_zones, block(39, bytes(40), count=1)) == (
        "length"
    )


def test_selected_rooms_are_one_byte_each() -> None:
    assert decode_selected_rooms(parsed(block(11, bytes([16, 3, 255]), count=3))) == (
        16,
        3,
        255,
    )


def test_a_goto_target_is_one_point() -> None:
    assert decode_point(parsed(block(7, u16s(65535, 0)))) == MapPoint(65535, 0)
    assert reason_of(decode_point, block(7, bytes(3))) == "length"
    assert reason_of(decode_point, block(7, bytes(5))) == "length"


# Obstacles.


def test_plain_obstacles_have_a_one_byte_type() -> None:
    raw = block(13, u16s(1, 2) + b"\x31" + u16s(65535, 0) + b"\xff", count=2)
    assert decode_plain_obstacles(parsed(raw)) == (
        MapObstacleRecord(1, 2, 0x31, None, None, None),
        MapObstacleRecord(65535, 0, 0xFF, None, None, None),
    )
    assert reason_of(decode_plain_obstacles, block(13, bytes(6), count=1)) == "length"


def test_ignored_photo_obstacles_have_a_one_byte_type_and_an_unread_byte() -> None:
    raw = block(16, u16s(1, 2) + b"\x31\xee", count=1)
    assert decode_ignored_photo_obstacles(parsed(raw)) == (
        MapObstacleRecord(1, 2, 0x31, None, None, None),
    )
    assert reason_of(decode_ignored_photo_obstacles, block(16, bytes(5), count=1)) == (
        "length"
    )


def photo_record(name: bytes, *numbers: int) -> bytes:
    return u16s(*numbers) + b"\0\0" + name


def test_photo_obstacles_of_stride_six_have_only_a_type() -> None:
    raw = block(15, u16s(1, 2, 49) + u16s(3, 4, 50), count=2)
    assert decode_photo_obstacles(parsed(raw)) == (
        MapObstacleRecord(1, 2, 49, None, None, None),
        MapObstacleRecord(3, 4, 50, None, None, None),
    )


def test_photo_obstacles_of_stride_ten_have_two_more_numbers() -> None:
    raw = block(15, u16s(1, 2, 49, 7, 8), count=1)
    assert decode_photo_obstacles(parsed(raw)) == (
        MapObstacleRecord(1, 2, 49, 7, 8, None),
    )


def test_a_stride_below_six_has_no_type_and_one_between_gives_no_name() -> None:
    assert decode_photo_obstacles(parsed(block(15, u16s(1, 2), count=1))) == (
        MapObstacleRecord(1, 2, None, None, None, None),
    )
    # A name is there only at size 28: at 30 bytes the same bytes are not read.
    long_record = u16s(1, 2, 3, 4, 5) + bytes(2) + b"photo-0123456789" + bytes(2)
    assert len(long_record) == 30
    assert decode_photo_obstacles(parsed(block(15, long_record, count=1))) == (
        MapObstacleRecord(1, 2, 3, 4, 5, None),
    )


def test_photo_obstacles_of_stride_28_carry_the_photo_id() -> None:
    name = b"photo-0123456789"
    absent = bytes(16)
    raw = block(
        15,
        photo_record(name, 1, 2, 3, 4, 5) + photo_record(absent, 6, 7, 8, 9, 10),
        count=2,
    )
    named, unnamed = decode_photo_obstacles(parsed(raw))
    assert named == MapObstacleRecord(1, 2, 3, 4, 5, "photo-0123456789")
    assert named.photo_id == "photo-0123456789"
    assert unnamed == MapObstacleRecord(6, 7, 8, 9, 10, None)
    assert "photo-0123" not in repr(named)


def test_a_photo_id_is_kept_byte_for_byte_with_its_nuls() -> None:
    name = b"ab" + bytes(14)
    raw = block(15, photo_record(name, 1, 2, 3, 4, 5), count=1)
    assert decode_photo_obstacles(parsed(raw))[0].photo_id == name.decode("ascii")


def test_a_name_that_is_not_ascii_gives_no_id_and_keeps_the_record() -> None:
    name = b"ab\xc3\xa9defghijklmno"
    raw = block(15, photo_record(name, 1, 2, 3, 4, 5), count=1)
    assert decode_photo_obstacles(parsed(raw)) == (
        MapObstacleRecord(1, 2, 3, 4, 5, None),
    )


def test_photo_obstacles_that_do_not_divide_evenly_are_refused() -> None:
    assert reason_of(decode_photo_obstacles, block(15, bytes(13), count=2)) == "length"
    assert reason_of(decode_photo_obstacles, block(15, bytes(3), count=1)) == "length"
    assert reason_of(decode_photo_obstacles, block(15, bytes(6), count=0)) == "length"


def test_no_photo_obstacles_is_an_empty_tuple() -> None:
    assert decode_photo_obstacles(parsed(block(15, b"", count=0))) == ()
