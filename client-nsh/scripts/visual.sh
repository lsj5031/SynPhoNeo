#!/usr/bin/env bash
# The README's screenshots, taken by the app itself on the real library.
#
#   scripts/visual.sh                 # the whole set
#   scripts/visual.sh timeline        # one flow (a file name in test/.visual)
#
# It starts a development session (`nsh run --target windows`) on the real data
# directory, waits until it is up, then drives that window with
# `nsh test test/.visual/<flow>.test.tsx --attach`, one file per flow, at
# 962 x 670 points (1924 x 1340 pixels, the size of the hand shots). The window
# must be signed in as SynPhoNeo on the NAS; if it is not, the run says so and
# stops. A failed run puts the previous pictures back, so docs/screenshots never
# holds half a set.
set -euo pipefail
cd "$(dirname "$0")/.."

FLOWS=(timeline album-months jump lightbox details)
if [ $# -gt 0 ]; then FLOWS=("$@"); fi

OUT=../docs/screenshots
NAMES=(loading-albums loading-timeline timeline-months album-months album-jump-landed album-lightbox photo-details)
TEMP_ROOT="${TEMP:-/tmp}/synphoneo-visual"
rm -rf "$TEMP_ROOT"
mkdir -p "$TEMP_ROOT/backup"
for name in "${NAMES[@]}"; do
  if [ -f "$OUT/$name.png" ]; then cp "$OUT/$name.png" "$TEMP_ROOT/backup/"; fi
done

restore() {
  for file in "$TEMP_ROOT/backup"/*.png; do
    [ -e "$file" ] || continue
    cp "$file" "$OUT/"
  done
}

START=$(date +%s)
LOG="$TEMP_ROOT/run.log"

echo "[visual] starting a window on the real library"
nsh run --target windows >"$LOG" 2>&1 &
RUN_PID=$!
trap 'kill $RUN_PID 2>/dev/null || true' EXIT

for _ in $(seq 1 180); do
  if grep -q "connected" "$LOG" 2>/dev/null; then break; fi
  if ! kill -0 "$RUN_PID" 2>/dev/null; then
    echo "[visual] the window did not start; see $LOG" >&2
    exit 1
  fi
  sleep 1
done

for flow in "${FLOWS[@]}"; do
  echo "[visual] $flow"
  if ! nsh test "test/.visual/$flow.test.tsx" --attach; then
    restore
    echo "[visual] $flow failed; the previous pictures are back in $OUT" >&2
    exit 1
  fi
done

echo "[visual] $(( $(date +%s) - START )) s for ${#FLOWS[@]} flows"
