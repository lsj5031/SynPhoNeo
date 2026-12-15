#!/usr/bin/env bash
# The README's and the UI review's screenshots, taken by the app itself.
#
#   scripts/visual.sh              # the whole set, in product-demo order
#   scripts/visual.sh 05-lightbox  # one flow (a file name in test/.visual)
#
# The library flows drive a development window on the real data directory
# (`nsh run --target windows`) with `nsh test --attach`. The window must be signed
# in as SynPhoNeo on the NAS; if it is not, the run says so and stops. Each flow
# takes the same state at the default window size (1280 x 860 points) and at the
# minimum size (960 x 640 points): `NN-name.png` and `NN-name-narrow.png`.
#
# The first-run flows (07-login, 08-setup, 09-setup-error, 10-login-default,
# 11-login-error, 12-login-plaintext) need no NAS. For each one the script starts a
# fresh development window with an empty data directory (`APPDATA` and
# `LOCALAPPDATA` under the temp folder) and no config beside the sources, so the
# setup form comes first and the account list is the one a first run has. Nothing
# is handed to a component, so a picture cannot show a state the app would not
# reach.
#
# A failed flow puts the previous pictures back, so docs/screenshots never holds
# half a set.
set -euo pipefail
cd "$(dirname "$0")/.."

FLOWS=(
  01-timeline 02-albums 03-album-months 04-month-jump 05-lightbox 06-details 07-login
  08-setup 09-setup-error 10-login-default 11-login-error 12-login-plaintext
  13-year-range 14-month-list 15-places 16-search 17-search-empty
  18-filter-menu 19-filter-camera 20-filter-type 21-filter-active 22-filter-tags
  23-folder-tree 24-sort-menu 25-more-menu 26-command-palette 27-command-empty
  28-help 29-settings 30-toast-undo 31-switch-account
)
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
  for file in "$OUT/$flow.png" "$OUT/$flow-narrow.png"; do
    if [ -f "$file" ]; then cp "$file" "$TEMP_ROOT/backup/"; fi
  done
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
# none, so they wait in the temp folder while a first-run window is up.
stash_legacy() {
  mkdir -p "$STASH"
  if [ -f nas.config.json ]; then mv nas.config.json "$STASH/client.json"; fi
  if [ -f ../nas.config.json ]; then mv ../nas.config.json "$STASH/repo.json"; fi
}

restore_legacy() {
  if [ -f "$STASH/client.json" ]; then mv "$STASH/client.json" nas.config.json; fi
  if [ -f "$STASH/repo.json" ]; then mv "$STASH/repo.json" ../nas.config.json; fi
}

is_login_flow() {
  case "$1" in
    07-login|08-setup|09-setup-error|10-login-default|11-login-error|12-login-plaintext) return 0 ;;
  esac
  return 1
}

START=$(date +%s)
RUN_PID=""
LOGIN_PID=""
RUN_APPDATA=""
RUN_LOCALAPPDATA=""

stop_library() {
  if [ -n "$RUN_PID" ]; then kill "$RUN_PID" 2>/dev/null || true; RUN_PID=""; fi
}

stop_login() {
  if [ -n "$LOGIN_PID" ]; then kill "$LOGIN_PID" 2>/dev/null || true; LOGIN_PID=""; fi
  restore_legacy
}

finish() {
  stop_library
  stop_login
  rm -rf "$FIRST_RUN"
}
trap finish EXIT

start_library() {
  if [ -n "$RUN_PID" ]; then return 0; fi
  LOG="$TEMP_ROOT/run.log"
  echo "[visual] starting a window on the real library"
  nsh run --target windows --port "$PORT" >"$LOG" 2>&1 &
  RUN_PID=$!
  for _ in $(seq 1 180); do
    if grep -q "connected" "$LOG" 2>/dev/null; then return 0; fi
    if ! kill -0 "$RUN_PID" 2>/dev/null; then
      echo "[visual] the window did not start; see $LOG" >&2
      exit 1
    fi
    sleep 1
  done
  echo "[visual] the window did not connect; see $LOG" >&2
  exit 1
}

start_login() {
  stop_login
  rm -rf "$FIRST_RUN"
  mkdir -p "$FIRST_RUN/appdata" "$FIRST_RUN/local"
  RUN_APPDATA="$(winpath "$FIRST_RUN/appdata")"
  RUN_LOCALAPPDATA="$(winpath "$FIRST_RUN/local")"
  stash_legacy
  LOGIN_LOG="$TEMP_ROOT/login.log"
  echo "[visual] starting a first-run window (empty data directory)"
  APPDATA="$RUN_APPDATA" LOCALAPPDATA="$RUN_LOCALAPPDATA" \
    nsh run --target windows --port "$LOGIN_PORT" >"$LOGIN_LOG" 2>&1 &
  LOGIN_PID=$!
  for _ in $(seq 1 180); do
    if grep -q "connected" "$LOGIN_LOG" 2>/dev/null; then return 0; fi
    if ! kill -0 "$LOGIN_PID" 2>/dev/null; then
      echo "[visual] the first-run window did not start; see $LOGIN_LOG" >&2
      exit 1
    fi
    sleep 1
  done
  echo "[visual] the first-run window did not connect; see $LOGIN_LOG" >&2
  exit 1
}

for flow in "${FLOWS[@]}"; do
  echo "[visual] $flow"
  ok=1
  if is_login_flow "$flow"; then
    start_login
    # The same profile as the window: the attach token lives in its dev-session file.
    APPDATA="$RUN_APPDATA" LOCALAPPDATA="$RUN_LOCALAPPDATA" \
      nsh test "test/.visual/$flow.test.tsx" --attach="$LOGIN_PORT" || ok=0
    stop_login
  else
    start_library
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
