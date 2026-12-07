#!/usr/bin/env bash
# Lint, type-check, test and build the dashboard card in WSL, then copy the bundle back.
# Usage: wsl -- bash -l scripts/wsl_card.sh
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/card_common.sh"
sync_card
npm run verify
# The folder is git-ignored, so a fresh checkout or worktree does not have it.
mkdir -p "$REPO/$(dirname "$BUNDLE_REL")"
cp "$BUILD/$BUNDLE_REL" "$REPO/$BUNDLE_REL"
cp "$BUILD/$LICENSES_REL" "$REPO/$LICENSES_REL"
echo "bundle updated: $BUNDLE_REL"
