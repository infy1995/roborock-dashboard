"""The camera word: which bits a change may touch, and when it may be made.

The words and masks are written out as numbers here, never taken from the module:
a wrong mask of the module would agree with itself.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import replace

import pytest

from custom_components.roborock_dashboard.parsing.camera_status import (
    CAMERA_ROWS,
    CameraBlock,
    CameraKey,
    CameraRow,
    camera_block,
    changed_word,
    is_on,
    may_become,
    parse_camera_status,
)

ROWS = {row.key: row for row in CAMERA_ROWS}
WORDS = range(32768)

# Live video (2) and its consent (5), exploring (6), the pet notice (7), the warning
# volume (8 and 9), the photo consent (11), the two-button start of video (12, 13).
FORBIDDEN = 0x3BE4
FORBIDDEN_BITS = (2, 5, 6, 7, 8, 9, 11, 12, 13)

RECOGNITION = 1
PET_CARE = 2
EXPLORING = 64
PHOTOS = 1024
CONSENT = 2048
WAITS_FOR_PRESS = 4096
ACTIVE = 8192
UNKNOWN_CONFIRM = 12288
PET_PHOTOS = 16384

# Bits 0, 1, 2, 5, 7, 8, 10, 11, 13 and 14: every option on, with live video.
ALL_ON = 28071

# The row, the word before and the word after, and the direction.
GOLDEN: list[tuple[CameraKey, int, int, bool]] = [
    ("obstacle_recognition", 28071, 10662, False),
    ("obstacle_recognition", 10662, 10663, True),
    ("pet_care", 28071, 11685, False),
    ("pet_care", 11685, 11687, True),
    ("fill_light", 28071, 28087, False),
    ("fill_light", 28087, 28071, True),
    ("obstacle_photos", 28071, 10663, False),
    ("obstacle_photos", 10663, 11687, True),
    ("pet_photos", 28071, 11687, False),
    ("pet_photos", 11687, 28071, True),
]
golden = pytest.mark.parametrize(("key", "before", "after", "on"), GOLDEN)

# Of each row: its own bits, and those that go off with it.
OWN_BITS: dict[CameraKey, int] = {
    "obstacle_recognition": 1 << 0,
    "pet_care": 1 << 1,
    "fill_light": 1 << 3 | 1 << 4,
    "obstacle_photos": 1 << 10,
    "pet_photos": 1 << 14,
}
OFF_WITH_IT: dict[CameraKey, int] = {
    "obstacle_recognition": 1 << 10 | 1 << 14,
    "pet_care": 1 << 14,
    "fill_light": 0,
    "obstacle_photos": 1 << 14,
    "pet_photos": 0,
}


def _every_change() -> Iterator[tuple[CameraRow, int, bool, int]]:
    """Every word, row and direction, with the word it becomes."""
    for row in CAMERA_ROWS:
        for on in (True, False):
            for word in WORDS:
                yield row, word, on, changed_word(row, word, on=on)


def _block(
    key: CameraKey,
    word: int,
    *,
    on: bool,
    task_running: bool = False,
    may_take_photos: bool = True,
) -> CameraBlock | None:
    return camera_block(
        ROWS[key],
        word,
        on=on,
        task_running=task_running,
        may_take_photos=may_take_photos,
    )


@golden
def test_a_change_gives_the_written_out_word(
    key: CameraKey, before: int, after: int, on: bool
) -> None:
    row = ROWS[key]

    assert changed_word(row, before, on=on) == after
    assert may_become(row, before, after, on=on)
    assert is_on(row, before) is not on
    assert is_on(row, after) is on


def test_the_table_holds_the_bits_of_each_option() -> None:
    assert {row.key: row.mask for row in CAMERA_ROWS} == OWN_BITS
    assert {row.key: row.with_off for row in CAMERA_ROWS} == OFF_WITH_IT
    assert [row.key for row in CAMERA_ROWS] == list(OWN_BITS)
    assert {row.key for row in CAMERA_ROWS if row.photos} == {
        "obstacle_photos",
        "pet_photos",
    }
    assert {row.key for row in CAMERA_ROWS if not row.idle_only} == {"fill_light"}
    # Photos off waits for the end of a clean, too.
    assert not any(row.off_in_clean for row in CAMERA_ROWS)


@pytest.mark.parametrize(
    ("bits", "on"), [(0, True), (1 << 3, False), (1 << 4, False), (3 << 3, False)]
)
def test_the_fill_light_is_on_only_when_it_is_automatic(bits: int, on: bool) -> None:
    assert is_on(ROWS["fill_light"], bits) is on


def test_no_word_loses_or_gains_a_bit_that_is_not_ours() -> None:
    # One loop, as a parametrized case per word would take minutes.
    for row, word, on, after in _every_change():
        changed = word ^ after
        case = (row.key, word, on, after)
        assert not changed & FORBIDDEN, case
        if on:
            assert not changed & ~OWN_BITS[row.key], case
        else:
            assert not changed & ~(OWN_BITS[row.key] | OFF_WITH_IT[row.key]), case
            may_set = 1 << 4 if row.key == "fill_light" else 0
            assert not changed & after & ~may_set, case
        assert is_on(row, after) is on, case
        assert changed_word(row, after, on=on) == after, case


def test_every_change_may_go_unless_photos_begin_without_consent() -> None:
    for row, word, on, after in _every_change():
        # Set by this change, or left set and waiting for the option turned on.
        waiting = OFF_WITH_IT[row.key] if on else 0
        begins = (~word | waiting) & after & (PHOTOS | PET_PHOTOS)
        expected = not (begins and not word & CONSENT)
        assert may_become(row, word, after, on=on) is expected, (row.key, word, on)


@golden
def test_the_second_look_refuses_what_was_not_asked(
    key: CameraKey, before: int, after: int, on: bool
) -> None:
    row = ROWS[key]

    # The opposite of what was asked, and nothing changed at all.
    assert not may_become(row, before, after, on=not on)
    assert not may_become(row, before, before, on=on)
    # Any other bit: a forbidden one, one of another row, or one that goes off with
    # this row and stayed on.
    for bit in range(16):
        assert not may_become(row, before, after ^ 1 << bit, on=on), bit


@pytest.mark.parametrize("bit", FORBIDDEN_BITS)
@pytest.mark.parametrize("on", [True, False])
def test_a_forbidden_bit_is_refused_even_if_the_table_held_it(
    bit: int, on: bool
) -> None:
    own = 1 << bit
    wrong_mask = CameraRow("pet_care", PET_CARE | own, PET_CARE | own if on else 0)
    before, after = (CONSENT & ~own, CONSENT | PET_CARE | own)
    if not on:
        before, after = after, before

    assert not may_become(wrong_mask, before, after, on=on)

    wrong_with_off = CameraRow("pet_care", PET_CARE, PET_CARE, with_off=own)
    assert not may_become(wrong_with_off, PET_CARE | own, 0, on=False)


@pytest.mark.parametrize(
    ("key", "bit"),
    [
        ("obstacle_recognition", PHOTOS),
        ("obstacle_recognition", PET_PHOTOS),
        ("pet_care", PET_PHOTOS),
        ("obstacle_photos", PET_PHOTOS),
    ],
)
@pytest.mark.parametrize("on", [True, False])
def test_an_option_that_goes_off_with_a_row_is_never_set_by_it(
    key: CameraKey, bit: int, on: bool
) -> None:
    own = OWN_BITS[key]
    before, after = (0, own) if on else (own, 0)

    assert may_become(ROWS[key], CONSENT | before, CONSENT | after, on=on)
    assert not may_become(ROWS[key], CONSENT | before, CONSENT | after | bit, on=on)


@pytest.mark.parametrize(
    ("key", "after", "left_on"),
    [
        ("obstacle_recognition", 10662, PHOTOS),
        ("obstacle_recognition", 10662, PET_PHOTOS),
        ("obstacle_recognition", 10662, PHOTOS | PET_PHOTOS),
        ("pet_care", 11685, PET_PHOTOS),
        ("obstacle_photos", 10663, PET_PHOTOS),
    ],
)
def test_a_row_goes_off_only_with_the_options_that_need_it(
    key: CameraKey, after: int, left_on: int
) -> None:
    assert may_become(ROWS[key], ALL_ON, after, on=False)
    assert not may_become(ROWS[key], ALL_ON, after | left_on, on=False)


@pytest.mark.parametrize("key", ["obstacle_photos", "pet_photos"])
def test_photos_never_begin_without_the_consent(key: CameraKey) -> None:
    row, own = ROWS[key], OWN_BITS[key]
    before = RECOGNITION | PET_CARE

    assert not may_become(row, before, before | own, on=True)
    # Nor with the consent given by the same write.
    assert not may_become(row, before, before | own | CONSENT, on=True)
    assert may_become(row, before | CONSENT, before | own | CONSENT, on=True)
    # Off needs none.
    assert may_become(row, before | own, before, on=False)


@pytest.mark.parametrize(
    ("key", "before", "after"),
    [
        # Bit 10, bit 14 and both left set, without bit 11.
        ("obstacle_recognition", 1026, 1027),
        ("obstacle_recognition", 16386, 16387),
        ("obstacle_recognition", 17410, 17411),
        ("pet_care", 16385, 16387),
    ],
)
def test_photos_left_set_do_not_begin_with_the_option_they_wait_for(
    key: CameraKey, before: int, after: int
) -> None:
    assert not may_become(ROWS[key], before, after, on=True)
    assert may_become(ROWS[key], before | CONSENT, after | CONSENT, on=True)


@pytest.mark.parametrize("row", CAMERA_ROWS, ids=lambda row: row.key)
@pytest.mark.parametrize("on", [True, False])
def test_a_word_out_of_range_is_refused(row: CameraRow, on: bool) -> None:
    after = CONSENT | (row.on if on else row.off)

    # The bit is there before and after, so only the range refuses it.
    assert may_become(row, CONSENT, after, on=on)
    assert not may_become(row, 32768 | CONSENT, 32768 | after, on=on)
    assert not may_become(row, after, 32768, on=on)
    assert not may_become(row, after - 32768, after - 32768, on=on)


@pytest.mark.parametrize("key", list(OWN_BITS))
@pytest.mark.parametrize("on", [True, False])
def test_the_two_button_start_of_video_holds_changes(key: CameraKey, on: bool) -> None:
    ready = RECOGNITION | PET_CARE | PHOTOS | CONSENT

    assert _block(key, ready | WAITS_FOR_PRESS, on=on) == "camera_busy"
    assert _block(key, ready | UNKNOWN_CONFIRM, on=on) == (
        "camera_busy" if on else None
    )
    assert _block(key, ready, on=on) is None
    assert _block(key, ready | ACTIVE, on=on) is None


@pytest.mark.parametrize("key", list(OWN_BITS))
@pytest.mark.parametrize("on", [True, False])
def test_a_clean_holds_all_but_the_fill_light(key: CameraKey, on: bool) -> None:
    expected = None if key == "fill_light" else "task_running"

    assert _block(key, ALL_ON, on=on, task_running=True) == expected
    # It goes before what the row needs, and after the camera's own wait.
    assert _block(key, EXPLORING, on=on, task_running=True) == expected
    busy = _block(key, WAITS_FOR_PRESS, on=on, task_running=True)
    assert busy == "camera_busy"


@pytest.mark.parametrize("key", ["obstacle_photos", "pet_photos"])
def test_photos_off_can_be_let_through_a_clean_but_not_on(key: CameraKey) -> None:
    row = replace(ROWS[key], off_in_clean=True)

    def block(on: bool) -> CameraBlock | None:
        return camera_block(row, ALL_ON, on=on, task_running=True, may_take_photos=True)

    assert block(on=False) is None
    assert block(on=True) == "task_running"


@pytest.mark.parametrize(
    ("key", "word", "expected"),
    [
        ("obstacle_recognition", 0, None),
        ("fill_light", 0, None),
        ("pet_care", 0, "recognition_off"),
        ("pet_care", RECOGNITION, None),
        ("obstacle_photos", CONSENT, "recognition_off"),
        ("obstacle_photos", RECOGNITION | CONSENT, None),
        ("obstacle_photos", RECOGNITION, "app_only"),
        # In this order, down to the consent.
        ("pet_photos", 0, "recognition_off"),
        ("pet_photos", RECOGNITION, "pet_care_off"),
        ("pet_photos", RECOGNITION | PHOTOS, "pet_care_off"),
        ("pet_photos", RECOGNITION | PET_CARE, "photos_off"),
        ("pet_photos", RECOGNITION | PET_CARE | PHOTOS, "app_only"),
        ("pet_photos", RECOGNITION | PET_CARE | PHOTOS | CONSENT, None),
    ],
)
def test_what_an_option_needs_to_be_turned_on(
    key: CameraKey, word: int, expected: CameraBlock | None
) -> None:
    assert _block(key, word, on=True) == expected


@pytest.mark.parametrize(
    ("key", "word"),
    [
        ("obstacle_recognition", PHOTOS),
        ("obstacle_recognition", PET_PHOTOS),
        ("pet_care", RECOGNITION | PET_PHOTOS),
        ("obstacle_photos", RECOGNITION),
        ("pet_photos", RECOGNITION | PET_CARE | PHOTOS),
    ],
)
def test_photos_that_would_begin_need_the_consent_and_the_robot(
    key: CameraKey, word: int
) -> None:
    assert _block(key, word, on=True) == "app_only"
    assert _block(key, word | CONSENT, on=True, may_take_photos=False) == "app_only"
    assert _block(key, word | CONSENT, on=True) is None


def test_no_word_lets_photos_begin_without_the_consent() -> None:
    for row in CAMERA_ROWS:
        if row.key == "fill_light":
            continue
        # The photos this option takes, or that wait for it.
        photos = (OWN_BITS[row.key] | OFF_WITH_IT[row.key]) & (PHOTOS | PET_PHOTOS)
        for word in WORDS:
            for allowed in (True, False):
                block = _block(row.key, word, on=True, may_take_photos=allowed)
                if block is None and changed_word(row, word, on=True) & photos:
                    assert allowed, (row.key, word)
                    assert word & CONSENT, (row.key, word)


@pytest.mark.parametrize("key", list(OWN_BITS))
def test_off_waits_for_nothing_but_the_camera_and_the_clean(key: CameraKey) -> None:
    for word in WORDS:
        expected: CameraBlock | None = None
        if word & UNKNOWN_CONFIRM == WAITS_FOR_PRESS:
            expected = "camera_busy"
        elif key == "obstacle_recognition" and word & EXPLORING:
            expected = "app_only"
        assert _block(key, word, on=False, may_take_photos=False) == expected, word


def test_exploring_holds_only_recognition_off() -> None:
    word = ALL_ON | EXPLORING

    assert _block("obstacle_recognition", word, on=False) == "app_only"
    for key in OWN_BITS:
        assert _block(key, word, on=True) is None
        if key != "obstacle_recognition":
            assert _block(key, word, on=False) is None


@pytest.mark.parametrize("word", [0, 28071, 32767])
def test_the_answer_is_a_list_with_the_word(word: int) -> None:
    assert parse_camera_status([word]) == word


@pytest.mark.parametrize(
    "response",
    [[32768], [-1], [True], [1, 2], [], 5, [[5]], ["5"], [5.0], (5,), {"0": 5}, None],
    ids=repr,
)
def test_any_other_answer_is_no_word(response: object) -> None:
    # The message is fixed: it never holds what the robot answered.
    with pytest.raises(ValueError, match=r"^no camera status$"):
        parse_camera_status(response)
