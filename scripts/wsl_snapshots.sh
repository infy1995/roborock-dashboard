#!/usr/bin/env bash
# Regenerate the scenario snapshots of the card demo (card/demo/scenarios/) in
# WSL, from what the integration sends on the simulated vacuum.
# Usage: wsl -- bash -l scripts/wsl_snapshots.sh
# The scenario tests run in the copy of scripts/wsl_test.sh with the update
# flag; when they pass, the folders of the scenarios are copied back. It takes
# the same lock as wsl_test.sh, and keeps it until the copy is done.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="$HOME/.cache/wsl-builds/roborock-dashboard-py"
SCENARIOS=card/demo/scenarios

mkdir -p "$(dirname "$BUILD")"
exec 9>"$BUILD.lock"
if ! flock -n 9; then
  echo "waiting for another run of the tests"
  flock 9
fi
ROBOROCK_BUILD_LOCKED=1 ROBOROCK_UPDATE_SNAPSHOTS=1 \
  bash "$REPO/scripts/wsl_test.sh" -k scenario_snapshots --no-cov

mkdir -p "$REPO/$SCENARIOS"
# The folders only: the README next to them is written by hand.
for dir in "$REPO/$SCENARIOS"/*/; do
  rm -rf "$dir"
done
for dir in "$BUILD/$SCENARIOS"/*/; do
  cp -r "$dir" "$REPO/$SCENARIOS/"
done
