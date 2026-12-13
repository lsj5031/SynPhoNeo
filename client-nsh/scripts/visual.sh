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
# The login flow runs the app the way a new machine does: the real entry, an empty
# data directory (`APPDATA` and `LOCALAPPDATA` under the temp folder), and no config
# beside the sources (the old layout's are put aside for this window), so the setup
# form comes first and the account list is the one a first run has. Nothing is handed
# to a component, so a picture cannot show a state the app would not reach.
#
# A failed flow puts the previous pictures back, so docs/screenshots never holds
# half a set.
set -euo pipefail
cd "$(dirname "$0")/.."

FLOWS=(01-timeline 02-albums 03-album-months 04-month-jump 05-lightbox 06-details 07-login)
if [ $# -gt 0 ]; then FLOWS=("$@"); fi

OUT=../docs/screenshots
PORT=8790
LOGIN_PORT=8791
TEMP_ROOT="${TEMP:-/tmp}/synphoneo-visual"
FIRST_RUN="$TEMP_ROOT/first-run"
STASH="$TEMP_ROOT/legacy"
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

# A native path for a variable a Windows host reads (`APPDATA`), from Git Bash's.
winpath() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s' "$1"; fi
}

# The app also reads a config beside the sources (the old layout). A new machine has
# none, so they wait in the temp folder while the first-run window is up.
stash_legacy() {
  mkdir -p "$STASH"
  if [ -f nas.config.json ]; then mv nas.config.json "$STASH/client.json"; fi
  if [ -f ../nas.config.json ]; then mv ../nas.config.json "$STASH/repo.json"; fi
}

restore_legacy() {
  if [ -f "$STASH/client.json" ]; then mv "$STASH/client.json" nas.config.json; fi
  if [ -f "$STASH/repo.json" ]; then mv "$STASH/repo.json" ../nas.config.json; fi
}

NEEDS_WINDOW=0
NEEDS_LOGIN=0
for flow in "${FLOWS[@]}"; do
  if [ "$flow" = "07-login" ]; then NEEDS_LOGIN=1; else NEEDS_WINDOW=1; fi
done

START=$(date +%s)
RUN_PID=""
LOGIN_PID=""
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

if [ "$NEEDS_LOGIN" = "1" ]; then
  LOGIN_LOG="$TEMP_ROOT/login.log"
  # No per-user state: the app's own data directory is an empty folder here, and the
  # old-layout configs are out of reach, so nothing this machine saved (address,
  # session, remembered accounts) is read.
  mkdir -p "$FIRST_RUN/appdata" "$FIRST_RUN/local"
  RUN_APPDATA="$(winpath "$FIRST_RUN/appdata")"
  RUN_LOCALAPPDATA="$(winpath "$FIRST_RUN/local")"
  stash_legacy
  echo "[visual] starting a first-run window (empty data directory)"
  APPDATA="$RUN_APPDATA" LOCALAPPDATA="$RUN_LOCALAPPDATA" \
    nsh run --target windows --port "$LOGIN_PORT" >"$LOGIN_LOG" 2>&1 &
  LOGIN_PID=$!
  for _ in $(seq 1 180); do
    if grep -q "connected" "$LOGIN_LOG" 2>/dev/null; then break; fi
    if ! kill -0 "$LOGIN_PID" 2>/dev/null; then
      echo "[visual] the first-run window did not start; see $LOGIN_LOG" >&2
      exit 1
    fi
    sleep 1
  done
  if ! grep -q "connected" "$LOGIN_LOG" 2>/dev/null; then
    echo "[visual] the first-run window did not connect; see $LOGIN_LOG" >&2
    exit 1
  fi
fi

finish() {
  restore_legacy
  if [ -n "${RUN_PID:-}" ]; then kill "$RUN_PID" 2>/dev/null || true; fi
  if [ -n "${LOGIN_PID:-}" ]; then kill "$LOGIN_PID" 2>/dev/null || true; fi
  rm -rf "$FIRST_RUN"
}
trap finish EXIT

for flow in "${FLOWS[@]}"; do
  echo "[visual] $flow"
  ok=1
  if [ "$flow" = "07-login" ]; then
    # The same profile as the window: the attach token lives in its dev-session file.
    APPDATA="${RUN_APPDATA:-}" LOCALAPPDATA="${RUN_LOCALAPPDATA:-}" \
      nsh test "test/.visual/$flow.test.tsx" --attach="$LOGIN_PORT" || ok=0
    restore_legacy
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
