#!/usr/bin/env bash
# Run the browser tests of the card in WSL, in the Playwright container of the
# locked version, so that no browser is installed into WSL.
# Usage: wsl -- bash -l scripts/wsl_e2e.sh [arguments of `playwright test`]
# It runs a copy of the sources of its own. The screenshots and the report stay
# there; nothing is copied back into the repository.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/card_common.sh"
BUILD="$HOME/.cache/wsl-builds/roborock-dashboard-e2e"
NPM_CACHE="$HOME/.cache/wsl-builds/npm-e2e"
copy_card
mkdir -p "$NPM_CACHE"
version="$(node -p "require('./package-lock.json').packages['node_modules/@playwright/test'].version")"
image="mcr.microsoft.com/playwright:v${version}-noble"
# node_modules stays between runs. It is installed anew when the lock file or the
# image changed, or the last install did not finish: the stamp says what it holds.
deps="$image $(sha256sum package-lock.json | cut -d' ' -f1)"
status=0
docker run --rm --ipc=host --user "$(id -u):$(id -g)" -e HOME=/tmp -e CI=1 -e DEPS="$deps" \
  -v "$BUILD:/work" -v "$NPM_CACHE:/tmp/.npm" -w /work/card "$image" \
  bash -c '
    if [ ! -d node_modules ] || [ "$(cat /work/deps.stamp 2>/dev/null)" != "$DEPS" ]; then
      rm -f /work/deps.stamp
      npm ci --no-audit --no-fund && echo "$DEPS" > /work/deps.stamp
    fi && npm run e2e -- "$@"
  ' e2e "$@" || status=$?
echo "screenshots: $BUILD/card/e2e-screenshots"
echo "report: $BUILD/card/playwright-report/index.html"
# The status of the run. Not with `exit`: a login shell then runs ~/.bash_logout,
# whose status would take its place.
(exit "$status")
