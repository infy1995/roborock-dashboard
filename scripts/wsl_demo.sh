#!/usr/bin/env bash
# Serve the demo page of the card in WSL, on http://127.0.0.1:5180 until Ctrl+C.
# Usage: wsl -- bash -l scripts/wsl_demo.sh
# It serves a copy of the sources: restart it to pick up edits. The copy is not
# the one of wsl_card.sh, so that can run while the demo serves.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/card_common.sh"
BUILD="$HOME/.cache/wsl-builds/roborock-dashboard-demo"
sync_card
exec npm run demo
