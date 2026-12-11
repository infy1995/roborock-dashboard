# Sourced by wsl_card.sh, wsl_demo.sh, wsl_e2e.sh and wsl_mockup_guard.sh. Not
# meant to run on its own.
# Copies the card sources outside the repository so the Windows checkout is never
# touched by node_modules; `sync_card` then installs the locked dependencies there.
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD="$HOME/.cache/wsl-builds/roborock-dashboard"
BUNDLE_REL="custom_components/roborock_dashboard/frontend/roborock-dashboard-card.js"
LICENSES_REL="${BUNDLE_REL%.js}.licenses.md"
export PATH="$HOME/.local/bin:$PATH"

copy_card() {
  mkdir -p "$BUILD/card" "$BUILD/$(dirname "$BUNDLE_REL")"
  # Mirror the sources; keep node_modules between runs for speed.
  find "$BUILD/card" -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} +
  (cd "$REPO/card" && tar --exclude=node_modules --exclude=dist --exclude=coverage \
    --exclude=test-results --exclude=playwright-report --exclude=e2e-screenshots -cf - .) \
    | tar -xf - -C "$BUILD/card"
  # The card build reads its version from the integration manifest.
  mkdir -p "$BUILD/custom_components/roborock_dashboard"
  cp "$REPO/custom_components/roborock_dashboard/manifest.json" \
    "$BUILD/custom_components/roborock_dashboard/manifest.json"
  # Card tests and demo read the shared websocket fixtures.
  mkdir -p "$BUILD/tests/fixtures/websocket"
  cp "$REPO/tests/fixtures/websocket/"*.json "$BUILD/tests/fixtures/websocket/"
  cd "$BUILD/card"
}

sync_card() {
  copy_card
  if [ -f package-lock.json ]; then
    npm ci --no-audit --no-fund
  else
    npm install --no-audit --no-fund
    cp package-lock.json "$REPO/card/package-lock.json"
  fi
}
