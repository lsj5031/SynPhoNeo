#!/usr/bin/env bash
# The README's screenshots, taken by the app itself.
#
#   scripts/visual.sh              # the whole set, in README order
#   scripts/visual.sh 05-lightbox  # one flow (a file name in test/.visual)
#
# The six library flows drive a development window on the real data directory
# (`nsh run --target windows`) with `nsh test --attach`, at 962 x 670 points
# (1924 x 1340 pixels). The window must be signed in as SynPhoNeo on the NAS; if
# it is not, the run says so and stops.
#
# The login flow needs no NAS: it opens a fixture window of its own, with a demo
# address and two demo accounts, at the same size.
#
# A failed flow puts the previous pictures back, so docs/screenshots never holds
# half a set.
set -euo pipefail
cd "$(dirname "$0")/.."

FLOWS=(01-timeline 02-albums 03-album-months 04-month-jump 05-lightbox 06-details 07-login)
if [ $# -gt 0 ]; then FLOWS=("$@"); fi

OUT=../docs/screenshots
PORT=8790
TEMP_ROOT="${TEMP:-/tmp}/synphoneo-visual"
rm -rf "$TEMP_ROOT"
mkdir -p "$TEMP_ROOT/backup"
for flow in "${FLOWS[@]}"; do
  if [ -f "$OUT/$flow.png" ]; then cp "$OUT/$flow.png" "$TEMP_ROOT/backup/"; fi
done

restore() {
  for file in "$TEMP_ROOT/backup"/*.png; do
    [ -e "$file" ] || continue
    cp "$file" "$OUT/"
  done
}

NEEDS_WINDOW=0
for flow in "${FLOWS[@]}"; do
  if [ "$flow" != "07-login" ]; then NEEDS_WINDOW=1; fi
done

START=$(date +%s)
RUN_PID=""
if [ "$NEEDS_WINDOW" = "1" ]; then
  LOG="$TEMP_ROOT/run.log"
  echo "[visual] starting a window on the real library"
  nsh run --target windows --port "$PORT" >"$LOG" 2>&1 &
  RUN_PID=$!
  for _ in $(seq 1 180); do
    if grep -q "connected" "$LOG" 2>/dev/null; then break; fi
    if ! kill -0 "$RUN_PID" 2>/dev/null; then
      echo "[visual] the window did not start; see $LOG" >&2
      exit 1
    fi
    sleep 1
  done
fi

finish() {
  if [ -n "${RUN_PID:-}" ]; then kill "$RUN_PID" 2>/dev/null || true; fi
}
trap finish EXIT

for flow in "${FLOWS[@]}"; do
  echo "[visual] $flow"
  ok=1
  if [ "$flow" = "07-login" ]; then
    nsh test "test/.visual/$flow.test.tsx" --target windows || ok=0
  else
    # Pinned: another app's development session on this machine would otherwise
    # be the one that connected last, and the steps would drive that window.
    nsh test "test/.visual/$flow.test.tsx" --attach="$PORT" || ok=0
  fi
  if [ "$ok" = "0" ]; then
    restore
    echo "[visual] $flow failed; the previous pictures are back in $OUT" >&2
    exit 1
  fi
done

echo "[visual] $(( $(date +%s) - START )) s for ${#FLOWS[@]} flows"
