"""The camera word of a V1 vacuum: what may change in it, and when.

The robot keeps the options of its camera as the bits of one number, read with
``get_camera_status`` and written whole with ``set_camera_status``. The same number
holds live video, the consents given in the app and more, so a change takes the word
as the robot just gave it and touches only the bits of its option, and
``may_become`` looks at the result once more before it goes.
Compared with the app plugin. Pure Python, no Home Assistant; nothing here sends or
logs anything, and no error holds what the robot answered.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal

__all__ = [
    "CAMERA_ROWS",
    "CameraBlock",
    "CameraKey",
    "CameraRow",
    "camera_block",
    "changed_word",
    "is_on",
    "may_become",
    "parse_camera_status",
]

MAX_WORD: Final = 0x7FFF

RECOGNITION: Final = 1 << 0
PET_CARE: Final = 1 << 1
FILL_LIGHT: Final = 0b11 << 3
EXPLORING: Final = 1 << 6
PHOTOS: Final = 1 << 10
PHOTO_CONSENT: Final = 1 << 11
PET_PHOTOS: Final = 1 << 14

# The start of live video with two buttons on the robot: 0 off, 2 active.
CONFIRMING: Final = 0b11 << 12
WAITS_FOR_PRESS: Final = 1 << 12
UNKNOWN_CONFIRM: Final = 3 << 12

# Live video, its consent, exploring, the pet notice, the warning volume, the photo
# consent and the two-button start of video: no write of ours changes any of them.
NEVER: Final = (
    1 << 2 | 1 << 5 | EXPLORING | 1 << 7 | 0b11 << 8 | PHOTO_CONSENT | CONFIRMING
)

# Whether photos may be turned off while a clean runs.
PHOTOS_OFF_IN_CLEAN: Final = False

type CameraKey = Literal[
    "obstacle_recognition", "pet_care", "fill_light", "obstacle_photos", "pet_photos"
]
# Why an option cannot be changed now.
type CameraBlock = Literal[
    "camera_busy",
    "task_running",
    "recognition_off",
    "pet_care_off",
    "photos_off",
    "app_only",
]


@dataclass(frozen=True)
class CameraRow:
    """One option of the camera and its bits in the word."""

    key: CameraKey
    # Its own bits, and what they are when it is on and when it is off.
    mask: int
    on: int
    off: int = 0
    # The options that cannot work without it: cleared with it, never set.
    with_off: int = 0
    # A clean holds it back.
    idle_only: bool = True
    # It makes the vacuum take photos.
    photos: bool = False
    # It may be turned off while a clean runs, also when ``idle_only``.
    off_in_clean: bool = False


CAMERA_ROWS: Final = (
    CameraRow(
        "obstacle_recognition",
        RECOGNITION,
        RECOGNITION,
        with_off=PHOTOS | PET_PHOTOS,
    ),
    CameraRow("pet_care", PET_CARE, PET_CARE, with_off=PET_PHOTOS),
    # On is "by itself, when it is dark".
    CameraRow("fill_light", FILL_LIGHT, 0, off=0b10 << 3, idle_only=False),
    CameraRow(
        "obstacle_photos",
        PHOTOS,
        PHOTOS,
        with_off=PET_PHOTOS,
        photos=True,
        off_in_clean=PHOTOS_OFF_IN_CLEAN,
    ),
    CameraRow(
        "pet_photos",
        PET_PHOTOS,
        PET_PHOTOS,
        photos=True,
        off_in_clean=PHOTOS_OFF_IN_CLEAN,
    ),
)


def parse_camera_status(response: object) -> int:
    """The word of a ``get_camera_status`` answer: a list with one number.

    Raises ``ValueError`` for anything else, without the answer in its message.
    """
    if not (isinstance(response, list) and len(response) == 1):
        raise ValueError("no camera status")
    [word] = response
    # Not ``isinstance``: ``True`` is an ``int`` too.
    if type(word) is not int or not 0 <= word <= MAX_WORD:
        raise ValueError("no camera status")
    return word


def is_on(row: CameraRow, word: int) -> bool:
    """Whether the option is on; a fill light of 1 or 3 is off, as in the app."""
    return word & row.mask == row.on


def changed_word(row: CameraRow, word: int, *, on: bool) -> int:
    """The word with the option turned on or off, all other bits as they were.

    Off also clears the options that cannot work without it (``with_off``).
    """
    if on:
        return word & ~row.mask | row.on
    return (word & ~row.mask | row.off) & ~row.with_off


def may_become(row: CameraRow, before: int, after: int, *, on: bool) -> bool:
    """Whether a write may change the word so; asked of every word before it goes.

    A second look that does not use ``changed_word``.
    """
    changed = before ^ after
    allowed = row.mask if on else row.mask | row.with_off
    # Photos begin with their own bit, or as one that was left set and waits for the
    # row (off leaves none of these).
    begins = (changed | row.with_off) & after & (PHOTOS | PET_PHOTOS)
    return (
        0 <= after <= MAX_WORD
        # What was asked.
        and after & row.mask == (row.on if on else row.off)
        and not changed & NEVER
        and not changed & ~allowed
        # These only ever go off, and always with the row.
        and (on or not after & row.with_off)
        # No photos without the consent.
        and not (begins and not before & PHOTO_CONSENT)
    )


def camera_block(
    row: CameraRow, word: int, *, on: bool, task_running: bool, may_take_photos: bool
) -> CameraBlock | None:
    """Why the option cannot be turned on (``on``) or off now, ``None`` if it can.

    The reason belongs to the direction: turning photos off waits for no consent
    and no other option. ``may_take_photos``: whether the app's consent, as the word
    holds it, counts for this robot.
    """
    confirm = word & CONFIRMING
    if confirm == WAITS_FOR_PRESS or (on and confirm == UNKNOWN_CONFIRM):
        return "camera_busy"
    if task_running and row.idle_only and (on or not row.off_in_clean):
        return "task_running"
    if not on:
        exploring = row.key == "obstacle_recognition" and word & EXPLORING
        return "app_only" if exploring else None
    if missing := _missing_option(row, word):
        return missing
    # Photos would begin: by the row itself, or as a photo bit is set that waits
    # for it.
    begins = row.photos or word & row.with_off
    if begins and not (word & PHOTO_CONSENT and may_take_photos):
        return "app_only"
    return None


def _missing_option(row: CameraRow, word: int) -> CameraBlock | None:
    """The first option that is off and that this one needs to be turned on."""
    if row.key in ("obstacle_recognition", "fill_light"):
        return None
    if not word & RECOGNITION:
        return "recognition_off"
    if row.key == "pet_photos":
        if not word & PET_CARE:
            return "pet_care_off"
        if not word & PHOTOS:
            return "photos_off"
    return None
