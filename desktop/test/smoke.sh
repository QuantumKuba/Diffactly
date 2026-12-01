#!/usr/bin/env bash
# Usage: test/smoke.sh out.png [script.js]   — launches the app, runs the script in the page
# (window.__diffactly.model is the WindowModel), saves a screenshot and quits.
set -euo pipefail
cd "$(dirname "$0")/.."
DIFFACTLY_SCREENSHOT="$1" DIFFACTLY_EVAL="${2:-}" npx electron . ${ELECTRON_FLAGS:-}
