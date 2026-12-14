# Scenario snapshots

What the integration sends on the simulated vacuum, recorded for the card's demo,
e2e and mockup guard: one folder per scenario of `tests/sim/scenarios.py`, with
`frames.json` and the pictures it names.

The folders are generated; do not edit them. Regenerate them after a change of
what the integration sends or of core's map picture:

    wsl -- bash -l scripts/wsl_snapshots.sh

`tests/integration/test_scenario_snapshots.py` fails while they are stale, and
`tests/repo/test_scenario_policy.py` checks what may be in them: only made-up
values of the simulator, no pictures with metadata, `frames.json` under 256 KiB
and each picture under 128 KiB.

In `frames.json`, `instant` is the frozen time of the recording and `vacuum` the
entity of the vacuum. Each frame has the entity `states` the card reads, the
`pictures` of its image entities, the first message of each subscription
(`events`) and the answer of each command (`replies`), each with its `request`
without `id` and `fetch`. The history is recorded with the largest `limit`.
A link in a payload is replaced by the name of the picture it led to.
