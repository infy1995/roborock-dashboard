"""The commands the simulated vacuum may receive: reads and allowed writes.

Each command is marked with who sends it: core's Roborock integration (`core`),
ours (`ours`) or both; a write with `core on tap` (a core service the card calls
on a user's tap) or `ours` (the allowlist of our control command). A command that
is not listed here fails the test that sent it (see the `simulated` fixture), so
a core or integration change that starts to send something new, or to write
something that is not allowed, is noticed. The check is by command name: when a
listed write is sent is pinned by the tests of that write.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from custom_components.roborock_dashboard.control import RULES

if TYPE_CHECKING:
    from tests.sim.vacuum import SimulatedVacuum

type Sender = Literal["core", "ours"]

CORE: frozenset[Sender] = frozenset({"core"})
OURS: frozenset[Sender] = frozenset({"ours"})
BOTH: frozenset[Sender] = CORE | OURS

type Writer = Literal["core on tap", "ours"]

# The writes that may reach the robot (AGENTS.md, Scope and safety). The card
# calls core's `vacuum.start`, `vacuum.pause` and `vacuum.return_to_base` on a
# user's tap, which core sends as the first three (`vacuum.start` sends the resume
# commands of a paused zone or room clean instead; as core's they join when a test
# of the card's tap reaches them), and `vacuum.locate`, sent as `find_me`. Ours
# sends `app_start` too (`whole_home` and `back_to_clean`). The routine buttons the
# card presses go to Roborock's cloud, not as a command to the robot, so they
# have no row. A change that sends another write adds it here, and
# to the allowlist it belongs to.
CORE_ON_TAP: frozenset[Writer] = frozenset({"core on tap"})
OURS_WRITE: frozenset[Writer] = frozenset({"ours"})
CORE_WRITES: dict[str, frozenset[Writer]] = {
    "app_start": CORE_ON_TAP,
    "app_pause": CORE_ON_TAP,
    "app_charge": CORE_ON_TAP,
    "find_me": CORE_ON_TAP,
    # Core's switch of the dock's washing turned off; it stops the dock's jobs too
    # (compared with the app plugin, not yet tried on a robot).
    "app_stop_wash": CORE_ON_TAP,
}
# Ours: exactly what the rows of the allowlist (`control.RULES`) may send
# (written out in `test_control.py`, so that a new one is a visible edit).
CONTROL_WRITES: dict[str, frozenset[Writer]] = {
    name: OURS_WRITE for rule in RULES for name in rule.sends
}
WRITES: dict[str, frozenset[Writer]] = {
    name: CORE_WRITES.get(name, frozenset()) | CONTROL_WRITES.get(name, frozenset())
    for name in CORE_WRITES.keys() | CONTROL_WRITES.keys()
}

READ_ONLY: dict[str, frozenset[Sender]] = {
    # Core: the coordinator's setup and polls, the home and map traits.
    # Ours too: the cleaning sequence (`seq_type`), which core's status lacks.
    "get_status": BOTH,
    "get_consumable": CORE,
    # Ours too: do not disturb, as its changes are built from an answer of now.
    "get_dnd_timer": BOTH,
    "get_clean_summary": CORE,
    # Ours too: the robot's region, once per run, for the carpets and the rooms, and
    # where it keeps its schedules.
    "app_get_init_status": BOTH,
    "get_network_info": CORE,
    "get_map_v1": CORE,
    "get_multi_maps_list": CORE,
    "get_room_mapping": CORE,
    "get_sound_volume": CORE,
    "get_child_lock_status": CORE,
    "get_flow_led_status": CORE,
    "get_valley_electricity_timer": CORE,
    "get_dust_collection_mode": CORE,
    "get_wash_towel_mode": CORE,
    "get_smart_wash_params": CORE,
    # Ours: live reads, the history's timelines, past maps and photos.
    "get_clean_detail": OURS,
    "get_rt_clean_detail": OURS,
    "get_clean_record_map": OURS,
    # The library's question whether the robot takes photos, and our own reads around a
    # change of an option of the camera.
    "get_camera_status": OURS,
    # Ours: the cleaning order of the rooms, on a client's request.
    "get_clean_sequence": OURS,
    # Ours: the settings of each room, on a client's request, around a change
    # and before a start of rooms with them.
    "get_customize_clean_mode": OURS,
    # Ours: the settings of the dock that core does not read, on a client's request.
    "get_wash_water_temperature": OURS,
    "get_auto_delivery_cleaning_fluid": OURS,
    "app_get_dryer_setting": OURS,
    # Ours: the same of the carpets; `get_prop` asks for the whole status, which has
    # `switch_status`, also right before a change of them or of the camera's options.
    "get_carpet_clean_mode": OURS,
    "get_carpet_mode": OURS,
    "app_get_carpet_deep_clean_status": OURS,
    "app_get_robot_setting": OURS,
    "get_prop": OURS,
    # Ours: the same of the floors, with `app_get_robot_setting` and `get_prop`.
    "get_right_brush_stretch_status": OURS,
    "get_stretch_tag_status": OURS,
    "get_gap_deep_clean_status": OURS,
    "get_dirty_object_detect_status": OURS,
    "get_pet_supplies_deep_clean_status": OURS,
    # Ours: the same of the robot's own settings that core does not read.
    "get_voice_service_switch": OURS,
    "get_ap_mic_led_status": OURS,
    "get_led_status": OURS,
    "get_offline_map_status": OURS,
    # Ours: the schedules the robot keeps, and the zone of their times.
    "get_timezone": OURS,
    "get_timer_summary": OURS,
    "get_timer_detail": OURS,
    "get_random_pkey": OURS,
    "get_photo": OURS,
    # Ours: the photos of a patrol at one place, on a user's tap only.
    "get_patrol_photo": OURS,
    # Both: core reads the last clean, we read every record of the history.
    "get_clean_record": BOTH,
}


def check_received(vacuum: SimulatedVacuum) -> None:
    """Fail unless each request was read, known, and a read or an allowed write."""
    undecoded = len(vacuum.undecoded)
    assert undecoded == 0, (
        f"the simulated vacuum could not read {undecoded} request(s): has "
        "python-roborock changed how it encodes them?"
    )
    allowed = READ_ONLY.keys() | WRITES.keys()
    written = sorted({m for m, _ in vacuum.sent if m not in allowed})
    assert written == [], (
        f"commands outside READ_ONLY and WRITES reached the robot: {written}"
    )
    unknown = vacuum.unknown_commands()
    assert unknown == [], f"the simulated vacuum does not know {unknown}"
