#!/usr/bin/env bash
# Put the boards of docs/design/card beside the card demo in the matching state,
# in WSL, in the Playwright container of the browser tests; see
# CONTRIBUTING.md#mockups.
# Usage: wsl -- bash -l scripts/wsl_mockup_guard.sh [board ...]
# Without arguments it takes every board of docs/design/card/boards.json; a board
# is named by its file name, with or without `.html` or a path. The PNG files go
# to a new folder outside the repository, which it prints at the end, with
# notes.txt, run.log and demo.log. It never fails on a difference: only when a
# board or its demo state could not be rendered, or boards.json names a state,
# view or theme that the demo does not have.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/card_common.sh"
# The build folder of the browser tests: their sources, node_modules and lock.
BUILD="$HOME/.cache/wsl-builds/roborock-dashboard-e2e"
NPM_CACHE="$HOME/.cache/wsl-builds/npm-e2e"
GUARD="$HOME/.cache/wsl-builds/roborock-dashboard-guard"
# Not the demo's own port (5180), which the browser tests use.
PORT=5181
# The boards asked for, by name: a path or a name with `.html` gives its file
# name. Checked before the lock and the container, so a wrong name fails fast.
names=()
for arg in "$@"; do
  name="$(basename "$arg")"
  names+=("${name%.html}")
done
if [ "${#names[@]}" -gt 0 ]; then
  node -e '
    const { boards } = require(process.argv[1]);
    const known = boards.map((board) => board.file.replace(/\.html$/, ""));
    const unknown = process.argv.slice(2).filter((name) => !known.includes(name));
    if (unknown.length) {
      console.error(`no such board: ${unknown.join(", ")}\nknown: ${known.join(", ")}`);
      process.exit(1);
    }
  ' "$REPO/docs/design/card/boards.json" "${names[@]}"
fi
# One run at a time, the browser tests included: a second copy would replace the
# sources under a running one. Held until the script ends.
mkdir -p "$BUILD"
exec 9>"$BUILD/lock"
if ! flock -n 9; then
  echo "waiting for another run of the browser tests or of the mockup guard"
  flock 9
fi
# A new folder per run, made under the lock, so two runs never share one.
mkdir -p "$GUARD"
OUT="$(mktemp -d "$GUARD/$(date +%Y%m%d-%H%M%S)-XXXX")"
copy_card
# copy_card copies only card/; the driver goes into the card folder so that it
# finds Playwright in its node_modules.
cp "$REPO/scripts/mockup_guard.mjs" "$BUILD/card/mockup_guard.mjs"
rm -rf "$BUILD/design"
mkdir -p "$BUILD/design"
cp -r "$REPO/docs/design/card" "$BUILD/design/card"
mkdir -p "$NPM_CACHE" "$OUT"
version="$(node -p "require('./package-lock.json').packages['node_modules/@playwright/test'].version")"
image="mcr.microsoft.com/playwright:v${version}-noble"
# The same node_modules and stamp as wsl_e2e.sh: installed anew only when
# package.json, the lock file or the image changed, or the last install did not
# finish.
deps="$image $(cat package.json package-lock.json | sha256sum | cut -d' ' -f1)"
status=0
docker run --rm --ipc=host --user "$(id -u):$(id -g)" -e HOME=/tmp -e DEPS="$deps" \
  -e PORT="$PORT" -v "$BUILD:/work" -v "$NPM_CACHE:/tmp/.npm" -v "$OUT:/out" \
  -w /work/card "$image" \
  bash -c '
    set -e
    if [ ! -d node_modules ] || [ "$(cat /work/deps.stamp 2>/dev/null)" != "$DEPS" ]; then
      rm -f /work/deps.stamp
      npm ci --no-audit --no-fund && echo "$DEPS" > /work/deps.stamp
    fi
    # The demo, stopped with the container when the driver is done.
    npm run demo -- --port "$PORT" > /out/demo.log 2>&1 &
    node mockup_guard.mjs --demo "http://127.0.0.1:$PORT" --boards /work/design/card \
      --out /out "$@"
  ' guard "${names[@]}" 2>&1 | tee "$OUT/run.log" || status=$?
echo "pictures: $OUT"
# The status of the run. Not with `exit`: a login shell then runs ~/.bash_logout,
# whose status would take its place.
(exit "$status")
