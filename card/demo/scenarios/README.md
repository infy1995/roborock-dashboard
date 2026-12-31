# Scenario snapshots

What the integration sends on the simulated vacuum, recorded for the card's demo,
e2e and mockup guard: one folder per scenario of `tests/sim/scenarios.py`, with
`frames.json` and the pictures it names. The folders `wet-dry-*` are those of
`tests/sim/wet_dry_scenarios.py`, of a simulated wet-dry vacuum: their frames are
what `subscribe_wet_dry` sends, `history` and `statistics` what `wet_dry_history` and
`wet_dry_statistics` answer at the first one, `vacuum` is a made-up name of the device, and they
have no pictures, entities or replies.

The folders are generated; do not edit them. Regenerate them after a change of
what the integration sends or of core's map picture:

    wsl -- bash -l scripts/wsl_snapshots.sh

`tests/integration/test_scenario_snapshots.py` fails while they are stale, and
`tests/repo/test_scenario_policy.py` checks what may be in them: only made-up
values of the simulator, no pictures with metadata, `frames.json` under 256 KiB
and each picture under 128 KiB.

In `frames.json`, `instant` is the frozen time of the recording, `vacuum` the
entity of the vacuum and `entities` what the card reads of the registries for
every entity of the frames: its `platform`, its `translation_key` (or null) and
its `device`, `vacuum` or `dock` (made-up names: the reader builds the devices,
the dock's identifier being the vacuum's with `_dock`).

Each frame has the entity `states` the card reads, the `pictures` of its image
entities, the first message of each subscription (`events`) and the answer of
each command (`replies`), each with its `request` without `id` and `fetch`. The
history is recorded with the largest `limit`. A link in a payload is replaced by
the name of the picture it led to.

`states` and `pictures` are whole in every frame. An event or a reply is stored
only in the frame where it first appears or changes: what a request answers in
frame N is the latest one for it in frames 0 to N.

The photo of each pin (`obstacle_photo`) is asked once, after the last frame,
and stored in the frame where the pin first appears. Only successful answers are
recorded, but for the photos of a patrol (`patrol_photos`, asked for every place of
its map in the frame of its record): those the vacuum no longer has are stored as
`refused`, the code, in place of `result`. The demo makes some refusals by hand (of the history, a record and a
change of a photo), but none of `obstacle_photo`: those are pinned by the unit
tests of the card only.
